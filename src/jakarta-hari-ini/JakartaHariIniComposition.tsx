import React, { useCallback, useMemo } from 'react';
import {
  AbsoluteFill,
  Audio,
  Easing,
  interpolate,
  useCurrentFrame,
  useRemotionEnvironment,
  useVideoConfig,
} from 'remotion';
import { ThreeCanvas } from '@remotion/three';
import type { RootState } from '@react-three/fiber';
import * as THREE from 'three';
import { AUDIO_PATH } from './assets';
import { CameraDirector } from './CameraDirector';
import { LensRaindropsOverlay } from './LensRaindropsOverlay';
import { ImpactFlashOverlay, LyricsOverlay } from './LyricsOverlay';
import { MinecraftWorld } from './MinecraftWorld';
import { NightLighting } from './NightLighting';
import { PostProcessingPipeline } from './PostProcessingPipeline';
import { resolveRenderQuality } from './renderQuality';
import { MicroCrownSplashes } from './WaterSplashFX';
import {
  AUDIO_START_FRAME,
  TOTAL_FRAMES,
  getAct,
  getTrafficLightState,
} from './timeline';

// Enforce strict linear workflow & sRGB color management ala Blender AgX
THREE.ColorManagement.enabled = true;
import type { ActId, CameraPose, Vec3 } from './types';
import { GroundMist, RainSystem } from './WeatherFX';
import {
  Scene1TrafficLight,
  getAct1CameraPose,
  getAct1WorldState,
} from './scenes/Scene1TrafficLight';
import {
  Scene2Speeding,
  getAct2CameraPose,
  getAct2WorldState,
} from './scenes/Scene2Speeding';
import {
  Scene3CrashSlowMo,
  getAct3CameraPose,
  getAct3WorldState,
} from './scenes/Scene3CrashSlowMo';
import {
  Scene4StrandedZoomOut,
  getAct4CameraPose,
  getAct4WorldState,
} from './scenes/Scene4StrandedZoomOut';

export interface ActiveWorldState {
  readonly scrollZ: number;
  readonly showIntersection: boolean;
  readonly cameraZ: number;
  readonly rainCenter: Vec3;
  readonly speedStreaks: number;
}

export function resolveActCameraPose(act: ActId, frame: number): CameraPose {
  switch (act) {
    case 'act1':
      return getAct1CameraPose(frame);
    case 'act2':
      return getAct2CameraPose(frame);
    case 'act3':
      return getAct3CameraPose(frame);
    case 'act4':
      return getAct4CameraPose(frame);
  }
}

export function resolveActWorldState(
  act: ActId,
  frame: number,
): ActiveWorldState {
  switch (act) {
    case 'act1':
      return getAct1WorldState(frame);
    case 'act2':
      return getAct2WorldState(frame);
    case 'act3':
      return getAct3WorldState(frame);
    case 'act4':
      return getAct4WorldState(frame);
  }
}

const ActiveActScene: React.FC<{
  readonly act: ActId;
  readonly splashDensity: number;
}> = ({ act, splashDensity }) => {
  switch (act) {
    case 'act1':
      return <Scene1TrafficLight splashDensity={splashDensity} />;
    case 'act2':
      return <Scene2Speeding splashDensity={splashDensity} />;
    case 'act3':
      return <Scene3CrashSlowMo splashDensity={splashDensity} />;
    case 'act4':
      return <Scene4StrandedZoomOut splashDensity={splashDensity} />;
  }
};

