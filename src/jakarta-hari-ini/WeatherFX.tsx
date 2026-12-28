import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import { seededRandom, seededRange, seededSigned, valueNoise1D } from './prng';
import {
  ACT3_CRASH,
  ACT4_AFTERMATH,
  getSimTimeSinceImpact,
  getSimulationTime,
  getTimeScale,
} from './timeline';
import type { Vec3 } from './types';

function positiveMod(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/* ============================================================================
 * 1. RainSystem — 1000 deterministic InstancedMesh rain streaks + wet splashes
 * ============================================================================ */

export interface RainSystemProps {
  /** World-space center around which the rain volume wraps. Defaults to [0, 0, 0]. */
  center?: Vec3;
  /** Speed streak factor in [0, 1+] (0 in Act 1/4, ~0.8..1.0 in Act 2 speeding). Defaults to 0. */
  speedStreaks?: number;
  /** Rain density / opacity multiplier in [0, 1.5]. Defaults to 1. */
  intensity?: number;
  /** Lightweight Studio preview mode (reduces active instance count by ~58% for smooth scrubbing). */
  previewMode?: boolean;
}

const RAIN_COUNT = 1000;
const RAIN_SPLASH_COUNT = 140;
const RAIN_VOLUME_W = 34;
const RAIN_VOLUME_H = 22;
const RAIN_VOLUME_D = 40;
const RAIN_Z_MIN = -26;

interface RainSeed {
  readonly x0: number;
  readonly y0: number;
  readonly z0: number;
  readonly fallSpeed: number;
  readonly driftX: number;
  readonly baseLen: number;
  readonly thickness: number;
}

interface SplashSeed {
  readonly x0: number;
  readonly z0: number;
  readonly phase: number;
  readonly rate: number;
  readonly maxRadius: number;
}

export const RainSystem: React.FC<RainSystemProps> = ({
  center = [0, 0, 0],
  speedStreaks = 0,
  intensity = 1,
  previewMode = false,
}) => {
  const frame = useCurrentFrame();
  const rainRef = useRef<THREE.InstancedMesh>(null);
  const splashRef = useRef<THREE.InstancedMesh>(null);

  const [cx, cy, cz] = center;

  const { rainSeeds, splashSeeds, rainGeo, splashGeo, rainMat, splashMat, dummy } =
    useMemo(() => {
      const rSeeds: RainSeed[] = [];
      for (let i = 0; i < RAIN_COUNT; i++) {
        // 3 distinct depth strata: 0 = foreground thick streaks, 1 = midground crisp, 2 = background fine mist
        const layer = i % 3;
        const thickness =
          layer === 0
            ? seededRange('rain-thk', 0.013, 0.019, i)
            : layer === 1
              ? seededRange('rain-thk', 0.009, 0.014, i)
              : seededRange('rain-thk', 0.006, 0.01, i);
        const baseLen =
          layer === 0
            ? seededRange('rain-len', 0.65, 1.08, i)
            : layer === 1
              ? seededRange('rain-len', 0.42, 0.76, i)
              : seededRange('rain-len', 0.28, 0.52, i);
        rSeeds.push({
          x0: seededRange('rain-x0', -RAIN_VOLUME_W * 0.5, RAIN_VOLUME_W * 0.5, i),
          y0: seededRange('rain-y0', 0, RAIN_VOLUME_H, i),
          z0: seededRange('rain-z0', 0, RAIN_VOLUME_D, i),
          fallSpeed: seededRange('rain-spd', 15.5, 23.5, i) * (layer === 0 ? 1.15 : layer === 2 ? 0.82 : 1.0),
          driftX: seededRange('rain-dx', -0.75, 0.75, i),
          baseLen,
          thickness,
        });
      }

      const sSeeds: SplashSeed[] = [];
      for (let i = 0; i < RAIN_SPLASH_COUNT; i++) {
        sSeeds.push({
          x0: seededRange('splash-x0', -9.5, 9.5, i),
          z0: seededRange('splash-z0', -18, 12, i),
          phase: seededRandom('splash-ph', i),
          rate: seededRange('splash-rt', 1.7, 2.9, i),
          maxRadius: seededRange('splash-rad', 0.14, 0.28, i),
        });
      }

      const rGeo = new THREE.BoxGeometry(1, 1, 1);
      const sGeo = new THREE.RingGeometry(0.86, 1.0, 20);
      sGeo.rotateX(-Math.PI / 2);

      const rMat = new THREE.MeshBasicMaterial({
        color: '#c2dcff',
        transparent: true,
        opacity: 0.46,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });

      const sMat = new THREE.MeshBasicMaterial({
        color: '#b4d2ff',
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });

      return {
        rainSeeds: rSeeds,
        splashSeeds: sSeeds,
        rainGeo: rGeo,
        splashGeo: sGeo,
        rainMat: rMat,
        splashMat: sMat,
        dummy: new THREE.Object3D(),
      };
    }, []);

  useEffect(() => {
    return () => {
      rainGeo.dispose();
      splashGeo.dispose();
      rainMat.dispose();
      splashMat.dispose();
    };
  }, [rainGeo, splashGeo, rainMat, splashMat]);

  useLayoutEffect(() => {
    const rainMesh = rainRef.current;
    const splashMesh = splashRef.current;

    const simTime = getSimulationTime(frame);
    const timeScale = getTimeScale(frame);
    const clampedIntensity = Math.max(0, Math.min(1.5, intensity));
    const streaks = Math.max(0, speedStreaks);

    // Rain streak length contracts toward glistening suspended droplets during Act 3 slow-mo
    // and stretches into dramatic diagonal wind-streaks during Act 2 speeding.
    const slowMoDropletScale = 0.28 + 0.72 * timeScale;
    const maxRain = previewMode ? 480 : RAIN_COUNT;
    const maxSplash = previewMode ? 80 : RAIN_SPLASH_COUNT;
    const activeCount = Math.min(maxRain, Math.round(maxRain * Math.min(1, clampedIntensity)));
    const dprThicknessBoost = previewMode ? 1.65 : 1.0;

    rainMat.opacity = previewMode ? 0.56 : 0.48 * Math.min(1.2, Math.max(0.65, clampedIntensity));
    splashMat.opacity = previewMode ? 0.34 : 0.28 * Math.min(1.2, Math.max(0.65, clampedIntensity));

    if (rainMesh) {
      const pitchTilt = Math.min(1.08, streaks * 0.76);
      const zFlowSpeed = streaks * 30;
      const drawCount = clampedIntensity <= 0.001 ? 0 : activeCount;
      rainMesh.count = drawCount;

      if (drawCount > 0) {
        for (let i = 0; i < drawCount; i++) {
          const seed = rainSeeds[i];
          const y = positiveMod(seed.y0 - seed.fallSpeed * simTime, RAIN_VOLUME_H);
          const x =
            positiveMod(
              seed.x0 + seed.driftX * simTime + RAIN_VOLUME_W * 0.5,
              RAIN_VOLUME_W,
            ) -
            RAIN_VOLUME_W * 0.5;
          const z =
            RAIN_Z_MIN +
            positiveMod(seed.z0 + zFlowSpeed * simTime, RAIN_VOLUME_D);

          const streakLen =
            seed.baseLen * (1 + streaks * 2.3) * slowMoDropletScale;
          const thk = seed.thickness * dprThicknessBoost;

          dummy.position.set(cx + x, cy + y, cz + z);
          dummy.rotation.set(pitchTilt, 0, -seed.driftX * 0.06);
          dummy.scale.set(thk, streakLen, thk);
          dummy.updateMatrix();
          rainMesh.setMatrixAt(i, dummy.matrix);
        }
        rainMesh.instanceMatrix.needsUpdate = true;
      }
    }

    if (splashMesh) {
      const drawSplash =
        clampedIntensity > 0.05 && streaks < 0.75
          ? Math.min(maxSplash, Math.round(maxSplash * Math.min(1, clampedIntensity)))
          : 0;
      splashMesh.count = drawSplash;
      if (drawSplash > 0) {
        for (let i = 0; i < drawSplash; i++) {
          const seed = splashSeeds[i];
          const cycle = positiveMod(seed.phase + simTime * seed.rate, 1);
          const radius = seed.maxRadius * (0.2 + 0.8 * cycle);
          const fade = cycle < 0.85 ? 1 : (1 - cycle) / 0.15;

          dummy.position.set(cx + seed.x0, 0.009, cz + seed.z0);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(radius * fade, 1, radius * fade);
          dummy.updateMatrix();
          splashMesh.setMatrixAt(i, dummy.matrix);
        }
        splashMesh.instanceMatrix.needsUpdate = true;
      }
    }
  }, [frame, cx, cy, cz, speedStreaks, intensity, previewMode, rainSeeds, splashSeeds, rainMat, splashMat, dummy]);

  return (
    <group name="weather-rain-system">
      <instancedMesh
        ref={rainRef}
        args={[rainGeo, rainMat, RAIN_COUNT]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={splashRef}
        args={[splashGeo, splashMat, RAIN_SPLASH_COUNT]}
        frustumCulled={false}
      />
    </group>
  );
};

/* ============================================================================
 * 2. CrashParticles — Glass Shards, Emissive Sparks, and Impact Smoke Plumes
 * ============================================================================ */

export interface CrashParticlesProps {
  /** World-space collision impact origin [x, y, z]. */
  origin: Vec3;
  /** Frame when the crash burst triggers. Defaults to ACT3_CRASH.IMPACT_FRAME (2520). */
  impactFrame?: number;
  /** Optional override to show/hide burst. Defaults to true whenever frame >= impactFrame. */
  active?: boolean;
}

const GLASS_SHARD_COUNT = 360;
const SPARK_COUNT = 380;
const CRASH_SMOKE_COUNT = 95;
const CAR_DEBRIS_COUNT = 95;

interface GlassShardSeed {
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
  readonly drag: number;
  readonly rot0: Vec3;
  readonly omega: Vec3;
  readonly scale: Vec3;
  readonly offset: Vec3;
  readonly lifetime: number;
}

interface SparkSeed {
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
  readonly delay: number;
  readonly lifetime: number;
  readonly length: number;
  readonly offset: Vec3;
  readonly hotness: number;
}

interface SmokePuffSeed {
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
  readonly delay: number;
  readonly lifetime: number;
  readonly startScale: number;
  readonly endScale: number;
  readonly rotSpeed: number;
  readonly offset: Vec3;
  readonly shade: number;
}

/** Creates a compact faceted angular glass shard BufferGeometry (translucent broken windshield splinter). */
function createGlassShardGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const vertices = new Float32Array([
    // Front face
    0.0, 0.07, 0.008,
    -0.045, -0.04, 0.008,
    0.055, -0.025, 0.008,
    // Back face
    0.0, 0.07, -0.008,
    0.055, -0.025, -0.008,
    -0.045, -0.04, -0.008,
    // Edge 1
    0.0, 0.07, 0.008,
    0.0, 0.07, -0.008,
    -0.045, -0.04, -0.008,
    0.0, 0.07, 0.008,
    -0.045, -0.04, -0.008,
    -0.045, -0.04, 0.008,
    // Edge 2
    0.0, 0.07, 0.008,
    0.055, -0.025, 0.008,
    0.055, -0.025, -0.008,
    0.0, 0.07, 0.008,
    0.055, -0.025, -0.008,
    0.0, 0.07, -0.008,
    // Edge 3
    -0.045, -0.04, 0.008,
    -0.045, -0.04, -0.008,
    0.055, -0.025, -0.008,
    -0.045, -0.04, 0.008,
    0.055, -0.025, -0.008,
    0.055, -0.025, 0.008,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
  geo.computeVertexNormals();
  return geo;
}

export const CrashParticles: React.FC<CrashParticlesProps> = ({
  origin,
  impactFrame = ACT3_CRASH.IMPACT_FRAME,
  active,
}) => {
  const frame = useCurrentFrame();
  const glassRef = useRef<THREE.InstancedMesh>(null);
  const sparkRef = useRef<THREE.InstancedMesh>(null);
  const smokeRef = useRef<THREE.InstancedMesh>(null);
  const debrisRef = useRef<THREE.InstancedMesh>(null);

  const [ox, oy, oz] = origin;

  const resources = useMemo(() => {
    const glassSeeds: GlassShardSeed[] = [];
    for (let i = 0; i < GLASS_SHARD_COUNT; i++) {
      const theta = seededRange('gl-th', 0, Math.PI * 2, i);
      const speed = seededRange('gl-spd', 3.4, 13.5, i);
      const elev = seededRange('gl-el', 0.14, 0.92, i);
      const cosE = Math.cos(elev);
      glassSeeds.push({
        vx: Math.cos(theta) * cosE * speed,
        vy: Math.sin(elev) * speed + seededRange('gl-vy', 0.8, 3.2, i),
        vz: Math.sin(theta) * cosE * speed + seededRange('gl-vz', -1.8, 3.2, i),
        drag: seededRange('gl-drg', 0.45, 1.15, i),
        rot0: [
          seededRange('gl-r0x', 0, Math.PI * 2, i),
          seededRange('gl-r0y', 0, Math.PI * 2, i),
          seededRange('gl-r0z', 0, Math.PI * 2, i),
        ],
        omega: [
          seededSigned('gl-ox', i) * 11,
          seededSigned('gl-oy', i) * 11,
          seededSigned('gl-oz', i) * 11,
        ],
        scale: [
          seededRange('gl-sx', 0.55, 1.55, i),
          seededRange('gl-sy', 0.55, 1.55, i),
          seededRange('gl-sz', 0.7, 1.2, i),
        ],
        offset: [
          seededSigned('gl-px', i) * 0.9,
          seededRange('gl-py', 0.1, 1.35, i),
          seededSigned('gl-pz', i) * 0.8,
        ],
        lifetime: seededRange('gl-lt', 3.2, 6.5, i),
      });
    }

    const sparkSeeds: SparkSeed[] = [];
    for (let i = 0; i < SPARK_COUNT; i++) {
      const theta = seededRange('sp-th', 0, Math.PI * 2, i);
      const speed = seededRange('sp-spd', 6.5, 19.5, i);
      const elev = seededRange('sp-el', 0.08, 0.88, i);
      const cosE = Math.cos(elev);
      sparkSeeds.push({
        vx: Math.cos(theta) * cosE * speed,
        vy: Math.sin(elev) * speed + 1.4,
        vz: Math.sin(theta) * cosE * speed + seededRange('sp-vz', -2.0, 4.0, i),
        delay: seededRange('sp-del', 0, 0.42, i),
        lifetime: seededRange('sp-lt', 0.85, 2.45, i),
        length: seededRange('sp-len', 0.22, 0.56, i),
        offset: [
          seededSigned('sp-px', i) * 0.75,
          seededRange('sp-py', 0.15, 1.1, i),
          seededSigned('sp-pz', i) * 0.6,
        ],
        hotness: seededRandom('sp-hot', i),
      });
    }

    const smokeSeeds: SmokePuffSeed[] = [];
    for (let i = 0; i < CRASH_SMOKE_COUNT; i++) {
      const theta = seededRange('sm-th', 0, Math.PI * 2, i);
      const radial = seededRange('sm-rad', 0.4, 3.6, i);
      smokeSeeds.push({
        vx: Math.cos(theta) * radial,
        vy: seededRange('sm-vy', 0.9, 2.6, i),
        vz: Math.sin(theta) * radial,
        delay: seededRange('sm-del', 0, 0.85, i),
        lifetime: seededRange('sm-lt', 4.5, 9.5, i),
        startScale: seededRange('sm-s0', 0.35, 0.75, i),
        endScale: seededRange('sm-s1', 1.85, 3.4, i),
        rotSpeed: seededSigned('sm-rs', i) * 1.4,
        offset: [
          seededSigned('sm-px', i) * 1.1,
          seededRange('sm-py', 0.2, 1.2, i),
          seededSigned('sm-pz', i) * 1.0,
        ],
        shade: seededRange('sm-sh', 0.16, 0.34, i),
      });
    }

    const glassGeo = createGlassShardGeometry();
    const sparkGeo = new THREE.BoxGeometry(0.028, 0.028, 1);
    const smokeGeo = new THREE.DodecahedronGeometry(0.55, 0);

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#d8efff',
      emissive: '#3c6ca3',
      emissiveIntensity: 0.42,
      roughness: 0.04,
      metalness: 0.15,
      ior: 1.5,
      reflectivity: 1.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 2.6,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const sparkMat = new THREE.MeshStandardMaterial({
      color: '#fff4d6',
      emissive: '#ff9e38',
      emissiveIntensity: 5.2,
      roughness: 0.1,
      transparent: true,
      opacity: 0.98,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });

    const smokeMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.96,
      metalness: 0.02,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });

    return {
      glassSeeds,
      sparkSeeds,
      smokeSeeds,
      glassGeo,
      sparkGeo,
      smokeGeo,
      glassMat,
      sparkMat,
      smokeMat,
      dummy: new THREE.Object3D(),
      velVec: new THREE.Vector3(),
      zAxis: new THREE.Vector3(0, 0, 1),
      colorScratch: new THREE.Color(),
    };
  }, []);

  useEffect(() => {
    return () => {
      resources.glassGeo.dispose();
      resources.sparkGeo.dispose();
      resources.smokeGeo.dispose();
      resources.glassMat.dispose();
      resources.sparkMat.dispose();
      resources.smokeMat.dispose();
    };
  }, [resources]);

  const isEnabled = active ?? frame >= impactFrame;

  useLayoutEffect(() => {
    const glassMesh = glassRef.current;
    const sparkMesh = sparkRef.current;
    const smokeMesh = smokeRef.current;
    const debrisMesh = debrisRef.current;
    const { dummy, velVec, zAxis, colorScratch } = resources;

    const simTime =
      impactFrame === ACT3_CRASH.IMPACT_FRAME
        ? getSimTimeSinceImpact(frame)
        : frame > impactFrame
          ? Math.max(0, getSimulationTime(frame) - getSimulationTime(impactFrame))
          : 0;

    const showBurst = isEnabled && frame >= impactFrame;
    const gravity = -9.6;

    // 1. Glass Shards
    if (glassMesh) {
      for (let i = 0; i < GLASS_SHARD_COUNT; i++) {
        const s = resources.glassSeeds[i];
        if (!showBurst || simTime > s.lifetime) {
          dummy.position.set(0, -100, 0);
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          glassMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }

        const dragFactor = (1 - Math.exp(-s.drag * simTime)) / s.drag;
        const px = ox + s.offset[0] + s.vx * dragFactor;
        const rawY = oy + s.offset[1] + s.vy * dragFactor + 0.5 * gravity * simTime * simTime;
        const py = Math.max(0.035, rawY);
        const pz = oz + s.offset[2] + s.vz * dragFactor;

        const lifeRatio = clamp01(simTime / s.lifetime);
        const fade = lifeRatio > 0.78 ? (1 - lifeRatio) / 0.22 : 1;
        const settled = rawY <= 0.035;

        dummy.position.set(px, py, pz);
        if (settled) {
          dummy.rotation.set(Math.PI / 2, s.rot0[1], s.rot0[2]);
        } else {
          dummy.rotation.set(
            s.rot0[0] + s.omega[0] * simTime,
            s.rot0[1] + s.omega[1] * simTime,
            s.rot0[2] + s.omega[2] * simTime,
          );
        }
        dummy.scale.set(s.scale[0] * fade, s.scale[1] * fade, s.scale[2] * fade);
        dummy.updateMatrix();
        glassMesh.setMatrixAt(i, dummy.matrix);
      }
      glassMesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Glowing Orange/Amber Emissive Sparks
    if (sparkMesh) {
      for (let i = 0; i < SPARK_COUNT; i++) {
        const s = resources.sparkSeeds[i];
        const age = simTime - s.delay;
        if (!showBurst || age < 0 || age > s.lifetime) {
          dummy.position.set(0, -100, 0);
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          sparkMesh.setMatrixAt(i, dummy.matrix);
          colorScratch.setRGB(0, 0, 0);
          sparkMesh.setColorAt(i, colorScratch);
          continue;
        }

        const startY = oy + s.offset[1];
        let px = ox + s.offset[0] + s.vx * age;
        let pz = oz + s.offset[2] + s.vz * age;
        let py = startY + s.vy * age + 0.5 * gravity * age * age;
        let curVx = s.vx;
        let curVy = s.vy + gravity * age;
        let curVz = s.vz;

        // Deterministic single elastic bounce on wet asphalt (Y = 0.02)
        if (py < 0.02) {
          const disc = s.vy * s.vy - 2 * gravity * (startY - 0.02);
          const tHit = disc > 0 ? (-s.vy - Math.sqrt(disc)) / gravity : 0;
          const postT = Math.max(0, age - tHit);
          const impactVy = Math.abs(s.vy + gravity * tHit) * 0.44;
          px = ox + s.offset[0] + s.vx * tHit + s.vx * 0.72 * postT;
          pz = oz + s.offset[2] + s.vz * tHit + s.vz * 0.72 * postT;
          py = Math.max(0.02, 0.02 + impactVy * postT + 0.5 * gravity * postT * postT);
          curVx = s.vx * 0.72;
          curVy = impactVy + gravity * postT;
          curVz = s.vz * 0.72;
        }

        const lifeRatio = clamp01(age / s.lifetime);
        const fade = 1 - lifeRatio * lifeRatio;
        const speedMag = Math.hypot(curVx, curVy, curVz);

        dummy.position.set(px, py, pz);
        if (speedMag > 0.001) {
          velVec.set(curVx / speedMag, curVy / speedMag, curVz / speedMag);
          dummy.quaternion.setFromUnitVectors(zAxis, velVec);
        } else {
          dummy.quaternion.identity();
        }
        const streakScale = s.length * (0.45 + 0.06 * speedMag) * fade;
        dummy.scale.set(1, 1, Math.max(0.04, streakScale));
        dummy.updateMatrix();
        sparkMesh.setMatrixAt(i, dummy.matrix);

        // Hot white-yellow core -> vivid orange -> deep glowing ember red
        const r = (2.1 - lifeRatio * 0.8) * fade;
        const g = (1.55 - lifeRatio * 1.32 + s.hotness * 0.35) * fade;
        const b = Math.max(0, (0.75 - lifeRatio * 1.15) * fade);
        colorScratch.setRGB(Math.max(0, r), Math.max(0, g), Math.max(0, b));
        sparkMesh.setColorAt(i, colorScratch);
      }

      sparkMesh.instanceMatrix.needsUpdate = true;
      if (sparkMesh.instanceColor) {
        sparkMesh.instanceColor.needsUpdate = true;
      }
    }

    // 3. Expanding Rising Dark-Grey Smoke Plumes
    if (smokeMesh) {
      for (let i = 0; i < CRASH_SMOKE_COUNT; i++) {
        const s = resources.smokeSeeds[i];
        const age = simTime - s.delay;
        if (!showBurst || age < 0 || age > s.lifetime) {
          dummy.position.set(0, -100, 0);
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          smokeMesh.setMatrixAt(i, dummy.matrix);
          colorScratch.setRGB(s.shade, s.shade, s.shade);
          smokeMesh.setColorAt(i, colorScratch);
          continue;
        }

        const lifeRatio = clamp01(age / s.lifetime);
        const drag = (1 - Math.exp(-0.9 * age)) / 0.9;
        const swayX = valueNoise1D(age * 0.65 + i * 0.37, 'crash-sm-x') * 0.55 * lifeRatio;
        const swayZ = valueNoise1D(age * 0.65 + i * 0.71, 'crash-sm-z') * 0.55 * lifeRatio;

        const px = ox + s.offset[0] + s.vx * drag + swayX;
        const py = Math.max(0.25, oy + s.offset[1] + s.vy * age * 0.85);
        const pz = oz + s.offset[2] + s.vz * drag + swayZ;

        const grow = s.startScale + (s.endScale - s.startScale) * Math.sqrt(lifeRatio);
        const envelope =
          lifeRatio < 0.12
            ? lifeRatio / 0.12
            : lifeRatio > 0.72
              ? (1 - lifeRatio) / 0.28
              : 1;
        const finalScale = grow * envelope;

        dummy.position.set(px, py, pz);
        dummy.rotation.set(age * s.rotSpeed * 0.5, age * s.rotSpeed, age * s.rotSpeed * 0.35);
        dummy.scale.setScalar(finalScale);
        dummy.updateMatrix();
        smokeMesh.setMatrixAt(i, dummy.matrix);

        // Faint warm soot tint very early at impact, cooling to dark slate grey
        const flashWarm = Math.max(0, 1 - age * 2.2) * 0.24;
        colorScratch.setRGB(
          s.shade + flashWarm,
          s.shade + flashWarm * 0.45,
          s.shade + 0.04,
        );
        smokeMesh.setColorAt(i, colorScratch);
      }

      smokeMesh.instanceMatrix.needsUpdate = true;
      if (smokeMesh.instanceColor) {
        smokeMesh.instanceColor.needsUpdate = true;
      }
    }

    // 4. Flying Twisted Metal / Bumper / Taillight Car Debris with Multi-Bounce Asphalt Physics
    if (debrisMesh) {
      for (let i = 0; i < CAR_DEBRIS_COUNT; i++) {
        if (!showBurst) {
          dummy.position.set(0, -100, 0);
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          debrisMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }

        const theta = seededRange('db-th', 0, Math.PI * 2, i);
        const spd = seededRange('db-spd', 2.8, 11.8, i);
        const vy0 = seededRange('db-vy', 2.4, 7.6, i);
        const vx = Math.cos(theta) * spd;
        const vz = Math.sin(theta) * spd + seededRange('db-vz', -2.0, 2.5, i);
        const y0 = oy + seededRange('db-y0', -0.25, 0.55, i);
        const g = 9.8;

        // Analytical multi-bounce height above wet asphalt (Y = 0.05)
        const tHit1 = (vy0 + Math.sqrt(vy0 * vy0 + 2 * g * Math.max(0.05, y0 - 0.05))) / g;
        let py: number;
        let bounceCount = 0;
        if (simTime < tHit1) {
          py = y0 + vy0 * simTime - 0.5 * g * simTime * simTime;
        } else {
          bounceCount = 1;
          const vImp1 = Math.sqrt(vy0 * vy0 + 2 * g * Math.max(0.05, y0 - 0.05));
          const vy1 = vImp1 * 0.48;
          const dt1 = simTime - tHit1;
          const tHit2 = (2 * vy1) / g;
          if (dt1 < tHit2) {
            py = 0.05 + vy1 * dt1 - 0.5 * g * dt1 * dt1;
          } else {
            bounceCount = 2;
            const vy2 = vy1 * 0.42;
            const dt2 = dt1 - tHit2;
            const tHit3 = (2 * vy2) / g;
            py = dt2 < tHit3 ? 0.05 + vy2 * dt2 - 0.5 * g * dt2 * dt2 : 0.05;
          }
        }

        const horizDrag = (1 - Math.exp(-0.55 * simTime)) / 0.55;
        const px = ox + vx * horizDrag * (bounceCount >= 2 ? 0.85 : 1);
        const pz = oz + vz * horizDrag * (bounceCount >= 2 ? 0.85 : 1);

        const sx = seededRange('db-sx', 0.09, 0.32, i);
        const sy = seededRange('db-sy', 0.03, 0.14, i);
        const sz = seededRange('db-sz', 0.08, 0.28, i);
        const spinDamp = bounceCount >= 2 ? 0.35 : 1;

        dummy.position.set(px, Math.max(0.04, py), pz);
        dummy.rotation.set(
          seededRange('db-r0', 0, 6.28, i) + simTime * seededSigned('db-ox', i) * 7.5 * spinDamp,
          seededRange('db-r1', 0, 6.28, i) + simTime * seededSigned('db-oy', i) * 7.5 * spinDamp,
          seededRange('db-r2', 0, 6.28, i) + simTime * seededSigned('db-oz', i) * 7.5 * spinDamp,
        );
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        debrisMesh.setMatrixAt(i, dummy.matrix);

        // Mix of glossy black Pajero metal/bumper, chrome grille, amber yellow truck paint, and red taillight shards
        const kind = i % 10;
        if (kind === 0) {
          colorScratch.setRGB(0.92, 0.14, 0.16); // red taillight fragment
        } else if (kind === 1 || kind === 2) {
          colorScratch.setRGB(0.82, 0.64, 0.14); // yellow Canter truck fragment
        } else if (kind === 3) {
          colorScratch.setRGB(0.74, 0.78, 0.84); // chrome grille/trim piece
        } else {
          colorScratch.setRGB(0.11, 0.13, 0.17); // dark black Pajero body/bumper chunk
        }
        debrisMesh.setColorAt(i, colorScratch);
      }

      debrisMesh.instanceMatrix.needsUpdate = true;
      if (debrisMesh.instanceColor) {
        debrisMesh.instanceColor.needsUpdate = true;
      }
    }
  }, [frame, ox, oy, oz, impactFrame, isEnabled, resources]);

  return (
    <group name="weather-crash-particles">
      <instancedMesh
        ref={glassRef}
        args={[resources.glassGeo, resources.glassMat, GLASS_SHARD_COUNT]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={sparkRef}
        args={[resources.sparkGeo, resources.sparkMat, SPARK_COUNT]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={smokeRef}
        args={[resources.smokeGeo, resources.smokeMat, CRASH_SMOKE_COUNT]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={debrisRef}
        args={[resources.sparkGeo, resources.smokeMat, CAR_DEBRIS_COUNT]}
        frustumCulled={false}
      />
    </group>
  );
};

/* ============================================================================
 * 3. TireSpray — Deterministic Rear Tire Wet-Asphalt Water Spray Mist
 * ============================================================================ */

export interface TireSprayProps {
  /** World-space origin behind the rear axle (or single tire when wheelTrackHalfWidth = 0). */
  origin: Vec3;
  /** Spray intensity in [0, 1+] (Act 1 green-light burnout & Act 2 high-speed spray). */
  intensity: number;
  /** Half-spacing between left and right rear tires in meters. Defaults to 0.85. */
  wheelTrackHalfWidth?: number;
}

const TIRE_SPRAY_COUNT = 160;

interface TireSpraySeed {
  readonly side: -1 | 1;
  readonly phase: number;
  readonly cycleSec: number;
  readonly backSpeed: number;
  readonly upSpeed: number;
  readonly spreadX: number;
  readonly baseSize: number;
}

export const TireSpray: React.FC<TireSprayProps> = ({
  origin,
  intensity,
  wheelTrackHalfWidth = 0.85,
}) => {
  const frame = useCurrentFrame();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const [ox, oy, oz] = origin;

  const { seeds, geo, mat, dummy } = useMemo(() => {
    const list: TireSpraySeed[] = [];
    for (let i = 0; i < TIRE_SPRAY_COUNT; i++) {
      list.push({
        side: i % 2 === 0 ? -1 : 1,
        phase: seededRandom('ts-ph', i),
        cycleSec: seededRange('ts-cyc', 0.28, 0.58, i),
        backSpeed: seededRange('ts-bz', 4.5, 11.5, i),
        upSpeed: seededRange('ts-uy', 1.4, 3.8, i),
        spreadX: seededSigned('ts-sx', i) * 1.15,
        baseSize: seededRange('ts-sz', 0.03, 0.1, i),
      });
    }

    const geometry = new THREE.IcosahedronGeometry(0.5, 1);
    const material = new THREE.MeshBasicMaterial({
      color: '#c8defa',
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    return {
      seeds: list,
      geo: geometry,
      mat: material,
      dummy: new THREE.Object3D(),
    };
  }, []);

  useEffect(() => {
    return () => {
      geo.dispose();
      mat.dispose();
    };
  }, [geo, mat]);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;

    const clamped = Math.max(0, Math.min(1.5, intensity));
    const simTime = getSimulationTime(frame);
    mat.opacity = 0.22 * Math.min(1.2, clamped);

    for (let i = 0; i < TIRE_SPRAY_COUNT; i++) {
      if (clamped <= 0.01) {
        dummy.position.set(0, -100, 0);
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        continue;
      }

      const s = seeds[i];
      const u = positiveMod(s.phase + simTime / s.cycleSec, 1);
      const t = u * s.cycleSec;
      const speedScale = 0.55 + 0.65 * clamped;

      const x =
        ox +
        s.side * wheelTrackHalfWidth +
        (s.spreadX + s.side * 0.35) * t * speedScale;
      const y = Math.max(
        0.04,
        oy + 0.08 + s.upSpeed * speedScale * t - 3.9 * t * t,
      );
      // Spray throws backward along +Z (opposite the vehicle's -Z driving direction)
      const z = oz + s.backSpeed * speedScale * t;

      const expand = s.baseSize * (0.45 + 2.3 * u);
      const fade = u < 0.15 ? u / 0.15 : 1 - (u - 0.15) / 0.85;
      const sc = expand * fade * Math.min(1.25, clamped);

      dummy.position.set(x, y, z);
      dummy.rotation.set(u * 4, u * 3, 0);
      dummy.scale.set(sc * 0.85, sc * 0.85, sc * 1.4);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }

    mesh.instanceMatrix.needsUpdate = true;
  }, [frame, ox, oy, oz, intensity, wheelTrackHalfWidth, seeds, mat, dummy]);

  return (
    <instancedMesh
      ref={meshRef}
      name="weather-tire-spray"
      args={[geo, mat, TIRE_SPRAY_COUNT]}
      frustumCulled={false}
    />
  );
};

/* ============================================================================
 * 4. AftermathSmoke — Continuous Rising Dark Smoke Column from Wrecked Pajero
 * ============================================================================ */

export interface AftermathSmokeProps {
  /** World-space origin at the wrecked Pajero hood/engine [x, y, z]. */
  origin: Vec3;
  /** Frame when the continuous aftermath column starts. Defaults to ACT4_AFTERMATH.START_FRAME (3540). */
  startFrame?: number;
  /** Optional visibility/density multiplier in [0, 1.5]. Defaults to 1. */
  intensity?: number;
}

const AFTERMATH_SMOKE_COUNT = 48;

interface AftermathPuffSeed {
  readonly phase: number;
  readonly cycleSec: number;
  readonly riseHeight: number;
  readonly driftX: number;
  readonly driftZ: number;
  readonly wobblePhase: number;
  readonly startScale: number;
  readonly endScale: number;
  readonly rotSpeed: number;
  readonly shade: number;
}

export const AftermathSmoke: React.FC<AftermathSmokeProps> = ({
  origin,
  startFrame = ACT4_AFTERMATH.START_FRAME,
  intensity = 1,
}) => {
  const frame = useCurrentFrame();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const [ox, oy, oz] = origin;

  const { seeds, geo, mat, dummy, colorScratch } = useMemo(() => {
    const list: AftermathPuffSeed[] = [];
    for (let i = 0; i < AFTERMATH_SMOKE_COUNT; i++) {
      list.push({
        phase: i / AFTERMATH_SMOKE_COUNT + seededRange('af-ph', -0.015, 0.015, i),
        cycleSec: seededRange('af-cyc', 4.6, 6.8, i),
        riseHeight: seededRange('af-h', 5.2, 8.8, i),
        driftX: seededRange('af-dx', 1.2, 2.6, i),
        driftZ: seededRange('af-dz', 0.8, 1.8, i),
        wobblePhase: seededRange('af-wp', 0, Math.PI * 2, i),
        startScale: seededRange('af-s0', 0.14, 0.24, i),
        endScale: seededRange('af-s1', 0.65, 1.1, i),
        rotSpeed: seededSigned('af-rs', i) * 0.75,
        shade: seededRange('af-sh', 0.14, 0.26, i),
      });
    }

    const geometry = new THREE.IcosahedronGeometry(0.52, 1);
    const material = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.96,
      metalness: 0.0,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });

    return {
      seeds: list,
      geo: geometry,
      mat: material,
      dummy: new THREE.Object3D(),
      colorScratch: new THREE.Color(),
    };
  }, []);

  useEffect(() => {
    return () => {
      geo.dispose();
      mat.dispose();
    };
  }, [geo, mat]);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;

    const clamped = Math.max(0, Math.min(1.5, intensity));
    const active = frame >= startFrame && clamped > 0.01;
    // Gentle 20-frame fade-in right at startFrame while keeping puffs pre-populated
    const rampIn = active ? clamp01((frame - startFrame) / 20) : 0;
    const simTime = getSimulationTime(frame);
    mat.opacity = 0.24 * Math.min(1.2, clamped) * rampIn;

    for (let i = 0; i < AFTERMATH_SMOKE_COUNT; i++) {
      const s = seeds[i];
      if (!active) {
        dummy.position.set(0, -100, 0);
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        colorScratch.setRGB(s.shade, s.shade, s.shade);
        mesh.setColorAt(i, colorScratch);
        continue;
      }

      const u = positiveMod(s.phase + simTime / s.cycleSec, 1);

      const swirl = Math.sin(u * 4.5 + s.wobblePhase) * 0.35 * u;
      const noiseZ = valueNoise1D(u * 2.5 + i * 0.43, 'af-sway') * 0.45 * u;

      const px = ox + s.driftX * u * u + swirl;
      const py = oy + s.riseHeight * u;
      const pz = oz + s.driftZ * u + noiseZ;

      const grow = s.startScale + (s.endScale - s.startScale) * Math.pow(u, 0.78);
      const envelope =
        u < 0.1
          ? u / 0.1
          : u > 0.72
            ? (1 - u) / 0.28
            : 1;
      const sc = grow * envelope * Math.min(1.25, clamped);

      dummy.position.set(px, py, pz);
      dummy.rotation.set(u * s.rotSpeed * 2.5, u * s.rotSpeed * 3.8, 0);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      // Subtle warm engine smolder near hood base, cooling to dark charcoal aloft
      const emberWarm = Math.max(0, 1 - u * 4.5) * 0.14;
      colorScratch.setRGB(
        s.shade + emberWarm,
        s.shade + emberWarm * 0.42,
        s.shade + 0.03,
      );
      mesh.setColorAt(i, colorScratch);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
  }, [frame, ox, oy, oz, startFrame, intensity, seeds, mat, dummy, colorScratch]);

  return (
    <instancedMesh
      ref={meshRef}
      name="weather-aftermath-smoke"
      args={[geo, mat, AFTERMATH_SMOKE_COUNT]}
      frustumCulled={false}
    />
  );
};

/* ============================================================================
 * 5. GroundMist — Volumetric-style low-lying drifting rain mist layers
 * ============================================================================ */

export interface GroundMistProps {
  /** World-space center anchor for the mist sheets. */
  center?: Vec3;
  /** Mist opacity multiplier [0..1.5] (default 1). */
  intensity?: number;
}

const MIST_COUNT = 10;

interface MistSeed {
  readonly x0: number;
  readonly z0: number;
  readonly y: number;
  readonly scale: number;
  readonly driftX: number;
  readonly rotY: number;
  readonly tint: number;
}

function createMistTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(185, 212, 248, 0.42)');
  grad.addColorStop(0.45, 'rgba(145, 178, 224, 0.18)');
  grad.addColorStop(1, 'rgba(120, 150, 200, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export const GroundMist: React.FC<GroundMistProps> = ({
  center = [0, 0, 0],
  intensity = 1,
}) => {
  const frame = useCurrentFrame();
  const [cx, , cz] = center;

  const { seeds, tex } = useMemo(() => {
    const arr: MistSeed[] = [];
    for (let i = 0; i < MIST_COUNT; i++) {
      arr.push({
        x0: seededRange('mist-x', -14, 14, i),
        z0: seededRange('mist-z', -26, 8, i),
        y: seededRange('mist-y', 0.35, 1.45, i),
        scale: seededRange('mist-sc', 9.5, 18.0, i),
        driftX: seededRange('mist-dx', 0.35, 0.9, i) * (i % 2 === 0 ? 1 : -1),
        rotY: seededRange('mist-ry', -0.25, 0.25, i),
        tint: seededRange('mist-t', 0.85, 1.0, i),
      });
    }
    return { seeds: arr, tex: createMistTexture() };
  }, []);

  useEffect(() => {
    return () => {
      tex?.dispose();
    };
  }, [tex]);

  if (!tex || intensity <= 0.01) return null;
  const simTime = getSimulationTime(frame);

  return (
    <group name="weather-ground-mist">
      {seeds.map((s, i) => {
        const px =
          cx +
          positiveMod(s.x0 + s.driftX * simTime + 18, 36) -
          18;
        const pz = cz + s.z0;
        const breathe = 0.85 + 0.15 * Math.sin(simTime * 0.7 + i * 1.4);
        return (
          <mesh
            key={i}
            position={[px, s.y, pz]}
            rotation={[0, s.rotY, 0]}
          >
            <planeGeometry args={[s.scale, s.scale * 0.28]} />
            <meshBasicMaterial
              map={tex}
              color="#b8d4f8"
              transparent
              opacity={0.14 * intensity * breathe * s.tint}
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
