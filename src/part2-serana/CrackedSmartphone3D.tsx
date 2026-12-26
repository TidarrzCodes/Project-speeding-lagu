import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Easing, interpolate, useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import { seededRange } from '../jakarta-hari-ini/prng';
import type { Vec3 } from '../jakarta-hari-ini/types';
import { PART2_BEAT_ANCHORS } from './timelinePart2';

export interface CrackedSmartphone3DProps {
  readonly position?: Vec3;
  readonly rotation?: Vec3;
  readonly sirenRedIntensity?: number;
  readonly sirenBlueIntensity?: number;
}

const PHONE_W = 0.16;
const PHONE_H = 0.32;
const PHONE_D = 0.014;
const SCREEN_W = 0.146;
const SCREEN_H = 0.304;

const SCREEN_CANVAS_W = 512;
const SCREEN_CANVAS_H = 1024;

const ACTIVE_DRAW_START = 1850;
const ACTIVE_DRAW_END = 2550;
const SCREEN_DIM_START = 2412; // 40.2s
const SCREEN_DIM_END = 2508; // 41.8s

const NOTIFY_EASE = Easing.bezier(0.22, 1, 0.36, 1);
const WAKE_EASE = Easing.bezier(0.16, 1, 0.3, 1);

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

/**
 * Draws a crisp vector Bezier red heart directly on 2D canvas
 * (never relies on system emoji fonts).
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

  ctx.beginPath();
  ctx.moveTo(0, s * 0.82);
  ctx.bezierCurveTo(-s * 0.12, s * 0.62, -s * 1.08, s * 0.12, -s * 1.02, -s * 0.34);
  ctx.bezierCurveTo(-s * 0.98, -s * 0.86, -s * 0.34, -s * 0.96, 0, -s * 0.44);
  ctx.bezierCurveTo(s * 0.34, -s * 0.96, s * 0.98, -s * 0.86, s * 1.02, -s * 0.34);
  ctx.bezierCurveTo(s * 1.08, s * 0.12, s * 0.12, s * 0.62, 0, s * 0.82);
  ctx.closePath();

  const grad = ctx.createLinearGradient(-s, -s, s, s);
  grad.addColorStop(0, '#ff4d6d');
  grad.addColorStop(0.5, '#ff2a4b');
  grad.addColorStop(1, '#c91232');
  ctx.fillStyle = grad;
  ctx.fill();

  // Subtle glossy highlight on upper-left lobe
  ctx.beginPath();
  ctx.ellipse(-s * 0.42, -s * 0.36, s * 0.22, s * 0.13, -0.55, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 220, 228, 0.52)';
  ctx.fill();

  ctx.restore();
}

function renderLockscreenCanvas(
  ctx: CanvasRenderingContext2D,
  notifyProgress: number,
  screenAlpha: number,
): void {
  const W = SCREEN_CANVAS_W;
  const H = SCREEN_CANVAS_H;

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#030508';
  ctx.fillRect(0, 0, W, H);

  if (screenAlpha <= 0.005) {
    return;
  }

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, screenAlpha));

  // Dark midnight rain lockscreen wallpaper with subtle radial gradient
  const bg = ctx.createRadialGradient(W * 0.5, H * 0.28, 30, W * 0.5, H * 0.45, H * 0.72);
  bg.addColorStop(0, '#14263f');
  bg.addColorStop(0.45, '#0b1424');
  bg.addColorStop(1, '#05080f');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle ambient rain bokeh circles on wallpaper
  const bokehs: readonly [number, number, number, string][] = [
    [95, 210, 86, 'rgba(92, 168, 255, 0.07)'],
    [410, 340, 110, 'rgba(130, 185, 255, 0.055)'],
    [160, 760, 120, 'rgba(84, 148, 230, 0.05)'],
    [390, 860, 90, 'rgba(180, 210, 255, 0.045)'],
  ];
  for (const [bx, by, br, col] of bokehs) {
    const g = ctx.createRadialGradient(bx, by, 4, bx, by, br);
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();
  }

  // --- Status Bar (Top) ---
  // Top-left: RaditNex 5G + signal bars
  ctx.fillStyle = '#edf4ff';
  ctx.font = '600 22px "Segoe UI", "Inter", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('RaditNex 5G', 34, 46);

  // 4 signal bars beside carrier text
  const sigX = 172;
  const sigBaseY = 54;
  for (let b = 0; b < 4; b++) {
    const bh = 6 + b * 4;
    ctx.fillStyle = b < 3 ? '#edf4ff' : 'rgba(237, 244, 255, 0.32)';
    drawRoundedRect(ctx, sigX + b * 7, sigBaseY - bh, 4.5, bh, 1.5);
    ctx.fill();
  }

  // Top-right: 14% red low battery indicator
  ctx.font = '700 21px "Segoe UI", "Inter", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ff5247';
  ctx.fillText('14%', 428, 46);

  // Battery outline
  drawRoundedRect(ctx, 438, 35, 40, 22, 5);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Battery terminal nub
  ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
  ctx.fillRect(480, 41, 3.5, 10);
  // Low red fill bar
  drawRoundedRect(ctx, 441.5, 38.5, 9, 15, 2);
  ctx.fillStyle = '#ff3b30';
  ctx.fill();

  // --- Lockscreen Date & Clock ---
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(214, 228, 246, 0.82)';
  ctx.font = '500 27px "Segoe UI", "Inter", sans-serif';
  ctx.fillText('Jumat, 26 Desember', W * 0.5, 150);

  ctx.fillStyle = '#f4f8ff';
  ctx.font = '200 124px "Segoe UI Light", "Segoe UI", "Inter", sans-serif';
  ctx.fillText('22:47', W * 0.5, 246);

  // --- Notification Card (pops in at phoneNotifyFrame) ---
  if (notifyProgress > 0.005) {
    const cardW = 456;
    const cardH = 158;
    const cardX = (W - cardW) * 0.5;
    const baseY = 408;
    const slideY = (1 - notifyProgress) * 46;
    const scale = 0.9 + 0.1 * notifyProgress;

    ctx.save();
    ctx.globalAlpha *= Math.min(1, notifyProgress * 1.25);
    ctx.translate(W * 0.5, baseY + cardH * 0.5 + slideY);
    ctx.scale(scale, scale);
    ctx.translate(-W * 0.5, -(baseY + cardH * 0.5));

    // Soft card drop shadow
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;

    // Frosted dark-glass card background
    drawRoundedRect(ctx, cardX, baseY, cardW, cardH, 28);
    const cardGrad = ctx.createLinearGradient(cardX, baseY, cardX, baseY + cardH);
    cardGrad.addColorStop(0, 'rgba(30, 42, 62, 0.92)');
    cardGrad.addColorStop(1, 'rgba(18, 25, 38, 0.94)');
    ctx.fillStyle = cardGrad;
    ctx.fill();

    // Reset shadow for crisp border & text
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // Crisp frosted glass rim border
    drawRoundedRect(ctx, cardX, baseY, cardW, cardH, 28);
    ctx.strokeStyle = 'rgba(188, 218, 255, 0.34)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // App / avatar circle badge on left
    const avatarX = cardX + 46;
    const avatarY = baseY + 52;
    ctx.fillStyle = 'rgba(255, 42, 75, 0.16)';
    ctx.beginPath();
    ctx.arc(avatarX, avatarY, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 72, 102, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Vector Bezier red heart inside avatar badge
    drawVectorHeart(ctx, avatarX, avatarY + 1, 24);

    // Sender Name: crisp vector red heart next to badge
    drawVectorHeart(ctx, cardX + 96, baseY + 49, 26);

    // Timestamp top-right: baru saja
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = '500 20px "Segoe UI", "Inter", sans-serif';
    ctx.fillStyle = 'rgba(184, 204, 230, 0.72)';
    ctx.fillText('baru saja', cardX + cardW - 26, baseY + 48);

    // Message text: "Aku udah sama dia. Maaf." (bold, crisp white, high legibility)
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '700 29px "Segoe UI", "Inter", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText('Aku udah sama dia. Maaf.', cardX + 28, baseY + 112);

    ctx.restore();
  }

  // --- Footer Watermark & Home Indicator ---
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 20px "Segoe UI", "Inter", sans-serif';
  ctx.fillStyle = 'rgba(190, 212, 240, 0.46)';
  ctx.fillText('@raditnex', W * 0.5, H - 56);

  drawRoundedRect(ctx, W * 0.5 - 86, H - 28, 172, 8, 4);
  ctx.fillStyle = 'rgba(232, 242, 255, 0.72)';
  ctx.fill();

  ctx.restore();
}

/**
 * Generates deterministic spiderweb crack alpha + roughness textures
 * radiating from bottom-right impact point while keeping the notification
 * message area (`y: 400..570`) clear and legible.
 */
