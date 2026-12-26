import React from 'react';
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {
  ACT1_PHASES,
  ACT3_CRASH,
  ACT4_LYRICS,
  ACTS,
  getAct,
  getImpactFlashIntensity,
} from './timeline';
import { getLightningFlash } from './NightLighting';
import type { LyricLine } from './types';

export interface LyricsOverlayProps {
  /** Override lyric cues; defaults to ACT4_LYRICS from timeline.ts. */
  readonly lyrics?: readonly LyricLine[];
  /** Frame when the thin divider and track credit appear (default ACTS.ACT4.start + 370). */
  readonly creditStartFrame?: number;
}

export interface ImpactFlashOverlayProps {
  /** Edge vignette strength in [0, 1] (default 0.52). Keeps center unobstructed. */
  readonly vignetteStrength?: number;
  /** Toggle the 4-frame Act 3 collision flash at impact (default true). */
  readonly enableImpactFlash?: boolean;
  /** Active speed-streak factor [0..1+] from Act 2 for kinetic edge speed lines. */
  readonly speedStreaks?: number;
  /** Current camera shotId for targeted anamorphic headlight lens flares. */
  readonly shotId?: string;
}

/**
 * TikTok 9:16 (1080x1920) safe-zone bounds used by LyricsOverlay:
 * - left: 110px, right: 140px (clears TikTok right-side action column while
 *   keeping the editorial lyric block cleanly centered in the 9:16 frame)
 * - upper-center band: top 256px (clears top Following/For You chrome and sits
 *   cleanly above frame center where Si A lies during the Act 4 crane pull-back)
 * - lower-safe band: bottom 420px (clears TikTok bottom caption/audio bar)
 */
export const TIKTOK_SAFE_ZONE = {
  leftPx: 110,
  rightPx: 140,
  upperTopPx: 256,
  lowerBottomPx: 420,
} as const;

const SERIF_DISPLAY_FONT =
  '"Cormorant Garamond", "Playfair Display", Georgia, "Times New Roman", serif';
const CREDIT_SANS_FONT =
  '"Segoe UI", "Helvetica Neue", Arial, sans-serif';

const FADE_IN_FRAMES = 18;
const FADE_OUT_FRAMES = 16;

function renderLyricLine(
  line: LyricLine,
  frame: number,
  fps: number,
  extraStyle?: React.CSSProperties,
): React.ReactNode {
  if (frame < line.startFrame || frame >= line.endFrame) {
    return null;
  }

  const duration = Math.max(1, line.endFrame - line.startFrame);
  const local = frame - line.startFrame;
  const remaining = line.endFrame - frame;

  const enterSpring = spring({
    frame: local,
    fps,
    config: { damping: 22, stiffness: 90, mass: 1 },
  });

  const opacityIn = interpolate(local, [0, FADE_IN_FRAMES], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });

  const opacityOut = interpolate(remaining, [0, FADE_OUT_FRAMES], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.in(Easing.cubic),
  });

  const opacity = opacityIn * opacityOut;
  const enterTranslateY = interpolate(enterSpring, [0, 1], [12, 0]);
  const exitTranslateY = interpolate(remaining, [0, FADE_OUT_FRAMES], [-6, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.in(Easing.quad),
  });

  const letterSpacingEm = interpolate(local, [0, duration], [0.015, 0.048], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.quad),
  });

  const isLongLine = line.text.length > 24;

  return (
    <div
      key={line.id}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        width: '100%',
        opacity,
        transform: `translate3d(0, ${(enterTranslateY + exitTranslateY).toFixed(2)}px, 0)`,
        ...extraStyle,
      }}
    >
      <p
        style={{
          margin: 0,
          fontFamily: SERIF_DISPLAY_FONT,
          fontSize: isLongLine ? 50 : 56,
          fontWeight: 500,
          lineHeight: 1.24,
          letterSpacing: `${letterSpacingEm.toFixed(4)}em`,
          color: '#f4f7fb',
          textAlign: 'center',
          whiteSpace: 'nowrap',
          textShadow:
            '0 2px 18px rgba(3, 6, 14, 0.92), 0 0 28px rgba(186, 212, 248, 0.22)',
          maxWidth: '100%',
        }}
      >
        {line.text}
      </p>
      {line.subtext ? (
        <p
          style={{
            margin: '14px 0 0 0',
            fontFamily: CREDIT_SANS_FONT,
            fontSize: 22,
            fontWeight: 400,
            lineHeight: 1.4,
            letterSpacing: '0.06em',
            color: 'rgba(220, 232, 250, 0.78)',
            textAlign: 'center',
            textShadow: '0 2px 12px rgba(3, 6, 14, 0.88)',
          }}
        >
          {line.subtext}
        </p>
      ) : null}
    </div>
  );
}

