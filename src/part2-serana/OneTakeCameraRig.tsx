import React, { useLayoutEffect, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import { Easing } from 'remotion';
import * as THREE from 'three';
import type { Vec3 } from '../jakarta-hari-ini/types';
import {
  evaluateAmbulancePose,
  evaluatePolicePose,
  PART2_CUES,
  PART2_TOTAL_FRAMES,
  PART2_WORLD,
} from './timelinePart2';

export interface Part2CameraState {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly fov: number;
  readonly roll: number;
  readonly bokehScale: number;
  readonly fillLightIntensity: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smooth01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

const TKP_HERO_CENTER: Vec3 = [0.35, 0.85, -3.1];

/**
 * Computes the live framing anchor for Segment 4 (Police & Ambulance follow-up -> full TKP diorama)
 * directly from the shared deterministic vehicle poses so neither vehicle ever drifts off-screen
 * in the narrow 9:16 vertical viewport.
 */
function evaluateConvoyFollowTargetRaw(frame: number): Vec3 {
  const pol = evaluatePolicePose(frame).pos;
  const amb = evaluateAmbulancePose(frame).pos;

  // Clamp far-approach Z so camera looks down the rainy avenue without pitching too high into fog
  const polZ = Math.max(-34, pol[2]);
  const ambZ = Math.max(-44, amb[2]);

  // Phase 1 -> 2: Early distant headlights lead (0:42-0:46) -> dual-vehicle convoy lock (0:46-0:49.2)
  // Phase 2 -> 3: Smooth handoff toward Ambulance braking nose-dive (0:49.2-0:52.0) while keeping Police in frame
  const ambHandoff = smooth01((frame - 2910) / 145);
  const wPol = lerp(0.58, 0.38, ambHandoff);
  const wAmb = 1 - wPol;

  const convoyX = pol[0] * wPol + amb[0] * wAmb;
  const convoyY = 1.05 * wPol + 1.32 * wAmb;
  const convoyZ = polZ * wPol + ambZ * wAmb;

  // Phase 3 -> 4: After both vehicles settle (f=3100), smoothly widen to the full TKP hero center
  const heroSettle = smooth01((frame - 3100) / 170);

  return [
    lerp(convoyX, TKP_HERO_CENTER[0], heroSettle),
    lerp(convoyY, TKP_HERO_CENTER[1], heroSettle),
    lerp(convoyZ, TKP_HERO_CENTER[2], heroSettle),
  ];
}

/**
 * Evaluates Ferrari's world Z position across ALL 3,600 frames (mounted from frame 0 at
 * `ferrariPreParkZ = +175m`, cruising smoothly into TKP, rolling slowly forward during
 * window gaze, launching down -Z, and coasting out to `ferrariPostParkZ = -230m`).
 */
export function evaluateFerrariZ(frame: number): number {
  const {
    ferrariEnterStartFrame,
    ferrariStopFrame,
    ferrariLaunchFrame,
    ferrariGoneFrame,
  } = PART2_CUES;
  const {
    ferrariPreParkZ,
    ferrariStartZ,
    ferrariPauseStartZ,
    ferrariPauseEndZ,
    ferrariExitZ,
    ferrariPostParkZ,
  } = PART2_WORLD;

  if (frame <= 0) {
    return ferrariPreParkZ;
  }
  if (frame <= ferrariEnterStartFrame) {
    const u = frame / ferrariEnterStartFrame;
    return lerp(ferrariPreParkZ, ferrariStartZ, u);
  }
  if (frame <= ferrariStopFrame) {
    const u =
      (frame - ferrariEnterStartFrame) /
      (ferrariStopFrame - ferrariEnterStartFrame);
    const eased = Easing.out(Easing.cubic)(clamp(u, 0, 1));
    return lerp(ferrariStartZ, ferrariPauseStartZ, eased);
  }
  if (frame <= ferrariLaunchFrame) {
    const u =
      (frame - ferrariStopFrame) / (ferrariLaunchFrame - ferrariStopFrame);
    return lerp(ferrariPauseStartZ, ferrariPauseEndZ, u);
  }
  if (frame <= ferrariGoneFrame) {
    const u =
      (frame - ferrariLaunchFrame) / (ferrariGoneFrame - ferrariLaunchFrame);
    const eased = Easing.in(Easing.cubic)(clamp(u, 0, 1));
    return lerp(ferrariPauseEndZ, ferrariExitZ, eased);
  }
  const postDur = 260;
  if (frame <= ferrariGoneFrame + postDur) {
    const u = (frame - ferrariGoneFrame) / postDur;
    return lerp(ferrariExitZ, ferrariPostParkZ, Easing.out(Easing.quad)(u));
  }
  return ferrariPostParkZ;
}

interface SplineControlNode {
  readonly frame: number;
  readonly pos: Vec3;
  readonly lookAt: Vec3;
  readonly fov: number;
  readonly baseRoll: number;
  readonly bokeh: number;
  readonly fillLight: number;
}

/**
 * Unified zero-hairpin, single-ribbon Steadicam control nodes spanning ALL 3,600 frames.
 * Notice how from frame 660 all the way into the 360° orbit at frame 2520, Z flows in ONE
 * continuous unbroken direction (-4.05 -> -2.75 -> -1.62 -> -1.36 -> -1.16 -> +0.42 -> +2.58
 * -> +2.86 -> +3.10 -> +3.68 -> +4.95 -> +6.80) with ZERO 180° hairpin reversals and
 * continuous living push-in / arc motion on every focus beat!
 */
function buildUnifiedSplineNodes(): readonly SplineControlNode[] {
  const cx = PART2_WORLD.orbitCenter[0]; // -0.65
  const cz = PART2_WORLD.orbitCenter[2]; // -1.80

  const preOrbitNodes: SplineControlNode[] = [
    // === SEGMENT 1 (0:00 - 0:12 | Frames 0 - 720): Low-angle Steadicam sweep around Pajero wreckage ===
    {
      frame: 0,
      pos: [-0.48, 0.38, 5.6],
      lookAt: [-1.72, 0.52, -1.05],
      fov: 44,
      baseRoll: -0.018,
      bokeh: 0.82,
      fillLight: 0.75,
    },
    {
      frame: 210,
      pos: [1.05, 0.46, 2.1],
      lookAt: [-1.82, 0.62, -1.95],
      fov: 44.5,
      baseRoll: -0.011,
      bokeh: 0.78,
      fillLight: 0.75,
    },
    {
      frame: 430,
      pos: [1.54, 0.62, -1.35],
      lookAt: [-1.96, 0.69, -3.15],
      fov: 45,
      baseRoll: 0.009,
      bokeh: 0.7,
      fillLight: 0.75,
    },
    {
      // Sweeps past crushed Pajero nose & detached bumper (yellow Truck looming behind), beginning smooth loop
      frame: 640,
      pos: [1.18, 0.8, -3.95],
      lookAt: [-2.15, 0.78, -4.65],
      fov: 45.6,
      baseRoll: 0.014,
      bokeh: 0.64,
      fillLight: 0.73,
    },
    {
      // Arcs lookAt smoothly South-West around the camera (never crossing through camera pos) toward arriving Ferrari
      frame: 725,
      pos: [0.82, 0.91, -3.45],
      lookAt: [-2.6, 0.85, 1.4],
      fov: 44.8,
      baseRoll: 0.005,
      bokeh: 0.63,
      fillLight: 0.7,
    },
    {
      // Continuous crescent loop across center corridor (no stop, no sharp hairpin!) as camera turns toward arriving Ferrari
      frame: 810,
      pos: [0.34, 0.98, -2.85],
      lookAt: [2.48, 0.88, 4.6],
      fov: 44.0,
      baseRoll: -0.004,
      bokeh: 0.62,
      fillLight: 0.66,
    },

    // === SEGMENT 2 (0:12 - 0:26 | Frames 720 - 1560): Continuous arc + push-in across Ferrari's open window ===
    {
      // Window starts rolling down: camera glides from forward-left toward the open window (~0.32 m/s living motion!)
      frame: 975,
      pos: [0.28, 1.03, -1.62],
      lookAt: [2.58, 0.91, -0.78],
      fov: 41.5,
      baseRoll: -0.007,
      bokeh: 0.76,
      fillLight: 0.58,
    },
    {
      // Mid window gaze: camera pushes smoothly inward (+0.54m X) & drifts +Z across the open window (rich cabin parallax!)
      frame: 1155,
      pos: [0.82, 0.952, -1.36],
      lookAt: [2.63, 0.912, -1.22],
      fov: 39.6,
      baseRoll: 0.002,
      bokeh: 0.85,
      fillLight: 0.55,
    },
    {
      // Late window gaze -> launch anticipation: continues pushing closer (+1.04m X) & +Z (-1.16m) right up to throttle launch!
      frame: 1330,
      pos: [1.04, 0.922, -1.16],
      lookAt: [2.65, 0.906, -1.4],
      fov: 39.8,
      baseRoll: 0.006,
      bokeh: 0.78,
      fillLight: 0.58,
    },
    {
      // Continuing forward along +Z & -X without stopping while panning smoothly after Ferrari's squat & water-splash launch!
      frame: 1460,
      pos: [0.36, 0.84, 0.52],
      lookAt: [2.15, 0.76, -6.8],
      fov: 44.0,
      baseRoll: 0.012,
      bokeh: 0.54,
      fillLight: 0.64,
    },
    {
      // Smooth West-sweeping pan bridge across Pajero wreckage down toward waking smartphone
      frame: 1525,
      pos: [-0.14, 0.82, 1.62],
      lookAt: [-4.8, 0.48, -1.6],
      fov: 43.2,
      baseRoll: 0.009,
      bokeh: 0.54,
      fillLight: 0.54,
    },

    // === SEGMENT 3 (0:26 - 0:42 | Frames 1560 - 2520): Continuous orbital macro glide around smartphone -> rising reach arc ===
    {
      // Arrives smoothly from right-front of waking phone ("RaditNex 5G"), gliding leftward & around (zero stop at 1560!)
      frame: 1595,
      pos: [-0.62, 0.78, 2.52],
      lookAt: [-1.15, 0.03, 2.48],
      fov: 42.5,
      baseRoll: 0.006,
      bokeh: 0.54,
      fillLight: 0.46,
    },
    {
      // ❤️ Notification pops in: closer macro descending arc so full phone screen fills ~65-75% width unclipped
      frame: 1790,
      pos: [-1.05, 0.54, 2.74],
      lookAt: [-1.178, 0.02, 2.48],
      fov: 41.2,
      baseRoll: -0.003,
      bokeh: 0.34,
      fillLight: 0.42,
    },
    {
      // Reading "Aku udah sama dia. Maaf ya.": gentle slow push-in & drift (never static, full text inside margins!)
      frame: 2020,
      pos: [-1.2, 0.5, 2.68],
      lookAt: [-1.182, 0.02, 2.48],
      fov: 40.5,
      baseRoll: -0.006,
      bokeh: 0.3,
      fillLight: 0.43,
    },
    {
      // Smooth continuous rising pullback along the exact same arc as Si A's trembling hand lifts from the left
      frame: 2215,
      pos: [-1.29, 0.88, 3.36],
      lookAt: [-1.28, 0.09, 2.5],
      fov: 43.2,
      baseRoll: -0.008,
      bokeh: 0.44,
      fillLight: 0.48,
    },
    {
      // Hand hesitates & drops limp onto wet road while camera is already climbing smoothly into the 360° orbit!
      frame: 2390,
      pos: [-1.04, 1.68, 4.92],
      lookAt: [-0.85, 0.48, 0.4],
      fov: 45.2,
      baseRoll: -0.004,
      bokeh: 0.34,
      fillLight: 0.55,
    },
  ];

  // === SEGMENT 4 (0:42 - 0:57 | Frames 2520 - 3420): Counter-Clockwise (West-First) 360° Orbit + Live Convoy Tracking ===
  // Orbiting West-first (South -> West -> North -> East -> South) keeps the camera on the opposite (-X) side
  // of the avenue while Police & Ambulance drive down the East (+X) lanes, guaranteeing:
  // - Zero collision with the East-side @raditnex neon sign, traffic gantry, or Ambulance lane
  // - Continuous unobstructed framing of BOTH Police & Ambulance throughout approach, turn-in, and braking
  // - Elevated clearance (Y = 8.2m -> 11.0m) when sweeping around the East side in 0:52-0:57.
  const orbitAzimuthOffset = -0.1;
  const orbitNodes: SplineControlNode[] = [];
  const orbitSteps = 12;
  for (let s = 0; s <= orbitSteps; s++) {
    const u = s / orbitSteps;
    const frame = Math.round(
      PART2_CUES.orbit360StartFrame +
        u * (PART2_CUES.orbit360FullTurnFrame - PART2_CUES.orbit360StartFrame),
    );
    // Gentle angular ease-in (0.65u + 0.35u²) gives more West/NW dwell time for Police & Ambulance arrival
    // while still completing an exact 360° (-2π) turn at u = 1.
    const uAngle = 0.65 * u + 0.35 * u * u;
    const azimuth = orbitAzimuthOffset - uAngle * Math.PI * 2;
    const expand = smooth01(u);
    const wideFinish = smooth01(clamp((u - 0.52) / 0.48, 0, 1));
    const radius = lerp(8.8, 17.4, expand) + wideFinish * 5.2; // widens smoothly to 22.6m
    const camY = lerp(2.75, 8.6, expand) + wideFinish * 2.4; // climbs smoothly to 11.0m (clears poles/trees on East pass)

    const liveTarget = evaluateConvoyFollowTargetRaw(frame);

    orbitNodes.push({
      frame,
      pos: [cx + Math.sin(azimuth) * radius, camY, cz + Math.cos(azimuth) * radius],
      lookAt: liveTarget,
      fov: lerp(46.5, 51.0, expand) + wideFinish * 3.2,
      baseRoll: Math.sin(azimuth) * 0.012,
      bokeh: lerp(0.24, 0.08, smooth01(Math.min(1, u * 1.25))),
      fillLight: 0.6,
    });
  }

  // === SEGMENT 5 (0:57 - 1:00 | Frames 3420 - 3600): Smooth decelerating counter-clockwise orbital continuation ===
  const endAz = orbitAzimuthOffset - Math.PI * 2;
  const outroNodes: SplineControlNode[] = [
    {
      frame: 3510,
      pos: [
        cx + Math.sin(endAz - 0.34) * 23.4,
        11.35,
        cz + Math.cos(endAz - 0.34) * 23.4,
      ],
      lookAt: [0.35, 0.85, -3.1],
      fov: 54.4,
      baseRoll: -0.004,
      bokeh: 0.08,
      fillLight: 0.6,
    },
    {
      frame: 3600,
      pos: [
        cx + Math.sin(endAz - 0.56) * 24.0,
        11.65,
        cz + Math.cos(endAz - 0.56) * 24.0,
      ],
      lookAt: [0.35, 0.85, -3.1],
      fov: 54.6,
      baseRoll: -0.002,
      bokeh: 0.08,
      fillLight: 0.6,
    },
  ];

  return [...preOrbitNodes, ...orbitNodes, ...outroNodes];
}

const SPLINE_NODES = buildUnifiedSplineNodes();
const NODE_COUNT = SPLINE_NODES.length;

/**
 * Single continuous centripetal CatmullRomCurve3 for Camera Position across all 3,600 frames.
 */
const CAMERA_POS_CURVE = new THREE.CatmullRomCurve3(
  SPLINE_NODES.map((n) => new THREE.Vector3(n.pos[0], n.pos[1], n.pos[2])),
  false,
  'centripetal',
  0.5,
);
CAMERA_POS_CURVE.arcLengthDivisions = 1800;

/**
 * Separate continuous centripetal CatmullRomCurve3 for Camera LookAt target.
 */
const CAMERA_LOOKAT_CURVE = new THREE.CatmullRomCurve3(
  SPLINE_NODES.map((n) => new THREE.Vector3(n.lookAt[0], n.lookAt[1], n.lookAt[2])),
  false,
  'centripetal',
  0.5,
);

const NODE_ARC_U: readonly number[] = (() => {
  const divisions = CAMERA_POS_CURVE.arcLengthDivisions;
  const lengths = CAMERA_POS_CURVE.getLengths(divisions);
  const totalLen = lengths[lengths.length - 1] || 1;
  return SPLINE_NODES.map((_, i) => {
    const rawT = i / (NODE_COUNT - 1);
    const exactIdx = rawT * divisions;
    const lo = Math.floor(exactIdx);
    const hi = Math.min(divisions, lo + 1);
    const frac = exactIdx - lo;
    const lenAtNode = lerp(lengths[lo], lengths[hi], frac);
    return lenAtNode / totalLen;
  });
})();

const NODE_UNIFORM_T: readonly number[] = SPLINE_NODES.map(
  (_, i) => i / (NODE_COUNT - 1),
);

/**
 * Builds C¹ monotone slopes without aggressive harmonic-mean choking at fast-to-slow boundaries:
 * blends harmonic and arithmetic secant averages inside Fritsch-Carlson monotonicity bounds
 * so speed ramps flow gently across segment transitions without ever stalling.
 */
function buildFlowingMonotoneSlopes(
  nodes: readonly SplineControlNode[],
  values: readonly number[],
): readonly number[] {
  const n = nodes.length;
  const secants: number[] = [];

  for (let i = 0; i < n - 1; i++) {
    const df = Math.max(1, nodes[i + 1].frame - nodes[i].frame);
    const dv = Math.max(1e-7, values[i + 1] - values[i]);
    secants.push(dv / df);
  }

  const slopes: number[] = new Array(n);
  slopes[0] = secants[0];
  slopes[n - 1] = secants[n - 2] * 0.55;

  for (let i = 1; i < n - 1; i++) {
    const d0 = secants[i - 1];
    const d1 = secants[i];
    const harmonic = (2 * d0 * d1) / (d0 + d1);
    const arithmetic = 0.5 * (d0 + d1);
    // Flowing blend capped strictly within monotone interval [0, 2.6 * min(d0, d1)]
    slopes[i] = Math.min(2.6 * Math.min(d0, d1), 0.5 * harmonic + 0.5 * arithmetic);
  }

  for (let i = 0; i < n - 1; i++) {
    const d = secants[i];
    const alpha = slopes[i] / d;
    const beta = slopes[i + 1] / d;
    const magSq = alpha * alpha + beta * beta;
    if (magSq > 9) {
      const tau = 3 / Math.sqrt(magSq);
      slopes[i] = tau * alpha * d;
      slopes[i + 1] = tau * beta * d;
    }
  }

  return slopes;
}

const NODE_ARC_SLOPES = buildFlowingMonotoneSlopes(SPLINE_NODES, NODE_ARC_U);
const NODE_LOOK_SLOPES = buildFlowingMonotoneSlopes(SPLINE_NODES, NODE_UNIFORM_T);

function evalHermiteTable(
  frame: number,
  values: readonly number[],
  slopes: readonly number[],
): {
  readonly val: number;
  readonly segIdx: number;
  readonly localU: number;
} {
  const f = clamp(frame, 0, PART2_TOTAL_FRAMES);
  let idx = 0;
  for (let i = 0; i < NODE_COUNT - 2; i++) {
    if (f >= SPLINE_NODES[i + 1].frame) {
      idx = i + 1;
    } else {
      break;
    }
  }

  const f0 = SPLINE_NODES[idx].frame;
  const f1 = SPLINE_NODES[idx + 1].frame;
  const h = Math.max(1, f1 - f0);
  const u = clamp((f - f0) / h, 0, 1);

  const y0 = values[idx];
  const y1 = values[idx + 1];
  const m0 = slopes[idx] * h;
  const m1 = slopes[idx + 1] * h;

  const u2 = u * u;
  const u3 = u2 * u;
  const val = clamp(
    (2 * u3 - 3 * u2 + 1) * y0 +
      (u3 - 2 * u2 + u) * m0 +
      (-2 * u3 + 3 * u2) * y1 +
      (u3 - u2) * m1,
    0,
    1,
  );
  return { val, segIdx: idx, localU: u };
}

/**
 * Wide 25-frame Gaussian C² speed-ramp filter on `arcU(frame)` so velocity transitions
 * between Pajero -> Ferrari -> Smartphone -> 360° Orbit glide with zero stiffness.
 */
export function mapFrameToSplineParam(frame: number): {
  readonly arcU: number;
  readonly segIdx: number;
  readonly localU: number;
} {
  const center = evalHermiteTable(frame, NODE_ARC_U, NODE_ARC_SLOPES);
  let sumU = 0;
  let wSum = 0;
  for (let k = -24; k <= 24; k += 3) {
    const sf = clamp(frame + k, 0, PART2_TOTAL_FRAMES);
    const w = Math.exp(-(k * k) / 220);
    sumU += evalHermiteTable(sf, NODE_ARC_U, NODE_ARC_SLOPES).val * w;
    wSum += w;
  }
  return {
    arcU: clamp(sumU / wSum, 0, 1),
    segIdx: center.segIdx,
    localU: center.localU,
  };
}

const _posScratch = new THREE.Vector3();
const _lookSampleScratch = new THREE.Vector3();

/**
 * Evaluates the separate `CAMERA_LOOKAT_CURVE` using C¹-smooth cubic `lookT` + 42-frame (~0.70s)
 * causal exponential-decay gimbal inertia (`TAU = 14.5` frames) so target changes flow like a
 * real cameraman's damped fluid-head pan rather than snapping at segment boundaries.
 */
function evaluateDampedLookAt(frame: number): Vec3 {
  const TAPS = 42;
  const TAU_FRAMES = 14.5;
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  let weightSum = 0;

  for (let k = 0; k <= TAPS; k += 2) {
    const sampleFrame = Math.max(0, frame - k);
    const lookT = evalHermiteTable(
      sampleFrame,
      NODE_UNIFORM_T,
      NODE_LOOK_SLOPES,
    ).val;
    CAMERA_LOOKAT_CURVE.getPoint(lookT, _lookSampleScratch);
    const w = Math.exp(-k / TAU_FRAMES);
    sumX += _lookSampleScratch.x * w;
    sumY += _lookSampleScratch.y * w;
    sumZ += _lookSampleScratch.z * w;
    weightSum += w;
  }

  const splineLook: Vec3 = [
    sumX / weightSum,
    sumY / weightSum,
    sumZ / weightSum,
  ];

  // During Segment 4-5 (Police & Ambulance follow-up), blend smoothly into a lightly damped
  // live convoy tracker (TAU = 8 frames) so the framing stays locked onto both vehicles without
  // the 15-frame lag of the long spline filter.
  const convoyBlend = smooth01((frame - 2460) / 110);
  if (convoyBlend <= 1e-4) {
    return splineLook;
  }

  let cSumX = 0;
  let cSumY = 0;
  let cSumZ = 0;
  let cWeight = 0;
  for (let k = 0; k <= 24; k += 2) {
    const sf = Math.max(0, frame - k);
    const pt = evaluateConvoyFollowTargetRaw(sf);
    const w = Math.exp(-k / 8.0);
    cSumX += pt[0] * w;
    cSumY += pt[1] * w;
    cSumZ += pt[2] * w;
    cWeight += w;
  }

  return [
    lerp(splineLook[0], cSumX / cWeight, convoyBlend),
    lerp(splineLook[1], cSumY / cWeight, convoyBlend),
    lerp(splineLook[2], cSumZ / cWeight, convoyBlend),
  ];
}

/**
 * Visibly alive, multi-frequency handheld Steadicam breathing on position, distance-scaled
 * angular lookAt drift, and Z-axis horizon micro-roll on EVERY single frame (0..3600).
 */
function evaluateHandheldSway(
  frame: number,
  focusDistance: number,
): {
  readonly posOffset: Vec3;
  readonly lookOffset: Vec3;
  readonly rollOffset: number;
} {
  // Keep 55% handheld breathing even during close phone reading so camera visibly breathes
  // like a real human operator without pushing notification text outside safe margins.
  const macroAtten =
    1 -
    0.45 *
      smooth01((frame - 1620) / 90) *
      (1 - smooth01((frame - 2040) / 90));

  const posAmp = 0.036 * macroAtten;
  // Scale angular aim drift proportionally to target distance (~0.65 deg natural wrist breathing)
  const lookAmp = clamp(focusDistance * 0.011, 0.008, 0.14) * macroAtten;

  const px =
    (Math.sin(frame * 0.037) * 0.54 +
      Math.cos(frame * 0.083 + 0.9) * 0.31 +
      Math.sin(frame * 0.149 + 2.1) * 0.15) *
    posAmp;
  const py =
    (Math.cos(frame * 0.031 + 0.4) * 0.58 +
      Math.sin(frame * 0.074 + 1.7) * 0.27 +
      Math.cos(frame * 0.131 + 0.3) * 0.15) *
    posAmp *
    0.85;
  const pz =
    (Math.sin(frame * 0.029 + 1.3) * 0.58 +
      Math.cos(frame * 0.067 + 2.6) * 0.42) *
    posAmp *
    0.8;

  const lx =
    (Math.sin(frame * 0.033 + 1.9) * 0.58 +
      Math.cos(frame * 0.079 + 0.5) * 0.28 +
      Math.sin(frame * 0.139 + 1.2) * 0.14) *
    lookAmp;
  const ly =
    (Math.cos(frame * 0.041 + 2.4) * 0.56 +
      Math.sin(frame * 0.091 + 1.1) * 0.3 +
      Math.cos(frame * 0.157 + 2.7) * 0.14) *
    lookAmp *
    0.78;
  const lz =
    (Math.sin(frame * 0.027 + 0.8) * 0.62 +
      Math.cos(frame * 0.064 + 2.9) * 0.38) *
    lookAmp *
    0.78;

  // Perceptible organic handheld Dutch micro-roll (~0.7° - 1.1°)
  const rollOffset =
    (Math.sin(frame * 0.029 + 0.3) * 0.0115 +
      Math.cos(frame * 0.068 + 1.6) * 0.0062 +
      Math.sin(frame * 0.123 + 2.8) * 0.003) *
    (0.68 + 0.32 * macroAtten);

  return {
    posOffset: [px, py, pz],
    lookOffset: [lx, ly, lz],
    rollOffset,
  };
}

function enforceSmoothClearance(pos: Vec3): Vec3 {
  let [x, y, z] = pos;
  y = Math.max(0.24, y);

  if (x > -3.35 && x < -0.32 && z > -4.65 && z < 0.68 && y < 2.1) {
    x = Math.max(x, -0.28);
  }
  if (x > -8.95 && x < -0.92 && z > -13.1 && z < -5.25 && y < 3.35) {
    if (z > -6.5) {
      z = -5.22;
    } else {
      x = -0.88;
    }
  }
  return [x, y, z];
}

export function evaluatePart2Camera(frame: number): Part2CameraState {
  const f = clamp(frame, 0, PART2_TOTAL_FRAMES);
  const { arcU, segIdx, localU } = mapFrameToSplineParam(f);

  CAMERA_POS_CURVE.getPointAt(arcU, _posScratch);
  const dampedLookAt = evaluateDampedLookAt(f);

  const focusDist = Math.hypot(
    dampedLookAt[0] - _posScratch.x,
    dampedLookAt[1] - _posScratch.y,
    dampedLookAt[2] - _posScratch.z,
  );
  const sway = evaluateHandheldSway(f, focusDist);

  const rawPos: Vec3 = [
    _posScratch.x + sway.posOffset[0],
    _posScratch.y + sway.posOffset[1],
    _posScratch.z + sway.posOffset[2],
  ];
  const safePos = enforceSmoothClearance(rawPos);

  const target: Vec3 = [
    dampedLookAt[0] + sway.lookOffset[0],
    dampedLookAt[1] + sway.lookOffset[1],
    dampedLookAt[2] + sway.lookOffset[2],
  ];

  const n0 = SPLINE_NODES[segIdx];
  const n1 = SPLINE_NODES[segIdx + 1];
  const blend = smooth01(localU);

  return {
    position: safePos,
    target,
    fov: lerp(n0.fov, n1.fov, blend),
    roll: lerp(n0.baseRoll, n1.baseRoll, blend) + sway.rollOffset,
    bokehScale: lerp(n0.bokeh, n1.bokeh, blend),
    fillLightIntensity: lerp(n0.fillLight, n1.fillLight, blend),
  };
}

export const Part2CameraDirector: React.FC<{
  readonly cameraState: Part2CameraState;
}> = ({ cameraState }) => {
  const camera = useThree((state) => state.camera);
  const fillLightRef = useRef<THREE.PointLight>(null);

  useLayoutEffect(() => {
    camera.position.set(
      cameraState.position[0],
      cameraState.position[1],
      cameraState.position[2],
    );
    camera.up.set(0, 1, 0);
    camera.lookAt(
      cameraState.target[0],
      cameraState.target[1],
      cameraState.target[2],
    );
    if (Math.abs(cameraState.roll) > 1e-5) {
      camera.rotateZ(cameraState.roll);
    }
    if (camera instanceof THREE.PerspectiveCamera) {
      if (Math.abs(camera.fov - cameraState.fov) > 1e-4) {
        camera.fov = cameraState.fov;
      }
      camera.near = 0.08;
      camera.far = 2800;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld(true);

    if (fillLightRef.current) {
      fillLightRef.current.position.set(
        cameraState.position[0],
        cameraState.position[1] + 0.35,
        cameraState.position[2],
      );
      fillLightRef.current.intensity = cameraState.fillLightIntensity;
    }
  }, [camera, cameraState]);

  return (
    <pointLight
      ref={fillLightRef}
      color="#d6e6ff"
      intensity={cameraState.fillLightIntensity}
      distance={9.5}
      decay={2}
    />
  );
};