function createCrackTextures(): {
  crackMap: THREE.CanvasTexture | null;
  crackRoughnessMap: THREE.CanvasTexture | null;
} {
  if (typeof document === 'undefined') {
    return { crackMap: null, crackRoughnessMap: null };
  }

  const W = 512;
  const H = 1024;

  const cCanvas = document.createElement('canvas');
  cCanvas.width = W;
  cCanvas.height = H;
  const ctx = cCanvas.getContext('2d');

  const rCanvas = document.createElement('canvas');
  rCanvas.width = W;
  rCanvas.height = H;
  const rctx = rCanvas.getContext('2d');

  if (!ctx || !rctx) {
    return { crackMap: null, crackRoughnessMap: null };
  }

  ctx.clearRect(0, 0, W, H);
  // Base glass is mirror-smooth (~0.06 roughness)
  rctx.fillStyle = 'rgb(16, 16, 16)';
  rctx.fillRect(0, 0, W, H);

  // Impact point near bottom-right corner
  const ox = 418;
  const oy = 812;

  // Shatter core
  const coreGrad = ctx.createRadialGradient(ox, oy, 1, ox, oy, 26);
  coreGrad.addColorStop(0, 'rgba(235, 246, 255, 0.92)');
  coreGrad.addColorStop(0.35, 'rgba(195, 222, 245, 0.48)');
  coreGrad.addColorStop(1, 'rgba(180, 210, 240, 0)');
  ctx.fillStyle = coreGrad;
  ctx.beginPath();
  ctx.arc(ox, oy, 26, 0, Math.PI * 2);
  ctx.fill();

  rctx.fillStyle = 'rgb(185, 185, 185)';
  rctx.beginPath();
  rctx.arc(ox, oy, 18, 0, Math.PI * 2);
  rctx.fill();

  const rayCount = 19;
  const rays: { angle: number; pts: [number, number][] }[] = [];

  for (let i = 0; i < rayCount; i++) {
    const baseAngle = (i / rayCount) * Math.PI * 2 + seededRange('crack-ang', -0.14, 0.14, i);
    const maxLen = seededRange('crack-len', 160, 620, i);
    const steps = 9;
    const pts: [number, number][] = [[ox, oy]];
    let cx = ox;
    let cy = oy;
    let angle = baseAngle;

    for (let s = 1; s <= steps; s++) {
      const segLen = maxLen / steps;
      angle += seededRange('crack-jitter', -0.18, 0.18, i * 20 + s);
      cx += Math.cos(angle) * segLen;
      cy += Math.sin(angle) * segLen;
      pts.push([cx, cy]);
    }
    rays.push({ angle: baseAngle, pts });
  }

  const drawCrackPath = (
    targetCtx: CanvasRenderingContext2D,
    pts: [number, number][],
    stroke: string,
    width: number,
  ) => {
    targetCtx.beginPath();
    targetCtx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      targetCtx.lineTo(pts[i][0], pts[i][1]);
    }
    targetCtx.strokeStyle = stroke;
    targetCtx.lineWidth = width;
    targetCtx.lineCap = 'round';
    targetCtx.lineJoin = 'round';
    targetCtx.stroke();
  };

  for (let i = 0; i < rays.length; i++) {
    const w = seededRange('crack-w', 1.1, 2.5, i);
    drawCrackPath(ctx, rays[i].pts, 'rgba(222, 240, 255, 0.78)', w);
    drawCrackPath(rctx, rays[i].pts, 'rgb(195, 195, 195)', w + 1.2);
  }

  // Concentric spiderweb rings linking adjacent rays
  const ringRadii = [34, 72, 128, 196, 280];
  for (let rIdx = 0; rIdx < ringRadii.length; rIdx++) {
    const rad = ringRadii[rIdx];
    for (let i = 0; i < rayCount; i++) {
      if (seededRange('crack-ring-skip', 0, 1, rIdx * 31 + i) < 0.24) continue;
      const a0 = rays[i].angle;
      const a1 = rays[(i + 1) % rayCount].angle;
      const r0 = rad * seededRange('crack-r0', 0.86, 1.14, rIdx * 50 + i);
      const r1 = rad * seededRange('crack-r1', 0.86, 1.14, rIdx * 50 + i + 1);
      const x0 = ox + Math.cos(a0) * r0;
      const y0 = oy + Math.sin(a0) * r0;
      const x1 = ox + Math.cos(a1) * r1;
      const y1 = oy + Math.sin(a1) * r1;
      const alpha = Math.max(0.22, 0.72 - rIdx * 0.11);

      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.strokeStyle = `rgba(212, 234, 255, ${alpha.toFixed(2)})`;
      ctx.lineWidth = Math.max(0.85, 1.8 - rIdx * 0.22);
      ctx.stroke();

      rctx.beginPath();
      rctx.moveTo(x0, y0);
      rctx.lineTo(x1, y1);
      rctx.strokeStyle = 'rgb(165, 165, 165)';
      rctx.lineWidth = 2.0;
      rctx.stroke();
    }
  }

  // Softly attenuate cracks over the notification message box so text stays 100% legible
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  const maskGrad = ctx.createRadialGradient(W * 0.5, 495, 40, W * 0.5, 495, 210);
  maskGrad.addColorStop(0, 'rgba(0, 0, 0, 0.84)');
  maskGrad.addColorStop(0.75, 'rgba(0, 0, 0, 0.55)');
  maskGrad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = maskGrad;
  ctx.fillRect(18, 395, W - 36, 190);
  ctx.restore();

  const crackMap = new THREE.CanvasTexture(cCanvas);
  crackMap.colorSpace = THREE.SRGBColorSpace;
  crackMap.anisotropy = 8;
  crackMap.needsUpdate = true;

  const crackRoughnessMap = new THREE.CanvasTexture(rCanvas);
  crackRoughnessMap.anisotropy = 4;
  crackRoughnessMap.needsUpdate = true;

  return { crackMap, crackRoughnessMap };
}

