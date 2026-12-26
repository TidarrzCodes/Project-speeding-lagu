import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { seededRandom, seededRange } from '../jakarta-hari-ini/prng';
import type { Vec3 } from '../jakarta-hari-ini/types';

export interface DiegeticLicensePlateProps {
  readonly position?: Vec3;
  readonly rotation?: Vec3;
  readonly scale?: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function createLicensePlateTextures(): {
  colorMap: THREE.CanvasTexture | null;
  roughnessMap: THREE.CanvasTexture | null;
} {
  if (typeof document === 'undefined') {
    return { colorMap: null, roughnessMap: null };
  }

  const W = 512;
  const H = 160;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = W;
  colorCanvas.height = H;
  const ctx = colorCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = W;
  roughCanvas.height = H;
  const rctx = roughCanvas.getContext('2d');

  if (!ctx || !rctx) {
    return { colorMap: null, roughnessMap: null };
  }

  // Base Indonesian dark plate background
  const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
  bgGrad.addColorStop(0, '#12161d');
  bgGrad.addColorStop(0.5, '#0b0e13');
  bgGrad.addColorStop(1, '#080a0e');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Base roughness: semi-satin painted aluminum (~0.42)
  rctx.fillStyle = 'rgb(108, 108, 108)';
  rctx.fillRect(0, 0, W, H);

  // Subtle horizontal brushed-metal micro-grain
  for (let i = 0; i < 90; i++) {
    const y = seededRange('plate-grain-y', 0, H, i);
    const alpha = seededRange('plate-grain-a', 0.015, 0.05, i);
    ctx.fillStyle = `rgba(180, 195, 215, ${alpha.toFixed(3)})`;
    ctx.fillRect(0, y, W, 1);
  }

  // Embossed silver border
  ctx.save();
  drawRoundedRect(ctx, 10, 10, W - 20, H - 20, 10);
  ctx.strokeStyle = 'rgba(182, 196, 212, 0.82)';
  ctx.lineWidth = 3.5;
  ctx.stroke();

  drawRoundedRect(ctx, 13, 13, W - 26, H - 26, 8);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  // Smoother roughness on embossed border
  rctx.save();
  drawRoundedRect(rctx, 10, 10, W - 20, H - 20, 10);
  rctx.strokeStyle = 'rgb(64, 64, 64)';
  rctx.lineWidth = 4;
  rctx.stroke();
  rctx.restore();

  // Main embossed plate text: @RADITNEX
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 62px "Segoe UI", "Inter", "Arial Black", sans-serif';

  // Dark stamped shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.fillText('@RADITNEX', W * 0.5 + 2.5, 68 + 2.5);
  // Top metallic highlight
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.fillText('@RADITNEX', W * 0.5 - 0.8, 68 - 0.8);
  // Main silver-white face
  const textGrad = ctx.createLinearGradient(0, 38, 0, 96);
  textGrad.addColorStop(0, '#f5f8fc');
  textGrad.addColorStop(0.55, '#dce4ee');
  textGrad.addColorStop(1, '#aebac8');
  ctx.fillStyle = textGrad;
  ctx.fillText('@RADITNEX', W * 0.5, 68);
  ctx.restore();

  // Smoother metallic roughness on embossed text
  rctx.save();
  rctx.textAlign = 'center';
  rctx.textBaseline = 'middle';
  rctx.font = '800 62px "Segoe UI", "Inter", "Arial Black", sans-serif';
  rctx.fillStyle = 'rgb(68, 68, 68)';
  rctx.fillText('@RADITNEX', W * 0.5, 68);
  rctx.restore();

  // Sub-text: B 1 RNX • 08.28 (Indonesian plate expiration / region stamp)
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 22px "Segoe UI", "Inter", sans-serif';
  ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
  ctx.fillText('B 1 RNX  •  08.28', W * 0.5 + 1.5, 122 + 1.5);
  ctx.fillStyle = '#c8d2de';
  ctx.fillText('B 1 RNX  •  08.28', W * 0.5, 122);
  ctx.restore();

  rctx.save();
  rctx.textAlign = 'center';
  rctx.textBaseline = 'middle';
  rctx.font = '700 22px "Segoe UI", "Inter", sans-serif';
  rctx.fillStyle = 'rgb(76, 76, 76)';
  rctx.fillText('B 1 RNX  •  08.28', W * 0.5, 122);
  rctx.restore();

  // Subtle lower-edge road mud & grime splatter
  const mudGrad = ctx.createLinearGradient(0, H * 0.62, 0, H);
  mudGrad.addColorStop(0, 'rgba(28, 22, 16, 0.0)');
  mudGrad.addColorStop(1, 'rgba(32, 24, 17, 0.58)');
  ctx.fillStyle = mudGrad;
  ctx.fillRect(0, H * 0.62, W, H * 0.38);

  for (let i = 0; i < 65; i++) {
    const mx = seededRange('plate-mud-x', 6, W - 6, i);
    const bias = seededRandom('plate-mud-y', i);
    const my = H - bias * bias * (H * 0.58);
    const mr = seededRange('plate-mud-r', 1.4, 7.2, i);
    const ma = seededRange('plate-mud-a', 0.16, 0.52, i);
    ctx.fillStyle = `rgba(38, 30, 22, ${ma.toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(
      mx,
      my,
      mr,
      mr * seededRange('plate-mud-sy', 0.55, 1.15, i),
      seededRange('plate-mud-rot', 0, Math.PI, i),
      0,
      Math.PI * 2,
    );
    ctx.fill();

    // Mud is rough/matte in roughnessMap
    rctx.fillStyle = 'rgb(225, 225, 225)';
    rctx.beginPath();
    rctx.arc(mx, my, mr, 0, Math.PI * 2);
    rctx.fill();
  }

  // Deterministic vertical rain streaks
  for (let i = 0; i < 32; i++) {
    const sx = seededRange('plate-streak-x', 12, W - 12, i);
    const sy = seededRange('plate-streak-y', 0, H * 0.45, i);
    const sh = seededRange('plate-streak-h', 28, H * 0.85, i);
    const sw = seededRange('plate-streak-w', 1.2, 3.0, i);
    const sa = seededRange('plate-streak-a', 0.06, 0.16, i);

    const sGrad = ctx.createLinearGradient(sx, sy, sx, sy + sh);
    sGrad.addColorStop(0, `rgba(205, 226, 248, 0)`);
    sGrad.addColorStop(0.5, `rgba(205, 226, 248, ${sa.toFixed(3)})`);
    sGrad.addColorStop(1, `rgba(205, 226, 248, 0)`);
    ctx.fillStyle = sGrad;
    ctx.fillRect(sx, sy, sw, sh);

    // Wet streaks are glossy
    rctx.fillStyle = 'rgb(24, 24, 24)';
    rctx.fillRect(sx, sy, sw + 1, sh);
  }

  // Deterministic wet water beads
  for (let i = 0; i < 54; i++) {
    const bx = seededRange('plate-bead-x', 14, W - 14, i);
    const by = seededRange('plate-bead-y', 14, H - 14, i);
    const br = seededRange('plate-bead-r', 1.5, 4.2, i);

    // Dark drop shadow under bead
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.beginPath();
    ctx.arc(bx + 0.7, by + 1.1, br, 0, Math.PI * 2);
    ctx.fill();

    // Specular bead glint
    const bGrad = ctx.createRadialGradient(
      bx - br * 0.35,
      by - br * 0.35,
      br * 0.1,
      bx,
      by,
      br,
    );
    bGrad.addColorStop(0, 'rgba(235, 246, 255, 0.65)');
    bGrad.addColorStop(0.6, 'rgba(170, 200, 230, 0.18)');
    bGrad.addColorStop(1, 'rgba(140, 175, 210, 0.0)');
    ctx.fillStyle = bGrad;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();

    // Beads are mirror-glossy
    rctx.fillStyle = 'rgb(16, 16, 16)';
    rctx.beginPath();
    rctx.arc(bx, by, br * 1.1, 0, Math.PI * 2);
    rctx.fill();
  }

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.anisotropy = 8;
  colorMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.anisotropy = 4;
  roughnessMap.needsUpdate = true;

  return { colorMap, roughnessMap };
}

/**
 * Diegetic Watermark #1 — Indonesian-style wet license plate (`@RADITNEX`)
 * mounted on the crashed Pajero's front bumper.
 */
export const DiegeticLicensePlate: React.FC<DiegeticLicensePlateProps> = ({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = 1,
}) => {
  const { colorMap, roughnessMap } = useMemo(() => createLicensePlateTextures(), []);

  useEffect(() => {
    return () => {
      colorMap?.dispose();
      roughnessMap?.dispose();
    };
  }, [colorMap, roughnessMap]);

  const boltPositions: readonly [number, number][] = [
    [-0.195, 0.038],
    [0.195, 0.038],
    [-0.195, -0.038],
    [0.195, -0.038],
  ];

  return (
    <group position={position} rotation={rotation} scale={scale}>
      {/* Metallic outer bevel frame */}
      <mesh castShadow receiveShadow>
        <boxGeometry args={[0.476, 0.146, 0.013]} />
        <meshStandardMaterial
          color="#1a1e24"
          metalness={0.85}
          roughness={0.3}
        />
      </mesh>

      {/* Main aluminum plate body (0.46m x 0.13m x 0.015m) */}
      <mesh position={[0, 0, 0.001]} castShadow receiveShadow>
        <boxGeometry args={[0.46, 0.13, 0.015]} />
        <meshPhysicalMaterial
          color="#10141a"
          metalness={0.65}
          roughness={0.32}
          clearcoat={0.75}
          clearcoatRoughness={0.22}
        />
      </mesh>

      {/* Wet embossed front face catching headlights & hazard glints */}
      <mesh position={[0, 0, 0.0092]}>
        <planeGeometry args={[0.456, 0.126]} />
        <meshPhysicalMaterial
          map={colorMap ?? undefined}
          roughnessMap={roughnessMap ?? undefined}
          roughness={1.0}
          metalness={0.35}
          clearcoat={0.85}
          clearcoatRoughness={0.18}
          envMapIntensity={1.4}
        />
      </mesh>

      {/* 4 corner mounting bolts */}
      {boltPositions.map(([bx, by], idx) => (
        <mesh
          key={idx}
          position={[bx, by, 0.0105]}
          rotation={[Math.PI / 2, 0, 0]}
        >
          <cylinderGeometry args={[0.0055, 0.0055, 0.004, 10]} />
          <meshStandardMaterial
            color="#6f7a88"
            metalness={0.92}
            roughness={0.28}
          />
        </mesh>
      ))}
    </group>
  );
};
