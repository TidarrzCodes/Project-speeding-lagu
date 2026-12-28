import React, { useEffect, useMemo } from 'react';
import { interpolate, useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import type { Vec3 } from '../jakarta-hari-ini/types';
import { VolumetricCone } from '../jakarta-hari-ini/VolumetricCone';
import { TireWaterSpray3Layer } from '../jakarta-hari-ini/WaterSplashFX';
import {
  evaluateAmbulancePose,
  evaluateFireTruckPose,
  evaluatePolicePose,
  getEmergencySirenState,
  PART2_CUES,
} from './timelinePart2';

export interface EmergencyVehicles3DProps {
  readonly splashDensity?: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function createLiveryTexture(kind: 'police' | 'ambulance' | 'fire'): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  }

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    if (kind === 'police') {
      ctx.fillStyle = '#121c30';
      ctx.fillRect(0, 0, 512, 192);
      ctx.fillStyle = '#e6ecf5';
      ctx.fillRect(0, 28, 512, 118);
      ctx.fillStyle = '#1d4ed8';
      ctx.fillRect(0, 126, 512, 22);
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(0, 24, 512, 10);

      ctx.fillStyle = '#0f172a';
      ctx.font = '800 68px "Inter", "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('POLISI', 256, 82);
    } else if (kind === 'ambulance') {
      ctx.fillStyle = '#eaedf2';
      ctx.fillRect(0, 0, 512, 192);
      ctx.fillStyle = '#c81e2b';
      ctx.fillRect(0, 134, 512, 34);

      ctx.fillStyle = '#c81e2b';
      ctx.fillRect(62, 40, 22, 66);
      ctx.fillRect(40, 62, 66, 22);

      ctx.fillStyle = '#162032';
      ctx.font = '800 56px "Inter", "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('AMBULANS', 128, 76);
    } else {
      ctx.fillStyle = '#b41923';
      ctx.fillRect(0, 0, 512, 192);
      // Reflective yellow safety band across bottom
      ctx.fillStyle = '#eab308';
      ctx.fillRect(0, 136, 512, 28);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 128, 512, 8);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '800 68px "Inter", "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('DAMKAR', 256, 76);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Soft radial rain-mist halo texture (128x128) used onTHREE.Sprite beacons so distant
 * sirens & headlights at 40m-85m visibly pierce the night rain without HDR Bloom NaN overflow.
 */
function createRainHaloTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  }

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
    grad.addColorStop(0, 'rgba(235, 245, 255, 0.92)');
    grad.addColorStop(0.22, 'rgba(215, 232, 255, 0.52)');
    grad.addColorStop(0.55, 'rgba(180, 208, 250, 0.16)');
    grad.addColorStop(1, 'rgba(140, 175, 235, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const RainGlowHaloSprite: React.FC<{
  readonly position: Vec3;
  readonly color: string;
  readonly size: number;
  readonly opacity: number;
  readonly haloTex: THREE.Texture;
}> = ({ position, color, size, opacity, haloTex }) => {
  const clampedOp = clamp(opacity, 0, 0.62);
  return (
    <sprite
      visible={clampedOp > 0.004}
      position={position}
      scale={[size, size, 1]}
      frustumCulled={false}
    >
      <spriteMaterial
        map={haloTex}
        color={color}
        transparent
        opacity={clampedOp}
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped
      />
    </sprite>
  );
};

/**
 * Permanently mounted Roof Siren Lightbar + Atmospheric Rain-Scatter Halos + Soft Volumetric Cones.
 */
const SirenLightbarRig: React.FC<{
  readonly position: Vec3;
  readonly barWidth?: number;
  readonly redIntensity: number;
  readonly blueIntensity: number;
  readonly sweepAngle: number;
  readonly haloScale?: number;
  readonly haloTex: THREE.Texture;
  readonly phaseOffset?: number;
}> = ({
  position,
  barWidth = 1.16,
  redIntensity,
  blueIntensity,
  sweepAngle,
  haloScale = 1,
  haloTex,
  phaseOffset = 0,
}) => {
  const redVal = clamp(redIntensity, 0, 1);
  const blueVal = clamp(blueIntensity, 0, 1);
  const angle = sweepAngle + phaseOffset;

  return (
    <group position={position} frustumCulled={false}>
      <mesh position={[0, -0.03, 0]} frustumCulled={false}>
        <boxGeometry args={[barWidth, 0.05, 0.24]} />
        <meshStandardMaterial color="#111620" roughness={0.35} metalness={0.75} />
      </mesh>

      <mesh position={[-barWidth * 0.27, 0.035, 0]} frustumCulled={false}>
        <boxGeometry args={[barWidth * 0.42, 0.085, 0.22]} />
        <meshStandardMaterial
          color="#b8182d"
          emissive="#ff2038"
          emissiveIntensity={0.12 + redVal * 1.65}
          roughness={0.16}
          toneMapped
        />
      </mesh>

      <mesh position={[barWidth * 0.27, 0.035, 0]} frustumCulled={false}>
        <boxGeometry args={[barWidth * 0.42, 0.085, 0.22]} />
        <meshStandardMaterial
          color="#1854b8"
          emissive="#2678ff"
          emissiveIntensity={0.12 + blueVal * 1.65}
          roughness={0.16}
          toneMapped
        />
      </mesh>

      {/* Atmospheric rain-mist strobe halos visible from 85m away down the rainy highway */}
      <RainGlowHaloSprite
        position={[-barWidth * 0.27, 0.1, 0]}
        color="#ff2e4c"
        size={2.15 * haloScale}
        opacity={0.54 * redVal}
        haloTex={haloTex}
      />
      <RainGlowHaloSprite
        position={[barWidth * 0.27, 0.1, 0]}
        color="#2e88ff"
        size={2.15 * haloScale}
        opacity={0.54 * blueVal}
        haloTex={haloTex}
      />

      {/* Sweeping Soft Radial-Falloff Volumetric Cones */}
      <group
        position={[-barWidth * 0.27, 0.06, 0]}
        rotation={[0, angle, 0]}
        frustumCulled={false}
      >
        <VolumetricCone
          position={[0, 0.16, -3.8]}
          rotation={[Math.PI * 0.5 - 0.07, 0, 0]}
          radius={2.25}
          length={8.0}
          color="#ff2b44"
          opacity={0.23 * redVal}
          fresnelPower={2.45}
          attenuation={2.1}
        />
      </group>

      <group
        position={[barWidth * 0.27, 0.06, 0]}
        rotation={[0, -angle + Math.PI * 0.65, 0]}
        frustumCulled={false}
      >
        <VolumetricCone
          position={[0, 0.16, -3.8]}
          rotation={[Math.PI * 0.5 - 0.07, 0, 0]}
          radius={2.25}
          length={8.0}
          color="#2b82ff"
          opacity={0.23 * blueVal}
          fresnelPower={2.45}
          attenuation={2.1}
        />
      </group>
    </group>
  );
};

