import type {
  ActDefinition,
  ActId,
  FrameRange,
  LyricLine,
  ShotMarker,
  TrafficLightState,
} from './types';

export const FPS = 60;
export const VIDEO_WIDTH = 1080;
export const VIDEO_HEIGHT = 1920;
export const DURATION_SECONDS = 82;
export const TOTAL_FRAMES = DURATION_SECONDS * FPS; // 4920

/** Song playback starts at 1:21 (81s) -> frame 4860 at 60 fps (+5s longer intro before 1:34). */
export const AUDIO_START_SECONDS = 81;
export const AUDIO_START_FRAME = AUDIO_START_SECONDS * FPS; // 4860

/** Convert a duration in seconds to integer frames at composition FPS. */
export function secondsToFrames(seconds: number): number {
  return Math.round(seconds * FPS);
}

/** Convert an absolute song timestamp (in seconds) to a composition frame index. */
export function songTimestampToFrame(songSeconds: number): number {
  return Math.round((songSeconds - AUDIO_START_SECONDS) * FPS);
}

/** Exact Act boundaries (60 fps) synchronized to "Jakarta Hari Ini" (1:21 - 2:33). */
export const ACTS = {
  ACT1: {
    id: 'act1',
    start: 0,
    end: 780,
    duration: 780,
    songStartSec: 81, // 1:21
    songEndSec: 94, // 1:34
  },
  ACT2: {
    id: 'act2',
    start: 780,
    end: 2820,
    duration: 2040,
    songStartSec: 94, // 1:34
    songEndSec: 128, // 2:08
  },
  ACT3: {
    id: 'act3',
    start: 2820,
    end: 3840,
    duration: 1020,
    songStartSec: 128, // 2:08
    songEndSec: 145, // 2:25
  },
  ACT4: {
    id: 'act4',
    start: 3840,
    end: 4920,
    duration: 1080,
    songStartSec: 145, // 2:25
    songEndSec: 163, // 2:43
  },
} as const satisfies Record<string, ActDefinition>;

/** Act 1 sub-phase markers (Pertemuan di Lampu Merah, 13s = frames 0..780). */
export const ACT1_PHASES = {
  ESTABLISHING: { start: 0, end: 270 },
  OVER_SHOULDER_REVEAL: { start: 270, end: 460 },
  PATIENT_HAND: { start: 460, end: 600 },
  GIRLFRIEND_SHOCK: { start: 600, end: 720 },
  GREEN_LIGHT_LAUNCH: { start: 720, end: 780 },
} as const satisfies Record<string, FrameRange>;

export const TRAFFIC_LIGHT_GREEN_FRAME = ACT1_PHASES.GREEN_LIGHT_LAUNCH.start; // 720

/**
 * Act 2 cinematic speeding camera cuts (frames 780..2820).
 * Beat-paced multi-angle montage escalating into the 2:03-2:08 (2520..2820) truck buildup.
 */
export const ACT2_SHOTS: readonly ShotMarker[] = [
  {
    id: 'act2-low-front-34',
    label: 'Low-Angle Front 3/4 Rolling Shot',
    start: 780,
    end: 1140,
  },
  {
    id: 'act2-dashboard-pov',
    label: 'Interior / Dashboard POV',
    start: 1140,
    end: 1500,
  },
  {
    id: 'act2-rear-wheel-chase',
    label: 'Rear Chase & Low Wheel Spray Shot',
    start: 1500,
    end: 1860,
  },
  {
    id: 'act2-drone-chase',
    label: 'Elevated Sweeping Drone Chase',
    start: 1860,
    end: 2220,
  },
  {
    id: 'act2-front-escalation',
    label: 'High-Speed Front Tracking Escalation',
    start: 2220,
    end: 2520,
  },
  {
    id: 'act2-truck-buildup',
    label: 'Truck Silhouette & Headlight Buildup (2:03-2:08)',
    start: 2520,
    end: 2820,
  },
] as const;

