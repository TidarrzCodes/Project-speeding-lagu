import React, { useCallback, useMemo } from 'react';
import { ThreeCanvas } from '@remotion/three';
import type { RootState } from '@react-three/fiber';
import {
  AbsoluteFill,
  Audio,
  Easing,
  interpolate,
  staticFile,
  useCurrentFrame,
  useRemotionEnvironment,
  useVideoConfig,
} from 'remotion';
import * as THREE from 'three';
import { LensRaindropsOverlay } from '../jakarta-hari-ini/LensRaindropsOverlay';
import { MinecraftWorld } from '../jakarta-hari-ini/MinecraftWorld';
import { NightLighting } from '../jakarta-hari-ini/NightLighting';
import {
  RENDER_QUALITY_PRESETS,
  resolveRenderQuality,
  type RenderQualityMode,
} from '../jakarta-hari-ini/renderQuality';
import { PajeroVehicle, TruckVehicle } from '../jakarta-hari-ini/Vehicles';
import { MicroCrownSplashes } from '../jakarta-hari-ini/WaterSplashFX';
import { Ambulance3D, getAmbulanceSirenState } from './Ambulance3D';
import { CrackedSmartphone3D } from './CrackedSmartphone3D';
import { DiegeticLicensePlate } from './DiegeticLicensePlate';
import { FerrariSceneRig } from './FerrariSceneRig';
import { NeonSignWatermark } from './NeonSignWatermark';
import { evaluatePart2Camera, Part2CameraDirector } from './OneTakeCameraRig';
import { Part2OutroLyricsOverlay } from './Part2OutroLyricsOverlay';
import { Part2PostProcessing } from './Part2PostProcessing';
import {
  Part2AftermathSmoke,
  Part2GroundMist,
  Part2RainSystem,
} from './Part2WeatherFX';
import { SiAStrandedRig } from './SiAStrandedRig';
import {
  getPart2HeadlightFlicker,
  isPart2HazardOn,
  PART2_AUDIO_PATH,
  PART2_BEAT_ANCHORS,
  PART2_LAYOUT,
  PART2_TOTAL_FRAMES,
} from './timelinePart2';
import { WreckageDebris3D } from './WreckageDebris3D';

// Enable Three.js Color Management so AgX tone mapping outputs accurate sRGB
THREE.ColorManagement.enabled = true;

export interface Part2SeranaCompositionProps {
  /**
   * Quality mode toggle:
   * - 'preview': lightweight for 60fps scrubbing in Remotion Studio
   * - 'ultra': full shadows, N8AO + Bloom + DepthOfField post-processing, max rain/grass density
   * If omitted, auto-selects 'ultra' during CLI render and 'preview' in Studio.
   */
  readonly qualityMode?: RenderQualityMode;
}