function createRoundedChassisGeometry(w: number, h: number, d: number, radius: number): THREE.ExtrudeGeometry {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const r = Math.min(radius, hw, hh);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: d - 0.002,
    bevelEnabled: true,
    bevelThickness: 0.001,
    bevelSize: 0.0012,
    bevelSegments: 3,
    curveSegments: 12,
  });
  geo.center();
  return geo;
}

interface StaticRaindropSpec {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly seedPhase: number;
}

const STATIC_RAINDROPS: readonly StaticRaindropSpec[] = Array.from({ length: 7 }, (_, i) => ({
  x: seededRange('phone-drop-x', -SCREEN_W * 0.42, SCREEN_W * 0.42, i),
  y: seededRange('phone-drop-y', -SCREEN_H * 0.44, SCREEN_H * 0.44, i),
  r: seededRange('phone-drop-r', 0.0032, 0.0068, i),
  seedPhase: seededRange('phone-drop-p', 0, Math.PI * 2, i),
}));

// Hero raindrop lands cleanly near lower-left of screen so it shines without blocking message
const HERO_DROP_X = -0.024;
const HERO_DROP_Y = -0.056;

/**
 * Diegetic Watermark #2 + Hero Scene 7–8 Prop:
 * Cracked 3D smartphone with dynamic lockscreen UI (`RaditNex 5G`, `❤️ Aku udah sama dia. Maaf.`,
 * `@raditnex`), spiderweb glass overlay, animated raindrop impacts, and screen illumination.
 */
