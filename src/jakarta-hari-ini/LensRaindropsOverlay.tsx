import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { seededRange } from './prng';

export interface LensRaindropsOverlayProps {
  /** Toggle visibility based on RenderQualityConfig.enableLensDroplets. */
  readonly enabled?: boolean;
  /** Overall opacity intensity [0..1] (default 0.85). */
  readonly intensity?: number;
}

interface LensDropSeed {
  readonly xPct: number;
  readonly yStartPct: number;
  readonly radiusPx: number;
  readonly slideSpeed: number;
  readonly wobbleFreq: number;
  readonly wobbleAmp: number;
  readonly hasTrail: boolean;
  readonly trailLenPx: number;
  readonly opacity: number;
}

// 22 deterministic peripheral camera-lens raindrops (kept away from dead-center focal zone)
const LENS_DROPS: readonly LensDropSeed[] = Array.from({ length: 22 }, (_, i) => {
  // Bias droplets toward outer left/right/top/bottom third of the 9:16 lens
  const edgeSide = i % 4;
  const xPct =
    edgeSide === 0
      ? seededRange('ld-x', 3, 24, i)
      : edgeSide === 1
        ? seededRange('ld-x', 76, 96, i)
        : seededRange('ld-x', 14, 86, i);
  const yStartPct =
    edgeSide === 2
      ? seededRange('ld-y', 4, 22, i)
      : edgeSide === 3
        ? seededRange('ld-y', 74, 94, i)
        : seededRange('ld-y', 8, 92, i);
  const isSlider = i % 3 === 0;
  return {
    xPct,
    yStartPct,
    radiusPx: seededRange('ld-r', 5.5, 16.5, i),
    slideSpeed: isSlider ? seededRange('ld-sp', 0.035, 0.085, i) : 0,
    wobbleFreq: seededRange('ld-wf', 0.025, 0.06, i),
    wobbleAmp: seededRange('ld-wa', 0.25, 0.9, i),
    hasTrail: isSlider,
    trailLenPx: isSlider ? seededRange('ld-tl', 55, 135, i) : 0,
    opacity: seededRange('ld-op', 0.26, 0.56, i),
  };
});

/**
 * Deterministic physical camera-lens raindrops & descending water-trail refraction overlay.
 * Uses CSS backdrop-filter bokeh + specular rim highlights driven purely by useCurrentFrame().
 */
export const LensRaindropsOverlay: React.FC<LensRaindropsOverlayProps> = ({
  enabled = true,
  intensity = 0.85,
}) => {
  const frame = useCurrentFrame();
  if (!enabled || intensity <= 0.01) {
    return null;
  }

  return (
    <AbsoluteFill
      style={{
        pointerEvents: 'none',
        overflow: 'hidden',
        opacity: intensity,
      }}
    >
      {LENS_DROPS.map((d, idx) => {
        const yPct = (d.yStartPct + frame * d.slideSpeed) % 106;
        const xWobble =
          d.slideSpeed > 0
            ? Math.sin(frame * d.wobbleFreq + idx * 1.7) * d.wobbleAmp
            : 0;
        const xPct = d.xPct + xWobble;
        const w = d.radiusPx * 1.9;
        const h = d.radiusPx * (d.hasTrail ? 2.45 : 2.05);

        return (
          <React.Fragment key={idx}>
            {/* Subtle wet gravity trail streak behind sliding droplets */}
            {d.hasTrail && (
              <div
                style={{
                  position: 'absolute',
                  left: `${xPct.toFixed(2)}%`,
                  top: `${yPct.toFixed(2)}%`,
                  width: Math.max(2, d.radiusPx * 0.34),
                  height: d.trailLenPx,
                  transform: `translate(-50%, ${-d.trailLenPx + d.radiusPx * 0.4}px)`,
                  borderRadius: 999,
                  background:
                    'linear-gradient(to top, rgba(210, 232, 255, 0.28), rgba(180, 212, 255, 0.04) 70%, rgba(180, 212, 255, 0))',
                  filter: 'blur(0.8px)',
                }}
              />
            )}

            {/* Refractive out-of-focus water bead on glass lens (zero backdropFilter GPU compositor leak) */}
            <div
              style={{
                position: 'absolute',
                left: `${xPct.toFixed(2)}%`,
                top: `${yPct.toFixed(2)}%`,
                width: w,
                height: h,
                transform: 'translate(-50%, -50%)',
                borderRadius: '48% 52% 50% 50% / 56% 56% 44% 44%',
                background:
                  'radial-gradient(circle at 34% 28%, rgba(255, 255, 255, 0.52) 0%, rgba(190, 224, 255, 0.22) 38%, rgba(16, 30, 56, 0.14) 76%, rgba(220, 238, 255, 0.38) 100%)',
                boxShadow:
                  'inset 0 -1.5px 3px rgba(215, 236, 255, 0.48), inset 0 1px 2px rgba(8, 16, 32, 0.35), 0 2px 6px rgba(2, 6, 14, 0.28)',
                opacity: d.opacity,
              }}
            />
          </React.Fragment>
        );
      })}
    </AbsoluteFill>
  );
};
