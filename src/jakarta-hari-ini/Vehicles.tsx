import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import {
  MODEL_PATHS,
  MODEL_SPECS,
  cloneSceneSharedGeometry,
  cloneSceneWithDeformableSnapshot,
  type DeformableMeshEntry,
  type DeformableSceneSnapshot,
} from './assets';
import { fbm3D, seededRange } from './prng';
import type { Vec3, VehicleLightConfig, VehicleTransform } from './types';
import { VolumetricCone } from './VolumetricCone';

let _sharedDropletNormalMap: THREE.CanvasTexture | null = null;

/**
 * Lazily generates a shared tileable 128x128 spherical raindrop micro-bump normalMap
 * for clearcoatNormalMap on rain-soaked car paint & glass (zero per-clone allocation).
 */
function getRaindropClearcoatNormalMap(): THREE.CanvasTexture | null {
  if (_sharedDropletNormalMap) return _sharedDropletNormalMap;
  if (typeof document === 'undefined') return null;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const droplets = Array.from({ length: 64 }, (_, i) => ({
    cx: seededRange('car-drop-x', 0, size, i),
    cy: seededRange('car-drop-y', 0, size, i),
    r: seededRange('car-drop-r', 2.2, 5.4, i),
  }));

  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let nx = 0;
      let ny = 0;
      for (let i = 0; i < droplets.length; i++) {
        const d = droplets[i];
        let dx = x - d.cx;
        if (dx > size * 0.5) dx -= size;
        if (dx < -size * 0.5) dx += size;
        let dy = y - d.cy;
        if (dy > size * 0.5) dy -= size;
        if (dy < -size * 0.5) dy += size;
        const dist2 = dx * dx + dy * dy;
        const r2 = d.r * d.r;
        if (dist2 < r2) {
          // Hemisphere droplet normal slope
          nx += (dx / d.r) * 0.85;
          ny += (dy / d.r) * 0.85;
        }
      }
      const idx = (y * size + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      data[idx + 2] = 255;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.needsUpdate = true;
  _sharedDropletNormalMap = tex;
  return tex;
}

/**
 * Generates an automotive low-beam headlight cutoff Gobo/Cookie CanvasTexture (128x128):
 * sharp horizontal cutoff top, bright hot-spot core, and wide lateral road shoulder spread.
 */
function createHeadlightGoboTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);

  // Wide horizontal low-beam spread (lower half of cone)
  ctx.save();
  ctx.translate(size * 0.5, size * 0.62);
  ctx.scale(1.35, 0.58);
  const spread = ctx.createRadialGradient(0, 0, 4, 0, 0, 44);
  spread.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
  spread.addColorStop(0.45, 'rgba(220, 232, 255, 0.72)');
  spread.addColorStop(0.85, 'rgba(130, 155, 195, 0.22)');
  spread.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = spread;
  ctx.beginPath();
  ctx.arc(0, 0, 44, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Sharp automotive horizontal cutoff mask across top 38% (left-hand traffic slight left kick-up)
  const cutGrad = ctx.createLinearGradient(0, size * 0.28, 0, size * 0.44);
  cutGrad.addColorStop(0, 'rgba(0, 0, 0, 1)');
  cutGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = cutGrad;
  ctx.fillRect(0, 0, size, size * 0.44);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export interface VehicleSeatSpec {
  /** Seated hip anchor [x, y, z] for RHD driver (+X in -Z-forward vehicle space). */
  readonly driver: Vec3;
  /** Seated hip anchor [x, y, z] for front passenger (-X in -Z-forward vehicle space). */
  readonly passenger: Vec3;
  /** Steering wheel rim center [x, y, z] in normalized -Z-forward vehicle space. */
  readonly steeringWheel: Vec3;
  /** Character scale fitting head cleanly in side window below roof underside. */
  readonly scale: number;
}

/**
 * Verified RHD cabin seat anchors in normalized -Z-forward Pajero meters (scale 0.96).
 * At scale 0.76 and hip Y=0.82, head center sits at Y=1.504m (dead-center in side window
 * Y=[1.17..1.77]m) and hat top sits at Y=1.686m (4.2cm safely below scaled ceiling 1.728m).
 */
export const PAJERO_SEATS: VehicleSeatSpec = {
  driver: [0.336, 0.82, 0.048],
  passenger: [-0.336, 0.82, 0.048],
  steeringWheel: [0.336, 1.101, -0.23],
  scale: 0.76,
};

/**
 * Verified RHD cabin seat anchors in normalized -Z-forward Ferrari F8 meters (scale 0.98).
 * At scale 0.68 and hip Y=0.30, head center sits at Y=0.912m (dead-center in side window
 * Y=[0.745..1.127]m) and hat top sits at Y=1.075m (2.4cm below roof underside 1.099m).
 */
export const FERRARI_SEATS: VehicleSeatSpec = {
  driver: [0.304, 0.3, 0.02],
  passenger: [-0.304, 0.3, 0.02],
  steeringWheel: [0.304, 0.933, -0.242],
  scale: 0.68,
};

export const VEHICLE_DIMENSIONS = {
  pajero: MODEL_SPECS.pajero.dimensions,
  ferrari: MODEL_SPECS.ferrari.dimensions,
  truck: MODEL_SPECS.truck.dimensions,
} as const;

export interface BaseVehicleProps {
  /** World position [x, y, z] in meters (wheels rest on Y=0). */
  position?: Vec3;
  /** World Euler rotation [x, y, z] in radians. Faces -Z forward at [0, 0, 0]. */
  rotation?: Vec3;
  /** Optional full/partial VehicleTransform bundle from scene choreography. */
  transform?: Partial<VehicleTransform>;
  /** Forward distance traveled along -Z in meters (converted deterministically to wheel spin). */
  wheelDistance?: number;
  /** Direct cumulative wheel spin angle in radians (overrides wheelDistance if set). */
  wheelSpinRad?: number;
  /** Front wheel steering angle in radians (+ left / -X, - right / +X). */
  steerAngle?: number;
  /** Body suspension pitch offset in radians. */
  suspensionPitch?: number;
  /** Body suspension roll offset in radians. */
  suspensionRoll?: number;
  /** Body suspension vertical heave offset in meters (+ up, - down). */
  suspensionHeaveY?: number;
  /** Practical lighting intensities and colors. */
  lights?: Partial<VehicleLightConfig>;
  /** Convenience override for interior cabin light intensity. */
  interiorLightIntensity?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** Children placed in the vehicle's normalized -Z-forward coordinate frame. */
  children?: React.ReactNode;
}

export interface PajeroVehicleProps extends BaseVehicleProps {
  /** Deterministic front-end crush severity [0..1] (0 intact before frame 2520, 1 crushed). */
  crushAmount?: number;
  /** Opens/hides the FR driver side door window in Act 1 for unobstructed close-ups. */
  driverWindowOpen?: boolean;
  /** Act 4 damaged headlight flicker [0..1] on surviving right headlight (left headlight dead). */
  headlightFlicker?: number;
  /** Deterministic amber hazard blinker toggle (overrides lights.hazardBlink when defined). */
  hazardOn?: boolean;
  /** Optional slot auto-anchored at PAJERO_SEATS.driver. */
  driverSlot?: React.ReactNode;
  /** Optional slot auto-anchored at PAJERO_SEATS.passenger. */
  passengerSlot?: React.ReactNode;
}

export interface FerrariVehicleProps extends BaseVehicleProps {
  /** Override canopy-glass opacity (default 0.16 for clear Act 1 cabin visibility). */
  glassOpacity?: number;
  /** Optional slot auto-anchored at FERRARI_SEATS.driver. */
  driverSlot?: React.ReactNode;
  /** Optional slot auto-anchored at FERRARI_SEATS.passenger. */
  passengerSlot?: React.ReactNode;
}

export interface TruckVehicleProps extends BaseVehicleProps {
  /** Act 4 deterministic hazard blinker toggle (overrides lights.hazardBlink when defined). */
  hazardOn?: boolean;
  /** Deterministic rear/side cargo-bed crush severity [0..1] (0 intact in Act 2, 1 dented in Act 3-4). */
  crushAmount?: number;
}

interface WheelBinding {
  readonly steerPivot: THREE.Object3D;
  readonly spinTargets: readonly THREE.Object3D[];
  readonly isFront: boolean;
  readonly radius: number;
  readonly isRight?: boolean;
  readonly basePos?: THREE.Vector3;
  readonly baseRot?: THREE.Euler;
  readonly baseScale?: THREE.Vector3;
  readonly scuffTargets?: readonly {
    readonly mat: THREE.MeshStandardMaterial;
    readonly baseRoughness: number;
    readonly baseMetalness: number;
    readonly baseEnvIntensity: number;
    readonly baseColor: THREE.Color;
    readonly baseClearcoat: number;
  }[];
}

const PAJERO_CRUSH_Z_MIN = MODEL_SPECS.pajero.crushZMinRaw ?? 1.1;
const PAJERO_CRUSH_Z_MAX = MODEL_SPECS.pajero.crushZMaxRaw ?? 2.517;
const PAJERO_CRUSH_SPAN = Math.max(0.01, PAJERO_CRUSH_Z_MAX - PAJERO_CRUSH_Z_MIN);

const _tmpVec = new THREE.Vector3();
const _tmpBox = new THREE.Box3();
const _tmpSize = new THREE.Vector3();
const _tmpCenter = new THREE.Vector3();

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function forEachMaterial(
  material: THREE.Material | THREE.Material[] | undefined,
  fn: (mat: THREE.Material) => void,
): void {
  if (!material) return;
  if (Array.isArray(material)) {
    for (let i = 0; i < material.length; i++) {
      fn(material[i]);
    }
  } else {
    fn(material);
  }
}

function disposeClonedMaterialsOnly(root: THREE.Object3D): void {
  const seen = new Set<THREE.Material>();
  root.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      forEachMaterial(node.material, (mat) => {
        if (!seen.has(mat)) {
          seen.add(mat);
          mat.dispose();
        }
      });
    }
  });
}

