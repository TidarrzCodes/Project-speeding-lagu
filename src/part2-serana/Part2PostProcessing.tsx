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
  readonly cameraState: Part2CameraState;
  readonly quality: RenderQualityConfig;
}

interface EffectRefs {
  readonly dofTarget: THREE.Vector3;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly composerRef: React.MutableRefObject<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly dofRef: React.MutableRefObject<any>;
}

/**
 * Single-mount EffectComposer with mipmapBlur disabled and high luminanceThreshold (1.24)
 * so HDR Bloom NEVER overflows into black-dot NaN pixels on smartphone text or siren strobes.
 */
const StaticComposer: React.FC<{
  readonly quality: RenderQualityConfig;
  readonly refs: EffectRefs;
}> = React.memo(({ quality, refs }) => {
  return (
    <EffectComposer
      ref={refs.composerRef}
      multisampling={quality.postMultisampling}
    >
      <N8AO halfRes aoRadius={0.75} intensity={0.9} />
      <Bloom
        mipmapBlur={false}
        luminanceThreshold={1.18}
        luminanceSmoothing={0.48}
        intensity={0.36}
      />
      <DepthOfField
        ref={refs.dofRef}
        target={refs.dofTarget}
        focalLength={0.036}
        bokehScale={0.65}
        height={480}
      />
      <Noise
        premultiply
        blendFunction={BlendFunction.SOFT_LIGHT}
        opacity={0.032}
      />
      <Vignette eskil={false} offset={0.28} darkness={0.48} />
    </EffectComposer>
  );
});

StaticComposer.displayName = 'StaticComposer';

export const Part2PostProcessing: React.FC<Part2PostProcessingProps> = ({
  cameraState,
  quality,
}) => {
  const frame = useCurrentFrame();
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  const advance = useThree((state) => state.advance);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const composerRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dofRef = useRef<any>(null);

  const refs = useMemo<EffectRefs>(
    () => ({
      dofTarget: new THREE.Vector3(0, 0.9, -2),
      composerRef,
      dofRef,
    }),
    [],
  );

  const webglCtx = gl.getContext();
  const isContextHealthy = Boolean(
    webglCtx && !webglCtx.isContextLost() && webglCtx.getContextAttributes(),
  );
  const enabled = quality.mode === 'ultra' && isContextHealthy;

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
    cameraState.target,
    cameraState.bokehScale,
    refs,
  ]);

  useEffect(() => {
    if (!enabled) return;
    invalidate();
    advance(frame / PART2_FPS);
    if (composerRef.current) {
      composerRef.current.render(1 / PART2_FPS);
    }
  }, [frame, enabled, invalidate, advance]);

  if (!enabled) {
    return null;
  }

  return <StaticComposer quality={quality} refs={refs} />;
};
