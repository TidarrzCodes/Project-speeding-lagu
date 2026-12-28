import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useCurrentFrame, useVideoConfig } from 'remotion';
import * as THREE from 'three';
import { fbm3D, seededRandom, seededRange, seededSigned } from './prng';
import { ACT3_CRASH, getSimTimeSinceImpact, getSimulationTime } from './timeline';
import type { Vec3 } from './types';

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function positiveMod(v: number, m: number): number {
  return ((v % m) + m) % m;
}

/* ============================================================================
 * Shared Procedural Textures & Geometries (memoized & cleanly disposed)
 * ============================================================================ */

/** Creates a curved fan/ribbon BufferGeometry slicing outward like a real tire puddle water sheet. */
function createWaterSheetGeometry(
  length = 1.65,
  height = 0.62,
  outwardFlare = 0.58,
): THREE.BufferGeometry {
  const segU = 12;
  const segV = 6;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV; // 0 = road contact, 1 = top curling crest
    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU; // 0 = tire contact leading edge, 1 = trailing spray edge
      const z = u * length;
      const arch = Math.sin(u * Math.PI * 0.88);
      const y = v * height * (0.35 + 0.65 * arch) + 0.015;
      // Curves outward laterally as water rises and trails backward
      const x = Math.pow(v, 1.3) * outwardFlare * (0.35 + 0.65 * u) + u * 0.12;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * (segU + 1) + iu;
      const b = a + 1;
      const c = a + (segU + 1);
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Creates a miniature 6-sided flared crown-splash BufferGeometry (0.03-0.05m rain impact). */
function createMicroCrownGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.034, 0.012, 0.042, 6, 1, true);
  geo.translate(0, 0.021, 0);
  return geo;
}

/** Creates a soft radial fBM mist puff CanvasTexture for Rooster Tail Mist (zero hard edges). */
function createMistPuffTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1;
      const ny = (y / (size - 1)) * 2 - 1;
      const r = Math.sqrt(nx * nx + ny * ny);
      const radial = Math.pow(clamp01(1 - r), 2.1);
      const n = 0.65 + 0.35 * fbm3D(x * 0.14, y * 0.14, 2.7, 3, 'mist-puff');
      const alpha = Math.round(clamp01(radial * n) * 255);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = alpha;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

const WATER_SHEET_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const WATER_SHEET_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform vec3 uBaseColor;
  uniform vec3 uRimColor;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    // Flowing water-streak alpha erosion driven deterministically by uTime
    vec2 flowUv = vec2(vUv.x * 5.0 - uTime * 7.5, vUv.y * 6.5 - uTime * 2.2);
    float n1 = valueNoise(flowUv);
    float n2 = valueNoise(flowUv * 2.3 + vec2(3.1, 1.7));
    float streak = n1 * 0.65 + n2 * 0.35;

    // Soft envelope fading out at leading edge, trailing edge, and top crest
    float edgeU = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.28, vUv.x);
    float edgeV = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.25, vUv.y);
    float erosion = smoothstep(0.28 + vUv.y * 0.28, 0.78, streak);

    // Grazing-angle Fresnel & fake Mie backlit rim (clamped to [0,1] to prevent GLSL pow(neg) NaN in HDR Bloom)
    vec3 N = normalize(vNormalView);
    vec3 V = normalize(vViewPos);
    float fresnel = pow(clamp(1.0 - abs(dot(N, V)), 0.0, 1.0), 1.65);

    float alpha = edgeU * edgeV * erosion * (0.28 + 0.72 * fresnel) * uIntensity;
    if (alpha < 0.004) discard;

    vec3 col = mix(uBaseColor, uRimColor, clamp(fresnel * 0.85 + vUv.y * 0.35, 0.0, 1.0));
    gl_FragColor = vec4(col, alpha);
  }
