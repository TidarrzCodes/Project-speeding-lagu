import React, { useLayoutEffect } from 'react';
import { useThree } from '@react-three/fiber';
import { Easing, interpolate, useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import type { Vec3 } from '../jakarta-hari-ini/types';
import {
  PART2_BEAT_ANCHORS,
  PART2_FPS,
  PART2_TOTAL_FRAMES,
  getPart2Scene,
  type Part2SceneId,
} from './timelinePart2';

export interface Part2CameraState {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly fov: number;
  readonly roll: number;
  readonly focusDistance: number;
  readonly bokehScale: number;
  readonly splineT: number;
  readonly sceneId: Part2SceneId;
}

export interface Part2CameraDirectorProps {
  /** Optional pre-evaluated camera state for the current frame. */
  readonly cameraState?: Part2CameraState;
  /** Base intensity of the camera-rigged soft fill pointLight (default 0.95). */
  readonly fillLightIntensity?: number;
  /** Distance falloff of the camera-rigged soft fill pointLight in meters (default 10). */
  readonly fillLightDistance?: number;
  /** Color of the camera-rigged soft fill pointLight (default '#cfe0ff'). */
  readonly fillLightColor?: string;
}

/**
 * 23 control points (22 segments, 2 segments per scene across all 11 scenes).
 * Even indices (0, 2, 4, ..., 22) align to exact scene boundaries so the continuous
 * Catmull-Rom spline visits every dramatic beat with zero hard cuts.
 */
const POS_CONTROL_POINTS: readonly THREE.Vector3[] = [
  // Scene 1 (0-5s, f0-300): Rain Plunge (clear of crashed truck at [-5.1, 0, -8.8])
  new THREE.Vector3(0.4, 13.5, -13.5), // 0: f0 elevated storm plunge start
  new THREE.Vector3(0.55, 5.4, -9.8), // 1: mid plunge showing crashed truck + Pajero
  new THREE.Vector3(0.55, 1.32, -6.9), // 2: f300 low entry with clean clearance from truck & Pajero

  // Scene 2 (5-10s, f300-600): Wreckage & Hazard (safe clearance outside Pajero hood & truck rear)
  new THREE.Vector3(-0.65, 0.92, -5.85), // 3: crisp framing of @RADITNEX plate, crushed nose & truck behind
  new THREE.Vector3(0.55, 1.44, -4.65), // 4: f600 wide sweep safely clearing Pajero hood (zero clipping)

  // Scene 3 (10-14s, f600-840): Cabin & Debris Orbit
  new THREE.Vector3(0.72, 1.48, -2.65), // 5: orbit past cracked windshield, glass shards & truck in BG
  new THREE.Vector3(0.58, 1.02, -1.62), // 6: f840 center lane alignment toward Ferrari

  // Scene 4 (14-21s, f840-1260): Ferrari Window Gaze (clean clearance outside left window X~1.20)
  new THREE.Vector3(0.64, 0.86, -1.44), // 7: eye-level beside lowered Cewek.png & driver
  new THREE.Vector3(0.68, 0.85, -1.56), // 8: f1260 hold beside window before gas-off

  // Scene 5 (21-26s, f1260-1560): Cold Gas-Off & Taillights
  new THREE.Vector3(0.42, 1.04, -2.25), // 9: natural forward-left inertia drift as Ferrari rockets away
  new THREE.Vector3(-0.12, 0.88, -1.75), // 10: f1560 lingering on taillights & @raditnex neon

  // Scene 6 (26-30s, f1560-1800): Puddle Sweep to Si A
  new THREE.Vector3(-0.52, 0.48, 0.48), // 11: low skim over reflective wet puddles
  new THREE.Vector3(-1.28, 0.64, 2.86), // 12: f1800 curving back toward Si A

  // Scene 7 (30-36s, f1800-2160): Push-In to Cracked Phone (wider macro so RaditNex 5G + Si A hand both fit!)
  new THREE.Vector3(-1.58, 0.64, 2.76), // 13: gliding past Si A's arm into phone macro
  new THREE.Vector3(-1.76, 0.56, 2.66), // 14: f2160 crisp macro framing full phone + Si A's right hand

  // Scene 8 (36-42s, f2160-2520): Micro-Reaction & Timeout (no dark body clipping at 00:40-00:42)
  new THREE.Vector3(-1.82, 0.56, 2.68), // 15: slow macro drift catching raindrop & twitching fingers
  new THREE.Vector3(-1.32, 0.78, 3.15), // 16: f2520 clean airy pullback keeping Si A silhouette readable

  // Scene 9 (42-48s, f2520-2880): Siren Reflection Sweep
  new THREE.Vector3(-1.05, 1.05, 3.85), // 17: rising orbit from dark phone & puddle on siren explosion
  new THREE.Vector3(-3.8, 2.5, 5.4), // 18: f2880 wide sweep as red-blue strobe washes wet road

  // Scene 10 (48-54s, f2880-3240): Ambulance Arrival (framing Pajero + Truck + Ambulance + Neon)
  new THREE.Vector3(-4.2, 6.0, 3.6), // 19: crane-up past wrecked Pajero
  new THREE.Vector3(-1.6, 11.2, -1.8), // 20: f3240 high sweep framing full crash site & ambulance

  // Scene 11 (54-60s, f3240-3600): Bird's-Eye Pull-Back & Outro
  new THREE.Vector3(-0.6, 23.0, 4.2), // 21: continuous vertical crane pull-back
  new THREE.Vector3(-0.4, 32.0, 5.2), // 22: f3600 dramatic high bird's-eye showing Truck + Pajero + Ambulance
];

const LOOK_CONTROL_POINTS: readonly THREE.Vector3[] = [
  // Scene 1: Rain Plunge
  new THREE.Vector3(-2.6, 1.1, -5.2), // 0: frames crashed truck + Pajero below
  new THREE.Vector3(-1.85, 0.78, -4.5), // 1
  new THREE.Vector3(-1.55, 0.62, -4.25), // 2

  // Scene 2: Wreckage & Hazard
  new THREE.Vector3(-1.45, 0.64, -4.1), // 3: crushed nose, @RADITNEX plate & truck rear
  new THREE.Vector3(-2.2, 1.15, -3.5), // 4: Pajero hood + crashed truck behind

  // Scene 3: Cabin & Debris Orbit
  new THREE.Vector3(-1.95, 1.12, -2.55), // 5: cracked windshield, debris & truck silhouette
  new THREE.Vector3(1.55, 0.84, -1.44), // 6: sweeping across lane toward Ferrari

  // Scene 4: Ferrari Window Gaze
  new THREE.Vector3(2.16, 0.8, -1.42), // 7: eye-level directly into Cewek.png & Pengemudi Ferrari.png
  new THREE.Vector3(2.38, 0.79, -1.46), // 8: framing both clearly before acceleration

  // Scene 5: Cold Gas-Off & Taillights
  new THREE.Vector3(3.1, 1.15, -16.0), // 9: following taillights with @raditnex neon in right BG
  new THREE.Vector3(2.35, 0.75, -28.0), // 10: taillights disappearing into rain mist

  // Scene 6: Puddle Sweep to Si A
  new THREE.Vector3(-1.72, 0.22, 1.92), // 11: skimming puddles toward Si A
  new THREE.Vector3(-1.92, 0.14, 2.42), // 12

  // Scene 7: Push-In to Cracked Phone
  new THREE.Vector3(-1.78, 0.04, 2.34), // 13: centered between phone & Si A's hand
  new THREE.Vector3(-1.8, 0.035, 2.34), // 14: crisp full phone (RaditNex 5G uncropped) + right hand

  // Scene 8: Micro-Reaction & Timeout
  new THREE.Vector3(-1.86, 0.05, 2.36), // 15: raindrop impact & twitching right hand/fingers
  new THREE.Vector3(-2.08, 0.18, 2.44), // 16: clean silhouette of Si A & dark phone

  // Scene 9: Siren Reflection Sweep
  new THREE.Vector3(-2.15, 0.25, 2.25), // 17: dark phone, puddle & Si A under strobe
  new THREE.Vector3(-1.4, 0.85, 1.2), // 18: opening up to road & wreckage

  // Scene 10: Ambulance Arrival
  new THREE.Vector3(0.45, 1.15, 4.8), // 19: across Pajero toward arriving ambulance
  new THREE.Vector3(0.4, 1.2, 3.8), // 20: framing truck, Pajero, ambulance & neon sign

  // Scene 11: Bird's-Eye Pull-Back & Outro
  new THREE.Vector3(-1.2, 0.0, -0.5), // 21: looking down over full crash intersection
  new THREE.Vector3(-1.2, 0.0, -1.2), // 22: final intersection framing (Truck + Pajero + Ambulance)
];

const SEGMENT_COUNT = POS_CONTROL_POINTS.length - 1; // 22

const cameraPositionCurve = new THREE.CatmullRomCurve3(
  [...POS_CONTROL_POINTS],
  false,
  'centripetal',
);

const cameraLookAtCurve = new THREE.CatmullRomCurve3(
  [...LOOK_CONTROL_POINTS],
  false,
  'centripetal',
);

interface SpeedRampSegment {
  readonly startFrame: number;
  readonly endFrame: number;
  readonly startT: number;
  readonly endT: number;
  readonly easing: (t: number) => number;
}

const ptT = (idx: number): number => idx / SEGMENT_COUNT;

const GAZE_HOLD_START = Math.max(960, PART2_BEAT_ANCHORS.ferrariWindowGazeFrame - 90);
const GAZE_HOLD_END = Math.min(1235, PART2_BEAT_ANCHORS.ferrariWindowGazeFrame + 95);
const GAS_OFF_FRAME = Math.max(1285, Math.min(1380, PART2_BEAT_ANCHORS.ferrariGasOffFrame));
const SIREN_EXPLOSION_FRAME = Math.max(
  2570,
  Math.min(2720, PART2_BEAT_ANCHORS.sirenExplosionFrame),
);

/**
 * Piecewise bezier speed-ramping mapping frame (0..3600) to continuous spline parameter t (0..1).
 * Slows dramatically during Scene 4 Ferrari window gaze and Scene 7-8 cracked phone macro,
 * and surges organically on plunges, gas-off follow, puddle swoop, and siren crane-up.
 */
const SPEED_RAMP_SEGMENTS: readonly SpeedRampSegment[] = [
  // Scene 1 (0-300): dramatic rain plunge decelerating into low pass
  {
    startFrame: 0,
    endFrame: 300,
    startT: ptT(0),
    endT: ptT(2),
    easing: Easing.bezier(0.22, 0.05, 0.28, 1.0),
  },
  // Scene 2 (300-600): steady cinematic glide across Pajero bumper & hazards
  {
    startFrame: 300,
    endFrame: 600,
    startT: ptT(2),
    endT: ptT(4),
    easing: Easing.bezier(0.38, 0.06, 0.62, 0.94),
  },
  // Scene 3 (600-840): accelerating orbit past windshield toward center lane
  {
    startFrame: 600,
    endFrame: 840,
    startT: ptT(4),
    endT: ptT(6),
    easing: Easing.bezier(0.35, 0.0, 0.45, 1.0),
  },
  // Scene 4a (840 -> GAZE_HOLD_START): smooth deceleration into Ferrari left window
  {
    startFrame: 840,
    endFrame: GAZE_HOLD_START,
    startT: ptT(6),
    endT: ptT(6.82),
    easing: Easing.bezier(0.18, 0.0, 0.25, 1.0),
  },
  // Scene 4b (GAZE_HOLD_START -> GAZE_HOLD_END): ultra-slow 1.5-2.5s gaze hold on Cewek & driver
  {
    startFrame: GAZE_HOLD_START,
    endFrame: GAZE_HOLD_END,
    startT: ptT(6.82),
    endT: ptT(7.72),
    easing: Easing.bezier(0.42, 0.12, 0.58, 0.88),
  },
  // Scene 4c (GAZE_HOLD_END -> 1260): subtle tension creep before gas-off
  {
    startFrame: GAZE_HOLD_END,
    endFrame: 1260,
    startT: ptT(7.72),
    endT: ptT(8),
    easing: Easing.bezier(0.35, 0.0, 0.7, 1.0),
  },
  // Scene 5a (1260 -> GAS_OFF_FRAME): brief inertia beat as Ferrari revs
  {
    startFrame: 1260,
    endFrame: GAS_OFF_FRAME,
    startT: ptT(8),
    endT: ptT(8.35),
    easing: Easing.bezier(0.45, 0.0, 0.65, 1.0),
  },
  // Scene 5b (GAS_OFF_FRAME -> 1560): drift forward/left tracking taillights into mist
  {
    startFrame: GAS_OFF_FRAME,
    endFrame: 1560,
    startT: ptT(8.35),
    endT: ptT(10),
    easing: Easing.bezier(0.16, 0.0, 0.32, 1.0),
  },
  // Scene 6 (1560-1800): brisk low puddle swoop curving back to Si A
  {
    startFrame: 1560,
    endFrame: 1800,
    startT: ptT(10),
    endT: ptT(12),
    easing: Easing.bezier(0.36, 0.0, 0.26, 1.0),
  },
  // Scene 7 (1800-2160): decelerating push-in into crisp phone macro
  {
    startFrame: 1800,
    endFrame: 2160,
    startT: ptT(12),
    endT: ptT(14),
    easing: Easing.bezier(0.24, 0.0, 0.22, 1.0),
  },
  // Scene 8 (2160-2520): ultra-slow macro drift across glass & Si A's fingers
  {
    startFrame: 2160,
    endFrame: 2520,
    startT: ptT(14),
    endT: ptT(16),
    easing: Easing.bezier(0.4, 0.05, 0.6, 0.95),
  },
  // Scene 9a (2520 -> SIREN_EXPLOSION_FRAME): quiet anticipation before chorus/siren hit
  {
    startFrame: 2520,
    endFrame: SIREN_EXPLOSION_FRAME,
    startT: ptT(16),
    endT: ptT(16.55),
    easing: Easing.bezier(0.42, 0.0, 0.65, 1.0),
  },
  // Scene 9b (SIREN_EXPLOSION_FRAME -> 2880): rising outward orbit on siren strobe explosion
  {
    startFrame: SIREN_EXPLOSION_FRAME,
    endFrame: 2880,
    startT: ptT(16.55),
    endT: ptT(18),
    easing: Easing.bezier(0.25, 0.05, 0.3, 1.0),
  },
  // Scene 10 (2880-3240): sweeping crane-up past Pajero toward arriving ambulance
  {
    startFrame: 2880,
    endFrame: 3240,
    startT: ptT(18),
    endT: ptT(20),
    easing: Easing.bezier(0.32, 0.0, 0.42, 1.0),
  },
  // Scene 11 (3240-3600): solemn continuous bird's-eye pull-back to outro
  {
    startFrame: 3240,
    endFrame: PART2_TOTAL_FRAMES,
    startT: ptT(20),
    endT: ptT(22),
    easing: Easing.bezier(0.28, 0.0, 0.45, 1.0),
  },
];

function mapFrameToSplineT(frame: number): number {
  const clamped = Math.max(0, Math.min(PART2_TOTAL_FRAMES, frame));
  for (let i = 0; i < SPEED_RAMP_SEGMENTS.length; i++) {
    const seg = SPEED_RAMP_SEGMENTS[i];
    if (clamped <= seg.endFrame || i === SPEED_RAMP_SEGMENTS.length - 1) {
      const span = Math.max(1, seg.endFrame - seg.startFrame);
      const localU = Math.max(0, Math.min(1, (clamped - seg.startFrame) / span));
      const eased = seg.easing(localU);
      return seg.startT + (seg.endT - seg.startT) * eased;
    }
  }
  return 1;
}

const FOV_KEYFRAMES = [
  0, 300, 600, 840, 1020, 1240, 1380, 1560, 1720, 1860, 2000, 2400, 2520, 2720, 2880, 3240, 3600,
];
const FOV_VALUES = [
  52, 44, 40, 35, 31, 32, 42, 48, 50, 40, 35, 35.5, 38, 44, 47, 50, 52,
];

const BOKEH_KEYFRAMES = [
  0, 300, 600, 840, 1020, 1240, 1380, 1560, 1760, 1920, 2420, 2560, 2880, 3240, 3600,
];
const BOKEH_VALUES = [
  0.55, 0.85, 0.9, 1.35, 1.55, 1.4, 0.75, 0.9, 0.95, 1.75, 1.7, 0.9, 0.75, 0.35, 0.15,
];

/**
 * Scales handheld sway down near zero during Scene 7-8 phone macro so UI text stays
 * rock-steady, and moderates it during Scene 4 Ferrari window gaze and Scene 11 crane outro.
 */
const SWAY_SCALE_KEYFRAMES = [
  0, 300, 780, 960, 1240, 1360, 1760, 1890, 2460, 2600, 3180, 3600,
];
const SWAY_SCALE_VALUES = [
  0.75, 0.95, 0.85, 0.24, 0.26, 0.9, 0.85, 0.06, 0.07, 0.78, 0.55, 0.25,
];

const ROLL_KEYFRAMES = [
  0, 300, 600, 840, 1260, 1560, 1700, 1860, 2520, 2760, 3120, 3420, 3600,
];
const ROLL_VALUES = [
  -0.025, 0.022, -0.018, 0.008, 0.004, -0.02, 0.032, 0.0, 0.0, -0.028, 0.02, -0.006, 0.0,
];

const tempPos = new THREE.Vector3();
const tempLook = new THREE.Vector3();

/**
 * Pure deterministic evaluator for the 60s (3,600-frame) continuous one-take camera rig.
 * Zero hard cuts, zero Math.random(), zero mutable render-loop state.
 */
export function evaluatePart2Camera(frame: number): Part2CameraState {
  const clampedFrame = Math.max(0, Math.min(PART2_TOTAL_FRAMES, frame));
  const splineT = mapFrameToSplineT(clampedFrame);

  // Compute subtle velocity-driven damped lag on lookAtT so pan/tilt feels like a real gimbal.
  const prevT = mapFrameToSplineT(Math.max(0, clampedFrame - 1));
  const velocity = Math.max(0, splineT - prevT);
  const lagMask = interpolate(
    clampedFrame,
    [0, 60, 880, 960, 1240, 1300, 1840, 1920, 2480, 2560, 3540, 3600],
    [0, 1, 1, 0.15, 0.15, 1, 1, 0.05, 0.05, 1, 1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );
  const dynamicLag = Math.min(0.0085, velocity * 11.0 + 0.0014) * lagMask;
  const lookAtT = Math.max(0, Math.min(1, splineT - dynamicLag));

  cameraPositionCurve.getPoint(splineT, tempPos);
  cameraLookAtCurve.getPoint(lookAtT, tempLook);

  // 4 non-harmonic sin/cos frequencies for organic handheld / gimbal breathing
  const tSec = clampedFrame / PART2_FPS;
  const swayScale = interpolate(clampedFrame, SWAY_SCALE_KEYFRAMES, SWAY_SCALE_VALUES, {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const swayX =
    swayScale *
    (0.032 * Math.sin(tSec * 0.73 + 0.4) +
      0.019 * Math.cos(tSec * 1.31 + 1.7) +
      0.011 * Math.sin(tSec * 2.17 + 0.9) +
      0.006 * Math.cos(tSec * 3.47 + 2.5));
  const swayY =
    swayScale *
    (0.026 * Math.cos(tSec * 0.89 + 1.1) +
      0.016 * Math.sin(tSec * 1.57 + 2.3) +
      0.009 * Math.cos(tSec * 2.41 + 0.2) +
      0.005 * Math.sin(tSec * 3.83 + 1.4));
  const swayZ =
    swayScale *
    (0.022 * Math.sin(tSec * 0.67 + 2.1) +
      0.013 * Math.cos(tSec * 1.43 + 0.6) +
      0.007 * Math.sin(tSec * 2.29 + 3.0) +
      0.004 * Math.cos(tSec * 3.61 + 0.8));

  const swayRoll =
    swayScale *
    (0.0075 * Math.sin(tSec * 0.79 + 0.3) +
      0.0045 * Math.cos(tSec * 1.37 + 2.0) +
      0.0025 * Math.sin(tSec * 2.33 + 1.2) +
      0.0012 * Math.cos(tSec * 3.71 + 2.9));

  const px = tempPos.x + swayX;
  const py = Math.max(0.24, tempPos.y + swayY);
  const pz = tempPos.z + swayZ;

  const tx = tempLook.x + swayX * 0.35;
  const ty = tempLook.y + swayY * 0.35;
  const tz = tempLook.z + swayZ * 0.35;

  const fov = interpolate(clampedFrame, FOV_KEYFRAMES, FOV_VALUES, {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const baseRoll = interpolate(clampedFrame, ROLL_KEYFRAMES, ROLL_VALUES, {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const bokehScale = interpolate(clampedFrame, BOKEH_KEYFRAMES, BOKEH_VALUES, {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const focusDistance = Math.hypot(tx - px, ty - py, tz - pz);
  const scene = getPart2Scene(clampedFrame);

  return {
    position: [px, py, pz],
    target: [tx, ty, tz],
    fov,
    roll: baseRoll + swayRoll,
    focusDistance,
    bokehScale,
    splineT,
    sceneId: scene.id,
  };
}

export const Part2CameraDirector: React.FC<Part2CameraDirectorProps> = ({
  cameraState,
  fillLightIntensity = 0.95,
  fillLightDistance = 10,
  fillLightColor = '#cfe0ff',
}) => {
  const frame = useCurrentFrame();
  const camera = useThree((state) => state.camera);

  const resolved = cameraState ?? evaluatePart2Camera(frame);
  const [px, py, pz] = resolved.position;
  const [tx, ty, tz] = resolved.target;
  const { fov, roll } = resolved;

  useLayoutEffect(() => {
    camera.position.set(px, py, pz);

    // Guard against gimbal lock when near vertical (e.g. Scene 7-8 macro or Scene 11 bird's-eye).
    const horizDist = Math.hypot(tx - px, tz - pz);
    if (horizDist < 1e-4) {
      camera.up.set(0, 0, -1);
    } else {
      camera.up.set(0, 1, 0);
    }

    camera.lookAt(tx, ty, tz);

    if (Math.abs(roll) > 1e-6) {
      camera.rotateZ(roll);
    }

    if (
      camera instanceof THREE.PerspectiveCamera &&
      Math.abs(camera.fov - fov) > 1e-4
    ) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }

    camera.updateMatrixWorld(true);
  }, [camera, px, py, pz, tx, ty, tz, fov, roll]);

  // Keep subtle camera fill light active enough after phone timeout (f2400-2580) so Si A stays readable
  const macroAttenuation = interpolate(
    frame,
    [1820, 1940, 2380, 2460, 2580],
    [0.85, 0.42, 0.42, 0.72, 0.92],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  return (
    <pointLight
      position={[px + 0.22, py + 0.32, pz + 0.14]}
      intensity={fillLightIntensity * macroAttenuation}
      distance={fillLightDistance}
      decay={1.45}
      color={fillLightColor}
    />
  );
};
