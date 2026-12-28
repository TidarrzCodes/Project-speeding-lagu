import React, { useEffect, useLayoutEffect, useMemo } from 'react';
import { Easing, interpolate, useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import { PART2_CUES, PART2_WORLD } from './timelinePart2';

const BASE_W = 1024;
const BASE_H = 2048;
const TEX_SCALE = 1.5; // 1536 x 3072 crisp canvas texture for 1080x1920 vertical macro framing
const SCREEN_W = BASE_W * TEX_SCALE;
const SCREEN_H = BASE_H * TEX_SCALE;

// Cinema-readable 3D smartphone dimensions on wet asphalt (0.128m x 0.256m x 0.011m)
const PHONE_WIDTH = 0.128;
const PHONE_LENGTH = 0.256;
const PHONE_THICKNESS = 0.011;

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Draws a razor-sharp vector crimson heart ('❤️') via Bezier curves so headless Linux
 * & Windows renderers never fall back to missing emoji tofu boxes.
 */
function drawVectorHeart(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  const s = size * 0.5;

  const grad = ctx.createLinearGradient(0, -s, 0, s);
  grad.addColorStop(0, '#ec4858');
  grad.addColorStop(1, '#be123c');

  ctx.beginPath();
  ctx.moveTo(0, s * 0.88);
  ctx.bezierCurveTo(-s * 1.18, s * 0.18, -s * 1.08, -s * 0.88, -s * 0.48, -s * 0.88);
  ctx.bezierCurveTo(-s * 0.16, -s * 0.88, -s * 0.02, -s * 0.62, 0, -s * 0.46);
  ctx.bezierCurveTo(s * 0.02, -s * 0.62, s * 0.16, -s * 0.88, s * 0.48, -s * 0.88);
  ctx.bezierCurveTo(s * 1.08, -s * 0.88, s * 1.18, s * 0.18, 0, s * 0.88);
  ctx.closePath();

  ctx.fillStyle = grad;
  ctx.fill();

  // Subtle vector specular highlight on upper-left lobe (capped below 235 RGB)
  ctx.beginPath();
  ctx.ellipse(-s * 0.44, -s * 0.46, s * 0.18, s * 0.09, -0.45, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(235, 195, 205, 0.45)';
  ctx.fill();
  ctx.restore();
}

/**
 * Draws realistic spiderweb glass cracks routed cleanly along the top-right corner & lower screen
 * so ZERO crack lines cross the `RaditNex 5G` status bar or the notification card text.
 */
function drawCornerGlassCracks(
  ctx: CanvasRenderingContext2D,
  alphaScale: number,
): void {
  if (alphaScale <= 0.01) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const fracturePaths: readonly (readonly [number, number][])[] = [
    // Lower-left impact star (well below notification card Y > 1120)
    [
      [54, 1680],
      [190, 1595],
      [370, 1540],
      [585, 1510],
      [810, 1560],
    ],
    [
      [54, 1680],
      [230, 1745],
      [455, 1840],
      [710, 1965],
    ],
    [
      [190, 1595],
      [295, 1445],
      [440, 1345],
    ],
    [
      [370, 1540],
      [490, 1665],
      [635, 1785],
    ],
    // Bottom-right corner hairline fracture
    [
      [988, 1920],
      [845, 1810],
      [735, 1710],
    ],
    // Subtle upper-right bezel corner chip (stays at X > 880, Y < 220 away from text)
    [
      [995, 185],
      [925, 235],
      [895, 305],
    ],
  ];

  for (const poly of fracturePaths) {
    ctx.beginPath();
    ctx.moveTo(poly[0][0], poly[0][1]);
    for (let i = 1; i < poly.length; i++) {
      ctx.lineTo(poly[i][0], poly[i][1]);
    }
    ctx.strokeStyle = `rgba(195, 218, 240, ${(0.42 * alphaScale).toFixed(3)})`;
    ctx.lineWidth = 3.2;
    ctx.stroke();

    ctx.strokeStyle = `rgba(18, 28, 44, ${(0.55 * alphaScale).toFixed(3)})`;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  ctx.restore();
}

function paintSmartphoneScreen(
  ctx: CanvasRenderingContext2D,
  wakeProgress: number,
  notifProgress: number,
): void {
  ctx.save();
  ctx.scale(TEX_SCALE, TEX_SCALE);

  // Base OLED off-black glass (all RGB values strictly <= 232 to prevent HDR Bloom NaN / glare)
  ctx.fillStyle = '#05080e';
  ctx.fillRect(0, 0, BASE_W, BASE_H);

  if (wakeProgress <= 0.005) {
    drawCornerGlassCracks(ctx, 0.32);
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.globalAlpha = Math.min(1, wakeProgress);

  // 1. Moody rainy midnight lockscreen wallpaper (high-contrast dark navy so UI text pops)
  const bgGrad = ctx.createLinearGradient(0, 0, 0, BASE_H);
  bgGrad.addColorStop(0, '#0d1b30');
  bgGrad.addColorStop(0.45, '#091322');
  bgGrad.addColorStop(1, '#050a13');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, BASE_W, BASE_H);

  // Top Dynamic Island pill
  drawRoundedRect(ctx, BASE_W * 0.5 - 115, 36, 230, 52, 26);
  ctx.fillStyle = '#030508';
  ctx.fill();

  // 2. DIEGETIC WATERMARK #1: Crisp Top Status Bar ("RaditNex 5G")
  ctx.font = '700 44px "Inter", "Segoe UI", system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#e2eaf4'; // RGB(226,234,244) < 255 -> zero bloom washout
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('RaditNex 5G', 62, 134);

  // Right status bar: 4 cellular signal bars + low-battery icon
  const barBaseX = 805;
  for (let b = 0; b < 4; b++) {
    const bh = 14 + b * 7;
    drawRoundedRect(ctx, barBaseX + b * 15, 148 - bh, 10, bh, 3);
    ctx.fillStyle = b < 3 ? '#dce6f2' : 'rgba(220, 230, 242, 0.35)';
    ctx.fill();
  }
  // Battery outline + 14% red warning fill
  ctx.strokeStyle = '#cfdbe8';
  ctx.lineWidth = 3.2;
  drawRoundedRect(ctx, 885, 118, 66, 30, 8);
  ctx.stroke();
  ctx.fillStyle = '#cfdbe8';
  ctx.fillRect(954, 127, 5, 12);
  drawRoundedRect(ctx, 891, 124, 16, 18, 4);
  ctx.fillStyle = '#dc3545';
  ctx.fill();

  // 3. Lockscreen Clock & Date (shifts slightly dimmer once notification arrives so focus locks on message)
  const clockAlpha = 0.92 - notifProgress * 0.18;
  ctx.fillStyle = `rgba(218, 228, 242, ${clockAlpha.toFixed(3)})`;
  ctx.font = '600 164px "Inter", "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('23:47', BASE_W * 0.5, 330);

  ctx.fillStyle = `rgba(164, 184, 210, ${clockAlpha.toFixed(3)})`;
  ctx.font = '500 38px "Inter", "Segoe UI", system-ui, sans-serif';
  ctx.fillText('Minggu, 27 Desember', BASE_W * 0.5, 442);

  // 4. Incoming Message Notification Card from "❤️"
  if (notifProgress > 0.005) {
    ctx.save();
    const slideY = (1 - notifProgress) * -95;
    ctx.globalAlpha = Math.min(1, wakeProgress) * Math.min(1, notifProgress * 1.25);
    ctx.translate(0, slideY);

    const cardX = 48;
    const cardY = 548;
    const cardW = BASE_W - 96; // 928px wide
    const cardH = 408;

    // Deep high-contrast notification card surface (no whitewash, 100% readable)
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 48);
    ctx.fillStyle = 'rgba(15, 24, 40, 0.98)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(104, 144, 198, 0.62)';
    ctx.stroke();

    // App avatar badge (rounded dark crimson-slate square + vector heart)
    drawRoundedRect(ctx, cardX + 38, cardY + 38, 88, 88, 22);
    ctx.fillStyle = '#1e293b';
    ctx.fill();
    drawVectorHeart(ctx, cardX + 82, cardY + 82, 54);

    // Sender contact name: vector Heart ('❤️') + timestamp 'Baru saja'
    drawVectorHeart(ctx, cardX + 170, cardY + 82, 48);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#9bb0cc';
    ctx.font = '500 35px "Inter", "Segoe UI", system-ui, sans-serif';
    ctx.fillText('Baru saja', cardX + cardW - 44, cardY + 82);

    // Subtle divider line
    ctx.fillStyle = 'rgba(130, 160, 200, 0.24)';
    ctx.fillRect(cardX + 38, cardY + 150, cardW - 76, 2);

    // Exact message body from ❤️: "Aku udah sama dia. Maaf ya."
    ctx.textAlign = 'left';
    ctx.fillStyle = '#e8eff8'; // Capped RGB(232,239,248) -> sharp contrast, zero bloom halo
    ctx.font = '700 62px "Inter", "Segoe UI", system-ui, -apple-system, sans-serif';
    ctx.fillText('Aku udah sama dia.', cardX + 44, cardY + 230);
    ctx.fillText('Maaf ya.', cardX + 44, cardY + 318);

    // Secondary diegetic CTA notification card on the phone lockscreen
    const ctaY = cardY + cardH + 34;
    const ctaH = 228;
    drawRoundedRect(ctx, cardX, ctaY, cardW, ctaH, 42);
    ctx.fillStyle = 'rgba(15, 24, 40, 0.94)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(104, 144, 198, 0.45)';
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#9bb0cc';
    ctx.font = '600 32px "Inter", "Segoe UI", system-ui, sans-serif';
    ctx.fillText('RaditNex', cardX + 44, ctaY + 62);

    ctx.fillStyle = '#dce6f4';
    ctx.font = '600 44px "Inter", "Segoe UI", system-ui, -apple-system, sans-serif';
    ctx.fillText('Jangan lupa follow untuk', cardX + 44, ctaY + 126);
    ctx.fillText('lanjut Part 3.', cardX + 44, ctaY + 180);

    ctx.restore();
  }

  // Bottom home indicator bar
  drawRoundedRect(ctx, BASE_W * 0.5 - 165, BASE_H - 46, 330, 12, 6);
  ctx.fillStyle = 'rgba(205, 218, 235, 0.65)';
  ctx.fill();

  ctx.restore();

  // Peripheral corner cracks (strictly outside text regions)
  drawCornerGlassCracks(ctx, 0.35 + 0.55 * wakeProgress);
  ctx.restore();
}

export const CrackedSmartphone3D: React.FC = () => {
  const frame = useCurrentFrame();

  const resources = useMemo(() => {
    const canvas =
      typeof document !== 'undefined' ? document.createElement('canvas') : null;
    if (canvas) {
      canvas.width = SCREEN_W;
      canvas.height = SCREEN_H;
    }
    const ctx = canvas ? canvas.getContext('2d') : null;
    if (ctx) {
      // Pre-paint initial screen state synchronously so texture is GPU-ready at frame 0
      paintSmartphoneScreen(ctx, 0, 0);
    }

    const tex = canvas
      ? new THREE.CanvasTexture(canvas)
      : new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 8;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;

    const bodyGeo = new THREE.BoxGeometry(
      PHONE_WIDTH,
      PHONE_LENGTH,
      PHONE_THICKNESS,
    );
    const screenGeo = new THREE.PlaneGeometry(
      PHONE_WIDTH - 0.009,
      PHONE_LENGTH - 0.011,
    );

    const bodyMat = new THREE.MeshStandardMaterial({
      color: '#1e2533',
      roughness: 0.28,
      metalness: 0.82,
    });

    // Unlit tone-mapped MeshBasicMaterial guarantees ZERO specular reflection hotspots
    // and ZERO HDR Bloom NaN / black-dot artifacts across the screen text!
    const screenMat = new THREE.MeshBasicMaterial({
      map: tex,
      toneMapped: true,
    });

    return {
      ctx,
      tex,
      bodyGeo,
      screenGeo,
      bodyMat,
      screenMat,
      lastKey: '',
    };
  }, []);

  useEffect(() => {
    return () => {
      resources.tex.dispose();
      resources.bodyGeo.dispose();
      resources.screenGeo.dispose();
      resources.bodyMat.dispose();
      resources.screenMat.dispose();
    };
  }, [resources]);

  const wakeProgress = interpolate(
    frame,
    [
      PART2_CUES.phoneScreenWakeStartFrame,
      PART2_CUES.phoneScreenWakeFullFrame,
    ],
    [0, 1],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.out(Easing.cubic),
    },
  );

  const notifProgress = interpolate(
    frame,
    [
      PART2_CUES.phoneNotificationInFrame,
      PART2_CUES.phoneNotificationInFrame + 26,
    ],
    [0, 1],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.out(Easing.back(1.15)),
    },
  );

  useLayoutEffect(() => {
    if (!resources.ctx) return;
    // Quantize cache key to 3 decimals so static holds skip redundant 2D canvas repaints!
    const key = `${wakeProgress.toFixed(3)}:${notifProgress.toFixed(3)}`;
    if (key === resources.lastKey) return;
    resources.lastKey = key;

    paintSmartphoneScreen(resources.ctx, wakeProgress, notifProgress);
    resources.tex.needsUpdate = true;
  }, [resources, wakeProgress, notifProgress]);

  const [px, py, pz] = PART2_WORLD.phonePos;

  return (
    <group name="part2-cracked-smartphone-3d" frustumCulled={false}>
      {/* Phone lying face-up on wet asphalt: local +X = world +X (right), local +Y = world -Z (screen top) */}
      <group position={[px, py, pz]} rotation={PART2_WORLD.phoneRot} frustumCulled={false}>
        {/* Brushed dark titanium chassis */}
        <mesh
          geometry={resources.bodyGeo}
          material={resources.bodyMat}
          position={[0, 0, -PHONE_THICKNESS * 0.5]}
          castShadow
          receiveShadow
          frustumCulled={false}
        />
        {/* High-contrast OLED screen plane flush on top */}
        <mesh
          geometry={resources.screenGeo}
          material={resources.screenMat}
          position={[0, 0, 0.0006]}
          frustumCulled={false}
        />
      </group>

      {/* Permanently mounted OLED puddle glow pointLight (intensity 0 before wake — zero mid-shot shader recompile!) */}
      <pointLight
        position={[px - 0.14, py + 0.12, pz + 0.04]}
        color="#7eb4ff"
        intensity={0.42 * wakeProgress}
        distance={1.35}
        decay={2}
      />
    </group>
  );
};
