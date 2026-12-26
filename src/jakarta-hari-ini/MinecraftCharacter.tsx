import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import {
  SKIN_PATHS,
  configurePixelTexture,
  useMinecraftSkinTexture,
} from './assets';
import type {
  CharacterId,
  CharacterPose,
  FacialExpression,
  Vec3,
} from './types';

/** 1 Minecraft texture pixel in meters (32 px standing height = 1.80m). */
export const MC_PIXEL_METERS = 0.05625;
export const MC_STANDING_HEIGHT = 32 * MC_PIXEL_METERS; // 1.80m
export const MC_HIP_HEIGHT = 12 * MC_PIXEL_METERS; // 0.675m

const SKIN_SIZE = 64;
const UV_INSET = 0.0005 / SKIN_SIZE;
const EXPRESSION_CANVAS_SIZE = 16;

export type CharacterPosePreset =
  | 'standing'
  | 'driving-calm'
  | 'driving-ferrari'
  | 'patient-gesture'
  | 'looking-right'
  | 'laughing-passenger'
  | 'turn-shocked'
  | 'ragdoll-airborne'
  | 'stranded-prone';

export interface RigCharacterPose extends CharacterPose {
  /** Model-space translation applied before inner pose pitch (used to anchor hips at Y=0 when seated or lift prone body to Y=0.14). */
  bodyOffset?: Vec3;
  /** Inner body Euler rotation applied inside outer Y-yaw (e.g. +PI/2 pitch to lie face-up in stranded-prone). */
  poseRotation?: Vec3;
}

export interface MinecraftCharacterProps {
  /** Selects one of the 3 verified 64x64 SLIM project skins and matching facial palette. */
  characterId?: CharacterId;
  /** Optional explicit skin texture URL override (defaults to SKIN_PATHS[characterId]). */
  skinPath?: string;
  /** Deterministic pose preset name. */
  preset?: CharacterPosePreset;
  /** Normalized progress [0..1] (or simTime in seconds for 'ragdoll-airborne') driving the preset. */
  presetProgress?: number;
  /** Full or partial pose overrides (compatible with types.ts CharacterPose and RigCharacterPose). */
  pose?: Partial<RigCharacterPose>;
  /** World/parent position [x, y, z] in meters. */
  position?: Vec3;
  /** World/parent Euler rotation [x, y, z] in radians. Facing -Z at [0, 0, 0]. */
  rotation?: Vec3;
  /** Uniform character scale (1.0 = 1.80m; ~0.76 inside Pajero, ~0.68 inside Ferrari). */
  scale?: number;
  /** Direct limb rotation overrides (highest precedence over pose and preset). */
  headRot?: Vec3;
  torsoRot?: Vec3;
  leftArmRot?: Vec3;
  rightArmRot?: Vec3;
  leftLegRot?: Vec3;
  rightLegRot?: Vec3;
  bodyOffset?: Vec3;
  /** Active facial expression drawn on the pixel-sharp front face CanvasTexture plane. */
  expression?: FacialExpression;
  /** Overall opacity [0..1] of the expression overlay. */
  expressionOpacity?: number;
  /** Optional source expression for smooth deterministic crossfade into `expression`. */
  fromExpression?: FacialExpression;
  /** Crossfade blend factor [0..1] from `fromExpression` (0) to `expression` (1). */
  expressionBlend?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/**
 * Maps pixel coordinates [x, y, w, h] on a 64x64 top-down Minecraft skin PNG
 * onto one BoxGeometry face (4 vertices: [0]=TL, [1]=TR, [2]=BL, [3]=BR).
 */
function setFaceUVs(
  uvAttr: THREE.BufferAttribute,
  faceIndex: number,
  px: number,
  py: number,
  pw: number,
  ph: number,
  flipHorizontal = false,
  flipVertical = false,
): void {
  const uMin = px / SKIN_SIZE + UV_INSET;
  const uMax = (px + pw) / SKIN_SIZE - UV_INSET;
  const vMax = 1 - py / SKIN_SIZE - UV_INSET;
  const vMin = 1 - (py + ph) / SKIN_SIZE + UV_INSET;

  const uL = flipHorizontal ? uMax : uMin;
  const uR = flipHorizontal ? uMin : uMax;
  const vT = flipVertical ? vMin : vMax;
  const vB = flipVertical ? vMax : vMin;

  const base = faceIndex * 4;
  uvAttr.setXY(base + 0, uL, vT);
  uvAttr.setXY(base + 1, uR, vT);
  uvAttr.setXY(base + 2, uL, vB);
  uvAttr.setXY(base + 3, uR, vB);
}

/**
 * Builds a pixel-accurate BoxGeometry in character -Z-forward space with exact
 * 64x64 Minecraft net UVs (Right=+X, Left=-X, Top=+Y, Bottom=-Y, Back=+Z, Front=-Z).
 */
function createMinecraftBoxGeometry(
  boxWpx: number,
  boxHpx: number,
  boxDpx: number,
  uvWpx: number,
  uvHpx: number,
  uvDpx: number,
  uOrigin: number,
  vOrigin: number,
): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(
    boxWpx * MC_PIXEL_METERS,
    boxHpx * MC_PIXEL_METERS,
    boxDpx * MC_PIXEL_METERS,
  );
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;

