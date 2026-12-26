import { useMemo } from 'react';
import { useGLTF, useTexture } from '@react-three/drei';
import { staticFile } from 'remotion';
import * as THREE from 'three';
import type { ModelNormalization, Vec3, VehicleId } from './types';

export interface VehicleModelSpec extends ModelNormalization {
  /** Rotation around Y in radians aligning raw +Z-forward GLB to world -Z-forward. */
  readonly rotationY: number;
  /** Vertical ground offset in meters (all 3 GLBs already rest cleanly at Y = 0). */
  readonly groundOffsetY: number;
  /** Steering wheel center in normalized -Z-forward vehicle space, if interior modeled. */
  readonly steeringWheel?: Vec3;
  /** Recommended Minecraft character scale inside cabin to clear roof cleanly. */
  readonly characterScale?: number;
  /** Normalized front/rear wheel radii in meters. */
  readonly wheelRadii: {
    readonly front: number;
    readonly rear: number;
  };
  /** Raw GLB +Z threshold where front-end procedural crush starts (Pajero only). */
  readonly crushZMinRaw?: number;
  /** Raw GLB +Z maximum nose extent (Pajero only). */
  readonly crushZMaxRaw?: number;
}

/**
 * Ground-truth vehicle normalization & cabin anchor specs derived from GLB inspection.
 * All 3 raw GLBs are meters, +Y up, +Z forward, grounded at Y=0.
 * Applying `rotation: [0, Math.PI, 0]` aligns them to the world's -Z forward driving axis.
 */
export const MODEL_SPECS: Readonly<Record<VehicleId, VehicleModelSpec>> = {
  pajero: {
    scale: 0.96,
    rotation: [0, Math.PI, 0],
    rotationY: Math.PI,
    groundOffsetY: 0,
    offset: [0, 0, 0.0144],
    dimensions: [2.082, 1.912, 4.804],
    driverSeat: [0.336, 0.864, 0.038],
    passengerSeat: [-0.336, 0.864, 0.038],
    steeringWheel: [0.336, 1.101, -0.245],
    characterScale: 0.8,
    wheelRadius: 0.3792,
    wheelRadii: { front: 0.3792, rear: 0.3792 },
    crushZMinRaw: 1.1,
    crushZMaxRaw: 2.517,
  },
  ferrari: {
    scale: 0.98,
    rotation: [0, Math.PI, 0],
    rotationY: Math.PI,
    groundOffsetY: 0,
    offset: [0, 0, 0.0034],
    dimensions: [2.299, 1.198, 4.597],
    driverSeat: [0.304, 0.3, 0.02],
    passengerSeat: [-0.304, 0.3, 0.02],
    steeringWheel: [0.304, 0.933, -0.245],
    characterScale: 0.68,
    wheelRadius: 0.343,
    wheelRadii: { front: 0.3332, rear: 0.3528 },
  },
  truck: {
    scale: 1.28,
    rotation: [0, Math.PI, 0],
    rotationY: Math.PI,
    groundOffsetY: 0,
    offset: [0, 0, 0.0704],
    dimensions: [3.158, 3.081, 7.855],
    wheelRadius: 0.5376,
    wheelRadii: { front: 0.5376, rear: 0.5376 },
  },
} as const;

/**
 * Centralized Remotion staticFile() paths for all 3D models, Minecraft skins, and audio.
 */
export const ASSET_PATHS = {
  models: {
    ferrari: staticFile('models/ferrari-f8.glb'),
    pajero: staticFile('models/pajero-modified.glb'),
    truck: staticFile('models/truk-pengangkut.glb'),
  },
  skins: {
    pajeroDriver: staticFile('skins/Pengemudi Pajero.png'),
    girlfriend: staticFile('skins/Cewek.png'),
    ferrariDriver: staticFile('skins/Pengemudi Ferrari.png'),
  },
  audio: {
    mainTrack: staticFile('audio/jakarta-hari-ini-for-revenge.mp3'),
  },
} as const;

export const MODEL_PATHS = ASSET_PATHS.models;
export const SKIN_PATHS = ASSET_PATHS.skins;
export const AUDIO_PATH = ASSET_PATHS.audio.mainTrack;