function upgradeToWetClearcoat(mat: THREE.Material): THREE.Material {
  const dropletMap = getRaindropClearcoatNormalMap();

  // Upgrade vehicle glass to physical high-IOR wet glass while preserving cabin transparency
  if (mat instanceof THREE.MeshStandardMaterial && mat.transparent) {
    mat.roughness = Math.min(mat.roughness, 0.04);
    mat.envMapIntensity = Math.max(mat.envMapIntensity ?? 1, 1.8);
    if (mat instanceof THREE.MeshPhysicalMaterial) {
      mat.ior = 1.5;
      mat.clearcoat = 1.0;
      mat.clearcoatRoughness = 0.04;
      if (dropletMap) {
        mat.clearcoatNormalMap = dropletMap;
        mat.clearcoatNormalScale.set(0.22, 0.22);
      }
    }
    return mat;
  }

  if (!(mat instanceof THREE.MeshStandardMaterial)) {
    return mat;
  }
  const isPaintOrMetal = mat.roughness < 0.62 || mat.metalness > 0.25;
  if (!isPaintOrMetal) {
    mat.envMapIntensity = Math.max(mat.envMapIntensity ?? 1, 1.35);
    return mat;
  }

  // Convert standard glossy paint into dual-layer MeshPhysicalMaterial with raindrop micro-bump clearcoat
  if (!(mat instanceof THREE.MeshPhysicalMaterial)) {
    const phys = new THREE.MeshPhysicalMaterial({
      name: mat.name,
      color: mat.color.clone(),
      map: mat.map,
      normalMap: mat.normalMap,
      normalScale: mat.normalScale.clone(),
      roughnessMap: mat.roughnessMap,
      metalnessMap: mat.metalnessMap,
      aoMap: mat.aoMap,
      aoMapIntensity: mat.aoMapIntensity,
      emissive: mat.emissive.clone(),
      emissiveMap: mat.emissiveMap,
      emissiveIntensity: mat.emissiveIntensity,
      roughness: Math.max(0.05, mat.roughness * 0.84),
      metalness: mat.metalness,
      envMapIntensity: Math.max(mat.envMapIntensity ?? 1, 1.8),
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      clearcoatNormalMap: dropletMap ?? undefined,
      clearcoatNormalScale: new THREE.Vector2(0.32, 0.32),
      side: mat.side,
    });
    mat.dispose();
    return phys;
  }

  mat.envMapIntensity = Math.max(mat.envMapIntensity ?? 1, 1.8);
  mat.roughness = Math.max(0.05, mat.roughness * 0.84);
  mat.clearcoat = 1.0;
  mat.clearcoatRoughness = 0.05;
  if (dropletMap) {
    mat.clearcoatNormalMap = dropletMap;
    mat.clearcoatNormalScale.set(0.32, 0.32);
  }
  return mat;
}

function disableEmbeddedLights(root: THREE.Object3D): void {
  root.traverse((node) => {
    node.frustumCulled = false;
    if (node instanceof THREE.Light) {
      node.intensity = 0;
      node.visible = false;
    }
    if (node instanceof THREE.Mesh) {
      // Enable full shadow casting & receiving across all vehicle meshes
      node.castShadow = true;
      node.receiveShadow = true;
      if (Array.isArray(node.material)) {
        node.material = node.material.map((m) => upgradeToWetClearcoat(m));
      } else if (node.material) {
        node.material = upgradeToWetClearcoat(node.material);
      }
    }
  });
}

function createContactShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(64, 64, 14, 64, 64, 62);
  grad.addColorStop(0, 'rgba(2, 4, 9, 0.82)');
  grad.addColorStop(0.58, 'rgba(2, 4, 9, 0.48)');
  grad.addColorStop(1, 'rgba(2, 4, 9, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

const VehicleContactShadow: React.FC<{
  readonly width: number;
  readonly length: number;
  readonly altitudeY: number;
}> = ({ width, length, altitudeY }) => {
  const tex = useMemo(() => createContactShadowTexture(), []);
  useEffect(() => {
    return () => {
      tex?.dispose();
    };
  }, [tex]);

  const opacity = Math.max(0, 0.85 * Math.exp(-Math.max(0, altitudeY) * 1.15));
  if (!tex || opacity < 0.02) return null;

  return (
    <mesh position={[0, 0.014 - altitudeY, 0]} rotation={[-Math.PI / 2, 0, 0]}>
      <planeGeometry args={[width, length]} />
      <meshBasicMaterial
        map={tex}
        transparent
        opacity={opacity}
        depthWrite={false}
      />
    </mesh>
  );
};

function computeRootSpaceBox(object: THREE.Object3D): THREE.Box3 {
  object.updateWorldMatrix(true, true);
  return new THREE.Box3().setFromObject(object);
}

/**
 * Locates Pajero's 4 wheel assemblies robustly (preserving direct child-path check
 * with dynamic raw-bbox fallback if GLB node order ever shifts).
 */
function findPajeroWheels(root: THREE.Object3D): {
  bindings: WheelBinding[];
  wheelNodes: Set<THREE.Object3D>;
} {
  root.updateMatrixWorld(true);
  const wheelRadius = MODEL_SPECS.pajero.wheelRadii.front;
  const wheelGroups: Array<{ node: THREE.Object3D; center: THREE.Vector3 }> = [];

  const isWheelGroupBox = (box: THREE.Box3): boolean => {
    box.getSize(_tmpSize);
    box.getCenter(_tmpCenter);
    return (
      box.min.y < 0.08 &&
      _tmpSize.y > 0.65 &&
      _tmpSize.y < 0.95 &&
      _tmpSize.z > 0.65 &&
      _tmpSize.z < 0.95 &&
      _tmpSize.x < 0.58 &&
      Math.abs(_tmpCenter.x) > 0.65 &&
      Math.abs(_tmpCenter.z) > 0.9
    );
  };

  // Unwrap glTF scene wrapper node if present (e.g. scene.children[0] -> [body, wheels])
  const modelRoot =
    root.children.length === 1 && root.children[0].children.length >= 2
      ? root.children[0]
      : root;

  // Fast path: verified hierarchy modelRoot.children[1].children[0..3]
  const wheelsContainer = modelRoot.children[1];
  if (wheelsContainer && wheelsContainer.children.length === 4) {
    let allValid = true;
    const candidates: Array<{ node: THREE.Object3D; center: THREE.Vector3 }> = [];
    for (let i = 0; i < 4; i++) {
      const child = wheelsContainer.children[i];
      const box = computeRootSpaceBox(child);
      if (!isWheelGroupBox(box)) {
        allValid = false;
        break;
      }
      candidates.push({ node: child, center: box.getCenter(new THREE.Vector3()) });
    }
    if (allValid) {
      wheelGroups.push(...candidates);
    }
  }

  // Fallback path: dynamic root-space bbox scan picking top-most match per quadrant
  if (wheelGroups.length < 4) {
    wheelGroups.length = 0;
    const quadrants = new Set<string>();
    const visit = (node: THREE.Object3D): void => {
      if (node !== root) {
        const box = computeRootSpaceBox(node);
        if (isWheelGroupBox(box)) {
          const center = box.getCenter(new THREE.Vector3());
          const key = `${center.x >= 0 ? 'L' : 'R'}_${center.z >= 0 ? 'F' : 'B'}`;
          if (!quadrants.has(key)) {
            quadrants.add(key);
            wheelGroups.push({ node, center });
            return;
          }
        }
      }
      for (let i = 0; i < node.children.length; i++) {
        visit(node.children[i]);
      }
    };
    visit(root);
  }

  const wheelNodes = new Set<THREE.Object3D>();
  const bindings: WheelBinding[] = [];

  for (let i = 0; i < wheelGroups.length; i++) {
    const { node, center } = wheelGroups[i];
    node.traverse((desc) => {
      wheelNodes.add(desc);
    });

    // Separate spinning tire/rim/rotor children from the fixed brake caliper (sizeY ~0.25m)
    const spinTargets: THREE.Object3D[] = [];
    for (let c = 0; c < node.children.length; c++) {
      const sub = node.children[c];
      const subBox = computeRootSpaceBox(sub);
      subBox.getSize(_tmpSize);
      if (_tmpSize.y >= 0.45 || _tmpSize.z >= 0.45) {
        spinTargets.push(sub);
      }
    }
    if (spinTargets.length === 0) {
      spinTargets.push(node);
    }

    const scuffTargets: Array<{
      mat: THREE.MeshStandardMaterial;
      baseRoughness: number;
      baseMetalness: number;
      baseEnvIntensity: number;
      baseColor: THREE.Color;
      baseClearcoat: number;
    }> = [];
    const seenMats = new Set<THREE.Material>();
    node.traverse((desc) => {
      if (desc instanceof THREE.Mesh) {
        desc.frustumCulled = false;
        forEachMaterial(desc.material, (mat) => {
          if (mat instanceof THREE.MeshStandardMaterial && !seenMats.has(mat)) {
            seenMats.add(mat);
            scuffTargets.push({
              mat,
              baseRoughness: mat.roughness,
              baseMetalness: mat.metalness,
              baseEnvIntensity: mat.envMapIntensity ?? 1,
              baseColor: mat.color.clone(),
              baseClearcoat:
                mat instanceof THREE.MeshPhysicalMaterial ? mat.clearcoat : 0,
            });
          }
        });
      }
    });

    bindings.push({
      steerPivot: node,
      spinTargets,
      isFront: center.z > 0, // Raw GLB +Z is vehicle front
      isRight: center.x < 0, // Raw GLB -X maps to normalized/world +X (right/impact side)
      radius: wheelRadius,
      basePos: node.position.clone(),
      baseRot: node.rotation.clone(),
      baseScale: node.scale.clone(),
      scuffTargets,
    });
  }

  return { bindings, wheelNodes };
}

/**
 * Lazily caches full-crush (crushAmount = 1) mesh-local vertex deltas per snapshot.
 * Act 1 & Act 2 never allocate it; Act 3 ramp frames interpolate linearly in < 5ms.
 */
const crushDeltaCache = new WeakMap<
  DeformableSceneSnapshot,
  Array<Float32Array | null>
>();

function getOrBuildPajeroCrushDeltas(
  snapshot: DeformableSceneSnapshot,
): Array<Float32Array | null> {
  const cached = crushDeltaCache.get(snapshot);
  if (cached) {
    return cached;
  }

  const deltasPerMesh: Array<Float32Array | null> = new Array(
    snapshot.deformableMeshes.length,
  );

  for (let m = 0; m < snapshot.deformableMeshes.length; m++) {
    const entry = snapshot.deformableMeshes[m];
    const base = entry.basePositions;
    const toRoot = entry.meshToRootMatrix;
    const toMesh = entry.rootToMeshMatrix;
    let deltas: Float32Array | null = null;

    for (let i = 0; i < entry.vertexCount; i++) {
      const idx = i * 3;
      const bx = base[idx];
      const by = base[idx + 1];
      const bz = base[idx + 2];

      _tmpVec.set(bx, by, bz).applyMatrix4(toRoot);
      const rx = _tmpVec.x;
      const ry = _tmpVec.y;
      const rz = _tmpVec.z;

      if (rz <= PAJERO_CRUSH_Z_MIN) {
        continue;
      }

      if (!deltas) {
        deltas = new Float32Array(base.length);
      }

      const t = clamp((rz - PAJERO_CRUSH_Z_MIN) / PAJERO_CRUSH_SPAN, 0, 1);
      const smooth = t * t * (3 - 2 * t);
      const depthCurve = Math.pow(t, 1.3);

      const nMain = fbm3D(
        rx * 2.8,
        ry * 2.8,
        rz * 2.6,
        3,
        'pajero-crush-main',
      );
      const nCrease = fbm3D(
        rx * 6.5,
        ry * 6.5,
        rz * 6.0,
        2,
        'pajero-crush-crease',
      );

      // Slight right-front impact bias & taller truck bumper upper-zone boost
      const asym = 1.0 + (rx < 0 ? 0.16 : -0.05);
      const heightBoost = 0.86 + 0.36 * clamp((ry - 0.5) / 0.9, 0, 1);

      const dz = -(
        0.74 * depthCurve * asym * heightBoost +
        0.15 * smooth * Math.abs(nMain) +
        0.045 * t * nCrease
      );

      // Hood V-buckle upward fold + chaotic lower bumper sag
      const hoodMask =
        clamp((ry - 0.78) / 0.45, 0, 1) * Math.sin(t * Math.PI);
      const bumperSag = -0.06 * smooth * (1 - hoodMask);
      const dy =
        0.3 * hoodMask * (0.68 + 0.48 * nMain) +
        bumperSag +
        0.09 * smooth * nMain +
        0.038 * t * nCrease;

      // Fender outward splay & grille inward pinch with metallic creases
      const signX = rx >= 0 ? 1 : -1;
      const flare =
        Math.abs(rx) > 0.55
          ? signX * 0.12 * Math.sin(t * Math.PI)
          : -rx * 0.085 * t;
      const dx = flare + 0.12 * smooth * nMain + 0.042 * t * nCrease;

      _tmpVec.set(rx + dx, ry + dy, rz + dz).applyMatrix4(toMesh);
      deltas[idx] = _tmpVec.x - bx;
      deltas[idx + 1] = _tmpVec.y - by;
      deltas[idx + 2] = _tmpVec.z - bz;
    }

    deltasPerMesh[m] = deltas;
  }

  crushDeltaCache.set(snapshot, deltasPerMesh);
  return deltasPerMesh;
}

/**
 * Applies deterministic front-end procedural vertex crush on Pajero body meshes
 * whose raw root-space Z exceeds 1.10m (hood, grille, headlights, bumper, bullbar),
 * stopping cleanly before the windshield base at Z=1.043m.
 */
export function applyPajeroVertexCrush(
  snapshot: DeformableSceneSnapshot,
  crushAmount: number,
): void {
  const amount = clamp(crushAmount, 0, 1);
  if (amount <= 1e-4) {
    snapshot.restore();
    return;
  }

  const deltasPerMesh = getOrBuildPajeroCrushDeltas(snapshot);

  for (let m = 0; m < snapshot.deformableMeshes.length; m++) {
    const deltas = deltasPerMesh[m];
    if (!deltas) continue;

    const entry = snapshot.deformableMeshes[m];
    const base = entry.basePositions;
    const dst = entry.positionAttribute.array as Float32Array;
    const len = base.length;

    for (let k = 0; k < len; k++) {
      dst[k] = base[k] + deltas[k] * amount;
    }

    entry.positionAttribute.needsUpdate = true;
    entry.geometry.computeVertexNormals();
  }
}

interface HeadlightRigProps {
  leftIntensity: number;
  rightIntensity: number;
  leftPos: Vec3;
  rightPos: Vec3;
  color: string;
  beamLength: number;
  beamRadius: number;
  spotDistance: number;
  spotPower: number;
}

/**
 * Generates a soft longitudinal fade alphaMap for volumetric headlight rain cones
 * so beams dissolve smoothly at both the lens tip and far edge without hard triangle lines.
 */
function createHeadlightBeamAlphaTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const width = 32;
  const height = 128;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }

  const img = ctx.createImageData(width, height);
  const data = img.data;
  for (let y = 0; y < height; y++) {
    // Three.js ConeGeometry maps v=1 (canvas y=0) to apex (lens) and v=0 (y=height-1) to far base
    const u = y / (height - 1);
    const tipFade = clamp(u / 0.12, 0, 1);
    const tailFade = Math.pow(clamp(1 - (u - 0.08) / 0.92, 0, 1), 2.4);
    const alpha = Math.round(clamp(tipFade * tailFade, 0, 1) * 255);
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      data[idx] = alpha;
      data[idx + 1] = alpha;
      data[idx + 2] = alpha;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Practical forward (-Z) headlight system combining tucked emissive lenses, soft
 * alpha-faded volumetric rain beams, and a single targeted SpotLight for wet-asphalt reflection.
 */
const VehicleHeadlightRig: React.FC<HeadlightRigProps> = ({
  leftIntensity,
  rightIntensity,
  leftPos,
  rightPos,
  color,
  beamLength,
  beamRadius,
  spotDistance,
  spotPower,
}) => {
  const spotRef = useRef<THREE.SpotLight>(null);
  const targetRef = useRef<THREE.Object3D>(null);

  const beamAlphaMap = useMemo(() => createHeadlightBeamAlphaTexture(), []);
  const goboMap = useMemo(() => createHeadlightGoboTexture(), []);
  useEffect(() => {
    return () => {
      beamAlphaMap?.dispose();
      goboMap?.dispose();
    };
  }, [beamAlphaMap, goboMap]);

  const combined = Math.max(leftIntensity, rightIntensity);
  const avg = (leftIntensity + rightIntensity) * 0.5;
  const spotX =
    leftIntensity + rightIntensity > 0.01
      ? (leftPos[0] * leftIntensity + rightPos[0] * rightIntensity) /
        (leftIntensity + rightIntensity)
      : 0;
  const spotY = (leftPos[1] + rightPos[1]) * 0.5;
  const spotZ = Math.min(leftPos[2], rightPos[2]) - 0.08;

  useLayoutEffect(() => {
    if (spotRef.current && targetRef.current) {
      spotRef.current.target = targetRef.current;
      spotRef.current.target.updateMatrixWorld();
    }
  }, [spotX, spotY, spotZ, combined]);

  if (combined <= 0.01) {
    return null;
  }

  return (
    <group>
      {/* Left (-X) HDR emissive lens + custom GLSL Fresnel volumetric rain beam cone */}
      {leftIntensity > 0.01 && (
        <group position={leftPos}>
          <mesh>
            <boxGeometry args={[0.14, 0.06, 0.03]} />
            <meshStandardMaterial
              color={color}
              emissive={color}
              emissiveIntensity={Math.min(2.0, 1.8 * leftIntensity)}
              toneMapped={true}
            />
          </mesh>
          <VolumetricCone
            position={[0, -0.16, -beamLength * 0.5]}
            rotation={[Math.PI / 2 - 0.07, 0, 0]}
            radius={beamRadius}
            length={beamLength}
            color={color}
            opacity={Math.min(0.1, 0.08 * leftIntensity)}
            fresnelPower={2.75}
            attenuation={2.5}
          />
        </group>
      )}

      {/* Right (+X) HDR emissive lens + custom GLSL Fresnel volumetric rain beam cone */}
      {rightIntensity > 0.01 && (
        <group position={rightPos}>
          <mesh>
            <boxGeometry args={[0.14, 0.06, 0.03]} />
            <meshStandardMaterial
              color={color}
              emissive={color}
              emissiveIntensity={Math.min(2.0, 1.8 * rightIntensity)}
              toneMapped={true}
            />
          </mesh>
          <VolumetricCone
            position={[0, -0.16, -beamLength * 0.5]}
            rotation={[Math.PI / 2 - 0.07, 0, 0]}
            radius={beamRadius}
            length={beamLength}
            color={color}
            opacity={Math.min(0.1, 0.08 * rightIntensity)}
            fresnelPower={2.75}
            attenuation={2.5}
          />
        </group>
      )}

      {/* Practical targeted forward SpotLight with automotive low-beam Gobo/Cookie cutoff pattern */}
      <spotLight
        ref={spotRef}
        position={[spotX, spotY, spotZ]}
        color={color}
        map={goboMap ?? undefined}
        intensity={spotPower * avg * 1.35}
        distance={spotDistance}
        angle={0.62}
        penumbra={0.55}
        decay={1.45}
      />
      <object3D ref={targetRef} position={[spotX, 0.05, spotZ - 16]} />
    </group>
  );
};

interface TaillightRigProps {
  intensity: number;
  leftPos: Vec3;
  rightPos: Vec3;
  color: string;
}

const VehicleTaillightRig: React.FC<TaillightRigProps> = ({
  intensity,
  leftPos,
  rightPos,
  color,
}) => {
  if (intensity <= 0.01) {
    return null;
  }
  const glowZ = Math.max(leftPos[2], rightPos[2]) + 0.42;
  const glowY = (leftPos[1] + rightPos[1]) * 0.5 - 0.12;

  return (
    <group>
      <mesh position={leftPos}>
        <boxGeometry args={[0.16, 0.06, 0.03]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={Math.min(2.0, 1.85 * intensity)}
          toneMapped={true}
        />
      </mesh>
      <mesh position={rightPos}>
        <boxGeometry args={[0.16, 0.06, 0.03]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={Math.min(2.0, 1.85 * intensity)}
          toneMapped={true}
        />
      </mesh>
      <pointLight
        position={[0, glowY, glowZ]}
        color={color}
        intensity={1.1 * intensity}
        distance={7.5}
        decay={2}
      />
    </group>
  );
};

/**
 * Mitsubishi Pajero Modified (-Z forward, Y=0 grounded, scale 0.96).
 * Features glass tint clearing, openable FR driver window, deterministic wheel spin/steer,
 * cached procedural front-end vertex crush, damaged Act 4 headlight flicker, and cabin glow.
 */
export const PajeroVehicle: React.FC<PajeroVehicleProps> = ({
  position,
  rotation,
  transform,
  wheelDistance,
  wheelSpinRad,
  steerAngle,
  suspensionPitch,
  suspensionRoll,
  suspensionHeaveY,
  lights,
  interiorLightIntensity,
  crushAmount,
  driverWindowOpen = false,
  headlightFlicker,
  hazardOn,
  driverSlot,
  passengerSlot,
  castShadow = true,
  receiveShadow = true,
  children,
}) => {
  const gltf = useGLTF(MODEL_PATHS.pajero);
  const spec = MODEL_SPECS.pajero;

  const rig = useMemo(() => {
    // Clone with deformable snapshots ONLY for front-zone non-wheel body meshes (z_raw > 1.10)
    const snapshot = cloneSceneWithDeformableSnapshot(gltf.scene, {
      cloneMaterials: true,
      castShadow,
      receiveShadow,
      shouldDeform: (mesh) => {
        // Walk up to cloned scene root to detect and skip the wheels container subtree
        let cur: THREE.Object3D = mesh;
        const chain: THREE.Object3D[] = [cur];
        while (cur.parent) {
          cur = cur.parent;
          chain.push(cur);
        }
        const clonedRoot = chain[chain.length - 1];
        const modelRoot =
          clonedRoot.children.length === 1 &&
          clonedRoot.children[0].children.length >= 2
            ? clonedRoot.children[0]
            : clonedRoot;
        const wheelsContainer =
          modelRoot.children.length >= 2 &&
          modelRoot.children[1].children.length === 4
            ? modelRoot.children[1]
            : null;
        if (wheelsContainer && chain.includes(wheelsContainer)) {
          return false;
        }

        const geo = mesh.geometry;
        if (!geo.boundingBox) {
          geo.computeBoundingBox();
        }
        if (!geo.boundingBox) {
          return false;
        }
        _tmpBox.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld);
        if (_tmpBox.max.z <= PAJERO_CRUSH_Z_MIN) {
          return false;
        }
        // Extra safety fallback excluding front tire/caliper volumes
        _tmpBox.getSize(_tmpSize);
        _tmpBox.getCenter(_tmpCenter);
        if (
          _tmpBox.min.y < 0.08 &&
          _tmpBox.max.y < 0.96 &&
          Math.abs(_tmpCenter.x) > 0.62 &&
          _tmpCenter.z > 0.95 &&
          _tmpCenter.z < 1.95
        ) {
          return false;
        }
        return true;
      },
    });

    disableEmbeddedLights(snapshot.scene);

    const { bindings: wheels } = findPajeroWheels(snapshot.scene);
    const driverWindowMeshes: THREE.Mesh[] = [];

    snapshot.scene.updateMatrixWorld(true);
    snapshot.scene.traverse((node) => {
      node.frustumCulled = false;
      if (!(node instanceof THREE.Mesh)) return;

      let hasDarkGlass = false;
      forEachMaterial(node.material, (mat) => {
        if (
          mat instanceof THREE.MeshStandardMaterial &&
          mat.transparent &&
          mat.opacity >= 0.75 &&
          mat.color.r < 0.08 &&
          mat.color.g < 0.08 &&
          mat.color.b < 0.08
        ) {
          hasDarkGlass = true;
          mat.opacity = 0.22;
          mat.depthWrite = false;
          mat.roughness = 0.08;
          if (mat instanceof THREE.MeshPhysicalMaterial) {
            mat.clearcoat = 0.35;
          }
          mat.needsUpdate = true;
        }
      });

      // Identify FR driver door glass in raw GLB space: centerX < -0.6, centerZ in [-0.25..0.7], centerY > 1.15
      if (hasDarkGlass) {
        const box = computeRootSpaceBox(node);
        box.getCenter(_tmpCenter);
        if (
          _tmpCenter.x < -0.6 &&
          _tmpCenter.z > -0.25 &&
          _tmpCenter.z < 0.7 &&
          _tmpCenter.y > 1.15
        ) {
          driverWindowMeshes.push(node);
        }
      }
    });

    return { snapshot, wheels, driverWindowMeshes, lastCrush: 0 };
  }, [gltf.scene, castShadow, receiveShadow]);

  useEffect(() => {
    return () => {
      rig.snapshot.dispose();
    };
  }, [rig]);

  const finalPos: Vec3 = position ?? transform?.position ?? [0, 0, 0];
  const finalRot: Vec3 = rotation ?? transform?.rotation ?? [0, 0, 0];
  const finalSteer = steerAngle ?? transform?.steerAngleRad ?? 0;
  const finalPitch = suspensionPitch ?? transform?.suspensionPitchRad ?? 0;
  const finalRoll = suspensionRoll ?? transform?.suspensionRollRad ?? 0;
  const finalHeaveY = suspensionHeaveY ?? 0;
  const finalCrush = clamp(crushAmount ?? transform?.crushAmount ?? 0, 0, 1);

  const spinFromDist =
    wheelDistance !== undefined ? wheelDistance / spec.wheelRadii.front : undefined;
  const finalSpin = wheelSpinRad ?? transform?.wheelSpinRad ?? spinFromDist ?? 0;

  useLayoutEffect(() => {
    // 1. Toggle FR driver door glass for Act 1 unobstructed close-up
    for (let i = 0; i < rig.driverWindowMeshes.length; i++) {
      rig.driverWindowMeshes[i].visible = !driverWindowOpen;
    }

    // 2. Deterministic wheel rotation, steering & crash-damage deformation (deflated + broken camber/axle + scuffed matte finish)
    for (let i = 0; i < rig.wheels.length; i++) {
      const wheel = rig.wheels[i];
      const isRight = Boolean(wheel.isRight);
      const basePos = wheel.basePos;
      const baseRot = wheel.baseRot;
      const baseScale = wheel.baseScale;

      if (finalCrush > 0.001 && basePos && baseRot && baseScale) {
        if (wheel.isFront && isRight) {
          // Front-right (impact side): deflated/flattened tire + broken axle shifted out & back + extreme camber
          wheel.steerPivot.position.set(
            basePos.x - 0.12 * finalCrush,
            basePos.y - 0.068 * finalCrush,
            basePos.z - 0.08 * finalCrush,
          );
          wheel.steerPivot.rotation.set(
            baseRot.x + 0.04 * finalCrush,
            baseRot.y + finalSteer - 0.4 * finalCrush,
            baseRot.z - 0.34 * finalCrush,
          );
          wheel.steerPivot.scale.set(
            baseScale.x * (1 + 0.08 * finalCrush),
            baseScale.y * (1 - 0.16 * finalCrush),
            baseScale.z * (1 + 0.11 * finalCrush),
          );
        } else if (wheel.isFront && !isRight) {
          // Front-left: flattened bottom + mild bent camber & toe-in
          wheel.steerPivot.position.set(
            basePos.x + 0.04 * finalCrush,
            basePos.y - 0.042 * finalCrush,
            basePos.z - 0.04 * finalCrush,
          );
          wheel.steerPivot.rotation.set(
            baseRot.x,
            baseRot.y + finalSteer - 0.18 * finalCrush,
            baseRot.z + 0.16 * finalCrush,
          );
          wheel.steerPivot.scale.set(
            baseScale.x * (1 + 0.04 * finalCrush),
            baseScale.y * (1 - 0.1 * finalCrush),
            baseScale.z * (1 + 0.06 * finalCrush),
          );
        } else if (isRight) {
          // Rear-right: light deflate / squat onto asphalt
          wheel.steerPivot.position.set(
            basePos.x,
            basePos.y - 0.028 * finalCrush,
            basePos.z,
          );
          wheel.steerPivot.rotation.set(
            baseRot.x,
            baseRot.y,
            baseRot.z - 0.05 * finalCrush,
          );
          wheel.steerPivot.scale.set(
            baseScale.x * (1 + 0.02 * finalCrush),
            baseScale.y * (1 - 0.07 * finalCrush),
            baseScale.z * (1 + 0.04 * finalCrush),
          );
        } else {
          // Rear-left: subtle weight squat
          wheel.steerPivot.position.set(
            basePos.x,
            basePos.y - 0.016 * finalCrush,
            basePos.z,
          );
          wheel.steerPivot.rotation.copy(baseRot);
          wheel.steerPivot.scale.set(
            baseScale.x * (1 + 0.01 * finalCrush),
            baseScale.y * (1 - 0.04 * finalCrush),
            baseScale.z * (1 + 0.02 * finalCrush),
          );
        }
      } else {
        if (basePos) wheel.steerPivot.position.copy(basePos);
        if (baseScale) wheel.steerPivot.scale.copy(baseScale);
        wheel.steerPivot.rotation.set(
          baseRot ? baseRot.x : 0,
          (baseRot ? baseRot.y : 0) + (wheel.isFront ? finalSteer : 0),
          baseRot ? baseRot.z : 0,
        );
      }

      // Scuff/dull tires & rims on crushed Pajero (heaviest on front impact-side wheels)
      if (wheel.scuffTargets && wheel.scuffTargets.length > 0) {
        const scuff =
          finalCrush * (wheel.isFront ? (isRight ? 1.0 : 0.72) : isRight ? 0.45 : 0.28);
        for (let m = 0; m < wheel.scuffTargets.length; m++) {
          const st = wheel.scuffTargets[m];
          st.mat.roughness = st.baseRoughness + (0.9 - st.baseRoughness) * scuff;
          st.mat.metalness = st.baseMetalness * (1 - 0.65 * scuff);
          st.mat.envMapIntensity =
            st.baseEnvIntensity + (0.3 - st.baseEnvIntensity) * scuff;
          const darkFactor = 1 - 0.24 * scuff;
          st.mat.color.setRGB(
            st.baseColor.r * darkFactor,
            st.baseColor.g * darkFactor,
            st.baseColor.b * darkFactor,
          );
          if (st.mat instanceof THREE.MeshPhysicalMaterial) {
            st.mat.clearcoat = st.baseClearcoat * (1 - scuff);
          }
        }
      }

      for (let s = 0; s < wheel.spinTargets.length; s++) {
        wheel.spinTargets[s].rotation.x = finalSpin;
      }
    }

    // 3. Cached procedural vertex crush (zero vertex work when unchanged)
    if (Math.abs(finalCrush - rig.lastCrush) > 1e-4) {
      applyPajeroVertexCrush(rig.snapshot, finalCrush);
      rig.lastCrush = finalCrush;
    }
  }, [rig, driverWindowOpen, finalSteer, finalSpin, finalCrush]);

  const baseHeadlight = lights?.headlights ?? 1;
  const leftFlicker =
    headlightFlicker !== undefined
      ? 0
      : (lights?.leftHeadlightFlicker ?? 1);
  const rightFlicker =
    headlightFlicker !== undefined
      ? clamp(headlightFlicker, 0, 1)
      : (lights?.rightHeadlightFlicker ?? 1);

  const leftHeadlightIntensity = baseHeadlight * leftFlicker;
  const rightHeadlightIntensity = baseHeadlight * rightFlicker;
  const brakeIntensity = lights?.brakeLights ?? 0.35;
  const hazardIntensity =
    hazardOn !== undefined
      ? hazardOn
        ? 1
        : 0
      : clamp(lights?.hazardBlink ?? 0, 0, 1);
  const cabinIntensity = interiorLightIntensity ?? lights?.cabinLight ?? 0;
  // Crisp 6000K modern LED headlights on Pajero
  const headlightColor = lights?.headlightColor ?? '#e8f4ff';
  const brakeColor = lights?.brakeLightColor ?? '#ff1c1c';
  const hazardColor = lights?.hazardColor ?? '#ff8c14';

  // Shift front headlight lenses backward smoothly as the front nose crushes
  const noseCrushZShift = finalCrush * 0.42;

  return (
    <group position={finalPos} rotation={finalRot} frustumCulled={false}>
      <group position={[0, finalHeaveY, 0]} rotation={[finalPitch, 0, finalRoll]} frustumCulled={false}>
        {/* Normalized GLB rotated 180° around Y so raw +Z faces world -Z */}
        <group
          position={spec.offset}
          rotation={spec.rotation}
          scale={spec.scale}
          frustumCulled={false}
        >
          <primitive object={rig.snapshot.scene} />
        </group>

        {/* Practical headlights (forward -Z, recessed cleanly inside lamp housings) */}
        <VehicleHeadlightRig
          leftIntensity={leftHeadlightIntensity}
          rightIntensity={rightHeadlightIntensity}
          leftPos={[-0.66, 0.98, -2.14 + noseCrushZShift]}
          rightPos={[0.66, 0.98, -2.14 + noseCrushZShift]}
          color={headlightColor}
          beamLength={9.5}
          beamRadius={1.5}
          spotDistance={28}
          spotPower={24}
        />

        {/* Practical taillights / brake lights (rear +Z, tucked cleanly inside housings) */}
        <VehicleTaillightRig
          intensity={brakeIntensity}
          leftPos={[-0.64, 0.98, 2.15]}
          rightPos={[0.64, 0.98, 2.15]}
          color={brakeColor}
        />

        {/* Deterministic amber hazard bounce lights (permanently mounted inside housings — zero floating cubes or shader recompiles!) */}
        <group>
          <pointLight
            position={[0, 0.95, 2.38]}
            color={hazardColor}
            intensity={2.4 * hazardIntensity}
            distance={10}
            decay={2}
          />
          <pointLight
            position={[0, 0.95, -2.05 + noseCrushZShift]}
            color={hazardColor}
            intensity={2.0 * hazardIntensity}
            distance={8.5}
            decay={2}
          />
        </group>

        {/* Soft interior cabin glow lighting Si A's raised hand gesture & face evenly without cheek glare */}
        {cabinIntensity > 0.01 && (
          <pointLight
            position={[0.32, 1.24, -0.45]}
            color="#a8dcff"
            intensity={cabinIntensity * 1.45}
            distance={3.0}
            decay={1.6}
          />
        )}

        {driverSlot && <group position={PAJERO_SEATS.driver}>{driverSlot}</group>}
        {passengerSlot && (
          <group position={PAJERO_SEATS.passenger}>{passengerSlot}</group>
        )}
        {children}
      </group>
    </group>
  );
};

/**
 * Ferrari F8 Tributo (-Z forward, Y=0 grounded, scale 0.98).
 * Clears canopy-glass tint to 0.16 so Pacar & Cowo Lain remain crisp in Act 1,
 * with deterministic wheel spin/steer and warm cabin dashboard glow.
 */
export const FerrariVehicle: React.FC<FerrariVehicleProps> = ({
  position,
  rotation,
  transform,
  wheelDistance,
  wheelSpinRad,
  steerAngle,
  suspensionPitch,
  suspensionRoll,
  suspensionHeaveY,
  lights,
  interiorLightIntensity,
  glassOpacity = 0.16,
  driverSlot,
  passengerSlot,
  castShadow = true,
  receiveShadow = true,
  children,
}) => {
  const gltf = useGLTF(MODEL_PATHS.ferrari);
  const spec = MODEL_SPECS.ferrari;

  const rig = useMemo(() => {
    const cloned = cloneSceneSharedGeometry(gltf.scene, {
      cloneMaterials: true,
      castShadow,
      receiveShadow,
    });
    disableEmbeddedLights(cloned);

    const canopyGlassMaterials: THREE.MeshStandardMaterial[] = [];
    cloned.updateMatrixWorld(true);

    cloned.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      if (node.name === 'canopy-glass') {
        forEachMaterial(node.material, (mat) => {
          if (mat instanceof THREE.MeshStandardMaterial) {
            canopyGlassMaterials.push(mat);
          }
        });
      }
    });

    // Hide Ferrari bucket seats (cockpit-interior children[4] & [5]) so Minecraft characters
    // remain unobstructed without seat bolsters clipping their torso or chin.
    const cockpitInterior = cloned.getObjectByName('cockpit-interior');
    if (cockpitInterior) {
      for (const seatIdx of [4, 5]) {
        const seatGroup = cockpitInterior.children[seatIdx];
        if (seatGroup) {
          seatGroup.visible = false;
        }
      }
    }

    // Discover Ferrari root.children[1..4] wheel groups (rotate .children[0], caliper .children[1] fixed)
    const rootNode =
      cloned.children.length === 1 && cloned.children[0].children.length >= 5
        ? cloned.children[0]
        : cloned;

    const wheels: WheelBinding[] = [];
    const wheelGroupSet = new Set<THREE.Object3D>();
    for (let i = 1; i <= 4 && i < rootNode.children.length; i++) {
      const wheelGroup = rootNode.children[i];
      wheelGroupSet.add(wheelGroup);
      const box = computeRootSpaceBox(wheelGroup);
      box.getCenter(_tmpCenter);
      const isFront = _tmpCenter.z > 0;
      const spinTarget = wheelGroup.children[0] ?? wheelGroup;
      wheels.push({
        steerPivot: wheelGroup,
        spinTargets: [spinTarget],
        isFront,
        radius: isFront ? spec.wheelRadii.front : spec.wheelRadii.rear,
      });
    }

    // Separate chassis body (rootNode.children[0]) from the 4 wheel groups so suspension
    // pitch/roll/heave tilts only the sprung body while tires remain planted on Y=0.
    const candidateChassis = rootNode.children[0] ?? null;
    const chassisNode =
      candidateChassis && !wheelGroupSet.has(candidateChassis)
        ? candidateChassis
        : null;
    const baseChassisPosY = chassisNode ? chassisNode.position.y : 0;
    const baseChassisRot = chassisNode
      ? chassisNode.rotation.clone()
      : new THREE.Euler();

    return {
      scene: cloned,
      wheels,
      chassisNode,
      baseChassisPosY,
      baseChassisRot,
      canopyGlassMaterials,
    };
  }, [gltf.scene, castShadow, receiveShadow, spec.wheelRadii.front, spec.wheelRadii.rear]);

  useEffect(() => {
    return () => {
      disposeClonedMaterialsOnly(rig.scene);
    };
  }, [rig]);

  const finalPos: Vec3 = position ?? transform?.position ?? [0, 0, 0];
  const finalRot: Vec3 = rotation ?? transform?.rotation ?? [0, 0, 0];
  const finalSteer = steerAngle ?? transform?.steerAngleRad ?? 0;
  const finalPitch = suspensionPitch ?? transform?.suspensionPitchRad ?? 0;
  const finalRoll = suspensionRoll ?? transform?.suspensionRollRad ?? 0;
  const finalHeaveY = suspensionHeaveY ?? 0;

  useLayoutEffect(() => {
    for (let i = 0; i < rig.canopyGlassMaterials.length; i++) {
      const mat = rig.canopyGlassMaterials[i];
      mat.transparent = true;
      mat.opacity = glassOpacity;
      mat.depthWrite = false;
      mat.roughness = 0.08;
      if (mat instanceof THREE.MeshPhysicalMaterial) {
        mat.clearcoat = 0.25;
      }
      mat.needsUpdate = true;
    }

    if (rig.chassisNode) {
      // Raw GLB is rotated 180° around Y, so negate pitch/roll to match outer world frame
      rig.chassisNode.position.y = rig.baseChassisPosY + finalHeaveY / spec.scale;
      rig.chassisNode.rotation.set(
        rig.baseChassisRot.x - finalPitch,
        rig.baseChassisRot.y,
        rig.baseChassisRot.z - finalRoll,
      );
    }

    for (let i = 0; i < rig.wheels.length; i++) {
      const wheel = rig.wheels[i];
      const spin =
        wheelSpinRad ??
        transform?.wheelSpinRad ??
        (wheelDistance !== undefined ? wheelDistance / wheel.radius : 0);
      wheel.steerPivot.rotation.y = wheel.isFront ? finalSteer : 0;
      for (let s = 0; s < wheel.spinTargets.length; s++) {
        wheel.spinTargets[s].rotation.x = spin;
      }
    }
  }, [
    rig,
    glassOpacity,
    finalSteer,
    finalPitch,
    finalRoll,
    finalHeaveY,
    spec.scale,
    wheelDistance,
    wheelSpinRad,
    transform?.wheelSpinRad,
  ]);

  const headlightIntensity = lights?.headlights ?? 1;
  const brakeIntensity = lights?.brakeLights ?? 0.65;
  const cabinIntensity = interiorLightIntensity ?? lights?.cabinLight ?? 0;
  // Crisp 6000K modern LED headlights on Ferrari F8
  const headlightColor = lights?.headlightColor ?? '#e8f4ff';
  const brakeColor = lights?.brakeLightColor ?? '#ff1414';

  return (
    <group position={finalPos} rotation={finalRot}>
      {/* Un-pitched GLB & contact shadow keep wheels planted firmly at Y=0 */}
      <group
        position={spec.offset}
        rotation={spec.rotation}
        scale={spec.scale}
      >
        <primitive object={rig.scene} />
      </group>

      {/* Grounded contact ambient-occlusion shadow directly beneath Ferrari */}
      <VehicleContactShadow width={2.6} length={5.4} altitudeY={finalPos[1]} />

      {/* Lights, cabin fill, and seated characters pitch/roll/heave with the sprung chassis */}
      <group position={[0, finalHeaveY, 0]} rotation={[finalPitch, 0, finalRoll]}>
        <VehicleHeadlightRig
          leftIntensity={headlightIntensity * (lights?.leftHeadlightFlicker ?? 1)}
          rightIntensity={headlightIntensity * (lights?.rightHeadlightFlicker ?? 1)}
          leftPos={[-0.68, 0.61, -1.9]}
          rightPos={[0.68, 0.61, -1.9]}
          color={headlightColor}
          beamLength={8.5}
          beamRadius={1.3}
          spotDistance={24}
          spotPower={20}
        />

        <VehicleTaillightRig
          intensity={brakeIntensity}
          leftPos={[-0.6, 0.72, 2.12]}
          rightPos={[0.6, 0.72, 2.12]}
          color={brakeColor}
        />

        {/* Warm dashboard/cabin fill lighting Pacar's face & expressions evenly */}
        {cabinIntensity > 0.01 && (
          <pointLight
            position={[-0.12, 0.94, -0.26]}
            color="#ffd4a3"
            intensity={cabinIntensity * 1.65}
            distance={2.8}
            decay={1.6}
          />
        )}

        {driverSlot && <group position={FERRARI_SEATS.driver}>{driverSlot}</group>}
        {passengerSlot && (
          <group position={FERRARI_SEATS.passenger}>{passengerSlot}</group>
        )}
        {children}
      </group>
    </group>
  );
};