  // Face 0 (+X): Character Right side
  setFaceUVs(uv, 0, uOrigin, vOrigin + uvDpx, uvDpx, uvHpx);
  // Face 1 (-X): Character Left side
  setFaceUVs(uv, 1, uOrigin + uvDpx + uvWpx, vOrigin + uvDpx, uvDpx, uvHpx);
  // Face 2 (+Y): Top face (flips H & V so PNG bottom edge stitches to -Z front and left edge stitches to +X right)
  setFaceUVs(uv, 2, uOrigin + uvDpx, vOrigin, uvWpx, uvDpx, true, true);
  // Face 3 (-Y): Bottom face (flips H & V to match Minecraft ModelPart chin-fold orientation)
  setFaceUVs(
    uv,
    3,
    uOrigin + uvDpx + uvWpx,
    vOrigin,
    uvWpx,
    uvDpx,
    true,
    true,
  );
  // Face 4 (+Z): Character Back
  setFaceUVs(
    uv,
    4,
    uOrigin + uvDpx + uvWpx + uvDpx,
    vOrigin + uvDpx,
    uvWpx,
    uvHpx,
  );
  // Face 5 (-Z): Character Front (face/chest)
  setFaceUVs(uv, 5, uOrigin + uvDpx, vOrigin + uvDpx, uvWpx, uvHpx);

  uv.needsUpdate = true;
  return geo;
}

interface SlimCharacterGeometries {
  headBase: THREE.BoxGeometry;
  headOverlay: THREE.BoxGeometry;
  torsoBase: THREE.BoxGeometry;
  torsoOverlay: THREE.BoxGeometry;
  rightArmBase: THREE.BoxGeometry;
  rightArmOverlay: THREE.BoxGeometry;
  leftArmBase: THREE.BoxGeometry;
  leftArmOverlay: THREE.BoxGeometry;
  rightLegBase: THREE.BoxGeometry;
  rightLegOverlay: THREE.BoxGeometry;
  leftLegBase: THREE.BoxGeometry;
  leftLegOverlay: THREE.BoxGeometry;
  expressionPlane: THREE.PlaneGeometry;
}

/**
 * Constructs all 12 boxes for a 64x64 SLIM (Alex 3px-wide arm) Minecraft skin
 * with verified non-bleeding UVs for all base and 2nd-layer overlays.
 */
function createSlimCharacterGeometries(): SlimCharacterGeometries {
  return {
    // Head: 8x8x8 base (0,0) + 8.5x8.5x8.5 Hat overlay (32,0)
    headBase: createMinecraftBoxGeometry(8, 8, 8, 8, 8, 8, 0, 0),
    headOverlay: createMinecraftBoxGeometry(8.5, 8.5, 8.5, 8, 8, 8, 32, 0),

    // Torso: 8x12x4 base (16,16) + 8.5x12.5x4.5 Jacket overlay (16,32)
    torsoBase: createMinecraftBoxGeometry(8, 12, 4, 8, 12, 4, 16, 16),
    torsoOverlay: createMinecraftBoxGeometry(8.5, 12.5, 4.5, 8, 12, 4, 16, 32),

    // Right Arm (SLIM 3px): 3x12x4 base (40,16) + 3.5x12.5x4.5 Sleeve overlay (40,32)
    rightArmBase: createMinecraftBoxGeometry(3, 12, 4, 3, 12, 4, 40, 16),
    rightArmOverlay: createMinecraftBoxGeometry(
      3.5,
      12.5,
      4.5,
      3,
      12,
      4,
      40,
      32,
    ),

    // Left Arm (SLIM 3px): 3x12x4 base (32,48) + 3.5x12.5x4.5 Sleeve overlay (48,48)
    leftArmBase: createMinecraftBoxGeometry(3, 12, 4, 3, 12, 4, 32, 48),
    leftArmOverlay: createMinecraftBoxGeometry(
      3.5,
      12.5,
      4.5,
      3,
      12,
      4,
      48,
      48,
    ),

    // Right Leg: 4x12x4 base (0,16) + 4.5x12.5x4.5 Pant overlay (0,32)
    rightLegBase: createMinecraftBoxGeometry(4, 12, 4, 4, 12, 4, 0, 16),
    rightLegOverlay: createMinecraftBoxGeometry(4.5, 12.5, 4.5, 4, 12, 4, 0, 32),

    // Left Leg: 4x12x4 base (16,48) + 4.5x12.5x4.5 Pant overlay (0,48)
    leftLegBase: createMinecraftBoxGeometry(4, 12, 4, 4, 12, 4, 16, 48),
    leftLegOverlay: createMinecraftBoxGeometry(4.5, 12.5, 4.5, 4, 12, 4, 0, 48),

    // 8x8-px face overlay plane
    expressionPlane: new THREE.PlaneGeometry(
      8 * MC_PIXEL_METERS,
      8 * MC_PIXEL_METERS,
    ),
  };
}

function disposeSlimGeometries(geos: SlimCharacterGeometries): void {
  geos.headBase.dispose();
  geos.headOverlay.dispose();
  geos.torsoBase.dispose();
  geos.torsoOverlay.dispose();
  geos.rightArmBase.dispose();
  geos.rightArmOverlay.dispose();
  geos.leftArmBase.dispose();
  geos.leftArmOverlay.dispose();
  geos.rightLegBase.dispose();
  geos.rightLegOverlay.dispose();
  geos.leftLegBase.dispose();
  geos.leftLegOverlay.dispose();
  geos.expressionPlane.dispose();
}

