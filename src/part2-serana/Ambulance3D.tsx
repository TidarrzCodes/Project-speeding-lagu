import React from 'react';
import { Easing, interpolate, useCurrentFrame } from 'remotion';
import type { Vec3 } from '../jakarta-hari-ini/types';
import { PART2_BEAT_ANCHORS, PART2_LAYOUT } from './timelinePart2';
import { VolumetricCone } from '../jakarta-hari-ini/VolumetricCone';

export interface AmbulanceSirenState {
  readonly redIntensity: number;
  readonly blueIntensity: number;
  readonly redPos: Vec3;
  readonly bluePos: Vec3;
  readonly active: boolean;
}

interface AmbulanceMotionState {
  readonly x: number;
  readonly z: number;
  readonly distanceTraveled: number;
  readonly wheelSpinRad: number;
  readonly noseDivePitchRad: number;
  readonly visible: boolean;
}

const ARRIVE_START_FRAME = 2520; // 42.0s (Scene 9 start)
const ARRIVE_STOP_FRAME = 3120; // 52.0s (Scene 10 stop)
const WHEEL_RADIUS = 0.38;
const ARRIVE_EASE = Easing.bezier(0.18, 0.74, 0.24, 1.0);

function getAmbulanceMotion(frame: number): AmbulanceMotionState {
  const x = PART2_LAYOUT.ambulanceLaneX;
  const startZ = PART2_LAYOUT.ambulanceStartZ;
  const stopZ = PART2_LAYOUT.ambulanceStopZ;
  const totalDist = startZ - stopZ; // 29.8m driving toward -Z

  const progress =
    frame <= ARRIVE_START_FRAME
      ? 0
      : interpolate(frame, [ARRIVE_START_FRAME, ARRIVE_STOP_FRAME], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: ARRIVE_EASE,
        });

  const distanceTraveled = totalDist * progress;
  const z = startZ - distanceTraveled;
  // Driving toward -Z: forward wheel rotation around +X is negative
  const wheelSpinRad = -(distanceTraveled / WHEEL_RADIUS);

  // Subtle braking nose-dive as ambulance decelerates into stop + damped settle rebound
  let noseDivePitchRad = 0;
  if (frame >= 2820 && frame <= ARRIVE_STOP_FRAME) {
    const brakeEnv = Math.sin(
      interpolate(frame, [2820, ARRIVE_STOP_FRAME], [0, Math.PI], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      }),
    );
    // Negative X rotation dips the -Z front nose downward
    noseDivePitchRad = -0.028 * brakeEnv;
  } else if (frame > ARRIVE_STOP_FRAME && frame <= ARRIVE_STOP_FRAME + 42) {
    const t = (frame - ARRIVE_STOP_FRAME) / 42;
    noseDivePitchRad = Math.sin(t * Math.PI * 2.2) * Math.exp(-t * 3.8) * 0.014;
  }

  return {
    x,
    z,
    distanceTraveled,
    wheelSpinRad,
    noseDivePitchRad,
    visible: frame >= ARRIVE_START_FRAME - 60,
  };
}

/**
 * Computes deterministic ambulance roof siren strobe intensities and world emitter
 * positions so cameras, puddles, and the dark phone screen stay 100% synced.
 */
