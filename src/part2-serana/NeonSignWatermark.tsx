import React, { useEffect, useMemo } from 'react';
import { useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import { PART2_WORLD } from './timelinePart2';

const SIGN_TEX_W = 1024;
const SIGN_TEX_H = 320;

function createNeonSignTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const tex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  }

  const canvas = document.createElement('canvas');
  canvas.width = SIGN_TEX_W;
  canvas.height = SIGN_TEX_H;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // Matte dark slate architectural signboard backing
    ctx.fillStyle = '#090e17';
    ctx.fillRect(0, 0, SIGN_TEX_W, SIGN_TEX_H);

    // Outer neon border tube (RGB strictly <= 230 to avoid HDR Bloom NaN)
    ctx.strokeStyle = '#36b5e8';
    ctx.lineWidth = 10;
    ctx.strokeRect(24, 24, SIGN_TEX_W - 48, SIGN_TEX_H - 48);

    // Soft inner cyan halo
    ctx.save();
    ctx.shadowColor = 'rgba(56, 189, 248, 0.72)';
    ctx.shadowBlur = 24;
    ctx.font = '800 132px "Inter", "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#d6f1fc';
    ctx.fillText('@raditnex', SIGN_TEX_W * 0.5, SIGN_TEX_H * 0.52);
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Diegetic Watermark #2: Roadside `@raditnex` architectural neon sign mounted on the right curb,
 * casting cool cyan reflections across the wet asphalt puddles and visible during the 360° orbit.
 */
export const NeonSignWatermark: React.FC = React.memo(() => {
  const frame = useCurrentFrame();
  const signTex = useMemo(() => createNeonSignTexture(), []);

  useEffect(() => {
    return () => {
      signTex.dispose();
    };
  }, [signTex]);

  // Subtle deterministic neon tube hum (strictly clamped in [0.95 .. 1.15] so Bloom never overflows)
  const hum = 1.05 + Math.sin(frame * 0.19) * 0.06 + Math.cos(frame * 0.73) * 0.03;

  return (
    <group
      name="part2-neon-sign-watermark"
      position={PART2_WORLD.neonSignPos}
      rotation={PART2_WORLD.neonSignRot}
      frustumCulled={false}
    >
      {/* Left & Right vertical steel support stanchions */}
      {([-1.55, 1.55] as const).map((sx, idx) => (
        <mesh key={idx} position={[sx, -1.75, -0.14]} castShadow receiveShadow frustumCulled={false}>
          <boxGeometry args={[0.14, 3.7, 0.14]} />
          <meshStandardMaterial color="#1a2230" roughness={0.45} metalness={0.78} />
        </mesh>
      ))}

      {/* Dark metal sign cabinet */}
      <mesh position={[0, 0, -0.1]} castShadow receiveShadow frustumCulled={false}>
        <boxGeometry args={[3.75, 1.22, 0.18]} />
        <meshStandardMaterial color="#101622" roughness={0.4} metalness={0.72} />
      </mesh>

      {/* Front & Back illuminated @raditnex sign faces (visible from all 360° orbit angles!) */}
      <mesh position={[0, 0, 0.002]} frustumCulled={false}>
        <planeGeometry args={[3.56, 1.1]} />
        <meshStandardMaterial
          map={signTex}
          emissiveMap={signTex}
          emissive="#5cc8f2"
          emissiveIntensity={hum}
          roughness={0.22}
          metalness={0.1}
          toneMapped
        />
      </mesh>
      <mesh position={[0, 0, -0.195]} rotation={[0, Math.PI, 0]} frustumCulled={false}>
        <planeGeometry args={[3.56, 1.1]} />
        <meshStandardMaterial
          map={signTex}
          emissiveMap={signTex}
          emissive="#5cc8f2"
          emissiveIntensity={hum * 0.9}
          roughness={0.22}
          metalness={0.1}
          toneMapped
        />
      </mesh>

      {/* Cool cyan puddle bounce pointLight (clamped intensity) */}
      <pointLight
        position={[0, -0.5, 0.75]}
        color="#38bdf8"
        intensity={2.8 * hum}
        distance={13}
        decay={2}
      />
    </group>
  );
});

NeonSignWatermark.displayName = 'NeonSignWatermark';
