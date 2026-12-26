import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Easing, interpolate, useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import { MinecraftCharacter } from '../MinecraftCharacter';
import { seededRange, valueNoise1D } from '../prng';
import { ACT4_AFTERMATH, ACTS, getRangeProgress } from '../timeline';
import type { CameraPose, Vec3 } from '../types';
import { PajeroVehicle, TruckVehicle } from '../Vehicles';
import { MicroCrownSplashes } from '../WaterSplashFX';
import { AftermathSmoke } from '../WeatherFX';
import { ACT3_SCROLL_Z, type ActWorldState } from './Scene3CrashSlowMo';

/** Exact end-of-Act-3 placements for zero-teleport continuity from frame 3839 -> 3840. */
export const ACT4_SCROLL_Z = ACT3_SCROLL_Z;
export const STRANDED_POS: Vec3 = [-1.85, 0, -2.55];
export const WRECKED_PAJERO_POS: Vec3 = [1.45, 0.08, -1.85];
export const WRECKED_PAJERO_ROT: Vec3 = [0.06, -1.72, 0.14];
export const AFTERMATH_SMOKE_ORIGIN: Vec3 = [0.55, 1.05, -2.05];
export const STOPPED_TRUCK_POS: Vec3 = [-0.35, 0, -5.85];
export const STOPPED_TRUCK_ROT: Vec3 = [0, 1.18, 0];

/**
 * Deterministic weak flickering multiplier [0..1] for the Pajero's single
 * surviving damaged headlight during Act 4, including brief electrical blackouts.
 */
function getDamagedHeadlightFlicker(frame: number): number {
  const base = 0.5 + 0.5 * valueNoise1D(frame * 0.28, 404);
  const buzz = 0.5 + 0.5 * valueNoise1D(frame * 0.82, 909);
  if (base < 0.26) {
    return 0;
  }
  const sputter = base < 0.42 ? 0.22 * buzz : 0.42 + 0.52 * base * (0.65 + 0.35 * buzz);
  return Math.max(0, Math.min(1, sputter));
}

/**
 * Deterministic Act 4 vertical top-down crane pull-back camera (Y = 3.5 -> 22.0).
 * Uses Easing.out(Easing.quad) and maintains a positive Z offset to prevent gimbal lock,
 * starting centered on Si A and gradually revealing the smoking wrecked Pajero and
 * hazard-blinking truck while keeping the upper third open for TikTok lyrics.
 */
export function getAct4CameraPose(frame: number): CameraPose {
  const p = getRangeProgress(frame, ACTS.ACT4);
  const eased = Easing.out(Easing.quad)(p);
  const spiralEase = Easing.inOut(Easing.sin)(p);

  const camY = interpolate(eased, [0, 1], [3.9, 18.8]);

  const lookX = interpolate(eased, [0, 1], [-1.7, -0.35]);
  const lookY = interpolate(eased, [0, 1], [0.24, 0.0]);
  const lookZ = interpolate(eased, [0, 1], [-2.55, -3.65]);

  // Graceful 26-degree spiral crane pull-back (gimbal-lock safe, never feels like a stiff vertical elevator)
  const spiralRadius = interpolate(eased, [0, 1], [1.05, 2.7]);
  const spiralAngle = interpolate(spiralEase, [0, 1], [-0.22, 0.24]);
  const posX = lookX + Math.sin(spiralAngle) * spiralRadius;
  const posZ = lookZ + Math.cos(spiralAngle) * spiralRadius;

  const fov = interpolate(eased, [0, 1], [45, 53]);
  const fillLightIntensity = interpolate(eased, [0, 1], [1.28, 0.92]);
  const fillLightDistance = interpolate(eased, [0, 1], [10, 28]);

  return {
    position: [posX, camY, posZ],
    target: [lookX, lookY, lookZ],
    fov,
    roll: interpolate(spiralEase, [0, 1], [-0.04, 0.03]),
    fillLightIntensity,
    fillLightDistance,
    handheldIntensity: 0.16,
    shotId: 'act4-stranded-topdown-pullback',
  };
}

/** Deterministic world & rain state for Act 4 (locked at crash perempatan, scrollZ=780). */
export function getAct4WorldState(frame: number): ActWorldState {
  const cam = getAct4CameraPose(frame);
  return {
    scrollZ: ACT4_SCROLL_Z,
    showIntersection: true,
    cameraZ: cam.position[2],
    rainCenter: [-1.0, 0, -5.2],
    speedStreaks: 0,
  };
}