export const JakartaHariIniComposition: React.FC = () => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const { isRendering } = useRemotionEnvironment();
  const quality = resolveRenderQuality(isRendering);
  const isPreview = quality.mode === 'preview';

  const act = getAct(frame);
  const cameraPose = resolveActCameraPose(act, frame);
  const worldState = resolveActWorldState(act, frame);
  const trafficLightState = getTrafficLightState(frame);

  // Smooth ending fade-to-black over final 48 frames (0.8s) synced with audio fade-out
  const outroFadeOpacity = interpolate(
    frame,
    [TOTAL_FRAMES - 48, TOTAL_FRAMES - 1],
    [0, 1],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.in(Easing.quad),
    },
  );

  // Cinematic color grading:
  // - Acts 1-2 & early Act 3: rich Blender/ACES wet-night film grade (punchy contrast & neon saturation)
  // - Act 3 fall/bounces (frame 3065..3125) -> Act 4 zoom-out: drains smoothly into high-contrast Noir B&W
  const bwProgress = interpolate(frame, [3065, 3125], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });
  const contrastVal = 1.09 + 0.13 * bwProgress; // 1.09 color -> 1.22 noir B&W
  const saturateVal = 1.15 * (1 - bwProgress); // 1.15 rich wet night -> 0 pure B&W
  const brightnessVal = 1.02 - 0.07 * bwProgress; // 1.02 color -> 0.95 moody B&W
  const colorGradeFilter = `grayscale(${bwProgress.toFixed(3)}) contrast(${contrastVal.toFixed(3)}) saturate(${saturateVal.toFixed(3)}) brightness(${brightnessVal.toFixed(3)})`;

  const glConfig = useMemo(
    () => ({
      preserveDrawingBuffer: true,
      antialias: isRendering,
      powerPreference: 'high-performance' as const,
      failIfMajorPerformanceCaveat: false,
    }),
    [isRendering],
  );

  const handleCanvasCreated = useCallback((state: RootState) => {
    state.gl.toneMapping =
      THREE.AgXToneMapping ?? THREE.ACESFilmicToneMapping;
    state.gl.toneMappingExposure = 1.1;
    state.gl.outputColorSpace = THREE.SRGBColorSpace;
  }, []);

  return (
    <AbsoluteFill style={{ backgroundColor: '#050811' }}>
      <Audio
        src={AUDIO_PATH}
        startFrom={AUDIO_START_FRAME}
        volume={(f) =>
          interpolate(f, [TOTAL_FRAMES - 150, TOTAL_FRAMES - 30], [1, 0], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
            easing: Easing.out(Easing.quad),
          })
        }
      />

      <AbsoluteFill style={isPreview ? undefined : { filter: colorGradeFilter }}>
        <ThreeCanvas
          width={width}
          height={height}
          shadows={quality.shadows}
          dpr={quality.dpr}
          camera={{ fov: 48, near: 0.1, far: 2400 }}
          gl={glConfig}
          onCreated={handleCanvasCreated}
        >
          {/* Persistent world, lighting, camera rig, rain, and volumetric ground mist across all 4 acts */}
          <NightLighting
            cameraX={cameraPose.position[0]}
            focusZ={worldState.cameraZ}
            cloudOctaves={quality.cloudOctaves}
            cloudRaymarchSteps={quality.cloudRaymarchSteps}
            iblResolution={quality.iblResolution}
            castShadow={Boolean(quality.shadows)}
            shadowMapSize={quality.shadowMapSize}
          />
          <CameraDirector pose={cameraPose} enableImpactShake />
          <MinecraftWorld
            scrollZ={worldState.scrollZ}
            showIntersection={worldState.showIntersection}
            trafficLightState={trafficLightState}
            cameraZ={worldState.cameraZ}
            previewMode={isPreview}
            grassBladesPerChunk={quality.grassBladesPerChunk}
            speedStreaks={worldState.speedStreaks}
          />
          <RainSystem
            center={worldState.rainCenter}
            speedStreaks={worldState.speedStreaks}
            intensity={quality.rainDensity}
            previewMode={isPreview}
          />
          {quality.mistIntensity > 0 && (
            <GroundMist
              center={worldState.rainCenter}
              intensity={quality.mistIntensity}
            />
          )}

          {/* Road-surface deterministic micro-crown rain impacts across wet asphalt & puddles */}
          {quality.splashDensity > 0 && (
            <MicroCrownSplashes
              center={[0, 0, worldState.cameraZ - 7]}
              area={[7.2, 16.0]}
              maxCount={220}
              splashDensity={quality.splashDensity}
              seedTag="asphalt-crown"
            />
          )}

          {/* Active Act choreography */}
          <ActiveActScene act={act} splashDensity={quality.splashDensity} />

          {/* Octane/UE5-grade HDR post-processing: N8AO, Bloom, DoF, CA, Noise, Color Grading & Vignette */}
          {quality.enablePostProcessing && (
            <PostProcessingPipeline cameraPose={cameraPose} quality={quality} />
          )}
        </ThreeCanvas>

        {/* Physical camera-lens raindrops & descending water-trail refraction bokeh */}
        <LensRaindropsOverlay
          enabled={quality.enableLensDroplets}
          intensity={act === 'act4' ? 0.55 : 0.85}
        />

        {/* 2D compositor overlays (anamorphic flares, shockwave, speed lines, lens bokeh, vignette) */}
        <ImpactFlashOverlay
          vignetteStrength={quality.enablePostProcessing ? 0 : 0.48}
          speedStreaks={worldState.speedStreaks}
          shotId={cameraPose.shotId}
        />
      </AbsoluteFill>

      <LyricsOverlay />

      {/* Smooth cinema fade-to-black outro synced with audio volume fade-out */}
      {outroFadeOpacity > 0.001 && (
        <AbsoluteFill
          style={{
            backgroundColor: '#020408',
            opacity: outroFadeOpacity,
            pointerEvents: 'none',
          }}
        />
      )}
    </AbsoluteFill>
  );
};

export default JakartaHariIniComposition;
