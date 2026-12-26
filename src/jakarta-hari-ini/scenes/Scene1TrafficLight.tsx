import React from 'react';
import { useCurrentFrame } from 'remotion';
import {
  MinecraftCharacter,
  blendCharacterPoses,
  getCharacterPosePreset,
} from '../MinecraftCharacter';
import {
  FerrariVehicle,
  PAJERO_SEATS,
  PajeroVehicle,
} from '../Vehicles';
import { MicroCrownSplashes } from '../WaterSplashFX';
import { TireSpray } from '../WeatherFX';
import { ACT1_PHASES, getRangeProgress } from '../timeline';
import type { CameraPose, FacialExpression, Vec3 } from '../types';
import {
  ACT1_CAR_STOP_Z,
  LANE_FERRARI_X,
  LANE_PAJERO_X,
} from '../worldConfig';

export interface SceneWorldState {
  readonly scrollZ: number;
  readonly showIntersection: boolean;
  readonly cameraZ: number;
  readonly rainCenter: Vec3;
  readonly speedStreaks: number;
}

const ACT1_LAUNCH_END_SCROLL_Z = 3.5;
const PAJERO_APPROACH_START_Z = 15.5;
const PAJERO_APPROACH_STOP_FRAME = 165;

interface PajeroApproachState {
  readonly z: number;
  readonly rolledDistance: number;
  readonly brakePitch: number;
  readonly brakeLightIntensity: number;
  readonly approachSpray: number;
}

/**
 * Deterministic arrival & braking kinematics at the start of Act 1 (frames 0..165):
 * Pajero rolls in down the wet left lane from Z=+15.5m and brakes smoothly to a halt
 * at ACT1_CAR_STOP_Z (0.0) beside the waiting Ferrari, with realistic nose-dive & rebound settle.
 */
function getPajeroApproachState(frame: number): PajeroApproachState {
  if (frame <= 0) {
    return {
      z: PAJERO_APPROACH_START_Z,
      rolledDistance: 0,
      brakePitch: 0,
      brakeLightIntensity: 0.45,
      approachSpray: 0.48,
    };
  }

  if (frame < PAJERO_APPROACH_STOP_FRAME) {
    const u = clamp01(frame / PAJERO_APPROACH_STOP_FRAME);
    const eased = 1 - Math.pow(1 - u, 3);
    const z = lerp(PAJERO_APPROACH_START_Z, ACT1_CAR_STOP_Z, eased);
    const speedNorm = Math.pow(1 - u, 2); // 1 -> 0
    // Brake lights engage as Pajero decelerates toward the red light
    const brakingEnvelope = smoothstep(clamp01((u - 0.18) / 0.22));
    const diveWave = Math.sin(clamp01((u - 0.15) / 0.85) * Math.PI);
    return {
      z,
      rolledDistance: PAJERO_APPROACH_START_Z - z,
      brakePitch: -0.024 * diveWave,
      brakeLightIntensity: lerp(0.45, 1.32, brakingEnvelope),
      approachSpray: speedNorm * 0.52,
    };
  }

  // Crisp damped suspension settle rebound right as the heavy SUV comes to a full stop (165..198)
  const dt = frame - PAJERO_APPROACH_STOP_FRAME;
  const settlePitch =
    dt < 34 ? Math.sin(dt * 0.24) * Math.exp(-dt * 0.12) * 0.014 : 0;

  return {
    z: ACT1_CAR_STOP_Z,
    rolledDistance: PAJERO_APPROACH_START_Z,
    brakePitch: settlePitch,
    brakeLightIntensity: 0.95,
    approachSpray: 0,
  };
}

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

/**
 * Computes Act 1 road scroll distance in meters.
 * Stationary (0) through frames 0..440 (red light), then accelerates smoothly
 * from 0 to 3.5m across frames 440..480 to hand off seamlessly into Act 2.
 */
function getAct1ScrollZ(frame: number): number {
  if (frame <= ACT1_PHASES.GREEN_LIGHT_LAUNCH.start) {
    return 0;
  }
  const p = getRangeProgress(frame, ACT1_PHASES.GREEN_LIGHT_LAUNCH);
  return ACT1_LAUNCH_END_SCROLL_Z * p * p;
}

/**
 * Deterministic 9:16 portrait camera choreography for Act 1 (frames 0..480).
 * Shot 1 (0..150): Establishing wide showing Pajero, Ferrari, wet road, and RED gantry.
 * Shot 2 (150..270): Over-the-shoulder glance from Si A through open window into Ferrari.
 * Shot 3 (270..360): Close-up of Si A's patient hand gesture and calm sigh.
 * Shot 4 (360..440): Tight close-up of Pacar turning toward Si A (smile -> shocked -> guilty).
 * Shot 5 (440..480): Low rear-wheel launch shot framing spinning tire spray & GREEN signal.
 */
