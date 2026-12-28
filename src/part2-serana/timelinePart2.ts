import { Easing, interpolate } from 'remotion';
import beatsData from '../data/beats_part2.json';
import type { Vec3 } from '../jakarta-hari-ini/types';

export const PART2_FPS = 60;
export const PART2_DURATION_SEC = 60;
export const PART2_TOTAL_FRAMES = PART2_DURATION_SEC * PART2_FPS; // 3600
export const PART2_WIDTH = 1080;
export const PART2_HEIGHT = 1920;
export const PART2_AUDIO_PATH = 'audio/serana-for-revenge.mp3';
export const PART2_AUDIO_START_SEC = 60; // Start from 1:00 of the original track
export const PART2_AUDIO_START_FRAME = PART2_AUDIO_START_SEC * PART2_FPS; // 3600

export interface BeatPeak {
  readonly sec: number;
  readonly frame: number;
  readonly strength: number;
  readonly rms: number;
}

export interface BeatsPart2Data {
  readonly track: string;
  readonly audioFile: string;
  readonly audioStartSec: number;
  readonly durationSec: number;
  readonly fps: number;
  readonly totalFrames: number;
  readonly bpm: number;
  readonly peakCount: number;
  readonly peaks: readonly BeatPeak[];
  readonly energyBySec: readonly number[];
}

export const BEATS_PART2 = beatsData as BeatsPart2Data;

export type Part2SegmentId =
  | 'seg1-pajero-wreckage'
  | 'seg2-ferrari-window'
  | 'seg3-phone-reach'
  | 'seg4-emergency-orbit360'
  | 'seg5-outro-fade';

export interface Part2SegmentDef {
  readonly index: number;
  readonly id: Part2SegmentId;
  readonly label: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly startFrame: number;
  readonly endFrame: number;
}

/**
 * Exact frame ranges for the 5 continuous one-take segments (3,600 frames @ 60fps).
 */
export const PART2_SEGMENTS: readonly Part2SegmentDef[] = [
  {
    index: 1,
    id: 'seg1-pajero-wreckage',
    label: '0:00-0:12 | Bangkai Pajero & Serpihan Berserakan',
    startSec: 0,
    endSec: 12,
    startFrame: 0,
    endFrame: 720,
  },
  {
    index: 2,
    id: 'seg2-ferrari-window',
    label: '0:12-0:26 | Ferrari Datang, Jendela Turun & Tancap Gas',
    startSec: 12,
    endSec: 26,
    startFrame: 720,
    endFrame: 1560,
  },
  {
    index: 3,
    id: 'seg3-phone-reach',
    label: '0:26-0:42 | Layar HP Nyala, Notifikasi & Gagal Menggapai',
    startSec: 26,
    endSec: 42,
    startFrame: 1560,
    endFrame: 2520,
  },
  {
    index: 4,
    id: 'seg4-emergency-orbit360',
    label: '0:42-0:57 | Polisi & Ambulans Masuk + 360 Orbit TKP',
    startSec: 42,
    endSec: 57,
    startFrame: 2520,
    endFrame: 3420,
  },
  {
    index: 5,
    id: 'seg5-outro-fade',
    label: '0:57-1:00 | Orbit Melambat & Black Fade',
    startSec: 57,
    endSec: 60,
    startFrame: 3420,
    endFrame: 3600,
  },
] as const;

export function getPart2Segment(frame: number): Part2SegmentDef {
  const f = Math.max(0, Math.min(PART2_TOTAL_FRAMES - 1, frame));
  for (let i = PART2_SEGMENTS.length - 1; i >= 0; i--) {
    if (f >= PART2_SEGMENTS[i].startFrame) {
      return PART2_SEGMENTS[i];
    }
  }
  return PART2_SEGMENTS[0];
}

/**
 * Key deterministic cue frames across the 60-second one-take timeline.
 * All vehicles and props are mounted from frame 0 at pre-parked coordinates (zero pop-in).
 */
