import React from 'react';
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from 'remotion';
import { TIKTOK_SAFE_ZONE } from '../jakarta-hari-ini/LyricsOverlay';
import {
  PART2_BEAT_ANCHORS,
  PART2_OUTRO_LYRICS,
  PART2_TOTAL_FRAMES,
} from './timelinePart2';

/**
 * Clean 9:16 safe-zone outro lyrics & cinematic fade-to-black overlay for Part 2.
 * Contains ZERO 2D watermarks (all @raditnex branding is diegetic inside the 3D world).
 */
export const Part2OutroLyricsOverlay: React.FC = () => {
  const frame = useCurrentFrame();

  // Subtle opening fade-in from dark rain (0..28f)
  const openingBlackOpacity = interpolate(frame, [0, 28], [0.92, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });

  // Final fade to black at 58.0s..60.0s (f3480..f3600)
  const closingBlackOpacity = interpolate(
    frame,
    [PART2_BEAT_ANCHORS.fadeToBlackStartFrame, PART2_TOTAL_FRAMES - 1],
    [0, 1],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.inOut(Easing.cubic),
    },
  );

  // Active outro lyric line (Scene 11)
  const activeLyric = PART2_OUTRO_LYRICS.find(
    (line) => frame >= line.startFrame && frame <= line.endFrame,
  );

  let lyricOpacity = 0;
  let lyricTranslateY = 12;
  if (activeLyric) {
    const fadeIn = interpolate(
      frame,
      [activeLyric.startFrame, activeLyric.startFrame + 24],
      [0, 1],
      {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.out(Easing.cubic),
      },
    );
    const fadeOut = interpolate(
      frame,
      [activeLyric.endFrame - 28, activeLyric.endFrame],
      [1, 0],
      {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.in(Easing.cubic),
      },
    );
    lyricOpacity = Math.min(fadeIn, fadeOut);
    lyricTranslateY = interpolate(
      frame,
      [activeLyric.startFrame, activeLyric.startFrame + 28],
      [14, 0],
      {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.out(Easing.cubic),
      },
    );
  }

  const blackOverlayOpacity = Math.max(openingBlackOpacity, closingBlackOpacity);

  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      {/* Soft cinematic edge vignette */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'radial-gradient(ellipse at 50% 48%, rgba(0,0,0,0) 46%, rgba(2,5,12,0.58) 100%)',
        }}
      />

      {/* Safe-Zone 9:16 Outro Lyrics (Scene 11) */}
      {activeLyric && lyricOpacity > 0.005 ? (
        <div
          style={{
            position: 'absolute',
            left: TIKTOK_SAFE_ZONE.leftPx,
            right: TIKTOK_SAFE_ZONE.rightPx,
            bottom: TIKTOK_SAFE_ZONE.lowerBottomPx + 40,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
            opacity: lyricOpacity,
            transform: `translateY(${lyricTranslateY}px)`,
          }}
        >
          <div
            style={{
              fontFamily:
                '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif',
              fontSize: 42,
              fontWeight: 600,
              lineHeight: 1.32,
              letterSpacing: '0.015em',
              color: '#f3f7ff',
              textShadow:
                '0 4px 24px rgba(0, 0, 0, 0.85), 0 1px 4px rgba(0, 0, 0, 0.9)',
            }}
          >
            {activeLyric.text}
          </div>
          {activeLyric.subtext ? (
            <div
              style={{
                marginTop: 18,
                fontFamily:
                  '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif',
                fontSize: 22,
                fontWeight: 400,
                letterSpacing: '0.16em',
                textTransform: 'uppercase',
                color: 'rgba(198, 220, 255, 0.78)',
                textShadow: '0 2px 12px rgba(0, 0, 0, 0.85)',
              }}
            >
              {activeLyric.subtext}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Opening & Closing Fade to Black */}
      {blackOverlayOpacity > 0.001 ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: '#020408',
            opacity: blackOverlayOpacity,
          }}
        />
      ) : null}
    </AbsoluteFill>
  );
};