export function getAct1CameraPose(frame: number): CameraPose {
  if (frame < ACT1_PHASES.OVER_SHOULDER_REVEAL.start) {
    const p = smoothstep(getRangeProgress(frame, ACT1_PHASES.ESTABLISHING));
    const arcSin = Math.sin(p * Math.PI);
    const approach = getPajeroApproachState(frame);
    // Track Pajero rolling in (Z=+15.5 -> 0) and braking beside Ferrari under the glowing RED gantry
    const camZ = lerp(20.4, 10.6, p);
    const targetZ = lerp(approach.z - 5.2, -3.8, smoothstep(clamp01(p * 1.15)));
    return {
      position: [
        lerp(-2.35, 0.15, p) + arcSin * 0.45,
        lerp(1.48, 2.22, p) + arcSin * 0.22,
        camZ,
      ],
      target: [lerp(-1.15, 0.0, p), lerp(1.55, 2.05, p), targetZ],
      fov: lerp(56, 52, p),
      roll: lerp(-0.04, 0.012, p),
      fillLightIntensity: 1.08,
      fillLightDistance: 18,
      handheldIntensity: 0.36,
      shotId: 'act1-establishing',
    };
  }

  if (frame < ACT1_PHASES.PATIENT_HAND.start) {
    const p = smoothstep(
      getRangeProgress(frame, ACT1_PHASES.OVER_SHOULDER_REVEAL),
    );
    const arcSin = Math.sin(p * Math.PI);
    return {
      // Fluid curved push-in through Pajero window into Ferrari cabin with rack-focus FOV tighten
      position: [
        lerp(-1.36, -0.78, p),
        lerp(1.26, 1.11, p) + arcSin * 0.05,
        lerp(-0.28, -0.08, p) - arcSin * 0.06,
      ],
      target: [1.85, 0.98, -0.02],
      fov: lerp(50, 36, p),
      roll: lerp(-0.018, 0.014, p),
      fillLightIntensity: 1.12,
      fillLightDistance: 10,
      handheldIntensity: 0.4,
      shotId: 'act1-over-shoulder-reveal',
    };
  }

  if (frame < ACT1_PHASES.GIRLFRIEND_SHOCK.start) {
    const p = smoothstep(getRangeProgress(frame, ACT1_PHASES.PATIENT_HAND));
    const arcSin = Math.sin(p * Math.PI);
    return {
      // Intimate curved arc gently orbiting Si A's driver window with slow emotional push-in
      position: [
        lerp(-0.24, -0.5, p) + arcSin * 0.08,
        lerp(1.62, 1.49, p) + arcSin * 0.04,
        lerp(-0.66, -0.4, p),
      ],
      target: [-1.56, lerp(1.26, 1.22, p), -0.02],
      fov: lerp(48, 41, p),
      roll: lerp(0.02, -0.015, p),
      fillLightIntensity: 1.05,
      fillLightDistance: 8,
      handheldIntensity: 0.3,
      shotId: 'act1-patient-hand',
    };
  }

  if (frame < ACT1_PHASES.GREEN_LIGHT_LAUNCH.start) {
    const p = smoothstep(getRangeProgress(frame, ACT1_PHASES.GIRLFRIEND_SHOCK));
    const arcSin = Math.sin(p * Math.PI);
    return {
      // Dramatic dolly-zoom tension tighten as Pacar turns and realizes Si A saw her
      position: [
        lerp(0.28, 0.5, p),
        lerp(1.14, 1.06, p) - arcSin * 0.03,
        lerp(0.22, 0.32, p) + arcSin * 0.04,
      ],
      target: [1.59, 0.98, -0.03],
      fov: lerp(38, 28, p),
      roll: lerp(-0.01, 0.032, p),
      fillLightIntensity: 0.8,
      fillLightDistance: 8,
      handheldIntensity: 0.36,
      shotId: 'act1-girlfriend-shock',
    };
  }

  // Traffic light turns GREEN + aggressive low-squat whip push-in & FOV punch
  const p = smoothstep(getRangeProgress(frame, ACT1_PHASES.GREEN_LIGHT_LAUNCH));
  return {
    position: [
      lerp(-0.22, -0.68, p),
      lerp(0.68, 0.46, p),
      lerp(4.05, 2.45, p),
    ],
    target: [lerp(-1.58, -1.78, p), lerp(1.22, 0.92, p), lerp(-2.4, -1.8, p)],
    fov: lerp(46, 58, p),
    roll: lerp(0.01, -0.055, p),
    fillLightIntensity: 1.25,
    fillLightDistance: 12,
    handheldIntensity: 0.72,
    shotId: 'act1-green-light-launch',
  };
}

/**
 * Deterministic world & weather parameters synchronized to Act 1 choreography.
 */
