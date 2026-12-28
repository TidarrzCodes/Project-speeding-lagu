import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import {
  seededRandom,
  seededRange,
  seededSigned,
  valueNoise1D,
} from '../jakarta-hari-ini/prng';
import type { Vec3 } from '../jakarta-hari-ini/types';
import { PART2_FPS } from './timelinePart2';

function positiveMod(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

const RAIN_MAX = 1350;
const PUDDLE_IMPACT_MAX = 260;
const RAIN_W = 30;
const RAIN_H = 19;
const RAIN_D = 30;

/**
 * Procedural concentric double-wave puddle ripple CanvasTexture (128x128)
 * so expanding raindrop rings read crisply on wet dark asphalt at both macro and wide orbit distances.
 */
function createPuddleRippleTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  }
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nx = (x / (size - 1)) * 2 - 1;
        const ny = (y / (size - 1)) * 2 - 1;
        const r = Math.sqrt(nx * nx + ny * ny);
        // Primary outer wave crest (r ~ 0.86) + secondary inner echo ring (r ~ 0.54)
        const outerRing = Math.exp(-Math.pow((r - 0.86) / 0.085, 2));
        const innerRing = Math.exp(-Math.pow((r - 0.54) / 0.075, 2)) * 0.55;
        const edgeMask = r > 1.0 ? 0 : 1 - Math.pow(r, 8);
        const a = Math.min(1, (outerRing + innerRing) * edgeMask);
        const idx = (y * size + x) * 4;
        data[idx] = 212;
        data[idx + 1] = 234;
        data[idx + 2] = 255;
        data[idx + 3] = Math.round(a * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural upward V-crown water splash burst texture (64x64) with flared side jets & airborne droplets.
 */
function createCrownSplashTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  }
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(218, 238, 255, 0.95)';
    ctx.lineCap = 'round';

    // Left, center-left, center-right, and right upward crown splash jets
    const jets: readonly [number, number, number, number, number][] = [
      [32, 58, 12, 18, 3.2],
      [32, 58, 23, 10, 2.6],
      [32, 58, 41, 10, 2.6],
      [32, 58, 52, 18, 3.2],
    ];
    for (const [x0, y0, x1, y1, w] of jets) {
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo((x0 + x1) * 0.5, y1 + 8, x1, y1);
      ctx.stroke();
    }

    // Rebound micro-droplets above the crown tips
    ctx.fillStyle = 'rgba(228, 244, 255, 0.95)';
    for (const [dx, dy, rad] of [
      [9, 11, 2.4],
      [22, 5, 2.1],
      [32, 8, 2.3],
      [42, 5, 2.1],
      [55, 11, 2.4],
    ] as const) {
      ctx.beginPath();
      ctx.arc(dx, dy, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    // Bright frothy base meniscus on the puddle surface
    const baseGrad = ctx.createRadialGradient(32, 57, 2, 32, 57, 18);
    baseGrad.addColorStop(0, 'rgba(226, 242, 255, 0.9)');
    baseGrad.addColorStop(1, 'rgba(185, 218, 255, 0)');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(10, 48, 44, 15);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Crossed dual-plane geometry (4 quads / 8 triangles) so vertical puddle splash crowns are visible from all 360° angles. */
function createCrossedSplashGeometry(): THREE.BufferGeometry {
  const g1 = new THREE.PlaneGeometry(1, 1);
  g1.translate(0, 0.5, 0);
  const g2 = new THREE.PlaneGeometry(1, 1);
  g2.rotateY(Math.PI * 0.5);
  g2.translate(0, 0.5, 0);

  const pos1 = g1.getAttribute('position') as THREE.BufferAttribute;
  const pos2 = g2.getAttribute('position') as THREE.BufferAttribute;
  const uv1 = g1.getAttribute('uv') as THREE.BufferAttribute;
  const uv2 = g2.getAttribute('uv') as THREE.BufferAttribute;
  const idx1 = g1.getIndex()!;
  const idx2 = g2.getIndex()!;

  const positions = new Float32Array((pos1.count + pos2.count) * 3);
  positions.set(pos1.array as Float32Array, 0);
  positions.set(pos2.array as Float32Array, pos1.count * 3);

  const uvs = new Float32Array((uv1.count + uv2.count) * 2);
  uvs.set(uv1.array as Float32Array, 0);
  uvs.set(uv2.array as Float32Array, uv1.count * 2);

  const indices: number[] = [];
  for (let i = 0; i < idx1.count; i++) indices.push(idx1.getX(i));
  for (let i = 0; i < idx2.count; i++) indices.push(idx2.getX(i) + pos1.count);

  g1.dispose();
  g2.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setIndex(indices);
  merged.computeVertexNormals();
  return merged;
}

export interface Part2RainSystemProps {
  readonly cameraPos?: Vec3;
  readonly cameraTarget?: Vec3;
  readonly intensity?: number;
  readonly previewMode?: boolean;
}

export const Part2RainSystem: React.FC<Part2RainSystemProps> = ({
  cameraPos = [0, 1.5, 4],
  cameraTarget = [0, 0.5, -2],
  intensity = 1,
  previewMode = false,
}) => {
  const frame = useCurrentFrame();
  const rainRef = useRef<THREE.InstancedMesh>(null);
  const rippleRef = useRef<THREE.InstancedMesh>(null);
  const splashCrownRef = useRef<THREE.InstancedMesh>(null);

  const res = useMemo(() => {
    const rainSeeds = Array.from({ length: RAIN_MAX }, (_, i) => {
      const layer = i % 3; // 0 = near crisp streaks, 1 = mid rain, 2 = fine background rain
      return {
        x0: seededRange('p2r-x', 0, RAIN_W, i),
        y0: seededRange('p2r-y', 0, RAIN_H, i),
        z0: seededRange('p2r-z', 0, RAIN_D, i),
        fallSpeed:
          seededRange('p2r-s', 16.0, 24.0, i) *
          (layer === 0 ? 1.14 : layer === 2 ? 0.86 : 1),
        windX: -1.4 + seededSigned('p2r-wx', i) * 0.35,
        windZ: -0.55 + seededSigned('p2r-wz', i) * 0.3,
        len:
          layer === 0
            ? seededRange('p2r-l', 0.68, 1.12, i)
            : layer === 1
              ? seededRange('p2r-l', 0.46, 0.78, i)
              : seededRange('p2r-l', 0.3, 0.52, i),
        thk:
          layer === 0
            ? seededRange('p2r-t', 0.014, 0.02, i)
            : layer === 1
              ? seededRange('p2r-t', 0.01, 0.015, i)
              : seededRange('p2r-t', 0.007, 0.011, i),
      };
    });

    // World-locked puddle impact seeds:
    // - First 65% concentrated in hero TKP foreground (Pajero, debris, Ferrari lane, Si A & phone)
    // - Remaining 35% distributed across wider intersection & cross-street for 360° orbit
    const impactSeeds = Array.from({ length: PUDDLE_IMPACT_MAX }, (_, i) => {
      const isHeroZone = i < Math.floor(PUDDLE_IMPACT_MAX * 0.65);
      let wx = isHeroZone
        ? seededRange('p2imp-hx', -5.6, 5.8, i)
        : seededRange('p2imp-wx', -13.5, 13.5, i);
      let wz = isHeroZone
        ? seededRange('p2imp-hz', -8.5, 6.5, i)
        : seededRange('p2imp-wz', -20.0, 18.0, i);

      // Keep splashes right off the smartphone glass surface itself [-1.26..-1.10, 2.34..2.62]
      // while letting splashes dance on the wet asphalt right around the phone!
      if (wx > -1.28 && wx < -1.08 && wz > 2.32 && wz < 2.64) {
        wx += 0.28;
      }

      return {
        wx,
        wz,
        phase: seededRandom('p2imp-ph', i),
        rate: seededRange('p2imp-rt', 1.45, 2.55, i),
        maxRippleR: seededRange('p2imp-rr', 0.18, 0.44, i),
        crownSize: seededRange('p2imp-cs', 0.11, 0.24, i),
        rotY: seededRange('p2imp-ry', 0, Math.PI, i),
      };
    });

    const rainGeo = new THREE.BoxGeometry(1, 1, 1);
    const rippleGeo = new THREE.PlaneGeometry(2, 2);
    rippleGeo.rotateX(-Math.PI / 2);
    const crownGeo = createCrossedSplashGeometry();

    const rippleTex = createPuddleRippleTexture();
    const crownTex = createCrownSplashTexture();

    const rainMat = new THREE.MeshBasicMaterial({
      color: '#d2e6ff',
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const rippleMat = new THREE.MeshBasicMaterial({
      map: rippleTex,
      color: '#c8e2ff',
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    const crownMat = new THREE.MeshBasicMaterial({
      map: crownTex,
      color: '#dceeff',
      transparent: true,
      opacity: 0.66,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    return {
      rainSeeds,
      impactSeeds,
      rainGeo,
      rippleGeo,
      crownGeo,
      rippleTex,
      crownTex,
      rainMat,
      rippleMat,
      crownMat,
      dummy: new THREE.Object3D(),
    };
  }, []);

  useEffect(() => {
    return () => {
      res.rainGeo.dispose();
      res.rippleGeo.dispose();
      res.crownGeo.dispose();
      res.rippleTex.dispose();
      res.crownTex.dispose();
      res.rainMat.dispose();
      res.rippleMat.dispose();
      res.crownMat.dispose();
    };
  }, [res]);

  useLayoutEffect(() => {
    const timeSec = frame / PART2_FPS;
    const clamped = Math.max(0, Math.min(1.5, intensity));

    // Anchor toroidal rain volume 6.5m ahead of the active camera along its horizontal view ray
    // while keeping every individual raindrop 100% locked in 3D world space!
    const dx = cameraTarget[0] - cameraPos[0];
    const dz = cameraTarget[2] - cameraPos[2];
    const horizLen = Math.hypot(dx, dz) || 1;
    const lookDist = Math.min(7.5, horizLen * 0.65 + 2.5);
    const focusX = cameraPos[0] + (dx / horizLen) * lookDist;
    const focusZ = cameraPos[2] + (dz / horizLen) * lookDist;
    const baseY = Math.max(0, cameraPos[1] - 4.5);

    const capRain = previewMode ? 620 : RAIN_MAX;
    const capImpacts = previewMode ? 140 : PUDDLE_IMPACT_MAX;
    const drawRain =
      clamped <= 0.001 ? 0 : Math.min(capRain, Math.round(capRain * Math.min(1, Math.max(0.55, clamped))));
    const drawImpacts =
      clamped <= 0.02 ? 0 : Math.min(capImpacts, Math.round(capImpacts * Math.min(1, Math.max(0.6, clamped))));

    // Compensate sub-pixel width when dpr = 0.5 in Studio preview so rain streaks never vanish
    const thkBoost = previewMode ? 1.65 : 1.0;
    res.rainMat.opacity = previewMode ? 0.6 : 0.54;
    res.rippleMat.opacity = previewMode ? 0.54 : 0.5;
    res.crownMat.opacity = previewMode ? 0.68 : 0.64;

    if (rainRef.current) {
      rainRef.current.count = drawRain;
      const minX = focusX - RAIN_W * 0.5;
      const minZ = focusZ - RAIN_D * 0.5;

      for (let i = 0; i < drawRain; i++) {
        const s = res.rainSeeds[i];
        // World-locked trajectory wrapped toroidally around active camera frustum
        const wx = minX + positiveMod(s.x0 + s.windX * timeSec - minX, RAIN_W);
        const wy = baseY + positiveMod(s.y0 - s.fallSpeed * timeSec - baseY, RAIN_H);
        const wz = minZ + positiveMod(s.z0 + s.windZ * timeSec - minZ, RAIN_D);

        res.dummy.position.set(wx, wy, wz);
        res.dummy.rotation.set(
          -Math.atan2(s.windZ, s.fallSpeed),
          0,
          Math.atan2(s.windX, s.fallSpeed),
        );
        res.dummy.scale.set(s.thk * thkBoost, s.len, s.thk * thkBoost);
        res.dummy.updateMatrix();
        rainRef.current.setMatrixAt(i, res.dummy.matrix);
      }
      if (drawRain > 0) {
        rainRef.current.instanceMatrix.needsUpdate = true;
      }
    }

    if (rippleRef.current && splashCrownRef.current) {
      rippleRef.current.count = drawImpacts;
      splashCrownRef.current.count = drawImpacts;

      for (let i = 0; i < drawImpacts; i++) {
        const s = res.impactSeeds[i];
        const cycle = positiveMod(s.phase + timeSec * s.rate, 1);

        // 1. Expanding concentric water ripple on asphalt (cycle 0.0 .. 1.0)
        const rippleRadius = s.maxRippleR * (0.14 + 0.86 * cycle);
        const rippleFade =
          cycle < 0.1
            ? cycle / 0.1
            : cycle > 0.72
              ? (1 - cycle) / 0.28
              : 1;
        const rScale = Math.max(0.001, rippleRadius * rippleFade);

        res.dummy.position.set(s.wx, 0.012, s.wz);
        res.dummy.rotation.set(0, 0, 0);
        res.dummy.scale.set(rScale, 1, rScale);
        res.dummy.updateMatrix();
        rippleRef.current.setMatrixAt(i, res.dummy.matrix);

        // 2. Upward V-crown water splash burst right at raindrop impact (first 34% of cycle)
        if (cycle < 0.34) {
          const u = cycle / 0.34; // 0..1 ballistic splash arc
          const arcY = Math.sin(u * Math.PI);
          const spreadXZ = 0.55 + 0.75 * u;
          const w = s.crownSize * spreadXZ;
          const h = Math.max(0.01, s.crownSize * 1.15 * arcY);

          res.dummy.position.set(s.wx, 0.008, s.wz);
          res.dummy.rotation.set(0, s.rotY, 0);
          res.dummy.scale.set(w, h, w);
        } else {
          res.dummy.position.set(0, -100, 0);
          res.dummy.scale.set(0, 0, 0);
        }
        res.dummy.updateMatrix();
        splashCrownRef.current.setMatrixAt(i, res.dummy.matrix);
      }

      if (drawImpacts > 0) {
        rippleRef.current.instanceMatrix.needsUpdate = true;
        splashCrownRef.current.instanceMatrix.needsUpdate = true;
      }
    }
  }, [
    frame,
    cameraPos[0],
    cameraPos[1],
    cameraPos[2],
    cameraTarget[0],
    cameraTarget[1],
    cameraTarget[2],
    intensity,
    previewMode,
    res,
  ]);

  return (
    <group name="part2-rain-and-puddle-splashes" frustumCulled={false}>
      {/* Falling 3D diagonal rain streaks toroidally surrounding camera */}
      <instancedMesh
        ref={rainRef}
        args={[res.rainGeo, res.rainMat, RAIN_MAX]}
        frustumCulled={false}
      />
      {/* World-locked concentric double-ring puddle ripples on wet asphalt */}
      <instancedMesh
        ref={rippleRef}
        args={[res.rippleGeo, res.rippleMat, PUDDLE_IMPACT_MAX]}
        frustumCulled={false}
      />
      {/* World-locked upward V-crown water splash bursts & rebound droplets */}
      <instancedMesh
        ref={splashCrownRef}
        args={[res.crownGeo, res.crownMat, PUDDLE_IMPACT_MAX]}
        frustumCulled={false}
      />
    </group>
  );
};

const SMOKE_COUNT = 48;

export const Part2AftermathSmoke: React.FC<{
  readonly origin: Vec3;
  readonly intensity?: number;
  readonly previewMode?: boolean;
}> = ({ origin, intensity = 1, previewMode = false }) => {
  const frame = useCurrentFrame();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const [ox, oy, oz] = origin;

  const res = useMemo(() => {
    const seeds = Array.from({ length: SMOKE_COUNT }, (_, i) => ({
      phase: i / SMOKE_COUNT + seededRange('p2sm-p', -0.015, 0.015, i),
      cycleSec: seededRange('p2sm-c', 4.8, 7.2, i),
      riseH: seededRange('p2sm-h', 4.4, 7.6, i),
      driftX: seededRange('p2sm-dx', -1.35, -0.45, i),
      driftZ: seededRange('p2sm-dz', -0.65, 0.85, i),
      curlF: seededRange('p2sm-cf', 3.4, 5.2, i),
      curlP: seededRange('p2sm-cp', 0, Math.PI * 2, i),
      s0: seededRange('p2sm-s0', 0.11, 0.19, i),
      s1: seededRange('p2sm-s1', 0.54, 0.92, i),
      rotSpd: seededSigned('p2sm-rs', i) * 0.7,
      shade: seededRange('p2sm-sh', 0.24, 0.37, i),
    }));
    const geo = new THREE.IcosahedronGeometry(0.46, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.95,
      metalness: 0.0,
      transparent: true,
      opacity: 0.21,
      depthWrite: false,
    });
    return {
      seeds,
      geo,
      mat,
      dummy: new THREE.Object3D(),
      color: new THREE.Color(),
    };
  }, []);

  useEffect(() => {
    return () => {
      res.geo.dispose();
      res.mat.dispose();
    };
  }, [res]);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const clamped = Math.max(0, Math.min(1.4, intensity));
    const count = clamped <= 0.01 ? 0 : previewMode ? 14 : SMOKE_COUNT;
    mesh.count = count;
    if (count === 0) return;

    const timeSec = frame / PART2_FPS;
    res.mat.opacity = 0.24 * Math.min(1.2, clamped);

    for (let i = 0; i < count; i++) {
      const s = res.seeds[i];
      const u = positiveMod(s.phase + timeSec / s.cycleSec, 1);
      const curlX = Math.sin(u * s.curlF + s.curlP) * 0.26 * u;
      const swayZ = valueNoise1D(u * 2.4 + i * 0.41, 'p2-sm-z') * 0.36 * u;

      const grow = s.s0 + (s.s1 - s.s0) * Math.pow(u, 0.76);
      const env = u < 0.12 ? u / 0.12 : u > 0.7 ? (1 - u) / 0.3 : 1;
      const sc = grow * env * clamped;

      res.dummy.position.set(
        ox + s.driftX * u * u + curlX,
        oy + s.riseH * u,
        oz + s.driftZ * u + swayZ,
      );
      res.dummy.rotation.set(u * s.rotSpd * 2.1, u * s.rotSpd * 3.2, 0);
      res.dummy.scale.set(sc * 0.9, sc * 1.12, sc * 0.9);
      res.dummy.updateMatrix();
      mesh.setMatrixAt(i, res.dummy.matrix);

      const warm = Math.max(0, 1 - u * 5.0) * 0.09;
      res.color.setRGB(s.shade + warm, s.shade + 0.03 + warm * 0.35, s.shade + 0.1);
      mesh.setColorAt(i, res.color);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
  }, [frame, ox, oy, oz, intensity, previewMode, res]);

  return (
    <instancedMesh
      ref={meshRef}
      args={[res.geo, res.mat, SMOKE_COUNT]}
      frustumCulled={false}
    />
  );
};

function createSoftMistTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(182, 210, 248, 0.38)');
  grad.addColorStop(0.46, 'rgba(140, 174, 222, 0.16)');
  grad.addColorStop(1, 'rgba(116, 148, 200, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export const Part2GroundMist: React.FC<{
  readonly center?: Vec3;
  readonly intensity?: number;
}> = ({ center = [0, 0, 0], intensity = 1 }) => {
  const frame = useCurrentFrame();
  const [cx, , cz] = center;

  const { seeds, tex } = useMemo(() => {
    const arr = Array.from({ length: 10 }, (_, i) => ({
      x0: seededRange('p2gm-x', -15, 15, i),
      z0: seededRange('p2gm-z', -18, 16, i),
      y: seededRange('p2gm-y', 0.34, 1.35, i),
      scale: seededRange('p2gm-sc', 10, 17, i),
      driftX: seededRange('p2gm-dx', 0.3, 0.82, i) * (i % 2 === 0 ? 1 : -1),
      rotY: seededRange('p2gm-ry', -0.35, 0.35, i),
      tint: seededRange('p2gm-t', 0.85, 1.0, i),
    }));
    return { seeds: arr, tex: createSoftMistTexture() };
  }, []);

  useEffect(() => {
    return () => {
      tex?.dispose();
    };
  }, [tex]);

  if (!tex || intensity <= 0.01) return null;
  const timeSec = frame / PART2_FPS;

  return (
    <group name="part2-ground-mist" frustumCulled={false}>
      {seeds.map((s, i) => {
        const px = cx + positiveMod(s.x0 + s.driftX * timeSec + 18, 36) - 18;
        const breathe = 0.86 + 0.14 * Math.sin(timeSec * 0.65 + i * 1.3);
        return (
          <mesh
            key={i}
            position={[px, s.y, cz + s.z0]}
            rotation={[0, s.rotY, 0]}
            frustumCulled={false}
          >
            <planeGeometry args={[s.scale, s.scale * 0.28]} />
            <meshBasicMaterial
              map={tex}
              color="#b4d2f8"
              transparent
              opacity={0.12 * intensity * breathe * s.tint}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.DoubleSide}
            />
          </mesh>
        );
      })}
    </group>
  );
};

function createFlameTongueTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([255, 160, 40, 255]), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  }
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const grad = ctx.createRadialGradient(64, 92, 4, 64, 70, 56);
    grad.addColorStop(0.0, 'rgba(255, 240, 175, 0.96)');
    grad.addColorStop(0.32, 'rgba(255, 155, 42, 0.88)');
    grad.addColorStop(0.68, 'rgba(220, 62, 16, 0.48)');
    grad.addColorStop(1.0, 'rgba(120, 18, 4, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(64, 8);
    ctx.bezierCurveTo(106, 46, 110, 96, 64, 120);
    ctx.bezierCurveTo(18, 96, 22, 46, 64, 8);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const FLAME_COUNT = 16;
const EMBER_COUNT = 26;

/**
 * Deterministic multi-layer engine-bay fire, rising sparks/embers, and pulsing warm light
 * anchored at the crushed Pajero hood seam. Strictly clamped colors prevent HDR Bloom NaN.
 */
export const Part2EngineFire: React.FC<{
  readonly origin: Vec3;
  readonly intensity?: number;
}> = ({ origin, intensity = 1 }) => {
  const frame = useCurrentFrame();
  const flameRef = useRef<THREE.InstancedMesh>(null);
  const emberRef = useRef<THREE.InstancedMesh>(null);
  const [ox, oy, oz] = origin;

  const res = useMemo(() => {
    const flameSeeds = Array.from({ length: FLAME_COUNT }, (_, i) => {
      const isCore = i < 6;
      return {
        dx: seededRange('p2fl-x', isCore ? -0.22 : -0.46, isCore ? 0.22 : 0.46, i),
        dz: seededRange('p2fl-z', isCore ? -0.18 : -0.34, isCore ? 0.18 : 0.34, i),
        baseW: isCore ? seededRange('p2fl-w', 0.24, 0.38, i) : seededRange('p2fl-w', 0.34, 0.56, i),
        baseH: isCore ? seededRange('p2fl-h', 0.42, 0.68, i) : seededRange('p2fl-h', 0.54, 0.92, i),
        freq: seededRange('p2fl-f', 7.5, 13.5, i),
        phase: seededRange('p2fl-p', 0, Math.PI * 2, i),
        rotY: (i / FLAME_COUNT) * Math.PI + seededRange('p2fl-ry', -0.25, 0.25, i),
        isCore,
      };
    });

    const emberSeeds = Array.from({ length: EMBER_COUNT }, (_, i) => ({
      phase: seededRandom('p2em-p', i),
      cycleSec: seededRange('p2em-c', 1.4, 2.8, i),
      riseH: seededRange('p2em-h', 1.4, 3.6, i),
      x0: seededRange('p2em-x', -0.45, 0.45, i),
      z0: seededRange('p2em-z', -0.35, 0.35, i),
      driftX: seededRange('p2em-dx', -0.85, -0.18, i),
      driftZ: seededRange('p2em-dz', -0.35, 0.45, i),
      size: seededRange('p2em-s', 0.018, 0.036, i),
      freq: seededRange('p2em-f', 4.5, 9.0, i),
    }));

    const flameGeo = createCrossedSplashGeometry();
    const flameTex = createFlameTongueTexture();
    const flameMat = new THREE.MeshBasicMaterial({
      map: flameTex,
      color: '#ffaa44',
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: true,
    });

    const emberGeo = new THREE.OctahedronGeometry(1, 0);
    const emberMat = new THREE.MeshBasicMaterial({
      color: '#ffbe55',
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: true,
    });

    return {
      flameSeeds,
      emberSeeds,
      flameGeo,
      flameTex,
      flameMat,
      emberGeo,
      emberMat,
      dummy: new THREE.Object3D(),
      color: new THREE.Color(),
    };
  }, []);

  useEffect(() => {
    return () => {
      res.flameGeo.dispose();
      res.flameTex.dispose();
      res.flameMat.dispose();
      res.emberGeo.dispose();
      res.emberMat.dispose();
    };
  }, [res]);

  const timeSec = frame / PART2_FPS;
  const lightFlicker =
    0.78 +
    0.16 * Math.sin(timeSec * 14.3) +
    0.11 * Math.cos(timeSec * 23.7 + 1.1) +
    0.07 * Math.sin(timeSec * 31.5 + 2.4);

  useLayoutEffect(() => {
    const clamped = Math.max(0, Math.min(1.5, intensity));

    if (flameRef.current) {
      flameRef.current.count = clamped <= 0.01 ? 0 : FLAME_COUNT;
      for (let i = 0; i < FLAME_COUNT; i++) {
        const s = res.flameSeeds[i];
        const flick =
          0.72 +
          0.22 * Math.sin(timeSec * s.freq + s.phase) +
          0.14 * Math.cos(timeSec * s.freq * 1.63 + s.phase * 1.7);
        const leanZ = Math.sin(timeSec * 5.2 + s.phase) * 0.14 + 0.16;

        res.dummy.position.set(ox + s.dx, oy - 0.16, oz + s.dz);
        res.dummy.rotation.set(Math.cos(timeSec * 4.4 + s.phase) * 0.09, s.rotY, leanZ);
        res.dummy.scale.set(
          s.baseW * (0.9 + 0.16 * flick) * clamped,
          s.baseH * flick * clamped,
          s.baseW * (0.9 + 0.16 * flick) * clamped,
        );
        res.dummy.updateMatrix();
        flameRef.current.setMatrixAt(i, res.dummy.matrix);

        if (s.isCore) {
          res.color.set('#ffd27d');
        } else {
          res.color.set('#ff6a1a');
        }
        flameRef.current.setColorAt(i, res.color);
      }
      flameRef.current.instanceMatrix.needsUpdate = true;
      if (flameRef.current.instanceColor) {
        flameRef.current.instanceColor.needsUpdate = true;
      }
    }

    if (emberRef.current) {
      emberRef.current.count = clamped <= 0.01 ? 0 : EMBER_COUNT;
      for (let i = 0; i < EMBER_COUNT; i++) {
        const e = res.emberSeeds[i];
        const u = positiveMod(e.phase + timeSec / e.cycleSec, 1);
        const env = u < 0.1 ? u / 0.1 : u > 0.72 ? (1 - u) / 0.28 : 1;
        const swirlX = Math.sin(u * e.freq + e.phase * 6.2) * 0.22 * u;
        const swirlZ = Math.cos(u * e.freq * 0.8 + e.phase * 4.1) * 0.18 * u;

        res.dummy.position.set(
          ox + e.x0 + e.driftX * u + swirlX,
          oy + e.riseH * u,
          oz + e.z0 + e.driftZ * u + swirlZ,
        );
        res.dummy.rotation.set(u * 4.5, u * 6.1, 0);
        const sz = e.size * env * clamped;
        res.dummy.scale.set(sz, sz * 1.4, sz);
        res.dummy.updateMatrix();
        emberRef.current.setMatrixAt(i, res.dummy.matrix);
      }
      emberRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [frame, timeSec, ox, oy, oz, intensity, res]);

  return (
    <group name="part2-pajero-engine-fire" frustumCulled={false}>
      <instancedMesh
        ref={flameRef}
        args={[res.flameGeo, res.flameMat, FLAME_COUNT]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={emberRef}
        args={[res.emberGeo, res.emberMat, EMBER_COUNT]}
        frustumCulled={false}
      />
      {/* Pulsing warm fire glow lighting crushed hood, smoke underside & wet asphalt puddles */}
      <pointLight
        position={[ox, oy + 0.42, oz - 0.12]}
        color="#ff7a22"
        intensity={Math.min(7.5, 5.4 * lightFlicker * intensity)}
        distance={11}
        decay={2}
      />
      {/* Subtle flickering orange reflection pool on wet asphalt right in front of Pajero bumper */}
      <mesh
        position={[ox + 0.18, 0.007, oz - 0.65]}
        rotation={[-Math.PI / 2, 0, -0.32]}
        frustumCulled={false}
      >
        <planeGeometry args={[2.9, 2.5]} />
        <meshBasicMaterial
          color="#ff6a18"
          transparent
          opacity={Math.min(0.28, 0.19 * lightFlicker * intensity)}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>
    </group>
  );
};
