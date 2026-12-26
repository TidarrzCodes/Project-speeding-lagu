import React, { useEffect, useMemo } from 'react';
import { useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import {
  MinecraftCharacter,
  type RigCharacterPose,
  getCharacterPosePreset,
} from '../MinecraftCharacter';
import { PAJERO_SEATS, PajeroVehicle, TruckVehicle } from '../Vehicles';
import { TireWaterSpray3Layer } from '../WaterSplashFX';
import { Act2TrafficCars } from '../TrafficCars';
import { TireSpray } from '../WeatherFX';
import { valueNoise1D } from '../prng';
import { ACTS } from '../timeline';
import type { CameraPose, Vec3 } from '../types';
import { LANE_PAJERO_X } from '../worldConfig';

export const ACT2_START_SCROLL_Z = 3.5;
export const ACT2_END_SCROLL_Z = 780;
export const ACT2_END_PAJERO_X = -0.6;
export const ACT2_IMPACT_TRUCK_POS: Vec3 = [0.2, 0, -4.3];
export const ACT2_IMPACT_TRUCK_ROT_Y = 1.15;

export interface Act2WorldState {
  readonly scrollZ: number;
  readonly showIntersection: boolean;
  readonly cameraZ: number;
  readonly rainCenter: Vec3;
  readonly speedStreaks: number;
}

const ACT2_START = ACTS.ACT2.start; // 780
const ACT2_END = ACTS.ACT2.end; // 2820
const ACT2_DURATION = ACT2_END - ACT2_START; // 2040

const SHOT_FRONT_HERO_END = ACT2_START + 150;
const SHOT_WHEEL_CAM_END = ACT2_START + 280;
const SHOT_SIDE_DOLLY_END = ACT2_START + 420;
const SHOT_DASH_FACE_END = ACT2_START + 495;
const SHOT_CLUTCH_FOOT_END = ACT2_START + 538;
const SHOT_GEAR_SHIFT_END = ACT2_START + 585;
const SHOT_HOOD_REVERSE_END = ACT2_START + 700;
const SHOT_DASH_POV_END = ACT2_START + 840;
const SHOT_REAR_EXHAUST_END = ACT2_START + 980;
const SHOT_ORBIT_WHIP_END = ACT2_START + 1120;
const SHOT_TOP_DOWN_END = ACT2_START + 1260;
const SHOT_BUMPER_SKIM_END = ACT2_START + 1400;
const SHOT_DRONE_DIVE_END = ACT2_START + 1540;
const SHOT_MIRROR_TUNNEL_END = ACT2_START + 1680;
const SHOT_NOSE_ESCALATION_END = ACT2_START + 1780;
const BUILDUP_TRUCK_START = ACT2_START + 1740;
const BUILDUP_CABIN_SHOCK_END = ACT2_START + 1880;
const BUILDUP_TRUCK_FLASH_END = ACT2_START + 1950;

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function smoothstep(t: number): number {
  const k = clamp01(t);
  return k * k * (3 - 2 * k);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function rangeT(frame: number, start: number, end: number): number {
  return clamp01((frame - start) / Math.max(1, end - start));
}

/**
 * Escalating deterministic highway scroll distance from ACT2_START_SCROLL_Z (3.5m)
 * at frame 480 to ACT2_END_SCROLL_Z (780m) at frame 2520.
 * Instantaneous speed rises smoothly from ~11.4 m/s to ~34.3 m/s at impact.
 */
function getAct2ScrollZ(frame: number): number {
  const u = clamp01((frame - ACT2_START) / ACT2_DURATION);
  const distanceFactor = 0.5 * u + 0.5 * u * u;
  return (
    ACT2_START_SCROLL_Z +
    (ACT2_END_SCROLL_Z - ACT2_START_SCROLL_Z) * distanceFactor
  );
}

interface PajeroLateralState {
  readonly x: number;
  readonly yaw: number;
  readonly steer: number;
  readonly roll: number;
}

/**
 * Computes Pajero's lateral weaving trajectory along the 4-lane Jakarta highway,
 * starting at LANE_PAJERO_X (-1.9) at frame 480 and locking smoothly onto
 * ACT2_END_PAJERO_X (-0.6) with zero yaw/roll before the 2220..2520 truck buildup.
 */
function getAct2PajeroLateral(frame: number): PajeroLateralState {
  const sampleX = (f: number): number => {
    const o = f - ACT2_START;
    if (o <= 0) return LANE_PAJERO_X;
    if (o >= 1680) return ACT2_END_PAJERO_X;

    // 0..240: accelerates in Indonesian left lane (-1.9), swings right (+0.95) to overtake indo-1 (-2.15)
    if (o < 240) {
      return lerp(LANE_PAJERO_X, 0.95, smoothstep(clamp01((o - 80) / 160)));
    }
    // 240..620: overtakes on center-right threading between indo-2 oncoming (+3.95) & indo-3 fwd (-2.20)
    if (o < 620) {
      return lerp(0.95, 0.85, smoothstep(clamp01((o - 240) / 380)));
    }
    // 620..815: HEART-STOPPING Indonesian POV — stays right (+0.85) overtaking indo-4 fwd (-2.05)
    // right beside oncoming indo-5 (+3.85), then whips HARD LEFT back to (-1.85) inside Indonesian lane!
    if (o < 860) {
      return lerp(0.85, -1.85, smoothstep(clamp01((o - 780) / 80)));
    }
    // 860..1140: holds Indonesian fast-left lane (-1.85 -> -1.45) dodging oncoming indo-7 (+2.35) & fwd van (-5.2)
    if (o < 1140) {
      return lerp(-1.85, -1.45, smoothstep(clamp01((o - 860) / 280)));
    }
    // 1140..1380: top-down drone slalom — passes between oncoming (+2.4) & far-left (-5.1), then darts right (+0.85)
    if (o < 1380) {
      return lerp(-1.45, 0.85, smoothstep(clamp01((o - 1235) / 145)));
    }
    // 1380..1540: holds center-right squeezing between fwd indo-11 (-2.35) & oncoming taxi (+4.15)
    if (o < 1540) {
      return lerp(0.85, 0.65, smoothstep(clamp01((o - 1380) / 160)));
    }
    // 1540..1680: final snap back left past oncoming indo-13 (+2.65) locking onto ACT2_END_PAJERO_X = -0.6
    return lerp(0.65, ACT2_END_PAJERO_X, smoothstep(clamp01((o - 1540) / 130)));
  };

  const x = sampleX(frame);
  // Central finite difference in meters per second (60 fps)
  const vx = (sampleX(frame + 1) - sampleX(frame - 1)) * 30;
  // Normalize against forward highway velocity (~24 m/s) for authentic heading & suspension lean
  const yaw = Math.max(-0.075, Math.min(0.075, -vx * 0.016));
  const steer = Math.max(-0.18, Math.min(0.18, -vx * 0.045));
  const roll = Math.max(-0.045, Math.min(0.045, vx * 0.012));

  return { x, yaw, steer, roll };
}

interface TruckApproachState {
  readonly visible: boolean;
  readonly position: Vec3;
  readonly rotationY: number;
  readonly wheelDistance: number;
}

/**
 * Computes the Canter truck emerging from the right-hand cross-street (+X -> -X)
 * of the upcoming 4-way intersection (perempatan) during frames 2220..2520.
 * Locked to the exact perempatan world Z = (scrollZ - ACT2_END_SCROLL_Z) - 4.3
 * so the truck physically drives across the intersection pavement into impact at frame 2520.
 */
function getAct2TruckState(frame: number): TruckApproachState {
  const scrollZ = getAct2ScrollZ(frame);
  const perempatanZ = scrollZ - ACT2_END_SCROLL_Z + ACT2_IMPACT_TRUCK_POS[2];

  if (frame < BUILDUP_TRUCK_START) {
    return {
      visible: false,
      position: [24.0, 0, perempatanZ],
      rotationY: Math.PI * 0.5,
      wheelDistance: 0,
    };
  }

  const p = rangeT(frame, BUILDUP_TRUCK_START, ACT2_END);
  const truckX = lerp(24.0, ACT2_IMPACT_TRUCK_POS[0], p);
  const truckRotY = lerp(
    Math.PI * 0.5,
    ACT2_IMPACT_TRUCK_ROT_Y,
    smoothstep(clamp01((p - 0.55) / 0.45)),
  );

  return {
    visible: true,
    position: [truckX, 0, perempatanZ],
    rotationY: truckRotY,
    wheelDistance: 24.0 - truckX,
  };
}

interface GearShiftState {
  /** 0..1: how deeply Si A's left foot depresses the clutch pedal (kopling). */
  readonly clutchPress: number;
  /** 0..1: how strongly Si A's right foot presses the accelerator pedal. */
  readonly gasPress: number;
  /** 0..1: how far Si A's left arm reaches down from the wheel to the gear shifter. */
  readonly handOnStick: number;
  /** Gear lever forward/back pitch angle in radians (-0.26 = 3rd/5th, +0.26 = 2nd/4th). */
  readonly stickPitch: number;
  /** Gear lever lateral gate tilt in radians. */
  readonly stickRoll: number;
  /** Brief chassis pitch jolt when releasing clutch into the next gear. */
  readonly shiftKickPitch: number;
}

/**
 * Deterministic Indonesian RHD manual gear-shifting & clutch cycle across Act 2:
 * - Shift 1 (offset 495..560, featured in dedicated gear+clutch cutaway): 3rd -> 4th gear
 * - Shift 2 (offset 725..780, visible during Forward Windshield POV): 4th -> 5th gear
 * - Shift 3 (offset 1390..1445, mid-acceleration): 5th -> 6th gear
 */
function getAct2GearShiftState(frame: number): GearShiftState {
  const o = frame - ACT2_START;
  const shifts: readonly {
    readonly start: number;
    readonly dur: number;
    readonly fromPitch: number;
    readonly toPitch: number;
    readonly fromRoll: number;
    readonly toRoll: number;
  }[] = [
    { start: 495, dur: 90, fromPitch: -0.28, toPitch: 0.28, fromRoll: -0.06, toRoll: 0.06 },
    { start: 725, dur: 55, fromPitch: 0.28, toPitch: -0.28, fromRoll: 0.06, toRoll: 0.14 },
    { start: 1390, dur: 55, fromPitch: -0.28, toPitch: 0.28, fromRoll: 0.14, toRoll: 0.16 },
  ];

  let stickPitch = -0.24;
  let stickRoll = -0.06;

  for (let i = 0; i < shifts.length; i++) {
    const s = shifts[i];
    if (o < s.start) {
      return {
        clutchPress: 0,
        gasPress: 0.85,
        handOnStick: 0,
        stickPitch,
        stickRoll,
        shiftKickPitch: 0,
      };
    }
    if (o <= s.start + s.dur) {
      const u = (o - s.start) / s.dur;
      // Clutch stomps down fast (0..0.20), holds through Beat A & shift throw (0.20..0.72), releases (0.72..0.94)
      const clutchIn = smoothstep(clamp01(u / 0.2));
      const clutchOut = 1 - smoothstep(clamp01((u - 0.72) / 0.22));
      const clutchPress = Math.min(clutchIn, clutchOut);

      // Left hand leaves steering wheel (0..0.28), throws stick cleanly during Beat B (0.48..0.82), returns (0.84..1.0)
      const handIn = smoothstep(clamp01(u / 0.28));
      const handOut = 1 - smoothstep(clamp01((u - 0.84) / 0.16));
      const handOnStick = Math.min(handIn, handOut);

      const throwT = smoothstep(clamp01((u - 0.48) / 0.34));
      stickPitch = lerp(s.fromPitch, s.toPitch, throwT);
      stickRoll = lerp(s.fromRoll, s.toRoll, throwT);

      // Gas lifts off while clutch is depressed, then stomps back down on engagement
      const gasPress = 1 - clutchPress * 0.88;
      // Crisp turbo-spool squat jolt right as clutch bites (u = 0.68..0.95)
      const kickU = clamp01((u - 0.68) / 0.27);
      const shiftKickPitch = Math.sin(kickU * Math.PI) * 0.022;

      return {
        clutchPress,
        gasPress,
        handOnStick,
        stickPitch,
        stickRoll,
        shiftKickPitch,
      };
    }
    stickPitch = s.toPitch;
    stickRoll = s.toRoll;
  }

  return {
    clutchPress: 0,
    gasPress: 0.92,
    handOnStick: 0,
    stickPitch,
    stickRoll,
    shiftKickPitch: 0,
  };
}

/**
 * Factory-grade 3D manual H-gate gear shifter (center console) + OEM-style ribbed metallic
 * clutch pedal aligned beside Pajero's native brake/gas pedals, driven by GearShiftState.
 */
const ManualShiftControls: React.FC<{ readonly shift: GearShiftState }> = ({
  shift,
}) => {
  return (
    <group name="pajero-manual-shift-controls">
      {/* Center console H-gate manual shifter (+0.02, 0.95, -0.18) */}
      <group position={[0.02, 0.95, -0.18]}>
        {/* Console overhead accent light illuminating chrome shaft, shift knob & Si A's hand */}
        <pointLight
          position={[-0.12, 0.36, -0.12]}
          color="#dce8ff"
          intensity={1.75}
          distance={2.0}
          decay={1.6}
        />
        {/* Brushed-aluminum H-gate bezel plate */}
        <mesh position={[0, -0.025, 0]}>
          <boxGeometry args={[0.16, 0.018, 0.2]} />
          <meshStandardMaterial color="#2a303c" roughness={0.32} metalness={0.78} />
        </mesh>
        {/* Stepped pleated dark leather shift boot */}
        <mesh position={[0, 0.01, 0]}>
          <cylinderGeometry args={[0.048, 0.072, 0.06, 14]} />
          <meshStandardMaterial color="#171a21" roughness={0.78} metalness={0.12} />
        </mesh>
        <mesh position={[0, 0.048, 0]}>
          <cylinderGeometry args={[0.032, 0.052, 0.045, 14]} />
          <meshStandardMaterial color="#1d212a" roughness={0.74} metalness={0.14} />
        </mesh>

        {/* Articulated chrome shift lever + carbon/leather sport knob + clean recessed top cap */}
        <group position={[0, 0.05, 0]} rotation={[shift.stickPitch, 0, shift.stickRoll]}>
          {/* Chrome shift collar */}
          <mesh position={[0, 0.02, 0]}>
            <cylinderGeometry args={[0.02, 0.024, 0.035, 12]} />
            <meshStandardMaterial color="#d4deec" roughness={0.18} metalness={0.92} />
          </mesh>
          {/* Slim polished chrome shaft */}
          <mesh position={[0, 0.115, 0]}>
            <cylinderGeometry args={[0.011, 0.013, 0.18, 12]} />
            <meshStandardMaterial color="#e0e8f5" roughness={0.15} metalness={0.94} />
          </mesh>
          {/* Ergonomic dark leather sport shift knob */}
          <mesh position={[0, 0.215, 0]}>
            <cylinderGeometry args={[0.034, 0.026, 0.068, 16]} />
            <meshStandardMaterial color="#181c24" roughness={0.42} metalness={0.28} />
          </mesh>
          {/* Smooth rounded top dome */}
          <mesh position={[0, 0.248, 0]}>
            <sphereGeometry args={[0.034, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5]} />
            <meshStandardMaterial color="#1f242e" roughness={0.32} metalness={0.45} />
          </mesh>
          {/* Clean recessed glowing crimson shift-gate emblem cap (zero z-fighting) */}
          <mesh position={[0, 0.278, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <circleGeometry args={[0.019, 16]} />
            <meshStandardMaterial
              color="#ff2e3a"
              emissive="#ff1c2b"
              emissiveIntensity={2.0}
              roughness={0.25}
            />
          </mesh>
        </group>
      </group>

      {/* RHD Driver Footwell: OEM-style ribbed metallic Clutch Pedal cleanly left of native Brake & Gas */}
      <group position={[0.336, 0.77, -0.63]}>
        <pointLight
          position={[-0.08, 0.18, 0.3]}
          color="#b8d6ff"
          intensity={1.35}
          distance={1.8}
          decay={1.65}
        />

        {/* CLUTCH PEDAL (Kopling — cleanly positioned at X=-0.24 left of native brake pedal) */}
        <group
          position={[-0.24, 0.11, 0]}
          rotation={[0.24 + shift.clutchPress * 0.46, 0, 0]}
        >
          {/* Cylindrical steel pedal arm matching Pajero's native brake arm */}
          <mesh position={[0, -0.045, -0.012]}>
            <cylinderGeometry args={[0.011, 0.011, 0.13, 10]} />
            <meshStandardMaterial color="#5e6775" roughness={0.38} metalness={0.82} />
          </mesh>
          {/* Brushed aluminum pedal plate */}
          <mesh position={[0, -0.115, 0]}>
            <boxGeometry args={[0.082, 0.102, 0.016]} />
            <meshStandardMaterial
              color="#c8d4e4"
              emissive="#3b6fb6"
              emissiveIntensity={0.18 + shift.clutchPress * 0.45}
              roughness={0.3}
              metalness={0.84}
            />
          </mesh>
          {/* 4 dark rubber anti-slip grip ribs matching Pajero's OEM brake/gas pedals */}
          {([-0.032, -0.011, 0.011, 0.032] as const).map((ry, idx) => (
            <mesh key={idx} position={[0, -0.115 + ry, 0.01]}>
              <boxGeometry args={[0.062, 0.011, 0.008]} />
              <meshStandardMaterial color="#232833" roughness={0.82} metalness={0.1} />
            </mesh>
          ))}
        </group>
      </group>
    </group>
  );
};

/**
 * Exponential 14-frame Russian-Arm catch-up momentum impulse right after a camera cut.
 * Gives each fast cut subtle FOV punch & kinetic energy instead of robotic linear motion.
 */
function cutPunch(frame: number, shotStart: number): number {
  const dt = Math.max(0, frame - shotStart);
  return Math.exp(-dt * 0.24);
}

/**
 * Deterministic 16-template automotive cinematography choreography for Act 2 (frames 780..2820).
 * Curved Russian-Arm / FPV drone arcs, cut-in FOV punches, banking roll coupled to lane weaves,
 * and organic gimbal breathing so camera motion feels fluid and aggressive.
 */
export function getAct2CameraPose(frame: number): CameraPose {
  const { x: pajeroX, roll: carRoll } = getAct2PajeroLateral(frame);
  const rumbleX = valueNoise1D(frame * 0.34, 'act2-cam-rx') * 0.028;
  const rumbleY = valueNoise1D(frame * 0.41, 'act2-cam-ry') * 0.022;
  const bankRoll = carRoll * 1.15;

  // 1. Low-Angle Front 3/4 Rolling Hero Shot (curved sweeping arc)
  if (frame < SHOT_FRONT_HERO_END) {
    const p = smoothstep(rangeT(frame, ACT2_START, SHOT_FRONT_HERO_END));
    const punch = cutPunch(frame, ACT2_START);
    const arc = Math.sin(p * Math.PI);
    return {
      position: [
        pajeroX + lerp(2.25, 1.35, p) + arc * 0.48 + rumbleX,
        lerp(0.62, 0.96, p) - arc * 0.14 + rumbleY,
        lerp(-5.85, -4.55, p),
      ],
      target: [pajeroX, 0.95, -0.45],
      fov: lerp(47, 53, p) + punch * 5.5,
      roll: lerp(-0.045, 0.025, p) + bankRoll,
      fillLightIntensity: 1.18,
      fillLightDistance: 12,
      handheldIntensity: 0.62,
      shotId: 'act2-low-front-34',
    };
  }

  // 2. Extreme Low Wheel & Fender Tracking Rig (Tire Cam — cleanly ahead/outside fender, zero running-board clip)
  if (frame < SHOT_WHEEL_CAM_END) {
    const p = smoothstep(rangeT(frame, SHOT_FRONT_HERO_END, SHOT_WHEEL_CAM_END));
    const punch = cutPunch(frame, SHOT_FRONT_HERO_END);
    const arc = Math.sin(p * Math.PI);
    return {
      position: [
        pajeroX + lerp(2.45, 2.22, p) + arc * 0.12 + rumbleX * 0.6,
        lerp(0.46, 0.58, p) + rumbleY * 0.5,
        lerp(-2.55, -1.58, p),
      ],
      target: [pajeroX + 0.76, 0.44, lerp(-1.28, -1.42, p)],
      fov: lerp(52, 46, p) + punch * 3.5,
      roll: lerp(-0.06, -0.02, p) + bankRoll * 0.7,
      fillLightIntensity: 1.25,
      fillLightDistance: 9,
      handheldIntensity: 0.36,
      shotId: 'act2-wheel-fender-rig',
    };
  }

  // 3. Side Profile Telephoto Dolly Tracking Shot (curved distance breath)
  if (frame < SHOT_SIDE_DOLLY_END) {
    const p = smoothstep(rangeT(frame, SHOT_WHEEL_CAM_END, SHOT_SIDE_DOLLY_END));
    const punch = cutPunch(frame, SHOT_WHEEL_CAM_END);
    const arc = Math.sin(p * Math.PI);
    return {
      position: [
        pajeroX + lerp(5.7, 4.9, p) - arc * 0.45 + rumbleX * 0.7,
        lerp(1.18, 0.92, p) + arc * 0.18 + rumbleY * 0.6,
        lerp(0.95, -0.85, p),
      ],
      target: [pajeroX, 0.96, lerp(-0.2, 0.15, p)],
      fov: lerp(42, 38, p) + punch * 3.5,
      roll: lerp(0.02, -0.03, p) + bankRoll * 0.6,
      fillLightIntensity: 1.15,
      fillLightDistance: 14,
      handheldIntensity: 0.52,
      shotId: 'act2-side-profile-dolly',
    };
  }

  // 4a. Tight Interior Dashboard Shot (Si A's empty gaze & wheel grip)
  if (frame < SHOT_DASH_FACE_END) {
    const p = smoothstep(rangeT(frame, SHOT_SIDE_DOLLY_END, SHOT_DASH_FACE_END));
    const arc = Math.sin(p * Math.PI);
    return {
      position: [
        pajeroX + lerp(0.06, 0.22, p) + rumbleX * 0.45,
        lerp(1.37, 1.45, p) + arc * 0.03 + rumbleY * 0.45,
        lerp(-0.84, -0.7, p),
      ],
      target: [pajeroX + 0.336, lerp(1.36, 1.44, p), 0.08],
      fov: lerp(46, 41, p),
      roll: bankRoll * 0.8,
      fillLightIntensity: 1.55,
      fillLightDistance: 6,
      handheldIntensity: 0.22,
      shotId: 'act2-dashboard-face',
    };
  }

  // 4b. Fast & Furious Cutaway Beat A: Footwell Shot — Si A's Left Foot Stomping OEM Ribbed Clutch Pedal
  if (frame < SHOT_CLUTCH_FOOT_END) {
    const p = smoothstep(rangeT(frame, SHOT_DASH_FACE_END, SHOT_CLUTCH_FOOT_END));
    const punch = cutPunch(frame, SHOT_DASH_FACE_END);
    return {
      // Positioned cleanly ahead of Si A's knees looking down at left foot & all 3 OEM pedals
      position: [
        pajeroX + lerp(0.16, 0.2, p) + rumbleX * 0.14,
        lerp(0.96, 0.9, p) + rumbleY * 0.14,
        lerp(-0.34, -0.38, p),
      ],
      target: [pajeroX + 0.2, 0.68, -0.64],
      fov: lerp(56, 50, p) + punch * 3,
      roll: lerp(-0.03, 0.025, p),
      fillLightIntensity: 1.85,
      fillLightDistance: 4.5,
      handheldIntensity: 0.12,
      shotId: 'act2-clutch-footwell',
    };
  }

  // 4c. Fast & Furious Cutaway Beat B: Si A's Left Hand Gripping & Throwing the Chrome Gear Shifter
  if (frame < SHOT_GEAR_SHIFT_END) {
    const p = smoothstep(rangeT(frame, SHOT_CLUTCH_FOOT_END, SHOT_GEAR_SHIFT_END));
    const punch = cutPunch(frame, SHOT_CLUTCH_FOOT_END);
    return {
      position: [
        pajeroX + lerp(-0.38, -0.26, p) + rumbleX * 0.18,
        lerp(1.48, 1.38, p) + rumbleY * 0.18,
        lerp(-0.62, -0.52, p),
      ],
      target: [
        pajeroX + lerp(0.12, 0.18, p),
        lerp(1.18, 1.14, p),
        lerp(-0.16, -0.08, p),
      ],
      fov: lerp(50, 44, p) + punch * 3.2,
      roll: lerp(-0.03, 0.04, p),
      fillLightIntensity: 1.8,
      fillLightDistance: 5,
      handheldIntensity: 0.15,
      shotId: 'act2-gear-clutch-shift',
    };
  }

  // 5. Hood-Mounted Reverse Cam (Glossy Wet Hood -> Windshield & Driver)
  if (frame < SHOT_HOOD_REVERSE_END) {
    const p = smoothstep(rangeT(frame, SHOT_GEAR_SHIFT_END, SHOT_HOOD_REVERSE_END));
    const punch = cutPunch(frame, SHOT_GEAR_SHIFT_END);
    const arc = Math.sin(p * Math.PI);
    return {
      position: [
        pajeroX + lerp(0.68, -0.32, p) + rumbleX * 0.55,
        lerp(1.4, 1.52, p) + arc * 0.08 + rumbleY * 0.5,
        lerp(-2.5, -2.2, p),
      ],
      target: [pajeroX + 0.28, 1.46, 0.12],
      fov: lerp(52, 45, p) + punch * 4,
      roll: lerp(0.045, -0.035, p) + bankRoll,
      fillLightIntensity: 1.4,
      fillLightDistance: 8,
      handheldIntensity: 0.58,
      shotId: 'act2-hood-reverse-cam',
    };
  }

  // 6. Over-Shoulder Forward Windshield Highway POV
  if (frame < SHOT_DASH_POV_END) {
    const p = smoothstep(rangeT(frame, SHOT_HOOD_REVERSE_END, SHOT_DASH_POV_END));
    const punch = cutPunch(frame, SHOT_HOOD_REVERSE_END);
    return {
      position: [
        pajeroX + lerp(0.04, 0.16, p) + rumbleX * 0.5,
        lerp(1.5, 1.42, p) + rumbleY * 0.5,
        lerp(0.3, 0.14, p),
      ],
      target: [pajeroX + 0.26, 1.14, -18.0],
      fov: lerp(52, 58, p) + punch * 3,
      roll: bankRoll * 1.2,
      fillLightIntensity: 1.35,
      fillLightDistance: 8,
      handheldIntensity: 0.26,
      shotId: 'act2-dashboard-pov',
    };
  }

  // 7. Low-Slung Rear Exhaust & Taillight Chase (sweeping arc)
  if (frame < SHOT_REAR_EXHAUST_END) {
    const p = smoothstep(rangeT(frame, SHOT_DASH_POV_END, SHOT_REAR_EXHAUST_END));
    const punch = cutPunch(frame, SHOT_DASH_POV_END);
    const arc = Math.sin(p * Math.PI);
    return {
      position: [
        pajeroX + lerp(-2.05, -1.05, p) - arc * 0.35 + rumbleX * 1.1,
        lerp(0.52, 0.82, p) + rumbleY,
        lerp(4.65, 3.65, p),
      ],
      target: [pajeroX, 0.86, -1.4],
      fov: lerp(50, 56, p) + punch * 4.5,
      roll: lerp(0.068, -0.015, p) + bankRoll,
      fillLightIntensity: 1.2,
      fillLightDistance: 12,
      handheldIntensity: 0.72,
      shotId: 'act2-rear-exhaust-chase',
    };
  }

  // 8. Dynamic 130-Degree Side Orbit Whip (Rear-Right -> Front-Right FPV sweep, elevated clear of oncoming roof)
  if (frame < SHOT_ORBIT_WHIP_END) {
    const p = smoothstep(rangeT(frame, SHOT_REAR_EXHAUST_END, SHOT_ORBIT_WHIP_END));
    const punch = cutPunch(frame, SHOT_REAR_EXHAUST_END);
    const angle = lerp(0.45, 2.65, p);
    const radius = lerp(4.6, 4.1, p) + Math.sin(p * Math.PI) * 0.28;
    return {
      position: [
        pajeroX + Math.sin(angle) * radius + rumbleX,
        lerp(1.65, 1.05, p) + Math.sin(p * Math.PI) * 0.45 + rumbleY,
        Math.cos(angle) * radius,
      ],
      target: [pajeroX, 0.96, -0.2],
      fov: lerp(52, 47, p) + punch * 4,
      roll: Math.sin(p * Math.PI) * -0.075 + bankRoll,
      fillLightIntensity: 1.22,
      fillLightDistance: 13,
      handheldIntensity: 0.54,
      shotId: 'act2-dynamic-orbit-whip',
    };
  }

  // 9. Top-Down God's-Eye Pursuit Drone (graceful subtle spiral)
  if (frame < SHOT_TOP_DOWN_END) {
    const p = smoothstep(rangeT(frame, SHOT_ORBIT_WHIP_END, SHOT_TOP_DOWN_END));
    const punch = cutPunch(frame, SHOT_ORBIT_WHIP_END);
    const arc = Math.sin(p * Math.PI);
    return {
      position: [
        pajeroX + lerp(0.65, -0.55, p) + arc * 0.35,
        lerp(12.0, 8.2, p),
        lerp(2.7, 1.55, p),
      ],
      target: [pajeroX, 0.25, -1.2],
      fov: lerp(48, 54, p) + punch * 3,
      roll: lerp(-0.04, 0.04, p),
      fillLightIntensity: 1.15,
      fillLightDistance: 20,
      handheldIntensity: 0.32,
      shotId: 'act2-topdown-pursuit',
    };
  }

  // 10. Ground-Skimming Bumper-Cam Loom (Ultra-Low Front-Left FPV dive)
  if (frame < SHOT_BUMPER_SKIM_END) {
    const p = smoothstep(rangeT(frame, SHOT_TOP_DOWN_END, SHOT_BUMPER_SKIM_END));
    const punch = cutPunch(frame, SHOT_TOP_DOWN_END);
    const arc = Math.sin(p * Math.PI);
    return {
      position: [
        pajeroX + lerp(-1.4, -2.3, p) - arc * 0.25 + rumbleX * 1.2,
        lerp(0.32, 0.54, p) + rumbleY * 0.8,
        lerp(-5.85, -3.55, p),
      ],
      target: [pajeroX + 0.15, 0.96, -0.6],
      fov: lerp(60, 52, p) + punch * 4.5,
      roll: lerp(-0.075, 0.055, p) + bankRoll,
      fillLightIntensity: 1.25,
      fillLightDistance: 12,
      handheldIntensity: 0.82,
      shotId: 'act2-bumper-skim-loom',
    };
  }

  // 11. Elevated Sweeping Drone Dive-In Chase (curved rear-left FPV swoop, clear of oncoming right traffic)
  if (frame < SHOT_DRONE_DIVE_END) {
    const p = smoothstep(rangeT(frame, SHOT_BUMPER_SKIM_END, SHOT_DRONE_DIVE_END));
    const punch = cutPunch(frame, SHOT_BUMPER_SKIM_END);
    const arc = Math.sin(p * Math.PI);
    return {
      position: [
        pajeroX + lerp(-2.9, -1.15, p) - arc * 0.45 + rumbleX,
        lerp(4.6, 1.85, p) - arc * 0.25 + rumbleY,
        lerp(7.4, 4.15, p),
      ],
      target: [pajeroX + 0.2, 1.02, -4.2],
      fov: lerp(58, 51, p) + punch * 4,
      roll: lerp(-0.055, 0.04, p) + bankRoll,
      fillLightIntensity: 1.15,
      fillLightDistance: 16,
      handheldIntensity: 0.52,
      shotId: 'act2-drone-dive-chase',
    };
  }

  // 12. Rear-Left Mirror Tunnel High-Speed Weave (frames oncoming right traffic whipping past mirror)
  if (frame < SHOT_MIRROR_TUNNEL_END) {
    const p = smoothstep(rangeT(frame, SHOT_DRONE_DIVE_END, SHOT_MIRROR_TUNNEL_END));
    const punch = cutPunch(frame, SHOT_DRONE_DIVE_END);
    return {
      position: [
        pajeroX + lerp(-1.95, -1.48, p) + rumbleX * 1.1,
        lerp(1.02, 0.88, p) + rumbleY * 0.9,
        lerp(3.15, 2.05, p),
      ],
      target: [pajeroX + 0.25, 1.0, -7.5],
      fov: lerp(54, 58, p) + punch * 3.5,
      roll: lerp(0.055, -0.04, p) + bankRoll * 1.2,
      fillLightIntensity: 1.2,
      fillLightDistance: 12,
      handheldIntensity: 0.62,
      shotId: 'act2-mirror-tunnel-weave',
    };
  }

  // 13. Dead-Ahead Low Nose Escalation
  if (frame < SHOT_NOSE_ESCALATION_END) {
    const p = smoothstep(rangeT(frame, SHOT_MIRROR_TUNNEL_END, SHOT_NOSE_ESCALATION_END));
    const punch = cutPunch(frame, SHOT_MIRROR_TUNNEL_END);
    return {
      position: [
        pajeroX + lerp(0.88, 0.05, p) + rumbleX * 1.5,
        lerp(0.88, 0.74, p) + rumbleY * 1.4,
        lerp(-6.0, -4.35, p),
      ],
      target: [pajeroX, 1.02, -0.35],
      fov: lerp(50, 56, p) + punch * 4.5,
      roll: lerp(0.03, -0.05, p),
      fillLightIntensity: 1.28,
      fillLightDistance: 12,
      handheldIntensity: 0.88,
      shotId: 'act2-buildup-front-hero',
    };
  }

  // 14. Interior Shock Anticipation (Si A's Eyes Widen as Glare Approaches)
  if (frame < BUILDUP_CABIN_SHOCK_END) {
    const p = smoothstep(rangeT(frame, SHOT_NOSE_ESCALATION_END, BUILDUP_CABIN_SHOCK_END));
    return {
      position: [
        pajeroX + lerp(0.14, 0.26, p) + rumbleX * 0.75,
        lerp(1.44, 1.47, p) + rumbleY * 0.75,
        lerp(-0.84, -0.66, p),
      ],
      target: [pajeroX + 0.336, 1.46, 0.06],
      fov: lerp(44, 36, p),
      roll: lerp(-0.015, 0.045, p),
      fillLightIntensity: 1.75,
      fillLightDistance: 7,
      handheldIntensity: 0.25,
      shotId: 'act2-cabin-shock-anticipation',
    };
  }

  // 15. Dramatic Flash Cut to Truck Emerging from the Cross-Street Intersection
  if (frame < BUILDUP_TRUCK_FLASH_END) {
    const p = smoothstep(
      rangeT(frame, BUILDUP_CABIN_SHOCK_END, BUILDUP_TRUCK_FLASH_END),
    );
    const punch = cutPunch(frame, BUILDUP_CABIN_SHOCK_END);
    const truck = getAct2TruckState(frame);
    return {
      position: [
        lerp(-3.1, -1.85, p) + rumbleX,
        lerp(2.25, 1.75, p) + rumbleY,
        truck.position[2] + lerp(18.0, 13.8, p),
      ],
      target: [
        lerp(truck.position[0] - 4.2, truck.position[0] - 2.3, p),
        1.42,
        truck.position[2],
      ],
      fov: lerp(55, 47, p) + punch * 5,
      roll: lerp(-0.055, -0.025, p),
      fillLightIntensity: 1.15,
      fillLightDistance: 18,
      handheldIntensity: 0.75,
      shotId: 'act2-truck-flash-cut',
    };
  }

  // 16. Final Collision Rush onto Truck Flank (high-adrenaline whip-in)
  const p = smoothstep(rangeT(frame, BUILDUP_TRUCK_FLASH_END, ACT2_END));
  const punch = cutPunch(frame, BUILDUP_TRUCK_FLASH_END);
  const truck = getAct2TruckState(frame);
  return {
    position: [
      pajeroX - lerp(2.15, 2.85, p) + rumbleX * 1.9,
      lerp(1.18, 1.52, p) + rumbleY * 1.6,
      lerp(-0.25, 1.95, p),
    ],
    target: [
      lerp(pajeroX + 0.15, -0.35, p),
      lerp(1.06, 1.18, p),
      lerp(Math.max(-10, truck.position[2]), -2.75, p),
    ],
    fov: lerp(49, 57, p) + punch * 4.5,
    roll: lerp(0.02, 0.085, p),
    fillLightIntensity: 1.38,
    fillLightDistance: 14,
    handheldIntensity: 0.92,
    shotId: 'act2-final-collision-rush',
  };
}

/**
 * Deterministic world & rain parameters for Act 2 speeding (frames 480..2520).
 */
export function getAct2WorldState(frame: number): Act2WorldState {
  const scrollZ = getAct2ScrollZ(frame);
  const cam = getAct2CameraPose(frame);
  const { x: pajeroX } = getAct2PajeroLateral(frame);

  let speedStreaks = 0.72;
  if (frame < SHOT_FRONT_HERO_END) {
    speedStreaks = lerp(0.48, 0.72, rangeT(frame, ACT2_START, SHOT_FRONT_HERO_END));
  } else if (frame < SHOT_DASH_POV_END) {
    speedStreaks = 0.85;
  } else if (frame < SHOT_TOP_DOWN_END) {
    speedStreaks = 0.92;
  } else if (frame < BUILDUP_CABIN_SHOCK_END) {
    speedStreaks = 1.02;
  } else if (frame < BUILDUP_TRUCK_FLASH_END) {
    speedStreaks = 0.35;
  } else {
    speedStreaks = 1.08;
  }

  const isTruckFlash =
    frame >= BUILDUP_CABIN_SHOCK_END && frame < BUILDUP_TRUCK_FLASH_END;
  const truck = isTruckFlash ? getAct2TruckState(frame) : null;
  const rainCenter: Vec3 =
    isTruckFlash && truck
      ? [truck.position[0] * 0.35, 0, truck.position[2] + 4]
      : [pajeroX, 0, -2];

  return {
    scrollZ,
    // Keep true so both Act 1 intersection (wrapCount=0) and Act 2/3/4 crash perempatan (wrapCount=2) render cleanly
    showIntersection: true,
    cameraZ: cam.position[2],
    rainCenter,
    speedStreaks,
  };
}

/**
 * Act 2: Speeding Cinematic (Frames 480..2520 | 1:34 - 2:08).
 * Si A accelerates aggressively down the rain-drenched Jakarta highway across
 * 5 cinematic angles, culminating in the Canter truck pulling diagonally across
 * the lane right before impact at frame 2520.
 */
/** Smooth feathered longitudinal-fade alpha texture for realistic taillight motion trails. */
function createTailRibbonAlphaTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const w = 128;
  const h = 32;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Horizontal: smooth fade from bright near taillight (x=0) to fully transparent tail (x=128)
  // Vertical: soft Gaussian glow peaking at center (y=16) and 0 at top/bottom edges
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const vy = (y - (h - 1) * 0.5) / ((h - 1) * 0.5);
    const vFalloff = Math.exp(-vy * vy * 3.8);
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      // Soft lead-in (first 6%) + long exponential fade-out tail
      const leadIn = Math.min(1, u / 0.06);
      const trailFade = Math.pow(1 - u, 2.2);
      const a = Math.max(0, Math.min(255, Math.round(leadIn * trailFade * vFalloff * 255)));
      const idx = (y * w + x) * 4;
      img.data[idx] = a;
      img.data[idx + 1] = a;
      img.data[idx + 2] = a;
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export const Scene2Speeding: React.FC<{ readonly splashDensity?: number }> = ({
  splashDensity = 1,
}) => {
  const frame = useCurrentFrame();
  const ribbonAlpha = useMemo(() => createTailRibbonAlphaTexture(), []);
  useEffect(() => {
    return () => {
      ribbonAlpha?.dispose();
    };
  }, [ribbonAlpha]);
  const scrollZ = getAct2ScrollZ(frame);
  const { x: pajeroX, yaw, steer, roll } = getAct2PajeroLateral(frame);
  const truck = getAct2TruckState(frame);

  const speedFactor = clamp01((frame - ACT2_START) / ACT2_DURATION);

  const shift = getAct2GearShiftState(frame);

  // Subtle deterministic high-speed asphalt suspension chatter + turbo shift engagement kick
  const roadBumpY =
    Math.abs(valueNoise1D(frame * 0.55, 'act2-bump-y')) * 0.018;
  const accelPitch =
    valueNoise1D(frame * 0.45, 'act2-pitch') * 0.009 +
    0.014 * (1 - speedFactor * 0.5) +
    shift.shiftKickPitch;

  // Si A driving posture with RHD manual gear shifting (left arm -> console stick, left leg -> clutch stomp)
  const baseDrive = getCharacterPosePreset('driving-calm', (frame % 140) / 140);
  const microShake = valueNoise1D(frame * 0.5, 'act2-si-a') * 0.018;
  const siAPose: RigCharacterPose = {
    ...baseDrive,
    torso: [
      0.11 + speedFactor * 0.04 + shift.handOnStick * 0.06,
      shift.handOnStick * 0.08,
      roll * 0.4 - shift.handOnStick * 0.06,
    ],
    head: [
      -0.04 + microShake - shift.handOnStick * 0.08,
      steer * 0.25 + shift.handOnStick * 0.08,
      microShake * 0.5,
    ],
    // Left arm reaches inward-down from steering wheel squarely onto the shift knob
    leftArm: [
      lerp(1.14, 0.88 + shift.stickPitch * 0.72, shift.handOnStick),
      lerp(0, -0.18, shift.handOnStick),
      lerp(0.2 + steer * 0.15, 0.36, shift.handOnStick),
    ],
    // Right arm grips steering wheel firmly
    rightArm: [1.14, 0, -0.2 + steer * 0.15],
    // Left leg clearly extends onto the OEM ribbed clutch pedal and stomps forward
    leftLeg: [
      1.54 - shift.clutchPress * 0.22,
      0,
      0.12 + shift.clutchPress * 0.1,
    ],
    // Right leg modulates accelerator pedal
    rightLeg: [
      1.42 - shift.gasPress * 0.14,
      0,
      0.06,
    ],
  };

  // Boost cabin glow during interior, hood-reverse, and pre-crash shock shots
  const isInteriorShot =
    (frame >= SHOT_SIDE_DOLLY_END && frame < SHOT_DASH_POV_END) ||
    (frame >= SHOT_NOSE_ESCALATION_END && frame < BUILDUP_CABIN_SHOCK_END);

  return (
    <group name="scene2-speeding">
      {/* Pajero speeding along -Z highway */}
      <PajeroVehicle
        position={[pajeroX, roadBumpY, 0]}
        rotation={[0, yaw, 0]}
        wheelDistance={scrollZ}
        steerAngle={steer}
        suspensionPitch={accelPitch}
        suspensionRoll={roll}
        driverWindowOpen={false}
        interiorLightIntensity={isInteriorShot ? 2.1 : 1.0}
        lights={{
          headlights: 1.45,
          brakeLights: 0.42,
        }}
        driverSlot={
          <MinecraftCharacter
            characterId="pajeroDriver"
            scale={PAJERO_SEATS.scale}
            pose={siAPose}
            expression={frame >= SHOT_NOSE_ESCALATION_END ? 'shocked' : 'neutral'}
            expressionOpacity={frame >= SHOT_NOSE_ESCALATION_END ? 0.95 : 0.8}
          />
        }
      >
        <ManualShiftControls shift={shift} />
      </PajeroVehicle>

      {/* 3-Layer Physical Tire Water Spray: Lateral Water Sheets + Ballistic Droplets + Crimson Rooster Tail */}
      <TireWaterSpray3Layer
        position={[pajeroX, 0, 0]}
        rotationY={yaw}
        intensity={0.78 + 0.48 * speedFactor}
        splashDensity={splashDensity}
      />

      {/* Soft feathered crimson taillight motion-trails (no hard box edges) */}
      {ribbonAlpha &&
        ([-0.68, 0.68] as const).map((tx) => {
          const ribbonLen = 1.4 + speedFactor * 2.6;
          return (
            <group
              key={`tail-ribbon-${tx}`}
              position={[pajeroX + tx, 0.98 + roadBumpY, 2.22 + ribbonLen * 0.5]}
              rotation={[0, yaw * 0.85, 0]}
            >
              {/* Horizontal feathered streak plane */}
              <mesh rotation={[-Math.PI / 2, 0, -Math.PI / 2]}>
                <planeGeometry args={[ribbonLen, 0.28]} />
                <meshBasicMaterial
                  color="#ff1f2d"
                  alphaMap={ribbonAlpha}
                  transparent
                  opacity={0.28 + speedFactor * 0.24}
                  blending={THREE.AdditiveBlending}
                  depthWrite={false}
                  side={THREE.DoubleSide}
                  toneMapped={false}
                />
              </mesh>
              {/* Vertical crossed feathered streak plane for 3D volume from all angles */}
              <mesh rotation={[0, -Math.PI / 2, 0]}>
                <planeGeometry args={[ribbonLen, 0.22]} />
                <meshBasicMaterial
                  color="#ff2b3a"
                  alphaMap={ribbonAlpha}
                  transparent
                  opacity={0.26 + speedFactor * 0.22}
                  blending={THREE.AdditiveBlending}
                  depthWrite={false}
                  side={THREE.DoubleSide}
                  toneMapped={false}
                />
              </mesh>
            </group>
          );
        })}

      {/* Surrounding night traffic cars choreographed for thrilling near-miss overtakes across Act 2 POVs */}
      <Act2TrafficCars act2StartFrame={ACT2_START} />

      {/* Canter truck pulling diagonally across the highway in the 2220..2520 buildup */}
      {truck.visible && (
        <TruckVehicle
          position={truck.position}
          rotation={[0, truck.rotationY, 0]}
          wheelDistance={truck.wheelDistance}
          lights={{
            headlights: 1.9,
            brakeLights: 0.7,
            hazardBlink: 0,
          }}
        />
      )}
    </group>
  );
};