export function getAct1WorldState(frame: number): SceneWorldState {
  const scrollZ = getAct1ScrollZ(frame);
  const cam = getAct1CameraPose(frame);
  const launchProgress = getRangeProgress(
    frame,
    ACT1_PHASES.GREEN_LIGHT_LAUNCH,
  );

  return {
    scrollZ,
    showIntersection: true,
    cameraZ: cam.position[2],
    rainCenter: [0, 0, -2],
    speedStreaks: launchProgress * 0.45,
  };
}

/**
 * Act 1: Pertemuan di Lampu Merah (Frames 0..480 | 1:26 - 1:34).
 * Pajero stops beside Ferrari at the red intersection; Si A sees Pacar laughing
 * with Cowo Lain, takes a calm patient breath, Pacar turns in shock, and Pajero
 * launches hard on green.
 */
export const Scene1TrafficLight: React.FC<{ readonly splashDensity?: number }> = ({
  splashDensity = 1,
}) => {
  const frame = useCurrentFrame();
  const scrollZ = getAct1ScrollZ(frame);
  const launchP = getRangeProgress(frame, ACT1_PHASES.GREEN_LIGHT_LAUNCH);
  const approach = getPajeroApproachState(frame);

  // Subtle deterministic engine idle vibration when stopped, transitioning into launch squat
  const idleY =
    frame < ACT1_PHASES.GREEN_LIGHT_LAUNCH.start
      ? Math.sin(frame * 0.65) * 0.0028
      : 0;
  const pajeroPitch = approach.brakePitch + launchP * 0.036;
  const pajeroWheelDistance = approach.rolledDistance + scrollZ * 2.6;

  // Ferrari stays halted at the stop line as Pajero launches forward (-Z),
  // so relative to the scrolling road Ferrari shifts backward to +scrollZ.
  const ferrariZ = ACT1_CAR_STOP_Z + scrollZ;
  const ferrariIdleY = Math.sin(frame * 0.78 + 1.4) * 0.0022;

  // --- Si A (Pajero Driver) Deterministic Pose & Expression ---
  const calmBreathP = (frame % 180) / 180;
  const calmPose = getCharacterPosePreset('driving-calm', calmBreathP);

  let siAPose = calmPose;
  let siAExpression: FacialExpression = 'neutral';
  let siAFromExpression: FacialExpression | undefined;
  let siAExprBlend = 1;
  let siAExprOpacity = 0.8;

  if (frame < ACT1_PHASES.OVER_SHOULDER_REVEAL.start) {
    // Glance begins turning right during final 50 frames of establishing shot
    const preLookStart = ACT1_PHASES.OVER_SHOULDER_REVEAL.start - 50;
    const preLook = smoothstep(clamp01((frame - preLookStart) / 50));
    siAPose =
      preLook > 0
        ? getCharacterPosePreset('looking-right', preLook * 0.55)
        : calmPose;
  } else if (frame < ACT1_PHASES.PATIENT_HAND.start) {
    const p = getRangeProgress(frame, ACT1_PHASES.OVER_SHOULDER_REVEAL);
    siAPose = getCharacterPosePreset('looking-right', 0.55 + 0.45 * smoothstep(p));
    siAExpression = 'neutral';
  } else if (frame < ACT1_PHASES.GIRLFRIEND_SHOCK.start) {
    const p = getRangeProgress(frame, ACT1_PHASES.PATIENT_HAND);
    const lookRightPose = getCharacterPosePreset('looking-right', 1);
    const patientPose = getCharacterPosePreset('patient-gesture', p);
    const blendIn = smoothstep(clamp01(p / 0.16));
    siAPose = blendCharacterPoses(lookRightPose, patientPose, blendIn);
    siAFromExpression = 'neutral';
    siAExpression = 'guilty';
    siAExprBlend = smoothstep(clamp01((p - 0.2) / 0.55));
    siAExprOpacity = 0.9;
  } else if (frame < ACT1_PHASES.GREEN_LIGHT_LAUNCH.start) {
    // Gently settles hands back onto steering wheel facing forward
    const p = smoothstep(getRangeProgress(frame, ACT1_PHASES.GIRLFRIEND_SHOCK));
    const patientEnd = getCharacterPosePreset('patient-gesture', 1);
    siAPose = blendCharacterPoses(patientEnd, calmPose, p);
    siAExpression = 'guilty';
    siAExprOpacity = lerp(0.9, 0.75, p);
  } else {
    // Grips steering wheel firmly forward on green-light launch
    siAPose = {
      ...calmPose,
      torso: [0.1, 0, 0],
      head: [-0.05, 0, 0],
      leftArm: [1.14, 0, 0.2],
      rightArm: [1.14, 0, -0.2],
    };
    siAExpression = 'neutral';
  }

  // --- Pacar (Ferrari Passenger) Deterministic Pose & Facial Expression ---
  const laughProgress = (frame % 240) / 240;
  let pacarPose = getCharacterPosePreset('laughing-passenger', laughProgress);
  let pacarFromExpression: FacialExpression | undefined;
  let pacarExpression: FacialExpression = 'smile';
  let pacarExprBlend = 1;

  if (frame >= ACT1_PHASES.GIRLFRIEND_SHOCK.start) {
    const shockRangeP = getRangeProgress(frame, ACT1_PHASES.GIRLFRIEND_SHOCK);
    pacarPose = getCharacterPosePreset('turn-shocked', shockRangeP);

    if (shockRangeP < 0.22) {
      pacarExpression = 'smile';
      pacarExprBlend = 1;
    } else if (shockRangeP < 0.68) {
      // Smooth smile -> shocked realization
      pacarFromExpression = 'smile';
      pacarExpression = 'shocked';
      pacarExprBlend = smoothstep(clamp01((shockRangeP - 0.22) / 0.4));
    } else {
      // Shocked -> lingering guilty expression
      pacarFromExpression = 'shocked';
      pacarExpression = 'guilty';
      pacarExprBlend = smoothstep(clamp01((shockRangeP - 0.68) / 0.32)) * 0.7;
    }
  }

  // --- Cowo Lain (Ferrari Driver) Deterministic Pose ---
  const cowoProgress = (frame % 210) / 210;
  const cowoPose = getCharacterPosePreset('driving-ferrari', cowoProgress);

  const isLaunching = frame >= ACT1_PHASES.GREEN_LIGHT_LAUNCH.start;
  const tireSprayIntensity = isLaunching
    ? 0.35 + 0.95 * smoothstep(launchP)
    : approach.approachSpray;

  return (
    <group name="scene1-traffic-light">
      {/* Si A's Mitsubishi Pajero rolling in along left lane (Z=+15.5 -> 0) and stopping beside Ferrari */}
      <PajeroVehicle
        position={[LANE_PAJERO_X, idleY, approach.z]}
        rotation={[0, 0, 0]}
        wheelDistance={pajeroWheelDistance}
        suspensionPitch={pajeroPitch}
        driverWindowOpen={true}
        interiorLightIntensity={1.45}
        lights={{
          headlights: 1.15,
          brakeLights: isLaunching ? 0.35 : approach.brakeLightIntensity,
        }}
        driverSlot={
          <MinecraftCharacter
            characterId="pajeroDriver"
            scale={PAJERO_SEATS.scale}
            pose={siAPose}
            fromExpression={siAFromExpression}
            expression={siAExpression}
            expressionBlend={siAExprBlend}
            expressionOpacity={siAExprOpacity}
          />
        }
      />

      {/* Rear tire wet-asphalt spray during initial approach and green-light burnout launch */}
      {tireSprayIntensity > 0.02 && (
        <TireSpray
          origin={[LANE_PAJERO_X, 0.06, approach.z + 1.55]}
          intensity={tireSprayIntensity}
          wheelTrackHalfWidth={0.82}
        />
      )}

      {/* Ferrari F8 stopped directly beside Pajero in right lane (X = +1.9) */}
      <FerrariVehicle
        position={[LANE_FERRARI_X, ferrariIdleY, ferrariZ]}
        rotation={[0, 0, 0]}
        glassOpacity={0.14}
        interiorLightIntensity={1.15}
        lights={{
          headlights: 1.05,
          brakeLights: 0.85,
        }}
        passengerSlot={
          <MinecraftCharacter
            characterId="girlfriend"
            position={[0.02, 0.295, -0.05]}
            scale={0.44}
            pose={pacarPose}
            fromExpression={pacarFromExpression}
            expression={pacarExpression}
            expressionBlend={pacarExprBlend}
            expressionOpacity={1.0}
          />
        }
        driverSlot={
          <MinecraftCharacter
            characterId="ferrariDriver"
            position={[0, 0.295, -0.05]}
            scale={0.44}
            pose={cowoPose}
            expression="smile"
            expressionOpacity={0.9}
          />
        }
      />
      {/* Micro-crown raindrop impacts popping on wet Pajero hood/roof & Ferrari body panels */}
      <MicroCrownSplashes
        center={[LANE_PAJERO_X, 1.14, approach.z - 1.25]}
        area={[0.78, 0.72]}
        maxCount={34}
        splashDensity={splashDensity}
        seedTag="act1-pajero-hood"
      />
      <MicroCrownSplashes
        center={[LANE_FERRARI_X, 0.92, ferrariZ - 0.15]}
        area={[0.85, 1.45]}
        maxCount={42}
        splashDensity={splashDensity}
        seedTag="act1-ferrari-body"
      />
    </group>
  );
};