function pxFill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

/**
 * Draws a crisp 16x16 nearest-neighbor pixel-art facial expression aligned to
 * each verified skin's exact 8x8 face pixel layout (2 sub-pixels per MC pixel).
 */
function createExpressionTexture(
  characterId: CharacterId,
  expression: FacialExpression,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') {
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = EXPRESSION_CANVAS_SIZE;
  canvas.height = EXPRESSION_CANVAS_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }

  ctx.clearRect(0, 0, EXPRESSION_CANVAS_SIZE, EXPRESSION_CANVAS_SIZE);

  if (characterId === 'girlfriend') {
    // Cewek.png: eyes y=12..14 (cy=8..13) at x=9..10 (cx=2..5) & x=13..14 (cx=10..13), mouth y=15 (cy=14..15)
    if (expression === 'neutral') {
      pxFill(ctx, 7, 14, 2, 1, '#c87e8b');
    } else if (expression === 'smile') {
      // Soft rosy blush below eyes
      pxFill(ctx, 2, 13, 2, 1, 'rgba(255, 132, 158, 0.58)');
      pxFill(ctx, 12, 13, 2, 1, 'rgba(255, 132, 158, 0.58)');
      // Bright joyful sparkle highlights on irises
      pxFill(ctx, 3, 10, 1, 1, '#ffffff');
      pxFill(ctx, 11, 10, 1, 1, '#ffffff');
      // Happy upturned warm laughing smile at y=14..15 (x=10..13 -> cx=5..10)
      pxFill(ctx, 5, 13, 1, 1, '#cf6a80');
      pxFill(ctx, 10, 13, 1, 1, '#cf6a80');
      pxFill(ctx, 6, 14, 4, 2, '#b04860');
      pxFill(ctx, 7, 14, 2, 1, '#fff6f8');
    } else if (expression === 'shocked') {
      // Raised alarmed eyebrows at y=11 (cy=6)
      pxFill(ctx, 2, 6, 3, 1, '#46618f');
      pxFill(ctx, 5, 7, 1, 1, '#46618f');
      pxFill(ctx, 11, 6, 3, 1, '#46618f');
      pxFill(ctx, 10, 7, 1, 1, '#46618f');
      // Wide surprised eyes (bright white sclera highlight around x=9..10, 13..14, y=12..14)
      pxFill(ctx, 2, 8, 4, 1, '#3d5682');
      pxFill(ctx, 10, 8, 4, 1, '#3d5682');
      pxFill(ctx, 2, 9, 4, 4, '#ffffff');
      pxFill(ctx, 10, 9, 4, 4, '#ffffff');
      // Contracted stunned dark-blue irises + pinprick highlight
      pxFill(ctx, 3, 10, 2, 2, '#3a5480');
      pxFill(ctx, 11, 10, 2, 2, '#3a5480');
      pxFill(ctx, 3, 10, 1, 1, '#eef5ff');
      pxFill(ctx, 11, 10, 1, 1, '#eef5ff');
      // Small open shocked "o" mouth at x=11..12, y=14..15 (cx=7..8, cy=13..15)
      pxFill(ctx, 6, 13, 4, 3, 'rgba(253, 226, 229, 0.55)');
      pxFill(ctx, 7, 13, 2, 3, '#6b293b');
      pxFill(ctx, 7, 15, 2, 1, '#99475b');
    } else if (expression === 'guilty') {
      // Furrowed tilted sad/guilty brows (inner raised, outer dropped)
      pxFill(ctx, 2, 8, 2, 1, '#46618f');
      pxFill(ctx, 4, 7, 2, 1, '#46618f');
      pxFill(ctx, 10, 7, 2, 1, '#46618f');
      pxFill(ctx, 12, 8, 2, 1, '#46618f');
      // Glassy glistening lower lids
      pxFill(ctx, 2, 13, 4, 1, 'rgba(220, 238, 255, 0.85)');
      pxFill(ctx, 10, 13, 4, 1, 'rgba(220, 238, 255, 0.85)');
      // Tense flat/downturned mouth at y=15
      pxFill(ctx, 6, 14, 4, 1, '#a65768');
      pxFill(ctx, 5, 15, 1, 1, '#a65768');
      pxFill(ctx, 10, 15, 1, 1, '#a65768');
    } else if (expression === 'unconscious') {
      pxFill(ctx, 2, 9, 4, 4, '#fde2e5');
      pxFill(ctx, 10, 9, 4, 4, '#fde2e5');
      pxFill(ctx, 2, 12, 4, 1, '#526e9a');
      pxFill(ctx, 10, 12, 4, 1, '#526e9a');
      pxFill(ctx, 7, 14, 2, 1, '#b87683');
    }
  } else if (characterId === 'pajeroDriver') {
    // Pengemudi Pajero.png: eyes y=13..14 (cy=10..13), mouth y=15 (cy=14..15), skin #8d8179
    if (expression === 'neutral') {
      pxFill(ctx, 6, 14, 4, 1, '#5d534d');
    } else if (expression === 'smile') {
      pxFill(ctx, 6, 14, 4, 1, '#5d534d');
      pxFill(ctx, 5, 13, 1, 1, '#6b6059');
      pxFill(ctx, 10, 13, 1, 1, '#6b6059');
    } else if (expression === 'guilty') {
      // Quiet heavy-lidded patient/heartbroken expression
      pxFill(ctx, 2, 10, 4, 1, '#8d8179');
      pxFill(ctx, 10, 10, 4, 1, '#8d8179');
      pxFill(ctx, 2, 11, 4, 1, '#373737');
      pxFill(ctx, 10, 11, 4, 1, '#373737');
      pxFill(ctx, 6, 14, 4, 1, '#544a45');
    } else if (expression === 'shocked') {
      // Widened eyes right at impact
      pxFill(ctx, 2, 10, 4, 1, '#2b2b2b');
      pxFill(ctx, 10, 10, 4, 1, '#2b2b2b');
      pxFill(ctx, 2, 11, 4, 3, '#dedede');
      pxFill(ctx, 10, 11, 4, 3, '#dedede');
      pxFill(ctx, 3, 12, 2, 2, '#3a4044');
      pxFill(ctx, 11, 12, 2, 2, '#3a4044');
      pxFill(ctx, 7, 14, 2, 2, '#4a3d38');
    } else if (expression === 'unconscious') {
      // Closed eyes (#373737 horizontal line at y=14 over #8d8179 skin) for Act 4 stranded pose
      pxFill(ctx, 2, 10, 4, 4, '#8d8179');
      pxFill(ctx, 10, 10, 4, 4, '#8d8179');
      pxFill(ctx, 2, 12, 4, 1, '#373737');
      pxFill(ctx, 10, 12, 4, 1, '#373737');
      pxFill(ctx, 7, 14, 2, 1, '#584e48');
    }
  } else {
    // Pengemudi Ferrari.png: eyes y=12..14 (cy=8..13), skin #d7d7d7 / #fefefe
    if (expression === 'neutral') {
      pxFill(ctx, 6, 14, 4, 1, '#8a7a78');
    } else if (expression === 'smile') {
      // Confident smirk while chatting with Pacar in Act 1
      pxFill(ctx, 6, 14, 4, 1, '#825d5d');
      pxFill(ctx, 10, 13, 1, 1, '#825d5d');
    } else if (expression === 'shocked') {
      pxFill(ctx, 2, 9, 4, 4, '#ffffff');
      pxFill(ctx, 10, 9, 4, 4, '#ffffff');
      pxFill(ctx, 3, 10, 2, 2, '#222222');
      pxFill(ctx, 11, 10, 2, 2, '#222222');
      pxFill(ctx, 7, 14, 2, 2, '#5e4242');
    } else if (expression === 'guilty') {
      pxFill(ctx, 4, 7, 2, 1, '#3a3a3a');
      pxFill(ctx, 10, 7, 2, 1, '#3a3a3a');
      pxFill(ctx, 6, 14, 4, 1, '#7a6666');
    } else if (expression === 'unconscious') {
      pxFill(ctx, 2, 9, 4, 4, '#d7d7d7');
      pxFill(ctx, 10, 9, 4, 4, '#d7d7d7');
      pxFill(ctx, 2, 12, 4, 1, '#2a2a2a');
      pxFill(ctx, 10, 12, 4, 1, '#2a2a2a');
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  configurePixelTexture(texture);
  return texture;
}

/**
 * Deterministic pose generator for all Act 1-4 character choreography presets.
 * - Seated presets anchor the hip at local Y=0 via `bodyOffset: [0, -MC_HIP_HEIGHT, 0]`.
 * - `'ragdoll-airborne'` centers the torso at local [0, 0, 0] for clean mid-air tumbling.
 * - `'stranded-prone'` lies face-up at local Y=0.14 (pass road ground Y=0 on outer position).
 */
export function getCharacterPosePreset(
  preset: CharacterPosePreset,
  progress = 0,
): RigCharacterPose {
  const p = Number.isFinite(progress) ? progress : 0;

  switch (preset) {
    case 'standing':
      return {
        bodyOffset: [0, 0, 0],
        poseRotation: [0, 0, 0],
        head: [0, 0, 0],
        torso: [0, 0, 0],
        leftArm: [0, 0, -0.05],
        rightArm: [0, 0, 0.05],
        leftLeg: [0, 0, 0],
        rightLeg: [0, 0, 0],
        expression: 'neutral',
        expressionIntensity: 0.7,
      };

    case 'driving-calm': {
      const breath = Math.sin(p * Math.PI * 2);
      return {
        bodyOffset: [0, -MC_HIP_HEIGHT, 0],
        poseRotation: [0, 0, 0],
        head: [-0.04 + breath * 0.018, 0, 0],
        torso: [0.06 + breath * 0.012, 0, 0],
        leftArm: [1.06 + breath * 0.015, 0, 0.22],
        rightArm: [1.06 + breath * 0.015, 0, -0.22],
        leftLeg: [1.45, 0.08, -0.05],
        rightLeg: [1.45, -0.08, 0.05],
        expression: 'neutral',
        expressionIntensity: 0.75,
      };
    }

    case 'driving-ferrari': {
      const chatBob = Math.sin(p * Math.PI * 6);
      return {
        bodyOffset: [0, -MC_HIP_HEIGHT, 0],
        poseRotation: [0, 0, 0],
        head: [0.02 + chatBob * 0.04, 0.42 + chatBob * 0.06, -0.04],
        torso: [-0.08, 0.14, 0],
        leftArm: [1.32, 0, 0.24],
        rightArm: [1.38, 0, -0.18],
        leftLeg: [1.48, 0.06, -0.04],
        rightLeg: [1.48, -0.06, 0.04],
        expression: 'smile',
        expressionIntensity: 0.9,
      };
    }

    case 'patient-gesture': {
      // Si A Act 1 (Frames 270-360): calm right hand rises gently toward chest while
      // left hand steadies the wheel and head/shoulders dip in a quiet patient sigh.
      const liftUp = smoothstep(0.05, 0.44, p);
      const liftDown = smoothstep(0.76, 1.0, p);
      const chestHold = clamp01(liftUp - liftDown * 0.65);
      const sigh = smoothstep(0.28, 0.78, p) * (1 - 0.25 * smoothstep(0.82, 1.0, p));
      const gentlePat = Math.sin(p * Math.PI * 3) * 0.03 * chestHold;

      return {
        bodyOffset: [0, -MC_HIP_HEIGHT - 0.028 * sigh, 0],
        poseRotation: [0, 0, 0],
        head: [
          -0.06 - 0.24 * sigh,
          -0.42 * (1 - 0.65 * sigh),
          0.06 * sigh,
        ],
        torso: [0.06 + 0.08 * sigh, -0.08 * (1 - sigh), 0],
        leftArm: [1.06 - 0.05 * sigh, 0, 0.24],
        rightArm: [
          1.06 + 0.34 * chestHold + gentlePat,
          -0.18 * chestHold,
          -0.22 - 0.62 * chestHold,
        ],
        leftLeg: [1.45, 0.08, -0.05],
        rightLeg: [1.45, -0.08, 0.05],
        expression: 'guilty',
        expressionIntensity: 0.35 + 0.65 * sigh,
      };
    }

    case 'looking-right': {
      // Negative Y rotation turns -Z-facing character cleanly toward +X (world right, into Ferrari).
      const turn = smoothstep(0, 1, p);
      return {
        bodyOffset: [0, -MC_HIP_HEIGHT, 0],
        poseRotation: [0, 0, 0],
        head: [-0.04, -1.16 * turn, 0.04 * turn],
        torso: [0.05, -0.18 * turn, 0],
        leftArm: [1.06, 0, 0.22],
        rightArm: [1.02, 0, -0.20],
        leftLeg: [1.45, 0.08, -0.05],
        rightLeg: [1.45, -0.08, 0.05],
        expression: 'neutral',
        expressionIntensity: 0.8,
      };
    }

    case 'laughing-passenger': {
      // Pacar Act 1 (Frames 0-360): angled toward Cowo Lain (+X), joyful bob & hand gesture.
      const bob = Math.sin(p * Math.PI * 6);
      const bobFast = Math.sin(p * Math.PI * 12 + 0.6);
      const handWave = 0.5 + 0.5 * bob;
      return {
        bodyOffset: [0, -MC_HIP_HEIGHT, 0],
        poseRotation: [0, 0, 0],
        head: [0.06 + bob * 0.10, -0.58 + bobFast * 0.07, 0.08 * bob],
        torso: [0.04 + bob * 0.035, -0.34, 0.03 * bob],
        leftArm: [0.88 + 0.36 * handWave, 0.08, 0.44 + 0.14 * bobFast],
        rightArm: [0.74 + 0.18 * bobFast, -0.06, -0.18 - 0.12 * bob],
        leftLeg: [1.42, 0.10, -0.06],
        rightLeg: [1.42, -0.08, 0.06],
        expression: 'smile',
        expressionIntensity: 1.0,
      };
    }

    case 'turn-shocked': {
      // Pacar Act 1 (Frames 360-440): head sweeps from Cowo Lain (+X) to Pajero (-X, positive Y yaw).
      const turn = smoothstep(0.0, 0.62, p);
      const stiffen = smoothstep(0.32, 0.76, p);
      const shockExpr = p >= 0.34;
      return {
        bodyOffset: [0, -MC_HIP_HEIGHT + 0.015 * stiffen, 0],
        poseRotation: [0, 0, 0],
        head: [
          lerp(0.06, 0.08, stiffen),
          lerp(-0.58, 1.15, turn),
          lerp(0.06, 0, turn),
        ],
        torso: [lerp(0.05, -0.04, stiffen), lerp(-0.34, 0.16, turn), 0],
        leftArm: [
          lerp(1.12, 0.42, stiffen),
          0,
          lerp(0.46, 0.12, stiffen),
        ],
        rightArm: [
          lerp(0.78, 0.36, stiffen),
          0,
          lerp(-0.22, -0.10, stiffen),
        ],
        leftLeg: [1.42, 0.06, -0.05],
        rightLeg: [1.42, -0.06, 0.05],
        expression: shockExpr ? 'shocked' : 'smile',
        expressionIntensity: shockExpr ? smoothstep(0.34, 0.58, p) : 1 - smoothstep(0.20, 0.36, p),
      };
    }

    case 'ragdoll-airborne': {
      // Si A Act 3 (Frames 2520-3540): dramatic slow-motion mid-air tumbled limbs driven by simTime/progress.
      const t = p;
      return {
        bodyOffset: [0, -0.90, 0],
        poseRotation: [0, 0, 0],
        head: [
          -0.30 + Math.sin(t * 2.5 + 0.5) * 0.26,
          0.22 + Math.cos(t * 1.8) * 0.30,
          Math.sin(t * 2.1) * 0.22,
        ],
        torso: [
          0.32 + Math.sin(t * 1.9) * 0.22,
          Math.cos(t * 1.4) * 0.30,
          Math.sin(t * 1.6 + 0.8) * 0.20,
        ],
        leftArm: [
          2.22 + Math.sin(t * 2.3) * 0.42,
          0.24,
          -0.68 + Math.cos(t * 1.9) * 0.26,
        ],
        rightArm: [
          1.92 + Math.cos(t * 2.1 + 1.1) * 0.44,
          -0.22,
          0.76 + Math.sin(t * 2.0) * 0.26,
        ],
        leftLeg: [
          0.56 + Math.sin(t * 2.2 + 0.7) * 0.36,
          0.14,
          -0.30 + Math.cos(t * 1.7) * 0.18,
        ],
        rightLeg: [
          -0.34 + Math.cos(t * 2.0 + 2.1) * 0.38,
          -0.16,
          0.34 + Math.sin(t * 1.8) * 0.18,
        ],
        expression: 'shocked',
        expressionIntensity: 0.9,
      };
    }

    case 'stranded-prone': {
      // Si A Act 4 (Frames 3840-4920): lying face-up ON TOP of wet asphalt.
      // Minecraft head + hat half-thickness is 4.5px (0.253m), so bodyOffset.y = 0.27
      // ensures the back of the head rests cleanly on Y=0 without clipping into the road.
      const faintBreath = Math.sin(p * Math.PI * 4) * 0.012;
      return {
        bodyOffset: [0, 0.27, 0],
        poseRotation: [Math.PI / 2, 0, 0],
        head: [-0.06, 0.42, 0.12],
        torso: [faintBreath, 0, 0.04],
        leftArm: [0.12, 0.06, -0.72],
        rightArm: [0.24, -0.08, 0.96],
        leftLeg: [0.05, 0.06, -0.18],
        rightLeg: [0.09, -0.06, 0.26],
        expression: 'unconscious',
        expressionIntensity: 1.0,
      };
    }
  }
}

/** Smoothly interpolates two RigCharacterPose snapshots for seamless shot transitions. */
export function blendCharacterPoses(
  from: RigCharacterPose,
  to: RigCharacterPose,
  t: number,
): RigCharacterPose {
  const k = clamp01(t);
  return {
    bodyOffset: lerpVec3(
      from.bodyOffset ?? [0, 0, 0],
      to.bodyOffset ?? [0, 0, 0],
      k,
    ),
    poseRotation: lerpVec3(
      from.poseRotation ?? [0, 0, 0],
      to.poseRotation ?? [0, 0, 0],
      k,
    ),
    head: lerpVec3(from.head, to.head, k),
    torso: lerpVec3(from.torso, to.torso, k),
    leftArm: lerpVec3(from.leftArm, to.leftArm, k),
    rightArm: lerpVec3(from.rightArm, to.rightArm, k),
    leftLeg: lerpVec3(from.leftLeg, to.leftLeg, k),
    rightLeg: lerpVec3(from.rightLeg, to.rightLeg, k),
    expression: k < 0.5 ? from.expression : to.expression,
    expressionIntensity: lerp(
      from.expressionIntensity ?? 1,
      to.expressionIntensity ?? 1,
      k,
    ),
  };
}

/**
 * Pixel-sharp 64x64 SLIM (Alex 3px arm) articulated Minecraft character rig with
 * full 2nd-layer skin overlays and deterministic CanvasTexture facial expression plane.
 * Faces -Z forward at rotation={[0, 0, 0]} to match world & vehicle coordinates.
 */
export const MinecraftCharacter: React.FC<MinecraftCharacterProps> = ({
  characterId = 'pajeroDriver',
  skinPath,
  preset = 'standing',
  presetProgress = 0,
  pose,
  position,
  rotation,
  scale,
  headRot,
  torsoRot,
  leftArmRot,
  rightArmRot,
  leftLegRot,
  rightLegRot,
  bodyOffset,
  expression,
  expressionOpacity,
  fromExpression,
  expressionBlend = 1,
  castShadow = true,
  receiveShadow = true,
}) => {
  const resolvedSkinPath = skinPath ?? SKIN_PATHS[characterId];
  const skinTexture = useMinecraftSkinTexture(resolvedSkinPath);

  const geometries = useMemo(() => createSlimCharacterGeometries(), []);
  useEffect(() => {
    return () => {
      disposeSlimGeometries(geometries);
    };
  }, [geometries]);

  const basePreset = useMemo(
    () => getCharacterPosePreset(preset, presetProgress),
    [preset, presetProgress],
  );

  const finalPosition: Vec3 = position ?? pose?.position ?? [0, 0, 0];
  const finalRotation: Vec3 = rotation ?? pose?.rotation ?? [0, 0, 0];
  const finalScale = scale ?? pose?.scale ?? 1;

  const finalBodyOffset: Vec3 =
    bodyOffset ?? pose?.bodyOffset ?? basePreset.bodyOffset ?? [0, 0, 0];
  const finalPoseRotation: Vec3 =
    pose?.poseRotation ?? basePreset.poseRotation ?? [0, 0, 0];

  const finalHead: Vec3 = headRot ?? pose?.head ?? basePreset.head;
  const finalTorso: Vec3 = torsoRot ?? pose?.torso ?? basePreset.torso;
  const finalLeftArm: Vec3 = leftArmRot ?? pose?.leftArm ?? basePreset.leftArm;
  const finalRightArm: Vec3 =
    rightArmRot ?? pose?.rightArm ?? basePreset.rightArm;
  const finalLeftLeg: Vec3 = leftLegRot ?? pose?.leftLeg ?? basePreset.leftLeg;
  const finalRightLeg: Vec3 =
    rightLegRot ?? pose?.rightLeg ?? basePreset.rightLeg;

  const activeExpression: FacialExpression =
    expression ?? pose?.expression ?? basePreset.expression ?? 'neutral';
  const activeOpacity = clamp01(
    expressionOpacity ??
      pose?.expressionIntensity ??
      basePreset.expressionIntensity ??
      1,
  );
  const blend = clamp01(expressionBlend);

  const primaryExprTex = useMemo(
    () => createExpressionTexture(characterId, activeExpression),
    [characterId, activeExpression],
  );
  useEffect(() => {
    return () => {
      primaryExprTex?.dispose();
    };
  }, [primaryExprTex]);

  const secondaryExprTex = useMemo(() => {
    if (!fromExpression || fromExpression === activeExpression) {
      return null;
    }
    return createExpressionTexture(characterId, fromExpression);
  }, [characterId, fromExpression, activeExpression]);
  useEffect(() => {
    return () => {
      secondaryExprTex?.dispose();
    };
  }, [secondaryExprTex]);

  const primaryAlpha = secondaryExprTex ? activeOpacity * blend : activeOpacity;
  const secondaryAlpha = secondaryExprTex ? activeOpacity * (1 - blend) : 0;

  // When lying prone (poseRotation.x != 0), shift model-space center of mass to origin
  // BEFORE pitching flat so bodyOffset.y lifts cleanly in world-up space.
  const isPronePitch = Math.abs(finalPoseRotation[0]) > 0.01;
  const innerPivotShiftY = isPronePitch ? -16 * MC_PIXEL_METERS : 0;

  // Pixel-exact joint coordinates in unscaled standing model space (feet at Y=0):
  const hipY = 12 * MC_PIXEL_METERS;
  const torsoCenterLocalY = 6 * MC_PIXEL_METERS;
  const shoulderLocalY = 10 * MC_PIXEL_METERS; // 22px total (2px below 24px shoulder top)
  const neckLocalY = 12 * MC_PIXEL_METERS; // 24px total
  const armOffsetX = 5.5 * MC_PIXEL_METERS; // Torso half-width 4px + Slim arm half-width 1.5px
  const legOffsetX = 2 * MC_PIXEL_METERS;

  return (
    <group
      position={finalPosition}
      rotation={finalRotation}
      scale={finalScale}
    >
      <group position={finalBodyOffset} rotation={finalPoseRotation}>
        <group position={[0, innerPivotShiftY, 0]}>
          {/* Hip anchor at Y = 12 px */}
          <group position={[0, hipY, 0]}>
            {/* Torso + Upper Body hierarchy (pivoted at waist/hip bottom) */}
            <group rotation={finalTorso}>
              {/* Torso base + Jacket overlay */}
              <mesh
                geometry={geometries.torsoBase}
                position={[0, torsoCenterLocalY, 0]}
                castShadow={castShadow}
                receiveShadow={receiveShadow}
              >
                <meshStandardMaterial
                  map={skinTexture}
                  roughness={0.78}
                  metalness={0.04}
                  alphaTest={0.5}
                />
              </mesh>
              <mesh
                geometry={geometries.torsoOverlay}
                position={[0, torsoCenterLocalY, 0]}
                castShadow={castShadow}
                receiveShadow={receiveShadow}
              >
                <meshStandardMaterial
                  map={skinTexture}
                  transparent
                  alphaTest={0.1}
                  side={THREE.DoubleSide}
                  roughness={0.78}
                  metalness={0.04}
                />
              </mesh>

              {/* Head + Hat overlay + Expression plane (pivoted at neck bottom Y=24px) */}
              <group position={[0, neckLocalY, 0]} rotation={finalHead}>
                <mesh
                  geometry={geometries.headBase}
                  position={[0, 4 * MC_PIXEL_METERS, 0]}
                  castShadow={castShadow}
                  receiveShadow={receiveShadow}
                >
                  <meshStandardMaterial
                    map={skinTexture}
                    roughness={0.76}
                    metalness={0.03}
                    alphaTest={0.5}
                  />
                </mesh>
                <mesh
                  geometry={geometries.headOverlay}
                  position={[0, 4 * MC_PIXEL_METERS, 0]}
                  castShadow={castShadow}
                  receiveShadow={receiveShadow}
                >
                  <meshStandardMaterial
                    map={skinTexture}
                    transparent
                    alphaTest={0.1}
                    side={THREE.DoubleSide}
                    roughness={0.76}
                    metalness={0.03}
                  />
                </mesh>

                {/* Primary expression overlay plane positioned just outside the -Z hat front */}
                {primaryExprTex && primaryAlpha > 0.01 && (
                  <mesh
                    geometry={geometries.expressionPlane}
                    position={[0, 4 * MC_PIXEL_METERS, -4.32 * MC_PIXEL_METERS]}
                    rotation={[0, Math.PI, 0]}
                    renderOrder={2}
                  >
                    <meshStandardMaterial
                      map={primaryExprTex}
                      transparent
                      opacity={primaryAlpha}
                      depthWrite={false}
                      polygonOffset
                      polygonOffsetFactor={-2}
                      polygonOffsetUnits={-2}
                      roughness={0.78}
                      metalness={0.0}
                    />
                  </mesh>
                )}

                {/* Secondary crossfade expression plane when transitioning between two expressions */}
                {secondaryExprTex && secondaryAlpha > 0.01 && (
                  <mesh
                    geometry={geometries.expressionPlane}
                    position={[0, 4 * MC_PIXEL_METERS, -4.34 * MC_PIXEL_METERS]}
                    rotation={[0, Math.PI, 0]}
                    renderOrder={3}
                  >
                    <meshStandardMaterial
                      map={secondaryExprTex}
                      transparent
                      opacity={secondaryAlpha}
                      depthWrite={false}
                      polygonOffset
                      polygonOffsetFactor={-3}
                      polygonOffsetUnits={-3}
                      roughness={0.78}
                      metalness={0.0}
                    />
                  </mesh>
                )}
              </group>

              {/* Right Arm (SLIM 3x12x4 at +X, pivoted at shoulder Y=22px) */}
              <group
                position={[armOffsetX, shoulderLocalY, 0]}
                rotation={finalRightArm}
              >
                <mesh
                  geometry={geometries.rightArmBase}
                  position={[0, -4 * MC_PIXEL_METERS, 0]}
                  castShadow={castShadow}
                  receiveShadow={receiveShadow}
                >
                  <meshStandardMaterial
                    map={skinTexture}
                    roughness={0.78}
                    metalness={0.04}
                    alphaTest={0.5}
                  />
                </mesh>
                <mesh
                  geometry={geometries.rightArmOverlay}
                  position={[0, -4 * MC_PIXEL_METERS, 0]}
                  castShadow={castShadow}
                  receiveShadow={receiveShadow}
                >
                  <meshStandardMaterial
                    map={skinTexture}
                    transparent
                    alphaTest={0.1}
                    side={THREE.DoubleSide}
                    roughness={0.78}
                    metalness={0.04}
                  />
                </mesh>
              </group>

              {/* Left Arm (SLIM 3x12x4 at -X, pivoted at shoulder Y=22px) */}
              <group
                position={[-armOffsetX, shoulderLocalY, 0]}
                rotation={finalLeftArm}
              >
                <mesh
                  geometry={geometries.leftArmBase}
                  position={[0, -4 * MC_PIXEL_METERS, 0]}
                  castShadow={castShadow}
                  receiveShadow={receiveShadow}
                >
                  <meshStandardMaterial
                    map={skinTexture}
                    roughness={0.78}
                    metalness={0.04}
                    alphaTest={0.5}
                  />
                </mesh>
                <mesh
                  geometry={geometries.leftArmOverlay}
                  position={[0, -4 * MC_PIXEL_METERS, 0]}
                  castShadow={castShadow}
                  receiveShadow={receiveShadow}
                >
                  <meshStandardMaterial
                    map={skinTexture}
                    transparent
                    alphaTest={0.1}
                    side={THREE.DoubleSide}
                    roughness={0.78}
                    metalness={0.04}
                  />
                </mesh>
              </group>
            </group>

            {/* Right Leg (4x12x4 at +X, pivoted at hip Y=12px) */}
            <group position={[legOffsetX, 0, 0]} rotation={finalRightLeg}>
              <mesh
                geometry={geometries.rightLegBase}
                position={[0, -6 * MC_PIXEL_METERS, 0]}
                castShadow={castShadow}
                receiveShadow={receiveShadow}
              >
                <meshStandardMaterial
                  map={skinTexture}
                  roughness={0.82}
                  metalness={0.04}
                  alphaTest={0.5}
                />
              </mesh>
              <mesh
                geometry={geometries.rightLegOverlay}
                position={[0, -6 * MC_PIXEL_METERS, 0]}
                castShadow={castShadow}
                receiveShadow={receiveShadow}
              >
                <meshStandardMaterial
                  map={skinTexture}
                  transparent
                  alphaTest={0.1}
                  side={THREE.DoubleSide}
                  roughness={0.82}
                  metalness={0.04}
                />
              </mesh>
            </group>

            {/* Left Leg (4x12x4 at -X, pivoted at hip Y=12px) */}
            <group position={[-legOffsetX, 0, 0]} rotation={finalLeftLeg}>
              <mesh
                geometry={geometries.leftLegBase}
                position={[0, -6 * MC_PIXEL_METERS, 0]}
                castShadow={castShadow}
                receiveShadow={receiveShadow}
              >
                <meshStandardMaterial
                  map={skinTexture}
                  roughness={0.82}
                  metalness={0.04}
                  alphaTest={0.5}
                />
              </mesh>
              <mesh
                geometry={geometries.leftLegOverlay}
                position={[0, -6 * MC_PIXEL_METERS, 0]}
                castShadow={castShadow}
                receiveShadow={receiveShadow}
              >
                <meshStandardMaterial
                  map={skinTexture}
                  transparent
                  alphaTest={0.1}
                  side={THREE.DoubleSide}
                  roughness={0.82}
                  metalness={0.04}
                />
              </mesh>
            </group>
          </group>
        </group>
      </group>
    </group>
  );
};

export default MinecraftCharacter;