export const ACT2_TRUCK_BUILDUP = {
  START_FRAME: 2520, // 2:03
  END_FRAME: 2820, // 2:08
  FLASH_CUT_1: { start: 2610, end: 2650 } as FrameRange,
  FLASH_CUT_2: { start: 2715, end: 2758 } as FrameRange,
  FINAL_LOOM: { start: 2786, end: 2820 } as FrameRange,
} as const;

/** Act 3 collision, vertex crush, slow-motion, and orbit markers (frames 2820..3840). */
export const ACT3_CRASH = {
  IMPACT_FRAME: 2820, // Exact 2:08
  SHAKE_DURATION_FRAMES: 18, // 2820..2838
  FLASH_DURATION_FRAMES: 4, // 2820..2824
  CRUSH_RAMP_FRAMES: 16, // 2820..2836
  SLOWMO_START_FRAME: 2820,
  SLOWMO_END_FRAME: 3840,
  SLOWMO_RAMP_IN_FRAMES: 24,
  SLOWMO_RAMP_OUT_FRAMES: 60,
  SLOWMO_MIN_TIME_SCALE: 0.08,
  ORBIT_DEGREES: 120,
} as const;

/** Act 4 aftermath & top-down vertical crane pull-back markers (frames 3840..4920). */
export const ACT4_AFTERMATH = {
  START_FRAME: 3840, // 2:25
  END_FRAME: 4920, // 2:43
  CAMERA_START_Y: 3.5,
  CAMERA_END_Y: 26.0,
} as const;

/**
 * Editable lyric cue list for Act 4 (2:25 - 2:43, frames 3840..4920).
 * Synced directly against the vocal track of "Jakarta Hari Ini" - For Revenge ft. Stereo Wall
 * (AUDIO_START_SECONDS = 81 -> frame = (songSec - 81) * 60):
 * - 2:25.7..2:29.1 (3882..4086): "Akhirnya ku menyerah"
 * - 2:29.2..2:32.8 (4092..4308): "Maafkan ku yang menyela"
 * - 2:32.9..2:36.2 (4314..4512): "Jika dahulu ku"
 * - 2:36.3..2:39.6 (4518..4716): "tak pernah membuatmu"
 * - 2:39.7..2:42.5 (4722..4890): "bahagia"
 */
export const ACT4_LYRICS: readonly LyricLine[] = [
  {
    id: 'act4-line-1',
    startFrame: 3882,
    endFrame: 4086,
    text: 'Akhirnya ku menyerah',
    placement: 'upper-center',
  },
  {
    id: 'act4-line-2',
    startFrame: 4092,
    endFrame: 4308,
    text: 'Maafkan ku yang menyela',
    placement: 'upper-center',
  },
  {
    id: 'act4-line-3',
    startFrame: 4314,
    endFrame: 4512,
    text: 'Jika dahulu ku',
    placement: 'upper-center',
  },
  {
    id: 'act4-line-4',
    startFrame: 4518,
    endFrame: 4716,
    text: 'tak pernah membuatmu',
    placement: 'upper-center',
  },
  {
    id: 'act4-line-5',
    startFrame: 4722,
    endFrame: 4890,
    text: 'bahagia',
    placement: 'upper-center',
  },
];

const SLOWMO_RAMP_IN_END =
  ACT3_CRASH.SLOWMO_START_FRAME + ACT3_CRASH.SLOWMO_RAMP_IN_FRAMES; // 2544
const SLOWMO_RAMP_OUT_START =
  ACT3_CRASH.SLOWMO_END_FRAME - ACT3_CRASH.SLOWMO_RAMP_OUT_FRAMES; // 3480

const SLOWMO_MIN = ACT3_CRASH.SLOWMO_MIN_TIME_SCALE; // 0.08
const SLOWMO_DELTA = 1 - SLOWMO_MIN; // 0.92

