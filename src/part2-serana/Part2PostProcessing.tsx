import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import {
  Bloom,
  DepthOfField,
  EffectComposer,
  N8AO,
  Noise,
  Vignette,
} from '@react-three/postprocessing';
import { BlendFunction } from 'postprocessing';
import { useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import type { RenderQualityConfig } from '../jakarta-hari-ini/renderQuality';
import type { Part2CameraState } from './OneTakeCameraRig';
import { PART2_FPS } from './timelinePart2';

export interface Part2PostProcessingProps {
  /** Active deterministic Part 2 camera state for dynamic DepthOfField rack focus. */
  readonly cameraState: Part2CameraState;
  /** Resolved render quality config ('preview' vs 'ultra'). */
  readonly quality: RenderQualityConfig;
  /** Toggle EffectComposer (typically `quality.mode === 'ultra'`). */
  readonly enablePostProcessing?: boolean;
}

interface Part2EffectRefs {
  readonly dofTarget: THREE.Vector3;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly composerRef: React.MutableRefObject<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly dofRef: React.MutableRefObject<any>;
}

/**
 * Memoized static <EffectComposer> tree — mounts ONCE per render session and NEVER
 * re-renders on frame ticks so EffectComposer.useLayoutEffect never tears down &
 * re-adds passes across 3,600 frames.
 */
const StaticEffectComposer: React.FC<{
  readonly quality: RenderQualityConfig;
  readonly refs: Part2EffectRefs;
}> = React.memo(({ quality, refs }) => {
  if (quality.mode === 'ultra') {
    return (
      <EffectComposer
        ref={refs.composerRef}
        multisampling={quality.postMultisampling}
      >
        <N8AO halfRes aoRadius={0.75} intensity={0.95} />
        <Bloom
          mipmapBlur
          luminanceThreshold={1.12}
          luminanceSmoothing={0.48}
          intensity={0.45}
        />
        <DepthOfField
          ref={refs.dofRef}
          target={refs.dofTarget}
          focalLength={0.032}
          bokehScale={0.75}
          height={480}
        />
        <Noise
          premultiply
          blendFunction={BlendFunction.SOFT_LIGHT}
          opacity={0.028}
        />
        <Vignette eskil={false} offset={0.24} darkness={0.5} />
      </EffectComposer>
    );
  }

  return (
    <EffectComposer
      ref={refs.composerRef}
      multisampling={quality.postMultisampling}
    >
      <Bloom
        mipmapBlur
        luminanceThreshold={1.12}
        luminanceSmoothing={0.48}
        intensity={0.45}
      />
      <DepthOfField
        ref={refs.dofRef}
        target={refs.dofTarget}
        focalLength={0.032}
        bokehScale={0.75}
        height={480}
      />
      <Noise
        premultiply
        blendFunction={BlendFunction.SOFT_LIGHT}
        opacity={0.028}
      />
      <Vignette eskil={false} offset={0.24} darkness={0.5} />
    </EffectComposer>
  );
});

StaticEffectComposer.displayName = 'StaticEffectComposer';

/**
 * Deterministic HDR post-processing stack for Part 2: Serana (60 fps / 3,600 frames).
 * Imperatively updates DepthOfField rack-focus uniforms per frame via refs so
 * <EffectComposer> mounts once with zero VRAM leaks and never freezes on frame 0.
 */
export const Part2PostProcessing: React.FC<Part2PostProcessingProps> = ({
  cameraState,
  quality,
  enablePostProcessing = quality.mode === 'ultra',
}) => {
  const frame = useCurrentFrame();
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  const advance = useThree((state) => state.advance);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const composerRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dofRef = useRef<any>(null);

  const refs = useMemo<Part2EffectRefs>(
    () => ({
      dofTarget: new THREE.Vector3(-1.45, 1.2, -3.5),
      composerRef,
      dofRef,
    }),
    [],
  );

  // Guard against transient WebGL context loss
  const webglCtx = gl.getContext();
  const isContextHealthy = Boolean(
    webglCtx && !webglCtx.isContextLost() && webglCtx.getContextAttributes(),
  );

  // Imperatively drive rack-focus target & bokehScale with ZERO EffectComposer re-mounts
  useLayoutEffect(() => {
    refs.dofTarget.set(
      cameraState.target[0],
      cameraState.target[1],
      cameraState.target[2],
    );

    if (dofRef.current) {
      dofRef.current.bokehScale = cameraState.bokehScale;
    }
  }, [
    cameraState.target[0],
    cameraState.target[1],
    cameraState.target[2],
    cameraState.bokehScale,
    refs,
  ]);

  // Explicitly advance & render EffectComposer after scene/camera useLayoutEffects settle
  // so @remotion/three never freezes on frame 0 during multi-frame MP4 rendering.
  useEffect(() => {
    if (!enablePostProcessing || !isContextHealthy) return;
    invalidate();
    advance(frame / PART2_FPS);
    if (composerRef.current) {
      composerRef.current.render(1 / PART2_FPS);
    }
  }, [frame, enablePostProcessing, isContextHealthy, invalidate, advance]);

  if (!enablePostProcessing || !isContextHealthy) {
    return null;
  }

  return <StaticEffectComposer quality={quality} refs={refs} />;
};