const AFTERMATH_GLASS_COUNT = 260;
const AFTERMATH_DEBRIS_COUNT = 120;

/**
 * Deterministic scattered road wreckage across the wet perempatan asphalt in Act 4:
 * 260 jagged triangular broken glass shards, 120 realistic twisted Pajero / Canter /
 * chrome / crimson taillight wreckage pieces clustered along the crash trajectory,
 * detached bumper & wooden cargo planks, and dark wet tire skid marks.
 */
const AftermathRoadWreckage: React.FC = () => {
  const glassRef = useRef<THREE.InstancedMesh>(null);
  const debrisRef = useRef<THREE.InstancedMesh>(null);

  const { glassGeo, glassMat, debrisGeo, debrisMat } = useMemo(() => {
    // Sharp triangular shard (3-sided flat prism) instead of blocky squares
    const gGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.012, 3);
    const gMat = new THREE.MeshStandardMaterial({
      color: '#bfe0ff',
      emissive: '#4d7cb3',
      emissiveIntensity: 0.42,
      roughness: 0.06,
      metalness: 0.45,
      transparent: true,
      opacity: 0.78,
    });
    // Jagged 5-sided irregular flat shard for torn metal/plastic/wood wreckage
    const dGeo = new THREE.CylinderGeometry(0.5, 0.42, 1, 5);
    const dMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.34,
      metalness: 0.58,
    });
    return { glassGeo: gGeo, glassMat: gMat, debrisGeo: dGeo, debrisMat: dMat };
  }, []);

  useEffect(() => {
    return () => {
      glassGeo.dispose();
      glassMat.dispose();
      debrisGeo.dispose();
      debrisMat.dispose();
    };
  }, [glassGeo, glassMat, debrisGeo, debrisMat]);

  useLayoutEffect(() => {
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    if (glassRef.current) {
      for (let i = 0; i < AFTERMATH_GLASS_COUNT; i++) {
        // Cluster tightly along crash impact corridor: truck rear [0.4,-4.4] -> Pajero [0.9,-1.9] -> Si A [-1.4,-2.5]
        const cluster = i % 3;
        const cx = cluster === 0 ? 0.45 : cluster === 1 ? 0.65 : -1.15;
        const cz = cluster === 0 ? -4.35 : cluster === 1 ? -2.25 : -2.65;
        const spread = cluster === 2 ? 3.2 : 3.9;
        const angle = seededRange('ag-a', 0, Math.PI * 2, i);
        const radius = Math.pow(seededRange('ag-r', 0, 1, i), 1.35) * spread;
        const px = cx + Math.cos(angle) * radius;
        const pz = cz + Math.sin(angle) * radius;
        // Fine realistic shattered windshield shards (elongated slivers)
        const sx = seededRange('ag-sx', 0.035, 0.13, i);
        const sz = seededRange('ag-sz', 0.025, 0.09, i) * (i % 4 === 0 ? 1.8 : 1.0);

        dummy.position.set(px, 0.012, pz);
        dummy.rotation.set(0, seededRange('ag-ry', 0, Math.PI * 2, i), 0);
        dummy.scale.set(sx, 1, sz);
        dummy.updateMatrix();
        glassRef.current.setMatrixAt(i, dummy.matrix);
      }
      glassRef.current.instanceMatrix.needsUpdate = true;
    }

    if (debrisRef.current) {
      for (let i = 0; i < AFTERMATH_DEBRIS_COUNT; i++) {
        const cluster = i % 3;
        const cx = cluster === 0 ? 0.45 : cluster === 1 ? 0.8 : -0.75;
        const cz = cluster === 0 ? -4.35 : cluster === 1 ? -2.35 : -2.85;
        const spread = cluster === 2 ? 4.2 : 3.6;
        const angle = seededRange('ad-a', 0, Math.PI * 2, i);
        const radius = Math.pow(seededRange('ad-r', 0, 1, i), 1.2) * spread;
        const px = cx + Math.cos(angle) * radius;
        const pz = cz + Math.sin(angle) * radius;

        // Mix of elongated trim strips, torn body plates, and small crumpled chunks
        const isStrip = i % 3 === 0;
        const sx = isStrip
          ? seededRange('ad-sx', 0.18, 0.48, i)
          : seededRange('ad-sx', 0.08, 0.28, i);
        const sy = seededRange('ad-sy', 0.02, 0.075, i);
        const sz = isStrip
          ? seededRange('ad-sz', 0.04, 0.1, i)
          : seededRange('ad-sz', 0.06, 0.22, i);

        dummy.position.set(px, sy * 0.5 + 0.01, pz);
        dummy.rotation.set(
          seededRange('ad-rx', -0.22, 0.22, i),
          seededRange('ad-ry', 0, Math.PI * 2, i),
          seededRange('ad-rz', -0.22, 0.22, i),
        );
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        debrisRef.current.setMatrixAt(i, dummy.matrix);

        const kind = i % 10;
        if (kind === 0) {
          color.setRGB(0.68, 0.06, 0.08); // deep crimson shattered taillight plastic
        } else if (kind === 1 || kind === 2) {
          color.setRGB(0.58, 0.42, 0.1); // weathered mustard-yellow Canter wood/panel splinter
        } else if (kind === 3) {
          color.setRGB(0.52, 0.57, 0.64); // dark brushed chrome grille/trim shard
        } else {
          color.setRGB(0.08, 0.1, 0.14); // glossy obsidian-black Pajero bumper/fender chunk
        }
        debrisRef.current.setColorAt(i, color);
      }
      debrisRef.current.instanceMatrix.needsUpdate = true;
      if (debrisRef.current.instanceColor) {
        debrisRef.current.instanceColor.needsUpdate = true;
      }
    }
  }, []);

  return (
    <group name="act4-road-wreckage">
      <instancedMesh
        ref={glassRef}
        args={[glassGeo, glassMat, AFTERMATH_GLASS_COUNT]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={debrisRef}
        args={[debrisGeo, debrisMat, AFTERMATH_DEBRIS_COUNT]}
        frustumCulled={false}
      />

      {/* Recognizable torn Pajero front bumper bar & grille lying skewed near the hood */}
      <mesh position={[0.15, 0.08, -3.25]} rotation={[0.14, 0.72, -0.09]}>
        <boxGeometry args={[1.28, 0.14, 0.22]} />
        <meshStandardMaterial color="#0e1218" roughness={0.28} metalness={0.62} />
      </mesh>
      <mesh position={[-0.65, 0.05, -2.95]} rotation={[-0.08, -0.54, 0.11]}>
        <boxGeometry args={[0.74, 0.07, 0.18]} />
        <meshStandardMaterial color="#1a202b" roughness={0.32} metalness={0.72} />
      </mesh>

      {/* Broken wooden cargo tailgate plank torn off the Canter truck */}
      <mesh position={[0.75, 0.05, -4.35]} rotation={[0.05, -0.46, 0.06]}>
        <boxGeometry args={[1.38, 0.07, 0.24]} />
        <meshStandardMaterial color="#7a5a18" roughness={0.68} metalness={0.12} />
      </mesh>
      <mesh position={[-0.45, 0.04, -4.15]} rotation={[-0.04, 0.92, -0.05]}>
        <boxGeometry args={[0.92, 0.06, 0.16]} />
        <meshStandardMaterial color="#6e5014" roughness={0.72} metalness={0.1} />
      </mesh>

      {/* Dark rubber tire skid streaks leading cleanly into the wrecked Pajero */}
      <mesh position={[0.65, 0.008, 0.1]} rotation={[-Math.PI / 2, 0, -0.36]}>
        <planeGeometry args={[0.32, 3.6]} />
        <meshBasicMaterial color="#05070c" transparent opacity={0.44} depthWrite={false} />
      </mesh>
      <mesh position={[1.55, 0.008, -0.15]} rotation={[-Math.PI / 2, 0, -0.4]}>
        <planeGeometry args={[0.32, 3.3]} />
        <meshBasicMaterial color="#05070c" transparent opacity={0.4} depthWrite={false} />
      </mesh>
    </group>
  );
};

