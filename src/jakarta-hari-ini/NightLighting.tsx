import React, { useLayoutEffect, useRef } from 'react';
import { Environment, Lightformer } from '@react-three/drei';
import { useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import { seededRange } from './prng';
import { VolumetricStormSky } from './VolumetricStormSky';

/** Deterministic double-pulse thunderstorm sheet lightning envelope in [0..1]. */
const LIGHTNING_STRIKES = [110, 660, 1280, 1780, 2240, 2655, 2824, 3140] as const;

export function getLightningFlash(frame: number): number {
  let peak = 0;
  for (let i = 0; i < LIGHTNING_STRIKES.length; i++) {
    const dt = frame - LIGHTNING_STRIKES[i];
    if (dt < 0 || dt > 22) continue;
    // Crisp primary flash (0..5f) + secondary flicker (7..14f) + smooth decay
    const pulse1 = dt <= 6 ? Math.exp(-dt * 0.55) : 0;
    const pulse2 = dt >= 7 && dt <= 20 ? 0.72 * Math.exp(-(dt - 7) * 0.35) : 0;
    const val = Math.max(pulse1, pulse2);
    if (val > peak) peak = val;
  }
  return peak;
}

/** Deterministic 3D jagged lightning bolt segments splitting the rainy sky during thunder strikes. */
const BOLT_SEGMENTS: readonly {
  readonly x: number;
  readonly y: number;
  readonly len: number;
  readonly rotZ: number;
  readonly width: number;
}[] = [
  { x: 0.0, y: 39.0, len: 9.5, rotZ: 0.16, width: 0.42 },
  { x: -1.4, y: 31.2, len: 8.8, rotZ: -0.26, width: 0.36 },
  { x: 0.7, y: 23.6, len: 9.0, rotZ: 0.22, width: 0.3 },
  { x: -1.2, y: 15.8, len: 8.6, rotZ: -0.14, width: 0.24 },
  // Branch fork
  { x: 2.6, y: 26.5, len: 6.4, rotZ: -0.52, width: 0.16 },
];

const SkyLightningBolt: React.FC<{
  readonly focusZ: number;
  readonly intensity: number;
  readonly strikeIndex: number;
}> = ({ focusZ, intensity, strikeIndex }) => {
  if (intensity < 0.06) return null;
  const xOffset = strikeIndex % 2 === 0 ? -12 : 14;
  return (
    <group position={[xOffset, 0, focusZ - 92]}>
      {BOLT_SEGMENTS.map((seg, i) => (
        <group
          key={i}
          position={[seg.x, seg.y, 0]}
          rotation={[0, 0, seg.rotZ]}
        >
          {/* Electric blue outer glow halo */}
          <mesh>
            <planeGeometry args={[seg.width * 4.5, seg.len]} />
            <meshBasicMaterial
              color="#78b8ff"
              transparent
              opacity={Math.min(0.65, intensity * 0.55)}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
              toneMapped={true}
            />
          </mesh>
          {/* Hot white core bolt */}
          <mesh position={[0, 0, 0.1]}>
            <planeGeometry args={[seg.width, seg.len]} />
            <meshBasicMaterial
              color="#f4faff"
              transparent
              opacity={Math.min(0.92, intensity * 0.85)}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
              toneMapped={true}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
};

export interface NightLightingProps {
  /** World X anchor (camera X) for the camera-locked 360° volumetric sky dome. */
  readonly cameraX?: number;
  /** World Z anchor for directional moonlight, city-glow kicker lights & sky dome (default 0). */
  readonly focusZ?: number;
  /** FBM octaves for VolumetricStormSky (4 preview / 6 ultra). */
  readonly cloudOctaves?: number;
  /** Raymarch steps for VolumetricStormSky (10 preview / 22 ultra). */
  readonly cloudRaymarchSteps?: number;
  /** Optional exponential fog density override (default 0.015; lower for wide bird's-eye views). */
  readonly fogDensity?: number;
  /** Resolution of the single-frame baked Environment IBL CubeCamera (default 512). */
  readonly iblResolution?: number;
  /** Whether directional moonlight casts shadows (default true). */
  readonly castShadow?: boolean;
  /** Shadow map resolution for directional moonlight (default 2048). */
  readonly shadowMapSize?: number;
}

/**
 * Memoized static IBL environment baked once (frames={1}) so dynamic focusZ updates
 * never trigger redundant per-frame CubeCamera re-renders during 60 fps rendering.
 */
/**
 * 360-degree Procedural Night City Reflection Rig baked once (frames={1}, resolution={512}).
 * Simulates Jakarta's rainy night skyline (overcast sky gradient, dozens of skyscraper
 * window strips, cyan/magenta/amber neon billboards, and mixed sodium/LED streetlamps)
 * so wet clearcoat car paint reflects living city silhouettes as the Pajero speeds past.
 */
const CITY_SKYLINE_LIGHTFORMERS: readonly {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly rotY: number;
  readonly sx: number;
  readonly sy: number;
  readonly color: string;
  readonly intensity: number;
}[] = Array.from({ length: 36 }, (_, i) => {
  const angle = (i / 36) * Math.PI * 2;
  const radius = 20 + seededRange('ibl-r', 0, 8, i);
  const x = Math.cos(angle) * radius;
  const z = Math.sin(angle) * radius;
  const y = seededRange('ibl-y', 2.2, 13.5, i);
  const kind = i % 6;
  const color =
    kind === 0
      ? '#4b7ca8' // muted cool slate-blue storm glow (avoids neon rainbow ribbon on wet road)
      : kind === 1
        ? '#5b6782' // muted night overcast violet-blue bounce
        : kind === 2
          ? '#d9a468' // warm sodium-vapor amber streetlamp strip
          : kind === 3
            ? '#b8cde6' // soft cool white 6000K office/LED strip
            : '#d6c6a5'; // soft warm distant window glow
  const isBillboard = kind === 0 || kind === 1;
  return {
    x,
    y,
    z,
    rotY: Math.atan2(-x, -z),
    sx: isBillboard ? seededRange('ibl-sx', 2.8, 6.2, i) : seededRange('ibl-sx', 0.9, 3.2, i),
    sy: isBillboard ? seededRange('ibl-sy', 1.2, 2.6, i) : seededRange('ibl-sy', 0.45, 2.2, i),
    color,
    intensity: isBillboard ? 1.65 : kind === 2 ? 2.4 : 1.7,
  };
});

const NightEnvironmentIBL: React.FC<{ readonly resolution: number }> = React.memo(
  ({ resolution }) => {
    return (
      <Environment resolution={resolution} frames={1}>
      {/* Upper dark stormy night sky dome gradient (#080d18 -> #141e30) */}
      <Lightformer
        form="rect"
        color="#141e30"
        intensity={1.6}
        position={[0, 18, 0]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[46, 56, 1]}
      />
      <Lightformer
        form="rect"
        color="#34568a"
        intensity={2.1}
        position={[0, 13, -12]}
        rotation={[Math.PI / 2.6, 0, 0]}
        scale={[38, 22, 1]}
      />

      {/* Left & right mixed sodium-vapor and cool LED streetlamp specular runners (softened to prevent rigid rainbow bands) */}
      <Lightformer
        form="rect"
        color="#d9a162"
        intensity={2.1}
        position={[-14, 5.2, 0]}
        rotation={[0, Math.PI / 2, 0]}
        scale={[38, 2.2, 1]}
      />
      <Lightformer
        form="rect"
        color="#a9c6e8"
        intensity={1.85}
        position={[14, 5.6, 0]}
        rotation={[0, -Math.PI / 2, 0]}
        scale={[38, 2.0, 1]}
      />

      {/* 360-degree Jakarta skyscraper windows & neon billboard silhouettes */}
      {CITY_SKYLINE_LIGHTFORMERS.map((lf, idx) => (
        <Lightformer
          key={idx}
          form="rect"
          color={lf.color}
          intensity={lf.intensity}
          position={[lf.x, lf.y, lf.z]}
          rotation={[0, lf.rotY, 0]}
          scale={[lf.sx, lf.sy, 1]}
        />
      ))}

      {/* Subtle wet-asphalt cool slate-blue ground bounce for lower doors, chrome trim & rims */}
      <Lightformer
        form="rect"
        color="#1b2e4d"
        intensity={1.25}
        position={[0, -6, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[36, 42, 1]}
      />
      </Environment>
    );
  },
);

NightEnvironmentIBL.displayName = 'NightEnvironmentIBL';

export const NightLighting: React.FC<NightLightingProps> = ({
  cameraX = 0,
  focusZ = 0,
  cloudOctaves = 6,
  cloudRaymarchSteps = 22,
  fogDensity: fogDensityProp,
  iblResolution = 512,
  castShadow = true,
  shadowMapSize = 2048,
}) => {
  const frame = useCurrentFrame();
  const lightning = getLightningFlash(frame);

  const moonLightRef = useRef<THREE.DirectionalLight>(null);
  const cityLightRef = useRef<THREE.DirectionalLight>(null);
  const targetRef = useRef<THREE.Object3D>(null);

  useLayoutEffect(() => {
    const target = targetRef.current;
    if (!target) return;

    target.position.set(0, 0, focusZ);
    target.updateMatrixWorld(true);

    if (moonLightRef.current) {
      moonLightRef.current.target = target;
      moonLightRef.current.updateMatrixWorld(true);
    }
    if (cityLightRef.current) {
      cityLightRef.current.target = target;
      cityLightRef.current.updateMatrixWorld(true);
    }
  }, [focusZ]);

  const skyHex = lightning > 0.02 ? '#162848' : '#070b14';
  const fogHex = lightning > 0.02 ? '#142542' : '#070b14';
  const baseFog = fogDensityProp ?? 0.015;
  const fogDensity = lightning > 0.02 ? baseFog * 0.8 : baseFog;

  return (
    <>
      <color attach="background" args={[skyHex]} />
      <fogExp2 attach="fog" args={[fogHex, fogDensity]} />

      {/* Cool night-rain ambient base + hemisphere sky/asphalt bounce (flashes subtly with lightning) */}
      <ambientLight intensity={0.42 + lightning * 0.85} color="#4d72a8" />
      <hemisphereLight args={['#5c8fd1', '#1c2638', 0.44 + lightning * 0.7]} />

      {/* Shared directional light aim target tracking focusZ */}
      <object3D ref={targetRef} position={[0, 0, focusZ]} />

      {/* Crisp moonlight rim light casting soft PCF shadows onto wet road, cars & Minecraft blocks */}
      <directionalLight
        ref={moonLightRef}
        position={[14, 24, focusZ + 12]}
        intensity={1.38 + lightning * 3.4}
        color={lightning > 0.05 ? '#c6dcff' : '#7aa8ea'}
        castShadow={castShadow}
        shadow-mapSize={[shadowMapSize, shadowMapSize]}
        shadow-camera-near={4}
        shadow-camera-far={64}
        shadow-camera-left={-18}
        shadow-camera-right={18}
        shadow-camera-top={18}
        shadow-camera-bottom={-18}
        shadow-bias={-0.0003}
        shadow-normalBias={0.02}
      />

      {/* Warm Jakarta city-glow kicker light for cinematic warm-vs-cool contrast */}
      <directionalLight
        ref={cityLightRef}
        position={[-12, 10, focusZ - 10]}
        intensity={0.78}
        color="#ffae62"
      />

      {/* Infinite 360° camera-locked volumetric night storm cloud sky dome (skipped in ultra-light preview when steps <= 0) */}
      {cloudRaymarchSteps > 0 && (
        <VolumetricStormSky
          cameraX={cameraX}
          cameraZ={focusZ}
          lightning={lightning}
          octaves={cloudOctaves}
          raymarchSteps={cloudRaymarchSteps}
        />
      )}

      {/* 3D jagged lightning bolt splitting the rainy night sky during thunder strikes */}
      <SkyLightningBolt
        focusZ={focusZ}
        intensity={lightning}
        strikeIndex={Math.floor(frame / 450)}
      />

      {/* Single-frame baked procedural night-rain IBL for glossy Ferrari, Pajero & wet road */}
      <NightEnvironmentIBL resolution={iblResolution} />
    </>
  );
};