export const LyricsOverlay: React.FC<LyricsOverlayProps> = ({
  lyrics = ACT4_LYRICS,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (frame < ACTS.ACT4.start) {
    return null;
  }

  const act4Local = frame - ACTS.ACT4.start;
  const act4Remaining = ACTS.ACT4.end - frame;

  // Soft top atmospheric scrim fades in gently with Act 4 to guarantee contrast over wet asphalt & lights.
  const scrimIn = interpolate(act4Local, [0, 28], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });
  const scrimOut = interpolate(act4Remaining, [0, 18], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.in(Easing.quad),
  });
  const scrimOpacity = scrimIn * scrimOut;

  return (
    <AbsoluteFill
      style={{
        pointerEvents: 'none',
        userSelect: 'none',
      }}
    >
      {/* Subtle top atmospheric scrim for consistent WCAG contrast against moving headlights */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 600,
          opacity: scrimOpacity,
          background:
            'linear-gradient(180deg, rgba(4, 8, 16, 0.58) 0%, rgba(4, 8, 16, 0.30) 56%, rgba(4, 8, 16, 0) 100%)',
        }}
      />

      {/* Upper-center TikTok safe-zone editorial stack (lyrics + final credit, zero overlap) */}
      <div
        style={{
          position: 'absolute',
          top: TIKTOK_SAFE_ZONE.upperTopPx,
          left: TIKTOK_SAFE_ZONE.leftPx,
          right: TIKTOK_SAFE_ZONE.rightPx,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
        }}
      >
        <div
          style={{
            position: 'relative',
            width: '100%',
            minHeight: 136,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'flex-start',
          }}
        >
          {lyrics
            .filter((line) => line.placement !== 'lower-safe')
            .map((line) => renderLyricLine(line, frame, fps))}
        </div>
      </div>

      {/* Optional lower-safe band for any LyricLine configured with placement="lower-safe" */}
      {lyrics
        .filter((line) => line.placement === 'lower-safe')
        .map((line) =>
          renderLyricLine(line, frame, fps, {
            position: 'absolute',
            left: TIKTOK_SAFE_ZONE.leftPx,
            right: TIKTOK_SAFE_ZONE.rightPx,
            bottom: TIKTOK_SAFE_ZONE.lowerBottomPx,
          }),
        )}
    </AbsoluteFill>
  );
};

const LENS_BOKEH_DROPS: readonly {
  readonly leftPct: number;
  readonly topPct: number;
  readonly sizePx: number;
  readonly phase: number;
}[] = [
  { leftPct: 6, topPct: 12, sizePx: 26, phase: 0.2 },
  { leftPct: 12, topPct: 24, sizePx: 16, phase: 1.4 },
  { leftPct: 89, topPct: 14, sizePx: 30, phase: 2.1 },
  { leftPct: 93, topPct: 31, sizePx: 18, phase: 0.8 },
  { leftPct: 5, topPct: 48, sizePx: 22, phase: 3.0 },
  { leftPct: 94, topPct: 56, sizePx: 24, phase: 1.9 },
  { leftPct: 8, topPct: 74, sizePx: 28, phase: 2.7 },
  { leftPct: 14, topPct: 86, sizePx: 18, phase: 0.5 },
  { leftPct: 90, topPct: 78, sizePx: 32, phase: 1.1 },
  { leftPct: 84, topPct: 90, sizePx: 20, phase: 2.5 },
  { leftPct: 24, topPct: 6, sizePx: 18, phase: 1.7 },
  { leftPct: 76, topPct: 8, sizePx: 22, phase: 0.4 },
];

