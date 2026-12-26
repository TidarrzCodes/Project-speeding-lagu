import React, { useEffect, useMemo } from 'react';
import { useCurrentFrame } from 'remotion';
import * as THREE from 'three';

export type TrafficCarStyle = 'sedan' | 'mpv' | 'boxvan';

export interface TrafficCarSpec {
  readonly id: string;
  /** World X lane coordinate (keeps thrilling ~0.5-0.9m clearance from Pajero at passFrame). */
  readonly laneX: number;
  /** Exact Act 2 local frame offset (frame - ACT2_START) when car passes Z = 0 beside Pajero. */
  readonly passOffset: number;
  /** Relative Z closing speed in meters/second (positive: approaches from -Z ahead, passes to +Z). */
  readonly relativeSpeedMps: number;
  /** True for oncoming far-left lane traffic facing +Z with bright headlights rushing past. */
  readonly oncoming?: boolean;
  readonly style: TrafficCarStyle;
  readonly bodyColor: string;
}

/**
 * Choreographed Act 2 overtaking traffic cars following authentic INDONESIAN Left-Hand Traffic (Jalan Kiri):
 * - LEFT of double-yellow median (X < 0: -5.6, -1.9) = SAME-DIRECTION forward traffic (-Z, red taillights)
 * - RIGHT of double-yellow median (X > 0: +1.9, +5.6) = ONCOMING opposite traffic (+Z, bright white headlights)
 *
 * Pajero speeds in the left forward lanes, recklessly swings right across the double-yellow median
 * to overtake slower left-lane cars, and dodges oncoming right-lane headlights at the last split-second.
 */
export const ACT2_TRAFFIC_CARS: readonly TrafficCarSpec[] = [
  {
    id: 'indo-1-fwd-left-sedan',
    laneX: -2.15,
    passOffset: 205,
    relativeSpeedMps: 15.5,
    oncoming: false,
    style: 'sedan',
    bodyColor: '#8d99ae',
  },
  {
    id: 'indo-2-oncoming-right-mpv',
    laneX: 3.95,
    passOffset: 515,
    relativeSpeedMps: 40.0,
    oncoming: true,
    style: 'mpv',
    bodyColor: '#d8e0eb',
  },
  {
    id: 'indo-3-fwd-left-hatch',
    laneX: -2.2,
    passOffset: 565,
    relativeSpeedMps: 17.0,
    oncoming: false,
    style: 'sedan',
    bodyColor: '#2b3445',
  },
  {
    id: 'indo-4-pov-fwd-blocker',
    laneX: -2.05,
    passOffset: 765,
    relativeSpeedMps: 19.0,
    oncoming: false,
    style: 'sedan',
    bodyColor: '#c9d4e3',
  },
  {
    id: 'indo-5-pov-oncoming-right',
    laneX: 3.85,
    passOffset: 785,
    relativeSpeedMps: 44.0,
    oncoming: true,
    style: 'mpv',
    bodyColor: '#eef3fa',
  },
  {
    id: 'indo-6-pov-fwd-farleft-van',
    laneX: -5.5,
    passOffset: 805,
    relativeSpeedMps: 18.0,
    oncoming: false,
    style: 'boxvan',
    bodyColor: '#3a506b',
  },
  {
    id: 'indo-7-orbit-oncoming-right',
    laneX: 4.95,
    passOffset: 1035,
    relativeSpeedMps: 42.0,
    oncoming: true,
    style: 'sedan',
    bodyColor: '#7a2e3a',
  },
  {
    id: 'indo-8-orbit-fwd-farleft-van',
    laneX: -5.2,
    passOffset: 1060,
    relativeSpeedMps: 19.0,
    oncoming: false,
    style: 'boxvan',
    bodyColor: '#4a5d73',
  },
  {
    id: 'indo-9-drone-oncoming-right',
    laneX: 2.4,
    passOffset: 1195,
    relativeSpeedMps: 41.0,
    oncoming: true,
    style: 'mpv',
    bodyColor: '#dce3ec',
  },
  {
    id: 'indo-10-drone-fwd-farleft',
    laneX: -5.1,
    passOffset: 1225,
    relativeSpeedMps: 20.0,
    oncoming: false,
    style: 'sedan',
    bodyColor: '#3c4a5e',
  },
  {
    id: 'indo-11-dive-fwd-left',
    laneX: -2.35,
    passOffset: 1465,
    relativeSpeedMps: 21.5,
    oncoming: false,
    style: 'sedan',
    bodyColor: '#2f3d52',
  },
  {
    id: 'indo-12-dive-oncoming-taxi',
    laneX: 4.15,
    passOffset: 1490,
    relativeSpeedMps: 43.0,
    oncoming: true,
    style: 'sedan',
    bodyColor: '#d4a62a',
  },
  {
    id: 'indo-13-final-oncoming-squeeze',
    laneX: 2.65,
    passOffset: 1615,
    relativeSpeedMps: 42.0,
    oncoming: true,
    style: 'mpv',
    bodyColor: '#98a6b8',
  },
];