export const PART2_CUES = {
  // Segment 2: Ferrari cruises from distant +Z pre-parked spot -> slows beside TKP -> window opens -> launches
  ferrariEnterStartFrame: 720, // 12.0s (reaches Z = +30m entering TKP)
  ferrariStopFrame: 975, // 16.25s
  ferrariWindowOpenStartFrame: 960, // 16.0s
  ferrariWindowOpenEndFrame: 1080, // 18.0s
  ferrariGazeHoldEndFrame: 1320, // 22.0s
  ferrariLaunchFrame: 1335, // 22.25s (tancap gas + squat + splash)
  ferrariGoneFrame: 1560, // 26.0s (continues down -Z road to distant park)

  // Segment 3: Smartphone wake, notification pop-in, and Si A failed reach
  phoneScreenWakeStartFrame: 1590, // 26.5s
  phoneScreenWakeFullFrame: 1650, // 27.5s (shows RaditNex 5G status bar)
  phoneNotificationInFrame: 1760, // 29.33s (❤️ notification drops in)
  reachCameraPullbackStartFrame: 2040, // 34.0s
  armReachLiftStartFrame: 2070, // 34.5s
  armReachPeakStartFrame: 2235, // 37.25s (trembling hesitation near phone)
  armReachDropStartFrame: 2365, // 39.42s (gives up & drops limp)
  armReachSettledFrame: 2455, // 40.92s

  // Segment 4: Synchronized 360° Orbit + Police & Ambulance Keyflow (0:42 - 0:57)
  // Phase A (0:42 - 0:46 | 2520 - 2760): Distant sirens & headlights pierce rain from -Z avenue end as orbit lifts
  emergencySirenStartFrame: 2450, // 40.83s (sirens & high-beams swell on at far -Z road end before camera glances)
  orbit360StartFrame: 2520, // 42.0s
  orbitEarlyDistantRevealEndFrame: 2760, // 46.0s

  // Phase B (0:46 - 0:52 | 2760 - 3120): Police arrives & brakes first, followed by Ambulance arriving & braking
  policeRollStartFrame: 2380, // smooth single-curve roll from pre-parked -Z road end (reaches ~-38m by 0:44, enters TKP at 0:46)
  policeEnterTkpFrame: 2760, // 46.0s
  policeStopFrame: 2940, // 49.0s (arrives FIRST with braking nose-dive + body roll settle)

  ambulanceRollStartFrame: 2460, // trails ~1.6s behind Police in adjacent lane (reaches ~-52m by 0:44.5, stops at 0:51.6)
  ambulanceEnterTkpFrame: 2835, // 47.25s
  ambulanceStopFrame: 3100, // 51.67s (follows Police with braking nose-dive + body roll settle)

  fireTruckRollStartFrame: 2540, // trails behind Ambulance with red/white strobes to respond to Pajero engine fire
  fireTruckStopFrame: 3200, // 53.33s (brakes into right-north lane facing TKP during wide 360° orbit)

  // Phase C (0:52 - 0:57 | 3120 - 3420): Wide completion of full 360° orbit showing complete TKP formation
  orbitMidArrivalEndFrame: 3120, // 52.0s
  orbit360FullTurnFrame: 3420, // 57.0s

  // Segment 5 (0:57 - 1:00 | 3420 - 3600): Orbit deceleration & Black Fade
  fadeToBlackStartFrame: 3420, // 57.0s
  fadeToBlackEndFrame: 3600, // 60.0s
} as const;

/**
 * Shared 3D spatial coordinates verified against all vehicle & character bounding boxes.
 * Every moving vehicle starts pre-parked at the far end of a connected road at frame 0.
 */
