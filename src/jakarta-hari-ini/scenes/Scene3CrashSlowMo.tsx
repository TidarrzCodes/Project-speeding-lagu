import React, { useEffect, useMemo } from 'react';
import { Easing, interpolate, useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import { MinecraftCharacter } from '../MinecraftCharacter';
import { valueNoise1D } from '../prng';
import {
  ACT3_CRASH,
  ACT3_TOTAL_SIM_SECONDS,
  ACTS,
  getCrushProgress,
  getRangeProgress,
  getSimTimeSinceImpact,
} from '../timeline';
import type { CameraPose, Vec3 } from '../types';
import { PajeroVehicle, TruckVehicle } from '../Vehicles';
import { SlowMoCrashPuddleBurst } from '../WaterSplashFX';
import { CrashParticles, TireSpray } from '../WeatherFX';

/** Shared continuity constants matching Scene2Speeding at frame 2520. */
export const ACT3_SCROLL_Z = 780;
export const IMPACT_ORIGIN: Vec3 = [-0.45, 1.05, -2.35];
export const ACT3_PAJERO_START_POS: Vec3 = [-0.6, 0, 0];
export const ACT3_TRUCK_START_POS: Vec3 = [0.2, 0, -4.3];
export const ACT3_TRUCK_START_ROT_Y = 1.15;

export interface ActWorldState {
  readonly scrollZ: number;
  readonly showIntersection: boolean;
  readonly cameraZ: number;
  readonly rainCenter: Vec3;
  readonly speedStreaks: number;
}

// Local bounding corners of normalized Pajero (-Z forward, Y=0 grounded) for exact floor clearance.
const PAJERO_LOCAL_CORNERS: readonly Vec3[] = [
  [-1.04, 0.0, -2.0],
  [1.04, 0.0, -2.0],
  [-1.04, 0.0, 2.4],
  [1.04, 0.0, 2.4],
  [-1.04, 1.91, -1.7],
  [1.04, 1.91, -1.7],
  [-1.04, 1.91, 2.3],
  [1.04, 1.91, 2.3],
];

// Local bounding corners of scaled Si A ragdoll (scale 0.85, centered at origin via bodyOffset.y=-0.90)
// Guarantees head, hands, and feet NEVER sink below Y=0 asphalt at any tumble rotation.
const DRIVER_LOCAL_CORNERS: readonly Vec3[] = [
  [-0.36, -0.77, -0.24],
  [0.36, -0.77, -0.24],
  [-0.36, -0.77, 0.24],
  [0.36, -0.77, 0.24],
  [-0.36, 0.77, -0.24],
  [0.36, 0.77, -0.24],
  [-0.36, 0.77, 0.24],
  [0.36, 0.77, 0.24],
];

const _cornerVec = new THREE.Vector3();
const _cornerEuler = new THREE.Euler();

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Computes lowest world-Y offset among a set of local bounding corners under Euler XYZ. */
function computeMinCornerY(
  rotX: number,
  rotY: number,
  rotZ: number,
  corners: readonly Vec3[] = PAJERO_LOCAL_CORNERS,
): number {
  _cornerEuler.set(rotX, rotY, rotZ, 'XYZ');
  let minY = Infinity;
  for (let i = 0; i < corners.length; i++) {
    const c = corners[i];
    _cornerVec.set(c[0], c[1], c[2]).applyEuler(_cornerEuler);
    if (_cornerVec.y < minY) {
      minY = _cornerVec.y;
    }
  }
  return minY;
}

interface Act3CrashKinematics {
  readonly simTime: number;
  readonly simProgress: number;
  readonly crushAmount: number;
  readonly pajeroPos: Vec3;
  readonly pajeroRot: Vec3;
  readonly pajeroWheelDist: number;
  readonly pajeroHeadlightFlicker: number;
  readonly pajeroInteriorGlow: number;
  readonly driverPos: Vec3;
  readonly driverRot: Vec3;
  readonly driverUnconsciousBlend: number;
  readonly truckPos: Vec3;
  readonly truckRot: Vec3;
  readonly truckHazardOn: boolean;
  readonly impactEmberIntensity: number;
  readonly bounceSplashIntensity: number;
  readonly bounceSplashOrigin: Vec3;
}

/** Pure deterministic Act 3 crash kinematics with multi-bounce slam physics ("mental-mental dulu"). */
function computeAct3Kinematics(frame: number): Act3CrashKinematics {
  const t = getSimTimeSinceImpact(frame);
  const u = clamp01(t / ACT3_TOTAL_SIM_SECONDS);
  const crushAmount = getCrushProgress(frame);

  // Crushed Pajero single heavy slow-mo crash vault & skid settle (matches Act 4 WRECKED_PAJERO_POS/ROT exactly)
  const settle = smoothstep(0.72, 1.0, u);
  const pajeroRotX = -0.28 * smoothstep(0, 0.72, u) * (1 - settle) + 0.06 * settle;
  const pajeroRotY = -1.72 * Math.pow(u, 0.78);
  const pajeroRotZ =
    -1.04 * Math.pow(Math.min(1, u / 0.72), 0.85) * (1 - settle) + 0.14 * settle;

  const pajeroX = -0.6 + 2.05 * (1 - Math.pow(1 - u, 1.65)); // ends at exact +1.45
  const pajeroZ = -1.85 * (1 - Math.pow(1 - u, 1.55)); // ends at exact -1.85
  const rawPajeroY = u < 0.72 ? 2.45 * Math.sin((u / 0.72) * Math.PI) : 0.08;
  const minCornerY = computeMinCornerY(pajeroRotX, pajeroRotY, pajeroRotZ);
  const floorClearance = smoothstep(0, 0.04, t) * 0.05;
  const pajeroY = Math.max(rawPajeroY, Math.max(0.08 * settle, -minCornerY + floorClearance));

  // Wheels decelerate smoothly by angular momentum after impact
  const pajeroWheelDist = ACT3_SCROLL_Z + 14.0 * (1 - Math.exp(-t * 1.4));

  // Violent electrical headlight sputter right after impact
  const flickerWave = 0.5 + 0.5 * valueNoise1D(frame * 0.42, 'act3-headlight');
  const blackoutDip = valueNoise1D(frame * 0.19, 'act3-blackout') < -0.35 ? 0.12 : 1;
  const pajeroHeadlightFlicker =
    t < 0.03 ? 1 : clamp01(flickerWave * blackoutDip * (1.0 - 0.45 * u));
  const pajeroInteriorGlow = Math.max(0.28, 0.95 - 0.55 * u);

  // Si A: ejected from windshield -> 3 distinct, highly visible bounces ("terpental-pental")
  // directly across the wet perempatan asphalt, driven smoothly across Act 3 progress `p`
  // so every slam, splash, and rebound arc gets full slow-motion screen time.
  const p = getRangeProgress(frame, ACTS.ACT3);
  let driverX: number;
  let driverY: number;
  let driverZ: number;
  let driverRot: Vec3;
  let bounceSplashIntensity = 0;
  let bounceSplashOrigin: Vec3 = [-3.9, 0.08, -3.5];

  const TAU = Math.PI * 2;
  const FINAL_ROT_X = TAU + Math.PI * 0.5; // Lying flat on back (equivalent to Math.PI/2)
  const FINAL_ROT_Y = TAU + 0.55; // Matches Act 4 STRANDED rotation [0, 0.55, 0]
  const FINAL_ROT_Z = TAU; // Zero roll

  if (p < 0.28) {
    // Ejection arc soaring out of crushed Pajero windshield down onto wet asphalt
    const a = p / 0.28;
    driverX = 0.45 + (-3.8 - 0.45) * Math.pow(a, 0.88);
    driverY = 1.65 * (1 - a) + 0.34 * a + 2.3 * Math.sin(a * Math.PI);
    driverZ = -1.1 + (-3.75 - -1.1) * Math.pow(a, 0.85);
    driverRot = [0.4 + a * 2.2, -0.3 + a * 2.3, 0.3 + a * 2.1];
  } else if (p < 0.52) {
    // Bounce #1 on wet asphalt: slams at [-3.8, -3.75] and rebounds high (peak 1.65m)
    const a = (p - 0.28) / 0.24;
    driverX = -3.8 + (-2.95 - -3.8) * a;
    driverY = 0.34 + 1.65 * Math.sin(a * Math.PI);
    driverZ = -3.75 + (-3.2 - -3.75) * a;
    driverRot = [2.6 + a * 2.6, 2.0 + a * 2.5, 2.4 + a * 2.2];
    bounceSplashIntensity = Math.max(0, 2.2 * (1 - a * 1.8));
    bounceSplashOrigin = [-3.8, 0.08, -3.75];
  } else if (p < 0.74) {
    // Bounce #2 on wet asphalt: slams at [-2.95, -3.2] and bounces again (peak 0.95m)
    const a = (p - 0.52) / 0.22;
    driverX = -2.95 + (-2.25 - -2.95) * a;
    driverY = 0.32 + 0.95 * Math.sin(a * Math.PI);
    driverZ = -3.2 + (-2.78 - -3.2) * a;
    driverRot = [5.2 + a * 1.9, 4.5 + a * 1.8, 4.6 + a * 1.4];
    bounceSplashIntensity = Math.max(0, 1.65 * (1 - a * 1.9));
    bounceSplashOrigin = [-2.95, 0.08, -3.2];
  } else if (p < 0.9) {
    // Bounce #3 on wet asphalt: final low hop rotating cleanly onto his back (FINAL_ROT_X/Y/Z)
    const a = (p - 0.74) / 0.16;
    const rotEase = Easing.out(Easing.quad)(a);
    driverX = -2.25 + (-1.95 - -2.25) * a;
    driverY = 0.28 + 0.42 * Math.sin(a * Math.PI);
    driverZ = -2.78 + (-2.62 - -2.78) * a;
    driverRot = [
      7.1 + (FINAL_ROT_X - 7.1) * rotEase,
      6.3 + (FINAL_ROT_Y - 6.3) * rotEase,
      6.0 + (FINAL_ROT_Z - 6.0) * rotEase,
    ];
    bounceSplashIntensity = Math.max(0, 1.0 * (1 - a * 2.0));
    bounceSplashOrigin = [-2.25, 0.08, -2.78];
  } else {
    // Final wet-asphalt skid settle: stays flat on his back sliding smoothly into Act 4 STRANDED_POS
    const a = Easing.out(Easing.quad)((p - 0.9) / 0.1);
    driverX = -1.95 + (-1.85 - -1.95) * a;
    driverY = 0.27;
    driverZ = -2.62 + (-2.55 - -2.62) * a;
    driverRot = [FINAL_ROT_X, FINAL_ROT_Y, FINAL_ROT_Z];
    bounceSplashIntensity = Math.max(0, 0.4 * (1 - a));
    bounceSplashOrigin = [-1.95, 0.06, -2.62];
  }

  // Strictly enforce asphalt floor clearance against Si A's exact rotated ragdoll bounding box
  // so his head, arms, or legs can NEVER clip underground on any frame.
  const minDriverCornerY = computeMinCornerY(
    driverRot[0],
    driverRot[1],
    driverRot[2],
    DRIVER_LOCAL_CORNERS,
  );
  driverY = Math.max(driverY, Math.max(0.24, -minDriverCornerY + 0.03));
  const driverUnconsciousBlend = smoothstep(0.28, 0.72, p);

  // Heavy Canter truck rolls slightly forward under crash momentum & brakes to exact Act 4 STOPPED_TRUCK_POS
  const truckGlide = 1 - Math.pow(1 - p, 2.2);
  const suspensionJolt = Math.sin(t * 14) * Math.exp(-t * 4.5) * 0.055;
  const truckPos: Vec3 = [
    ACT3_TRUCK_START_POS[0] + (-0.35 - ACT3_TRUCK_START_POS[0]) * truckGlide, // ends at exact -0.35
    0,
    ACT3_TRUCK_START_POS[2] + (-5.85 - ACT3_TRUCK_START_POS[2]) * truckGlide, // ends at exact -5.85
  ];
  const truckRot: Vec3 = [
    suspensionJolt * 0.35,
    ACT3_TRUCK_START_ROT_Y + (1.18 - ACT3_TRUCK_START_ROT_Y) * truckGlide, // ends at exact 1.18
    suspensionJolt,
  ];
  const truckHazardOn = Math.floor(frame / 28) % 2 === 0;

  // Fiery impact spark rim-light + secondary metallic bounce flash when Pajero slams asphalt at u=0.62
  const secondarySlamFlash =
    u >= 0.6 && u <= 0.74 ? 5.5 * Math.exp(-(u - 0.62) * 28) : 0;
  const impactEmberIntensity =
    12.5 * Math.exp(-t * 4.0) + 2.6 * Math.exp(-t * 0.75) + secondarySlamFlash;

  return {
    simTime: t,
    simProgress: u,
    crushAmount,
    pajeroPos: [pajeroX, pajeroY, pajeroZ],
    pajeroRot: [pajeroRotX, pajeroRotY, pajeroRotZ],
    pajeroWheelDist,
    pajeroHeadlightFlicker,
    pajeroInteriorGlow,
    driverPos: [driverX, driverY, driverZ],
    driverRot,
    driverUnconsciousBlend,
    truckPos,
    truckRot,
    truckHazardOn,
    impactEmberIntensity,
    bounceSplashIntensity,
    bounceSplashOrigin,
  };
}

/**
 * Deterministic 120-degree bullet-time orbital camera around the Act 3 crash.
 * Keeps crushed tumbling Pajero, airborne Si A, glass shards, sparks, and truck
 * headlights framed heroically inside the 9:16 vertical viewport.
 */
export function getAct3CameraPose(frame: number): CameraPose {
  const p = getRangeProgress(frame, ACTS.ACT3);
  const k = computeAct3Kinematics(frame);

  // Act 3 Part 2 (p >= 0.24): Low-angle wet-asphalt tracking shot keeping Si A DEAD-CENTER
  // right before Bounce #1 hits the asphalt, following all 3 bounces ("terpental-pental")
  // and water splashes across the reflective asphalt with the wrecked Pajero & truck behind him.
  if (p >= 0.24) {
    const bp = smoothstep(0.24, 1.0, p);
    // Position camera low on the front-left side of Si A looking slightly diagonally across the asphalt
    // toward the wrecked Pajero & Canter truck so both Si A's bounce height and the wet road are crystal clear
    const camX = k.driverPos[0] + interpolate(bp, [0, 0.5, 1], [-2.55, -2.15, -1.65]);
    const camY = interpolate(bp, [0, 0.5, 1], [1.05, 1.25, 1.95]);
    const camZ = k.driverPos[2] + interpolate(bp, [0, 0.5, 1], [3.35, 3.15, 2.75]);

    // Subtle micro-jolt on each asphalt impact (p=0.28, 0.52, 0.74)
    const jolt1 = p >= 0.28 && p < 0.34 ? Math.sin((p - 0.28) * 180) * Math.exp(-(p - 0.28) * 45) * 0.14 : 0;
    const jolt2 = p >= 0.52 && p < 0.57 ? Math.sin((p - 0.52) * 180) * Math.exp(-(p - 0.52) * 50) * 0.09 : 0;
    const jolt3 = p >= 0.74 && p < 0.78 ? Math.sin((p - 0.74) * 180) * Math.exp(-(p - 0.74) * 55) * 0.05 : 0;
    const impactJolt = jolt1 + jolt2 + jolt3;

    return {
      position: [camX, camY + impactJolt, camZ],
      target: [
        k.driverPos[0] + 0.15,
        Math.max(0.24, k.driverPos[1] * 0.65 + 0.14),
        k.driverPos[2] - 0.1,
      ],
      fov: interpolate(bp, [0, 1], [54, 49]),
      roll: Math.sin(bp * Math.PI) * -0.045 + impactJolt * 0.18,
      fillLightIntensity: 1.65,
      fillLightDistance: 14,
      handheldIntensity: 0.36,
      shotId: 'act3-asphalt-bounce-track',
    };
  }

  // Act 3 Part 1 (p = 0..0.24): Hero bullet-time orbit in front/right of the impact
  const p1 = p / 0.24;
  const orbitEase = Easing.inOut(Easing.sin)(p1);
  const angle = 0.56 + 1.16 * orbitEase;

  const radius =
    interpolate(p1, [0, 0.5, 1], [6.85, 7.35, 7.15], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    }) +
    Math.sin(p1 * Math.PI) * 0.14;
  const camY = interpolate(p1, [0, 0.55, 1], [1.55, 2.75, 2.95], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const focusX = interpolate(p1, [0, 1], [-0.45, -0.58]);
  const focusY = interpolate(p1, [0, 0.6, 1], [1.65, 2.45, 2.25]);
  const focusZ = -1.75;

  return {
    position: [focusX + Math.sin(angle) * radius, camY, focusZ + Math.cos(angle) * radius],
    target: [focusX, focusY, focusZ],
    fov: interpolate(p1, [0, 0.5, 1], [56, 51, 50]),
    roll: Math.sin(p1 * Math.PI) * 0.08,
    fillLightIntensity: 1.4,
    fillLightDistance: 15,
    handheldIntensity: 0.34,
    shotId: 'act3-crash-slowmo-orbit',
  };
}

/** Deterministic world & rain state for Act 3 (road locked at crash perempatan, scrollZ=780). */
export function getAct3WorldState(frame: number): ActWorldState {
  const cam = getAct3CameraPose(frame);
  return {
    scrollZ: ACT3_SCROLL_Z,
    showIntersection: true,
    cameraZ: cam.position[2],
    rainCenter: [-0.6, 0, -1.8],
    speedStreaks: 0,
  };
}

/**
 * Act 3 (Frames 2520..3540, 2:08-2:25):
 * Extreme slow-motion collision between Pajero and Canter truck, procedural front
 * vertex crush, airborne tumbling Pajero & ejected Si A ragdoll, and 395 crash particles.
 */
export const Scene3CrashSlowMo: React.FC<{ readonly splashDensity?: number }> = ({
  splashDensity = 1,
}) => {
  const frame = useCurrentFrame();
  const k = computeAct3Kinematics(frame);

  // Soft radial-gradient contact shadow texture (no hard polygon disc edges on wet asphalt)
  const softShadowTex = useMemo(() => {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    g.addColorStop(0, 'rgba(2, 4, 10, 0.72)');
    g.addColorStop(0.55, 'rgba(2, 4, 10, 0.34)');
    g.addColorStop(1, 'rgba(2, 4, 10, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }, []);

  useEffect(() => {
    return () => {
      softShadowTex?.dispose();
    };
  }, [softShadowTex]);

  return (
    <group name="scene3-crash-slowmo">
      {/* Crushed Pajero rebounding and barrel-rolling slowly in mid-air */}
      <PajeroVehicle
        position={k.pajeroPos}
        rotation={k.pajeroRot}
        wheelDistance={k.pajeroWheelDist}
        crushAmount={k.crushAmount}
        headlightFlicker={k.pajeroHeadlightFlicker}
        interiorLightIntensity={k.pajeroInteriorGlow}
        lights={{
          headlights: 1.25,
          brakeLights: 0.75,
        }}
      />

      {/* Si A ejected airborne & bouncing across wet asphalt in slow-motion ragdoll pose */}
      <MinecraftCharacter
        characterId="pajeroDriver"
        position={k.driverPos}
        rotation={k.driverRot}
        scale={0.85}
        preset="ragdoll-airborne"
        presetProgress={k.simTime}
        fromExpression="shocked"
        expression="unconscious"
        expressionBlend={k.driverUnconsciousBlend}
        expressionOpacity={0.95}
      />

      {/* Soft feathered asphalt contact shadow directly beneath Si A so bounce height reads naturally */}
      {softShadowTex && (
        <mesh
          position={[k.driverPos[0], 0.015, k.driverPos[2]]}
          rotation={[-Math.PI / 2, 0, 0]}
          scale={[
            0.95 + k.driverPos[1] * 0.3,
            0.95 + k.driverPos[1] * 0.3,
            1,
          ]}
        >
          <planeGeometry args={[1.25, 1.25]} />
          <meshBasicMaterial
            map={softShadowTex}
            transparent
            opacity={Math.max(0.14, 0.85 * Math.exp(-k.driverPos[1] * 0.72))}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Heavy Canter truck recoiling with dented rear cargo bed, blazing headlights & amber hazards */}
      <TruckVehicle
        position={k.truckPos}
        rotation={k.truckRot}
        crushAmount={k.crushAmount}
        hazardOn={k.truckHazardOn}
        lights={{
          headlights: 1.45,
          brakeLights: 0.9,
        }}
      />

      {/* Warm amber/orange collision spark bounce illuminating airborne Si A & glass shards */}
      <pointLight
        position={[IMPACT_ORIGIN[0], IMPACT_ORIGIN[1] + 0.55, IMPACT_ORIGIN[2] + 0.35]}
        color="#ff9438"
        intensity={k.impactEmberIntensity * 1.35}
        distance={18}
        decay={1.6}
      />

      {/* Multi-layered volumetric slow-motion impact fireball & incandescent plasma core */}
      {k.simTime < 0.72 && (
        <group position={IMPACT_ORIGIN}>
          {/* Incandescent white-gold core */}
          <mesh scale={0.35 + k.simTime * 2.4}>
            <icosahedronGeometry args={[0.65, 2]} />
            <meshBasicMaterial
              color="#fff4d6"
              transparent
              opacity={Math.max(0, 0.85 * Math.exp(-k.simTime * 5.2))}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
          {/* Expanding fiery orange-amber plasma bloom */}
          <mesh scale={0.55 + k.simTime * 3.8}>
            <icosahedronGeometry args={[0.85, 2]} />
            <meshBasicMaterial
              color="#ff7a1f"
              transparent
              opacity={Math.max(0, 0.52 * Math.exp(-k.simTime * 3.4))}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
          {/* Outer crimson ember heat halo */}
          <mesh scale={0.8 + k.simTime * 5.2}>
            <sphereGeometry args={[0.95, 16, 12]} />
            <meshBasicMaterial
              color="#ff3b14"
              transparent
              opacity={Math.max(0, 0.24 * Math.exp(-k.simTime * 2.8))}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
        </group>
      )}

      {/* Strong camera-side rim accent separating airborne Si A cleanly against night sky */}
      <pointLight
        position={[k.driverPos[0] + 1.5, k.driverPos[1] + 0.85, k.driverPos[2] + 0.9]}
        color="#d4e6ff"
        intensity={3.4}
        distance={8.5}
        decay={1.4}
      />

      {/* Deterministic slow-motion glass shards, glowing sparks, metal car debris, and impact smoke */}
      <CrashParticles
        origin={IMPACT_ORIGIN}
        impactFrame={ACT3_CRASH.IMPACT_FRAME}
        active
      />

      {/* Dramatic 0.08x Slow-Mo Impact Puddle Burst: erupting water sheets & 540 bokeh droplets */}
      <SlowMoCrashPuddleBurst
        origin={[IMPACT_ORIGIN[0], 0.04, IMPACT_ORIGIN[2]]}
        impactFrame={ACT3_CRASH.IMPACT_FRAME}
        splashDensity={splashDensity}
      />

      {/* Wet curb/asphalt impact splash burst each time Si A bounces on the ground */}
      {k.bounceSplashIntensity > 0.02 && (
        <TireSpray
          origin={k.bounceSplashOrigin}
          intensity={k.bounceSplashIntensity}
          wheelTrackHalfWidth={0.35}
        />
      )}
    </group>
  );
};

export default Scene3CrashSlowMo;