// Exact analytical integrals across each piecewise segment (in simulation frames).
const RAMP_IN_SIM_FRAMES =
  ACT3_CRASH.SLOWMO_RAMP_IN_FRAMES * (SLOWMO_MIN + 0.5 * SLOWMO_DELTA);
const PLATEAU_SIM_FRAMES =
  (SLOWMO_RAMP_OUT_START - SLOWMO_RAMP_IN_END) * SLOWMO_MIN;
const RAMP_OUT_SIM_FRAMES =
  ACT3_CRASH.SLOWMO_RAMP_OUT_FRAMES * (SLOWMO_MIN + 0.5 * SLOWMO_DELTA);

const SIM_FRAMES_AT_RAMP_IN_END =
  ACT3_CRASH.SLOWMO_START_FRAME + RAMP_IN_SIM_FRAMES;
const SIM_FRAMES_AT_RAMP_OUT_START =
  SIM_FRAMES_AT_RAMP_IN_END + PLATEAU_SIM_FRAMES;
const SIM_FRAMES_AT_SLOWMO_END =
  SIM_FRAMES_AT_RAMP_OUT_START + RAMP_OUT_SIM_FRAMES;

/**
 * Instantaneous simulation speed multiplier at any frame (C1-continuous).
 * - Acts 1, 2, 4: 1.0x real-time
 * - Act 3 (2520..3540): cosine ramp down to 0.08x extreme slow-motion, then cosine ramp back to 1.0x
 */
export function getTimeScale(frame: number): number {
  if (
    frame <= ACT3_CRASH.SLOWMO_START_FRAME ||
    frame >= ACT3_CRASH.SLOWMO_END_FRAME
  ) {
    return 1;
  }

  if (frame < SLOWMO_RAMP_IN_END) {
    const u =
      (frame - ACT3_CRASH.SLOWMO_START_FRAME) /
      ACT3_CRASH.SLOWMO_RAMP_IN_FRAMES;
    return SLOWMO_MIN + SLOWMO_DELTA * 0.5 * (1 + Math.cos(Math.PI * u));
  }

  if (frame <= SLOWMO_RAMP_OUT_START) {
    return SLOWMO_MIN;
  }

  const v =
    (frame - SLOWMO_RAMP_OUT_START) / ACT3_CRASH.SLOWMO_RAMP_OUT_FRAMES;
  return SLOWMO_MIN + SLOWMO_DELTA * 0.5 * (1 - Math.cos(Math.PI * v));
}

/**
 * Closed-form analytical integral of getTimeScale(f) / FPS over [0, frame].
 * Returns deterministic simulation time in seconds in O(1) without frame loops,
 * guaranteeing exact continuity when seeking to any arbitrary frame.
 */
export function getSimulationTime(frame: number): number {
  if (frame <= ACT3_CRASH.SLOWMO_START_FRAME) {
    return frame / FPS;
  }

  if (frame <= SLOWMO_RAMP_IN_END) {
    const x = frame - ACT3_CRASH.SLOWMO_START_FRAME;
    const r = ACT3_CRASH.SLOWMO_RAMP_IN_FRAMES;
    const seg =
      SLOWMO_MIN * x +
      0.5 * SLOWMO_DELTA * (x + (r / Math.PI) * Math.sin((Math.PI * x) / r));
    return (ACT3_CRASH.SLOWMO_START_FRAME + seg) / FPS;
  }

  if (frame <= SLOWMO_RAMP_OUT_START) {
    const seg = (frame - SLOWMO_RAMP_IN_END) * SLOWMO_MIN;
    return (SIM_FRAMES_AT_RAMP_IN_END + seg) / FPS;
  }

  if (frame <= ACT3_CRASH.SLOWMO_END_FRAME) {
    const x = frame - SLOWMO_RAMP_OUT_START;
    const r = ACT3_CRASH.SLOWMO_RAMP_OUT_FRAMES;
    const seg =
      SLOWMO_MIN * x +
      0.5 * SLOWMO_DELTA * (x - (r / Math.PI) * Math.sin((Math.PI * x) / r));
    return (SIM_FRAMES_AT_RAMP_OUT_START + seg) / FPS;
  }

  const after = frame - ACT3_CRASH.SLOWMO_END_FRAME;
  return (SIM_FRAMES_AT_SLOWMO_END + after) / FPS;
}