const ANAMORPHIC_FLARE_SHOTS = new Set([
  'act2-low-front-34',
  'act2-bumper-skim-loom',
  'act2-buildup-front-hero',
  'act2-truck-flash-cut',
  'act2-dynamic-orbit-whip',
]);

export const ImpactFlashOverlay: React.FC<ImpactFlashOverlayProps> = ({
  vignetteStrength = 0.52,
  enableImpactFlash = true,
  speedStreaks = 0,
  shotId,
}) => {
  const frame = useCurrentFrame();
  const act = getAct(frame);
  const flashIntensity = enableImpactFlash ? getImpactFlashIntensity(frame) : 0;
  const lightning = getLightningFlash(frame);
  const clampedVignette = Math.max(0, Math.min(1, vignetteStrength));

  // Blender-style expanding shockwave & chromatic edge split right after Act 3 impact
  const dtImpact = frame - ACT3_CRASH.IMPACT_FRAME;
  const shockActive = dtImpact >= 0 && dtImpact <= 42;
  const shockP = shockActive ? dtImpact / 42 : 0;
  const shockScale = 0.18 + Math.pow(shockP, 0.55) * 2.1;
  const shockOpacity = shockActive ? Math.pow(1 - shockP, 1.8) * 0.72 : 0;

  // Anamorphic horizontal lens flare intensity (headlight-facing Act 2 shots + Act 3 impact)
  const flareBase =
    shotId && ANAMORPHIC_FLARE_SHOTS.has(shotId)
      ? 0.28 + 0.1 * Math.sin(frame * 0.17)
      : act === 'act3' && dtImpact < 90
        ? Math.max(0, 0.55 * (1 - dtImpact / 90))
        : 0;
  const flareIntensity = Math.min(1, flareBase + flashIntensity * 0.85);

  // Subtle scene-matched bokeh droplet tint along outer edges of the camera lens
  const bokehTint =
    act === 'act1'
      ? 'rgba(255, 118, 108, 0.22)'
      : act === 'act2'
        ? 'rgba(130, 198, 255, 0.20)'
        : act === 'act3'
          ? 'rgba(255, 178, 96, 0.26)'
          : 'rgba(148, 192, 245, 0.16)';

  const speedOverlayOpacity =
    act === 'act2' && speedStreaks > 0.35
      ? Math.min(0.42, (speedStreaks - 0.35) * 0.48)
      : 0;

  // Dynamic cinema letterbox bars breathing smoothly on peak emotional/action moments
  const inShockPeak =
    frame >= ACT1_PHASES.GIRLFRIEND_SHOCK.start &&
    frame < ACT1_PHASES.GREEN_LIGHT_LAUNCH.start;
  const inTruckFlash = shotId === 'act2-truck-flash-cut';
  const inAct3SlowMo = act === 'act3';
  let letterboxPx = 0;
  if (inAct3SlowMo) {
    const enter = Math.min(1, (frame - ACTS.ACT3.start) / 14);
    const exit = Math.min(1, (ACTS.ACT3.end - frame) / 28);
    letterboxPx = 88 * Math.min(enter, exit);
  } else if (inShockPeak) {
    const enter = Math.min(1, (frame - ACT1_PHASES.GIRLFRIEND_SHOCK.start) / 18);
    const exit = Math.min(1, (ACT1_PHASES.GREEN_LIGHT_LAUNCH.start - frame) / 10);
    letterboxPx = 56 * Math.min(enter, exit);
  } else if (inTruckFlash) {
    letterboxPx = 68;
  }

  // Brief RGB chromatic rim split pulse right at impact (frames 2820..2834)
  const chromaSplit =
    dtImpact >= 0 && dtImpact < 16 ? Math.pow(1 - dtImpact / 16, 1.5) : 0;

  return (
    <AbsoluteFill
      style={{
        pointerEvents: 'none',
        userSelect: 'none',
        overflow: 'hidden',
      }}
    >
      {/* Subtle Blender Filmic/AgX teal-and-amber night color grade & depth bloom */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(180deg, rgba(16, 36, 74, 0.12) 0%, rgba(0, 0, 0, 0) 45%, rgba(36, 22, 12, 0.10) 100%)',
          mixBlendMode: 'screen',
        }}
      />

      {/* Ultra-fine organic 35mm cinema micro-grain eliminating sterile CG smoothness */}
      <div
        style={{
          position: 'absolute',
          inset: '-8%',
          opacity: 0.042,
          transform: `translate3d(${((frame * 37) % 19) - 9}px, ${((frame * 53) % 19) - 9}px, 0)`,
          backgroundImage:
            'repeating-radial-gradient(circle at 17% 32%, rgba(255,255,255,0.65) 0 1px, transparent 1px 4px), repeating-radial-gradient(circle at 83% 68%, rgba(180,210,255,0.5) 0 1px, transparent 1px 5px)',
          backgroundSize: '12px 12px, 16px 16px',
          mixBlendMode: 'overlay',
        }}
      />

      {/* Thunderstorm sky bloom pulse synchronized with NightLighting lightning bolts */}
      {lightning > 0.02 ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: `radial-gradient(ellipse 90% 55% at 50% 8%, rgba(168, 212, 255, ${(lightning * 0.36).toFixed(3)}) 0%, rgba(92, 148, 232, ${(lightning * 0.12).toFixed(3)}) 45%, rgba(0, 0, 0, 0) 80%)`,
            mixBlendMode: 'screen',
          }}
        />
      ) : null}

      {/* Kinetic edge speed-lines during high-speed Act 2 driving */}
      {speedOverlayOpacity > 0.01 ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            opacity: speedOverlayOpacity,
            background: `repeating-conic-gradient(from ${(frame * 0.7) % 360}deg at 50% 50%, rgba(190, 224, 255, 0.22) 0deg 0.55deg, rgba(0, 0, 0, 0) 0.55deg 9.5deg)`,
            WebkitMaskImage:
              'radial-gradient(ellipse 56% 52% at 50% 50%, rgba(0,0,0,0) 58%, rgba(0,0,0,1) 100%)',
            maskImage:
              'radial-gradient(ellipse 56% 52% at 50% 50%, rgba(0,0,0,0) 58%, rgba(0,0,0,1) 100%)',
            mixBlendMode: 'screen',
          }}
        />
      ) : null}

      {/* Anamorphic horizontal cinema lens flare streak */}
      {flareIntensity > 0.02 ? (
        <div
          style={{
            position: 'absolute',
            left: '-10%',
            right: '-10%',
            top: act === 'act3' ? '49%' : '54%',
            height: 110,
            transform: 'translateY(-50%)',
            opacity: flareIntensity,
            background:
              act === 'act3'
                ? 'radial-gradient(ellipse 52% 24% at 50% 50%, rgba(255, 226, 178, 0.92) 0%, rgba(255, 164, 72, 0.42) 38%, rgba(110, 175, 255, 0.16) 72%, rgba(0, 0, 0, 0) 100%)'
                : 'radial-gradient(ellipse 54% 18% at 50% 50%, rgba(210, 236, 255, 0.85) 0%, rgba(92, 168, 255, 0.34) 44%, rgba(255, 192, 118, 0.12) 74%, rgba(0, 0, 0, 0) 100%)',
            mixBlendMode: 'screen',
          }}
        />
      ) : null}

      {/* Out-of-focus rain-on-lens bokeh droplets around outer perimeter (center stays 100% clear) */}
      {LENS_BOKEH_DROPS.map((drop, i) => {
        const shimmer = 0.65 + 0.35 * Math.sin(frame * 0.06 + drop.phase);
        const driftY = ((frame * 0.025 + drop.phase * 8) % 6);
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: `${drop.leftPct}%`,
              top: `${drop.topPct + driftY * 0.35}%`,
              width: drop.sizePx,
              height: drop.sizePx,
              borderRadius: '50%',
              opacity: shimmer * 0.55,
              background: `radial-gradient(circle at 35% 32%, rgba(240, 248, 255, 0.45) 0%, ${bokehTint} 55%, rgba(0, 0, 0, 0) 100%)`,
              boxShadow: `inset 0 0 6px rgba(255, 255, 255, 0.28)`,
              mixBlendMode: 'screen',
            }}
          />
        );
      })}

      {/* Blender-style radial collision shockwave ring + chromatic pulse at Act 3 impact */}
      {shockActive && shockOpacity > 0.01 ? (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            width: 560,
            height: 560,
            marginLeft: -280,
            marginTop: -280,
            borderRadius: '50%',
            transform: `scale(${shockScale.toFixed(3)})`,
            opacity: shockOpacity,
            border: '4px solid rgba(255, 224, 180, 0.72)',
            boxShadow:
              '0 0 36px rgba(255, 146, 56, 0.62), inset 0 0 28px rgba(102, 188, 255, 0.45)',
            mixBlendMode: 'screen',
          }}
        />
      ) : null}

      {/* Subtle dark atmospheric edge vignette across all acts; center stays unobstructed */}
      {clampedVignette > 0 ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: `radial-gradient(ellipse 76% 68% at 50% 50%, rgba(3, 6, 13, 0) 52%, rgba(3, 6, 13, ${(clampedVignette * 0.48).toFixed(3)}) 82%, rgba(3, 6, 13, ${clampedVignette.toFixed(3)}) 100%)`,
          }}
        />
      ) : null}

      {/* Crisp 4-frame white/warm-amber collision flash at Act 3 impact */}
      {flashIntensity > 0 ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: `rgba(255, 232, 196, ${(flashIntensity * 0.86).toFixed(3)})`,
            backgroundImage: `radial-gradient(circle at 50% 52%, rgba(255, 252, 245, ${(flashIntensity * 0.95).toFixed(3)}) 0%, rgba(255, 218, 168, ${(flashIntensity * 0.62).toFixed(3)}) 52%, rgba(255, 184, 112, ${(flashIntensity * 0.24).toFixed(3)}) 100%)`,
            mixBlendMode: 'screen',
          }}
        />
      ) : null}

      {/* Brief RGB chromatic edge split pulse right at collision */}
      {chromaSplit > 0.01 ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            opacity: chromaSplit * 0.72,
            boxShadow: `inset ${(chromaSplit * 18).toFixed(1)}px 0 38px rgba(255, 42, 64, 0.55), inset -${(chromaSplit * 18).toFixed(1)}px 0 38px rgba(42, 186, 255, 0.55)`,
            mixBlendMode: 'screen',
          }}
        />
      ) : null}

      {/* Dynamic cinema letterbox mattes framing peak tension & Act 3 bullet-time */}
      {letterboxPx > 0.5 ? (
        <>
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              height: letterboxPx,
              backgroundColor: '#020409',
            }}
          />
          <div
            style={{
              position: 'absolute',
              bottom: 0,
              left: 0,
              right: 0,
              height: letterboxPx,
              backgroundColor: '#020409',
            }}
          />
        </>
      ) : null}
    </AbsoluteFill>
  );
};