export function getAmbulanceSirenState(frame: number): AmbulanceSirenState {
  const motion = getAmbulanceMotion(frame);
  const startFrame = PART2_BEAT_ANCHORS.sirenExplosionFrame;
  const active = frame >= startFrame;

  const redPos: Vec3 = [motion.x - 0.52, 2.52, motion.z - 0.92];
  const bluePos: Vec3 = [motion.x + 0.52, 2.52, motion.z - 0.92];

  if (!active) {
    return {
      redIntensity: 0,
      blueIntensity: 0,
      redPos,
      bluePos,
      active: false,
    };
  }

  const attack = interpolate(frame, [startFrame, startFrame + 4], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  // Crisp alternating double-pulse LED strobe (20-frame period @ 60fps = 3 Hz alternation)
  const phase = (frame - startFrame) % 20;
  const redOn = (phase >= 0 && phase < 4) || (phase >= 5 && phase < 9);
  const blueOn = (phase >= 10 && phase < 14) || (phase >= 15 && phase < 19);

  const redIntensity = (redOn ? 1.0 : 0.08) * attack;
  const blueIntensity = (blueOn ? 1.0 : 0.08) * attack;

  return {
    redIntensity,
    blueIntensity,
    redPos,
    bluePos,
    active: true,
  };
}

const WHEEL_OFFSETS: readonly Vec3[] = [
  [-0.98, WHEEL_RADIUS, -1.62], // Front-left
  [0.98, WHEEL_RADIUS, -1.62], // Front-right
  [-0.98, WHEEL_RADIUS, 1.48], // Rear-left
  [0.98, WHEEL_RADIUS, 1.48], // Rear-right
];

/**
 * Procedural 3D Indonesian Emergency Ambulance arriving in Scene 9–10
 * with distance-synced wheels, braking nose-dive, volumetric headlights,
 * and explosive alternating red-blue LED lightbar sweep.
 */
export const Ambulance3D: React.FC = () => {
  const frame = useCurrentFrame();
  const motion = getAmbulanceMotion(frame);
  const siren = getAmbulanceSirenState(frame);

  // Keep Ambulance3D and its pointLights mounted from frame 0 (toggled via `visible`
  // and `intensity=0`) so Three.js never changes NUM_POINT_LIGHTS mid-render and
  // triggers a full-scene shader recompile stall at Scene 9.
  const redSweepYaw = -0.35 + Math.sin(frame * 0.24) * 0.55;
  const blueSweepYaw = 0.35 - Math.sin(frame * 0.24 + 0.8) * 0.55;

  return (
    <group visible={motion.visible} position={[motion.x, 0, motion.z]}>
      {/* Sprung chassis body (receives braking nose-dive pitch) */}
      <group rotation={[motion.noseDivePitchRad, 0, 0]}>
        {/* Lower dark underbody bumper / frame */}
        <mesh position={[0, 0.52, -0.05]} castShadow receiveShadow>
          <boxGeometry args={[2.12, 0.28, 5.18]} />
          <meshStandardMaterial color="#181c22" metalness={0.45} roughness={0.62} />
        </mesh>

        {/* Rear boxy white medical module */}
        <mesh position={[0, 1.52, 0.62]} castShadow receiveShadow>
          <boxGeometry args={[2.18, 1.72, 3.46]} />
          <meshPhysicalMaterial
            color="#eef2f6"
            roughness={0.26}
            metalness={0.08}
            clearcoat={0.78}
            clearcoatRoughness={0.18}
          />
        </mesh>

        {/* Forward cab cabin */}
        <mesh position={[0, 1.38, -1.56]} castShadow receiveShadow>
          <boxGeometry args={[2.04, 1.44, 1.12]} />
          <meshPhysicalMaterial
            color="#eef2f6"
            roughness={0.26}
            metalness={0.08}
            clearcoat={0.78}
            clearcoatRoughness={0.18}
          />
        </mesh>

        {/* Sloped front hood */}
        <mesh position={[0, 0.94, -2.28]} rotation={[0.16, 0, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.98, 0.56, 0.72]} />
          <meshPhysicalMaterial
            color="#eef2f6"
            roughness={0.24}
            metalness={0.08}
            clearcoat={0.8}
            clearcoatRoughness={0.16}
          />
        </mesh>

        {/* Front dark grille */}
        <mesh position={[0, 0.82, -2.63]}>
          <boxGeometry args={[1.28, 0.34, 0.04]} />
          <meshStandardMaterial color="#12151a" metalness={0.6} roughness={0.45} />
        </mesh>

        {/* Dark tinted front windshield */}
        <mesh position={[0, 1.56, -2.14]} rotation={[0.38, 0, 0]}>
          <boxGeometry args={[1.86, 0.72, 0.04]} />
          <meshPhysicalMaterial
            color="#0a111a"
            roughness={0.06}
            metalness={0.25}
            clearcoat={1.0}
            clearcoatRoughness={0.05}
          />
        </mesh>

        {/* Cab side tinted windows */}
        <mesh position={[-1.03, 1.56, -1.56]}>
          <boxGeometry args={[0.03, 0.58, 0.88]} />
          <meshPhysicalMaterial color="#091018" roughness={0.06} metalness={0.25} clearcoat={1.0} />
        </mesh>
        <mesh position={[1.03, 1.56, -1.56]}>
          <boxGeometry args={[0.03, 0.58, 0.88]} />
          <meshPhysicalMaterial color="#091018" roughness={0.06} metalness={0.25} clearcoat={1.0} />
        </mesh>

        {/* Red & navy emergency side stripes (left & right) */}
        {[-1.1, 1.1].map((sideX, idx) => (
          <group key={idx} position={[sideX, 0, 0]}>
            {/* Primary red stripe */}
            <mesh position={[0, 1.18, 0.62]}>
              <boxGeometry args={[0.025, 0.22, 3.44]} />
              <meshStandardMaterial color="#d91e2a" roughness={0.32} metalness={0.12} />
            </mesh>
            {/* Secondary navy stripe */}
            <mesh position={[0, 0.96, 0.62]}>
              <boxGeometry args={[0.025, 0.14, 3.44]} />
              <meshStandardMaterial color="#142a52" roughness={0.36} metalness={0.15} />
            </mesh>
            {/* Red medical cross emblem */}
            <mesh position={[0, 1.72, 0.55]}>
              <boxGeometry args={[0.03, 0.42, 0.14]} />
              <meshStandardMaterial color="#d91e2a" roughness={0.3} />
            </mesh>
            <mesh position={[0, 1.72, 0.55]}>
              <boxGeometry args={[0.03, 0.14, 0.42]} />
              <meshStandardMaterial color="#d91e2a" roughness={0.3} />
            </mesh>
          </group>
        ))}

        {/* Front hood red cross */}
        <mesh position={[0, 1.23, -2.28]} rotation={[-Math.PI / 2 + 0.16, 0, 0]}>
          <boxGeometry args={[0.38, 0.12, 0.02]} />
          <meshStandardMaterial color="#d91e2a" roughness={0.32} />
        </mesh>
        <mesh position={[0, 1.23, -2.28]} rotation={[-Math.PI / 2 + 0.16, 0, 0]}>
          <boxGeometry args={[0.12, 0.38, 0.02]} />
          <meshStandardMaterial color="#d91e2a" roughness={0.32} />
        </mesh>

        {/* Front glowing headlights + soft VolumetricCone beams pointing -Z */}
        {[-0.78, 0.78].map((hx, idx) => (
          <group key={idx} position={[hx, 0.84, -2.64]}>
            <mesh>
              <boxGeometry args={[0.32, 0.18, 0.04]} />
              <meshStandardMaterial
                color="#fff6e6"
                emissive="#fff2d6"
                emissiveIntensity={1.65}
                toneMapped={true}
              />
            </mesh>
            <VolumetricCone
              position={[0, -0.18, -4.6]}
              rotation={[-Math.PI / 2 + 0.06, 0, 0]}
              radius={1.45}
              length={9.2}
              color="#fff1d6"
              opacity={0.08}
              fresnelPower={2.7}
              attenuation={2.4}
            />
          </group>
        ))}

        {/* Rear taillights */}
        {[-0.86, 0.86].map((tx, idx) => (
          <mesh key={idx} position={[tx, 0.96, 2.36]}>
            <boxGeometry args={[0.24, 0.36, 0.04]} />
            <meshStandardMaterial
              color="#ff2020"
              emissive="#ff1a1a"
              emissiveIntensity={1.45}
              toneMapped={true}
            />
          </mesh>
        ))}

        {/* Roof Red-Blue LED Lightbar */}
        <group position={[0, 2.46, -0.92]}>
          {/* Aluminum lightbar housing */}
          <mesh>
            <boxGeometry args={[1.48, 0.12, 0.28]} />
            <meshStandardMaterial color="#1f242c" metalness={0.85} roughness={0.28} />
          </mesh>

          {/* Left RED LED module */}
          <mesh position={[-0.46, 0.02, 0]}>
            <boxGeometry args={[0.52, 0.13, 0.3]} />
            <meshStandardMaterial
              color="#ff2424"
              emissive="#ff1a1a"
              emissiveIntensity={siren.active ? 0.55 + siren.redIntensity * 2.1 : 0.12}
              toneMapped={true}
            />
          </mesh>

          {/* Right BLUE LED module */}
          <mesh position={[0.46, 0.02, 0]}>
            <boxGeometry args={[0.52, 0.13, 0.3]} />
            <meshStandardMaterial
              color="#246eff"
              emissive="#1a66ff"
              emissiveIntensity={siren.active ? 0.55 + siren.blueIntensity * 2.1 : 0.12}
              toneMapped={true}
            />
          </mesh>

          {/* Alternating explosive siren pointLights & soft sweeping volumetric cones */}
          <pointLight
            position={[-0.52, 0.28, -0.15]}
            color="#ff1a1a"
            intensity={motion.visible && siren.active ? siren.redIntensity * 24 : 0}
            distance={45}
            decay={1.6}
          />
          <pointLight
            position={[0.52, 0.28, -0.15]}
            color="#1a66ff"
            intensity={motion.visible && siren.active ? siren.blueIntensity * 24 : 0}
            distance={45}
            decay={1.6}
          />

          <group visible={motion.visible && siren.active}>
            {/* Sweeping red volumetric beam */}
            <group position={[-0.52, 0.06, 0]} rotation={[0, redSweepYaw, 0]}>
              <VolumetricCone
                position={[0, -0.4, -6.5]}
                rotation={[-Math.PI / 2 + 0.08, 0, 0]}
                radius={3.1}
                length={13.0}
                color="#ff1a1a"
                opacity={siren.redIntensity * 0.14}
                fresnelPower={2.6}
                attenuation={2.3}
              />
            </group>

            {/* Sweeping blue volumetric beam */}
            <group position={[0.52, 0.06, 0]} rotation={[0, blueSweepYaw, 0]}>
              <VolumetricCone
                position={[0, -0.4, -6.5]}
                rotation={[-Math.PI / 2 + 0.08, 0, 0]}
                radius={3.1}
                length={13.0}
                color="#1a66ff"
                opacity={siren.blueIntensity * 0.14}
                fresnelPower={2.6}
                attenuation={2.3}
              />
            </group>
          </group>
        </group>
      </group>

      {/* 4 Wheels strictly synced to distanceTraveled / wheelRadius */}
      {WHEEL_OFFSETS.map(([wx, wy, wz], idx) => (
        <group key={idx} position={[wx, wy, wz]} rotation={[motion.wheelSpinRad, 0, 0]}>
          {/* Rubber tire */}
          <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[WHEEL_RADIUS, WHEEL_RADIUS, 0.26, 20]} />
            <meshStandardMaterial color="#121417" roughness={0.85} metalness={0.08} />
          </mesh>
          {/* Steel rim hub */}
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[WHEEL_RADIUS * 0.56, WHEEL_RADIUS * 0.56, 0.275, 14]} />
            <meshStandardMaterial color="#8c96a4" roughness={0.35} metalness={0.82} />
          </mesh>
          {/* Spoke bar so wheel spin is visibly readable */}
          <mesh position={[wx < 0 ? -0.14 : 0.14, 0, 0]}>
            <boxGeometry args={[0.02, WHEEL_RADIUS * 0.9, 0.06]} />
            <meshStandardMaterial color="#3c434d" roughness={0.4} metalness={0.75} />
          </mesh>
        </group>
      ))}
    </group>
  );
};