/** Simulation seconds elapsed since the Act 3 crash impact (0 before frame 2520). */
export function getSimTimeSinceImpact(frame: number): number {
  if (frame <= ACT3_CRASH.IMPACT_FRAME) {
    return 0;
  }
  return (
    getSimulationTime(frame) - getSimulationTime(ACT3_CRASH.IMPACT_FRAME)
  );
}

/** Total simulation seconds elapsed across the full Act 3 slow-motion window. */
export const ACT3_TOTAL_SIM_SECONDS =
  (SIM_FRAMES_AT_SLOWMO_END - ACT3_CRASH.SLOWMO_START_FRAME) / FPS;

/** Determine which Act owns the given frame. */
export function getAct(frame: number): ActId {
  if (frame < ACTS.ACT2.start) return 'act1';
  if (frame < ACTS.ACT3.start) return 'act2';
  if (frame < ACTS.ACT4.start) return 'act3';
  return 'act4';
}

/** Normalized progress in [0, 1] within the specified frame range. */
export function getRangeProgress(frame: number, range: FrameRange): number {
  const span = range.end - range.start;
  if (span <= 0) return frame >= range.end ? 1 : 0;
  const t = (frame - range.start) / span;
  return Math.max(0, Math.min(1, t));
}

/** Traffic light state at the Act 1 intersection (Red until 440, Green from 440 onward). */
export function getTrafficLightState(frame: number): TrafficLightState {
  return frame >= TRAFFIC_LIGHT_GREEN_FRAME ? 'green' : 'red';
}

/** Deterministic damped impact camera shake envelope in [0, 1] over frames 2520..2538. */
export function getImpactShakeEnvelope(frame: number): number {
  const dt = frame - ACT3_CRASH.IMPACT_FRAME;
  if (dt < 0 || dt >= ACT3_CRASH.SHAKE_DURATION_FRAMES) {
    return 0;
  }
  const t = dt / ACT3_CRASH.SHAKE_DURATION_FRAMES;
  return (1 - t) * (1 - t);
}

/** Deterministic impact white/amber flash intensity in [0, 1] over frames 2520..2524. */
export function getImpactFlashIntensity(frame: number): number {
  const dt = frame - ACT3_CRASH.IMPACT_FRAME;
  if (dt < 0 || dt >= ACT3_CRASH.FLASH_DURATION_FRAMES) {
    return 0;
  }
  return 1 - dt / ACT3_CRASH.FLASH_DURATION_FRAMES;
}

/** Deterministic Pajero front-end crush amount in [0, 1] starting at frame 2520. */
export function getCrushProgress(frame: number): number {
  const dt = frame - ACT3_CRASH.IMPACT_FRAME;
  if (dt <= 0) return 0;
  if (dt >= ACT3_CRASH.CRUSH_RAMP_FRAMES) return 1;
  const u = dt / ACT3_CRASH.CRUSH_RAMP_FRAMES;
  // Fast ease-out impact compression
  return 1 - (1 - u) * (1 - u) * (1 - u);
}

/** Resolve the active Act 2 camera shot marker for a frame inside Act 2. */
export function getAct2Shot(frame: number): ShotMarker {
  for (let i = 0; i < ACT2_SHOTS.length; i++) {
    const shot = ACT2_SHOTS[i];
    if (frame < shot.end) {
      return shot;
    }
  }
  return ACT2_SHOTS[ACT2_SHOTS.length - 1];
}