const TRUCK_CRUSH_Z_MAX = -0.35;
const TRUCK_CRUSH_Z_MIN = -3.02;
const TRUCK_CRUSH_SPAN = Math.max(0.01, TRUCK_CRUSH_Z_MAX - TRUCK_CRUSH_Z_MIN);

const truckCrushDeltaCache = new WeakMap<DeformableMeshEntry, Float32Array>();

function getOrComputeTruckCrushDeltas(entry: DeformableMeshEntry): Float32Array {
  const existing = truckCrushDeltaCache.get(entry);
  if (existing) return existing;

  const base = entry.basePositions;
  const count = base.length / 3;
  const deltas = new Float32Array(base.length);
  const toRoot = entry.meshToRootMatrix;
  const toMesh = entry.rootToMeshMatrix;

  for (let i = 0; i < count; i++) {
    const i3 = i * 3;
    const bx = base[i3];
    const by = base[i3 + 1];
    const bz = base[i3 + 2];

    _tmpVec.set(bx, by, bz).applyMatrix4(toRoot);
    const rx = _tmpVec.x;
    const ry = _tmpVec.y;
    const rz = _tmpVec.z;

    if (rz >= TRUCK_CRUSH_Z_MAX) continue;

    // Normalized rear depth: 0 at Z=-0.25 (mid cargo bed) -> 1 at Z=-3.02 (rear tailgate/bumper)
    const t = clamp((TRUCK_CRUSH_Z_MAX - rz) / TRUCK_CRUSH_SPAN, 0, 1);
    const tCurve = Math.pow(t, 1.05);

    // Stronger impact bias on rear-right/tailgate corner facing the Pajero wreck
    const sideBias = 0.78 + 0.42 * clamp((rx + 1.25) / 2.5, 0, 1);
    const n1 = fbm3D(rx * 2.2, ry * 2.2, rz * 1.9, 3, 'truck-crush-main');
    const n2 = fbm3D(rx * 4.5 + 3.1, ry * 4.2, rz * 3.8, 2, 'truck-crush-crease');

    // Dramatic rear-end smash: push tailgate & rear bed deeply forward (+Z), cave side walls inward,
    // and twist/buckle the rear cargo rails so the dent is unmistakable even from top-down Act 4
    const dzPush = (1.12 * tCurve * sideBias + 0.24 * t * n1) * (0.8 + 0.2 * Math.abs(n2));
    const dxCave =
      -Math.sign(rx) * 0.48 * tCurve * (0.72 + 0.35 * sideBias) +
      0.16 * tCurve * n2;
    const dyBuckle =
      (ry > 0.85 ? 0.28 : -0.1) * tCurve * (0.35 + 0.65 * n1) +
      (rx > 0 ? 0.14 : -0.08) * tCurve;

    _tmpVec.set(rx + dxCave, Math.max(0.16, ry + dyBuckle), rz + dzPush).applyMatrix4(toMesh);
    deltas[i3] = _tmpVec.x - bx;
    deltas[i3 + 1] = _tmpVec.y - by;
    deltas[i3 + 2] = _tmpVec.z - bz;
  }

  truckCrushDeltaCache.set(entry, deltas);
  return deltas;
}

