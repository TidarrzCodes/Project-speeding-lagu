import React, { useCallback, useLayoutEffect, useMemo } from 'react';
import { useThree, type RootState } from '@react-three/fiber';
import { ThreeCanvas } from '@remotion/three';
import {
  AbsoluteFill,
  Audio,
  continueRender,
  delayRender,
  Easing,
  interpolate,
  staticFile,
  useCurrentFrame,
  useRemotionEnvironment,
  useVideoConfig,
} from 'remotion';
import * as THREE from 'three';
import { preloadAllAssets } from '../jakarta-hari-ini/assets';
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
import { CrackedSmartphone3D } from './CrackedSmartphone3D';
import { EmergencyVehicles3D } from './EmergencyVehicles3D';
import { FerrariWindowRig } from './FerrariWindowRig';
import { NeonSignWatermark } from './NeonSignWatermark';
import { evaluatePart2Camera, Part2CameraDirector } from './OneTakeCameraRig';
import { Part2PostProcessing } from './Part2PostProcessing';
import {
  Part2AftermathSmoke,
  Part2EngineFire,
  Part2GroundMist,
  Part2RainSystem,
} from './Part2WeatherFX';
import { SiAReachRig } from './SiAReachRig';
import {
  getPajeroHeadlightFlicker,
  isHazardBlinkOn,
  PART2_AUDIO_PATH,
  PART2_AUDIO_START_FRAME,
  PART2_CUES,
  PART2_TOTAL_FRAMES,
  PART2_WORLD,
} from './timelinePart2';
import { WreckageDebrisField3D } from './WreckageDebrisField3D';

THREE.ColorManagement.enabled = true;

if (typeof window !== 'undefined') {
  preloadAllAssets();
}

/**
 * Enforces `frustumCulled = false` on EVERY object/mesh in the scene graph and pre-compiles
 * all WebGL shaders & GPU textures on frame 0 before Remotion captures the first frame,
 * eliminating mid-shot shader compilation hitches, frustum pop-in, and late texture uploads.
 */
const ScenePrewarmAndNoCull: React.FC = React.memo(() => {
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const camera = useThree((state) => state.camera);

  useLayoutEffect(() => {
    const handle = delayRender('Part2Serana60s GPU scene & shader prewarm');
    try {
      scene.traverse((obj) => {
        obj.frustumCulled = false;
      });
      scene.updateMatrixWorld(true);
      gl.compile(scene, camera);
    } finally {
      continueRender(handle);
    }
  }, [gl, scene, camera]);

  return null;
});

ScenePrewarmAndNoCull.displayName = 'ScenePrewarmAndNoCull';

export interface Part2SeranaCompositionProps {
  readonly qualityMode?: RenderQualityMode;
}