export const PART2_WORLD = {
  /** Matches Part 1 crash intersection chunk at world Z = 0 */
  scrollZ: 780,

  /** Wrecked Pajero in left-center lane (NO license plate watermark), grounded & tilted slightly down onto crushed front-right wheel */
  pajeroPos: [-1.85, -0.018, -2.0] as Vec3,
  pajeroRot: [-0.012, -0.32, -0.024] as Vec3,
  pajeroSmokeOrigin: [-1.32, 1.03, -3.65] as Vec3,

  /** Crashed yellow Canter Truck from Part 1 stopped diagonally ahead-left */
  truckPos: [-4.95, 0.0, -9.2] as Vec3,
  truckRot: [0, 0.82, 0] as Vec3,

  /** Ferrari F8 (+X lane): pre-parked far up +Z highway at frame 0, never unmounted */
  ferrariLaneX: 2.65,
  ferrariPreParkZ: 175.0,
  ferrariStartZ: 30.0,
  ferrariPauseStartZ: -1.1,
  ferrariPauseEndZ: -1.42,
  ferrariExitZ: -94.0,
  ferrariPostParkZ: -230.0,

  /** Si A (Pengemudi Pajero.png) lying face-up on wet asphalt behind/beside Pajero */
  siAPos: [-2.18, 0.0, 2.45] as Vec3,
  siARot: [0, 0.0, 0] as Vec3,
  siAScale: 0.92,

  /** Cracked 3D smartphone on wet asphalt 21cm beyond Si A's max reach (100% clear sightline) */
  phonePos: [-1.18, 0.02, 2.48] as Vec3,
  phoneRot: [-Math.PI / 2, 0, 0] as Vec3,

  /** Diegetic Watermark #2: Roadside @raditnex neon sign on right curb reflecting on puddles */
  neonSignPos: [8.45, 3.55, 1.8] as Vec3,
  neonSignRot: [0, -0.52, 0] as Vec3,

  /**
   * Police Patrol Cruiser (Leads Convoy): pre-parked from frame 0 at the far North (-Z) end
   * of the connected main avenue (X = +2.25, Z = -80m, facing +Z toward TKP), pulling in FIRST
   * and angling inward to secure the crash perimeter at [+1.55, 0, -6.8].
   */
  policePreParkPos: [2.25, 0, -80.0] as Vec3,
  policeStopPos: [1.55, 0, -6.8] as Vec3,
  policeStartRotY: Math.PI,
  policeStopRotY: Math.PI - 0.38,

  /**
   * Medical Ambulance (Follows Police in Staggered Convoy): pre-parked from frame 0 in the
   * adjacent outer lane at the far North (-Z) end of the main avenue (X = +5.25, Z = -96m,
   * facing +Z toward TKP so BOTH vehicles' sirens & headlights pierce the rain together during
   * 0:42-0:46!), pulling in right after Police and angling into [+4.45, 0, -2.2].
   */
  ambulancePreParkPos: [5.25, 0, -96.0] as Vec3,
  ambulanceStopPos: [4.45, 0, -2.2] as Vec3,
  ambulanceStartRotY: Math.PI,
  ambulanceStopRotY: Math.PI - 0.28,

  /**
   * Fire Truck (DAMKAR): pre-parked from frame 0 behind the Ambulance on the connected -Z avenue,
   * pulling into the North-East outer lane at [5.4, 0, -11.4] with zero overlap against Police/Ambulance/curb.
   */
  fireTruckPreParkPos: [3.2, 0, -114.0] as Vec3,
  fireTruckStopPos: [5.4, 0, -11.4] as Vec3,
  fireTruckStartRotY: Math.PI,
  fireTruckStopRotY: Math.PI - 0.22,

  /** TKP focal center for the Segment 4-5 360° continuous orbit */
  orbitCenter: [-0.65, 0.95, -1.8] as Vec3,
} as const;

/** Deterministic damaged right-headlight flicker on wrecked Pajero. */
export function getPajeroHeadlightFlicker(frame: number): number {
  const w =
    Math.sin(frame * 0.41) * 0.42 +
    Math.sin(frame * 1.13 + 0.7) * 0.34 +
    Math.sin(frame * 2.47 + 1.9) * 0.24;
  if (w < -0.56) return 0.08;
  if (w < -0.2) return 0.35;
  return 0.8;
}

/** Deterministic hazard blinker cadence (22 frames on, 22 frames off). */
export function isHazardBlinkOn(frame: number): boolean {
  return Math.floor(frame / 22) % 2 === 0;
}

/** Deterministic alternating red/blue emergency siren state (clamped to prevent bloom overflow). */
export interface EmergencySirenState {
  readonly active: boolean;
  readonly envelope: number;
  readonly redIntensity: number;
  readonly blueIntensity: number;
  readonly sweepAngleRad: number;
}

export function getEmergencySirenState(frame: number): EmergencySirenState {
  if (frame < PART2_CUES.emergencySirenStartFrame) {
    return {
      active: false,
      envelope: 0,
      redIntensity: 0,
      blueIntensity: 0,
      sweepAngleRad: 0,
    };
  }
  const dt = frame - PART2_CUES.emergencySirenStartFrame;
  const envelope = Math.min(1, dt / 65);
  const phase = (frame * 0.24) % (Math.PI * 2);
  const pulse = Math.sin(phase);
  const strobe = 0.78 + 0.22 * Math.sin(frame * 0.92);
  const redRaw = Math.max(0, pulse) * strobe * envelope;
  const blueRaw = Math.max(0, -pulse) * strobe * envelope;

  return {
    active: true,
    envelope,
    redIntensity: Math.min(1, redRaw),
    blueIntensity: Math.min(1, blueRaw),
    sweepAngleRad: (frame * 0.08) % (Math.PI * 2),
  };
}

