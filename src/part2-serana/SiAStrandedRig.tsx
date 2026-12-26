import React, { useMemo } from 'react';
import { Easing, useCurrentFrame } from 'remotion';
import { MinecraftCharacter } from '../jakarta-hari-ini/MinecraftCharacter';
import type { Vec3 } from '../jakarta-hari-ini/types';
import { PART2_FPS, PART2_LAYOUT } from './timelinePart2';

// Scene 8 emotional micro-twitch window (37.8s–40.4s @ 60fps)
const TWITCH_START_FRAME = 2268; // 37.8s
const TWITCH_PEAK_FRAME = 2324; // 38.73s
const TWITCH_QUIVER_FRAME = 2362; // 39.37s
const TWITCH_END_FRAME = 2424; // 40.4s

const EASE_REACH = Easing.bezier(0.22, 0.95, 0.32, 1.0);
const EASE_LIMP = Easing.bezier(0.38, 0.0, 0.2, 1.0);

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

/**
 * Evaluates a weak, asymmetric emotional twitch envelope [0..1] with a brief
 * secondary tremor before going completely limp.
 */
function evalTwitchEnvelope(frame: number, lagFrames: number): number {
  const f = frame - lagFrames;
  if (f <= TWITCH_START_FRAME || f >= TWITCH_END_FRAME) return 0;

  // Primary weak reach-out twitch
  const rise = easedWindow(f, TWITCH_START_FRAME, TWITCH_PEAK_FRAME, EASE_REACH);
  const drop = easedWindow(f, TWITCH_PEAK_FRAME, TWITCH_END_FRAME, EASE_LIMP);
  const primary = rise * (1 - drop);

  // Faint involuntary finger/wrist tremor mid-release
  const quiverIn = easedWindow(f, TWITCH_PEAK_FRAME + 8, TWITCH_QUIVER_FRAME, EASE_REACH);
  const quiverOut = easedWindow(f, TWITCH_QUIVER_FRAME, TWITCH_END_FRAME - 14, EASE_LIMP);
  const quiver = quiverIn * (1 - quiverOut) * 0.28;

  return Math.min(1, primary + quiver);
}

export interface SiAStrandedRigProps {
  /** World position [x, y, z] on the wet asphalt. Defaults to PART2_LAYOUT.siAPos. */
  readonly position?: Vec3;
  /** World Euler rotation [x, y, z] in radians. Defaults to PART2_LAYOUT.siARot. */
  readonly rotation?: Vec3;
  /** Uniform character scale. Defaults to PART2_LAYOUT.siAScale. */
  readonly scale?: number;
}

/**
 * Si A (Pengemudi Pajero.png) lying stranded face-up on wet asphalt in Part 2.
 * - Organic non-linear shallow breathing wave in torso & shoulders
 * - Head turned slightly right (-Y) toward the cracked smartphone
 * - Right arm extended outward toward PART2_LAYOUT.phonePos
 * - Scene 8 (37.8s–40.4s) weak emotional micro-twitch with 3-frame overlapping action
 *   across right arm -> torso -> head before relaxing completely limp as the screen goes dark
 */
export const SiAStrandedRig: React.FC<SiAStrandedRigProps> = ({
  position = PART2_LAYOUT.siAPos,
  rotation = PART2_LAYOUT.siARot,
  scale = PART2_LAYOUT.siAScale,
}) => {
  const frame = useCurrentFrame();
  const timeSec = frame / PART2_FPS;

  const pose = useMemo(() => {
    // Slow, shallow organic breathing (asymmetric non-linear wave, ~0.23 Hz)
    const rawPhase = 0.5 - 0.5 * Math.cos(timeSec * Math.PI * 0.46);
    const breathWave = Math.pow(rawPhase, 1.65);

    // 3-frame overlapping action chain during Scene 8 micro-twitch:
    // Right arm leads (lag 0) -> torso follows (+3f) -> head follows (+6f)
    const armTwitch = evalTwitchEnvelope(frame, 0);
    const torsoTwitch = evalTwitchEnvelope(frame, 3);
    const headTwitch = evalTwitchEnvelope(frame, 6);

    // After the twitch fades (f > 2390), limbs settle slightly heavier/limper onto asphalt
    const postLimp = easedWindow(frame, 2380, 2450, EASE_LIMP);

    // Head turned slightly right (-Y) facing the cracked smartphone at PART2_LAYOUT.phonePos
    const headRot: Vec3 = [
      -0.08 + breathWave * 0.014 - 0.055 * headTwitch + 0.025 * postLimp,
      -0.46 - 0.095 * headTwitch + 0.03 * postLimp,
      -0.11 - 0.045 * headTwitch + 0.02 * postLimp,
    ];

    // Shallow chest heave + faint shoulder roll following the right-arm twitch
    const torsoRot: Vec3 = [
      breathWave * 0.024 + 0.018 * torsoTwitch,
      -0.04 * torsoTwitch,
      0.03 + breathWave * 0.008 - 0.035 * torsoTwitch,
    ];

    // Right arm (+X) extended clearly toward the cracked phone so fingers/hand are visible in Scene 7-8 frame
    const rightArmRot: Vec3 = [
      0.16 + 0.32 * armTwitch - 0.04 * postLimp,
      -0.06 - 0.16 * armTwitch,
      1.26 + 0.18 * armTwitch - 0.04 * postLimp + breathWave * 0.012,
    ];

    // Left arm (-X) resting limp on wet asphalt with faint breathing transfer
    const leftArmRot: Vec3 = [
      0.12 + breathWave * 0.01,
      0.06,
      -0.74 - breathWave * 0.01,
    ];

    return {
      headRot,
      torsoRot,
      rightArmRot,
      leftArmRot,
    };
  }, [frame, timeSec]);

  // Subtle cool moonlight/rain rim light keeping Si A's silhouette readable after phone dims (00:40-00:42)
  const rimIntensity =
    frame >= 2200 && frame <= 2700 ? 0.62 : 0.28;

  return (
    <group name="part2-sia-stranded-rig">
      <MinecraftCharacter
        characterId="pajeroDriver"
        preset="stranded-prone"
        position={position}
        rotation={rotation}
        scale={scale}
        headRot={pose.headRot}
        torsoRot={pose.torsoRot}
        rightArmRot={pose.rightArmRot}
        leftArmRot={pose.leftArmRot}
        expression="unconscious"
        expressionOpacity={1}
      />
      <pointLight
        position={[position[0] - 0.55, 1.15, position[2] + 0.65]}
        color="#9bc4f0"
        intensity={rimIntensity}
        distance={4.5}
        decay={1.6}
      />
    </group>
  );
};