const Part2SceneContent: React.FC<{
  readonly qualityMode?: RenderQualityMode;
}> = ({ qualityMode }) => {
  const frame = useCurrentFrame();
  const { isRendering } = useRemotionEnvironment();

  const quality = useMemo(() => {
    if (qualityMode) {
      return RENDER_QUALITY_PRESETS[qualityMode];
    }
    return resolveRenderQuality(isRendering);
  }, [qualityMode, isRendering]);

  const isPreview = quality.mode === 'preview';
  const cameraState = useMemo(() => evaluatePart2Camera(frame), [frame]);
  const siren = useMemo(() => getAmbulanceSirenState(frame), [frame]);

  const pajeroHeadlightFlicker = getPart2HeadlightFlicker(frame);
  const pajeroHazardOn = isPart2HazardOn(frame);

  return (
    <>
      {/* 1. Night Rain Atmosphere, Moonlight, IBL & Seamless 360° Volumetric Storm Clouds */}
      <NightLighting
        cameraX={cameraState.position[0]}
        focusZ={cameraState.target[2]}
        cloudOctaves={quality.cloudOctaves}
        cloudRaymarchSteps={quality.cloudRaymarchSteps}
      />

      {/* 2. Photorealistic Wet Asphalt Minecraft World & Intersection */}
      <MinecraftWorld
        scrollZ={PART2_LAYOUT.scrollZ}
        showIntersection={true}
        trafficLightState="red"
        cameraZ={cameraState.position[2]}
        previewMode={isPreview}
        grassBladesPerChunk={quality.grassBladesPerChunk}
        speedStreaks={0}
      />

      {/* 3. Wrecked Pajero with Vertex Crush, Flickering Headlight, Hazards & Diegetic Watermark #1 */}
      <PajeroVehicle
        position={PART2_LAYOUT.pajeroPos}
        rotation={PART2_LAYOUT.pajeroRot}
        crushAmount={1}
        headlightFlicker={pajeroHeadlightFlicker}
        hazardOn={pajeroHazardOn}
        interiorLightIntensity={0.2}
        lights={{
          headlights: 0.65,
          brakeLights: 0.35,
        }}
      >
        {/* Diegetic Watermark #1: Front & Rear Custom Wet License Plate (@RADITNEX) */}
        <DiegeticLicensePlate
          position={[0, 0.54, -1.96]}
          rotation={[0.04, Math.PI, 0]}
          scale={1.08}
        />
        <DiegeticLicensePlate
          position={[0, 0.62, 2.26]}
          rotation={[0, 0, 0]}
          scale={1.0}
        />
      </PajeroVehicle>

      {/* 3b. Part 1 Continuity: Crashed Canter Truck stopped diagonally at the crash site */}
      <TruckVehicle
        position={PART2_LAYOUT.truckPos}
        rotation={PART2_LAYOUT.truckRot}
        crushAmount={1}
        hazardOn={isPart2HazardOn(frame + 11)}
        lights={{
          headlights: 0.38,
          brakeLights: 0.3,
        }}
      />

      {/* Cracked Pajero Windshield Overlay & Asphalt Shattered Glass Debris */}
      <WreckageDebris3D
        pajeroPos={PART2_LAYOUT.pajeroPos}
        pajeroRot={PART2_LAYOUT.pajeroRot}
      />

      {/* 4. Scene 4-5: Ferrari F8 with Anti-Stiff Suspension + Cewek.png & Pengemudi Ferrari.png */}
      <FerrariSceneRig splashDensity={quality.splashDensity} />

      {/* 5. Scene 6-9: Si A (Pengemudi Pajero.png) Stranded Prone with Breathing & Scene 8 Micro-Twitch */}
      <SiAStrandedRig
        position={PART2_LAYOUT.siAPos}
        rotation={PART2_LAYOUT.siARot}
        scale={PART2_LAYOUT.siAScale}
      />

      {/* 6. Scene 7-8: Cracked 3D Smartphone with Diegetic Watermark #2 (RaditNex 5G) & "❤️ Aku udah sama dia. Maaf." */}
      <CrackedSmartphone3D
        position={PART2_LAYOUT.phonePos}
        rotation={PART2_LAYOUT.phoneRot}
        sirenRedIntensity={siren.redIntensity}
        sirenBlueIntensity={siren.blueIntensity}
      />

      {/* 7. Diegetic Watermark #3: Roadside @raditnex Neon Sign Reflecting on Wet Asphalt */}
      <NeonSignWatermark
        position={PART2_LAYOUT.neonSignPos}
        rotation={PART2_LAYOUT.neonSignRot}
      />

      {/* 8. Scene 9-11: Background Ambulance Arrival with Red-Blue Siren Sweep */}
      <Ambulance3D />

      {/* 9. Deterministic Part 2 Weather FX (Linear 60fps Rain, Hood Smoke, Ground Mist, Puddle Crowns) */}
      <Part2RainSystem
        center={[cameraState.target[0], 0, cameraState.target[2]]}
        intensity={quality.rainDensity}
        previewMode={isPreview}
      />
      <Part2AftermathSmoke
        origin={PART2_LAYOUT.pajeroSmokeOrigin}
        intensity={0.95}
        previewMode={isPreview}
      />
      <Part2GroundMist
        center={[cameraState.target[0], 0, cameraState.target[2]]}
        intensity={quality.mistIntensity}
      />
      <MicroCrownSplashes
        center={[PART2_LAYOUT.phonePos[0], 0, PART2_LAYOUT.phonePos[2]]}
        area={[6.5, 12.0]}
        maxCount={isPreview ? 90 : 200}
        splashDensity={quality.splashDensity}
        seedTag="part2-puddle-crowns"
      />

      {/* 10. 100% Continuous One-Take Camera Director (Dual CatmullRomCurve3) */}
      <Part2CameraDirector cameraState={cameraState} />

      {/* 11. HDR Post-Processing (N8AO, Bloom, Dynamic DepthOfField, Film Grain, Vignette) */}
      <Part2PostProcessing
        cameraState={cameraState}
        quality={quality}
        enablePostProcessing={quality.mode === 'ultra'}
      />
    </>
  );
};

