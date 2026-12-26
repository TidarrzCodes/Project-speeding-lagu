import beatsData from '../data/beats_part2.json';
import type { Vec3 } from '../jakarta-hari-ini/types';

export const PART2_FPS = 60;
export const PART2_DURATION_SEC = 60;
export const PART2_TOTAL_FRAMES = PART2_DURATION_SEC * PART2_FPS; // 3600
export const PART2_WIDTH = 1080;
export const PART2_HEIGHT = 1920;
export const PART2_AUDIO_PATH = 'audio/serana-for-revenge.mp3';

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

/**
 * Finds the nearest detected audio transient/beat frame to `targetSec`
 * within `maxWindowSec`, optionally filtering by minimum peak strength.
 */
export function nearestBeatPeak(
  targetSec: number,
  maxWindowSec = 1.6,
  minStrength = 0.25,
): BeatPeak {
  const candidates = BEATS_PART2.peaks.filter(
    (p) => Math.abs(p.sec - targetSec) <= maxWindowSec && p.strength >= minStrength,
  );
  const pool =
    candidates.length > 0
      ? candidates
      : BEATS_PART2.peaks.filter((p) => Math.abs(p.sec - targetSec) <= maxWindowSec * 2);

  if (pool.length === 0) {
    return {
      sec: targetSec,
      frame: Math.round(targetSec * PART2_FPS),
      strength: 0.5,
      rms: 0.1,
    };
  }

  let best = pool[0];
  let bestScore = Infinity;
  for (const peak of pool) {
    const dist = Math.abs(peak.sec - targetSec);
    // Slightly reward stronger transients near the target timestamp
    const score = dist - peak.strength * 0.35;
    if (score < bestScore) {
      bestScore = score;
      best = peak;
    }
  }
  return best;
}

export function nearestBeatFrame(
  targetSec: number,
  fps = PART2_FPS,
  maxWindowSec = 1.6,
  minStrength = 0.25,
): number {
  const peak = nearestBeatPeak(targetSec, maxWindowSec, minStrength);
  return Math.round(peak.sec * fps);
}

/**
 * Beat-locked key dramatic moments extracted deterministically from `beats_part2.json`.
 */
export const PART2_BEAT_ANCHORS = {
  /** Scene 4: Camera locks beside Ferrari window as Cewek & driver gaze out (~18.7s) */
  ferrariWindowGazeFrame: nearestBeatFrame(18.7, PART2_FPS, 1.2, 0.35),
  /** Scene 5: Ferrari floors the gas and speeds off (~21.94s) */
  ferrariGasOffFrame: nearestBeatFrame(21.95, PART2_FPS, 1.2, 0.45),
  /** Scene 7: Cracked phone screen snaps on with "❤️ Aku udah sama dia. Maaf." (~32.53s) */
  phoneNotifyFrame: nearestBeatFrame(32.5, PART2_FPS, 1.5, 0.35),
  /** Scene 8: Hero raindrop splashes onto the cracked phone glass (~38.31s) */
  raindropImpactFrame: nearestBeatFrame(38.3, PART2_FPS, 1.4, 0.35),
  /** Scene 9: Chorus / Reff hits — ambulance red-blue siren sweep explodes (~44.10s) */
  sirenExplosionFrame: nearestBeatFrame(44.1, PART2_FPS, 1.6, 0.5),
  /** Scene 11: Final lyric beat before fade-to-black (~55.57s) */
  outroLyricFrame: nearestBeatFrame(55.55, PART2_FPS, 1.4, 0.3),
  /** Fade to black starts at 58.0s (frame 3480), completes at 60.0s (frame 3600) */
  fadeToBlackStartFrame: 3480,
} as const;

export type Part2SceneId =
  | 'scene1-rain-plunge'
  | 'scene2-wreckage-hazard'
  | 'scene3-cabin-debris'
  | 'scene4-ferrari-gaze'
  | 'scene5-cold-gas-off'
  | 'scene6-puddle-sweep'
  | 'scene7-phone-notify'
  | 'scene8-micro-reaction'
  | 'scene9-siren-sweep'
  | 'scene10-ambulance-arrival'
  | 'scene11-birds-eye-outro';

export interface Part2SceneDef {
  readonly index: number;
  readonly id: Part2SceneId;
  readonly label: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly startFrame: number;
  readonly endFrame: number;
}