const WheelAssembly: React.FC<{
  readonly position: Vec3;
  readonly radius: number;
  readonly spinRad: number;
  readonly steerY?: number;
}> = ({ position, radius, spinRad, steerY = 0 }) => (
  <group position={position} rotation={[0, steerY, 0]} frustumCulled={false}>
    <group rotation={[spinRad, 0, 0]} frustumCulled={false}>
      {/* Rubber tire carcass */}
      <mesh rotation={[0, 0, Math.PI * 0.5]} castShadow frustumCulled={false}>
        <cylinderGeometry args={[radius, radius, 0.25, 22]} />
        <meshStandardMaterial color="#12151c" roughness={0.68} metalness={0.12} />
      </mesh>
      {/* Inner recessed rim barrel */}
      <mesh rotation={[0, 0, Math.PI * 0.5]} frustumCulled={false}>
        <cylinderGeometry args={[radius * 0.64, radius * 0.64, 0.256, 18]} />
        <meshStandardMaterial color="#1f2632" roughness={0.42} metalness={0.72} />
      </mesh>
      {/* Alloy wheel outer lip ring */}
      {([-0.126, 0.126] as const).map((lx, idx) => (
        <mesh key={idx} position={[lx, 0, 0]} rotation={[0, Math.PI * 0.5, 0]} frustumCulled={false}>
          <torusGeometry args={[radius * 0.6, 0.018, 6, 18]} />
          <meshStandardMaterial color="#aeb8c7" roughness={0.22} metalness={0.86} />
        </mesh>
      ))}
      {/* 5-spoke metallic alloy rim */}
      {[0, 1, 2, 3, 4].map((s) => (
        <mesh
          key={`sp-${s}`}
          rotation={[s * ((Math.PI * 2) / 5), 0, 0]}
          frustumCulled={false}
        >
          <boxGeometry args={[0.264, radius * 1.12, 0.036]} />
          <meshStandardMaterial color="#9aa6b8" roughness={0.24} metalness={0.84} />
        </mesh>
      ))}
      {/* Center hub cap */}
      <mesh rotation={[0, 0, Math.PI * 0.5]} frustumCulled={false}>
        <cylinderGeometry args={[radius * 0.2, radius * 0.2, 0.272, 12]} />
        <meshStandardMaterial color="#cfd7e6" roughness={0.18} metalness={0.88} />
      </mesh>
    </group>
  </group>
);

/**
 * Police Patrol Cruiser & Medical Ambulance — both pre-mounted from frame 0 at the far North (-Z)
 * end of the connected main avenue with frustumCulled={false}, piercing the rain together at 0:42-0:46
 * and arriving in staggered tactical formation (Police first at 0:49.0, Ambulance at 0:51.7).
 */
