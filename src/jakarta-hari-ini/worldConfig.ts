import type { Vec3 } from './types';

/**
 * Shared world coordinate & urban lane layout constants for "Jakarta Hari Ini".
 *
 * Coordinate Convention (Standard Three.js Right-Handed):
 * - Forward driving direction: -Z (vehicles travel toward decreasing Z)
 * - Left / Right (facing -Z): -X is LEFT, +X is RIGHT
 * - Road asphalt top surface: Y = 0
 */

export const FORWARD_AXIS: Vec3 = [0, 0, -1];
export const GROUND_Y = 0;

/** 4-lane Jakarta urban avenue dimensions (total asphalt width 15.2m: X = -7.6 .. +7.6). */
export const ROAD_WIDTH = 15.2;
export const ROAD_HALF_WIDTH = 7.6;
export const LANE_WIDTH = 3.8;

/** Exact X center coordinates for each of the 4 lanes. */
export const LANE_FAR_LEFT_X = -5.6;
export const LANE_PAJERO_X = -1.9;
export const LANE_FERRARI_X = 1.9;
export const LANE_FAR_RIGHT_X = 5.6;

export const LANE_CENTERS = {
  farLeft: LANE_FAR_LEFT_X,
  pajero: LANE_PAJERO_X,
  ferrari: LANE_FERRARI_X,
  farRight: LANE_FAR_RIGHT_X,
} as const;

/** Dashed lane divider X positions and center double-yellow median X. */
export const LANE_DIVIDER_LEFT_X = -3.75;
export const LANE_DIVIDER_CENTER_X = 0;
export const LANE_DIVIDER_RIGHT_X = 3.75;

/** Raised Minecraft block sidewalks / curbs (Y = 0 .. 0.25) flanking the avenue. */
export const SIDEWALK_HEIGHT = 0.25;
export const SIDEWALK_INNER_X = 7.6;
export const SIDEWALK_OUTER_X = 13.0;
export const SIDEWALK_WIDTH = SIDEWALK_OUTER_X - SIDEWALK_INNER_X; // 5.4m
export const SIDEWALK_CENTER_X = (SIDEWALK_INNER_X + SIDEWALK_OUTER_X) * 0.5; // 10.3m

/** Minimum |X| setback for Jakarta skyline block buildings. */
export const BUILDING_SETBACK_X = 13.5;

/** Act 1 intersection layout (cars stop centered near Z = 0 facing -Z). */
export const ACT1_CAR_STOP_Z = 0.0;
export const INTERSECTION_STOP_LINE_Z = -5.0;
export const ZEBRA_CROSSING_NEAR_Z = -7.2;
export const CROSS_STREET_START_Z = -10.0;
export const CROSS_STREET_END_Z = -22.0;
export const CROSS_STREET_CENTER_Z = -16.0;
export const CROSS_STREET_WIDTH = 12.0;
export const ZEBRA_CROSSING_FAR_Z = -24.2;

/** Functional Minecraft-block traffic light cantilever gantry at Z = -6.0. */
export const TRAFFIC_LIGHT_Z = -6.0;
export const TRAFFIC_LIGHT_POLE_X = 8.0;
export const TRAFFIC_LIGHT_TRUSS_Y = 6.0;
export const TRAFFIC_LIGHT_TRUSS_START_X = 8.0;
export const TRAFFIC_LIGHT_TRUSS_END_X = -3.0;
export const TRAFFIC_LIGHT_HEAD_PAJERO_X = LANE_PAJERO_X; // -1.9
export const TRAFFIC_LIGHT_HEAD_FERRARI_X = LANE_FERRARI_X; // +1.9
export const TRAFFIC_LIGHT_HEAD_Y = 5.4;

/**
 * Infinite scrolling chunk grid.
 * Chunk index 2 has initial center at Z = -12 (covering Z = -36 .. +12),
 * cleanly enclosing Act 1 cars (Z = 0), stop line (-5), traffic gantry (-6),
 * and the full cross-street (-10 .. -22) within a single chunk with zero seam overlap.
 */
