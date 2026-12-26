import React, { useMemo } from 'react';
import { Easing, useCurrentFrame } from 'remotion';
import {
  FERRARI_SEATS,
  FerrariVehicle,
} from '../jakarta-hari-ini/Vehicles';
import {
  MC_HIP_HEIGHT,
  MinecraftCharacter,
} from '../jakarta-hari-ini/MinecraftCharacter';
import { TireWaterSpray3Layer } from '../jakarta-hari-ini/WaterSplashFX';
import type { FacialExpression, Vec3 } from '../jakarta-hari-ini/types';
import {
  PART2_BEAT_ANCHORS,
  PART2_FPS,
  PART2_LAYOUT,
} from './timelinePart2';

const APPROACH_START_FRAME = 720; // 12.0s
const CREEP_START_FRAME = 1020; // 17.0s
const ESCAPE_END_FRAME = 1620; // 27.0s
const VISIBLE_START_FRAME = 690; // 11.5s (headlights already visible in distance)
const VISIBLE_END_FRAME = 1660; // 27.67s

const START_Z = PART2_LAYOUT.ferrariApproachStartZ; // 22.0
const GAZE_Z = PART2_LAYOUT.ferrariGazeZ; // -1.4
const CREEP_END_Z = -2.1;
const ESCAPE_END_Z = PART2_LAYOUT.ferrariEscapeEndZ; // -95.0

// High-influence non-linear easing curves (no linear robotic interpolation)
const EASE_BRAKE = Easing.bezier(0.16, 0.84, 0.34, 1.0);
const EASE_CREEP = Easing.bezier(0.25, 0.1, 0.25, 1.0);
const EASE_ESCAPE = Easing.bezier(0.62, 0.0, 0.92, 0.35);
const EASE_HEAD_TURN = Easing.bezier(0.22, 1.0, 0.36, 1.0);
const EASE_HEAD_SNAP = Easing.bezier(0.2, 0.92, 0.24, 1.0);
const EASE_RECOIL = Easing.bezier(0.16, 1.0, 0.3, 1.0);
const EASE_SOFT = Easing.bezier(0.42, 0.0, 0.2, 1.0);

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easedWindow(
  frame: number,
  start: number,
  end: number,
  easeFn: (t: number) => number,
): number {
  if (frame <= start) return 0;
  if (frame >= end) return 1;
  return easeFn((frame - start) / Math.max(1, end - start));
}

function evalFerrariZ(frame: number): number {
  const gasOffFrame = PART2_BEAT_ANCHORS.ferrariGasOffFrame;

  if (frame <= APPROACH_START_FRAME) {
    return START_Z;
  }

  if (frame <= CREEP_START_FRAME) {
    const u = (frame - APPROACH_START_FRAME) / (CREEP_START_FRAME - APPROACH_START_FRAME);
    return lerp(START_Z, GAZE_Z, EASE_BRAKE(u));
  }

  if (frame <= gasOffFrame) {
    const u = (frame - CREEP_START_FRAME) / Math.max(1, gasOffFrame - CREEP_START_FRAME);
    return lerp(GAZE_Z, CREEP_END_Z, EASE_CREEP(u));
  }

  if (frame <= ESCAPE_END_FRAME) {
    const u = (frame - gasOffFrame) / Math.max(1, ESCAPE_END_FRAME - gasOffFrame);
    return lerp(CREEP_END_Z, ESCAPE_END_Z, EASE_ESCAPE(u));
  }

  return ESCAPE_END_Z;
}

export interface FerrariKinematics {
  readonly position: Vec3;
  readonly z: number;
  readonly speedMps: number;
  readonly accelMps2: number;
  readonly wheelDistance: number;
  readonly suspensionPitch: number;
  readonly suspensionRoll: number;
  readonly suspensionHeaveY: number;
  readonly brakeLights: number;
  readonly interiorLightIntensity: number;
  readonly sprayIntensity: number;
  readonly visible: boolean;
}