export const EmergencyVehicles3D: React.FC<EmergencyVehicles3DProps> = ({
  splashDensity = 1,
}) => {
  const frame = useCurrentFrame();
  const siren = getEmergencySirenState(frame);

  const textures = useMemo(() => {
    return {
      police: createLiveryTexture('police'),
      ambulance: createLiveryTexture('ambulance'),
      fire: createLiveryTexture('fire'),
      halo: createRainHaloTexture(),
    };
  }, []);

  useEffect(() => {
    return () => {
      textures.police.dispose();
      textures.ambulance.dispose();
      textures.fire.dispose();
      textures.halo.dispose();
    };
  }, [textures]);

  const beamEnvelope = interpolate(
    frame,
    [PART2_CUES.emergencySirenStartFrame - 40, PART2_CUES.emergencySirenStartFrame + 40],
    [0.08, 1.0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  // 1. Police Cruiser leads convoy along -Z avenue -> brakes first into [+1.55, 0, -6.8] at frame 2940
  const police = evaluatePolicePose(frame);

  // 2. Ambulance trails in adjacent outer lane -> brakes into [+4.45, 0, -2.2] at frame 3100
  const amb = evaluateAmbulancePose(frame);

  // 3. Fire Truck (DAMKAR) arrives behind Ambulance -> brakes into [+5.4, 0, -11.4] at frame 3200
  const fireTruck = evaluateFireTruckPose(frame);

  // Boost rain-scatter halo scale slightly while vehicles are 25m-80m away so distant lights cut vividly through rain
  const policeHaloScale = interpolate(police.pos[2], [-75, -22, -7], [1.65, 1.2, 0.85], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const ambHaloScale = interpolate(amb.pos[2], [-90, -25, -3], [1.7, 1.22, 0.88], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const fireHaloScale = interpolate(fireTruck.pos[2], [-110, -32, -11], [1.75, 1.25, 0.9], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const ambRed = siren.blueIntensity;
  const ambBlue = siren.redIntensity;
  const fireRed = siren.redIntensity;
  const fireAlt = siren.blueIntensity;

  const policeBraking =
    frame >= PART2_CUES.policeStopFrame - 125 && frame <= PART2_CUES.policeStopFrame + 45;
  const ambBraking =
    frame >= PART2_CUES.ambulanceStopFrame - 130 && frame <= PART2_CUES.ambulanceStopFrame + 45;
  const fireBraking =
    frame >= PART2_CUES.fireTruckStopFrame - 130 && frame <= PART2_CUES.fireTruckStopFrame + 45;

  const policeSpray = clamp((police.speedMps - 1.5) / 14, 0, 0.95);
  const ambSpray = clamp((amb.speedMps - 1.5) / 14, 0, 0.95);
  const fireSpray = clamp((fireTruck.speedMps - 1.5) / 14, 0, 0.95);

  return (
    <group name="part2-emergency-vehicles-3d" frustumCulled={false}>
      {/* ==================== 1. HIGHWAY PATROL POLICE CRUISER (Arrives First) ==================== */}
      <group
        position={police.pos}
        rotation={[0, police.rotY, 0]}
        frustumCulled={false}
      >
        <group
          rotation={[police.pitch, 0, police.roll]}
          frustumCulled={false}
        >
          {/* Main lower chassis body */}
          <mesh position={[0, 0.56, 0]} castShadow receiveShadow frustumCulled={false}>
            <boxGeometry args={[1.92, 0.54, 4.65]} />
            <meshStandardMaterial
              color="#101a2e"
              roughness={0.18}
              metalness={0.65}
              envMapIntensity={1.55}
            />
          </mesh>

          {/* White center hood / door accent deck */}
          <mesh position={[0, 0.82, 0.14]} frustumCulled={false}>
            <boxGeometry args={[1.88, 0.06, 2.38]} />
            <meshStandardMaterial color="#e4eaf2" roughness={0.22} metalness={0.42} />
          </mesh>

          {/* Sculpted front hood power-bulge & dark radiator grille */}
          <mesh position={[0, 0.85, -1.62]} rotation={[0.04, 0, 0]} frustumCulled={false}>
            <boxGeometry args={[1.48, 0.06, 1.18]} />
            <meshStandardMaterial color="#142038" roughness={0.18} metalness={0.68} />
          </mesh>
          <mesh position={[0, 0.56, -2.33]} frustumCulled={false}>
            <boxGeometry args={[1.08, 0.26, 0.05]} />
            <meshStandardMaterial color="#090d14" roughness={0.55} metalness={0.45} />
          </mesh>
          {([0.62, 0.56, 0.5] as const).map((gy, i) => (
            <mesh key={`pg-${i}`} position={[0, gy, -2.355]} frustumCulled={false}>
              <boxGeometry args={[1.02, 0.022, 0.02]} />
              <meshStandardMaterial color="#6e7a8c" roughness={0.32} metalness={0.78} />
            </mesh>
          ))}

          {/* Matte dark lower side skirts & front/rear bumper valence */}
          <mesh position={[0, 0.29, -2.28]} frustumCulled={false}>
            <boxGeometry args={[1.94, 0.16, 0.22]} />
            <meshStandardMaterial color="#0e121a" roughness={0.62} metalness={0.25} />
          </mesh>
          <mesh position={[0, 0.3, 2.28]} frustumCulled={false}>
            <boxGeometry args={[1.94, 0.18, 0.22]} />
            <meshStandardMaterial color="#0e121a" roughness={0.62} metalness={0.25} />
          </mesh>
          {([-0.96, 0.96] as const).map((sx, idx) => (
            <React.Fragment key={`pside-${idx}`}>
              {/* Lower side skirt */}
              <mesh position={[sx, 0.27, -0.02]} frustumCulled={false}>
                <boxGeometry args={[0.06, 0.12, 2.08]} />
                <meshStandardMaterial color="#0e121a" roughness={0.65} metalness={0.22} />
              </mesh>
              {/* Side-view mirrors */}
              <mesh position={[sx + (sx > 0 ? 0.1 : -0.1), 0.92, -0.66]} frustumCulled={false}>
                <boxGeometry args={[0.2, 0.12, 0.14]} />
                <meshStandardMaterial color="#101a2e" roughness={0.22} metalness={0.6} />
              </mesh>
              {/* Front & rear door handles */}
              {([-0.08, 0.86] as const).map((hz, hi) => (
                <mesh key={`pdh-${idx}-${hi}`} position={[sx + (sx > 0 ? 0.02 : -0.02), 0.74, hz]} frustumCulled={false}>
                  <boxGeometry args={[0.03, 0.035, 0.16]} />
                  <meshStandardMaterial color="#b4bfce" roughness={0.25} metalness={0.85} />
                </mesh>
              ))}
              {/* Wheel-arch fender flares */}
              {([-1.42, 1.38] as const).map((wz, wi) => (
                <mesh key={`pff-${idx}-${wi}`} position={[sx, 0.56, wz]} frustumCulled={false}>
                  <boxGeometry args={[0.08, 0.22, 0.86]} />
                  <meshStandardMaterial color="#101622" roughness={0.38} metalness={0.45} />
                </mesh>
              ))}
            </React.Fragment>
          ))}

          {/* Rear trunk deck spoiler + reflective POLISI stripe + dual chrome exhaust tips */}
          <mesh position={[0, 0.9, 2.14]} frustumCulled={false}>
            <boxGeometry args={[1.66, 0.045, 0.24]} />
            <meshStandardMaterial color="#0f1728" roughness={0.22} metalness={0.68} />
          </mesh>
          {([-0.68, 0.68] as const).map((sx, i) => (
            <mesh key={`psp-${i}`} position={[sx, 0.84, 2.14]} frustumCulled={false}>
              <boxGeometry args={[0.06, 0.1, 0.16]} />
              <meshStandardMaterial color="#0f1728" roughness={0.22} metalness={0.68} />
            </mesh>
          ))}
          <mesh position={[0, 0.58, 2.332]} frustumCulled={false}>
            <boxGeometry args={[1.86, 0.08, 0.02]} />
            <meshStandardMaterial color="#1d4ed8" roughness={0.28} metalness={0.35} />
          </mesh>
          <mesh position={[0, 0.64, 2.332]} frustumCulled={false}>
            <boxGeometry args={[1.86, 0.035, 0.02]} />
            <meshStandardMaterial color="#dc2626" roughness={0.28} metalness={0.35} />
          </mesh>
          {/* Rear license plate */}
          <mesh position={[0, 0.44, 2.34]} frustumCulled={false}>
            <boxGeometry args={[0.42, 0.14, 0.02]} />
            <meshStandardMaterial color="#d8e0eb" roughness={0.32} metalness={0.4} />
          </mesh>
          {/* Dual chrome exhaust tips */}
          {([-0.58, 0.58] as const).map((ex, i) => (
            <mesh key={`pex-${i}`} position={[ex, 0.24, 2.36]} rotation={[Math.PI * 0.5, 0, 0]} frustumCulled={false}>
              <cylinderGeometry args={[0.055, 0.055, 0.14, 12]} />
              <meshStandardMaterial color="#b8c4d4" roughness={0.18} metalness={0.9} />
            </mesh>
          ))}
          {/* Rear trunk radio whip antenna */}
          <mesh position={[-0.72, 1.38, 1.98]} rotation={[0.08, 0, 0]} frustumCulled={false}>
            <cylinderGeometry args={[0.01, 0.014, 0.96, 6]} />
            <meshStandardMaterial color="#1c222e" roughness={0.4} metalness={0.8} />
          </mesh>

          {([-0.968, 0.968] as const).map((dx, idx) => (
            <mesh
              key={idx}
              position={[dx, 0.56, -0.05]}
              rotation={[0, dx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5, 0]}
              frustumCulled={false}
            >
              <planeGeometry args={[2.35, 0.48]} />
              <meshStandardMaterial
                map={textures.police}
                roughness={0.22}
                metalness={0.35}
              />
            </mesh>
          ))}

          {/* Upper greenhouse cabin with tinted glass & B/C window pillars */}
          <mesh position={[0, 1.09, 0.14]} castShadow receiveShadow frustumCulled={false}>
            <boxGeometry args={[1.64, 0.52, 2.28]} />
            <meshStandardMaterial color="#e4eaf2" roughness={0.2} metalness={0.42} />
          </mesh>
          <mesh position={[0, 1.08, 0.14]} frustumCulled={false}>
            <boxGeometry args={[1.67, 0.42, 2.16]} />
            <meshStandardMaterial color="#09101a" roughness={0.07} metalness={0.78} />
          </mesh>
          {/* Dark B-pillar separating front & rear side windows */}
          <mesh position={[0, 1.08, 0.22]} frustumCulled={false}>
            <boxGeometry args={[1.69, 0.44, 0.12]} />
            <meshStandardMaterial color="#101826" roughness={0.3} metalness={0.5} />
          </mesh>
          {/* Rear window deck strobe lights (red/blue) */}
          <mesh position={[-0.46, 0.92, 1.24]} frustumCulled={false}>
            <boxGeometry args={[0.28, 0.08, 0.06]} />
            <meshStandardMaterial
              color="#b8182d"
              emissive="#ff243c"
              emissiveIntensity={0.14 + siren.redIntensity * 1.45}
              toneMapped
            />
          </mesh>
          <mesh position={[0.46, 0.92, 1.24]} frustumCulled={false}>
            <boxGeometry args={[0.28, 0.08, 0.06]} />
            <meshStandardMaterial
              color="#1854b8"
              emissive="#287aff"
              emissiveIntensity={0.14 + siren.blueIntensity * 1.45}
              toneMapped
            />
          </mesh>

          {/* Tactical multi-bar steel front push bumper / bullbar */}
          <group position={[0, 0.5, -2.4]} frustumCulled={false}>
            {([-0.46, 0.46] as const).map((bx, i) => (
              <mesh key={`pbv-${i}`} position={[bx, 0, 0]} castShadow frustumCulled={false}>
                <boxGeometry args={[0.1, 0.58, 0.12]} />
                <meshStandardMaterial color="#0d1117" roughness={0.42} metalness={0.74} />
              </mesh>
            ))}
            {([-0.14, 0.04, 0.22] as const).map((by, i) => (
              <mesh key={`pbh-${i}`} position={[0, by, -0.02]} frustumCulled={false}>
                <boxGeometry args={[1.08, 0.06, 0.08]} />
                <meshStandardMaterial color="#121720" roughness={0.38} metalness={0.76} />
              </mesh>
            ))}
          </group>

          {/* High-Beam Headlights + Rain-Scatter Halos + Long Soft Volumetric Cones */}
          {([-0.68, 0.68] as const).map((hx, idx) => (
            <React.Fragment key={idx}>
              <mesh position={[hx, 0.58, -2.33]} frustumCulled={false}>
                <boxGeometry args={[0.32, 0.14, 0.04]} />
                <meshStandardMaterial
                  color="#e8f3ff"
                  emissive="#cce4ff"
                  emissiveIntensity={0.25 + 1.4 * beamEnvelope}
                  toneMapped
                />
              </mesh>
              <RainGlowHaloSprite
                position={[hx, 0.58, -2.42]}
                color="#dceeff"
                size={1.35 * policeHaloScale}
                opacity={0.46 * beamEnvelope}
                haloTex={textures.halo}
              />
              <VolumetricCone
                position={[hx, 0.44, -7.1]}
                rotation={[Math.PI * 0.5 - 0.04, 0, 0]}
                radius={1.55}
                length={9.6}
                color="#dceeff"
                opacity={0.21 * beamEnvelope}
                fresnelPower={2.2}
              />
            </React.Fragment>
          ))}

          {([-0.68, 0.68] as const).map((tx, idx) => (
            <mesh key={idx} position={[tx, 0.62, 2.33]} frustumCulled={false}>
              <boxGeometry args={[0.36, 0.14, 0.04]} />
              <meshStandardMaterial
                color="#e11d2e"
                emissive="#ff1e30"
                emissiveIntensity={policeBraking ? 1.75 : 1.15}
                toneMapped
              />
            </mesh>
          ))}

          <SirenLightbarRig
            position={[0, 1.39, 0.06]}
            barWidth={1.22}
            redIntensity={siren.redIntensity}
            blueIntensity={siren.blueIntensity}
            sweepAngle={siren.sweepAngleRad}
            haloScale={policeHaloScale}
            haloTex={textures.halo}
          />
        </group>

        <WheelAssembly
          position={[-0.92, 0.34, -1.42]}
          radius={0.34}
          spinRad={-police.distanceTraveled / 0.34}
          steerY={police.steerY}
        />
        <WheelAssembly
          position={[0.92, 0.34, -1.42]}
          radius={0.34}
          spinRad={-police.distanceTraveled / 0.34}
          steerY={police.steerY}
        />
        <WheelAssembly
          position={[-0.92, 0.34, 1.38]}
          radius={0.34}
          spinRad={-police.distanceTraveled / 0.34}
        />
        <WheelAssembly
          position={[0.92, 0.34, 1.38]}
          radius={0.34}
          spinRad={-police.distanceTraveled / 0.34}
        />

        <pointLight
          position={[0, 1.85, -0.5]}
          color={siren.redIntensity >= siren.blueIntensity ? '#ff2b44' : '#2b82ff'}
          intensity={3.8 * Math.max(siren.redIntensity, siren.blueIntensity)}
          distance={17}
          decay={2}
        />
      </group>

      {/* Wet-asphalt tire spray permanently mounted from frame 0 for Police Cruiser */}
      {splashDensity > 0 && (
        <TireWaterSpray3Layer
          position={police.pos}
          rotationY={police.rotY}
          intensity={policeSpray}
          splashDensity={splashDensity * 0.75}
        />
      )}

      {/* ==================== 2. MEDICAL EMERGENCY AMBULANCE (Follows Police into TKP) ==================== */}
      <group
        position={amb.pos}
        rotation={[0, amb.rotY, 0]}
        frustumCulled={false}
      >
        <group
          rotation={[amb.pitch, 0, amb.roll]}
          frustumCulled={false}
        >
          {/* Detailed Forward Cab */}
          <mesh position={[0, 0.94, -1.85]} castShadow receiveShadow frustumCulled={false}>
            <boxGeometry args={[2.12, 1.24, 1.75]} />
            <meshStandardMaterial color="#e8edf5" roughness={0.22} metalness={0.34} />
          </mesh>
          {/* Roof aerodynamic air-fairing bridging cab into tall medical box */}
          <mesh position={[0, 1.78, -1.48]} rotation={[-0.48, 0, 0]} frustumCulled={false}>
            <boxGeometry args={[2.1, 0.58, 0.96]} />
            <meshStandardMaterial color="#eaeef5" roughness={0.24} metalness={0.3} />
          </mesh>
          {/* Tinted windshield + side cab windows */}
          <mesh position={[0, 1.22, -2.73]} frustumCulled={false}>
            <boxGeometry args={[1.88, 0.58, 0.04]} />
            <meshStandardMaterial color="#0b1320" roughness={0.07} metalness={0.8} />
          </mesh>
          <mesh position={[0, 1.22, -1.85]} frustumCulled={false}>
            <boxGeometry args={[2.15, 0.48, 1.15]} />
            <meshStandardMaterial color="#0b1320" roughness={0.08} metalness={0.76} />
          </mesh>
          {/* Front grille slats & crimson nose band */}
          <mesh position={[0, 0.62, -2.74]} frustumCulled={false}>
            <boxGeometry args={[2.14, 0.24, 0.04]} />
            <meshStandardMaterial color="#c81e2b" roughness={0.26} metalness={0.25} />
          </mesh>
          <mesh position={[0, 0.46, -2.75]} frustumCulled={false}>
            <boxGeometry args={[1.22, 0.22, 0.05]} />
            <meshStandardMaterial color="#141821" roughness={0.58} metalness={0.45} />
          </mesh>
          {/* Matte dark front bumper */}
          <mesh position={[0, 0.34, -2.74]} frustumCulled={false}>
            <boxGeometry args={[2.18, 0.2, 0.22]} />
            <meshStandardMaterial color="#181d26" roughness={0.62} metalness={0.28} />
          </mesh>

          {/* Cab side-view mirrors on bracket arms & door handles */}
          {([-1.08, 1.08] as const).map((sx, idx) => (
            <React.Fragment key={`ac-${idx}`}>
              <mesh position={[sx + (sx > 0 ? 0.14 : -0.14), 1.14, -2.18]} frustumCulled={false}>
                <boxGeometry args={[0.12, 0.34, 0.14]} />
                <meshStandardMaterial color="#181d26" roughness={0.5} metalness={0.45} />
              </mesh>
              <mesh position={[sx + (sx > 0 ? 0.05 : -0.05), 1.14, -2.18]} frustumCulled={false}>
                <boxGeometry args={[0.14, 0.04, 0.04]} />
                <meshStandardMaterial color="#202733" roughness={0.45} metalness={0.7} />
              </mesh>
              <mesh position={[sx, 0.84, -1.5]} frustumCulled={false}>
                <boxGeometry args={[0.04, 0.04, 0.16]} />
                <meshStandardMaterial color="#1c222d" roughness={0.42} metalness={0.6} />
              </mesh>
            </React.Fragment>
          ))}

          {/* Main tall medical box body */}
          <mesh position={[0, 1.36, 0.65]} castShadow receiveShadow frustumCulled={false}>
            <boxGeometry args={[2.26, 1.94, 3.45]} />
            <meshStandardMaterial color="#eaeef5" roughness={0.24} metalness={0.28} />
          </mesh>
          {/* Dark protective lower side skirts & fender flares */}
          {([-1.135, 1.135] as const).map((sx, idx) => (
            <React.Fragment key={`ab-${idx}`}>
              <mesh position={[sx, 0.42, 0.65]} frustumCulled={false}>
                <boxGeometry args={[0.06, 0.22, 3.42]} />
                <meshStandardMaterial color="#1a1f29" roughness={0.62} metalness={0.25} />
              </mesh>
              {/* Crimson reflective upper trim line */}
              <mesh position={[sx, 2.18, 0.65]} frustumCulled={false}>
                <boxGeometry args={[0.03, 0.09, 3.42]} />
                <meshStandardMaterial color="#c81e2b" roughness={0.28} metalness={0.2} />
              </mesh>
              {/* Side scene floodlight pods */}
              {([-0.3, 1.55] as const).map((fz, fi) => (
                <mesh key={`afl-${idx}-${fi}`} position={[sx + (sx > 0 ? 0.02 : -0.02), 2.14, fz]} frustumCulled={false}>
                  <boxGeometry args={[0.05, 0.11, 0.34]} />
                  <meshStandardMaterial
                    color="#eef6ff"
                    emissive="#dceeff"
                    emissiveIntensity={0.48}
                    roughness={0.18}
                    toneMapped
                  />
                </mesh>
              ))}
              {/* Wheel-arch fender flares */}
              {([-1.82, 1.42] as const).map((wz, wi) => (
                <mesh key={`aff-${idx}-${wi}`} position={[sx, 0.64, wz]} frustumCulled={false}>
                  <boxGeometry args={[0.09, 0.24, 0.96]} />
                  <meshStandardMaterial color="#1a202c" roughness={0.55} metalness={0.3} />
                </mesh>
              ))}
            </React.Fragment>
          ))}

          {/* Roof-mounted HVAC / AC condenser unit with louvered grill */}
          <mesh position={[0, 2.42, 0.95]} castShadow frustumCulled={false}>
            <boxGeometry args={[1.18, 0.22, 1.38]} />
            <meshStandardMaterial color="#dce2ec" roughness={0.34} metalness={0.32} />
          </mesh>
          <mesh position={[0, 2.43, 1.65]} frustumCulled={false}>
            <boxGeometry args={[0.88, 0.14, 0.03]} />
            <meshStandardMaterial color="#1d2430" roughness={0.58} metalness={0.4} />
          </mesh>
          {/* Roof radio antenna */}
          <mesh position={[0.82, 2.74, -0.35]} frustumCulled={false}>
            <cylinderGeometry args={[0.01, 0.014, 0.88, 6]} />
            <meshStandardMaterial color="#1e2430" roughness={0.4} metalness={0.8} />
          </mesh>

          {/* Detailed SPLIT DOUBLE REAR DOORS (most visible during 0:52-0:57 wide orbit!) */}
          <mesh position={[0, 1.36, 2.382]} frustumCulled={false}>
            <boxGeometry args={[0.04, 1.78, 0.03]} />
            <meshStandardMaterial color="#252c38" roughness={0.55} metalness={0.45} />
          </mesh>
          {/* Wrap-around crimson reflective rear stripe + rear red cross emblem */}
          <mesh position={[0, 0.82, 2.384]} frustumCulled={false}>
            <boxGeometry args={[2.22, 0.24, 0.025]} />
            <meshStandardMaterial color="#c81e2b" roughness={0.28} metalness={0.2} />
          </mesh>
          <mesh position={[0, 2.18, 2.384]} frustumCulled={false}>
            <boxGeometry args={[2.22, 0.09, 0.025]} />
            <meshStandardMaterial color="#c81e2b" roughness={0.28} metalness={0.2} />
          </mesh>
          {/* Dual rear tinted door windows with rubber gasket frames */}
          {([-0.54, 0.54] as const).map((wx, i) => (
            <React.Fragment key={`arw-${i}`}>
              <mesh position={[wx, 1.66, 2.38]} frustumCulled={false}>
                <boxGeometry args={[0.72, 0.56, 0.035]} />
                <meshStandardMaterial color="#181e28" roughness={0.58} metalness={0.35} />
              </mesh>
              <mesh position={[wx, 1.66, 2.392]} frustumCulled={false}>
                <boxGeometry args={[0.62, 0.46, 0.02]} />
                <meshStandardMaterial color="#0b1320" roughness={0.08} metalness={0.8} />
              </mesh>
              {/* Small vertical chrome door handles */}
              <mesh position={[wx > 0 ? 0.12 : -0.12, 1.18, 2.405]} frustumCulled={false}>
                <boxGeometry args={[0.04, 0.22, 0.04]} />
                <meshStandardMaterial color="#c4cedb" roughness={0.2} metalness={0.88} />
              </mesh>
              {/* Recessed outer door hinges */}
              {([0.74, 1.9] as const).map((hy, hi) => (
                <mesh key={`ahg-${i}-${hi}`} position={[wx > 0 ? 1.09 : -1.09, hy, 2.395]} frustumCulled={false}>
                  <boxGeometry args={[0.08, 0.12, 0.04]} />
                  <meshStandardMaterial color="#2a3240" roughness={0.48} metalness={0.62} />
                </mesh>
              ))}
            </React.Fragment>
          ))}
          {/* Center rear license plate & top brake light (CHMSL) */}
          <mesh position={[-0.54, 1.12, 2.39]} frustumCulled={false}>
            <boxGeometry args={[0.42, 0.14, 0.02]} />
            <meshStandardMaterial color="#d8e0eb" roughness={0.32} metalness={0.4} />
          </mesh>
          <mesh position={[0, 2.28, 2.39]} frustumCulled={false}>
            <boxGeometry args={[0.44, 0.075, 0.04]} />
            <meshStandardMaterial
              color="#dc2626"
              emissive="#ff1e30"
              emissiveIntensity={ambBraking ? 1.65 : 0.72}
              toneMapped
            />
          </mesh>
          {/* Rear diamond-plate metallic step bumper */}
          <mesh position={[0, 0.36, 2.46]} castShadow frustumCulled={false}>
            <boxGeometry args={[2.28, 0.14, 0.28]} />
            <meshStandardMaterial color="#4e5868" roughness={0.42} metalness={0.78} />
          </mesh>

          {([-1.138, 1.138] as const).map((sx, idx) => (
            <mesh
              key={idx}
              position={[sx, 1.28, 0.65]}
              rotation={[0, sx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5, 0]}
              frustumCulled={false}
            >
              <planeGeometry args={[3.22, 1.22]} />
              <meshStandardMaterial
                map={textures.ambulance}
                roughness={0.24}
                metalness={0.2}
              />
            </mesh>
          ))}

          {([-0.76, 0.76] as const).map((hx, idx) => (
            <React.Fragment key={idx}>
              <mesh position={[hx, 0.68, -2.74]} frustumCulled={false}>
                <boxGeometry args={[0.34, 0.18, 0.04]} />
                <meshStandardMaterial
                  color="#eef6ff"
                  emissive="#d4e8ff"
                  emissiveIntensity={0.25 + 1.4 * beamEnvelope}
                  toneMapped
                />
              </mesh>
              <RainGlowHaloSprite
                position={[hx, 0.68, -2.84]}
                color="#e2f0ff"
                size={1.45 * ambHaloScale}
                opacity={0.46 * beamEnvelope}
                haloTex={textures.halo}
              />
              <VolumetricCone
                position={[hx, 0.5, -7.5]}
                rotation={[Math.PI * 0.5 - 0.05, 0, 0]}
                radius={1.62}
                length={9.6}
                color="#e2f0ff"
                opacity={0.21 * beamEnvelope}
                fresnelPower={2.2}
              />
            </React.Fragment>
          ))}

          {([-0.82, 0.82] as const).map((tx, idx) => (
            <mesh key={idx} position={[tx, 0.72, 2.38]} frustumCulled={false}>
              <boxGeometry args={[0.34, 0.16, 0.04]} />
              <meshStandardMaterial
                color="#e11d2e"
                emissive="#ff1e30"
                emissiveIntensity={ambBraking ? 1.75 : 1.15}
                toneMapped
              />
            </mesh>
          ))}

          <SirenLightbarRig
            position={[0, 2.36, -0.82]}
            barWidth={1.48}
            redIntensity={ambRed}
            blueIntensity={ambBlue}
            sweepAngle={siren.sweepAngleRad}
            haloScale={ambHaloScale}
            haloTex={textures.halo}
            phaseOffset={1.9}
          />

          <mesh position={[-0.88, 2.22, 2.38]} frustumCulled={false}>
            <boxGeometry args={[0.26, 0.14, 0.06]} />
            <meshStandardMaterial
              color="#b8182d"
              emissive="#ff243c"
              emissiveIntensity={0.12 + ambRed * 1.55}
              toneMapped
            />
          </mesh>
          <mesh position={[0.88, 2.22, 2.38]} frustumCulled={false}>
            <boxGeometry args={[0.26, 0.14, 0.06]} />
            <meshStandardMaterial
              color="#1854b8"
              emissive="#287aff"
              emissiveIntensity={0.12 + ambBlue * 1.55}
              toneMapped
            />
          </mesh>
        </group>

        <WheelAssembly
          position={[-1.02, 0.4, -1.82]}
          radius={0.4}
          spinRad={-amb.distanceTraveled / 0.4}
          steerY={amb.steerY}
        />
        <WheelAssembly
          position={[1.02, 0.4, -1.82]}
          radius={0.4}
          spinRad={-amb.distanceTraveled / 0.4}
          steerY={amb.steerY}
        />
        <WheelAssembly
          position={[-1.02, 0.4, 1.42]}
          radius={0.4}
          spinRad={-amb.distanceTraveled / 0.4}
        />
        <WheelAssembly
          position={[1.02, 0.4, 1.42]}
          radius={0.4}
          spinRad={-amb.distanceTraveled / 0.4}
        />

        <pointLight
          position={[0, 2.55, -0.6]}
          color={ambRed >= ambBlue ? '#ff2b44' : '#2b82ff'}
          intensity={4.0 * Math.max(ambRed, ambBlue)}
          distance={18}
          decay={2}
        />
      </group>

      {/* Wet-asphalt tire spray permanently mounted from frame 0 for Ambulance */}
      {splashDensity > 0 && (
        <TireWaterSpray3Layer
          position={amb.pos}
          rotationY={amb.rotY}
          intensity={ambSpray}
          splashDensity={splashDensity * 0.75}
        />
      )}

      {/* ==================== 3. FIRE TRUCK / PEMADAM KEBAKARAN (DAMKAR) ==================== */}
      <group
        position={fireTruck.pos}
        rotation={[0, fireTruck.rotY, 0]}
        frustumCulled={false}
      >
        <group
          rotation={[fireTruck.pitch, 0, fireTruck.roll]}
          frustumCulled={false}
        >
          {/* Heavy-duty chassis frame rails */}
          <mesh position={[0, 0.42, 0]} castShadow receiveShadow frustumCulled={false}>
            <boxGeometry args={[2.18, 0.28, 6.4]} />
            <meshStandardMaterial color="#151922" roughness={0.62} metalness={0.55} />
          </mesh>

          {/* Bold Flat-Face Crew Cab */}
          <mesh position={[0, 1.4, -2.2]} castShadow receiveShadow frustumCulled={false}>
            <boxGeometry args={[2.32, 1.88, 2.08]} />
            <meshStandardMaterial color="#b81924" roughness={0.22} metalness={0.42} envMapIntensity={1.35} />
          </mesh>
          {/* Reflective yellow cab belt stripe */}
          <mesh position={[0, 1.02, -2.2]} frustumCulled={false}>
            <boxGeometry args={[2.35, 0.14, 2.1]} />
            <meshStandardMaterial color="#eab308" roughness={0.32} metalness={0.22} />
          </mesh>
          {/* Wide tinted front windshield & side cab windows */}
          <mesh position={[0, 1.72, -3.25]} frustumCulled={false}>
            <boxGeometry args={[2.06, 0.74, 0.04]} />
            <meshStandardMaterial color="#0a1220" roughness={0.07} metalness={0.82} />
          </mesh>
          <mesh position={[0, 1.72, -2.18]} frustumCulled={false}>
            <boxGeometry args={[2.35, 0.62, 1.56]} />
            <meshStandardMaterial color="#0a1220" roughness={0.08} metalness={0.78} />
          </mesh>
          {/* Chrome radiator grille with horizontal slats */}
          <mesh position={[0, 0.94, -3.26]} frustumCulled={false}>
            <boxGeometry args={[1.38, 0.52, 0.05]} />
            <meshStandardMaterial color="#161b24" roughness={0.55} metalness={0.5} />
          </mesh>
          {([1.1, 0.98, 0.86, 0.74] as const).map((gy, i) => (
            <mesh key={`fg-${i}`} position={[0, gy, -3.29]} frustumCulled={false}>
              <boxGeometry args={[1.32, 0.036, 0.02]} />
              <meshStandardMaterial color="#c4cedb" roughness={0.2} metalness={0.88} />
            </mesh>
          ))}
          {/* Heavy steel front bumper + chrome tow hooks */}
          <mesh position={[0, 0.54, -3.36]} castShadow frustumCulled={false}>
            <boxGeometry args={[2.38, 0.34, 0.32]} />
            <meshStandardMaterial color="#d4dce8" roughness={0.28} metalness={0.78} />
          </mesh>
          {/* Side mirrors on bracket arms & chrome air horns on cab roof */}
          {([-1.18, 1.18] as const).map((sx, idx) => (
            <React.Fragment key={`fc-${idx}`}>
              <mesh position={[sx + (sx > 0 ? 0.16 : -0.16), 1.66, -2.85]} frustumCulled={false}>
                <boxGeometry args={[0.12, 0.42, 0.12]} />
                <meshStandardMaterial color="#1c222e" roughness={0.48} metalness={0.5} />
              </mesh>
              <mesh position={[sx + (sx > 0 ? 0.07 : -0.07), 1.66, -2.85]} frustumCulled={false}>
                <boxGeometry args={[0.16, 0.04, 0.04]} />
                <meshStandardMaterial color="#252c38" roughness={0.45} metalness={0.7} />
              </mesh>
              {/* Dual roof chrome air horn trumpets */}
              <mesh position={[sx * 0.55, 2.41, -2.35]} rotation={[Math.PI * 0.5, 0, 0]} frustumCulled={false}>
                <cylinderGeometry args={[0.045, 0.025, 0.36, 10]} />
                <meshStandardMaterial color="#cfd7e6" roughness={0.18} metalness={0.9} />
              </mesh>
            </React.Fragment>
          ))}

          {/* Rear Equipment / Water-Tanker Box */}
          <mesh position={[0, 1.54, 1.18]} castShadow receiveShadow frustumCulled={false}>
            <boxGeometry args={[2.36, 2.08, 4.48]} />
            <meshStandardMaterial color="#b41923" roughness={0.24} metalness={0.38} envMapIntensity={1.25} />
          </mesh>

          {/* Ribbed metallic roll-up compartment shutters on left & right flanks */}
          {([-1.19, 1.19] as const).map((sx, sideIdx) => (
            <React.Fragment key={`fs-${sideIdx}`}>
              {([-0.08, 1.48, 2.66] as const).map((cz, ci) => (
                <React.Fragment key={`fsh-${sideIdx}-${ci}`}>
                  <mesh position={[sx, 1.16, cz]} frustumCulled={false}>
                    <boxGeometry args={[0.04, 1.02, 1.06]} />
                    <meshStandardMaterial color="#8d99ab" roughness={0.36} metalness={0.78} />
                  </mesh>
                  {([0.82, 1.04, 1.26, 1.48] as const).map((sy, ri) => (
                    <mesh key={`frib-${sideIdx}-${ci}-${ri}`} position={[sx + (sx > 0 ? 0.02 : -0.02), sy, cz]} frustumCulled={false}>
                      <boxGeometry args={[0.015, 0.028, 1.02]} />
                      <meshStandardMaterial color="#4e5868" roughness={0.48} metalness={0.68} />
                    </mesh>
                  ))}
                </React.Fragment>
              ))}
              {/* Crisp DAMKAR side livery panel above shutters */}
              <mesh
                position={[sx + (sx > 0 ? 0.004 : -0.004), 2.12, 1.2]}
                rotation={[0, sx > 0 ? Math.PI * 0.5 : -Math.PI * 0.5, 0]}
                frustumCulled={false}
              >
                <planeGeometry args={[4.15, 0.72]} />
                <meshStandardMaterial map={textures.fire} roughness={0.28} metalness={0.22} />
              </mesh>
            </React.Fragment>
          ))}

          {/* Roof-mounted extension ladder (twin metallic rails + rungs) */}
          <group position={[-0.42, 2.68, 1.2]} frustumCulled={false}>
            {([-0.24, 0.24] as const).map((lx, i) => (
              <mesh key={`flr-${i}`} position={[lx, 0, 0]} frustumCulled={false}>
                <boxGeometry args={[0.06, 0.14, 4.1]} />
                <meshStandardMaterial color="#cbd5e1" roughness={0.28} metalness={0.86} />
              </mesh>
            ))}
            {[-1.6, -1.1, -0.6, -0.1, 0.4, 0.9, 1.4].map((lz, i) => (
              <mesh key={`flrg-${i}`} position={[0, 0, lz]} frustumCulled={false}>
                <boxGeometry args={[0.48, 0.04, 0.04]} />
                <meshStandardMaterial color="#b0bccb" roughness={0.32} metalness={0.82} />
              </mesh>
            ))}
          </group>

          {/* Overhead water cannon monitor nozzle */}
          <group position={[0.56, 2.74, -0.12]} frustumCulled={false}>
            <mesh position={[0, 0, 0]} frustumCulled={false}>
              <cylinderGeometry args={[0.14, 0.18, 0.34, 12]} />
              <meshStandardMaterial color="#252c38" roughness={0.45} metalness={0.72} />
            </mesh>
            <mesh position={[0, 0.22, -0.22]} rotation={[Math.PI * 0.4, 0, 0]} frustumCulled={false}>
              <cylinderGeometry args={[0.055, 0.09, 0.56, 10]} />
              <meshStandardMaterial color="#c8d2e0" roughness={0.24} metalness={0.86} />
            </mesh>
          </group>

          {/* Rear step deck, vertical chrome grab rails, climb ladder & reflective yellow warning band */}
          <mesh position={[0, 0.54, 3.54]} castShadow frustumCulled={false}>
            <boxGeometry args={[2.36, 0.16, 0.34]} />
            <meshStandardMaterial color="#4c5666" roughness={0.42} metalness={0.78} />
          </mesh>
          <mesh position={[0, 0.94, 3.43]} frustumCulled={false}>
            <boxGeometry args={[2.32, 0.22, 0.03]} />
            <meshStandardMaterial color="#eab308" roughness={0.32} metalness={0.2} />
          </mesh>
          {([-0.96, 0.96] as const).map((rx, i) => (
            <mesh key={`fgr-${i}`} position={[rx, 1.48, 3.48]} frustumCulled={false}>
              <cylinderGeometry args={[0.025, 0.025, 1.42, 8]} />
              <meshStandardMaterial color="#d0dae6" roughness={0.18} metalness={0.9} />
            </mesh>
          ))}
          {/* Rear hose reel roll-up shutter */}
          <mesh position={[0, 1.66, 3.43]} frustumCulled={false}>
            <boxGeometry args={[1.38, 1.02, 0.04]} />
            <meshStandardMaterial color="#7e8a9c" roughness={0.38} metalness={0.76} />
          </mesh>
          {/* Rear climb ladder bars on right side */}
          {([1.15, 1.48, 1.81, 2.14] as const).map((ly, i) => (
            <mesh key={`fcl-${i}`} position={[0.78, ly, 3.47]} frustumCulled={false}>
              <boxGeometry args={[0.38, 0.035, 0.04]} />
              <meshStandardMaterial color="#cbd5e1" roughness={0.24} metalness={0.86} />
            </mesh>
          ))}

          {/* High-beam headlights + soft volumetric cones */}
          {([-0.82, 0.82] as const).map((hx, idx) => (
            <React.Fragment key={`fh-${idx}`}>
              <mesh position={[hx, 0.82, -3.26]} frustumCulled={false}>
                <boxGeometry args={[0.38, 0.18, 0.04]} />
                <meshStandardMaterial
                  color="#eef6ff"
                  emissive="#d8ecff"
                  emissiveIntensity={0.25 + 1.45 * beamEnvelope}
                  toneMapped
                />
              </mesh>
              <RainGlowHaloSprite
                position={[hx, 0.82, -3.36]}
                color="#e2f0ff"
                size={1.55 * fireHaloScale}
                opacity={0.44 * beamEnvelope}
                haloTex={textures.halo}
              />
              <VolumetricCone
                position={[hx, 0.56, -8.1]}
                rotation={[Math.PI * 0.5 - 0.05, 0, 0]}
                radius={1.72}
                length={9.8}
                color="#e4f0ff"
                opacity={0.2 * beamEnvelope}
                fresnelPower={2.2}
              />
            </React.Fragment>
          ))}

          {/* Rear brake lights & upper warning beacons */}
          {([-0.88, 0.88] as const).map((tx, idx) => (
            <mesh key={`ft-${idx}`} position={[tx, 0.72, 3.43]} frustumCulled={false}>
              <boxGeometry args={[0.36, 0.16, 0.04]} />
              <meshStandardMaterial
                color="#e11d2e"
                emissive="#ff1e30"
                emissiveIntensity={fireBraking ? 1.75 : 1.05}
                toneMapped
              />
            </mesh>
          ))}
          <mesh position={[-0.9, 2.48, 3.43]} frustumCulled={false}>
            <boxGeometry args={[0.28, 0.14, 0.06]} />
            <meshStandardMaterial
              color="#b8182d"
              emissive="#ff243c"
              emissiveIntensity={0.14 + fireRed * 1.55}
              toneMapped
            />
          </mesh>
          <mesh position={[0.9, 2.48, 3.43]} frustumCulled={false}>
            <boxGeometry args={[0.28, 0.14, 0.06]} />
            <meshStandardMaterial
              color="#d97706"
              emissive="#ffaa22"
              emissiveIntensity={0.14 + fireAlt * 1.45}
              toneMapped
            />
          </mesh>

          {/* Heavy roof red/blue emergency lightbar */}
          <SirenLightbarRig
            position={[0, 2.42, -2.55]}
            barWidth={1.68}
            redIntensity={fireRed}
            blueIntensity={fireAlt}
            sweepAngle={siren.sweepAngleRad}
            haloScale={fireHaloScale}
            haloTex={textures.halo}
            phaseOffset={3.2}
          />
        </group>

        {/* Heavy 6-Wheel Tandem Axle Setup (front steer pair + dual rear drive axles) */}
        <WheelAssembly position={[-1.08, 0.45, -2.18]} radius={0.45} spinRad={-fireTruck.distanceTraveled / 0.45} steerY={fireTruck.steerY} />
        <WheelAssembly position={[1.08, 0.45, -2.18]} radius={0.45} spinRad={-fireTruck.distanceTraveled / 0.45} steerY={fireTruck.steerY} />
        <WheelAssembly position={[-1.08, 0.45, 1.32]} radius={0.45} spinRad={-fireTruck.distanceTraveled / 0.45} />
        <WheelAssembly position={[1.08, 0.45, 1.32]} radius={0.45} spinRad={-fireTruck.distanceTraveled / 0.45} />
        <WheelAssembly position={[-1.08, 0.45, 2.38]} radius={0.45} spinRad={-fireTruck.distanceTraveled / 0.45} />
        <WheelAssembly position={[1.08, 0.45, 2.38]} radius={0.45} spinRad={-fireTruck.distanceTraveled / 0.45} />

        <pointLight
          position={[0, 2.75, -1.5]}
          color={fireRed >= fireAlt ? '#ff2b44' : '#ffaa22'}
          intensity={3.8 * Math.max(fireRed, fireAlt)}
          distance={19}
          decay={2}
        />
      </group>

      {/* Wet-asphalt tire spray permanently mounted from frame 0 for Fire Truck */}
      {splashDensity > 0 && (
        <TireWaterSpray3Layer
          position={fireTruck.pos}
          rotationY={fireTruck.rotY}
          intensity={fireSpray}
          splashDensity={splashDensity * 0.75}
        />
      )}
    </group>
  );
};
