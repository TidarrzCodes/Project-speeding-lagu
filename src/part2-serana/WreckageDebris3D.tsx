import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { seededRange } from '../jakarta-hari-ini/prng';
import type { Vec3 } from '../jakarta-hari-ini/types';
import { PART2_LAYOUT } from './timelinePart2';

export interface WreckageDebris3DProps {
  readonly pajeroPos?: Vec3;
  readonly pajeroRot?: Vec3;
}

const GLASS_SHARD_COUNT = 140;
const TRIM_DEBRIS_COUNT = 18;

function createWindshieldCrackTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;

  const W = 512;
  const H = 256;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, W, H);

  // Driver-side impact spiderweb center
  const ox = 178;
  const oy = 138;

  // Frosty shattered impact core
  const core = ctx.createRadialGradient(ox, oy, 2, ox, oy, 48);
  core.addColorStop(0, 'rgba(232, 245, 255, 0.92)');
  core.addColorStop(0.45, 'rgba(195, 224, 248, 0.42)');
  core.addColorStop(1, 'rgba(180, 210, 240, 0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(ox, oy, 48, 0, Math.PI * 2);
  ctx.fill();

  const rayCount = 24;
  const rays: { angle: number; pts: [number, number][] }[] = [];

  for (let i = 0; i < rayCount; i++) {
    const baseAngle = (i / rayCount) * Math.PI * 2 + seededRange('ws-ang', -0.1, 0.1, i);
    const maxLen = seededRange('ws-len', 70, 250, i);
    const steps = 7;
    const pts: [number, number][] = [[ox, oy]];
    let cx = ox;
    let cy = oy;
    let angle = baseAngle;

    for (let s = 1; s <= steps; s++) {
      angle += seededRange('ws-jit', -0.16, 0.16, i * 17 + s);
      cx += Math.cos(angle) * (maxLen / steps);
      cy += Math.sin(angle) * (maxLen / steps);
      pts.push([cx, cy]);
    }
    rays.push({ angle: baseAngle, pts });
  }

  for (let i = 0; i < rays.length; i++) {
    const pts = rays[i].pts;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let p = 1; p < pts.length; p++) {
      ctx.lineTo(pts[p][0], pts[p][1]);
    }
    ctx.strokeStyle = 'rgba(225, 242, 255, 0.78)';
    ctx.lineWidth = seededRange('ws-w', 1.0, 2.2, i);
    ctx.stroke();
  }

  // Concentric spiderweb rings
  const ringRadii = [22, 46, 78, 118, 165];
  for (let rIdx = 0; rIdx < ringRadii.length; rIdx++) {
    const rad = ringRadii[rIdx];
    for (let i = 0; i < rayCount; i++) {
      if (seededRange('ws-skip', 0, 1, rIdx * 41 + i) < 0.22) continue;
      const a0 = rays[i].angle;
      const a1 = rays[(i + 1) % rayCount].angle;
      const r0 = rad * seededRange('ws-r0', 0.88, 1.12, rIdx * 53 + i);
      const r1 = rad * seededRange('ws-r1', 0.88, 1.12, rIdx * 53 + i + 1);
      ctx.beginPath();
      ctx.moveTo(ox + Math.cos(a0) * r0, oy + Math.sin(a0) * r0);
      ctx.lineTo(ox + Math.cos(a1) * r1, oy + Math.sin(a1) * r1);
      ctx.strokeStyle = `rgba(210, 234, 255, ${Math.max(0.2, 0.68 - rIdx * 0.1).toFixed(2)})`;
      ctx.lineWidth = Math.max(0.8, 1.6 - rIdx * 0.2);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Deterministic shattered glass shards (`InstancedMesh`), broken bumper trim
 * fragments, and a cracked-windshield spiderweb plane aligned to the wrecked Pajero.
 */
export const WreckageDebris3D: React.FC<WreckageDebris3DProps> = ({
  pajeroPos = PART2_LAYOUT.pajeroPos,
  pajeroRot = PART2_LAYOUT.pajeroRot,
}) => {
  const glassMeshRef = useRef<THREE.InstancedMesh>(null);
  const trimMeshRef = useRef<THREE.InstancedMesh>(null);

  const windshieldCrackTex = useMemo(() => createWindshieldCrackTexture(), []);

  const shardGeo = useMemo(() => {
    const geo = new THREE.OctahedronGeometry(0.036, 0);
    geo.scale(1.35, 0.16, 0.85);
    return geo;
  }, []);

  const trimGeo = useMemo(() => {
    const geo = new THREE.BoxGeometry(0.14, 0.022, 0.09);
    return geo;
  }, []);

  useEffect(() => {
    return () => {
      windshieldCrackTex?.dispose();
      shardGeo.dispose();
      trimGeo.dispose();
    };
  }, [windshieldCrackTex, shardGeo, trimGeo]);

  // Populate deterministic world-space shattered glass & bumper trim matrices around Pajero
  useLayoutEffect(() => {
    const dummy = new THREE.Object3D();
    const cosY = Math.cos(pajeroRot[1]);
    const sinY = Math.sin(pajeroRot[1]);

    const toWorld = (lx: number, lz: number): [number, number] => [
      pajeroPos[0] + lx * cosY + lz * sinY,
      pajeroPos[2] - lx * sinY + lz * cosY,
    ];

    if (glassMeshRef.current) {
      for (let i = 0; i < GLASS_SHARD_COUNT; i++) {
        // Cluster 65% around crushed front bumper (-Z), 35% along driver side (-X/+Z)
        const isFrontCluster = i < Math.floor(GLASS_SHARD_COUNT * 0.65);
        const lx = isFrontCluster
          ? seededRange('shard-fx', -1.85, 1.85, i)
          : seededRange('shard-sx', -2.35, -0.45, i);
        const lz = isFrontCluster
          ? seededRange('shard-fz', -3.65, -1.55, i)
          : seededRange('shard-sz', -1.6, 2.85, i);

        const [wx, wz] = toWorld(lx, lz);
        const s = seededRange('shard-s', 0.35, 1.55, i);

        dummy.position.set(wx, 0.008 + seededRange('shard-y', 0, 0.008, i), wz);
        dummy.rotation.set(
          seededRange('shard-rx', -0.22, 0.22, i),
          seededRange('shard-ry', 0, Math.PI * 2, i),
          seededRange('shard-rz', -0.22, 0.22, i),
        );
        dummy.scale.set(
          s * seededRange('shard-sx2', 0.7, 1.45, i),
          s,
          s * seededRange('shard-sz2', 0.7, 1.45, i),
        );
        dummy.updateMatrix();
        glassMeshRef.current.setMatrixAt(i, dummy.matrix);
      }
      glassMeshRef.current.instanceMatrix.needsUpdate = true;
    }

    if (trimMeshRef.current) {
      for (let i = 0; i < TRIM_DEBRIS_COUNT; i++) {
        const lx = seededRange('trim-x', -1.65, 1.65, i);
        const lz = seededRange('trim-z', -3.45, -1.75, i);
        const [wx, wz] = toWorld(lx, lz);
        const s = seededRange('trim-s', 0.55, 1.5, i);

        dummy.position.set(wx, 0.014, wz);
        dummy.rotation.set(
          seededRange('trim-rx', -0.18, 0.18, i),
          seededRange('trim-ry', 0, Math.PI * 2, i),
          seededRange('trim-rz', -0.18, 0.18, i),
        );
        dummy.scale.set(s, s * 0.85, s * seededRange('trim-sz', 0.6, 1.35, i));
        dummy.updateMatrix();
        trimMeshRef.current.setMatrixAt(i, dummy.matrix);
      }
      trimMeshRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [pajeroPos, pajeroRot]);

  return (
    <group>
      {/* Scattered wet shattered glass shards catching hazard & moonlight glints */}
      <instancedMesh
        ref={glassMeshRef}
        args={[shardGeo, undefined, GLASS_SHARD_COUNT]}
        frustumCulled={false}
      >
        <meshPhysicalMaterial
          color="#cfe8ff"
          roughness={0.07}
          metalness={0.22}
          clearcoat={1.0}
          clearcoatRoughness={0.05}
          reflectivity={1.0}
          transparent
          opacity={0.82}
        />
      </instancedMesh>

      {/* Dark broken bumper / grille plastic trim debris */}
      <instancedMesh
        ref={trimMeshRef}
        args={[trimGeo, undefined, TRIM_DEBRIS_COUNT]}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        <meshStandardMaterial
          color="#16191f"
          roughness={0.58}
          metalness={0.25}
        />
      </instancedMesh>

      {/* Cracked-windshield spiderweb plane aligned to Pajero's front glass (-Z forward) */}
      <group position={pajeroPos} rotation={pajeroRot}>
        <mesh position={[0, 1.44, -0.88]} rotation={[0.64, 0, 0]}>
          <planeGeometry args={[1.48, 0.72]} />
          <meshPhysicalMaterial
            color="#d8eeff"
            map={windshieldCrackTex ?? undefined}
            alphaMap={windshieldCrackTex ?? undefined}
            roughness={0.18}
            metalness={0.15}
            clearcoat={0.9}
            transparent
            opacity={0.76}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      </group>
    </group>
  );
};