/**
 * Deterministic Ferrari F8 kinematics & suspension physics for Part 2.
 * Exported so camera splines and lighting systems can inspect exact Z, speed,
 * and phase timing without duplicating motion curves.
 */
export function getFerrariKinematics(frame: number): FerrariKinematics {
  const gasOffFrame = PART2_BEAT_ANCHORS.ferrariGasOffFrame;
  const dt = 1 / PART2_FPS;

  const z = evalFerrariZ(frame);
  const zPrev = evalFerrariZ(frame - 1);
  const zNext = evalFerrariZ(frame + 1);
  const speedMps = Math.max(0, (zPrev - zNext) / (2 * dt));

  const speedPrev = Math.max(0, (evalFerrariZ(frame - 2) - z) / (2 * dt));
  const speedNext = Math.max(0, (z - evalFerrariZ(frame + 2)) / (2 * dt));
  const accelMps2 = (speedNext - speedPrev) / (2 * dt);

  const wheelDistance = Math.max(0, START_Z - z);

  // 1. Suspension Pitch: braking nose-dive (< 0) -> damped creep rebound -> launch squat (> 0)
  const brakeDiveIn = easedWindow(frame, 725, 815, EASE_HEAD_TURN);
  const brakeDiveOut = easedWindow(frame, 955, 1035, EASE_SOFT);
  const brakingDive = -0.036 * brakeDiveIn * (1 - brakeDiveOut);

  // Subtle damped spring rebound right as brakes ease off into the creep beat
  let brakeRebound = 0;
  if (frame >= 990 && frame <= 1085) {
    const u = (frame - 990) / 95;
    brakeRebound = Math.sin(u * Math.PI * 1.5) * Math.exp(-u * 3.2) * 0.011;
  }

  // Decisive rear-wheel-drive acceleration squat starting exactly on gasOffFrame
  let launchSquat = 0;
  if (frame >= gasOffFrame) {
    const fSince = frame - gasOffFrame;
    const punchUp = easedWindow(frame, gasOffFrame, gasOffFrame + 16, EASE_RECOIL);
    const settleTail = Math.exp(-Math.max(0, fSince - 16) / 115);
    const highSpeedPitch = 0.014 * clamp01(speedMps / 24);
    launchSquat = punchUp * (0.044 * settleTail + highSpeedPitch);
  }

  const suspensionPitch = brakingDive + brakeRebound + launchSquat;

  // 2. Subtle body roll from road crown, braking transfer, and launch torque twist
  const speedNorm = clamp01(speedMps / 14);
  const roadRoll = Math.sin(wheelDistance * 0.42 + 0.4) * 0.0065 * speedNorm;
  const brakeWeightRoll = -0.004 * brakeDiveIn * (1 - brakeDiveOut);
  const launchTorqueRoll =
    frame >= gasOffFrame
      ? 0.012 *
        easedWindow(frame, gasOffFrame, gasOffFrame + 14, EASE_RECOIL) *
        Math.exp(-Math.max(0, frame - gasOffFrame) / 55)
      : 0;
  const suspensionRoll = roadRoll + brakeWeightRoll + launchTorqueRoll;

  // 3. Deterministic micro road-bump heave + faint V8 idle vibration during creep
  const roadMicroBump =
    (Math.sin(wheelDistance * 1.85) * 0.0055 +
      Math.sin(wheelDistance * 4.2 + 1.3) * 0.0028) *
    clamp01(speedMps / 5);
  const v8IdlePulse =
    Math.sin((frame / PART2_FPS) * 28.0) * 0.0011 * (1 - speedNorm * 0.7);
  const squatDrop = -launchSquat * 0.35;
  const suspensionHeaveY = roadMicroBump + v8IdlePulse + squatDrop;

  // 4. Taillights / brake lights (0.9 during braking, 0.74 creep, 0.65 escape)
  let brakeLights = 0.65;
  if (frame < CREEP_START_FRAME) {
    const brakeRamp = easedWindow(frame, 720, 755, EASE_HEAD_TURN);
    brakeLights = lerp(0.55, 0.9, brakeRamp);
  } else if (frame < gasOffFrame) {
    const release = easedWindow(frame, gasOffFrame - 12, gasOffFrame, EASE_SOFT);
    brakeLights = lerp(0.76, 0.65, release);
  } else {
    brakeLights = 0.65;
  }

  // 5. Interior cabin light kept subtle & glare-free during Scene 4 so faces read cleanly without blowing out glass
  const gazeBoostIn = easedWindow(frame, 860, 1020, EASE_SOFT);
  const gazePeak =
    easedWindow(frame, 1020, PART2_BEAT_ANCHORS.ferrariWindowGazeFrame, EASE_SOFT) *
    (1 - easedWindow(frame, gasOffFrame - 10, gasOffFrame + 60, EASE_SOFT));
  const interiorLightIntensity = 0.36 + 0.14 * gazeBoostIn + 0.12 * gazePeak;

  // 6. Tire water spray intensity synced strictly to road speed + launch burnout surge
  const baseSpray = clamp01((speedMps - 1.4) / 14.5) * 1.15;
  const launchSurge =
    frame >= gasOffFrame
      ? 0.55 *
        easedWindow(frame, gasOffFrame, gasOffFrame + 18, EASE_RECOIL) *
        Math.exp(-Math.max(0, frame - gasOffFrame - 18) / 70)
      : 0;
  const sprayIntensity = Math.min(1.45, baseSpray + launchSurge);

  return {
    position: [PART2_LAYOUT.ferrariLaneX, 0, z],
    z,
    speedMps,
    accelMps2,
    wheelDistance,
    suspensionPitch,
    suspensionRoll,
    suspensionHeaveY,
    brakeLights,
    interiorLightIntensity,
    sprayIntensity,
    visible: frame >= VISIBLE_START_FRAME && frame <= VISIBLE_END_FRAME,
  };
}