export const CrackedSmartphone3D: React.FC<CrackedSmartphone3DProps> = ({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  sirenRedIntensity = 0,
  sirenBlueIntensity = 0,
}) => {
  const frame = useCurrentFrame();

  const chassisGeo = useMemo(
    () => createRoundedChassisGeometry(PHONE_W, PHONE_H, PHONE_D, 0.018),
    [],
  );

  const { screenCanvas, screenCtx, screenTexture } = useMemo(() => {
    if (typeof document === 'undefined') {
      return { screenCanvas: null, screenCtx: null, screenTexture: null };
    }
    const canvas = document.createElement('canvas');
    canvas.width = SCREEN_CANVAS_W;
    canvas.height = SCREEN_CANVAS_H;
    const ctx = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return { screenCanvas: canvas, screenCtx: ctx, screenTexture: tex };
  }, []);

  const { crackMap, crackRoughnessMap } = useMemo(() => createCrackTextures(), []);

  useEffect(() => {
    return () => {
      chassisGeo.dispose();
      screenTexture?.dispose();
      crackMap?.dispose();
      crackRoughnessMap?.dispose();
    };
  }, [chassisGeo, screenTexture, crackMap, crackRoughnessMap]);

  // Deterministic screen wake, notification pop-in, and timeout dim
  const notifyFrame = PART2_BEAT_ANCHORS.phoneNotifyFrame;

  const wakeFactor =
    frame < notifyFrame
      ? 0
      : interpolate(frame, [notifyFrame, notifyFrame + 5], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: WAKE_EASE,
        });

  const dimFactor =
    frame < SCREEN_DIM_START
      ? 1
      : interpolate(frame, [SCREEN_DIM_START, SCREEN_DIM_END], [1, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: Easing.inOut(Easing.quad),
        });

  const screenAlpha = wakeFactor * dimFactor;
  const emissiveIntensity = screenAlpha * 0.94;

  const notifyProgress =
    frame < notifyFrame
      ? 0
      : interpolate(frame, [notifyFrame, notifyFrame + 14], [0, 1], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: NOTIFY_EASE,
        });

  // Imperatively redraw canvas only during active screen frames or when state changes
  const lastStateKeyRef = useRef<string>('');
  useLayoutEffect(() => {
    if (!screenCtx || !screenTexture || !screenCanvas) return;
    const inActiveWindow = frame >= ACTIVE_DRAW_START && frame <= ACTIVE_DRAW_END;
    const stateKey = inActiveWindow
      ? `${notifyProgress.toFixed(3)}|${screenAlpha.toFixed(3)}`
      : screenAlpha > 0.005
        ? `on|${notifyProgress.toFixed(2)}|${screenAlpha.toFixed(2)}`
        : 'off';

    if (stateKey === lastStateKeyRef.current) return;
    lastStateKeyRef.current = stateKey;

    renderLockscreenCanvas(screenCtx, notifyProgress, screenAlpha);
    screenTexture.needsUpdate = true;
  }, [frame, notifyProgress, screenAlpha, screenCtx, screenTexture, screenCanvas]);

  // Hero raindrop impact animation at PART2_BEAT_ANCHORS.raindropImpactFrame
  const impactFrame = PART2_BEAT_ANCHORS.raindropImpactFrame;
  const impactDelta = frame - impactFrame;
  const heroHasLanded = impactDelta >= 0;
  const rippleProgress = heroHasLanded
    ? interpolate(impactDelta, [0, 26], [0, 1], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.out(Easing.cubic),
      })
    : 0;
  const rippleOpacity = heroHasLanded
    ? interpolate(impactDelta, [0, 3, 26], [0, 0.72, 0], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      })
    : 0;
  const heroBeadScale = heroHasLanded
    ? interpolate(impactDelta, [0, 6, 14], [0.25, 1.25, 1.0], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      })
    : 0;

  // Siren specular wash on dark glass (Scene 9-10)
  const sirenGlowColor = useMemo(() => {
    const r = Math.min(1, sirenRedIntensity * 0.95);
    const b = Math.min(1, sirenBlueIntensity * 0.95);
    return new THREE.Color(r, (r + b) * 0.14, b);
  }, [sirenRedIntensity, sirenBlueIntensity]);
  const sirenWashStrength = Math.min(1, (sirenRedIntensity + sirenBlueIntensity) * 0.24) * (1 - screenAlpha * 0.7);

  const glassZ = PHONE_D * 0.5 + 0.0022;

  return (
    <group position={position} rotation={rotation}>
      {/* Rounded metallic smartphone chassis */}
      <mesh geometry={chassisGeo} castShadow receiveShadow>
        <meshPhysicalMaterial
          color="#14181f"
          metalness={0.9}
          roughness={0.22}
          clearcoat={0.55}
          clearcoatRoughness={0.18}
        />
      </mesh>

      {/* Side power & volume buttons */}
      <mesh position={[PHONE_W * 0.5 + 0.0012, 0.036, 0]}>
        <boxGeometry args={[0.0025, 0.034, 0.005]} />
        <meshStandardMaterial color="#252b36" metalness={0.92} roughness={0.25} />
      </mesh>
      <mesh position={[-PHONE_W * 0.5 - 0.0012, 0.052, 0]}>
        <boxGeometry args={[0.0025, 0.024, 0.005]} />
        <meshStandardMaterial color="#252b36" metalness={0.92} roughness={0.25} />
      </mesh>
      <mesh position={[-PHONE_W * 0.5 - 0.0012, 0.016, 0]}>
        <boxGeometry args={[0.0025, 0.024, 0.005]} />
        <meshStandardMaterial color="#252b36" metalness={0.92} roughness={0.25} />
      </mesh>

      {/* Subtle rear camera island */}
      <mesh position={[-0.036, 0.098, -PHONE_D * 0.5 - 0.0025]}>
        <boxGeometry args={[0.058, 0.064, 0.004]} />
        <meshStandardMaterial color="#101318" metalness={0.8} roughness={0.25} />
      </mesh>

      {/* Dynamic Lockscreen OLED Display (toneMapped=true prevents HDR Bloom NaN black dots) */}
      <mesh position={[0, 0, PHONE_D * 0.5 + 0.0006]}>
        <planeGeometry args={[SCREEN_W, SCREEN_H]} />
        <meshStandardMaterial
          color={screenAlpha > 0.01 ? '#101520' : '#05070b'}
          map={screenTexture ?? undefined}
          emissive="#ffffff"
          emissiveMap={screenTexture ?? undefined}
          emissiveIntensity={emissiveIntensity}
          roughness={0.22}
          metalness={0.08}
          toneMapped={true}
        />
      </mesh>

      {/* Subtle realistic cracked cover glass catching thin reflections (never glowing lasers) */}
      <mesh position={[0, 0, glassZ]}>
        <planeGeometry args={[SCREEN_W + 0.003, SCREEN_H + 0.003]} />
        <meshPhysicalMaterial
          color="#a8c6de"
          map={crackMap ?? undefined}
          alphaMap={crackMap ?? undefined}
          roughnessMap={crackRoughnessMap ?? undefined}
          roughness={0.38}
          metalness={0.12}
          clearcoat={0.62}
          clearcoatRoughness={0.18}
          emissive={sirenGlowColor}
          emissiveIntensity={sirenWashStrength * 0.14}
          transparent
          opacity={0.32}
          depthWrite={false}
          toneMapped={true}
        />
      </mesh>

      {/* Subtle siren reflection sheen layer on dark screen */}
      {sirenWashStrength > 0.01 && (
        <mesh position={[0, 0, glassZ + 0.0004]}>
          <planeGeometry args={[SCREEN_W, SCREEN_H]} />
          <meshBasicMaterial
            color={sirenGlowColor}
            transparent
            opacity={sirenWashStrength * 0.22}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
            toneMapped={true}
          />
        </mesh>
      )}

      {/* 7 deterministic wet raindrop beads resting on glass */}
      {STATIC_RAINDROPS.map((drop, idx) => {
        const pulse = 1 + Math.sin(frame * 0.06 + drop.seedPhase) * 0.03;
        return (
          <mesh
            key={idx}
            position={[drop.x, drop.y, glassZ + 0.0008]}
            scale={[pulse, pulse, 0.35]}
          >
            <sphereGeometry args={[drop.r, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55]} />
            <meshPhysicalMaterial
              color="#d8eeff"
              roughness={0.04}
              metalness={0.05}
              clearcoat={1.0}
              clearcoatRoughness={0.04}
              transparent
              opacity={0.58}
              depthWrite={false}
            />
          </mesh>
        );
      })}

      {/* Hero Raindrop Impact at PART2_BEAT_ANCHORS.raindropImpactFrame */}
      {heroHasLanded && (
        <group position={[HERO_DROP_X, HERO_DROP_Y, glassZ + 0.001]}>
          {/* Expanding water splash ripple ring */}
          {rippleOpacity > 0.01 && (
            <mesh scale={0.45 + rippleProgress * 3.1}>
              <ringGeometry args={[0.0055, 0.0085, 28]} />
              <meshBasicMaterial
                color="#d4eeff"
                transparent
                opacity={rippleOpacity}
                blending={THREE.AdditiveBlending}
                depthWrite={false}
                toneMapped={false}
              />
            </mesh>
          )}
          {/* Refracted glistening wet bead left behind */}
          <mesh scale={[heroBeadScale, heroBeadScale, 0.38 * heroBeadScale]}>
            <sphereGeometry args={[0.0072, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55]} />
            <meshPhysicalMaterial
              color="#e6f5ff"
              roughness={0.03}
              metalness={0.08}
              clearcoat={1.0}
              clearcoatRoughness={0.02}
              transparent
              opacity={0.72}
              depthWrite={false}
            />
          </mesh>
        </group>
      )}

      {/* Local screen-glow pointLight elevated safely above glass to avoid specular NaN overflow */}
      {emissiveIntensity > 0.01 && (
        <pointLight
          position={[0, 0, 0.22]}
          color="#a8d0f8"
          intensity={emissiveIntensity * 0.45}
          distance={2.2}
          decay={1.45}
        />
      )}
    </group>
  );
};
