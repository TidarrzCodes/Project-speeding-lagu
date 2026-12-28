/**
 * Centralized deterministic rendering quality profiles for Remotion Studio ('preview')
 * and final 60 fps GPU MP4 rendering ('ultra').
 * Ensures smooth interactive scrubbing on 6GB RTX 3050 laptops while unleashing
 * full Octane/UE5-grade photorealism during `remotion render` / `remotion still`.
 */
export type RenderQualityMode = 'preview' | 'ultra';

export interface RenderQualityConfig {
  readonly mode: RenderQualityMode;
  readonly dpr: number;
  readonly shadows: boolean | 'percentage';
  readonly shadowMapSize: number;
  /** Resolution of the single-frame baked Environment IBL CubeCamera (128 preview / 512 ultra). */
  readonly iblResolution: number;
  readonly reflectorResolution: number;
  readonly enablePostProcessing: boolean;
  readonly n8aoHalfRes: boolean;
  readonly n8aoRadius: number;
  readonly n8aoIntensity: number;
  readonly postMultisampling: number;
  readonly rainDensity: number;
  readonly enableLensDroplets: boolean;
  readonly pooledStreetlightPairs: number;
  readonly mistIntensity: number;
  /** Number of 3D wet grass blades instanced per 48m highway chunk (8 chunks total). */
  readonly grassBladesPerChunk: number;
  /** Particle density multiplier for Layer 10 water splashes, tire spray & micro-crowns (0.3 preview / 1.0 ultra). */
  readonly splashDensity: number;
  /** Layer 11 Volumetric Storm Sky FBM octaves (4 preview / 6 ultra). */
  readonly cloudOctaves: number;
  /** Layer 11 Volumetric Storm Sky raymarch steps (10 preview / 22 ultra). */
  readonly cloudRaymarchSteps: number;
}

export const RENDER_QUALITY_PRESETS: Record<
  RenderQualityMode,
  RenderQualityConfig
> = {
  preview: {
    mode: 'preview',
    dpr: 0.5,
    shadows: false,
    shadowMapSize: 512,
    iblResolution: 128,
    reflectorResolution: 128,
    enablePostProcessing: false,
    n8aoHalfRes: true,
    n8aoRadius: 0.65,
    n8aoIntensity: 1.6,
    postMultisampling: 0,
    rainDensity: 0.65,
    enableLensDroplets: false,
    pooledStreetlightPairs: 1,
    mistIntensity: 0.0,
    grassBladesPerChunk: 0, // Disabled in Studio preview for smooth interactive scrubbing
    splashDensity: 0.45,
    cloudOctaves: 2,
    cloudRaymarchSteps: 0, // Skips heavy raymarched storm shader in Studio preview
  },
  ultra: {
    mode: 'ultra',
    dpr: 1,
    shadows: 'percentage',
    shadowMapSize: 2048,
    iblResolution: 512,
    reflectorResolution: 512,
    enablePostProcessing: false,
    n8aoHalfRes: true,
    n8aoRadius: 0.8,
    n8aoIntensity: 2.2,
    postMultisampling: 0,
    rainDensity: 1.0,
    enableLensDroplets: true,
    pooledStreetlightPairs: 3,
    mistIntensity: 1.0,
    grassBladesPerChunk: 3000, // 24,000 dense wet blades across camera-visible roadside & hills
    splashDensity: 1.0,
    cloudOctaves: 6,
    cloudRaymarchSteps: 18,
  },
};

export function resolveRenderQuality(isRendering: boolean): RenderQualityConfig {
  return isRendering
    ? RENDER_QUALITY_PRESETS.ultra
    : RENDER_QUALITY_PRESETS.preview;
}
