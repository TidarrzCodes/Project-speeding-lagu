import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useCurrentFrame, useVideoConfig } from 'remotion';
import * as THREE from 'three';
import { seededRandom, seededRange } from './prng';

export interface GrassBlockTop {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface WetGrassFieldProps {
  /** Chunk index for deterministic seeded placement. */
  readonly chunkIndex: number;
  /** Chunk's current wrapped world Z (used for seamless world-space wind & car wake). */
  readonly worldZ: number;
  /** Whether this chunk has a 4-way cross-street clearing at local Z = [-10.5..+2.5]. */
  readonly isIntersection: boolean;
  /** Exposed Minecraft grass block centers in this chunk (top face sits at block.y + 0.5). */
  readonly grassBlocks: readonly GrassBlockTop[];
  /** Number of 3D grass blades to instance in this chunk (driven by renderQuality.ts). */
  readonly bladeCount: number;
  /** Act 2 speeding factor [0..1+] driving roadside car wind-wake deflection. */
  readonly carWakeStrength?: number;
}

interface GrassShaderUniforms {
  uTime: { value: number };
  uChunkWorldZ: { value: number };
  uCarWakeStrength: { value: number };
}

/**
 * Builds a single organic tapered & rain-drooped grass blade BufferGeometry
 * with 5 vertical segments (11 vertices, 9 triangles) so wind curvature bends smoothly.
 * Root sits at y=0 (width 0.036m), pointed tip at y=1.0 (width 0) with natural arc.
 */
function createTaperedGrassBladeGeometry(): THREE.BufferGeometry {
  const segments = 5;
  const baseHalfWidth = 0.022;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments; // 0 = root, 1 = tip
    const y = t;
    // Gentle natural forward arch + wet rain droop
    const zCurve = t * t * 0.14;
    if (i === segments) {
      // Pointed blade tip
      positions.push(0, y, zCurve + 0.02);
      uvs.push(0.5, 1.0);
    } else {
      const halfW = baseHalfWidth * Math.pow(1 - t, 0.72);
      positions.push(-halfW, y, zCurve);
      uvs.push(0.0, t);
      positions.push(halfW, y, zCurve);
      uvs.push(1.0, t);
    }
  }

