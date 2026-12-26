import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import {
  Bloom,
  BrightnessContrast,
  ChromaticAberration,
  DepthOfField,
  EffectComposer,
  HueSaturation,
  N8AO,
  Noise,
  Vignette,
} from '@react-three/postprocessing';
import { BlendFunction } from 'postprocessing';
import { Easing, interpolate, useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import type { RenderQualityConfig } from './renderQuality';
import { ACT3_CRASH, getAct } from './timeline';
import type { CameraPose } from './types';

export interface PostProcessingPipelineProps {
  /** Active deterministic camera pose used to compute dynamic DepthOfField focus distance. */
  readonly cameraPose: CameraPose;
  /** Resolved quality config ('preview' vs 'ultra'). */
  readonly quality: RenderQualityConfig;
}

interface EffectRefs {
  readonly dofTarget: THREE.Vector3;
  readonly caOffset: THREE.Vector2;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly composerRef: React.MutableRefObject<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly dofRef: React.MutableRefObject<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly vignetteRef: React.MutableRefObject<any>;
}

/**
 * Memoized static <EffectComposer> tree — mounts ONCE per render session and NEVER
 * re-renders on frame ticks so EffectComposer.useLayoutEffect never tears down &
 * re-adds passes across 4,920 frames.
 */
const StaticEffectComposer: React.FC<{
  readonly quality: RenderQualityConfig;
  readonly refs: EffectRefs;
}> = React.memo(({ quality, refs }) => {
  return (
    <EffectComposer
      ref={refs.composerRef}
      multisampling={quality.postMultisampling}
    >
      <Bloom
        mipmapBlur
        luminanceThreshold={0.95}
        luminanceSmoothing={0.22}
        intensity={0.95}
      />
      <ChromaticAberration
        blendFunction={BlendFunction.NORMAL}
        offset={refs.caOffset}
        radialModulation
        modulationOffset={0.35}
      />
      <Noise premultiply blendFunction={BlendFunction.SOFT_LIGHT} opacity={0.035} />
      <HueSaturation saturation={0.08} hue={0} />
      <BrightnessContrast brightness={-0.015} contrast={0.06} />
      <Vignette ref={refs.vignetteRef} eskil={false} offset={0.2} darkness={0.54} />
    </EffectComposer>
  );
});

StaticEffectComposer.displayName = 'StaticEffectComposer';

/**
 * Octane/UE5-grade HDR linear post-processing pipeline for Remotion 60 fps rendering.
 * Mutates effect uniforms imperatively per frame via refs so <EffectComposer> mounts once
 * and renders all 4,920 frames deterministically with zero pass teardown or VRAM leaks.
 */
export const PostProcessingPipeline: React.FC<PostProcessingPipelineProps> = ({
  cameraPose,
  quality,
}) => {
  const frame = useCurrentFrame();
  const gl = useThree((state) => state.gl);
  const act = getAct(frame);

  const composerRef = useRef<any>(null);
  const dofRef = useRef<any>(null);
  const vignetteRef = useRef<any>(null);
  const invalidate = useThree((state) => state.invalidate);
  const advance = useThree((state) => state.advance);

  const refs = useMemo<EffectRefs>(
    () => ({
      dofTarget: new THREE.Vector3(0, 1, -4),
      caOffset: new THREE.Vector2(0.00022, 0.00015),
      composerRef,
      dofRef,
      vignetteRef,
    }),
    [],
  );

  // Guard against transient WebGL context loss (prevents postprocessing's getContextAttributes().alpha crash)
  const webglCtx = gl.getContext();
  const isContextHealthy = Boolean(
    webglCtx && !webglCtx.isContextLost() && webglCtx.getContextAttributes(),
  );

  // Imperatively update per-frame effect uniforms with ZERO EffectComposer re-mounts
  useLayoutEffect(() => {
    refs.dofTarget.set(
      cameraPose.target[0],
      cameraPose.target[1],
      cameraPose.target[2],
    );

    const isAct1CloseUp =
      act === 'act1' &&
      cameraPose.shotId !== 'act1-establishing-traffic' &&
      cameraPose.shotId !== 'act1-pajero-approach' &&
      cameraPose.shotId !== 'act1-red-to-green-launch';
    const isAct3Hero = act === 'act3';
    const bokehScale = isAct1CloseUp
      ? 1.4
      : isAct3Hero
        ? 1.6
        : act === 'act2'
          ? 0.45
          : 0;

    if (dofRef.current) {
      dofRef.current.bokehScale = bokehScale;
    }

    const impactDist = frame - ACT3_CRASH.IMPACT_FRAME;
    const impactSpike =
      impactDist >= 0 && impactDist <= 38
        ? interpolate(impactDist, [0, 5, 38], [0.0048, 0.0034, 0], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
            easing: Easing.out(Easing.cubic),
          })
        : 0;
    const baseCA = act === 'act2' ? 0.00045 : 0.00022;
    refs.caOffset.set(baseCA + impactSpike, baseCA * 0.7 + impactSpike * 0.65);

    if (vignetteRef.current) {
      vignetteRef.current.darkness = act === 'act4' ? 0.62 : 0.54;
    }
  }, [frame, act, cameraPose.target, cameraPose.shotId, refs]);

  // Explicitly advance & render EffectComposer after all frame scene/camera useLayoutEffects settle
  // so @remotion/three never freezes on frame 0 during multi-frame MP4 rendering.
  useEffect(() => {
    if (!quality.enablePostProcessing || !isContextHealthy) return;
    invalidate();
    advance(frame / 60);
    if (composerRef.current) {
      composerRef.current.render(1 / 60);
    }
  }, [frame, quality.enablePostProcessing, isContextHealthy, invalidate, advance]);

  if (!quality.enablePostProcessing || !isContextHealthy) {
    return null;
  }

  return <StaticEffectComposer quality={quality} refs={refs} />;
};