export const Part2SeranaComposition: React.FC<Part2SeranaCompositionProps> = ({
  qualityMode,
}) => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const { isRendering } = useRemotionEnvironment();

  const quality = useMemo(() => {
    if (qualityMode) {
      return RENDER_QUALITY_PRESETS[qualityMode];
    }
    return resolveRenderQuality(isRendering);
  }, [qualityMode, isRendering]);

  const glConfig = useMemo(
    () => ({
      preserveDrawingBuffer: true,
      antialias: isRendering || quality.mode === 'ultra',
      powerPreference: 'high-performance' as const,
      failIfMajorPerformanceCaveat: false,
    }),
    [isRendering, quality.mode],
  );

  const handleCanvasCreated = useCallback((state: RootState) => {
    state.gl.toneMapping =
      THREE.AgXToneMapping ?? THREE.ACESFilmicToneMapping;
    state.gl.toneMappingExposure = 1.12;
    state.gl.outputColorSpace = THREE.SRGBColorSpace;
  }, []);

  // Subtle moody filmic CSS grade (slightly cooler & higher contrast in night rain)
  const sceneFilter = useMemo(() => {
    const contrast = interpolate(frame, [1800, 2160], [1.05, 1.09], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    });
    return `contrast(${contrast.toFixed(3)}) saturate(1.04)`;
  }, [frame]);

  return (
    <AbsoluteFill style={{ backgroundColor: '#020408' }}>
      {/* Main Serana — For Revenge Audio Track (60s window with clean outro fade) */}
      <Audio
        src={staticFile(PART2_AUDIO_PATH)}
        volume={(f) => {
          const fadeIn = interpolate(f, [0, 30], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
            easing: Easing.out(Easing.cubic),
          });
          const fadeOut = interpolate(
            f,
            [PART2_BEAT_ANCHORS.fadeToBlackStartFrame - 30, PART2_TOTAL_FRAMES - 1],
            [1, 0],
            {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              easing: Easing.in(Easing.cubic),
            },
          );
          return Math.min(fadeIn, fadeOut);
        }}
      />

      {/* 3D WebGL Viewport */}
      <AbsoluteFill style={{ filter: sceneFilter }}>
        <ThreeCanvas
          width={width}
          height={height}
          shadows={quality.shadows}
          dpr={quality.dpr}
          camera={{ fov: 48, near: 0.08, far: 2400 }}
          gl={glConfig}
          onCreated={handleCanvasCreated}
        >
          <Part2SceneContent qualityMode={qualityMode} />
        </ThreeCanvas>
      </AbsoluteFill>

      {/* Subtle Peripheral Lens Raindrops */}
      <LensRaindropsOverlay
        enabled={quality.enableLensDroplets}
        intensity={0.72}
      />

      {/* 9:16 Safe-Zone Outro Lyrics & Fade-to-Black (Zero 2D Watermark) */}
      <Part2OutroLyricsOverlay />
    </AbsoluteFill>
  );
};