export interface EmergencyVehiclePose {
  readonly pos: Vec3;
  readonly rotY: number;
  readonly pitch: number;
  readonly roll: number;
  readonly steerY: number;
  readonly distanceTraveled: number;
  readonly speedMps: number;
}

const CONVOY_APPROACH_EASING = Easing.bezier(0.26, 0.0, 0.14, 1.0);

function clampNum(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Evaluates a single C²-smooth S-curve convoy arrival from `preParkPos` -> `stopPos`
 * with analytical instantaneous speed, braking nose-dive, cornering body roll, and steering.
 */
export function evaluateSingleCurveArrival(
  frame: number,
  rollStartFrame: number,
  stopFrame: number,
  preParkPos: Vec3,
  stopPos: Vec3,
  startRotY: number,
  stopRotY: number,
): EmergencyVehiclePose {
  if (frame <= rollStartFrame) {
    return {
      pos: preParkPos,
      rotY: startRotY,
      pitch: 0,
      roll: 0,
      steerY: 0,
      distanceTraveled: 0,
      speedMps: 0,
    };
  }

  const span = Math.max(1, stopFrame - rollStartFrame);
  const u = clampNum((frame - rollStartFrame) / span, 0, 1);
  const uPrev = clampNum((frame - 1 - rollStartFrame) / span, 0, 1);

  const progZ = CONVOY_APPROACH_EASING(u);
  const progZPrev = CONVOY_APPROACH_EASING(uPrev);

  const lateralU = clampNum((u - 0.68) / 0.32, 0, 1);
  const progX = Easing.inOut(Easing.cubic)(lateralU);

  const pos: Vec3 = [
    lerpNum(preParkPos[0], stopPos[0], progX),
    0,
    lerpNum(preParkPos[2], stopPos[2], progZ),
  ];

  const totalZSpan = Math.abs(stopPos[2] - preParkPos[2]);
  const speedMps = (progZ - progZPrev) * totalZSpan * PART2_FPS;
  const distanceTraveled = Math.hypot(
    pos[0] - preParkPos[0],
    pos[2] - preParkPos[2],
  );

  const rotY = lerpNum(startRotY, stopRotY, progX);

  const brakeDive = interpolate(
    frame,
    [stopFrame - 125, stopFrame - 34, stopFrame + 3, stopFrame + 22, stopFrame + 44],
    [0, 0.03, -0.0085, 0.0032, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  const bodyRoll = interpolate(
    frame,
    [stopFrame - 125, stopFrame - 52, stopFrame + 12],
    [0, 0.023, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  const steerY = interpolate(
    frame,
    [stopFrame - 130, stopFrame - 58, stopFrame + 10],
    [0, -0.24, -0.09],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  return {
    pos,
    rotY,
    pitch: brakeDive,
    roll: bodyRoll,
    steerY,
    distanceTraveled,
    speedMps,
  };
}

export function evaluatePolicePose(frame: number): EmergencyVehiclePose {
  return evaluateSingleCurveArrival(
    frame,
    PART2_CUES.policeRollStartFrame,
    PART2_CUES.policeStopFrame,
    PART2_WORLD.policePreParkPos,
    PART2_WORLD.policeStopPos,
    PART2_WORLD.policeStartRotY,
    PART2_WORLD.policeStopRotY,
  );
}

export function evaluateAmbulancePose(frame: number): EmergencyVehiclePose {
  return evaluateSingleCurveArrival(
    frame,
    PART2_CUES.ambulanceRollStartFrame,
    PART2_CUES.ambulanceStopFrame,
    PART2_WORLD.ambulancePreParkPos,
    PART2_WORLD.ambulanceStopPos,
    PART2_WORLD.ambulanceStartRotY,
    PART2_WORLD.ambulanceStopRotY,
  );
}

export function evaluateFireTruckPose(frame: number): EmergencyVehiclePose {
  return evaluateSingleCurveArrival(
    frame,
    PART2_CUES.fireTruckRollStartFrame,
    PART2_CUES.fireTruckStopFrame,
    PART2_WORLD.fireTruckPreParkPos,
    PART2_WORLD.fireTruckStopPos,
    PART2_WORLD.fireTruckStartRotY,
    PART2_WORLD.fireTruckStopRotY,
  );
}