function applyTruckRearCrush(
  snapshot: DeformableSceneSnapshot,
  crushAmount: number,
): void {
  const c = clamp(crushAmount, 0, 1);
  if (c <= 0.0001) {
    snapshot.restore();
    return;
  }
  for (let m = 0; m < snapshot.deformableMeshes.length; m++) {
    const entry = snapshot.deformableMeshes[m];
    const deltas = getOrComputeTruckCrushDeltas(entry);
    const posAttr = entry.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!posAttr) continue;
    const arr = posAttr.array as Float32Array;
    const base = entry.basePositions;
    for (let i = 0; i < arr.length; i++) {
      arr[i] = base[i] + deltas[i] * c;
    }
    posAttr.needsUpdate = true;
    entry.geometry.computeVertexNormals();
  }
}

/**
 * Mitsubishi Colt Diesel Canter HD 125PS Truk Pengangkut (-Z forward, Y=0 grounded, scale 1.28).
 * Drives high-intensity looming headlights for Act 2-3, deterministic rear cargo-bed vertex crush,
 * and deterministic amber hazard flashers for Act 4.
 */
export const TruckVehicle: React.FC<TruckVehicleProps> = ({
  position,
  rotation,
  transform,
  wheelDistance,
  wheelSpinRad,
  steerAngle,
  suspensionPitch,
  suspensionRoll,
  lights,
  hazardOn,
  crushAmount = 0,
  castShadow = true,
  receiveShadow = true,
  children,
}) => {
  const gltf = useGLTF(MODEL_PATHS.truck);
  const spec = MODEL_SPECS.truck;

  const rig = useMemo(() => {
    const wheelNodeSet = new Set<THREE.Object3D>();
    const snapshot = cloneSceneWithDeformableSnapshot(gltf.scene, {
      cloneMaterials: true,
      castShadow,
      receiveShadow,
      shouldDeform: (mesh) => {
        // Walk up to cloned root and exclude the 4 wheel groups (children[3..6])
        let cur: THREE.Object3D = mesh;
        const chain: THREE.Object3D[] = [cur];
        while (cur.parent) {
          cur = cur.parent;
          chain.push(cur);
        }
        const clonedRoot = chain[chain.length - 1];
        const modelRoot =
          clonedRoot.children.length === 1 &&
          clonedRoot.children[0].children.length >= 7
            ? clonedRoot.children[0]
            : clonedRoot;
        for (let w = 3; w <= 6 && w < modelRoot.children.length; w++) {
          if (chain.includes(modelRoot.children[w])) {
            return false;
          }
        }
        const geo = mesh.geometry;
        if (!geo.boundingBox) geo.computeBoundingBox();
        if (!geo.boundingBox) return false;
        mesh.updateWorldMatrix(true, false);
        const worldBox = geo.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
        return worldBox.min.z < TRUCK_CRUSH_Z_MAX;
      },
    });
    const cloned = snapshot.scene;
    disableEmbeddedLights(cloned);
    cloned.updateMatrixWorld(true);

    const amberMaterials: THREE.MeshStandardMaterial[] = [];
    const brakeMaterials: THREE.MeshStandardMaterial[] = [];
    const headlightMaterials: THREE.MeshStandardMaterial[] = [];
    const seenMats = new Set<THREE.Material>();

    cloned.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      forEachMaterial(node.material, (mat) => {
        if (seenMats.has(mat) || !(mat instanceof THREE.MeshStandardMaterial)) {
          return;
        }
        seenMats.add(mat);
        const e = mat.emissive;
        if (e.r > 0.4 && e.g > 0.08 && e.g < 0.55 && e.b < 0.12) {
          amberMaterials.push(mat);
        } else if (e.r > 0.5 && e.g < 0.12 && e.b < 0.12) {
          brakeMaterials.push(mat);
        } else if (e.r > 0.7 && e.g > 0.65 && e.b > 0.45) {
          headlightMaterials.push(mat);
        }
      });
    });

    // Truck root.children[3..6] are the 4 wheel groups pivoted cleanly at axle centers
    const rootNode =
      cloned.children.length === 1 && cloned.children[0].children.length >= 7
        ? cloned.children[0]
        : cloned;

    const wheels: WheelBinding[] = [];
    for (let i = 3; i <= 6 && i < rootNode.children.length; i++) {
      const wheelGroup = rootNode.children[i];
      wheelNodeSet.add(wheelGroup);
      const box = computeRootSpaceBox(wheelGroup);
      box.getCenter(_tmpCenter);
      wheels.push({
        steerPivot: wheelGroup,
        spinTargets: [wheelGroup.children[0] ?? wheelGroup],
        isFront: _tmpCenter.z > 0,
        radius: spec.wheelRadii.front,
      });
    }

    // Filter out any wheel mesh that slipped in before wheelNodeSet was populated
    const filteredDeformable = snapshot.deformableMeshes.filter((entry) => {
      let cur: THREE.Object3D | null = entry.mesh;
      while (cur) {
        if (wheelNodeSet.has(cur)) return false;
        cur = cur.parent;
      }
      return true;
    });
    const cleanSnapshot: DeformableSceneSnapshot = {
      ...snapshot,
      deformableMeshes: filteredDeformable,
    };

    return {
      snapshot: cleanSnapshot,
      scene: cloned,
      wheels,
      amberMaterials,
      brakeMaterials,
      headlightMaterials,
      lastCrush: 0,
    };
  }, [gltf.scene, castShadow, receiveShadow, spec.wheelRadii.front]);

  useEffect(() => {
    return () => {
      rig.snapshot.dispose();
    };
  }, [rig]);

  const finalPos: Vec3 = position ?? transform?.position ?? [0, 0, 0];
  const finalRot: Vec3 = rotation ?? transform?.rotation ?? [0, 0, 0];
  const finalSteer = steerAngle ?? transform?.steerAngleRad ?? 0;
  const finalPitch = suspensionPitch ?? transform?.suspensionPitchRad ?? 0;
  const finalRoll = suspensionRoll ?? transform?.suspensionRollRad ?? 0;

  const spinFromDist =
    wheelDistance !== undefined ? wheelDistance / spec.wheelRadii.front : undefined;
  const finalSpin = wheelSpinRad ?? transform?.wheelSpinRad ?? spinFromDist ?? 0;

  const headlightIntensity = lights?.headlights ?? 1.2;
  const brakeIntensity = lights?.brakeLights ?? 0.5;
  const hazardIntensity =
    hazardOn !== undefined
      ? hazardOn
        ? 1
        : 0
      : clamp(lights?.hazardBlink ?? 0, 0, 1);

  useLayoutEffect(() => {
    for (let i = 0; i < rig.wheels.length; i++) {
      const wheel = rig.wheels[i];
      wheel.steerPivot.rotation.y = wheel.isFront ? finalSteer : 0;
      for (let s = 0; s < wheel.spinTargets.length; s++) {
        wheel.spinTargets[s].rotation.x = finalSpin;
      }
    }

    for (let i = 0; i < rig.amberMaterials.length; i++) {
      rig.amberMaterials[i].emissiveIntensity =
        hazardIntensity > 0.01 ? 0.35 + 4.5 * hazardIntensity : 0.15;
    }
    for (let i = 0; i < rig.brakeMaterials.length; i++) {
      rig.brakeMaterials[i].emissiveIntensity = 0.25 + 3.2 * brakeIntensity;
    }
    for (let i = 0; i < rig.headlightMaterials.length; i++) {
      rig.headlightMaterials[i].emissiveIntensity = 3.2 * headlightIntensity;
    }

    const targetCrush = clamp(crushAmount, 0, 1);
    if (Math.abs(targetCrush - rig.lastCrush) > 1e-4) {
      applyTruckRearCrush(rig.snapshot, targetCrush);
      rig.lastCrush = targetCrush;
    }
  }, [
    rig,
    finalSteer,
    finalSpin,
    hazardIntensity,
    brakeIntensity,
    headlightIntensity,
    crushAmount,
  ]);

  // Warm 3200K halogen headlights on Canter truck for stark cold-vs-warm contrast at 2:08 crash
  const headlightColor = lights?.headlightColor ?? '#ffcf75';
  const brakeColor = lights?.brakeLightColor ?? '#ff1c1c';
  const hazardColor = lights?.hazardColor ?? '#ff8c14';

  return (
    <group position={finalPos} rotation={finalRot}>
      <group rotation={[finalPitch, 0, finalRoll]}>
        <group
          position={spec.offset}
          rotation={spec.rotation}
          scale={spec.scale}
        >
          <primitive object={rig.scene} />
        </group>

        {/* Grounded contact ambient-occlusion shadow directly beneath Pajero */}
        <VehicleContactShadow width={2.6} length={5.4} altitudeY={finalPos[1]} />

        {/* Bright truck headlights (looming silhouette in Act 2 buildup & Act 3) */}
        <VehicleHeadlightRig
          leftIntensity={headlightIntensity * (lights?.leftHeadlightFlicker ?? 1)}
          rightIntensity={headlightIntensity * (lights?.rightHeadlightFlicker ?? 1)}
          leftPos={[-0.86, 1.15, -3.56]}
          rightPos={[0.86, 1.15, -3.56]}
          color={headlightColor}
          beamLength={12}
          beamRadius={2.0}
          spotDistance={34}
          spotPower={32}
        />

        {/* Rear cargo bed brake lights */}
        <VehicleTaillightRig
          intensity={brakeIntensity}
          leftPos={[-1.08, 0.9, 3.74]}
          rightPos={[1.08, 0.9, 3.74]}
          color={brakeColor}
        />

        {/* Act 4 deterministic amber hazard bounce light (permanently mounted — zero floating cubes or shader recompiles!) */}
        <group>
          <pointLight
            position={[0, 0.92, -3.35]}
            color={hazardColor}
            intensity={2.2 * hazardIntensity}
            distance={10}
            decay={2}
          />
          <pointLight
            position={[0, 0.9, 3.85]}
            color={hazardColor}
            intensity={2.6 * hazardIntensity}
            distance={12}
            decay={2}
          />
        </group>

        {children}
      </group>
    </group>
  );
};