  for (let i = 0; i < segments; i++) {
    const row0 = i * 2;
    if (i === segments - 1) {
      const tipIdx = segments * 2;
      indices.push(row0, row0 + 1, tipIdx);
    } else {
      const row1 = (i + 1) * 2;
      indices.push(row0, row0 + 1, row1 + 1);
      indices.push(row0, row1 + 1, row1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a wet night PBR MeshStandardMaterial patched via onBeforeCompile with:
 * - Vertical root-to-tip color gradient (#081407 damp root AO -> #1f3f19..#2e5422 wet tip)
 * - Deterministic 2D rain-wind wave + wet rain droop (root locked at y=0)
 * - Act 2 speeding Pajero roadside wind-wake push
 * - Backlit fake Subsurface Scattering (SSS) translucency at blade tips
 */
function createWetGrassMaterial(): {
  material: THREE.MeshStandardMaterial;
  uniforms: GrassShaderUniforms;
} {
  const uniforms: GrassShaderUniforms = {
    uTime: { value: 0 },
    uChunkWorldZ: { value: 0 },
    uCarWakeStrength: { value: 0 },
  };

  const material = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.22,
    metalness: 0.05,
    envMapIntensity: 1.55,
    side: THREE.DoubleSide,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uChunkWorldZ = uniforms.uChunkWorldZ;
    shader.uniforms.uCarWakeStrength = uniforms.uCarWakeStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uTime;
        uniform float uChunkWorldZ;
        uniform float uCarWakeStrength;
        varying float vBladeT;
        `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vBladeT = uv.y;
        float bend = uv.y * uv.y;

        // World-space anchor of this grass blade instance
        vec3 instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float worldX = instOrigin.x;
        float worldZ = instOrigin.z + uChunkWorldZ;

        // Multi-harmonic deterministic night-rain wind gust + heavy wet rain droop
        float gust1 = sin(worldX * 0.42 + worldZ * 0.34 + uTime * 2.75);
        float gust2 = cos(worldZ * 0.85 - worldX * 0.28 - uTime * 4.2) * 0.45;
        float windAmt = (gust1 + gust2) * 0.14 * bend;

        transformed.x += windAmt;
        transformed.z += windAmt * 0.55;
        transformed.y -= abs(windAmt) * 0.22 + 0.05 * bend;

        // Act 2 speeding Pajero wind-wake: blades near roadside whip outward & backward as car passes Z=0
        if (uCarWakeStrength > 0.01) {
          float roadDist = abs(worldX) - 8.4;
          if (roadDist >= 0.0 && roadDist < 5.2) {
            float zProx = exp(-pow((worldZ - 0.5) * 0.24, 2.0));
            float xProx = 1.0 - roadDist / 5.2;
            float wake = uCarWakeStrength * zProx * xProx * bend;
            transformed.x += sign(worldX) * wake * 0.42;
            transformed.z += wake * 0.28;
            transformed.y -= wake * 0.14;
          }
        }
        `,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying float vBladeT;
        `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        // Vertical root-to-tip wet grass gradient: deep damp root AO (#081407) -> wet green tip (#264d1e)
        vec3 rootCol = vec3(0.031, 0.078, 0.027);
        vec3 tipCol = vec3(0.145, 0.302, 0.115);
        vec3 gradCol = mix(rootCol, tipCol, pow(clamp(vBladeT, 0.0, 1.0), 0.72));
        diffuseColor.rgb *= gradCol;
        `,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        #include <emissivemap_fragment>
        // Subtle wet-tip fake Subsurface Scattering (backlit translucency under headlights & streetlamps)
        float sss = pow(clamp(vBladeT, 0.0, 1.0), 2.1) * 0.16;
        totalEmissiveRadiance += vec3(0.11, 0.25, 0.08) * sss;
        `,
      );
  };

  material.customProgramCacheKey = () => 'wet-night-grass-v1';
  return { material, uniforms };
}

/**
 * Deterministic instanced 3D wet grass carpet strictly mounted on top faces of
 * Minecraft grass blocks (roadside green strips |X|=8.7..15.5 and camera-visible hilltops).
 * Never clips onto asphalt or cobblestone curbs.
 */
export const WetGrassField: React.FC<WetGrassFieldProps> = React.memo(
  ({
    chunkIndex,
    worldZ,
    isIntersection,
    grassBlocks,
    bladeCount,
    carWakeStrength = 0,
  }) => {
    const frame = useCurrentFrame();
    const { fps } = useVideoConfig();
    const meshRef = useRef<THREE.InstancedMesh>(null);

    const { geometry, material, uniforms } = useMemo(() => {
      const geo = createTaperedGrassBladeGeometry();
      const matPack = createWetGrassMaterial();
      return { geometry: geo, ...matPack };
    }, []);

    useEffect(() => {
      return () => {
        geometry.dispose();
        material.dispose();
      };
    }, [geometry, material]);

    // Filter hill grass blocks to camera-visible roadside corridor (|X| <= 17.5) so VRAM & blade density shine where visible
    const visibleHillBlocks = useMemo(
      () => grassBlocks.filter((b) => Math.abs(b.x) <= 17.5),
      [grassBlocks],
    );

    // Populate deterministic clumped instanced transforms & subtle per-blade hue tint once per chunk/quality
    useLayoutEffect(() => {
      const mesh = meshRef.current;
      if (!mesh || bladeCount <= 0) return;

      const dummy = new THREE.Object3D();
      const color = new THREE.Color();
      const seedPrefix = `grass-c${chunkIndex}`;

      // 65% on flat roadside grass strips (|X| = 8.75..14.8, Y = 0), 35% on stepped hilltops
      const hillShare = visibleHillBlocks.length > 0 ? 0.35 : 0;
      const plainCount = Math.floor(bladeCount * (1 - hillShare));
      const bladesPerClump = 7;

      let written = 0;

      // 1. Flat roadside Minecraft grass plain (strictly |X| >= 8.75, outside curb & asphalt)
      const plainClumps = Math.ceil(plainCount / bladesPerClump);
      for (let c = 0; c < plainClumps && written < plainCount; c++) {
        const side = c % 2 === 0 ? -1 : 1;
        // Bias extra density near the cobblestone curb edge (8.75..10.2) for lush roadside transition
        const edgeBias = Math.pow(seededRandom(`${seedPrefix}-px`, c), 1.35);
        const cx = side * (8.75 + edgeBias * 6.2);
        let cz = seededRange(`${seedPrefix}-pz`, -23.6, 23.6, c);

        // Keep 4-way cross-street asphalt corridor completely clear of grass
        if (isIntersection && cz >= -10.6 && cz <= 2.6) {
          cz = cz < -4 ? -11.2 - seededRange(`${seedPrefix}-pzf`, 0, 11, c) : 3.2 + seededRange(`${seedPrefix}-pzn`, 0, 19, c);
        }

        const isWildEdgeTuft = Math.abs(cx) < 9.35 && c % 4 === 0;

        for (let b = 0; b < bladesPerClump && written < plainCount; b++) {
          const idx = written;
          const ang = seededRange(`${seedPrefix}-ba`, 0, Math.PI * 2, idx);
          const rad = seededRange(`${seedPrefix}-br`, 0, 0.24, idx);
          const bx = Math.abs(cx + Math.cos(ang) * rad) < 8.68 ? cx : cx + Math.cos(ang) * rad;
          const bz = Math.max(-23.8, Math.min(23.8, cz + Math.sin(ang) * rad));

          const height = isWildEdgeTuft
            ? seededRange(`${seedPrefix}-wh`, 0.28, 0.48, idx)
            : seededRange(`${seedPrefix}-bh`, 0.13, 0.34, idx);
          const widthScale = seededRange(`${seedPrefix}-bw`, 0.85, 1.35, idx);

          dummy.position.set(bx, 0.0, bz);
          dummy.rotation.set(
            seededRange(`${seedPrefix}-rx`, -0.18, 0.18, idx),
            seededRange(`${seedPrefix}-ry`, 0, Math.PI * 2, idx),
            seededRange(`${seedPrefix}-rz`, -0.18, 0.18, idx),
          );
          dummy.scale.set(widthScale, height, widthScale);
          dummy.updateMatrix();
          mesh.setMatrixAt(idx, dummy.matrix);

          // Subtle natural hue variation per blade (multiplied with vertical root-to-tip shader gradient)
          const tint = seededRange(`${seedPrefix}-tn`, 0.78, 1.24, idx);
          color.setRGB(tint * 0.94, tint * 1.06, tint * 0.88);
          mesh.setColorAt(idx, color);
          written++;
        }
      }

      // 2. Top faces of stepped Minecraft Grass Blocks on roadside hills (exact top Y = block.y + 0.5)
      const hillBladesRemaining = bladeCount - written;
      const hillClumps = Math.ceil(hillBladesRemaining / bladesPerClump);
      for (let c = 0; c < hillClumps && written < bladeCount; c++) {
        const blockIdx = Math.floor(
          seededRandom(`${seedPrefix}-hb`, c) * visibleHillBlocks.length,
        );
        const block = visibleHillBlocks[blockIdx];
        const topY = block.y + 0.5;
        const cx = block.x + seededRange(`${seedPrefix}-hcx`, -0.34, 0.34, c);
        const cz = block.z + seededRange(`${seedPrefix}-hcz`, -0.34, 0.34, c);

        for (let b = 0; b < bladesPerClump && written < bladeCount; b++) {
          const idx = written;
          const bx = Math.max(
            block.x - 0.46,
            Math.min(block.x + 0.46, cx + seededRange(`${seedPrefix}-hbx`, -0.14, 0.14, idx)),
          );
          const bz = Math.max(
            block.z - 0.46,
            Math.min(block.z + 0.46, cz + seededRange(`${seedPrefix}-hbz`, -0.14, 0.14, idx)),
          );
          const height = seededRange(`${seedPrefix}-hh`, 0.14, 0.35, idx);
          const widthScale = seededRange(`${seedPrefix}-hw`, 0.85, 1.35, idx);

          dummy.position.set(bx, topY, bz);
          dummy.rotation.set(
            seededRange(`${seedPrefix}-hrx`, -0.2, 0.2, idx),
            seededRange(`${seedPrefix}-hry`, 0, Math.PI * 2, idx),
            seededRange(`${seedPrefix}-hrz`, -0.2, 0.2, idx),
          );
          dummy.scale.set(widthScale, height, widthScale);
          dummy.updateMatrix();
          mesh.setMatrixAt(idx, dummy.matrix);

          const tint = seededRange(`${seedPrefix}-htn`, 0.76, 1.22, idx);
          color.setRGB(tint * 0.92, tint * 1.08, tint * 0.86);
          mesh.setColorAt(idx, color);
          written++;
        }
      }

      mesh.count = written;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true;
      }
    }, [chunkIndex, isIntersection, visibleHillBlocks, bladeCount]);

    // Deterministic per-frame wind & car-wake uniform updates (zero useFrame!)
    useLayoutEffect(() => {
      uniforms.uTime.value = frame / fps;
      uniforms.uChunkWorldZ.value = worldZ;
      uniforms.uCarWakeStrength.value = carWakeStrength;
    }, [frame, fps, worldZ, carWakeStrength, uniforms]);

    return (
      <instancedMesh
        ref={meshRef}
        args={[geometry, material, bladeCount]}
        frustumCulled={false}
        receiveShadow
      />
    );
  },
);

WetGrassField.displayName = 'WetGrassField';