interface SharedTrafficResources {
  readonly wheelGeo: THREE.CylinderGeometry;
  readonly wheelMat: THREE.MeshStandardMaterial;
  readonly glassMat: THREE.MeshStandardMaterial;
  readonly bumperMat: THREE.MeshStandardMaterial;
  readonly headlightMat: THREE.MeshStandardMaterial;
  readonly taillightMat: THREE.MeshStandardMaterial;
  readonly dispose: () => void;
}

function createSharedTrafficResources(): SharedTrafficResources {
  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14);
  wheelGeo.rotateZ(Math.PI / 2);

  const wheelMat = new THREE.MeshStandardMaterial({
    color: '#171a21',
    roughness: 0.72,
    metalness: 0.15,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: '#121b2b',
    roughness: 0.12,
    metalness: 0.65,
  });
  const bumperMat = new THREE.MeshStandardMaterial({
    color: '#1c212b',
    roughness: 0.55,
    metalness: 0.25,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: '#f2f7ff',
    emissive: '#dbeeff',
    emissiveIntensity: 3.4,
    toneMapped: false,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: '#ff2828',
    emissive: '#ff1818',
    emissiveIntensity: 3.6,
    toneMapped: false,
  });

  return {
    wheelGeo,
    wheelMat,
    glassMat,
    bumperMat,
    headlightMat,
    taillightMat,
    dispose: () => {
      wheelGeo.dispose();
      wheelMat.dispose();
      glassMat.dispose();
      bumperMat.dispose();
      headlightMat.dispose();
      taillightMat.dispose();
    },
  };
}

interface SingleTrafficCarProps {
  readonly spec: TrafficCarSpec;
  readonly z: number;
  readonly wheelSpin: number;
  readonly res: SharedTrafficResources;
}

/**
 * Lightweight, stylized low-poly traffic car (~12 primitives, shared geometry/materials)
 * facing -Z by default (or +Z when oncoming=true), grounded at Y=0.
 */