`;

/* ============================================================================
 * 1. TireWaterSpray3Layer — Scene 2 Speeding (Lateral Sheet + Ballistic Droplets + Rooster Tail)
 * ============================================================================ */

export interface TireWaterSpray3LayerProps {
  /** Vehicle world position [x, y, z]. */
  readonly position: Vec3;
  /** Vehicle world Y rotation (yaw) in radians. */
  readonly rotationY?: number;
  /** Speed intensity [0..1.5] driving spray length, droplet speed, and mist density. */
  readonly intensity?: number;
  /** Density multiplier from renderQuality.ts (0.3 preview / 1.0 ultra). */
  readonly splashDensity?: number;
}

const TIRE_DROPLET_MAX = 360;
const ROOSTER_MIST_MAX = 110;

interface TireDropletSeed {
  readonly wheelIdx: number; // 0:FL, 1:FR, 2:RL, 3:RR
  readonly phase: number;
  readonly life: number;
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
  readonly radius: number;
}

interface MistSeed {
  readonly side: -1 | 1;
  readonly phase: number;
  readonly life: number;
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
  readonly baseScale: number;
}

const PAJERO_WHEEL_OFFSETS: readonly Vec3[] = [
  [-0.92, 0.04, -1.35], // Front-Left
  [0.92, 0.04, -1.35], // Front-Right
  [-0.92, 0.04, 1.38], // Rear-Left
  [0.92, 0.04, 1.38], // Rear-Right
];

export const TireWaterSpray3Layer: React.FC<TireWaterSpray3LayerProps> = ({
  position,
  rotationY = 0,
  intensity = 1,
  splashDensity = 1,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const dropletRef = useRef<THREE.InstancedMesh>(null);
  const mistRef = useRef<THREE.InstancedMesh>(null);

  const activeDroplets = Math.max(24, Math.floor(TIRE_DROPLET_MAX * splashDensity));
  const activeMist = Math.max(20, Math.floor(ROOSTER_MIST_MAX * splashDensity));

  const res = useMemo(() => {
    const sheetGeo = createWaterSheetGeometry(1.55, 0.56, 0.52);

    const makeSheetMat = (baseHex: string, rimHex: string) =>
      new THREE.ShaderMaterial({
        vertexShader: WATER_SHEET_VERT,
        fragmentShader: WATER_SHEET_FRAG,
        uniforms: {
          uTime: { value: 0 },
          uIntensity: { value: 0.45 },
          uBaseColor: { value: new THREE.Color(baseHex) },
          uRimColor: { value: new THREE.Color(rimHex) },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });

    // Front sheets catch 6000K cool LED headlight rim; rear sheets catch crimson taillight Mie glow
    const frontSheetMat = makeSheetMat('#3b5f8c', '#d8ecff');
    const rearSheetMat = makeSheetMat('#4a1420', '#ff3040');

    const dropletGeo = new THREE.BoxGeometry(0.018, 0.018, 0.14);
    const dropletMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.04,
      metalness: 0.12,
      envMapIntensity: 2.2,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const mistTex = createMistPuffTexture();
    const mistGeo = new THREE.PlaneGeometry(1, 1);
    const mistMat = new THREE.MeshBasicMaterial({
      map: mistTex ?? undefined,
      color: '#ffffff',
      transparent: true,
      opacity: 0.15,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    const dropletSeeds: TireDropletSeed[] = Array.from(
      { length: TIRE_DROPLET_MAX },
      (_, i) => {
        const wheelIdx = i % 4;
        const sideSign = wheelIdx % 2 === 0 ? -1 : 1;
        const isRear = wheelIdx >= 2;
        return {
          wheelIdx,
          phase: seededRandom('td-ph', i),
          life: seededRange('td-lf', 0.24, 0.56, i),
          vx: sideSign * seededRange('td-vx', 1.1, 3.6, i),
          vy: seededRange('td-vy', isRear ? 1.8 : 1.1, isRear ? 4.4 : 2.9, i),
          vz: seededRange('td-vz', isRear ? 5.5 : 3.2, isRear ? 11.5 : 6.8, i),
          radius: seededRange('td-rd', 0.65, 1.55, i),
        };
      },
    );

    const mistSeeds: MistSeed[] = Array.from({ length: ROOSTER_MIST_MAX }, (_, i) => ({
      side: i % 2 === 0 ? -1 : 1,
      phase: seededRandom('rm-ph', i),
      life: seededRange('rm-lf', 0.36, 0.72, i),
      vx: (i % 2 === 0 ? -1 : 1) * seededRange('rm-vx', 0.25, 1.15, i),
      vy: seededRange('rm-vy', 0.65, 1.85, i),
      vz: seededRange('rm-vz', 4.8, 9.8, i),
      baseScale: seededRange('rm-sc', 0.55, 1.45, i),
    }));

    return {
      sheetGeo,
      frontSheetMat,
      rearSheetMat,
      dropletGeo,
      dropletMat,
      mistTex,
      mistGeo,
      mistMat,
      dropletSeeds,
      mistSeeds,
      dummy: new THREE.Object3D(),
      velVec: new THREE.Vector3(),
      zAxis: new THREE.Vector3(0, 0, 1),
      colorScratch: new THREE.Color(),
    };
  }, []);

  useEffect(() => {
    return () => {
      res.sheetGeo.dispose();
      res.frontSheetMat.dispose();
      res.rearSheetMat.dispose();
      res.dropletGeo.dispose();
      res.dropletMat.dispose();
      res.mistTex?.dispose();
      res.mistGeo.dispose();
      res.mistMat.dispose();
    };
  }, [res]);

  useLayoutEffect(() => {
    const timeSec = frame / fps;
    const clampedI = clamp01(intensity);
    const streetlampPulse = 0.5 + 0.5 * Math.sin(timeSec * 3.8);

    // Update Layer A Lateral Water Sheet uniforms
    res.frontSheetMat.uniforms.uTime.value = timeSec;
    res.frontSheetMat.uniforms.uIntensity.value = clampedI * 0.52;
    res.rearSheetMat.uniforms.uTime.value = timeSec;
    res.rearSheetMat.uniforms.uIntensity.value = clampedI * 0.58;

    const { dummy, velVec, zAxis, colorScratch } = res;
    const gravity = -9.8;

    // Update Layer B Ballistic Velocity-Stretched Water Droplets
    if (dropletRef.current) {
      for (let i = 0; i < activeDroplets; i++) {
        const s = res.dropletSeeds[i];
        const age = positiveMod(timeSec + s.phase * s.life, s.life);
        const u = age / s.life;
        const w = PAJERO_WHEEL_OFFSETS[s.wheelIdx];

        const px = w[0] + s.vx * age;
        const py = Math.max(0.02, w[1] + s.vy * age + 0.5 * gravity * age * age);
        const pz = w[2] + s.vz * age;

        // Instantaneous velocity vector for true velocity-stretched droplet orientation
        const vx = s.vx;
        const vy = s.vy + gravity * age;
        const vz = s.vz;
        const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
        velVec.set(vx, vy, vz).normalize();

        const fade = Math.max(0.01, Math.sin(u * Math.PI) * clampedI);
        const stretch = Math.max(0.01, Math.min(2.6, 0.55 + speed * 0.14) * s.radius * fade);

        dummy.position.set(px, py, pz);
        dummy.quaternion.setFromUnitVectors(zAxis, velVec);
        dummy.scale.set(s.radius * fade, s.radius * fade, stretch);
        dummy.updateMatrix();
        dropletRef.current.setMatrixAt(i, dummy.matrix);

        // Night backlit scattering: crimson taillight behind rear wheels, 6000K LED / amber lamp on front
        if (s.wheelIdx >= 2) {
          colorScratch.setRGB(0.95, 0.16 + 0.12 * u, 0.2 + 0.14 * u);
        } else {
          const warm = streetlampPulse * 0.45;
          colorScratch.setRGB(
            0.72 + warm * 0.28,
            0.82 - warm * 0.12,
            0.98 - warm * 0.42,
          );
        }
        dropletRef.current.setColorAt(i, colorScratch);
      }
      dropletRef.current.count = activeDroplets;
      dropletRef.current.instanceMatrix.needsUpdate = true;
      if (dropletRef.current.instanceColor) {
        dropletRef.current.instanceColor.needsUpdate = true;
      }
    }

    // Update Layer C Rooster Tail Mist (crimson backlit mist billowing behind rear wheels)
    if (mistRef.current) {
      for (let i = 0; i < activeMist; i++) {
        const s = res.mistSeeds[i];
        const age = positiveMod(timeSec + s.phase * s.life, s.life);
        const u = age / s.life;
        const wx = s.side * 0.88;
        const px = wx + s.vx * age;
        const py = 0.22 + s.vy * age * (1 - 0.35 * u);
        const pz = 1.65 + s.vz * age;

        const scale = s.baseScale * (0.45 + 1.35 * u) * Math.sin(u * Math.PI) * clampedI;
        dummy.position.set(px, py, pz);
        dummy.rotation.set(0, 0, age * 1.4 * s.side);
        dummy.scale.set(scale, scale, 1);
        dummy.updateMatrix();
        mistRef.current.setMatrixAt(i, dummy.matrix);

        // Rich crimson taillight Mie glow near rear bumper fading to moody slate mist further back
        const redGlow = Math.exp(-u * 1.8);
        colorScratch.setRGB(
          0.28 + 0.72 * redGlow,
          0.14 + 0.12 * (1 - redGlow),
          0.2 + 0.22 * (1 - redGlow),
        );
        mistRef.current.setColorAt(i, colorScratch);
      }
      mistRef.current.count = activeMist;
      mistRef.current.instanceMatrix.needsUpdate = true;
      if (mistRef.current.instanceColor) {
        mistRef.current.instanceColor.needsUpdate = true;
      }
    }
  }, [frame, fps, intensity, activeDroplets, activeMist, res]);

  if (splashDensity <= 0) {
    return null;
  }

  return (
    <group
      visible={intensity > 0.02}
      position={position}
      rotation={[0, rotationY, 0]}
      name="tire-water-spray-3layer"
      frustumCulled={false}
    >
      {/* Layer A: 4 Curved Lateral Water Sheets slicing puddles outward from each tire */}
      <mesh
        geometry={res.sheetGeo}
        material={res.frontSheetMat}
        position={[-0.95, 0, -1.25]}
        scale={[-1, 1, 1]}
        frustumCulled={false}
      />
      <mesh
        geometry={res.sheetGeo}
        material={res.frontSheetMat}
        position={[0.95, 0, -1.25]}
        frustumCulled={false}
      />
      <mesh
        geometry={res.sheetGeo}
        material={res.rearSheetMat}
        position={[-0.95, 0, 1.35]}
        scale={[-1.15, 1.25, 1.2]}
        frustumCulled={false}
      />
      <mesh
        geometry={res.sheetGeo}
        material={res.rearSheetMat}
        position={[0.95, 0, 1.35]}
        scale={[1.15, 1.25, 1.2]}
        frustumCulled={false}
      />

      {/* Layer B: Ballistic velocity-stretched water droplets */}
      <instancedMesh
        ref={dropletRef}
        args={[res.dropletGeo, res.dropletMat, TIRE_DROPLET_MAX]}
        frustumCulled={false}
      />

      {/* Layer C: Soft crimson-lit Rooster Tail mist */}
      <instancedMesh
        ref={mistRef}
        args={[res.mistGeo, res.mistMat, ROOSTER_MIST_MAX]}
        frustumCulled={false}
      />
    </group>
  );
};

/* ============================================================================
 * 2. MicroCrownSplashes — 4-8 frame vertical rain impact crowns on asphalt & car panels
 * ============================================================================ */

export interface MicroCrownSplashesProps {
  /** World-space center [x, y, z] of the splash footprint. */
  readonly center: Vec3;
  /** Half-width (X) and half-depth (Z) of the spawn area in meters. */
  readonly area?: readonly [number, number];
  /** Maximum simultaneous micro-crown instances (scaled by splashDensity). */
  readonly maxCount?: number;
  /** Density multiplier from renderQuality.ts (0.3 preview / 1.0 ultra). */
  readonly splashDensity?: number;
  /** Seed namespace so road & vehicle roofs never overlap patterns. */
  readonly seedTag?: string;
}

export const MicroCrownSplashes: React.FC<MicroCrownSplashesProps> = ({
  center,
  area = [7.4, 18.0],
  maxCount = 240,
  splashDensity = 1,
  seedTag = 'road-crown',
}) => {
  const frame = useCurrentFrame();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const activeCount = Math.max(12, Math.floor(maxCount * splashDensity));

  const res = useMemo(() => {
    const geo = createMicroCrownGeometry();
    const mat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.04,
      metalness: 0.12,
      envMapIntensity: 2.0,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const seeds = Array.from({ length: maxCount }, (_, i) => ({
      nx: seededSigned(`${seedTag}-x`, i),
      nz: seededSigned(`${seedTag}-z`, i),
      lifeFrames: Math.floor(seededRange(`${seedTag}-lf`, 4, 9, i)),
      phaseFrames: Math.floor(seededRange(`${seedTag}-ph`, 0, 200, i)),
      scale: seededRange(`${seedTag}-sc`, 0.7, 1.35, i),
      warmBias: seededRandom(`${seedTag}-wb`, i),
    }));
    return {
      geo,
      mat,
      seeds,
      dummy: new THREE.Object3D(),
      colorScratch: new THREE.Color(),
    };
  }, [maxCount, seedTag]);

  useEffect(() => {
    return () => {
      res.geo.dispose();
      res.mat.dispose();
    };
  }, [res]);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const { dummy, colorScratch } = res;
    const [cx, cy, cz] = center;
    const [hx, hz] = area;

    for (let i = 0; i < activeCount; i++) {
      const s = res.seeds[i];
      const cycle = Math.floor((frame + s.phaseFrames) / s.lifeFrames);
      const localF = (frame + s.phaseFrames) % s.lifeFrames;
      const u = localF / s.lifeFrames; // 0..1 over 4-8 frames

      // Re-seed horizontal position every cycle so splashes dance naturally across puddles
      const jx = seededSigned(`${seedTag}-cx-${i}`, cycle) * hx;
      const jz = seededSigned(`${seedTag}-cz-${i}`, cycle) * hz;
      const arc = Math.sin(u * Math.PI);
      const scXZ = Math.max(0.02, (0.45 + 0.85 * u) * s.scale);
      const scY = Math.max(0.02, arc * s.scale);

      dummy.position.set(cx + jx, arc < 0.02 ? -999 : cy + 0.004, cz + jz);
      dummy.rotation.set(0, (cycle + i) * 1.1, 0);
      dummy.scale.set(scXZ, scY, scXZ);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      // Subtle cool LED vs warm amber streetlamp glint on each crown
      if (s.warmBias > 0.65) {
        colorScratch.setRGB(0.95, 0.74, 0.45);
      } else {
        colorScratch.setRGB(0.76, 0.88, 1.0);
      }
      mesh.setColorAt(i, colorScratch);
    }

    mesh.count = activeCount;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
  }, [frame, center, area, activeCount, seedTag, res]);

  if (splashDensity <= 0) {
    return null;
  }

  return (
    <instancedMesh
      ref={meshRef}
      args={[res.geo, res.mat, maxCount]}
      frustumCulled={false}
    />
  );
};

/* ============================================================================
 * 3. SlowMoCrashPuddleBurst — Scene 3 Dramatic Slow-Mo Water Explosion (2:08-2:25)
 * ============================================================================ */

export interface SlowMoCrashPuddleBurstProps {
  /** World-space origin of the impact puddle burst. */
  readonly origin: Vec3;
  /** Impact frame (defaults to ACT3_CRASH.IMPACT_FRAME = 2820). */
  readonly impactFrame?: number;
  /** Density multiplier from renderQuality.ts (0.3 preview / 1.0 ultra). */
  readonly splashDensity?: number;
}

const BURST_DROPLET_MAX = 540;

interface BurstDropletSeed {
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
  readonly delay: number;
  readonly scale: number;
  readonly warmMix: number;
}

export const SlowMoCrashPuddleBurst: React.FC<SlowMoCrashPuddleBurstProps> = ({
  origin,
  impactFrame = ACT3_CRASH.IMPACT_FRAME,
  splashDensity = 1,
}) => {
  const frame = useCurrentFrame();
  const dropletRef = useRef<THREE.InstancedMesh>(null);
  const activeCount = Math.max(90, Math.floor(BURST_DROPLET_MAX * splashDensity));

  const res = useMemo(() => {
    const dropletGeo = new THREE.BoxGeometry(0.022, 0.022, 0.16);
    const dropletMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.04,
      metalness: 0.12,
      envMapIntensity: 2.2,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const sheetGeo = createWaterSheetGeometry(2.6, 1.65, 1.15);
    const sheetMat = new THREE.ShaderMaterial({
      vertexShader: WATER_SHEET_VERT,
      fragmentShader: WATER_SHEET_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0.65 },
        uBaseColor: { value: new THREE.Color('#4a6e9e') },
        uRimColor: { value: new THREE.Color('#ffbe6b') }, // warm 3200K truck halogen & spark rim
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    const seeds: BurstDropletSeed[] = Array.from(
      { length: BURST_DROPLET_MAX },
      (_, i) => {
        const ang = seededRange('sb-a', 0, Math.PI * 2, i);
        const spd = seededRange('sb-sp', 2.4, 11.2, i);
        const elev = seededRange('sb-el', 0.22, 1.15, i);
        return {
          vx: Math.cos(ang) * Math.cos(elev) * spd,
          vy: Math.sin(elev) * spd + 1.8,
          vz: Math.sin(ang) * Math.cos(elev) * spd,
          delay: seededRange('sb-dl', 0, 0.14, i),
          scale: seededRange('sb-sc', 0.65, 1.85, i),
          warmMix: seededRandom('sb-wm', i),
        };
      },
    );

    return {
      dropletGeo,
      dropletMat,
      sheetGeo,
      sheetMat,
      seeds,
      dummy: new THREE.Object3D(),
      velVec: new THREE.Vector3(),
      zAxis: new THREE.Vector3(0, 0, 1),
      colorScratch: new THREE.Color(),
    };
  }, []);

  useEffect(() => {
    return () => {
      res.dropletGeo.dispose();
      res.dropletMat.dispose();
      res.sheetGeo.dispose();
      res.sheetMat.dispose();
    };
  }, [res]);

  const simTime = frame >= impactFrame ? getSimTimeSinceImpact(frame) : -1;

  useLayoutEffect(() => {
    const mesh = dropletRef.current;
    if (!mesh || simTime < 0) return;

    const sheetEnvelope = clamp01(simTime * 3.5) * Math.exp(-simTime * 1.15);
    res.sheetMat.uniforms.uTime.value = simTime * 1.25;
    res.sheetMat.uniforms.uIntensity.value = sheetEnvelope * 0.72;

    const { dummy, velVec, zAxis, colorScratch } = res;
    const [ox, oy, oz] = origin;
    const gravity = -9.8;

    for (let i = 0; i < activeCount; i++) {
      const s = res.seeds[i];
      const dt = simTime - s.delay;
      if (dt <= 0) {
        dummy.position.set(0, -999, 0);
        dummy.quaternion.identity();
        dummy.scale.set(0.01, 0.01, 0.01);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        colorScratch.setRGB(0.7, 0.8, 0.95);
        mesh.setColorAt(i, colorScratch);
        continue;
      }

      const drag = Math.exp(-dt * 0.45);
      const px = ox + s.vx * dt * drag;
      const py = Math.max(0.03, oy + s.vy * dt + 0.5 * gravity * dt * dt);
      const pz = oz + s.vz * dt * drag;

      const vx = s.vx * drag;
      const vy = s.vy + gravity * dt;
      const vz = s.vz * drag;
      const spd = Math.max(0.01, Math.sqrt(vx * vx + vy * vy + vz * vz));
      velVec.set(vx / spd, vy / spd, vz / spd);

      const lifeFade = Math.max(0.01, Math.exp(-dt * 0.65));
      const stretch = Math.max(0.01, Math.min(2.4, 0.5 + spd * 0.16) * s.scale * lifeFade);

      dummy.position.set(px, py, pz);
      dummy.quaternion.setFromUnitVectors(zAxis, velVec);
      dummy.scale.set(
        Math.max(0.01, s.scale * lifeFade),
        Math.max(0.01, s.scale * lifeFade),
        stretch,
      );
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      // Reflect fiery orange crash sparks & 3200K truck halogen mixed with cool wet night sheen
      const sparkGlow = Math.exp(-dt * 1.8) * s.warmMix;
      colorScratch.setRGB(
        0.72 + 0.28 * sparkGlow,
        0.78 + 0.02 * sparkGlow,
        0.96 - 0.58 * sparkGlow,
      );
      mesh.setColorAt(i, colorScratch);
    }

    mesh.count = activeCount;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
  }, [simTime, origin, activeCount, res]);

  if (simTime < 0 || splashDensity <= 0) {
    return null;
  }

  const sheetGrowth = 0.35 + Math.min(1.6, simTime * 2.4);

  return (
    <group name="slowmo-crash-puddle-burst">
      {/* 4 fanning slow-mo water sheets erupting from the impact puddle */}
      {[0, 1.55, 3.1, 4.7].map((ang, idx) => (
        <mesh
          key={idx}
          geometry={res.sheetGeo}
          material={res.sheetMat}
          position={[origin[0], 0.02, origin[2]]}
          rotation={[0, ang, 0]}
          scale={[sheetGrowth, sheetGrowth, sheetGrowth]}
          frustumCulled={false}
        />
      ))}

      {/* 540 slow-mo velocity-stretched floating water droplets catching DoF bokeh & spark glow */}
      <instancedMesh
        ref={dropletRef}
        args={[res.dropletGeo, res.dropletMat, BURST_DROPLET_MAX]}
        frustumCulled={false}
      />
    </group>
  );
};
