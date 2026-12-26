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

/* ============================================================================
 * 1. Part2RainSystem — Linear-time falling diagonal rain + wet asphalt ripples
 * ============================================================================ */

export interface Part2RainSystemProps {
  /** World-space center around which the rain volume wraps. Defaults to [0, 0, 0]. */
  readonly center?: Vec3;
  /** Rain density / opacity multiplier in [0, 1.5]. Defaults to 1. */
  readonly intensity?: number;
  /** Lightweight Studio preview mode (reduces active instance counts). Defaults to false. */
  readonly previewMode?: boolean;
}

const PART2_RAIN_COUNT = 1000;
const PART2_SPLASH_COUNT = 150;
const RAIN_VOLUME_W = 34;
const RAIN_VOLUME_H = 22;
const RAIN_VOLUME_D = 42;
const RAIN_Z_MIN = -24;

interface RainSeed {
  readonly x0: number;
  readonly y0: number;
  readonly z0: number;
  readonly fallSpeed: number;
  readonly windX: number;
  readonly windZ: number;
  readonly baseLen: number;
  readonly thickness: number;
}

interface RippleSeed {
  readonly x0: number;
  readonly z0: number;
  readonly phase: number;
  readonly rate: number;
  readonly maxRadius: number;
}

export const Part2RainSystem: React.FC<Part2RainSystemProps> = ({
  center = [0, 0, 0],
  intensity = 1,
  previewMode = false,
}) => {
  const frame = useCurrentFrame();
  const rainRef = useRef<THREE.InstancedMesh>(null);
  const rippleRef = useRef<THREE.InstancedMesh>(null);
  const [cx, cy, cz] = center;

  const res = useMemo(() => {
    const rainSeeds: RainSeed[] = [];
    for (let i = 0; i < PART2_RAIN_COUNT; i++) {
      const stratum = i % 3; // 0: foreground thick, 1: midground crisp, 2: background fine
      const thickness =
        stratum === 0
          ? seededRange('p2-r-thk', 0.012, 0.018, i)
          : stratum === 1
            ? seededRange('p2-r-thk', 0.008, 0.013, i)
            : seededRange('p2-r-thk', 0.005, 0.009, i);
      const baseLen =
        stratum === 0
          ? seededRange('p2-r-len', 0.62, 1.02, i)
          : stratum === 1
            ? seededRange('p2-r-len', 0.4, 0.72, i)
            : seededRange('p2-r-len', 0.26, 0.48, i);

      rainSeeds.push({
        x0: seededRange('p2-r-x0', -RAIN_VOLUME_W * 0.5, RAIN_VOLUME_W * 0.5, i),
        y0: seededRange('p2-r-y0', 0, RAIN_VOLUME_H, i),
        z0: seededRange('p2-r-z0', 0, RAIN_VOLUME_D, i),
        fallSpeed:
          seededRange('p2-r-spd', 15.0, 22.5, i) *
          (stratum === 0 ? 1.12 : stratum === 2 ? 0.84 : 1.0),
        // Consistent slight diagonal night-rain slant with subtle per-drop variance
        windX: -1.45 + seededSigned('p2-r-wx', i) * 0.45,
        windZ: -0.65 + seededSigned('p2-r-wz', i) * 0.35,
        baseLen,
        thickness,
      });
    }

    const rippleSeeds: RippleSeed[] = [];
    for (let i = 0; i < PART2_SPLASH_COUNT; i++) {
      rippleSeeds.push({
        x0: seededRange('p2-sp-x0', -10.0, 10.0, i),
        z0: seededRange('p2-sp-z0', -18.0, 14.0, i),
        phase: seededRandom('p2-sp-ph', i),
        rate: seededRange('p2-sp-rt', 1.6, 2.8, i),
        maxRadius: seededRange('p2-sp-rad', 0.13, 0.27, i),
      });
    }

    const rainGeo = new THREE.BoxGeometry(1, 1, 1);
    const rippleGeo = new THREE.RingGeometry(0.84, 1.0, 20);
    rippleGeo.rotateX(-Math.PI / 2);

    const rainMat = new THREE.MeshBasicMaterial({
      color: '#bedaff',
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const rippleMat = new THREE.MeshBasicMaterial({
      color: '#b0d0ff',
      transparent: true,
      opacity: 0.15,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    return {
      rainSeeds,
      rippleSeeds,
      rainGeo,
      rippleGeo,
      rainMat,
      rippleMat,
      dummy: new THREE.Object3D(),
    };
  }, []);

  useEffect(() => {
    return () => {
      res.rainGeo.dispose();
      res.rippleGeo.dispose();
      res.rainMat.dispose();
      res.rippleMat.dispose();
    };
  }, [res]);

  useLayoutEffect(() => {
    const rainMesh = rainRef.current;
    const rippleMesh = rippleRef.current;
    const timeSec = frame / PART2_FPS;
    const clampedIntensity = Math.max(0, Math.min(1.5, intensity));

    const maxRain = previewMode ? 420 : PART2_RAIN_COUNT;
    const maxRipple = previewMode ? 60 : PART2_SPLASH_COUNT;
    const activeRain = Math.min(
      maxRain,
      Math.round(maxRain * Math.min(1, clampedIntensity)),
    );

    res.rainMat.opacity = 0.44 * Math.min(1.2, clampedIntensity);
    res.rippleMat.opacity = 0.15 * Math.min(1.2, clampedIntensity);

    if (rainMesh) {
      rainMesh.count = maxRain;
      for (let i = 0; i < maxRain; i++) {
        if (i >= activeRain || clampedIntensity <= 0.001) {
          res.dummy.position.set(0, -100, 0);
          res.dummy.scale.set(0, 0, 0);
          res.dummy.updateMatrix();
          rainMesh.setMatrixAt(i, res.dummy.matrix);
          continue;
        }

        const s = res.rainSeeds[i];
        const y = positiveMod(s.y0 - s.fallSpeed * timeSec, RAIN_VOLUME_H);
        const x =
          positiveMod(
            s.x0 + s.windX * timeSec + RAIN_VOLUME_W * 0.5,
            RAIN_VOLUME_W,
          ) -
          RAIN_VOLUME_W * 0.5;
        const z =
          RAIN_Z_MIN +
          positiveMod(s.z0 + s.windZ * timeSec, RAIN_VOLUME_D);

        // Align streak tilt strictly with its fall + wind vector
        const tiltZ = Math.atan2(s.windX, s.fallSpeed);
        const tiltX = -Math.atan2(s.windZ, s.fallSpeed);

        res.dummy.position.set(cx + x, cy + y, cz + z);
        res.dummy.rotation.set(tiltX, 0, tiltZ);
        res.dummy.scale.set(s.thickness, s.baseLen, s.thickness);
        res.dummy.updateMatrix();
        rainMesh.setMatrixAt(i, res.dummy.matrix);
      }
      rainMesh.instanceMatrix.needsUpdate = true;
    }

    if (rippleMesh) {
      rippleMesh.count = maxRipple;
      for (let i = 0; i < maxRipple; i++) {
        const s = res.rippleSeeds[i];
        const cycle = positiveMod(s.phase + timeSec * s.rate, 1);
        const radius = s.maxRadius * (0.18 + 0.82 * cycle);
        const fade = cycle < 0.84 ? 1 : (1 - cycle) / 0.16;
        const vis = clampedIntensity > 0.05 ? fade : 0;

        res.dummy.position.set(cx + s.x0, 0.009, cz + s.z0);
        res.dummy.rotation.set(0, 0, 0);
        res.dummy.scale.set(radius * vis, 1, radius * vis);
        res.dummy.updateMatrix();
        rippleMesh.setMatrixAt(i, res.dummy.matrix);
      }
      rippleMesh.instanceMatrix.needsUpdate = true;
    }
  }, [frame, cx, cy, cz, intensity, previewMode, res]);

  return (
    <group name="part2-rain-system">
      <instancedMesh
        ref={rainRef}
        args={[res.rainGeo, res.rainMat, PART2_RAIN_COUNT]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={rippleRef}
        args={[res.rippleGeo, res.rippleMat, PART2_SPLASH_COUNT]}
        frustumCulled={false}
      />
    </group>
  );
};

/* ============================================================================
 * 2. Part2AftermathSmoke — Thin curling gray/blue engine smoke from Pajero hood
 * ============================================================================ */

export interface Part2AftermathSmokeProps {
  /** World-space origin at the wrecked Pajero engine hood [x, y, z]. */
  readonly origin: Vec3;
  /** Density / visibility multiplier in [0, 1.5]. Defaults to 1. */
  readonly intensity?: number;
  /** Lightweight Studio preview mode (reduces puff count). Defaults to false. */
  readonly previewMode?: boolean;
}

const PART2_SMOKE_COUNT = 52;

interface SmokePuffSeed {
  readonly phase: number;
  readonly cycleSec: number;
  readonly riseHeight: number;
  readonly driftX: number;
  readonly driftZ: number;
  readonly curlFreq: number;
  readonly curlPhase: number;
  readonly startScale: number;
  readonly endScale: number;
  readonly rotSpeed: number;
  readonly shade: number;
}

export const Part2AftermathSmoke: React.FC<Part2AftermathSmokeProps> = ({
  origin,
  intensity = 1,
  previewMode = false,
}) => {
  const frame = useCurrentFrame();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const [ox, oy, oz] = origin;

  const res = useMemo(() => {
    const seeds: SmokePuffSeed[] = [];
    for (let i = 0; i < PART2_SMOKE_COUNT; i++) {
      seeds.push({
        phase: i / PART2_SMOKE_COUNT + seededRange('p2-sm-ph', -0.015, 0.015, i),
        cycleSec: seededRange('p2-sm-cyc', 4.8, 7.2, i),
        riseHeight: seededRange('p2-sm-h', 4.6, 7.8, i),
        // Slight night-breeze drift matching the diagonal rain slant
        driftX: seededRange('p2-sm-dx', -1.45, -0.55, i),
        driftZ: seededRange('p2-sm-dz', -0.7, 0.9, i),
        curlFreq: seededRange('p2-sm-cf', 3.4, 5.4, i),
        curlPhase: seededRange('p2-sm-cp', 0, Math.PI * 2, i),
        startScale: seededRange('p2-sm-s0', 0.11, 0.19, i),
        endScale: seededRange('p2-sm-s1', 0.56, 0.94, i),
        rotSpeed: seededSigned('p2-sm-rs', i) * 0.72,
        shade: seededRange('p2-sm-sh', 0.24, 0.38, i),
      });
    }

    const geo = new THREE.IcosahedronGeometry(0.48, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.96,
      metalness: 0.0,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });

    return {
      seeds,
      geo,
      mat,
      dummy: new THREE.Object3D(),
      colorScratch: new THREE.Color(),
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

    const timeSec = frame / PART2_FPS;
    const clamped = Math.max(0, Math.min(1.5, intensity));
    const activeCount = previewMode ? 26 : PART2_SMOKE_COUNT;
    res.mat.opacity = 0.22 * Math.min(1.2, clamped);
    mesh.count = activeCount;

    for (let i = 0; i < activeCount; i++) {
      const s = res.seeds[i];
      if (clamped <= 0.01) {
        res.dummy.position.set(0, -100, 0);
        res.dummy.scale.set(0, 0, 0);
        res.dummy.updateMatrix();
        mesh.setMatrixAt(i, res.dummy.matrix);
        res.colorScratch.setRGB(s.shade, s.shade, s.shade + 0.06);
        mesh.setColorAt(i, res.colorScratch);
        continue;
      }

      const u = positiveMod(s.phase + timeSec / s.cycleSec, 1);
      const curlX = Math.sin(u * s.curlFreq + s.curlPhase) * 0.28 * u;
      const swayZ = valueNoise1D(u * 2.4 + i * 0.41, 'p2-sm-sway') * 0.38 * u;

      const px = ox + s.driftX * u * u + curlX;
      const py = oy + s.riseHeight * u;
      const pz = oz + s.driftZ * u + swayZ;

      const grow = s.startScale + (s.endScale - s.startScale) * Math.pow(u, 0.76);
      const envelope =
        u < 0.12
          ? u / 0.12
          : u > 0.7
            ? (1 - u) / 0.3
            : 1;
      const sc = grow * envelope * Math.min(1.25, clamped);

      res.dummy.position.set(px, py, pz);
      res.dummy.rotation.set(u * s.rotSpeed * 2.2, u * s.rotSpeed * 3.4, 0);
      res.dummy.scale.set(sc * 0.9, sc * 1.12, sc * 0.9);
      res.dummy.updateMatrix();
      mesh.setMatrixAt(i, res.dummy.matrix);

      // Thin cool gray-blue engine steam with faint warm ember hint right at hood vent
      const hoodWarm = Math.max(0, 1 - u * 5.0) * 0.1;
      res.colorScratch.setRGB(
        s.shade + hoodWarm,
        s.shade + 0.03 + hoodWarm * 0.35,
        s.shade + 0.11,
      );
      mesh.setColorAt(i, res.colorScratch);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
  }, [frame, ox, oy, oz, intensity, previewMode, res]);

  return (
    <instancedMesh
      ref={meshRef}
      name="part2-aftermath-smoke"
      args={[res.geo, res.mat, PART2_SMOKE_COUNT]}
      frustumCulled={false}
    />
  );
};

/* ============================================================================
 * 3. Part2GroundMist — Soft low-lying drifting rain mist planes
 * ============================================================================ */

export interface Part2GroundMistProps {
  /** World-space center anchor for the mist sheets. Defaults to [0, 0, 0]. */
  readonly center?: Vec3;
  /** Mist opacity multiplier [0..1.5]. Defaults to 1. */
  readonly intensity?: number;
}

const PART2_MIST_COUNT = 10;

interface MistPlaneSeed {
  readonly x0: number;
  readonly z0: number;
  readonly y: number;
  readonly scale: number;
  readonly driftX: number;
  readonly rotY: number;
  readonly tint: number;
}

function createPart2MistTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(182, 210, 248, 0.4)');
  grad.addColorStop(0.46, 'rgba(140, 174, 222, 0.17)');
  grad.addColorStop(1, 'rgba(116, 148, 200, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export const Part2GroundMist: React.FC<Part2GroundMistProps> = ({
  center = [0, 0, 0],
  intensity = 1,
}) => {
  const frame = useCurrentFrame();
  const [cx, , cz] = center;

  const { seeds, tex } = useMemo(() => {
    const arr: MistPlaneSeed[] = [];
    for (let i = 0; i < PART2_MIST_COUNT; i++) {
      arr.push({
        x0: seededRange('p2-mist-x', -14, 14, i),
        z0: seededRange('p2-mist-z', -24, 10, i),
        y: seededRange('p2-mist-y', 0.34, 1.4, i),
        scale: seededRange('p2-mist-sc', 9.5, 17.5, i),
        driftX: seededRange('p2-mist-dx', 0.32, 0.85, i) * (i % 2 === 0 ? 1 : -1),
        rotY: seededRange('p2-mist-ry', -0.24, 0.24, i),
        tint: seededRange('p2-mist-t', 0.84, 1.0, i),
      });
    }
    return { seeds: arr, tex: createPart2MistTexture() };
  }, []);

  useEffect(() => {
    return () => {
      tex?.dispose();
    };
  }, [tex]);

  if (!tex || intensity <= 0.01) return null;
  const timeSec = frame / PART2_FPS;

  return (
    <group name="part2-ground-mist">
      {seeds.map((s, i) => {
        const px =
          cx + positiveMod(s.x0 + s.driftX * timeSec + 18, 36) - 18;
        const pz = cz + s.z0;
        const breathe = 0.86 + 0.14 * Math.sin(timeSec * 0.65 + i * 1.35);
        return (
          <mesh
            key={i}
            position={[px, s.y, pz]}
            rotation={[0, s.rotY, 0]}
          >
            <planeGeometry args={[s.scale, s.scale * 0.28]} />
            <meshBasicMaterial
              map={tex}
              color="#b4d2f8"
              transparent
              opacity={0.13 * intensity * breathe * s.tint}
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