export const PART2_SCENES: readonly Part2SceneDef[] = [
  { index: 1, id: 'scene1-rain-plunge', label: 'Rain Plunge', startSec: 0, endSec: 5, startFrame: 0, endFrame: 300 },
  { index: 2, id: 'scene2-wreckage-hazard', label: 'Wreckage & Hazard', startSec: 5, endSec: 10, startFrame: 300, endFrame: 600 },
  { index: 3, id: 'scene3-cabin-debris', label: 'Cabin & Debris Orbit', startSec: 10, endSec: 14, startFrame: 600, endFrame: 840 },
  { index: 4, id: 'scene4-ferrari-gaze', label: 'Ferrari Window Gaze', startSec: 14, endSec: 21, startFrame: 840, endFrame: 1260 },
  { index: 5, id: 'scene5-cold-gas-off', label: 'Cold Gas-Off & Taillights', startSec: 21, endSec: 26, startFrame: 1260, endFrame: 1560 },
  { index: 6, id: 'scene6-puddle-sweep', label: 'Puddle Sweep to Si A', startSec: 26, endSec: 30, startFrame: 1560, endFrame: 1800 },
  { index: 7, id: 'scene7-phone-notify', label: 'Push-In to Cracked Phone', startSec: 30, endSec: 36, startFrame: 1800, endFrame: 2160 },
  { index: 8, id: 'scene8-micro-reaction', label: 'Micro-Reaction & Timeout', startSec: 36, endSec: 42, startFrame: 2160, endFrame: 2520 },
  { index: 9, id: 'scene9-siren-sweep', label: 'Siren Reflection Sweep', startSec: 42, endSec: 48, startFrame: 2520, endFrame: 2880 },
  { index: 10, id: 'scene10-ambulance-arrival', label: 'Ambulance Arrival', startSec: 48, endSec: 54, startFrame: 2880, endFrame: 3240 },
  { index: 11, id: 'scene11-birds-eye-outro', label: "Bird's-Eye Pull-Back & Outro", startSec: 54, endSec: 60, startFrame: 3240, endFrame: 3600 },
];

export function getPart2Scene(frame: number): Part2SceneDef {
  const clamped = Math.max(0, Math.min(PART2_TOTAL_FRAMES - 1, frame));
  for (let i = PART2_SCENES.length - 1; i >= 0; i--) {
    if (clamped >= PART2_SCENES[i].startFrame) {
      return PART2_SCENES[i];
    }
  }
  return PART2_SCENES[0];
}

/**
 * Shared 3D world coordinates for Part 2 so camera splines, vehicles, characters,
 * diegetic watermarks, and lighting stay 100% synchronized.
 */
export const PART2_LAYOUT = {
  /** World scrollZ matches Part 1 intersection chunk */
  scrollZ: 780,

  /** Wrecked Pajero resting in left lane, slightly angled so front bumper & @RADITNEX plate face Scene 2 camera */
  pajeroPos: [-1.95, 0.04, -2.2] as Vec3,
  pajeroRot: [0.03, -0.34, 0.05] as Vec3,
  pajeroSmokeOrigin: [-1.35, 1.08, -3.75] as Vec3,

  /** Crashed Canter Truck from Part 1 stopped diagonally across left/far-left lanes ahead of Pajero */
  truckPos: [-5.1, 0.0, -8.8] as Vec3,
  truckRot: [0, 0.85, 0] as Vec3,

  /** Ferrari F8 lane (+X adjacent lane, driving toward -Z; its left/-X window faces wreckage & camera) */
  ferrariLaneX: 2.35,
  ferrariApproachStartZ: 22.0,
  ferrariGazeZ: -1.4,
  ferrariEscapeEndZ: -95.0,

  /** Si A (Pengemudi Pajero.png) lying prone/face-up on wet asphalt near Pajero */
  siAPos: [-2.35, 0.0, 2.52] as Vec3,
  siARot: [0, 0.35, 0] as Vec3,
  siAScale: 0.92,

  /** Cracked 3D smartphone lying tilted in wet puddle right beside Si A's extended right hand */
  phonePos: [-1.72, 0.022, 2.32] as Vec3,
  phoneRot: [-Math.PI / 2 + 0.06, 0.24, 0.18] as Vec3,

  /** Diegetic Watermark #3: Roadside @raditnex neon sign on right curb, angled toward road & puddles */
  neonSignPos: [8.45, 3.85, -10.5] as Vec3,
  neonSignRot: [0, -0.42, 0] as Vec3,

  /** Background Ambulance arriving from +Z behind the wreckage */
  ambulanceLaneX: 1.95,
  ambulanceStartZ: 42.0,
  ambulanceStopZ: 12.2,
} as const;

/**
 * Deterministic damaged headlight flicker for wrecked Pajero (no Math.random).
 */
export function getPart2HeadlightFlicker(frame: number): number {
  const wave =
    Math.sin(frame * 0.43) * 0.4 +
    Math.sin(frame * 1.17 + 0.8) * 0.35 +
    Math.sin(frame * 2.61 + 2.1) * 0.25;
  if (wave < -0.58) return 0.08;
  if (wave < -0.22) return 0.36;
  return 0.82;
}

/**
 * Deterministic hazard blink (on 22f, off 22f).
 */
export function isPart2HazardOn(frame: number): boolean {
  return Math.floor(frame / 22) % 2 === 0;
}

export interface Part2OutroLyric {
  readonly text: string;
  readonly subtext?: string;
  readonly startFrame: number;
  readonly endFrame: number;
}

export const PART2_OUTRO_LYRICS: readonly Part2OutroLyric[] = [
  {
    text: 'Beri tahu aku cara melupakanmu,',
    startFrame: 3180, // 53.0s
    endFrame: 3345, // 55.75s
  },
  {
    text: 'seperti kau ajarkanku tuk selalu bertahan.',
    subtext: 'For Revenge — Serana',
    startFrame: PART2_BEAT_ANCHORS.outroLyricFrame, // ~55.57s beat-locked
    endFrame: 3560, // fades out cleanly before 60s black
  },
];