/**
 * Act 4 (Frames 3840..4920, 2:25-2:43):
 * Heartbreaking aftermath — Si A lying motionless on the rain-slick Jakarta asphalt
 * beside the crushed smoking Pajero with one flickering headlight and the Canter truck
 * halted in the distance with blinking amber hazards as the camera ascends vertically.
 */
export const Scene4StrandedZoomOut: React.FC<{ readonly splashDensity?: number }> = ({
  splashDensity = 1,
}) => {
  const frame = useCurrentFrame();
  const progress = getRangeProgress(frame, ACTS.ACT4);

  const headlightFlicker = getDamagedHeadlightFlicker(frame);
  const truckHazardOn = Math.floor((frame - ACTS.ACT4.start) / 24) % 2 === 0;

  return (
    <group name="scene4-stranded-zoomout">
      {/* Si A stranded motionless on wet asphalt (local Y=0.14 handled by 'stranded-prone') */}
      <MinecraftCharacter
        characterId="pajeroDriver"
        position={STRANDED_POS}
        rotation={[0, 0.55, 0]}
        scale={0.92}
        preset="stranded-prone"
        presetProgress={progress}
        expression="unconscious"
        expressionOpacity={1}
      />

      {/* Offset cool moonlight accent isolating Si A cleanly without wet-asphalt specular hotspot */}
      <pointLight
        position={[STRANDED_POS[0] - 0.8, 3.6, STRANDED_POS[2] + 0.6]}
        color="#d0e4ff"
        intensity={1.9}
        distance={10}
        decay={1.45}
      />

      {/* Wrecked, crushed Pajero angled skew nearby with one dying flickering headlight */}
      <PajeroVehicle
        position={WRECKED_PAJERO_POS}
        rotation={WRECKED_PAJERO_ROT}
        crushAmount={1}
        headlightFlicker={headlightFlicker}
        interiorLightIntensity={0.28}
        lights={{
          headlights: 1.05,
          brakeLights: 0.4,
        }}
      />

      {/* Continuous slow rising dark smoke column from the crushed Pajero hood */}
      <AftermathSmoke
        origin={AFTERMATH_SMOKE_ORIGIN}
        startFrame={ACT4_AFTERMATH.START_FRAME}
        intensity={1.1}
      />

      {/* Subtle warm engine-bay smolder glow reflecting softly in the rising smoke */}
      <pointLight
        position={[AFTERMATH_SMOKE_ORIGIN[0], 0.65, AFTERMATH_SMOKE_ORIGIN[2]]}
        color="#ff7a2b"
        intensity={0.85 + 0.45 * headlightFlicker}
        distance={5.5}
        decay={1.8}
      />

      {/* Scattered broken glass shards, bumper/fender wreckage & skid marks on wet asphalt */}
      <AftermathRoadWreckage />

      {/* Canter truck halted in the distance with dented rear cargo bed & blinking amber hazards */}
      <TruckVehicle
        position={STOPPED_TRUCK_POS}
        rotation={STOPPED_TRUCK_ROT}
        crushAmount={1}
        hazardOn={truckHazardOn}
        lights={{
          headlights: 0.75,
          brakeLights: 0.55,
        }}
      />

      {/* Micro-crown rain impacts on top of wrecked Pajero roof & Canter truck cargo bed */}
      <MicroCrownSplashes
        center={[WRECKED_PAJERO_POS[0], 1.88, WRECKED_PAJERO_POS[2]]}
        area={[0.9, 1.5]}
        maxCount={36}
        splashDensity={splashDensity}
        seedTag="act4-pajero-roof"
      />
      <MicroCrownSplashes
        center={[STOPPED_TRUCK_POS[0], 1.75, STOPPED_TRUCK_POS[2]]}
        area={[2.2, 1.3]}
        maxCount={48}
        splashDensity={splashDensity}
        seedTag="act4-truck-bed"
      />

      {/* Distant approaching emergency red/blue strobe shimmer reflecting across wet perempatan asphalt */}
      <pointLight
        position={[-9.5, 2.2, -16.5]}
        color={Math.floor(frame / 14) % 2 === 0 ? '#ff2438' : '#248bff'}
        intensity={
          (14 + 8 * Math.sin(frame * 0.45)) *
          Math.min(1, Math.max(0, (frame - ACTS.ACT4.start - 60) / 160))
        }
        distance={32}
        decay={1.6}
      />
    </group>
  );
};

export default Scene4StrandedZoomOut;