export const CHUNK_LENGTH = 48;
export const CHUNK_COUNT = 8;
export const TOTAL_TRACK_LENGTH = CHUNK_LENGTH * CHUNK_COUNT; // 384m
export const CHUNK_Z_NEAR = 108;
export const CHUNK_Z_FAR = CHUNK_Z_NEAR - TOTAL_TRACK_LENGTH; // -276m
export const INTERSECTION_CHUNK_INDEX = 2;
export const INTERSECTION_CHUNK_BASE_Z = -12;

/** Streetlights spaced every 24m (exact divisor of CHUNK_LENGTH = 48m) along X = ±8.2. */
export const STREETLIGHT_SPACING = 24;
export const STREETLIGHT_X = 8.2;
export const STREETLIGHT_HEIGHT = 7.5;
export const STREETLIGHT_ARM_LENGTH = 2.4;
export const STREETLIGHT_LAMP_X = STREETLIGHT_X - STREETLIGHT_ARM_LENGTH; // 5.8m
export const STREETLIGHT_LAMP_Y = 7.3;
export const POOLED_STREETLIGHT_PAIRS = 3; // 6 dynamic pointLights max (<= 8 total with traffic bounce)

/** Distant blocky Minecraft mountain horizon offset down the -Z axis from cameraZ. */
export const MONAS_HORIZON_OFFSET_Z = -255;

/** Atmospheric palette & wet night material constants shared across world and lighting. */
export const WORLD_COLORS = {
  skyBg: '#060a14',
  fog: '#070c18',
  asphaltWet: '#161b25',
  sidewalkStone: '#323846',
  curbWhite: '#d8dee9',
  curbBlack: '#181c24',
  laneWhite: '#e6edf7',
  medianYellow: '#e8b931',
  streetlightLamp: '#ffb86c',
  streetlightEmissive: '#ffa648',
  trafficRed: '#ff2424',
  trafficYellow: '#ffbc2b',
  trafficGreen: '#19ff6e',
  monasStone: '#2c3548',
  monasFlame: '#ffb838',
} as const;

export const WET_ASPHALT_MATERIAL = {
  roughness: 0.16,
  metalness: 0.28,
} as const;

export const WORLD_FOG = {
  color: WORLD_COLORS.fog,
  near: 65,
  far: 340,
} as const;

/**
 * Returns the initial Z center of chunk `index` (0..CHUNK_COUNT-1) at scrollZ = 0.
 * Chunk 0 = +84, Chunk 1 = +36, Chunk 2 = -12 (Act 1 intersection), ..., Chunk 7 = -252.
 */
export function getChunkBaseZ(chunkIndex: number): number {
  return 84 - chunkIndex * CHUNK_LENGTH;
}

export interface WrappedChunkPlacement {
  readonly z: number;
  readonly wrapCount: number;
}

/**
 * Deterministically maps a chunk's base Z center and forward travel distance `scrollZ`
 * (meters traveled along -Z) into the visible [CHUNK_Z_FAR, CHUNK_Z_NEAR) band.
 */
export function computeWrappedChunk(
  baseZ: number,
  scrollZ: number,
): WrappedChunkPlacement {
  const rawZ = baseZ + scrollZ;
  const shifted = rawZ - CHUNK_Z_FAR;
  const wrapCount = Math.floor(shifted / TOTAL_TRACK_LENGTH);
  const z = CHUNK_Z_FAR + (shifted - wrapCount * TOTAL_TRACK_LENGTH);
  return { z, wrapCount };
}

/**
 * Pure modular wrapper returning only the wrapped world Z center for a chunk.
 */
export function wrapChunkZ(baseZ: number, scrollZ: number): number {
  return computeWrappedChunk(baseZ, scrollZ).z;
}