/**
 * Preload all 3 GLB models and 3 Minecraft skin textures into Drei/R3F caches.
 * Guarded for browser execution so Node-based checks can safely import this module.
 */
export function preloadAllAssets(): void {
  useGLTF.preload(ASSET_PATHS.models.ferrari);
  useGLTF.preload(ASSET_PATHS.models.pajero);
  useGLTF.preload(ASSET_PATHS.models.truck);

  useTexture.preload(ASSET_PATHS.skins.pajeroDriver);
  useTexture.preload(ASSET_PATHS.skins.girlfriend);
  useTexture.preload(ASSET_PATHS.skins.ferrariDriver);
}

if (typeof window !== 'undefined') {
  preloadAllAssets();
}

/**
 * Enforces crisp nearest-neighbor pixel filtering on Minecraft skin textures
 * with mipmaps disabled and sRGB color space enabled.
 */
export function configurePixelTexture(texture: THREE.Texture): THREE.Texture {
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Loads a Minecraft PNG skin texture via Drei's Suspense-aware texture cache
 * and guarantees NearestFilter + generateMipmaps = false + SRGBColorSpace.
 */
export function useMinecraftSkinTexture(path: string): THREE.Texture {
  const texture = useTexture(path, (loaded) => {
    if (loaded instanceof THREE.Texture) {
      configurePixelTexture(loaded);
    }
  });

  return useMemo(() => configurePixelTexture(texture), [texture]);
}

export interface CloneSceneOptions {
  /** Clone mesh materials (textures remain shared) so per-instance tweaks do not mutate cache. */
  cloneMaterials?: boolean;
  /** Set castShadow on all cloned meshes. */
  castShadow?: boolean;
  /** Set receiveShadow on all cloned meshes. */
  receiveShadow?: boolean;
}

function cloneMaterialOrArray(
  material: THREE.Material | THREE.Material[],
): THREE.Material | THREE.Material[] {
  return Array.isArray(material)
    ? material.map((mat) => mat.clone())
    : material.clone();
}

function disposeMaterialOrArray(
  material: THREE.Material | THREE.Material[],
): void {
  if (Array.isArray(material)) {
    for (const mat of material) {
      mat.dispose();
    }
  } else {
    material.dispose();
  }
}

/**
 * Clones a cached GLTF scene graph while sharing all BufferGeometry and Texture buffers.
 * Keeps memory footprint at 1x even for the 21 MB Pajero GLB when parsed once by useGLTF.
 */
export function cloneSceneSharedGeometry(
  source: THREE.Object3D,
  options: CloneSceneOptions = {},
): THREE.Object3D {
  const { cloneMaterials = false, castShadow, receiveShadow } = options;
  const cloned = source.clone(true);

  cloned.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      if (cloneMaterials && node.material) {
        node.material = cloneMaterialOrArray(node.material);
      }
      if (castShadow !== undefined) {
        node.castShadow = castShadow;
      }
      if (receiveShadow !== undefined) {
        node.receiveShadow = receiveShadow;
      }
    }
  });

  return cloned;
}

export interface DeformableMeshEntry {
  readonly mesh: THREE.Mesh;
  readonly name: string;
  readonly geometry: THREE.BufferGeometry;
  readonly positionAttribute: THREE.BufferAttribute;
  readonly normalAttribute: THREE.BufferAttribute | null;
  /** Immutable snapshot of pristine base vertex coordinates (x, y, z interleaved). */
  readonly basePositions: Float32Array;
  /** Immutable snapshot of pristine base vertex normals, if present on the source mesh. */
  readonly baseNormals: Float32Array | null;
  readonly vertexCount: number;
  /** Transform from this mesh's local space into the cloned scene root's local space. */
  readonly meshToRootMatrix: THREE.Matrix4;
  /** Inverse transform from the cloned scene root's local space into this mesh's local space. */
  readonly rootToMeshMatrix: THREE.Matrix4;
}