const Part2Scene3D: React.FC<{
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
  const pajeroHeadlightFlicker = getPajeroHeadlightFlicker(frame);
  const pajeroHazardOn = isHazardBlinkOn(frame);

  return (
    <>
      {/* 1. Shared Part 1 Night Rain Lighting, Storm Clouds & IBL with balanced horizon fog (0.0058) */}
      <NightLighting
        cameraX={cameraState.position[0]}
        focusZ={0}
        cloudOctaves={quality.cloudOctaves}
        cloudRaymarchSteps={quality.cloudRaymarchSteps}
        fogDensity={0.0058}
        iblResolution={quality.iblResolution}
        castShadow={Boolean(quality.shadows)}
        shadowMapSize={quality.shadowMapSize}
      />

      {/* 2. Shared Part 1 City / Overworld Intersection Map with full symmetric360 perimeter & wet reflector road */}
      <MinecraftWorld
        scrollZ={PART2_WORLD.scrollZ}
        showIntersection={true}
        trafficLightState="red"
        cameraZ={cameraState.position[2]}
        previewMode={isPreview}
        grassBladesPerChunk={quality.grassBladesPerChunk}
        speedStreaks={0}
        symmetric360={true}
      />

      {/* 3. Wrecked Pajero from Part 1 (NO license plate watermark) */}
      <PajeroVehicle
        position={PART2_WORLD.pajeroPos}
        rotation={PART2_WORLD.pajeroRot}
        crushAmount={1}
        headlightFlicker={pajeroHeadlightFlicker}
        hazardOn={pajeroHazardOn}
        interiorLightIntensity={0.22}
        lights={{
          headlights: 0.62,
          brakeLights: 0.34,
        }}
      />

      {/* Subtle cinematic rim lights separating Pajero, Ferrari, emergency convoy & Si A from night rain */}
      <pointLight
        position={[-4.2, 2.8, -5.2]}
        color="#6ea8ff"
        intensity={4.2}
        distance={14}
        decay={2}
      />
      <pointLight
        position={[4.8, 3.2, -5.8]}
        color="#7cb8ff"
        intensity={3.6}
        distance={16}
        decay={2}
      />

      {/* 4. Crashed Yellow Canter Truck from Part 1 */}
      <TruckVehicle
        position={PART2_WORLD.truckPos}
        rotation={PART2_WORLD.truckRot}
        crushAmount={1}
        hazardOn={isHazardBlinkOn(frame + 11)}
        lights={{
          headlights: 0.36,
          brakeLights: 0.3,
        }}
      />

      {/* 5. Segment 1: Rich Scattered Wreckage Debris Field (glass splinters, torn panels, bumper, lens shards) */}
      <WreckageDebrisField3D />

      {/* 6. Segment 2: Ferrari F8 Arrival -> Physical Sliding Side Window -> Cabin Gaze -> Acceleration Squat & Water Splash */}
      <FerrariWindowRig splashDensity={quality.splashDensity} />

      {/* 7. Segment 3: Si A (Pengemudi Pajero.png) Prone with Organic Failed Arm Reach & Trembling Hesitation */}
      <SiAReachRig />

      {/* 8. Segment 3: Cracked 3D Smartphone (Diegetic Watermark #1: RaditNex 5G + Vector ❤️ Notification) */}
      <CrackedSmartphone3D />

      {/* 9. Diegetic Watermark #2: Roadside @raditnex Neon Sign Reflecting on Wet Puddles */}
      <NeonSignWatermark />

      {/* 10. Segment 4: Police Patrol Cruiser & Medical Ambulance Arrival with Red-Blue Sirens & Soft Volumetric Cones */}
      <EmergencyVehicles3D splashDensity={quality.splashDensity} />

      {/* 11. Deterministic Rain, World-Locked Puddle Ripples & Splash Crowns, Hood Steam & Low Mist */}
      <Part2RainSystem
        cameraPos={cameraState.position}
        cameraTarget={cameraState.target}
        intensity={quality.rainDensity}
        previewMode={isPreview}
      />
      <Part2AftermathSmoke
        origin={PART2_WORLD.pajeroSmokeOrigin}
        intensity={0.95}
        previewMode={isPreview}
      />
      <Part2EngineFire
        origin={PART2_WORLD.pajeroSmokeOrigin}
        intensity={1.0}
      />
      {quality.mistIntensity > 0 && (
        <Part2GroundMist
          center={[0, 0, -1.5]}
          intensity={quality.mistIntensity}
        />
      )}
      {quality.splashDensity > 0 && (
        <MicroCrownSplashes
          center={[-0.8, 0, 0.2]}
          area={[7.2, 13.0]}
          maxCount={180}
          splashDensity={quality.splashDensity}
          seedTag="part2-tkp-crowns"
        />
      )}

      {/* 12. Continuous One-Take Camera Director (Segments 1-5 including Full 360° Orbit) */}
      <Part2CameraDirector cameraState={cameraState} />

      {/* 13. Frame-0 scene-wide frustumCulled=false pass & GPU shader/texture pre-compilation */}
      <ScenePrewarmAndNoCull />

      {/* 14. Clamped HDR Post-Processing (Ultra CLI Render only) */}
      {quality.mode === 'ultra' && (
        <Part2PostProcessing cameraState={cameraState} quality={quality} />
      )}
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
    state.gl.toneMapping = THREE.ACESFilmicToneMapping;
    state.gl.toneMappingExposure = 1.12;
    state.gl.outputColorSpace = THREE.SRGBColorSpace;
  }, []);

  // Subtle wet-night filmic color grade (suppressed during close smartphone read & skipped in Studio preview)
  const sceneFilter = useMemo(() => {
    const phoneReadHold =
      interpolate(frame, [1580, 1650], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      }) *
      (1 -
        interpolate(frame, [2420, 2520], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        }));
    const contrast = 1.1 - 0.06 * phoneReadHold;
    const saturate = 1.08 - 0.05 * phoneReadHold;
    const brightness = 0.99 + 0.01 * phoneReadHold;
    return `contrast(${contrast.toFixed(3)}) saturate(${saturate.toFixed(3)}) brightness(${brightness.toFixed(3)})`;
  }, [frame]);

  // Segment 5 (0:57 - 1:00 | Frames 3420 - 3600): Smooth fade to 100% pure black (#000000) by frame 3596..3600
  const blackFadeOpacity = interpolate(
    frame,
    [PART2_CUES.fadeToBlackStartFrame, PART2_TOTAL_FRAMES - 4],
    [0, 1],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.inOut(Easing.cubic),
    },
  );

  // Suppress peripheral lens droplets during Ferrari cabin gaze & smartphone message reading so 0% of faces/text blur
  const suppressDroplets =
    (frame >= 960 && frame <= 1350) || (frame >= 1570 && frame <= 2480);

  return (
    <AbsoluteFill style={{ backgroundColor: '#000000' }}>
      <Audio
        src={staticFile(PART2_AUDIO_PATH)}
        startFrom={PART2_AUDIO_START_FRAME}
        volume={(f) => {
          const fadeIn = interpolate(f, [0, 30], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
            easing: Easing.out(Easing.cubic),
          });
          const fadeOut = interpolate(
            f,
            [PART2_CUES.fadeToBlackStartFrame, PART2_TOTAL_FRAMES - 6],
            [1, 0],
            {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              easing: Easing.inOut(Easing.cubic),
            },
          );
          return Math.min(fadeIn, fadeOut);
        }}
      />

      <AbsoluteFill
        style={quality.mode === 'preview' ? undefined : { filter: sceneFilter }}
      >
        <ThreeCanvas
          width={width}
          height={height}
          shadows={quality.shadows}
          dpr={quality.dpr}
          camera={{ fov: 45, near: 0.08, far: 2800 }}
          gl={glConfig}
          onCreated={handleCanvasCreated}
        >
          <Part2Scene3D qualityMode={qualityMode} />
        </ThreeCanvas>
      </AbsoluteFill>

      <LensRaindropsOverlay
        enabled={quality.enableLensDroplets && !suppressDroplets}
        intensity={0.62}
      />

      {/* Segment 5 (0:57 - 1:00): Smooth Fade to Full Black at Frame 3600 */}
      {blackFadeOpacity > 0.001 && (
        <AbsoluteFill
          style={{
            backgroundColor: '#000000',
            opacity: blackFadeOpacity,
            pointerEvents: 'none',
          }}
        />
      )}
    </AbsoluteFill>
  );
};

export default Part2SeranaComposition;
