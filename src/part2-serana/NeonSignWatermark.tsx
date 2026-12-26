import React, { useEffect, useMemo } from 'react';
import { useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import { seededRange } from '../jakarta-hari-ini/prng';
import type { Vec3 } from '../jakarta-hari-ini/types';

export interface NeonSignWatermarkProps {
  readonly position?: Vec3;
  readonly rotation?: Vec3;
}

const SIGN_W = 2.8;
const SIGN_H = 0.85;

function createNeonSignTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;

  const W = 1024;
  const H = 320;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Deep wet dark-metal backing
  const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
  bgGrad.addColorStop(0, '#070c14');
  bgGrad.addColorStop(0.5, '#05080f');
  bgGrad.addColorStop(1, '#080e18');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Subtle ambient sky-blue glow diffused on dark backing
  const halo = ctx.createRadialGradient(W * 0.5, H * 0.5, 24, W * 0.5, H * 0.5, W * 0.46);
  halo.addColorStop(0, 'rgba(92, 200, 255, 0.24)');
  halo.addColorStop(0.55, 'rgba(56, 152, 224, 0.09)');
  halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);

  // Outer neon border tube
  const pad = 26;
  ctx.save();
  ctx.strokeStyle = '#5cc8ff';
  ctx.lineWidth = 7;
  ctx.shadowColor = '#5cc8ff';
  ctx.shadowBlur = 24;
  ctx.strokeRect(pad, pad, W - pad * 2, H - pad * 2);

  ctx.strokeStyle = '#d8f4ff';
  ctx.lineWidth = 2.5;
  ctx.shadowBlur = 8;
  ctx.strokeRect(pad, pad, W - pad * 2, H - pad * 2);
  ctx.restore();

  // Multi-pass glowing neon tube typography: @raditnex
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 132px "Segoe UI", "Inter", "Helvetica Neue", sans-serif';

  // Pass 1: Wide outer sky-blue bloom
  ctx.shadowColor = '#5cc8ff';
  ctx.shadowBlur = 46;
  ctx.fillStyle = 'rgba(92, 200, 255, 0.55)';
  ctx.fillText('@raditnex', W * 0.5, H * 0.52);

  // Pass 2: Medium cyan-blue tube glow
  ctx.shadowColor = '#74d4ff';
  ctx.shadowBlur = 20;
  ctx.strokeStyle = '#6ad0ff';
  ctx.lineWidth = 6;
  ctx.strokeText('@raditnex', W * 0.5, H * 0.52);

  // Pass 3: Crisp hot inner neon tube core
  ctx.shadowColor = '#b8ebff';
  ctx.shadowBlur = 8;
  ctx.fillStyle = '#d8f4ff';
  ctx.fillText('@raditnex', W * 0.5, H * 0.52);
  ctx.restore();

  // Subtle deterministic rain streaks on sign acrylic face
  for (let i = 0; i < 28; i++) {
    const sx = seededRange('neon-rain-x', 16, W - 16, i);
    const sy = seededRange('neon-rain-y', 0, H * 0.5, i);
    const sh = seededRange('neon-rain-h', 55, H * 0.9, i);
    const sa = seededRange('neon-rain-a', 0.025, 0.07, i);
    ctx.fillStyle = `rgba(195, 232, 255, ${sa.toFixed(3)})`;
    ctx.fillRect(sx, sy, 2, sh);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Diegetic Watermark #3 — Roadside glowing `@raditnex` neon sign on a
 * weathered dark steel pole with organic rain-mist electrical pulse.
 */
export const NeonSignWatermark: React.FC<NeonSignWatermarkProps> = ({
  position = [8.45, 3.85, -10.5],
  rotation = [0, -0.42, 0],
}) => {
  const frame = useCurrentFrame();
  const signTexture = useMemo(() => createNeonSignTexture(), []);

  useEffect(() => {
    return () => {
      signTexture?.dispose();
    };
  }, [signTexture]);

  // Subtle deterministic rain-mist electrical pulse (never harsh strobe)
  const slowWave = Math.sin(frame * 0.085) * 0.055;
  const microHum = Math.sin(frame * 0.37 + 1.4) * 0.035;
  const mistDipRaw = Math.sin(frame * 0.023 + 0.7) * Math.sin(frame * 0.19 + 2.3);
  const mistDip = mistDipRaw > 0.86 ? -0.18 * ((mistDipRaw - 0.86) / 0.14) : 0;
  const flicker = Math.max(0.72, Math.min(1.08, 0.96 + slowWave + microHum + mistDip));

  // Pole extends from sign center down to ground Y = 0
  const poleHeight = Math.max(1.2, position[1] + 0.15);
  const poleCenterY = -position[1] * 0.5;

  return (
    <group position={position} rotation={rotation}>
      {/* Dark weathered steel vertical pole from Y = 0 up to sign height */}
      <mesh position={[0, poleCenterY, -0.16]} castShadow receiveShadow>
        <cylinderGeometry args={[0.075, 0.095, poleHeight, 14]} />
        <meshStandardMaterial
          color="#1b2028"
          metalness={0.78}
          roughness={0.58}
        />
      </mesh>

      {/* Ground mounting flange at Y = 0 */}
      <mesh position={[0, -position[1] + 0.07, -0.16]} receiveShadow>
        <cylinderGeometry args={[0.22, 0.26, 0.14, 14]} />
        <meshStandardMaterial
          color="#232830"
          metalness={0.65}
          roughness={0.72}
        />
      </mesh>

      {/* Dual mounting brackets connecting pole to sign housing */}
      <mesh position={[-0.75, 0, -0.11]}>
        <boxGeometry args={[0.14, 0.12, 0.14]} />
        <meshStandardMaterial color="#181d24" metalness={0.82} roughness={0.45} />
      </mesh>
      <mesh position={[0.75, 0, -0.11]}>
        <boxGeometry args={[0.14, 0.12, 0.14]} />
        <meshStandardMaterial color="#181d24" metalness={0.82} roughness={0.45} />
      </mesh>

      {/* Dark metal housing frame */}
      <mesh castShadow receiveShadow>
        <boxGeometry args={[SIGN_W + 0.14, SIGN_H + 0.12, 0.16]} />
        <meshStandardMaterial
          color="#11151c"
          metalness={0.82}
          roughness={0.44}
        />
      </mesh>

      {/* Top rain-hood lip over the sign */}
      <mesh position={[0, SIGN_H * 0.5 + 0.07, 0.07]}>
        <boxGeometry args={[SIGN_W + 0.18, 0.035, 0.24]} />
        <meshStandardMaterial
          color="#171c24"
          metalness={0.78}
          roughness={0.42}
        />
      </mesh>

      {/* Glowing @raditnex neon sign face */}
      <mesh position={[0, 0, 0.084]}>
        <planeGeometry args={[SIGN_W, SIGN_H]} />
        <meshStandardMaterial
          color="#0a1624"
          map={signTexture ?? undefined}
          emissive="#ffffff"
          emissiveMap={signTexture ?? undefined}
          emissiveIntensity={1.55 * flicker}
          roughness={0.18}
          metalness={0.1}
          toneMapped={false}
        />
      </mesh>

      {/* Soft sky-blue pointLight casting cool reflections onto wet asphalt puddles */}
      <pointLight
        position={[0, -0.1, 0.95]}
        color="#6ecbff"
        intensity={3.8 * flicker}
        distance={24}
        decay={1.8}
      />
    </group>
  );
};