export interface DeformableSceneSnapshot {
  /** Cloned root Object3D ready to mount via <primitive object={snapshot.scene} />. */
  readonly scene: THREE.Object3D;
  /** All meshes whose geometries were cloned with pristine base vertex snapshots. */
  readonly deformableMeshes: readonly DeformableMeshEntry[];
  /** Restores all deformable vertex positions and normals back to their pristine snapshots. */
  readonly restore: () => void;
  /** Disposes cloned deformable geometries (and cloned materials if requested). */
  readonly dispose: () => void;
}

export interface DeformableCloneOptions extends CloneSceneOptions {
  /**
   * Optional predicate selecting which meshes receive cloned deformable BufferGeometries.
   * Non-matching meshes share the cached geometry to minimize RAM usage.
   * Defaults to cloning every mesh that has a BufferAttribute 'position'.
   */
  shouldDeform?: (mesh: THREE.Mesh) => boolean;
}

/**
 * Clones a cached GLTF scene and snapshots pristine base vertex positions (Float32Array)
 * on cloned deformable BufferGeometries so deterministic procedural vertex crush never
 * mutates the cached useGLTF scene.
 */
export function cloneSceneWithDeformableSnapshot(
  source: THREE.Object3D,
  options: DeformableCloneOptions = {},
): DeformableSceneSnapshot {
  const {
    cloneMaterials = false,
    castShadow,
    receiveShadow,
    shouldDeform,
  } = options;

  const scene = source.clone(true);
  scene.updateMatrixWorld(true);

  const deformableMeshes: DeformableMeshEntry[] = [];
  const clonedMaterialsList: Array<THREE.Material | THREE.Material[]> = [];

  scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) {
      return;
    }

    if (cloneMaterials && node.material) {
      const clonedMat = cloneMaterialOrArray(node.material);
      node.material = clonedMat;
      clonedMaterialsList.push(clonedMat);
    }
    if (castShadow !== undefined) {
      node.castShadow = castShadow;
    }
    if (receiveShadow !== undefined) {
      node.receiveShadow = receiveShadow;
    }

    if (shouldDeform && !shouldDeform(node)) {
      return;
    }

    const srcPos = node.geometry?.getAttribute('position');
    if (!(srcPos instanceof THREE.BufferAttribute)) {
      return;
    }

    const clonedGeo = node.geometry.clone();
    const posAttr = clonedGeo.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setUsage(THREE.DynamicDrawUsage);

    const basePositions = new Float32Array(posAttr.array.length);
    basePositions.set(posAttr.array as ArrayLike<number>);

    const rawNormal = clonedGeo.getAttribute('normal');
    let normalAttribute: THREE.BufferAttribute | null = null;
    let baseNormals: Float32Array | null = null;
    if (rawNormal instanceof THREE.BufferAttribute) {
      normalAttribute = rawNormal;
      baseNormals = new Float32Array(rawNormal.array.length);
      baseNormals.set(rawNormal.array as ArrayLike<number>);
    }

    node.geometry = clonedGeo;

    const meshToRootMatrix = node.matrixWorld.clone();
    const rootToMeshMatrix = meshToRootMatrix.clone().invert();

    deformableMeshes.push({
      mesh: node,
      name: node.name,
      geometry: clonedGeo,
      positionAttribute: posAttr,
      normalAttribute,
      basePositions,
      baseNormals,
      vertexCount: posAttr.count,
      meshToRootMatrix,
      rootToMeshMatrix,
    });
  });

  const restore = (): void => {
    for (let i = 0; i < deformableMeshes.length; i++) {
      const entry = deformableMeshes[i];
      (entry.positionAttribute.array as Float32Array).set(entry.basePositions);
      entry.positionAttribute.needsUpdate = true;

      if (entry.normalAttribute && entry.baseNormals) {
        (entry.normalAttribute.array as Float32Array).set(entry.baseNormals);
        entry.normalAttribute.needsUpdate = true;
      }
    }
  };

  const dispose = (): void => {
    for (let i = 0; i < deformableMeshes.length; i++) {
      deformableMeshes[i].geometry.dispose();
    }
    for (let i = 0; i < clonedMaterialsList.length; i++) {
      disposeMaterialOrArray(clonedMaterialsList[i]);
    }
  };

  return {
    scene,
    deformableMeshes,
    restore,
    dispose,
  };
}