const SingleTrafficCar: React.FC<SingleTrafficCarProps> = ({
  spec,
  z,
  wheelSpin,
  res,
}) => {
  const isVan = spec.style === 'boxvan';
  const isMpv = spec.style === 'mpv';

  const bodyLen = isVan ? 4.7 : isMpv ? 4.4 : 4.2;
  const bodyW = isVan ? 1.94 : 1.84;
  const lowerH = isVan ? 0.85 : 0.68;
  const cabinH = isVan ? 1.05 : isMpv ? 0.68 : 0.52;
  const cabinLen = isVan ? 3.5 : isMpv ? 2.85 : 2.15;
  const cabinZ = isVan ? 0.42 : isMpv ? 0.28 : 0.18;
  const wheelZ = bodyLen * 0.31;
  const wheelX = bodyW * 0.48;

  const rotY = spec.oncoming ? Math.PI : 0;

  return (
    <group position={[spec.laneX, 0, z]} rotation={[0, rotY, 0]}>
      {/* Lower body chassis */}
      <mesh position={[0, 0.34 + lowerH * 0.5, 0]}>
        <boxGeometry args={[bodyW, lowerH, bodyLen]} />
        <meshStandardMaterial
          color={spec.bodyColor}
          roughness={0.28}
          metalness={0.48}
        />
      </mesh>

      {/* Upper cabin / cargo box */}
      <mesh position={[0, 0.34 + lowerH + cabinH * 0.5 - 0.02, cabinZ]}>
        <boxGeometry args={[bodyW * (isVan ? 0.98 : 0.86), cabinH, cabinLen]} />
        <meshStandardMaterial
          color={spec.bodyColor}
          roughness={0.26}
          metalness={0.45}
        />
      </mesh>

      {/* Tinted greenhouse windshield & side glass band */}
      <mesh position={[0, 0.34 + lowerH + cabinH * 0.46, cabinZ - (isVan ? 1.28 : 0)]}>
        <boxGeometry
          args={[
            bodyW * (isVan ? 0.99 : 0.88),
            cabinH * 0.68,
            isVan ? 1.0 : cabinLen + 0.04,
          ]}
        />
        <primitive object={res.glassMat} attach="material" />
      </mesh>

      {/* Dark front & rear bumpers */}
      <mesh position={[0, 0.36, -bodyLen * 0.5 - 0.02]}>
        <boxGeometry args={[bodyW * 0.96, 0.24, 0.1]} />
        <primitive object={res.bumperMat} attach="material" />
      </mesh>
      <mesh position={[0, 0.36, bodyLen * 0.5 + 0.02]}>
        <boxGeometry args={[bodyW * 0.96, 0.24, 0.1]} />
        <primitive object={res.bumperMat} attach="material" />
      </mesh>

      {/* Emissive headlights (front -Z) */}
      <mesh position={[-bodyW * 0.34, 0.72, -bodyLen * 0.5 - 0.03]}>
        <boxGeometry args={[0.34, 0.14, 0.05]} />
        <primitive object={res.headlightMat} attach="material" />
      </mesh>
      <mesh position={[bodyW * 0.34, 0.72, -bodyLen * 0.5 - 0.03]}>
        <boxGeometry args={[0.34, 0.14, 0.05]} />
        <primitive object={res.headlightMat} attach="material" />
      </mesh>

      {/* Emissive red taillights (rear +Z) */}
      <mesh position={[-bodyW * 0.34, 0.78, bodyLen * 0.5 + 0.03]}>
        <boxGeometry args={[0.38, 0.14, 0.05]} />
        <primitive object={res.taillightMat} attach="material" />
      </mesh>
      <mesh position={[bodyW * 0.34, 0.78, bodyLen * 0.5 + 0.03]}>
        <boxGeometry args={[0.38, 0.14, 0.05]} />
        <primitive object={res.taillightMat} attach="material" />
      </mesh>

      {/* Oncoming blinding headlight bounce on wet asphalt when approaching */}
      {spec.oncoming && z > -42 && z < 8 && (
        <pointLight
          position={[0, 0.9, -bodyLen * 0.5 - 0.5]}
          color="#e4f0ff"
          intensity={14}
          distance={18}
          decay={1.8}
        />
      )}

      {/* 4 deterministic spinning wheels */}
      {(
        [
          [-wheelX, 0.34, -wheelZ],
          [wheelX, 0.34, -wheelZ],
          [-wheelX, 0.34, wheelZ],
          [wheelX, 0.34, wheelZ],
        ] as const
      ).map(([wx, wy, wz], idx) => (
        <mesh
          key={idx}
          position={[wx, wy, wz]}
          rotation={[wheelSpin, 0, 0]}
          geometry={res.wheelGeo}
          material={res.wheelMat}
        />
      ))}
    </group>
  );
};

export interface Act2TrafficCarsProps {
  /** Act 2 start frame (ACTS.ACT2.start). */
  readonly act2StartFrame: number;
  /** Optional cutoff local offset after which traffic clears for the perempatan truck buildup. */
  readonly cutoffOffset?: number;
}

export const Act2TrafficCars: React.FC<Act2TrafficCarsProps> = ({
  act2StartFrame,
  cutoffOffset = 1720,
}) => {
  const frame = useCurrentFrame();
  const localFrame = frame - act2StartFrame;

  const res = useMemo(() => createSharedTrafficResources(), []);
  useEffect(() => {
    return () => {
      res.dispose();
    };
  }, [res]);

  if (localFrame < 0 || localFrame > cutoffOffset + 40) {
    return null;
  }

  return (
    <group name="act2-overtaking-traffic">
      {ACT2_TRAFFIC_CARS.map((spec) => {
        const dtSec = (localFrame - spec.passOffset) / 60;
        const z = dtSec * spec.relativeSpeedMps;
        // Cull cars far off-screen to keep preview & render ultra-lightweight
        if (z < -125 || z > 36) {
          return null;
        }
        const wheelSpin = (localFrame / 60) * 32;
        return (
          <SingleTrafficCar
            key={spec.id}
            spec={spec}
            z={z}
            wheelSpin={wheelSpin}
            res={res}
          />
        );
      })}
    </group>
  );
};