export interface FerrariSceneRigProps {
  /** Density multiplier for tire water spray (0.3 preview / 1.0 ultra). Defaults to 1. */
  readonly splashDensity?: number;
}

/**
 * Ferrari F8 Tributo scene rig for Part 2 (Scenes 4–5):
 * - Deterministic deceleration, window-gaze creep, and beat-locked cold gas-off
 * - Articulated Cewek.png (left/-X window seat) & Pengemudi Ferrari.png (right/+X driver seat)
 *   with non-linear bezier easing, 3-frame overlapping action, and launch anticipation/recoil
 * - Synced 4-wheel rotation & 3-layer wet-asphalt tire water spray
 */
export const FerrariSceneRig: React.FC<FerrariSceneRigProps> = ({
  splashDensity = 1,
}) => {
  const frame = useCurrentFrame();
  const kin = getFerrariKinematics(frame);
  const gasOffFrame = PART2_BEAT_ANCHORS.ferrariGasOffFrame;
  const timeSec = frame / PART2_FPS;

  // --- Cewek.png (Left/-X passenger seat, closest to camera & Pajero wreckage) ---
  const cewekRig = useMemo(() => {
    // Head leads the turn toward the left (-X) window (+Y yaw ~0.95 rad)
    const headTurnIn = easedWindow(frame, 955, 1030, EASE_HEAD_TURN);
    const headTurnBack = easedWindow(frame, gasOffFrame + 4, gasOffFrame + 44, EASE_SOFT);
    const headGazeWeight = headTurnIn * (1 - headTurnBack * 0.92);

    // Torso follows 3 frames later (overlapping action)
    const torsoTurnIn = easedWindow(frame, 958, 1039, EASE_HEAD_TURN);
    const torsoTurnBack = easedWindow(frame, gasOffFrame + 7, gasOffFrame + 50, EASE_SOFT);
    const torsoGazeWeight = torsoTurnIn * (1 - torsoTurnBack * 0.92);

    // Subtle organic breathing & car-cabin micro-sway so character never looks frozen
    const breath = Math.sin(timeSec * 2.15 + 0.4);
    const gazeSubtleShift = Math.sin(timeSec * 1.15) * 0.028 * headGazeWeight;

    // Inertial backward recoil into seat when Ferrari floors the throttle
    const recoilIn = easedWindow(frame, gasOffFrame, gasOffFrame + 12, EASE_RECOIL);
    const recoilOut = easedWindow(frame, gasOffFrame + 14, gasOffFrame + 54, EASE_SOFT);
    const launchRecoil = recoilIn * (1 - recoilOut);

    const headRot: Vec3 = [
      -0.02 - 0.065 * headGazeWeight + breath * 0.014 - 0.14 * launchRecoil,
      1.08 * headGazeWeight + gazeSubtleShift,
      -0.055 * headGazeWeight + breath * 0.008,
    ];

    const torsoRot: Vec3 = [
      0.04 + 0.045 * torsoGazeWeight + breath * 0.01 - 0.11 * launchRecoil,
      0.22 * torsoGazeWeight,
      0.055 * torsoGazeWeight,
    ];

    // Arms tense slightly on lap / door sill during shocked gaze, then settle on gas-off
    const leftArmRot: Vec3 = [
      0.52 + 0.18 * torsoGazeWeight - 0.08 * launchRecoil,
      0.08 * torsoGazeWeight,
      0.16 + 0.06 * torsoGazeWeight,
    ];
    const rightArmRot: Vec3 = [
      0.46 + 0.14 * torsoGazeWeight - 0.08 * launchRecoil,
      -0.06 * torsoGazeWeight,
      -0.14 - 0.04 * torsoGazeWeight,
    ];

    // Expression choreography: shocked -> guilty -> cold neutral as car pulls away
    let expression: FacialExpression = 'shocked';
    let fromExpression: FacialExpression | undefined = undefined;
    let expressionBlend = 1;

    if (frame >= 1135 && frame < 1245) {
      fromExpression = 'shocked';
      expression = 'guilty';
      expressionBlend = easedWindow(frame, 1135, 1245, EASE_SOFT);
    } else if (frame >= 1245 && frame < gasOffFrame - 12) {
      expression = 'guilty';
      expressionBlend = 1;
    } else if (frame >= gasOffFrame - 12) {
      fromExpression = 'guilty';
      expression = 'neutral';
      expressionBlend = easedWindow(frame, gasOffFrame - 12, gasOffFrame + 26, EASE_SOFT);
    }

    return {
      headRot,
      torsoRot,
      leftArmRot,
      rightArmRot,
      expression,
      fromExpression,
      expressionBlend,
    };
  }, [frame, gasOffFrame, timeSec]);

  // --- Pengemudi Ferrari.png (Right/+X driver seat, holding steering wheel) ---
  const driverRig = useMemo(() => {
    // Glances left (+Y yaw ~0.72 rad) toward the crash, then snaps forward 8f BEFORE gasOffFrame (anticipation!)
    const glanceIn = easedWindow(frame, 985, 1045, EASE_HEAD_TURN);
    const snapForward = easedWindow(frame, gasOffFrame - 8, gasOffFrame + 10, EASE_HEAD_SNAP);
    const headGlance = glanceIn * (1 - snapForward);

    // Torso follows 3 frames behind head on both glance-in and anticipation snap
    const torsoIn = easedWindow(frame, 988, 1054, EASE_HEAD_TURN);
    const torsoForward = easedWindow(frame, gasOffFrame - 5, gasOffFrame + 16, EASE_HEAD_SNAP);
    const torsoGlance = torsoIn * (1 - torsoForward);

    // Leans decisively into the wheel right as he floors the throttle
    const wheelLeanIn = easedWindow(frame, gasOffFrame - 6, gasOffFrame + 14, EASE_HEAD_SNAP);
    const wheelLeanSettle = easedWindow(frame, gasOffFrame + 32, gasOffFrame + 95, EASE_SOFT);
    const wheelLean = wheelLeanIn * (1 - wheelLeanSettle * 0.45);

    const breath = Math.sin(timeSec * 1.9 + 1.2);

    const headRot: Vec3 = [
      -0.02 - 0.04 * headGlance + 0.05 * wheelLean + breath * 0.012,
      0.84 * headGlance,
      -0.04 * headGlance,
    ];

    const torsoRot: Vec3 = [
      -0.04 + 0.03 * torsoGlance + 0.11 * wheelLean + breath * 0.008,
      0.16 * torsoGlance,
      0.03 * torsoGlance,
    ];

    // Both hands locked firmly on steering wheel, tightening slightly on launch
    const leftArmRot: Vec3 = [1.32 + 0.06 * wheelLean, 0.04 * torsoGlance, 0.22];
    const rightArmRot: Vec3 = [1.38 + 0.06 * wheelLean, -0.02, -0.18];

    const expression: FacialExpression =
      frame >= 1015 && frame < gasOffFrame - 10 ? 'guilty' : 'neutral';

    return {
      headRot,
      torsoRot,
      leftArmRot,
      rightArmRot,
      expression,
    };
  }, [frame, gasOffFrame, timeSec]);

  if (!kin.visible) {
    return null;
  }

  const seatedLegsLeft: Vec3 = [1.46, 0.06, -0.04];
  const seatedLegsRight: Vec3 = [1.46, -0.06, 0.04];
  // Lower seated offset (-0.18m) & compact scale (0.62) so both heads sit cleanly inside window frame below roof
  const seatedOffset: Vec3 = [0, -MC_HIP_HEIGHT - 0.18, 0];
  const ferrariCharScale = Math.min(0.62, FERRARI_SEATS.scale);

  return (
    <group name="part2-ferrari-scene-rig">
      <FerrariVehicle
        position={kin.position}
        rotation={[0, 0, 0]}
        wheelDistance={kin.wheelDistance}
        suspensionPitch={kin.suspensionPitch}
        suspensionRoll={kin.suspensionRoll}
        suspensionHeaveY={kin.suspensionHeaveY}
        glassOpacity={0.07}
        interiorLightIntensity={kin.interiorLightIntensity}
        lights={{
          headlights: 0.72,
          brakeLights: kin.brakeLights,
          cabinLight: kin.interiorLightIntensity,
        }}
        passengerSlot={
          <MinecraftCharacter
            characterId="girlfriend"
            preset="standing"
            scale={ferrariCharScale}
            bodyOffset={seatedOffset}
            headRot={cewekRig.headRot}
            torsoRot={cewekRig.torsoRot}
            leftArmRot={cewekRig.leftArmRot}
            rightArmRot={cewekRig.rightArmRot}
            leftLegRot={seatedLegsLeft}
            rightLegRot={seatedLegsRight}
            expression={cewekRig.expression}
            fromExpression={cewekRig.fromExpression}
            expressionBlend={cewekRig.expressionBlend}
            expressionOpacity={1}
          />
        }
        driverSlot={
          <MinecraftCharacter
            characterId="ferrariDriver"
            preset="standing"
            scale={ferrariCharScale}
            bodyOffset={seatedOffset}
            headRot={driverRig.headRot}
            torsoRot={driverRig.torsoRot}
            leftArmRot={driverRig.leftArmRot}
            rightArmRot={driverRig.rightArmRot}
            leftLegRot={seatedLegsLeft}
            rightLegRot={seatedLegsRight}
            expression={driverRig.expression}
            expressionOpacity={0.95}
          />
        }
      >
        {/* Soft low dashboard fill inside cockpit — illuminates faces cleanly without white glass glare */}
        <pointLight
          position={[0.02, 0.58, -0.46]}
          color="#ffd0a0"
          intensity={kin.interiorLightIntensity * 0.55}
          distance={2.1}
          decay={1.8}
        />
      </FerrariVehicle>

      {/* Speed-synced 3-layer tire water spray erupting during approach & cold gas-off */}
      <TireWaterSpray3Layer
        position={kin.position}
        rotationY={0}
        intensity={kin.sprayIntensity}
        splashDensity={splashDensity}
      />
    </group>
  );
};
