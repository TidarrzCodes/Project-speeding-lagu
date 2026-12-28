import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { MeshReflectorMaterial } from '@react-three/drei';
import { useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import { configurePixelTexture } from './assets';
import { fbm3D, seededRandom, seededRange } from './prng';
import { getTrafficLightState } from './timeline';
import type { TrafficLightState } from './types';
import { VolumetricCone } from './VolumetricCone';
import { WetGrassField } from './WetGrassField';
import {
  CHUNK_COUNT,
  CHUNK_LENGTH,
  CROSS_STREET_CENTER_Z,
  CROSS_STREET_END_Z,
  CROSS_STREET_START_Z,
  CROSS_STREET_WIDTH,
  INTERSECTION_CHUNK_BASE_Z,
  INTERSECTION_CHUNK_INDEX,
  INTERSECTION_STOP_LINE_Z,
  LANE_DIVIDER_LEFT_X,
  LANE_DIVIDER_RIGHT_X,
  MONAS_HORIZON_OFFSET_Z,
  POOLED_STREETLIGHT_PAIRS,
  ROAD_HALF_WIDTH,
  ROAD_WIDTH,
  SIDEWALK_HEIGHT,
  SIDEWALK_INNER_X,
  STREETLIGHT_ARM_LENGTH,
  STREETLIGHT_HEIGHT,
  STREETLIGHT_LAMP_X,
  STREETLIGHT_LAMP_Y,
  STREETLIGHT_SPACING,
  STREETLIGHT_X,
  TOTAL_TRACK_LENGTH,
  TRAFFIC_LIGHT_HEAD_FERRARI_X,
  TRAFFIC_LIGHT_HEAD_PAJERO_X,
  TRAFFIC_LIGHT_HEAD_Y,
  TRAFFIC_LIGHT_POLE_X,
  TRAFFIC_LIGHT_TRUSS_END_X,
  TRAFFIC_LIGHT_TRUSS_START_X,
  TRAFFIC_LIGHT_TRUSS_Y,
  TRAFFIC_LIGHT_Z,
  WET_ASPHALT_MATERIAL,
  WORLD_COLORS,
  ZEBRA_CROSSING_FAR_Z,
  ZEBRA_CROSSING_NEAR_Z,
  computeWrappedChunk,
  getChunkBaseZ,
} from './worldConfig';

export interface MinecraftWorldProps {
  /** Meters traveled forward along -Z; world chunks shift +Z and wrap cleanly. Defaults to 0. */
  scrollZ?: number;
  /** Whether the Act 1 intersection & traffic light gantry appear on the initial pass. Defaults to true. */
  showIntersection?: boolean;
  /** Override traffic light state; defaults to getTrafficLightState(useCurrentFrame()). */
  trafficLightState?: TrafficLightState;
  /** Active camera Z coordinate used to pool nearby streetlight pointLights and anchor distant horizon. Defaults to 0. */
  cameraZ?: number;
  /** Lightweight Studio preview mode (pools 4 instead of 6 dynamic streetlight pointLights). */
  previewMode?: boolean;
  /** Number of instanced 3D wet grass blades per 48m chunk (driven by renderQuality.ts). */
  grassBladesPerChunk?: number;
  /** Act 2 speeding factor [0..1+] driving roadside grass wind wake as Pajero passes. */
  speedStreaks?: number;
  /** Centers chunks, wet reflector road, outer terrain apron, and 4-cardinal mountains symmetrically for 360° orbits. */
  symmetric360?: boolean;
}

interface VoxelPos {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface FenceRunSpec {
  readonly id: string;
  readonly x: number;
  readonly zStart: number;
  readonly posts: number;
  readonly hasTorch: boolean;
}

interface CottageSpec {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly facingSign: -1 | 1;
}

interface PuddleSpec {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly w: number;
  readonly d: number;
}

interface ChunkTerrainData {
  readonly grassBlocks: readonly VoxelPos[];
  readonly dirtBlocks: readonly VoxelPos[];
  readonly stoneBlocks: readonly VoxelPos[];
  readonly oakLogs: readonly VoxelPos[];
  readonly oakLeaves: readonly VoxelPos[];
  readonly fences: readonly FenceRunSpec[];
  readonly cottages: readonly CottageSpec[];
}

interface ChunkLayout {
  readonly chunkIndex: number;
  readonly baseZ: number;
  readonly regularTerrain: ChunkTerrainData;
  readonly intersectionTerrain: ChunkTerrainData | null;
  readonly puddles: readonly PuddleSpec[];
}

interface WorldResources {
  readonly asphaltColor: THREE.Texture;
  readonly asphaltCrossColor: THREE.Texture;
  readonly lanePaint: THREE.Texture;
  readonly trafficFace: THREE.Texture;
  readonly cobblestoneCurb: THREE.Texture;
  readonly cobblestoneCurbNear: THREE.Texture;
  readonly cobblestoneCurbFar: THREE.Texture;
  readonly cobblestoneBlock: THREE.Texture;
  readonly grassGroundTiled: THREE.Texture;
  readonly grassGroundNear: THREE.Texture;
  readonly grassGroundFar: THREE.Texture;
  readonly grassTop: THREE.Texture;
  readonly grassSide: THREE.Texture;
  readonly dirt: THREE.Texture;
  readonly stone: THREE.Texture;
  readonly oakLogSide: THREE.Texture;
  readonly oakLogTop: THREE.Texture;
  readonly oakLeaves: THREE.Texture;
  readonly oakPlanks: THREE.Texture;
  readonly glowstone: THREE.Texture;
  readonly radialGlow: THREE.Texture;
  readonly coneFadeAlpha: THREE.Texture;
  readonly unitCubeGeo: THREE.BoxGeometry;
  readonly grassBlockMaterials: THREE.MeshStandardMaterial[];
  readonly dirtBlockMat: THREE.MeshStandardMaterial;
  readonly stoneBlockMat: THREE.MeshStandardMaterial;
  readonly oakLogMaterials: THREE.MeshStandardMaterial[];
  readonly oakLeavesMat: THREE.MeshStandardMaterial;
  readonly oakPlanksMat: THREE.MeshStandardMaterial;
  readonly cobblestoneMat: THREE.MeshStandardMaterial;
  readonly glowstoneMat: THREE.MeshStandardMaterial;
  readonly dispose: () => void;
}

type PixelPainter = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
) => void;

const CURB_WIDTH = 1.0; // Cobblestone block road edge X = 7.6 .. 8.6
const GRASS_PLAIN_START_X = SIDEWALK_INNER_X + CURB_WIDTH; // 8.6
const GRASS_PLAIN_WIDTH = 140; // Covers |X| = 8.6 .. 148.6 (140 integer 1m Minecraft blocks per side)
const GRASS_PLAIN_CENTER_X = GRASS_PLAIN_START_X + GRASS_PLAIN_WIDTH * 0.5; // 78.6

function createPixelCanvasTexture(
  width: number,
  height: number,
  paint: PixelPainter,
  repeatX = 1,
  repeatY = 1,
): THREE.Texture {
  if (typeof document === 'undefined') {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 88;
      data[i + 1] = 152;
      data[i + 2] = 52;
      data[i + 3] = 255;
    }
    const fallback = new THREE.DataTexture(
      data,
      width,
      height,
      THREE.RGBAFormat,
    );
    fallback.wrapS = THREE.RepeatWrapping;
    fallback.wrapT = THREE.RepeatWrapping;
    fallback.repeat.set(repeatX, repeatY);
    return configurePixelTexture(fallback);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    paint(ctx, width, height);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  return configurePixelTexture(texture);
}

/** Creates a smooth optical falloff CanvasTexture for light halos, road sheen pools, and mist cones. */
function createSoftOpticalTexture(
  width: number,
  height: number,
  paint: PixelPainter,
): THREE.Texture {
  if (typeof document === 'undefined') {
    const data = new Uint8Array(width * height * 4);
    const fallback = new THREE.DataTexture(
      data,
      width,
      height,
      THREE.RGBAFormat,
    );
    fallback.magFilter = THREE.LinearFilter;
    fallback.minFilter = THREE.LinearFilter;
    fallback.generateMipmaps = false;
    fallback.needsUpdate = true;
    return fallback;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    paint(ctx, width, height);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

function paintGrassTopPixels(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): void {
  const greens = [
    '#5ea836',
    '#6bb840',
    '#4f922c',
    '#76c44a',
    '#468325',
    '#579d31',
    '#64b03b',
  ];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const r = seededRandom('mc-grass-top', idx);
      const col = greens[Math.floor(r * greens.length)];
      ctx.fillStyle = col;
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

function paintDirtPixels(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seedTag: string,
): void {
  const dirtPalette = [
    '#8c6244',
    '#7a5439',
    '#9a6e4e',
    '#6b472f',
    '#835b3f',
    '#704c33',
  ];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const r = seededRandom(seedTag, idx);
      if (r > 0.93) {
        // Classic Minecraft small grey pebble flecks inside dirt
        ctx.fillStyle = r > 0.965 ? '#969aa3' : '#7b808a';
      } else {
        ctx.fillStyle =
          dirtPalette[Math.floor((r / 0.93) * dirtPalette.length)];
      }
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

function paintCobblestonePixels(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): void {
  // Authentic blocky Minecraft cobblestone stone-cell layout (16x16)
  for (let y = 0; y < h; y++) {
    const band = Math.floor(y / 4);
    const xOff = (band % 2) * 4;
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const n = seededRandom('mc-cobble', idx);
      const sx = (x + xOff) % 8;
      const sy = y % 4;
      const isMortar =
        sy === 0 ||
        sx === 0 ||
        (sy === 3 && sx === 7) ||
        (band % 2 === 1 && sy === 2 && sx === 4);
      const isHighlight = sy === 1 && sx >= 1 && sx <= 5;
      let v = 96 + Math.floor(n * 28);
      if (isMortar) {
        v = 48 + Math.floor(n * 16);
      } else if (isHighlight) {
        v += 24;
      }
      ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

function createWorldResources(): WorldResources {
  const allTextures: THREE.Texture[] = [];
  const allMaterials: THREE.Material[] = [];

  const registerTex = (tex: THREE.Texture): THREE.Texture => {
    allTextures.push(tex);
    return tex;
  };
  const registerMat = <T extends THREE.Material>(mat: T): T => {
    allMaterials.push(mat);
    return mat;
  };

  const paintAsphalt: PixelPainter = (ctx, w, h) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const r = seededRandom('mc-asphalt', idx);
        const isBlockSeam = x % 16 === 0 || y % 16 === 0;
        const isPuddle =
          (x >= 4 && x <= 12 && y >= 5 && y <= 13 && r > 0.28) ||
          (x >= 19 && x <= 28 && y >= 18 && y <= 27 && r > 0.32);

        let cr = 21 + Math.floor(r * 10);
        let cg = 26 + Math.floor(r * 11);
        let cb = 36 + Math.floor(r * 13);

        if (isBlockSeam) {
          cr -= 6;
          cg -= 7;
          cb -= 8;
        }
        if (isPuddle) {
          cr = 12 + Math.floor(r * 6);
          cg = 17 + Math.floor(r * 8);
          cb = 28 + Math.floor(r * 12);
        }

        ctx.fillStyle = `rgb(${Math.max(6, cr)},${Math.max(8, cg)},${Math.max(12, cb)})`;
        ctx.fillRect(x, y, 1, 1);
      }
    }
  };

  const asphaltColor = registerTex(
    createPixelCanvasTexture(32, 32, paintAsphalt, 5, 16),
  );
  const asphaltCrossColor = registerTex(
    createPixelCanvasTexture(32, 32, paintAsphalt, 18, 4),
  );

  const lanePaint = registerTex(
    createPixelCanvasTexture(
      16,
      16,
      (ctx, w, h) => {
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const n = seededRandom('mc-paint', y * w + x);
            const v = 216 + Math.floor(n * 34);
            ctx.fillStyle = `rgb(${v},${v},${v})`;
            ctx.fillRect(x, y, 1, 1);
          }
        }
      },
      1,
      1,
    ),
  );

  const trafficFace = registerTex(
    createPixelCanvasTexture(16, 32, (ctx, w, h) => {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const n = seededRandom('mc-tl-face', y * w + x);
          const border = x === 0 || x === w - 1 || y === 0 || y === h - 1;
          const v = border ? 44 : 20 + Math.floor(n * 10);
          ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
          ctx.fillRect(x, y, 1, 1);
        }
      }
      const socketYs = [3, 12, 21];
      for (const sy of socketYs) {
        ctx.fillStyle = '#090b10';
        ctx.fillRect(4, sy, 8, 7);
      }
    }),
  );

  const cobblestoneCurb = registerTex(
    createPixelCanvasTexture(16, 16, paintCobblestonePixels, 1, 48),
  );
  const cobblestoneCurbNear = registerTex(
    createPixelCanvasTexture(16, 16, paintCobblestonePixels, 1, 22),
  );
  const cobblestoneCurbFar = registerTex(
    createPixelCanvasTexture(16, 16, paintCobblestonePixels, 1, 14),
  );
  const cobblestoneBlock = registerTex(
    createPixelCanvasTexture(16, 16, paintCobblestonePixels, 1, 1),
  );

  const grassGroundTiled = registerTex(
    createPixelCanvasTexture(16, 16, paintGrassTopPixels, GRASS_PLAIN_WIDTH, CHUNK_LENGTH),
  );
  const grassGroundNear = registerTex(
    createPixelCanvasTexture(16, 16, paintGrassTopPixels, GRASS_PLAIN_WIDTH, 22),
  );
  const grassGroundFar = registerTex(
    createPixelCanvasTexture(16, 16, paintGrassTopPixels, GRASS_PLAIN_WIDTH, 14),
  );
  const grassTop = registerTex(
    createPixelCanvasTexture(16, 16, paintGrassTopPixels, 1, 1),
  );

  const grassSide = registerTex(
    createPixelCanvasTexture(16, 16, (ctx, w, h) => {
      paintDirtPixels(ctx, w, h, 'mc-grass-side-dirt');
      // Classic Minecraft jagged green overhang along top 3..6 pixels
      const overhangProfile = [4, 3, 5, 4, 3, 6, 5, 3, 4, 5, 4, 3, 5, 6, 4, 3];
      const greens = ['#5ea836', '#6bb840', '#4f922c', '#76c44a', '#579d31'];
      for (let x = 0; x < w; x++) {
        const drop = overhangProfile[x % overhangProfile.length];
        for (let y = 0; y < drop; y++) {
          const r = seededRandom('mc-gs-green', y * w + x);
          ctx.fillStyle = greens[Math.floor(r * greens.length)];
          ctx.fillRect(x, y, 1, 1);
        }
        // Subtle 1px dark dirt shadow directly underneath grass overhang
        if (drop < h) {
          ctx.fillStyle = '#523622';
          ctx.fillRect(x, drop, 1, 1);
        }
      }
    }),
  );

  const dirt = registerTex(
    createPixelCanvasTexture(16, 16, (ctx, w, h) => {
      paintDirtPixels(ctx, w, h, 'mc-dirt');
    }),
  );

  const stone = registerTex(
    createPixelCanvasTexture(16, 16, (ctx, w, h) => {
      for (let y = 0; y < h; y++) {
        const rowTone = seededRandom('mc-stone-row', y) > 0.5 ? 6 : -4;
        for (let x = 0; x < w; x++) {
          const n = seededRandom('mc-stone', y * w + x);
          const streak = x % 4 === 0 && y % 3 === 0 ? -12 : 0;
          const v = Math.max(
            62,
            Math.min(155, 108 + rowTone + streak + Math.floor(n * 22)),
          );
          ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }),
  );

  const oakLogSide = registerTex(
    createPixelCanvasTexture(16, 16, (ctx, w, h) => {
      const barkCols = ['#6c5034', '#5b422a', '#7c5d3d', '#4c3621', '#674c31'];
      for (let x = 0; x < w; x++) {
        const colBase = x % 3 === 0 ? 1 : 0;
        for (let y = 0; y < h; y++) {
          const n = seededRandom('mc-oak-bark', y * w + x);
          const pick = Math.min(
            barkCols.length - 1,
            Math.floor(n * (barkCols.length - 1)) + colBase,
          );
          ctx.fillStyle = barkCols[pick];
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }),
  );

  const oakLogTop = registerTex(
    createPixelCanvasTexture(16, 16, (ctx, w, h) => {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const distEdge = Math.min(x, y, w - 1 - x, h - 1 - y);
          const n = seededRandom('mc-oak-top', y * w + x);
          if (distEdge === 0) {
            ctx.fillStyle = '#5a4129';
          } else if (distEdge === 1 || distEdge === 4) {
            ctx.fillStyle = n > 0.5 ? '#9d7c49' : '#8d6e3f';
          } else {
            ctx.fillStyle = n > 0.5 ? '#b8945c' : '#a98550';
          }
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }),
  );

  const oakLeaves = registerTex(
    createPixelCanvasTexture(16, 16, (ctx, w, h) => {
      const leafCols = [
        '#3d7c27',
        '#4f9634',
        '#2d601c',
        '#62ad42',
        '#366f22',
        '#214615',
      ];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const n = seededRandom('mc-oak-leaves', y * w + x);
          const cluster = ((x >> 1) + (y >> 1)) % 3 === 0 && n > 0.55;
          ctx.fillStyle = cluster
            ? '#1e4214'
            : leafCols[Math.floor(n * leafCols.length)];
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }),
  );

  const oakPlanks = registerTex(
    createPixelCanvasTexture(16, 16, (ctx, w, h) => {
      const tones = ['#b58c52', '#a67f48', '#c39a5d', '#997340'];
      for (let y = 0; y < h; y++) {
        const plankRow = Math.floor(y / 4);
        const isSeamY = y % 4 === 0;
        const seamX = (plankRow * 5 + 3) % 16;
        for (let x = 0; x < w; x++) {
          const n = seededRandom('mc-planks', y * w + x);
          if (isSeamY || x === seamX) {
            ctx.fillStyle = '#6f512b';
          } else {
            ctx.fillStyle = tones[Math.floor(n * tones.length)];
          }
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }),
  );

  const glowstone = registerTex(
    createPixelCanvasTexture(16, 16, (ctx, w, h) => {
      const palette = ['#ffdf8e', '#ffc255', '#fff4c8', '#e39b32', '#9e621d'];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const n = seededRandom('mc-glowstone', y * w + x);
          const isCrack =
            (x % 5 === 0 && y % 4 !== 1) || (y % 5 === 0 && x % 4 !== 2);
          ctx.fillStyle = isCrack
            ? '#8c5519'
            : palette[Math.floor(n * (palette.length - 1))];
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }),
  );

  const radialGlow = registerTex(
    createSoftOpticalTexture(64, 64, (ctx, w, h) => {
      const cx = w * 0.5;
      const cy = h * 0.5;
      const r = w * 0.5;
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
      grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.55)');
      grad.addColorStop(0.62, 'rgba(255, 255, 255, 0.14)');
      grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }),
  );

  const coneFadeAlpha = registerTex(
    createSoftOpticalTexture(4, 64, (ctx, w, h) => {
      // Three.js alphaMap reads RGB luminance (green channel), so fade solid white -> solid black
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0.0, 'rgb(240, 240, 240)');
      grad.addColorStop(0.45, 'rgb(96, 96, 96)');
      grad.addColorStop(1.0, 'rgb(0, 0, 0)');
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }),
  );

  // Procedural Minecraft-Shader wet micro-roughness & subtle height bump maps
  // Keeps albedo NearestFilter pixel-sharp while catching wet specular highlights like SEUS PTGI / BSL
  const mcWetRoughnessMap = registerTex(
    createSoftOpticalTexture(64, 64, (ctx, w, h) => {
      const img = ctx.createImageData(w, h);
      const data = img.data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const n = fbm3D(x * 0.14, y * 0.14, 1.3, 3, 'mc-wet-rough');
          // Wet rain patches (low roughness ~0.18 -> 46) vs damp stone/wood (~0.72 -> 184)
          const v = Math.round(Math.max(38, Math.min(198, 118 + n * 76)));
          const idx = (y * w + x) * 4;
          data[idx] = v;
          data[idx + 1] = v;
          data[idx + 2] = v;
          data[idx + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    }),
  );
  mcWetRoughnessMap.wrapS = THREE.RepeatWrapping;
  mcWetRoughnessMap.wrapT = THREE.RepeatWrapping;

  const mcBlockBumpMap = registerTex(
    createPixelCanvasTexture(16, 16, (ctx, w, h) => {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const n = seededRandom('mc-bump', y * w + x);
          const edge = x === 0 || y === 0 ? -36 : 0;
          const v = Math.max(20, Math.min(240, Math.round(118 + n * 70 + edge)));
          ctx.fillStyle = `rgb(${v},${v},${v})`;
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }),
  );

  // Complementary/SEUS-style procedural 1px block-edge bevel normalMap so voxel edges catch wet rim light
  const mcBevelNormalMap = registerTex(
    createSoftOpticalTexture(32, 32, (ctx, w, h) => {
      const img = ctx.createImageData(w, h);
      const data = img.data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          let nx = 0;
          let ny = 0;
          if (x < 2) nx = -0.55;
          else if (x >= w - 2) nx = 0.55;
          if (y < 2) ny = -0.55;
          else if (y >= h - 2) ny = 0.55;
          const idx = (y * w + x) * 4;
          data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
          data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
          data[idx + 2] = 255;
          data[idx + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    }),
  );
  mcBevelNormalMap.wrapS = THREE.RepeatWrapping;
  mcBevelNormalMap.wrapT = THREE.RepeatWrapping;

  const unitCubeGeo = new THREE.BoxGeometry(1, 1, 1);
  const bevelNormalScale = new THREE.Vector2(0.32, 0.32);

  // Wet porosity darkening + SEUS-style wet roughnessMap, bevel normalMap & bumpMap (albedo remains NearestFilter)
  const grassTopMat = registerMat(
    new THREE.MeshStandardMaterial({
      map: grassTop,
      roughnessMap: mcWetRoughnessMap,
      normalMap: mcBevelNormalMap,
      normalScale: bevelNormalScale,
      bumpMap: mcBlockBumpMap,
      bumpScale: 0.022,
      color: '#bdd4b2',
      emissive: '#1e3f12',
      emissiveIntensity: 0.36,
      roughness: 0.52,
      metalness: 0.06,
      envMapIntensity: 1.45,
    }),
  );
  const grassSideMat = registerMat(
    new THREE.MeshStandardMaterial({
      map: grassSide,
      roughnessMap: mcWetRoughnessMap,
      normalMap: mcBevelNormalMap,
      normalScale: bevelNormalScale,
      bumpMap: mcBlockBumpMap,
      bumpScale: 0.025,
      color: '#b4c2ad',
      emissive: '#1a2111',
      emissiveIntensity: 0.25,
      roughness: 0.62,
      metalness: 0.05,
      envMapIntensity: 1.3,
    }),
  );
  const dirtBlockMat = registerMat(
    new THREE.MeshStandardMaterial({
      map: dirt,
      bumpMap: mcBlockBumpMap,
      bumpScale: 0.028,
      color: '#a89c92',
      emissive: '#17100a',
      emissiveIntensity: 0.16,
      roughness: 0.72,
      metalness: 0.03,
    }),
  );
  const stoneBlockMat = registerMat(
    new THREE.MeshStandardMaterial({
      map: stone,
      roughnessMap: mcWetRoughnessMap,
      normalMap: mcBevelNormalMap,
      normalScale: bevelNormalScale,
      bumpMap: mcBlockBumpMap,
      bumpScale: 0.035,
      color: '#8e99ac',
      emissive: '#0c111c',
      emissiveIntensity: 0.14,
      roughness: 0.52,
      metalness: 0.14,
      envMapIntensity: 1.55,
    }),
  );
  const oakLogSideMat = registerMat(
    new THREE.MeshStandardMaterial({
      map: oakLogSide,
      color: '#dfd2c4',
      emissive: '#1c130c',
      emissiveIntensity: 0.18,
      roughness: 0.85,
      metalness: 0.02,
    }),
  );
  const oakLogTopMat = registerMat(
    new THREE.MeshStandardMaterial({
      map: oakLogTop,
      color: '#e6d8c5',
      emissive: '#1e160d',
      emissiveIntensity: 0.18,
      roughness: 0.82,
      metalness: 0.02,
    }),
  );
  const oakLeavesMat = registerMat(
    new THREE.MeshStandardMaterial({
      map: oakLeaves,
      color: '#ddf2d2',
      emissive: '#173310',
      emissiveIntensity: 0.28,
      roughness: 0.72,
      metalness: 0.03,
    }),
  );
  const oakPlanksMat = registerMat(
    new THREE.MeshStandardMaterial({
      map: oakPlanks,
      roughnessMap: mcWetRoughnessMap,
      bumpMap: mcBlockBumpMap,
      bumpScale: 0.032,
      color: '#e8d8c0',
      emissive: '#22180c',
      emissiveIntensity: 0.22,
      roughness: 0.65,
      metalness: 0.05,
      envMapIntensity: 1.3,
    }),
  );
  const cobblestoneMat = registerMat(
    new THREE.MeshStandardMaterial({
      map: cobblestoneBlock,
      roughnessMap: mcWetRoughnessMap,
      normalMap: mcBevelNormalMap,
      normalScale: bevelNormalScale,
      bumpMap: mcBlockBumpMap,
      bumpScale: 0.042,
      color: '#8b96ab',
      emissive: '#0e131e',
      emissiveIntensity: 0.14,
      roughness: 0.44,
      metalness: 0.18,
      envMapIntensity: 1.65,
    }),
  );
  const glowstoneMat = registerMat(
    new THREE.MeshStandardMaterial({
      map: glowstone,
      emissiveMap: glowstone,
      color: '#ffd98a',
      emissive: '#ffb84d',
      emissiveIntensity: 3.1,
      roughness: 0.25,
      toneMapped: false,
    }),
  );

  // BoxGeometry face order: [+X, -X, +Y, -Y, +Z, -Z]
  const grassBlockMaterials = [
    grassSideMat,
    grassSideMat,
    grassTopMat,
    dirtBlockMat,
    grassSideMat,
    grassSideMat,
  ];
  const oakLogMaterials = [
    oakLogSideMat,
    oakLogSideMat,
    oakLogTopMat,
    oakLogTopMat,
    oakLogSideMat,
    oakLogSideMat,
  ];

  return {
    asphaltColor,
    asphaltCrossColor,
    lanePaint,
    trafficFace,
    cobblestoneCurb,
    cobblestoneCurbNear,
    cobblestoneCurbFar,
    cobblestoneBlock,
    grassGroundTiled,
    grassGroundNear,
    grassGroundFar,
    grassTop,
    grassSide,
    dirt,
    stone,
    oakLogSide,
    oakLogTop,
    oakLeaves,
    oakPlanks,
    glowstone,
    radialGlow,
    coneFadeAlpha,
    unitCubeGeo,
    grassBlockMaterials,
    dirtBlockMat,
    stoneBlockMat,
    oakLogMaterials,
    oakLeavesMat,
    oakPlanksMat,
    cobblestoneMat,
    glowstoneMat,
    dispose: () => {
      unitCubeGeo.dispose();
      for (const mat of allMaterials) {
        mat.dispose();
      }
      for (const tex of allTextures) {
        tex.dispose();
      }
    },
  };
}

/**
 * Periodic deterministic terrain height (integer 1m Minecraft blocks, 0..7)
 * guaranteed seamless across the 384m infinite scrolling loop.
 */
function sampleHillHeight(
  absX: number,
  worldZ: number,
  side: -1 | 1,
): number {
  if (absX < 12) return 0;
  const distFromRoad = absX - 11; // 1 .. 18
  const theta = (worldZ / TOTAL_TRACK_LENGTH) * Math.PI * 2;
  const sideShift = side > 0 ? 1.7 : -0.6;

  // Multi-harmonic periodic rolling Minecraft plains & hills
  const wave1 = Math.sin(theta * 4 + absX * 0.24 + sideShift);
  const wave2 = Math.cos(theta * 8 - absX * 0.36 + sideShift * 1.9) * 0.55;
  const wave3 = Math.sin(theta * 16 + absX * 0.52 - sideShift) * 0.25;
  const ridge = (wave1 + wave2 + wave3 + 1.45) * 0.5; // roughly [0, 1.6]

  // Ramp gently near road (1-2 blocks at |X|=12..14) up to 4-7 block cliffs further out
  const slopeCap =
    distFromRoad <= 2
      ? 1.5
      : distFromRoad <= 5
        ? 3.2
        : distFromRoad <= 10
          ? 5.2
          : 7.0;

  const raw = Math.max(0, ridge * slopeCap - (distFromRoad <= 2 ? 0.55 : 0.2));
  return Math.min(7, Math.floor(raw));
}

/**
 * Builds deterministic voxel hill blocks, classic Minecraft oak trees, fences,
 * and distant village cottages for one 48m chunk.
 */
function buildChunkTerrain(
  chunkIndex: number,
  baseZ: number,
  clearCrossStreet: boolean,
): ChunkTerrainData {
  const grassBlocks: VoxelPos[] = [];
  const dirtBlocks: VoxelPos[] = [];
  const stoneBlocks: VoxelPos[] = [];
  const oakLogs: VoxelPos[] = [];
  const oakLeaves: VoxelPos[] = [];
  const fences: FenceRunSpec[] = [];
  const cottages: CottageSpec[] = [];

  // Cross-street local Z window inside intersection chunk: [-10, +2] (+2m embankment clearance)
  const isInCrossCorridor = (lz: number): boolean =>
    clearCrossStreet && lz >= -11 && lz <= 3;

  const xMin = 12;
  const xMax = 29;
  const xSpan = xMax - xMin + 1;
  const zMin = -24;
  const zMax = 23;
  const zSpan = zMax - zMin + 1;

  for (const side of [-1, 1] as const) {
    const heights = new Int8Array(xSpan * zSpan);

    for (let zi = 0; zi < zSpan; zi++) {
      const lz = zMin + zi;
      const wz = baseZ + lz;
      for (let xi = 0; xi < xSpan; xi++) {
        const ax = xMin + xi;
        const h = isInCrossCorridor(lz) ? 0 : sampleHillHeight(ax, wz, side);
        heights[zi * xSpan + xi] = h;
      }
    }

    const getH = (xi: number, zi: number): number => {
      if (xi < 0) return 0; // Roadside grass plain is height 0
      if (xi >= xSpan) return heights[zi * xSpan + (xSpan - 1)];
      if (zi < 0) {
        const lzPrev = zMin - 1;
        return isInCrossCorridor(lzPrev)
          ? 0
          : sampleHillHeight(xMin + xi, baseZ + lzPrev, side);
      }
      if (zi >= zSpan) {
        const lzNext = zMax + 1;
        return isInCrossCorridor(lzNext)
          ? 0
          : sampleHillHeight(xMin + xi, baseZ + lzNext, side);
      }
      return heights[zi * xSpan + xi];
    };

    // Emit ONLY visible exposed blocks (grass top cap + exposed dirt/stone cliff sides)
    for (let zi = 0; zi < zSpan; zi++) {
      const lz = zMin + zi;
      const blockZ = lz + 0.5;
      for (let xi = 0; xi < xSpan; xi++) {
        const h = heights[zi * xSpan + xi];
        if (h <= 0) continue;

        const ax = xMin + xi;
        const blockX = side * (ax + 0.5);

        // Top Minecraft Grass Block sits at center Y = h - 0.5 (covering [h-1, h])
        grassBlocks.push({ x: blockX, y: h - 0.5, z: blockZ });

        // Exposed lower blocks underneath if any horizontal neighbor is lower
        const minNeighbor = Math.min(
          getH(xi - 1, zi),
          getH(xi + 1, zi),
          getH(xi, zi - 1),
          getH(xi, zi + 1),
        );
        const lowestVisible = Math.max(1, minNeighbor + 1);
        for (let level = lowestVisible; level <= h - 1; level++) {
          const pos = { x: blockX, y: level - 0.5, z: blockZ };
          if (level >= h - 1) {
            dirtBlocks.push(pos);
          } else {
            stoneBlocks.push(pos);
          }
        }
      }
    }

    // Classic Minecraft Oak Trees scattered on roadside grass flats & stepped hills
    const treeSlotsZ = [-20, -13, -6, 1, 8, 16, 21];
    for (let s = 0; s < treeSlotsZ.length; s++) {
      const tz = treeSlotsZ[s];
      if (clearCrossStreet && tz >= -13 && tz <= 5) continue;

      const tSeed = chunkIndex * 200 + (side > 0 ? 100 : 0) + s;
      if (seededRandom('mc-tree-spawn', tSeed) > 0.72) continue;

      const ax = Math.floor(seededRange('mc-tree-x', 11, 25, tSeed));
      // Keep trunks strictly clear of streetlight poles at localZ = +-12
      if (ax <= 12 && (Math.abs(tz - 12) < 4 || Math.abs(tz + 12) < 4)) {
        continue;
      }

      const zi = tz - zMin;
      const xi = ax - xMin;
      const groundH =
        xi >= 0 && xi < xSpan && zi >= 0 && zi < zSpan
          ? heights[zi * xSpan + xi]
          : 0;

      const trunkX = side * (ax + 0.5);
      const trunkZ = tz + 0.5;
      const trunkH = seededRandom('mc-tree-h', tSeed) > 0.45 ? 5 : 4;

      // Oak Log vertical trunk
      for (let ty = 0; ty < trunkH; ty++) {
        oakLogs.push({ x: trunkX, y: groundH + ty + 0.5, z: trunkZ });
      }

      // Authentic stepped Minecraft Oak Leaves canopy:
      // 2 lower 5x5 layers (corners trimmed), 1 upper 3x3 layer, 1 top cross (+ shape)
      const canopyBaseY = groundH + trunkH - 1;
      for (let dy = 0; dy <= 1; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          for (let dz = -2; dz <= 2; dz++) {
            const isCorner = Math.abs(dx) === 2 && Math.abs(dz) === 2;
            if (isCorner && (dy === 1 || seededRandom('mc-leaf-c', tSeed + dx * 7 + dz) > 0.45)) {
              continue;
            }
            if (dx === 0 && dz === 0 && dy === 0) continue; // Trunk occupies center
            oakLeaves.push({
              x: trunkX + dx,
              y: canopyBaseY + dy + 0.5,
              z: trunkZ + dz,
            });
          }
        }
      }

      // 3x3 upper canopy layer
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const isCorner = Math.abs(dx) === 1 && Math.abs(dz) === 1;
          if (isCorner && seededRandom('mc-leaf-u', tSeed + dx * 5 + dz) > 0.65) {
            continue;
          }
          oakLeaves.push({
            x: trunkX + dx,
            y: canopyBaseY + 2 + 0.5,
            z: trunkZ + dz,
          });
        }
      }

      // 5-block top crown cross
      const crownOffsets: readonly [number, number][] = [
        [0, 0],
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dz] of crownOffsets) {
        oakLeaves.push({
          x: trunkX + dx,
          y: canopyBaseY + 3 + 0.5,
          z: trunkZ + dz,
        });
      }
    }

    // Occasional roadside oak wooden fence lines on flat grass strip (|X| = 9.5)
    const fenceSeed = chunkIndex * 37 + (side > 0 ? 19 : 0);
    const fenceStarts = [-21, 5];
    for (let f = 0; f < fenceStarts.length; f++) {
      const zStart = fenceStarts[f];
      if (clearCrossStreet && zStart >= -13 && zStart <= 4) continue;
      if (seededRandom('mc-fence', fenceSeed + f) < 0.68) {
        fences.push({
          id: `f-${chunkIndex}-${side}-${f}`,
          x: side * 9.5,
          zStart,
          posts: 5,
          hasTorch: (chunkIndex + f) % 2 === 0,
        });
      }
    }

    // Cozy Minecraft village cottage set back on hills on select chunks (warm night depth)
    const cottageSeed = chunkIndex * 53 + (side > 0 ? 29 : 0);
    if (
      (chunkIndex + (side > 0 ? 1 : 0)) % 2 === 0 &&
      !clearCrossStreet
    ) {
      const cAx = Math.floor(seededRange('mc-house-x', 19, 23, cottageSeed));
      const cLz = side > 0 ? -4 : 8;
      const cXi = Math.min(xSpan - 1, Math.max(0, cAx - xMin));
      const cZi = Math.min(zSpan - 1, Math.max(0, cLz - zMin));
      const cGroundY = heights[cZi * xSpan + cXi];
      cottages.push({
        id: `cot-${chunkIndex}-${side}`,
        x: side * (cAx + 0.5),
        y: cGroundY,
        z: cLz + 0.5,
        facingSign: side > 0 ? -1 : 1,
      });
    }
  }

  return {
    grassBlocks,
    dirtBlocks,
    stoneBlocks,
    oakLogs,
    oakLeaves,
    fences,
    cottages,
  };
}

function buildChunkLayouts(): readonly ChunkLayout[] {
  const layouts: ChunkLayout[] = [];

  for (let chunkIndex = 0; chunkIndex < CHUNK_COUNT; chunkIndex++) {
    const baseZ = getChunkBaseZ(chunkIndex);
    const puddles: PuddleSpec[] = [];

    for (let p = 0; p < 7; p++) {
      const pSeed = chunkIndex * 31 + p;
      puddles.push({
        id: `c${chunkIndex}-pud-${p}`,
        x: seededRange(
          'pud-x',
          -ROAD_HALF_WIDTH + 1.4,
          ROAD_HALF_WIDTH - 1.4,
          pSeed,
        ),
        z: seededRange(
          'pud-z',
          -CHUNK_LENGTH * 0.46,
          CHUNK_LENGTH * 0.46,
          pSeed,
        ),
        w: seededRange('pud-w', 1.6, 3.8, pSeed),
        d: seededRange('pud-d', 2.4, 5.6, pSeed),
      });
    }

    layouts.push({
      chunkIndex,
      baseZ,
      regularTerrain: buildChunkTerrain(chunkIndex, baseZ, false),
      intersectionTerrain:
        chunkIndex === INTERSECTION_CHUNK_INDEX
          ? buildChunkTerrain(chunkIndex, baseZ, true)
          : null,
      puddles,
    });
  }

  return layouts;
}

interface StaticVoxelBatchProps {
  readonly voxels: readonly VoxelPos[];
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material | THREE.Material[];
}

/** Static deterministic InstancedMesh batch for 1x1x1 Minecraft voxel blocks. */
const StaticVoxelBatch: React.FC<StaticVoxelBatchProps> = React.memo(
  ({ voxels, geometry, material }) => {
    const meshRef = useRef<THREE.InstancedMesh>(null);

    useLayoutEffect(() => {
      const mesh = meshRef.current;
      if (!mesh || voxels.length === 0) return;

      const dummy = new THREE.Object3D();
      for (let i = 0; i < voxels.length; i++) {
        const v = voxels[i];
        dummy.position.set(v.x, v.y, v.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }, [voxels]);

    if (voxels.length === 0) return null;

    return (
      <instancedMesh
        key={voxels.length}
        ref={meshRef}
        args={[geometry, material, voxels.length]}
        frustumCulled={false}
      />
    );
  },
);

interface MinecraftFenceRunProps {
  readonly spec: FenceRunSpec;
  readonly oakPlanksMat: THREE.MeshStandardMaterial;
}

/** Classic Minecraft oak wooden fence line with optional warm glowing fence torch. */
const MinecraftFenceRun: React.FC<MinecraftFenceRunProps> = React.memo(
  ({ spec, oakPlanksMat }) => {
    const length = (spec.posts - 1) * 1.0;
    const centerZ = spec.zStart + length * 0.5;
    const postOffsets = useMemo(
      () => Array.from({ length: spec.posts }, (_, i) => spec.zStart + i),
      [spec.posts, spec.zStart],
    );

    return (
      <group>
        {postOffsets.map((pz, idx) => (
          <group key={idx} position={[spec.x, 0, pz]}>
            <mesh position={[0, 0.5, 0]} material={oakPlanksMat}>
              <boxGeometry args={[0.24, 1.0, 0.24]} />
            </mesh>
            {spec.hasTorch && idx === 0 && (
              <group position={[0, 1.0, 0]}>
                <mesh position={[0, 0.2, 0]} material={oakPlanksMat}>
                  <boxGeometry args={[0.12, 0.4, 0.12]} />
                </mesh>
                <mesh position={[0, 0.44, 0]}>
                  <boxGeometry args={[0.14, 0.14, 0.14]} />
                  <meshStandardMaterial
                    color="#ffe28a"
                    emissive="#ffaa33"
                    emissiveIntensity={3.8}
                    toneMapped={false}
                  />
                </mesh>
              </group>
            )}
          </group>
        ))}

        {/* Twin horizontal Minecraft fence rails */}
        <mesh position={[spec.x, 0.78, centerZ]} material={oakPlanksMat}>
          <boxGeometry args={[0.12, 0.14, length]} />
        </mesh>
        <mesh position={[spec.x, 0.4, centerZ]} material={oakPlanksMat}>
          <boxGeometry args={[0.12, 0.14, length]} />
        </mesh>
      </group>
    );
  },
);

interface MinecraftCottageProps {
  readonly spec: CottageSpec;
  readonly resources: WorldResources;
}

/** Small classic Minecraft villager oak & cobblestone cottage with glowing windows. */
const MinecraftCottage: React.FC<MinecraftCottageProps> = React.memo(
  ({ spec, resources }) => {
    const frontX = spec.facingSign * 2.55;
    return (
      <group position={[spec.x, spec.y, spec.z]}>
        {/* Deep cobblestone foundation anchored into hillside so corners never float */}
        <mesh position={[0, -0.5, 0]} material={resources.cobblestoneMat}>
          <boxGeometry args={[5, 3, 5]} />
        </mesh>
        {/* Oak plank main cabin body */}
        <mesh position={[0, 2.5, 0]} material={resources.oakPlanksMat}>
          <boxGeometry args={[4.8, 3, 4.8]} />
        </mesh>
        {/* 4 Oak log corner columns */}
        {(
          [
            [-2.25, -2.25],
            [2.25, -2.25],
            [-2.25, 2.25],
            [2.25, 2.25],
          ] as const
        ).map(([cx, cz], idx) => (
          <mesh
            key={idx}
            position={[cx, 2.5, cz]}
            material={resources.oakLogMaterials}
          >
            <boxGeometry args={[0.6, 4.1, 0.6]} />
          </mesh>
        ))}
        {/* Stepped Minecraft wooden/cobblestone pitched roof */}
        <mesh position={[0, 4.4, 0]} material={resources.cobblestoneMat}>
          <boxGeometry args={[5.8, 0.8, 5.8]} />
        </mesh>
        <mesh position={[0, 5.2, 0]} material={resources.cobblestoneMat}>
          <boxGeometry args={[4.2, 0.8, 4.6]} />
        </mesh>
        <mesh position={[0, 5.9, 0]} material={resources.oakPlanksMat}>
          <boxGeometry args={[2.4, 0.7, 3.6]} />
        </mesh>
        {/* Warm glowing torch-lit cottage windows facing the highway */}
        <mesh position={[frontX, 2.6, -1.1]} material={resources.glowstoneMat}>
          <boxGeometry args={[0.14, 1.0, 1.0]} />
        </mesh>
        <mesh position={[frontX, 2.6, 1.1]} material={resources.glowstoneMat}>
          <boxGeometry args={[0.14, 1.0, 1.0]} />
        </mesh>
        {/* Side window facing approaching traffic (+Z) */}
        <mesh position={[0, 2.6, 2.55]} material={resources.glowstoneMat}>
          <boxGeometry args={[1.2, 1.0, 0.14]} />
        </mesh>
      </group>
    );
  },
);

interface StreetlightPairProps {
  readonly z: number;
  readonly resources: WorldResources;
}

/** Minecraft-styled glowstone lantern streetlamp with cobblestone base & dark oak/iron pole. */
const StreetlightPair: React.FC<StreetlightPairProps> = React.memo(
  ({ z, resources }) => {
    return (
      <group position={[0, 0, z]}>
        {([-1, 1] as const).map((side) => {
          const poleX = side * STREETLIGHT_X;
          const armCenterX =
            side * (STREETLIGHT_X - STREETLIGHT_ARM_LENGTH * 0.5);
          const lampX = side * STREETLIGHT_LAMP_X;
          const puddleX = side * (ROAD_HALF_WIDTH - 1.9);

          return (
            <group key={side}>
              {/* Minecraft Cobblestone pedestal base */}
              <mesh
                position={[poleX, SIDEWALK_HEIGHT + 0.4, 0]}
                material={resources.cobblestoneMat}
              >
                <boxGeometry args={[0.62, 0.8, 0.62]} />
              </mesh>

              {/* Vertical dark oak / iron Minecraft lamp post */}
              <mesh position={[poleX, STREETLIGHT_HEIGHT * 0.5, 0]}>
                <boxGeometry args={[0.28, STREETLIGHT_HEIGHT, 0.28]} />
                <meshStandardMaterial
                  color="#2a2d36"
                  roughness={0.62}
                  metalness={0.5}
                />
              </mesh>

              {/* Overhanging voxel arm */}
              <mesh position={[armCenterX, STREETLIGHT_HEIGHT - 0.08, 0]}>
                <boxGeometry args={[STREETLIGHT_ARM_LENGTH + 0.28, 0.24, 0.24]} />
                <meshStandardMaterial
                  color="#2a2d36"
                  roughness={0.62}
                  metalness={0.5}
                />
              </mesh>

              {/* Blocky corner brace */}
              <mesh position={[poleX - side * 0.45, STREETLIGHT_HEIGHT - 0.45, 0]}>
                <boxGeometry args={[0.45, 0.45, 0.24]} />
                <meshStandardMaterial
                  color="#353a46"
                  roughness={0.65}
                  metalness={0.45}
                />
              </mesh>

              {/* Dark iron trapdoor cap above Glowstone lantern */}
              <mesh position={[lampX, STREETLIGHT_LAMP_Y + 0.28, 0]}>
                <boxGeometry args={[0.74, 0.14, 0.74]} />
                <meshStandardMaterial
                  color="#222630"
                  roughness={0.55}
                  metalness={0.65}
                />
              </mesh>

              {/* Glowing pixelated Minecraft Glowstone / Redstone Lamp lantern cube */}
              <mesh
                position={[lampX, STREETLIGHT_LAMP_Y - 0.04, 0]}
                material={resources.glowstoneMat}
              >
                <boxGeometry args={[0.56, 0.52, 0.56]} />
              </mesh>

              {/* Volumetric Fresnel amber rain-mist cone descending from Glowstone lantern */}
              <VolumetricCone
                position={[lampX, STREETLIGHT_LAMP_Y - 2.35, 0]}
                radius={2.15}
                length={4.6}
                color={WORLD_COLORS.streetlightLamp}
                opacity={0.14}
                fresnelPower={1.75}
                attenuation={2.0}
              />

              {/* Soft radial warm amber reflection pool on wet asphalt */}
              <mesh
                position={[puddleX, 0.005, 0]}
                rotation={[-Math.PI / 2, 0, 0]}
              >
                <planeGeometry args={[4.4, 8.6]} />
                <meshBasicMaterial
                  color={WORLD_COLORS.streetlightLamp}
                  map={resources.radialGlow}
                  transparent
                  opacity={0.22}
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                />
              </mesh>
            </group>
          );
        })}
      </group>
    );
  },
);

interface TrafficSignalHeadProps {
  readonly position: [number, number, number];
  readonly state: TrafficLightState;
  readonly trafficFace: THREE.Texture;
  readonly radialGlow: THREE.Texture;
  readonly scale?: number;
}

const TrafficSignalHead: React.FC<TrafficSignalHeadProps> = ({
  position,
  state,
  trafficFace,
  radialGlow,
  scale = 1,
}) => {
  const redActive = state === 'red';
  const yellowActive = state === 'yellow';
  const greenActive = state === 'green';

  const activeY = redActive ? 0.48 : yellowActive ? 0 : -0.48;
  const activeColor = redActive
    ? WORLD_COLORS.trafficRed
    : yellowActive
      ? WORLD_COLORS.trafficYellow
      : WORLD_COLORS.trafficGreen;

  return (
    <group position={position} scale={scale}>
      {/* Main voxel housing */}
      <mesh>
        <boxGeometry args={[0.72, 1.82, 0.48]} />
        <meshStandardMaterial
          map={trafficFace}
          color="#b8c0ce"
          roughness={0.55}
          metalness={0.45}
        />
      </mesh>

      {/* Pixel visor hoods above each of the 3 lights */}
      {[0.68, 0.2, -0.28].map((vy, idx) => (
        <mesh key={idx} position={[0, vy, 0.34]}>
          <boxGeometry args={[0.56, 0.08, 0.32]} />
          <meshStandardMaterial color="#161a22" roughness={0.6} metalness={0.5} />
        </mesh>
      ))}

      {/* Red lens (top) */}
      <mesh position={[0, 0.48, 0.25]}>
        <boxGeometry args={[0.4, 0.38, 0.06]} />
        <meshStandardMaterial
          color={redActive ? '#ff4040' : '#261012'}
          emissive={redActive ? WORLD_COLORS.trafficRed : '#000000'}
          emissiveIntensity={redActive ? 5.2 : 0}
          roughness={0.2}
          toneMapped={!redActive}
        />
      </mesh>

      {/* Yellow lens (middle) */}
      <mesh position={[0, 0, 0.25]}>
        <boxGeometry args={[0.4, 0.38, 0.06]} />
        <meshStandardMaterial
          color={yellowActive ? '#ffd052' : '#262010'}
          emissive={yellowActive ? WORLD_COLORS.trafficYellow : '#000000'}
          emissiveIntensity={yellowActive ? 4.8 : 0}
          roughness={0.2}
          toneMapped={!yellowActive}
        />
      </mesh>

      {/* Green lens (bottom) */}
      <mesh position={[0, -0.48, 0.25]}>
        <boxGeometry args={[0.4, 0.38, 0.06]} />
        <meshStandardMaterial
          color={greenActive ? '#3dff8c' : '#0f2416'}
          emissive={greenActive ? WORLD_COLORS.trafficGreen : '#000000'}
          emissiveIntensity={greenActive ? 5.4 : 0}
          roughness={0.2}
          toneMapped={!greenActive}
        />
      </mesh>

      {/* Soft radial rain halo bloom plane around the active lens */}
      <mesh position={[0, activeY, 0.31]}>
        <planeGeometry args={[1.65, 1.65]} />
        <meshBasicMaterial
          color={activeColor}
          map={radialGlow}
          transparent
          opacity={0.62}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>
    </group>
  );
};

interface TrafficLightGantryProps {
  readonly localZ: number;
  readonly state: TrafficLightState;
  readonly resources: WorldResources;
}

const TrafficLightGantry: React.FC<TrafficLightGantryProps> = ({
  localZ,
  state,
  resources,
}) => {
  const trussLength = TRAFFIC_LIGHT_TRUSS_START_X - TRAFFIC_LIGHT_TRUSS_END_X; // 11.0m
  const trussCenterX =
    (TRAFFIC_LIGHT_TRUSS_START_X + TRAFFIC_LIGHT_TRUSS_END_X) * 0.5; // +2.5m
  const activeColor =
    state === 'green'
      ? WORLD_COLORS.trafficGreen
      : state === 'yellow'
        ? WORLD_COLORS.trafficYellow
        : WORLD_COLORS.trafficRed;

  return (
    <group position={[0, 0, localZ]}>
      {/* Cobblestone plinth on right roadside */}
      <mesh
        position={[TRAFFIC_LIGHT_POLE_X, SIDEWALK_HEIGHT + 0.5, 0]}
        material={resources.cobblestoneMat}
      >
        <boxGeometry args={[0.92, 1.0, 0.92]} />
      </mesh>

      {/* Main vertical dark iron/deepslate voxel column (X = +8.0) */}
      <mesh position={[TRAFFIC_LIGHT_POLE_X, 3.4, 0]}>
        <boxGeometry args={[0.46, 6.8, 0.46]} />
        <meshStandardMaterial color="#2a3140" roughness={0.55} metalness={0.65} />
      </mesh>

      {/* Top & bottom horizontal voxel truss chords (X = +8.0 to -3.0 at Y = 6.0) */}
      <mesh position={[trussCenterX, TRAFFIC_LIGHT_TRUSS_Y + 0.24, 0]}>
        <boxGeometry args={[trussLength, 0.2, 0.26]} />
        <meshStandardMaterial color="#2f3747" roughness={0.55} metalness={0.65} />
      </mesh>
      <mesh position={[trussCenterX, TRAFFIC_LIGHT_TRUSS_Y - 0.24, 0]}>
        <boxGeometry args={[trussLength, 0.2, 0.26]} />
        <meshStandardMaterial color="#2f3747" roughness={0.55} metalness={0.65} />
      </mesh>

      {/* Vertical voxel truss blocks along gantry */}
      {[-2.6, -0.6, 1.4, 3.4, 5.4, 7.2].map((sx) => (
        <mesh key={sx} position={[sx, TRAFFIC_LIGHT_TRUSS_Y, 0]}>
          <boxGeometry args={[0.18, 0.62, 0.2]} />
          <meshStandardMaterial color="#394256" roughness={0.58} metalness={0.6} />
        </mesh>
      ))}

      {/* Stepped blocky corner brace connecting column to truss */}
      <mesh position={[TRAFFIC_LIGHT_POLE_X - 0.65, TRAFFIC_LIGHT_TRUSS_Y - 0.65, 0]}>
        <boxGeometry args={[0.8, 0.8, 0.24]} />
        <meshStandardMaterial color="#2a3140" roughness={0.55} metalness={0.65} />
      </mesh>

      {/* Dual primary signal heads directly over Pajero (-1.9) and Ferrari (+1.9) lanes */}
      <TrafficSignalHead
        position={[TRAFFIC_LIGHT_HEAD_PAJERO_X, TRAFFIC_LIGHT_HEAD_Y, 0.24]}
        state={state}
        trafficFace={resources.trafficFace}
        radialGlow={resources.radialGlow}
      />
      <TrafficSignalHead
        position={[TRAFFIC_LIGHT_HEAD_FERRARI_X, TRAFFIC_LIGHT_HEAD_Y, 0.24]}
        state={state}
        trafficFace={resources.trafficFace}
        radialGlow={resources.radialGlow}
      />

      {/* Secondary lower roadside signal head for tight low-angle 9:16 shots */}
      <TrafficSignalHead
        position={[TRAFFIC_LIGHT_POLE_X - 0.48, 3.5, 0.28]}
        state={state}
        trafficFace={resources.trafficFace}
        radialGlow={resources.radialGlow}
        scale={0.76}
      />

      {/* Active signal bounce light illuminating wet road and car hoods */}
      <pointLight
        position={[0, 5.1, 1.2]}
        color={activeColor}
        intensity={26}
        distance={22}
        decay={2}
      />

      {/* Soft radial wet-asphalt red/green light sheen decals directly on the wet lanes */}
      <mesh
        position={[TRAFFIC_LIGHT_HEAD_PAJERO_X, 0.008, 3.2]}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <planeGeometry args={[3.4, 9.4]} />
        <meshBasicMaterial
          color={activeColor}
          map={resources.radialGlow}
          transparent
          opacity={0.32}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>
      <mesh
        position={[TRAFFIC_LIGHT_HEAD_FERRARI_X, 0.008, 3.2]}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <planeGeometry args={[3.4, 9.4]} />
        <meshBasicMaterial
          color={activeColor}
          map={resources.radialGlow}
          transparent
          opacity={0.32}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>
    </group>
  );
};

interface MinecraftMountainHorizonProps {
  readonly x?: number;
  readonly z: number;
  readonly rotationY?: number;
  readonly resources: WorldResources;
}

/** Distant blocky Minecraft grass-capped & stone mountain ridge along the horizon. */
const MinecraftMountainHorizon: React.FC<MinecraftMountainHorizonProps> =
  React.memo(({ x = 0, z, rotationY = 0, resources }) => {
    const peaks = useMemo(
      () => [
        { x: -135, w: 46, h: 38, d: 30, grassTopH: 5 },
        { x: -96, w: 42, h: 46, d: 28, grassTopH: 5 },
        { x: -62, w: 38, h: 38, d: 26, grassTopH: 4 },
        { x: -32, w: 34, h: 50, d: 24, grassTopH: 5 },
        { x: -8, w: 30, h: 30, d: 22, grassTopH: 4 },
        { x: 18, w: 32, h: 44, d: 24, grassTopH: 5 },
        { x: 48, w: 38, h: 54, d: 28, grassTopH: 6 },
        { x: 84, w: 40, h: 40, d: 26, grassTopH: 5 },
        { x: 124, w: 46, h: 48, d: 30, grassTopH: 5 },
        { x: 162, w: 44, h: 36, d: 28, grassTopH: 4 },
      ],
      [],
    );

    return (
      <group position={[x, 0, z]} rotation={[0, rotationY, 0]} frustumCulled={false}>
        {peaks.map((pk, idx) => (
          <group key={idx} position={[pk.x, 0, (idx % 2) * -10]} frustumCulled={false}>
            {/* Lower stepped stone mountain base */}
            <mesh position={[0, (pk.h - pk.grassTopH) * 0.5, 0]} frustumCulled={false}>
              <boxGeometry args={[pk.w, pk.h - pk.grassTopH, pk.d]} />
              <meshStandardMaterial
                color="#232f40"
                emissive="#0d1522"
                emissiveIntensity={0.32}
                roughness={0.88}
              />
            </mesh>
            {/* Mid stepped plateau */}
            <mesh position={[0, pk.h - pk.grassTopH + pk.grassTopH * 0.5, 0]} frustumCulled={false}>
              <boxGeometry args={[pk.w * 0.74, pk.grassTopH, pk.d * 0.78]} />
              <meshStandardMaterial
                color="#2a4d26"
                emissive="#122810"
                emissiveIntensity={0.36}
                roughness={0.82}
              />
            </mesh>
            {/* Upper blocky crown summit */}
            <mesh position={[0, pk.h + 3, 0]} frustumCulled={false}>
              <boxGeometry args={[pk.w * 0.44, 6, pk.d * 0.48]} />
              <meshStandardMaterial
                color="#31582b"
                emissive="#152d12"
                emissiveIntensity={0.38}
                roughness={0.82}
              />
            </mesh>
          </group>
        ))}
        {/* Faint distant village torch dots nestled at the mountain foothills */}
        {[-52, -18, 22, 58].map((tx, idx) => (
          <mesh
            key={`mt-torch-${idx}`}
            position={[tx, 4 + (idx % 3) * 2, 16]}
            material={resources.glowstoneMat}
            frustumCulled={false}
          >
            <boxGeometry args={[1.1, 1.1, 1.1]} />
          </mesh>
        ))}
      </group>
    );
  });

interface WorldChunkProps {
  readonly layout: ChunkLayout;
  readonly worldZ: number;
  readonly isIntersection: boolean;
  readonly showTrafficGantry: boolean;
  readonly isOneWayBoulevard: boolean;
  readonly trafficLightState: TrafficLightState;
  readonly resources: WorldResources;
  readonly grassBladesPerChunk: number;
  readonly speedStreaks: number;
}

const WorldChunk: React.FC<WorldChunkProps> = ({
  layout,
  worldZ,
  isIntersection,
  showTrafficGantry,
  isOneWayBoulevard,
  trafficLightState,
  resources,
  grassBladesPerChunk,
  speedStreaks,
}) => {
  const terrain =
    isIntersection && layout.intersectionTerrain
      ? layout.intersectionTerrain
      : layout.regularTerrain;

  // Local coordinates inside the intersection chunk (baseZ = -12): localZ = worldZ + 12
  const stopLineLocalZ = INTERSECTION_STOP_LINE_Z - INTERSECTION_CHUNK_BASE_Z; // +7.0
  const trafficGantryLocalZ = TRAFFIC_LIGHT_Z - INTERSECTION_CHUNK_BASE_Z; // +6.0
  const zebraNearLocalZ = ZEBRA_CROSSING_NEAR_Z - INTERSECTION_CHUNK_BASE_Z; // +4.8
  const crossCenterLocalZ = CROSS_STREET_CENTER_Z - INTERSECTION_CHUNK_BASE_Z; // -4.0
  const crossStartLocalZ = CROSS_STREET_START_Z - INTERSECTION_CHUNK_BASE_Z; // +2.0
  const crossEndLocalZ = CROSS_STREET_END_Z - INTERSECTION_CHUNK_BASE_Z; // -10.0
  const zebraFarLocalZ = ZEBRA_CROSSING_FAR_Z - INTERSECTION_CHUNK_BASE_Z; // -12.2

  const nearSegLen = 24 - crossStartLocalZ; // 22m (+2 .. +24)
  const nearSegCenterZ = (24 + crossStartLocalZ) * 0.5; // +13
  const farSegLen = crossEndLocalZ - -24; // 14m (-24 .. -10)
  const farSegCenterZ = (crossEndLocalZ + -24) * 0.5; // -17

  const dashPositionsZ = [-20, -12, -4, 4, 12, 20];
  const zebraStripeOffsetsX = [-6.0, -4.0, -2.0, 0.0, 2.0, 4.0, 6.0];
  const curbCenterX = SIDEWALK_INNER_X + CURB_WIDTH * 0.5; // 8.1

  return (
    <group position={[0, 0, worldZ]} frustumCulled={false}>
      {/* Main 4-lane wet Minecraft asphalt road slab with wet-porosity darkened albedo (top exact at Y = 0) */}
      <mesh position={[0, -0.25, 0]} receiveShadow>
        <boxGeometry args={[ROAD_WIDTH, 0.5, CHUNK_LENGTH]} />
        <meshStandardMaterial
          map={resources.asphaltColor}
          color="#7c8aa3"
          roughness={WET_ASPHALT_MATERIAL.roughness}
          metalness={WET_ASPHALT_MATERIAL.metalness}
        />
      </mesh>

      {/* Deterministic wet specular puddle overlays on asphalt */}
      {layout.puddles.map((puddle) => (
        <mesh
          key={puddle.id}
          position={[puddle.x, 0.003, puddle.z]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <planeGeometry args={[puddle.w, puddle.d]} />
          <meshStandardMaterial
            color="#0e1624"
            roughness={0.05}
            metalness={0.55}
            transparent
            opacity={0.78}
          />
        </mesh>
      ))}

      {/* Road lane markings */}
      {!isIntersection ? (
        <>
          {!isOneWayBoulevard ? (
            <>
              <mesh position={[-0.14, 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[0.13, CHUNK_LENGTH]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.medianYellow}
                  roughness={0.22}
                  metalness={0.18}
                />
              </mesh>
              <mesh position={[0.14, 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[0.13, CHUNK_LENGTH]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.medianYellow}
                  roughness={0.22}
                  metalness={0.18}
                />
              </mesh>
            </>
          ) : (
            dashPositionsZ.map((dz) => (
              <mesh
                key={`center-dash-${dz}`}
                position={[0, 0.004, dz]}
                rotation={[-Math.PI / 2, 0, 0]}
              >
                <planeGeometry args={[0.16, 3.8]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.laneWhite}
                  roughness={0.24}
                  metalness={0.15}
                />
              </mesh>
            ))
          )}

          {([-1, 1] as const).map((side) => (
            <mesh
              key={`edge-${side}`}
              position={[side * (ROAD_HALF_WIDTH - 0.22), 0.004, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
            >
              <planeGeometry args={[0.14, CHUNK_LENGTH]} />
              <meshStandardMaterial
                map={resources.lanePaint}
                color={WORLD_COLORS.laneWhite}
                roughness={0.24}
                metalness={0.15}
              />
            </mesh>
          ))}

          {dashPositionsZ.map((dz) => (
            <React.Fragment key={dz}>
              <mesh
                position={[LANE_DIVIDER_LEFT_X, 0.004, dz]}
                rotation={[-Math.PI / 2, 0, 0]}
              >
                <planeGeometry args={[0.16, 3.8]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.laneWhite}
                  roughness={0.24}
                  metalness={0.15}
                />
              </mesh>
              <mesh
                position={[LANE_DIVIDER_RIGHT_X, 0.004, dz]}
                rotation={[-Math.PI / 2, 0, 0]}
              >
                <planeGeometry args={[0.16, 3.8]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.laneWhite}
                  roughness={0.24}
                  metalness={0.15}
                />
              </mesh>
            </React.Fragment>
          ))}
        </>
      ) : (
        <>
          {/* Cross-street wet asphalt wings extending left & right at Z = -10..-22 */}
          {([-1, 1] as const).map((side) => (
            <mesh
              key={`cross-road-${side}`}
              position={[side * (ROAD_HALF_WIDTH + 24), -0.25, crossCenterLocalZ]}
              receiveShadow
            >
              <boxGeometry args={[48, 0.5, CROSS_STREET_WIDTH]} />
              <meshStandardMaterial
                map={resources.asphaltCrossColor}
                color="#d2dcf0"
                roughness={WET_ASPHALT_MATERIAL.roughness}
                metalness={WET_ASPHALT_MATERIAL.metalness}
              />
            </mesh>
          ))}

          {([-1, 1] as const).map((side) => (
            <mesh
              key={`cross-med-${side}`}
              position={[side * (ROAD_HALF_WIDTH + 24), 0.004, crossCenterLocalZ]}
              rotation={[-Math.PI / 2, 0, 0]}
            >
              <planeGeometry args={[46, 0.24]} />
              <meshStandardMaterial
                map={resources.lanePaint}
                color={WORLD_COLORS.medianYellow}
                roughness={0.24}
                metalness={0.15}
              />
            </mesh>
          ))}

          {!isOneWayBoulevard ? (
            <>
              <mesh position={[-0.14, 0.004, 15.8]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[0.13, 16.4]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.medianYellow}
                  roughness={0.22}
                  metalness={0.18}
                />
              </mesh>
              <mesh position={[0.14, 0.004, 15.8]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[0.13, 16.4]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.medianYellow}
                  roughness={0.22}
                  metalness={0.18}
                />
              </mesh>
            </>
          ) : (
            [11, 19].map((dz) => (
              <mesh
                key={`near-center-dash-${dz}`}
                position={[0, 0.004, dz]}
                rotation={[-Math.PI / 2, 0, 0]}
              >
                <planeGeometry args={[0.16, 3.6]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.laneWhite}
                  roughness={0.24}
                  metalness={0.15}
                />
              </mesh>
            ))
          )}
          {[11, 19].map((dz) => (
            <React.Fragment key={`near-dash-${dz}`}>
              <mesh
                position={[LANE_DIVIDER_LEFT_X, 0.004, dz]}
                rotation={[-Math.PI / 2, 0, 0]}
              >
                <planeGeometry args={[0.16, 3.6]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.laneWhite}
                  roughness={0.24}
                  metalness={0.15}
                />
              </mesh>
              <mesh
                position={[LANE_DIVIDER_RIGHT_X, 0.004, dz]}
                rotation={[-Math.PI / 2, 0, 0]}
              >
                <planeGeometry args={[0.16, 3.6]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.laneWhite}
                  roughness={0.24}
                  metalness={0.15}
                />
              </mesh>
            </React.Fragment>
          ))}

          {!isOneWayBoulevard ? (
            <>
              <mesh position={[-0.14, 0.004, -19.2]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[0.13, 9.6]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.medianYellow}
                  roughness={0.22}
                  metalness={0.18}
                />
              </mesh>
              <mesh position={[0.14, 0.004, -19.2]} rotation={[-Math.PI / 2, 0, 0]}>
                <planeGeometry args={[0.13, 9.6]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.medianYellow}
                  roughness={0.22}
                  metalness={0.18}
                />
              </mesh>
            </>
          ) : (
            <mesh position={[0, 0.004, -19.2]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[0.16, 3.8]} />
              <meshStandardMaterial
                map={resources.lanePaint}
                color={WORLD_COLORS.laneWhite}
                roughness={0.24}
                metalness={0.15}
              />
            </mesh>
          )}

          <mesh
            position={[0, 0.005, stopLineLocalZ]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <planeGeometry args={[ROAD_WIDTH - 0.8, 0.65]} />
            <meshStandardMaterial
              map={resources.lanePaint}
              color={WORLD_COLORS.laneWhite}
              roughness={0.22}
              metalness={0.15}
            />
          </mesh>

          {zebraStripeOffsetsX.map((zx) => (
            <React.Fragment key={`zebra-${zx}`}>
              <mesh
                position={[zx, 0.005, zebraNearLocalZ]}
                rotation={[-Math.PI / 2, 0, 0]}
              >
                <planeGeometry args={[0.92, 3.1]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.laneWhite}
                  roughness={0.22}
                  metalness={0.15}
                />
              </mesh>
              <mesh
                position={[zx, 0.005, zebraFarLocalZ]}
                rotation={[-Math.PI / 2, 0, 0]}
              >
                <planeGeometry args={[0.92, 3.1]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.laneWhite}
                  roughness={0.22}
                  metalness={0.15}
                />
              </mesh>
            </React.Fragment>
          ))}

          {showTrafficGantry && (
            <TrafficLightGantry
              localZ={trafficGantryLocalZ}
              state={trafficLightState}
              resources={resources}
            />
          )}
        </>
      )}

      {/* Cobblestone Road Border (|X| = 7.6..8.6) & Base Tiled Grass-Block Plain (|X| = 8.6..48.6) */}
      {([-1, 1] as const).map((side) => {
        const curbX = side * curbCenterX;
        const grassX = side * GRASS_PLAIN_CENTER_X;

        if (!isIntersection) {
          return (
            <group key={`terrain-base-${side}`}>
              {/* Minecraft Cobblestone shoulder curb */}
              <mesh position={[curbX, SIDEWALK_HEIGHT * 0.5, 0]} receiveShadow>
                <boxGeometry args={[CURB_WIDTH, SIDEWALK_HEIGHT, CHUNK_LENGTH]} />
                <meshStandardMaterial
                  map={resources.cobblestoneCurb}
                  color="#cfd7e6"
                  emissive="#121722"
                  emissiveIntensity={0.18}
                  roughness={0.68}
                  metalness={0.1}
                />
              </mesh>
              {/* Classic 1m-grid Minecraft Grass Block base ground */}
              <mesh position={[grassX, -0.25, 0]} receiveShadow>
                <boxGeometry args={[GRASS_PLAIN_WIDTH, 0.5, CHUNK_LENGTH]} />
                <meshStandardMaterial
                  map={resources.grassGroundTiled}
                  color="#ecfae4"
                  emissive="#264d17"
                  emissiveIntensity={0.42}
                  roughness={0.55}
                  metalness={0.05}
                />
              </mesh>
            </group>
          );
        }

        return (
          <group key={`terrain-int-${side}`}>
            {/* Near cobblestone curb & grass plain (+2 .. +24) */}
            <mesh
              position={[curbX, SIDEWALK_HEIGHT * 0.5, nearSegCenterZ]}
              receiveShadow
            >
              <boxGeometry args={[CURB_WIDTH, SIDEWALK_HEIGHT, nearSegLen]} />
              <meshStandardMaterial
                map={resources.cobblestoneCurbNear}
                color="#cfd7e6"
                emissive="#121722"
                emissiveIntensity={0.18}
                roughness={0.68}
                metalness={0.1}
              />
            </mesh>
            <mesh position={[grassX, -0.25, nearSegCenterZ]} receiveShadow>
              <boxGeometry args={[GRASS_PLAIN_WIDTH, 0.5, nearSegLen]} />
              <meshStandardMaterial
                map={resources.grassGroundNear}
                color="#ecfae4"
                emissive="#264d17"
                emissiveIntensity={0.42}
                roughness={0.55}
                metalness={0.05}
              />
            </mesh>

            {/* Far cobblestone curb & grass plain (-24 .. -10) */}
            <mesh
              position={[curbX, SIDEWALK_HEIGHT * 0.5, farSegCenterZ]}
              receiveShadow
            >
              <boxGeometry args={[CURB_WIDTH, SIDEWALK_HEIGHT, farSegLen]} />
              <meshStandardMaterial
                map={resources.cobblestoneCurbFar}
                color="#cfd7e6"
                emissive="#121722"
                emissiveIntensity={0.18}
                roughness={0.68}
                metalness={0.1}
              />
            </mesh>
            <mesh position={[grassX, -0.25, farSegCenterZ]} receiveShadow>
              <boxGeometry args={[GRASS_PLAIN_WIDTH, 0.5, farSegLen]} />
              <meshStandardMaterial
                map={resources.grassGroundFar}
                color="#ecfae4"
                emissive="#264d17"
                emissiveIntensity={0.42}
                roughness={0.55}
                metalness={0.05}
              />
            </mesh>
          </group>
        );
      })}

      {/* 2 pairs of Minecraft Glowstone streetlights per 48m chunk (local Z = +12 and -12) */}
      <StreetlightPair z={12} resources={resources} />
      <StreetlightPair z={-12} resources={resources} />

      {/* Authentic 1x1x1 Stepped Minecraft Grass Blocks, Dirt, Stone, Oak Logs & Oak Leaves */}
      <StaticVoxelBatch
        voxels={terrain.grassBlocks}
        geometry={resources.unitCubeGeo}
        material={resources.grassBlockMaterials}
      />
      <StaticVoxelBatch
        voxels={terrain.dirtBlocks}
        geometry={resources.unitCubeGeo}
        material={resources.dirtBlockMat}
      />
      <StaticVoxelBatch
        voxels={terrain.stoneBlocks}
        geometry={resources.unitCubeGeo}
        material={resources.stoneBlockMat}
      />
      <StaticVoxelBatch
        voxels={terrain.oakLogs}
        geometry={resources.unitCubeGeo}
        material={resources.oakLogMaterials}
      />
      <StaticVoxelBatch
        voxels={terrain.oakLeaves}
        geometry={resources.unitCubeGeo}
        material={resources.oakLeavesMat}
      />

      {/* Realistic 3D wet tapered grass blades strictly on top of Minecraft grass blocks */}
      {grassBladesPerChunk > 0 && (
        <WetGrassField
          chunkIndex={layout.chunkIndex}
          worldZ={worldZ}
          isIntersection={isIntersection}
          grassBlocks={terrain.grassBlocks}
          bladeCount={grassBladesPerChunk}
          carWakeStrength={speedStreaks}
        />
      )}

      {/* Wooden oak fences with warm Minecraft torches along select roadside grass patches */}
      {terrain.fences.map((fence) => (
        <MinecraftFenceRun
          key={fence.id}
          spec={fence}
          oakPlanksMat={resources.oakPlanksMat}
        />
      ))}

      {/* Classic Minecraft village cottages nestled back on the hills */}
      {terrain.cottages.map((cottage) => (
        <MinecraftCottage
          key={cottage.id}
          spec={cottage}
          resources={resources}
        />
      ))}
    </group>
  );
};

const RAIN_RIPPLE_FRAMES = 12;
const REFLECTOR_ROAD_LENGTH = 176;
const REFLECTOR_BLUR: [number, number] = [260, 80];
const REFLECTOR_NORMAL_SCALE = new THREE.Vector2(0.11, 0.11);

/**
 * Generates a tileable deterministic puddle roughnessMap (256x256):
 * Puddle basins have very low roughness (~0.05 -> pixel ~13) for mirror-like reflections,
 * while damp asphalt ridges stay at ~0.65 (pixel ~166).
 */
function createPuddleRoughnessTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Periodic polar sampling for seamless tiling along both U and V
      const u = (x / size) * Math.PI * 2;
      const v = (y / size) * Math.PI * 2;
      const n = fbm3D(
        Math.cos(u) * 1.45 + Math.sin(v) * 0.45,
        Math.sin(u) * 1.45 + Math.cos(v) * 0.45,
        Math.sin(v) * 1.35,
        3,
        'wet-puddle-mask',
      );
      // Smoothstep puddle threshold: mirror puddle (roughness 0.04) vs damp porous asphalt (0.55)
      const t = Math.max(0, Math.min(1, (n + 0.12) / 0.42));
      const smooth = t * t * (3 - 2 * t);
      const roughVal = 0.04 + smooth * 0.51;
      const byte = Math.round(roughVal * 255);
      const idx = (y * size + x) * 4;
      data[idx] = byte;
      data[idx + 1] = byte;
      data[idx + 2] = byte;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 16);
  tex.needsUpdate = true;
  return tex;
}

const RIPPLE_TEX_SIZE = 128;

/**
 * Generates raw RGBA normal-map bytes (128x128) for one phase of stationary expanding
 * concentric raindrop ripples. Copying these pre-baked byte frames into ONE persistent
 * DataTexture gives real expanding-in-place ripples with ZERO sideways sliding and ZERO VRAM leak.
 */
function createRainRippleNormalBytes(phaseIndex: number): Uint8Array {
  const size = RIPPLE_TEX_SIZE;
  const phaseNorm = phaseIndex / RAIN_RIPPLE_FRAMES;
  const drops = Array.from({ length: 18 }, (_, d) => ({
    cx: seededRange('rip-x', 0, size, d),
    cy: seededRange('rip-y', 0, size, d),
    offset: seededRange('rip-o', 0, 1, d),
    maxR: seededRange('rip-r', 12, 24, d),
  }));

  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let nx = 0;
      let ny = 0;
      for (let d = 0; d < drops.length; d++) {
        const drop = drops[d];
        const age = (phaseNorm + drop.offset) % 1;
        const radius = age * drop.maxR;
        const fade = Math.sin(age * Math.PI);

        // Toroidal wrap distance so ripples tile seamlessly
        let dx = x - drop.cx;
        if (dx > size * 0.5) dx -= size;
        if (dx < -size * 0.5) dx += size;
        let dy = y - drop.cy;
        if (dy > size * 0.5) dy -= size;
        if (dy < -size * 0.5) dy += size;

        const dist = Math.sqrt(dx * dx + dy * dy) + 0.001;
        const ringDelta = dist - radius;
        if (Math.abs(ringDelta) < 4.5) {
          const wave = Math.cos((ringDelta / 4.5) * Math.PI) * fade * 0.42;
          nx += (dx / dist) * wave;
          ny += (dy / dist) * wave;
        }
      }

      const idx = (y * size + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      data[idx + 2] = 255;
      data[idx + 3] = 255;
    }
  }
  return data;
}

/**
 * Single shared real-time planar <MeshReflectorMaterial> road mirror plane with
 * deterministic scrolling puddle roughnessMap and stationary expanding raindrop ripples.
 */
const WetReflectorRoad: React.FC<{
  readonly scrollZ: number;
  readonly cameraZ: number;
  readonly previewMode: boolean;
  readonly symmetric360?: boolean;
}> = ({ scrollZ, cameraZ, previewMode, symmetric360 = false }) => {
  const frame = useCurrentFrame();
  const roadLength = symmetric360 ? TOTAL_TRACK_LENGTH : REFLECTOR_ROAD_LENGTH;
  const centerZ = symmetric360 ? 0 : cameraZ - 48;

  const puddleRoughnessMap = useMemo(() => createPuddleRoughnessTexture(), []);
  // Pre-bake 12 expanding-in-place ripple byte buffers & upload into ONE persistent DataTexture
  const { rippleFrames, rippleBuffer, rippleNormalMap } = useMemo(() => {
    const frames = Array.from({ length: RAIN_RIPPLE_FRAMES }, (_, i) =>
      createRainRippleNormalBytes(i),
    );
    const buf = new Uint8Array(frames[0].length);
    buf.set(frames[0]);
    const tex = new THREE.DataTexture(
      buf,
      RIPPLE_TEX_SIZE,
      RIPPLE_TEX_SIZE,
      THREE.RGBAFormat,
    );
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 48);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return { rippleFrames: frames, rippleBuffer: buf, rippleNormalMap: tex };
  }, []);

  useEffect(() => {
    return () => {
      puddleRoughnessMap?.dispose();
      rippleNormalMap.dispose();
    };
  }, [puddleRoughnessMap, rippleNormalMap]);

  // Deterministic in-place expanding ripple animation + 100% world-locked UV (ZERO camera or sideways drift!)
  useLayoutEffect(() => {
    const anchorZ = symmetric360 ? 0 : cameraZ;
    const roadLockedV = (scrollZ - anchorZ) / roadLength;
    const puddleRepeatY = roadLength / 24;
    const rippleRepeatY = roadLength / 8;
    if (puddleRoughnessMap) {
      puddleRoughnessMap.repeat.set(2, puddleRepeatY);
      puddleRoughnessMap.offset.set(0, roadLockedV * puddleRepeatY);
    }
    const phaseIdx = Math.floor(frame / 2) % RAIN_RIPPLE_FRAMES;
    rippleBuffer.set(rippleFrames[phaseIdx]);
    rippleNormalMap.repeat.set(6, rippleRepeatY);
    rippleNormalMap.offset.set(0, roadLockedV * rippleRepeatY);
    rippleNormalMap.needsUpdate = true;
  }, [scrollZ, cameraZ, symmetric360, roadLength, frame, previewMode, puddleRoughnessMap, rippleFrames, rippleBuffer, rippleNormalMap]);

  return (
    <mesh
      position={[0, 0.0025, centerZ]}
      rotation={[-Math.PI / 2, 0, 0]}
      receiveShadow
      frustumCulled={false}
    >
      <planeGeometry args={[ROAD_WIDTH - 0.16, roadLength]} />
      {previewMode ? (
        <meshStandardMaterial
          color="#121926"
          metalness={0.34}
          roughness={0.34}
          roughnessMap={puddleRoughnessMap ?? undefined}
          normalMap={rippleNormalMap ?? undefined}
          normalScale={REFLECTOR_NORMAL_SCALE}
          envMapIntensity={0.85}
          transparent
          opacity={0.72}
        />
      ) : (
        <MeshReflectorMaterial
          resolution={512}
          blur={REFLECTOR_BLUR}
          mixBlur={1.35}
          mixStrength={1.55}
          mirror={0.58}
          depthScale={0.45}
          minDepthThreshold={0.4}
          maxDepthThreshold={1.4}
          color="#111824"
          metalness={0.28}
          roughness={0.42}
          roughnessMap={puddleRoughnessMap ?? undefined}
          normalMap={rippleNormalMap ?? undefined}
          normalScale={REFLECTOR_NORMAL_SCALE}
          transparent
          opacity={0.74}
        />
      )}
    </mesh>
  );
};

interface ScaledBoxItem {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
}

const ScaledBoxBatch: React.FC<{
  readonly items: readonly ScaledBoxItem[];
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material | THREE.Material[];
}> = React.memo(({ items, geometry, material }) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh || items.length === 0) return;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(it.sx, it.sy, it.sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [items]);

  if (items.length === 0) return null;

  return (
    <instancedMesh
      key={items.length}
      ref={meshRef}
      args={[geometry, material, items.length]}
      frustumCulled={false}
    />
  );
});

/**
 * Seamless 360° outer perimeter ground, fully-marked extended main & cross highways,
 * dense multi-quadrant stepped Minecraft hills/oak forests, and an 8-point closed mountain ring
 * so 360° orbital shots never reveal void edges or abrupt road/marking cutoffs.
 */
const ExtendedPerimeter360: React.FC<{
  readonly resources: WorldResources;
}> = React.memo(({ resources }) => {
  const crossZ = CROSS_STREET_CENTER_Z - INTERSECTION_CHUNK_BASE_Z; // -4.0
  const crossExtStart = ROAD_HALF_WIDTH + 48; // 55.6m (exact end of WorldChunk cross-road wing)
  const crossExtEnd = 560;
  const crossExtLen = crossExtEnd - crossExtStart;
  const crossExtCenter = (crossExtStart + crossExtEnd) * 0.5;
  const crossCurbLen = crossExtEnd - GRASS_PLAIN_START_X;
  const crossCurbCenter = (GRASS_PLAIN_START_X + crossExtEnd) * 0.5;
  const crossHalf = CROSS_STREET_WIDTH * 0.5;

  const mainExtStart = TOTAL_TRACK_LENGTH * 0.5; // 192m
  const mainExtEnd = 560;
  const mainExtLen = mainExtEnd - mainExtStart;
  const mainExtCenter = (mainExtStart + mainExtEnd) * 0.5;
  const curbCenterX = SIDEWALK_INNER_X + CURB_WIDTH * 0.5;

  const outerLayout = useMemo(() => {
    const grassHills: ScaledBoxItem[] = [];
    const cliffBlocks: ScaledBoxItem[] = [];
    const oakTrunks: ScaledBoxItem[] = [];
    const oakCanopies: ScaledBoxItem[] = [];
    const laneDashes: ScaledBoxItem[] = [];

    // 1. Extended dashed white lane dividers along far +Z / -Z main avenue (|Z| = 196..556)
    for (const zDir of [-1, 1] as const) {
      for (let z = 196; z <= 552; z += 8) {
        laneDashes.push({
          x: LANE_DIVIDER_LEFT_X,
          y: 0.005,
          z: zDir * z,
          sx: 0.16,
          sy: 0.01,
          sz: 3.8,
        });
        laneDashes.push({
          x: LANE_DIVIDER_RIGHT_X,
          y: 0.005,
          z: zDir * z,
          sx: 0.16,
          sy: 0.01,
          sz: 3.8,
        });
      }
    }

    // 2. Extended dashed white lane dividers along +X / -X cross-street (|X| = 12..556)
    for (const xDir of [-1, 1] as const) {
      for (let x = 14; x <= 552; x += 8) {
        laneDashes.push({
          x: xDir * x,
          y: 0.005,
          z: crossZ - 3.0,
          sx: 3.8,
          sy: 0.01,
          sz: 0.16,
        });
        laneDashes.push({
          x: xDir * x,
          y: 0.005,
          z: crossZ + 3.0,
          sx: 3.8,
          sy: 0.01,
          sz: 0.16,
        });
      }
    }

    // 3. Multi-quadrant stepped Minecraft hills & oak trees surrounding ALL 4 quadrants (±190m)
    // Uses stepped 8m-16m terraced voxel mesas outside the chunk strip (|X| > 29 or |Z| > 192)
    // so the world looks lush & continuous to the fog horizon with tiny draw-call overhead.
    const cell = 12;
    let seed = 7001;
    for (let gx = -192; gx <= 192; gx += cell) {
      for (let gz = -228; gz <= 228; gz += cell) {
        seed++;
        const absX = Math.abs(gx);
        const distCross = Math.abs(gz - crossZ);

        // Keep both asphalt roads + immediate chunk sidewalks completely clear
        if (absX < 13 || distCross < 11) continue;
        // Skip interior corridor already populated by WorldChunk voxel hills
        if (absX <= 29 && Math.abs(gz) <= 188) continue;

        const r1 = seededRandom('outer-h1', seed);
        const r2 = seededRandom('outer-h2', seed + 17);
        const edgeDist = Math.min(absX - 13, distCross - 11);
        const maxH = Math.min(18, Math.floor(2 + edgeDist * 0.11));

        // Deterministic rolling terraced hill blocks
        const wave =
          Math.sin(gx * 0.028) * Math.cos(gz * 0.024) +
          Math.sin((gx + gz) * 0.019) * 0.55 +
          0.9;
        const h = Math.max(0, Math.min(maxH, Math.floor(wave * maxH * 0.42)));

        if (h >= 1) {
          const sx = cell + (r1 > 0.6 ? 2 : 0);
          const sz = cell + (r2 > 0.6 ? 2 : 0);
          if (h > 1) {
            cliffBlocks.push({
              x: gx,
              y: (h - 1) * 0.5,
              z: gz,
              sx,
              sy: h - 1,
              sz,
            });
          }
          grassHills.push({
            x: gx,
            y: h - 0.5,
            z: gz,
            sx,
            sy: 1,
            sz,
          });
        }

        // Dense Minecraft Oak trees across outer hills and cross-street flanks
        if (seededRandom('outer-tree', seed) < 0.44) {
          const tx = gx + (r1 - 0.5) * 6.5;
          const tz = gz + (r2 - 0.5) * 6.5;
          if (Math.abs(tx) < 13 || Math.abs(tz - crossZ) < 11) continue;
          const trunkH = r1 > 0.45 ? 5 : 4;
          oakTrunks.push({
            x: tx,
            y: h + trunkH * 0.5,
            z: tz,
            sx: 1,
            sy: trunkH,
            sz: 1,
          });
          // Two-tier stepped Minecraft oak leaf canopy
          oakCanopies.push({
            x: tx,
            y: h + trunkH + 0.1,
            z: tz,
            sx: 5,
            sy: 2,
            sz: 5,
          });
          oakCanopies.push({
            x: tx,
            y: h + trunkH + 1.8,
            z: tz,
            sx: 3,
            sy: 1.5,
            sz: 3,
          });
        }
      }
    }

    return { grassHills, cliffBlocks, oakTrunks, oakCanopies, laneDashes };
  }, [crossZ]);

  const farAsphaltMat = useMemo(
    () => (
      <meshStandardMaterial
        map={resources.asphaltColor}
        color="#5a6578"
        roughness={0.48}
        metalness={0.12}
        envMapIntensity={0.45}
      />
    ),
    [resources.asphaltColor],
  );

  const farCrossAsphaltMat = useMemo(
    () => (
      <meshStandardMaterial
        map={resources.asphaltCrossColor}
        color="#5a6578"
        roughness={0.48}
        metalness={0.12}
        envMapIntensity={0.45}
      />
    ),
    [resources.asphaltCrossColor],
  );

  const whitePaintMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        map: resources.lanePaint,
        color: WORLD_COLORS.laneWhite,
        roughness: 0.36,
        metalness: 0.08,
      }),
    [resources.lanePaint],
  );

  useEffect(() => {
    return () => {
      whitePaintMat.dispose();
    };
  }, [whitePaintMat]);

  return (
    <group name="minecraft-extended-perimeter-360" frustumCulled={false}>
      {/* Deep continuous outer Minecraft grass sub-apron (1200m x 1200m) sealing any far horizon seam */}
      <mesh position={[0, -0.52, 0]} rotation={[-Math.PI / 2, 0, 0]} frustumCulled={false}>
        <planeGeometry args={[1200, 1200]} />
        <meshStandardMaterial
          color="#1c3515"
          emissive="#0f1f0a"
          emissiveIntensity={0.3}
          roughness={0.82}
          metalness={0.02}
        />
      </mesh>

      {/* Outer grass terrain extensions flanking X = +-148.6..+-560 across Z = -560..+560 */}
      {([-1, 1] as const).map((side) => (
        <React.Fragment key={`outer-grass-x-${side}`}>
          <mesh
            position={[side * ((148.6 + 560) * 0.5), -0.26, (crossZ + crossHalf + 560) * 0.5]}
            frustumCulled={false}
          >
            <boxGeometry args={[560 - 148.6, 0.5, 560 - (crossZ + crossHalf)]} />
            <meshStandardMaterial
              map={resources.grassGroundTiled}
              color="#dcecd4"
              emissive="#204213"
              emissiveIntensity={0.36}
              roughness={0.68}
              metalness={0.04}
            />
          </mesh>
          <mesh
            position={[side * ((148.6 + 560) * 0.5), -0.26, (-560 + (crossZ - crossHalf)) * 0.5]}
            frustumCulled={false}
          >
            <boxGeometry args={[560 - 148.6, 0.5, (crossZ - crossHalf) - -560]} />
            <meshStandardMaterial
              map={resources.grassGroundTiled}
              color="#dcecd4"
              emissive="#204213"
              emissiveIntensity={0.36}
              roughness={0.68}
              metalness={0.04}
            />
          </mesh>
        </React.Fragment>
      ))}

      {/* Far +Z and -Z main avenue (|Z| = 192..560) with full double-yellow median, white edges & curbs */}
      {([-1, 1] as const).map((zDir) => (
        <group key={`main-ext-z-${zDir}`} position={[0, 0, zDir * mainExtCenter]} frustumCulled={false}>
          <mesh position={[0, -0.25, 0]} frustumCulled={false}>
            <boxGeometry args={[ROAD_WIDTH, 0.5, mainExtLen]} />
            {farAsphaltMat}
          </mesh>
          {/* Double yellow median lines matching WorldChunk */}
          {([-0.14, 0.14] as const).map((mx) => (
            <mesh
              key={`main-ext-med-${zDir}-${mx}`}
              position={[mx, 0.004, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
              frustumCulled={false}
            >
              <planeGeometry args={[0.13, mainExtLen]} />
              <meshStandardMaterial
                map={resources.lanePaint}
                color={WORLD_COLORS.medianYellow}
                roughness={0.34}
                metalness={0.08}
              />
            </mesh>
          ))}
          {([-1, 1] as const).map((xSide) => (
            <React.Fragment key={`main-ext-side-${zDir}-${xSide}`}>
              {/* White outer shoulder line */}
              <mesh
                position={[xSide * (ROAD_HALF_WIDTH - 0.22), 0.004, 0]}
                rotation={[-Math.PI / 2, 0, 0]}
                frustumCulled={false}
              >
                <planeGeometry args={[0.14, mainExtLen]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.laneWhite}
                  roughness={0.34}
                  metalness={0.08}
                />
              </mesh>
              <mesh position={[xSide * curbCenterX, SIDEWALK_HEIGHT * 0.5, 0]} frustumCulled={false}>
                <boxGeometry args={[CURB_WIDTH, SIDEWALK_HEIGHT, mainExtLen]} />
                <meshStandardMaterial
                  map={resources.cobblestoneCurb}
                  color="#cfd7e6"
                  emissive="#121722"
                  emissiveIntensity={0.18}
                  roughness={0.68}
                  metalness={0.08}
                />
              </mesh>
              <mesh position={[xSide * GRASS_PLAIN_CENTER_X, -0.25, 0]} frustumCulled={false}>
                <boxGeometry args={[GRASS_PLAIN_WIDTH, 0.5, mainExtLen]} />
                <meshStandardMaterial
                  map={resources.grassGroundTiled}
                  color="#ecfae4"
                  emissive="#264d17"
                  emissiveIntensity={0.38}
                  roughness={0.66}
                  metalness={0.04}
                />
              </mesh>
            </React.Fragment>
          ))}
        </group>
      ))}

      {/* Extended cross-street wet asphalt wings (|X| = 55.6..560) with double-yellow median, white edges & curbs */}
      {([-1, 1] as const).map((side) => (
        <group key={`cross-ext-${side}`} frustumCulled={false}>
          <mesh
            position={[side * crossExtCenter, -0.25, crossZ]}
            frustumCulled={false}
          >
            <boxGeometry args={[crossExtLen, 0.5, CROSS_STREET_WIDTH]} />
            {farCrossAsphaltMat}
          </mesh>
          {([-0.14, 0.14] as const).map((mz) => (
            <mesh
              key={`cross-ext-med-${side}-${mz}`}
              position={[side * crossExtCenter, 0.004, crossZ + mz]}
              rotation={[-Math.PI / 2, 0, 0]}
              frustumCulled={false}
            >
              <planeGeometry args={[crossExtLen - 2, 0.13]} />
              <meshStandardMaterial
                map={resources.lanePaint}
                color={WORLD_COLORS.medianYellow}
                roughness={0.34}
                metalness={0.08}
              />
            </mesh>
          ))}
          {([-1, 1] as const).map((zSide) => (
            <React.Fragment key={`cross-curb-${side}-${zSide}`}>
              {/* White outer shoulder line */}
              <mesh
                position={[side * crossCurbCenter, 0.004, crossZ + zSide * (crossHalf - 0.22)]}
                rotation={[-Math.PI / 2, 0, 0]}
                frustumCulled={false}
              >
                <planeGeometry args={[crossCurbLen, 0.14]} />
                <meshStandardMaterial
                  map={resources.lanePaint}
                  color={WORLD_COLORS.laneWhite}
                  roughness={0.34}
                  metalness={0.08}
                />
              </mesh>
              {/* Cobblestone sidewalk curb along entire cross-street */}
              <mesh
                position={[side * crossCurbCenter, SIDEWALK_HEIGHT * 0.5, crossZ + zSide * (crossHalf + CURB_WIDTH * 0.5)]}
                frustumCulled={false}
              >
                <boxGeometry args={[crossCurbLen, SIDEWALK_HEIGHT, CURB_WIDTH]} />
                <meshStandardMaterial
                  map={resources.cobblestoneCurb}
                  color="#cfd7e6"
                  emissive="#121722"
                  emissiveIntensity={0.18}
                  roughness={0.68}
                  metalness={0.08}
                />
              </mesh>
            </React.Fragment>
          ))}
        </group>
      ))}

      {/* Instanced dashed white lane dividers along all 4 extended road corridors */}
      <ScaledBoxBatch
        items={outerLayout.laneDashes}
        geometry={resources.unitCubeGeo}
        material={whitePaintMat}
      />

      {/* Stepped outer Minecraft terrain hills & oak trees filling all 4 quadrants to the fog horizon */}
      <ScaledBoxBatch
        items={outerLayout.cliffBlocks}
        geometry={resources.unitCubeGeo}
        material={resources.stoneBlockMat}
      />
      <ScaledBoxBatch
        items={outerLayout.grassHills}
        geometry={resources.unitCubeGeo}
        material={resources.grassBlockMaterials}
      />
      <ScaledBoxBatch
        items={outerLayout.oakTrunks}
        geometry={resources.unitCubeGeo}
        material={resources.oakLogMaterials}
      />
      <ScaledBoxBatch
        items={outerLayout.oakCanopies}
        geometry={resources.unitCubeGeo}
        material={resources.oakLeavesMat}
      />

      {/* Closed 8-point 360° Minecraft mountain ring (cardinals + 4 diagonal corners) */}
      <MinecraftMountainHorizon z={275} rotationY={Math.PI} resources={resources} />
      <MinecraftMountainHorizon x={-275} z={0} rotationY={Math.PI * 0.5} resources={resources} />
      <MinecraftMountainHorizon x={275} z={0} rotationY={-Math.PI * 0.5} resources={resources} />
      <MinecraftMountainHorizon x={-215} z={-215} rotationY={Math.PI * 0.25} resources={resources} />
      <MinecraftMountainHorizon x={215} z={-215} rotationY={-Math.PI * 0.25} resources={resources} />
      <MinecraftMountainHorizon x={-215} z={215} rotationY={Math.PI * 0.75} resources={resources} />
      <MinecraftMountainHorizon x={215} z={215} rotationY={-Math.PI * 0.75} resources={resources} />
    </group>
  );
});

export const MinecraftWorld: React.FC<MinecraftWorldProps> = ({
  scrollZ = 0,
  showIntersection = true,
  trafficLightState,
  cameraZ = 0,
  previewMode = false,
  grassBladesPerChunk,
  speedStreaks = 0,
  symmetric360 = false,
}) => {
  const frame = useCurrentFrame();
  const resolvedTrafficState = trafficLightState ?? getTrafficLightState(frame);
  const resolvedGrassBlades = grassBladesPerChunk ?? (previewMode ? 1250 : 5500);

  const resources = useMemo(() => createWorldResources(), []);
  const chunkLayouts = useMemo(() => buildChunkLayouts(), []);

  useEffect(() => {
    return () => {
      resources.dispose();
    };
  }, [resources]);

  // Pool nearest streetlight dynamic pointLights (centered on intersection TKP when symmetric360 is active)
  const pooledLightZs = useMemo(() => {
    const pairCount = previewMode
      ? Math.max(1, POOLED_STREETLIGHT_PAIRS - 1)
      : POOLED_STREETLIGHT_PAIRS;
    const phase =
      ((scrollZ % STREETLIGHT_SPACING) + STREETLIGHT_SPACING) %
      STREETLIGHT_SPACING;
    const focusZ = symmetric360 ? 0 : cameraZ - STREETLIGHT_SPACING;
    const nearestIndex = Math.round((focusZ - phase) / STREETLIGHT_SPACING);
    const zs: number[] = [];
    const half = Math.floor(pairCount / 2);
    for (let offset = -half; offset < pairCount - half; offset++) {
      zs.push((nearestIndex + offset) * STREETLIGHT_SPACING + phase);
    }
    return zs;
  }, [cameraZ, scrollZ, previewMode, symmetric360]);

  return (
    <group name="minecraft-overworld-grass-map" frustumCulled={false}>
      {/* Real-time planar wet asphalt reflector with puddle roughnessMap & deterministic rain ripples */}
      <WetReflectorRoad
        scrollZ={scrollZ}
        cameraZ={cameraZ}
        previewMode={previewMode}
        symmetric360={symmetric360}
      />
      {/* Pooled dynamic mixed Jakarta streetlights: warm sodium-vapor (#ff9c42) & cool white LED (#d6e8ff) */}
      {pooledLightZs.map((lz, idx) => {
        const isCoolLed = idx % 2 === 1;
        const lampColor = isCoolLed ? '#d6e8ff' : '#ff9c42';
        return (
          <React.Fragment key={`pooled-lamp-${idx}`}>
            <pointLight
              position={[-STREETLIGHT_LAMP_X, STREETLIGHT_LAMP_Y - 0.35, lz]}
              color={lampColor}
              intensity={isCoolLed ? 19 : 22}
              distance={24}
              decay={2}
            />
            <pointLight
              position={[STREETLIGHT_LAMP_X, STREETLIGHT_LAMP_Y - 0.35, lz]}
              color={lampColor}
              intensity={isCoolLed ? 19 : 22}
              distance={24}
              decay={2}
            />
          </React.Fragment>
        );
      })}

      {/* Deterministically wrapped infinite scrolling Minecraft grass-block road & hill chunks */}
      {chunkLayouts.map((layout) => {
        let wrappedZ: number;
        let wrapCount: number;
        if (symmetric360) {
          const symFar = -TOTAL_TRACK_LENGTH * 0.5; // -192m
          const rawZ = layout.baseZ + scrollZ;
          const shifted = rawZ - symFar;
          wrapCount = Math.floor(shifted / TOTAL_TRACK_LENGTH);
          wrappedZ = symFar + (shifted - wrapCount * TOTAL_TRACK_LENGTH);
        } else {
          const wrapped = computeWrappedChunk(layout.baseZ, scrollZ);
          wrappedZ = wrapped.z;
          wrapCount = wrapped.wrapCount;
        }
        const isAct1Intersection =
          showIntersection &&
          layout.chunkIndex === INTERSECTION_CHUNK_INDEX &&
          wrapCount === 0;
        const isCrashIntersection =
          showIntersection &&
          layout.chunkIndex === INTERSECTION_CHUNK_INDEX &&
          wrapCount === 2;
        const isIntersection = isAct1Intersection || isCrashIntersection;
        // Act 1 red-light intersection is a 4-lane one-way Indonesian boulevard (white dashed dividers)
        // so Pajero (-1.9) and Ferrari (+1.9) legally stop side-by-side facing forward.
        const isOneWayBoulevard = scrollZ < 20 && wrapCount === 0;

        return (
          <WorldChunk
            key={layout.chunkIndex}
            layout={layout}
            worldZ={wrappedZ}
            isIntersection={isIntersection}
            showTrafficGantry={isAct1Intersection}
            isOneWayBoulevard={isOneWayBoulevard}
            trafficLightState={resolvedTrafficState}
            resources={resources}
            grassBladesPerChunk={resolvedGrassBlades}
            speedStreaks={speedStreaks}
          />
        );
      })}

      {/* Distant blocky Minecraft grass-capped & stone mountain ridge along the -Z horizon */}
      <MinecraftMountainHorizon
        z={(symmetric360 ? -275 : cameraZ + MONAS_HORIZON_OFFSET_Z)}
        resources={resources}
      />

      {symmetric360 && <ExtendedPerimeter360 resources={resources} />}
    </group>
  );
};
