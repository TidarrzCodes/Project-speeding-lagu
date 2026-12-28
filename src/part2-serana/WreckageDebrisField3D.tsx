import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { seededRandom, seededRange, seededSigned } from '../jakarta-hari-ini/prng';
import type { Vec3 } from '../jakarta-hari-ini/types';
import { PART2_WORLD } from './timelinePart2';

const GLASS_SPLINTER_COUNT = 280;
const LENS_SHARD_COUNT = 72;
const METAL_PANEL_COUNT = 22;

/** Returns true if (x, z) intrudes into Si A & Cracked Smartphone clear-sightline zone. */
function isInsidePhoneSightlineZone(x: number, z: number): boolean {
  return x > -2.75 && x < -0.75 && z > 1.85 && z < 3.15;
}

/** Angular 3D prism geometry for shattered automotive tempered glass splinters. */
function createGlassPrismGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const v = new Float32Array([
    0.0, 0.009, 0.055, -0.038, 0.009, -0.032, 0.044, 0.009, -0.02,
    0.0, -0.001, 0.055, 0.044, -0.001, -0.02, -0.038, -0.001, -0.032,
    0.0, 0.009, 0.055, 0.0, -0.001, 0.055, -0.038, -0.001, -0.032,
    0.0, 0.009, 0.055, -0.038, -0.001, -0.032, -0.038, 0.009, -0.032,
    0.0, 0.009, 0.055, 0.044, 0.009, -0.02, 0.044, -0.001, -0.02,
    0.0, 0.009, 0.055, 0.044, -0.001, -0.02, 0.0, -0.001, 0.055,
    -0.038, 0.009, -0.032, -0.038, -0.001, -0.032, 0.044, -0.001, -0.02,
    -0.038, 0.009, -0.032, 0.044, -0.001, -0.02, 0.044, 0.009, -0.02,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(v, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Curved & buckled sheet-metal geometry representing torn Pajero fender/hood/bumper panels. */
function createTornPanelGeometry(): THREE.BufferGeometry {
  const segX = 5;
  const segZ = 3;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let iz = 0; iz <= segZ; iz++) {
    const vz = iz / segZ - 0.5;
    for (let ix = 0; ix <= segX; ix++) {
      const vx = ix / segX - 0.5;
      // Buckled crease wave so each panel reads like bent crash metal rather than a flat box
      const crease =
        Math.sin(vx * Math.PI * 1.8) * 0.045 +
        Math.cos(vz * Math.PI * 1.3) * 0.022;
      // Jagged sheared ends
      const shearZ = vz * (0.34 + 0.12 * Math.sin(vx * 5.0));
      positions.push(vx * 0.52, Math.max(0.004, crease + 0.022), shearZ);
    }
  }
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * (segX + 1) + ix;
      const b = a + 1;
      const c = a + (segX + 1);
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export const WreckageDebrisField3D: React.FC = React.memo(() => {
  const glassRef = useRef<THREE.InstancedMesh>(null);
  const lensRef = useRef<THREE.InstancedMesh>(null);
  const panelRef = useRef<THREE.InstancedMesh>(null);

  const [px, , pz] = PART2_WORLD.pajeroPos;

  const res = useMemo(() => {
    const glassGeo = createGlassPrismGeometry();
    const panelGeo = createTornPanelGeometry();
    const lensGeo = new THREE.BoxGeometry(0.055, 0.016, 0.042);

    // Glistening wet tempered glass splinters (strictly clamped emissive <= 0.35 to prevent Bloom NaN)
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#dceeff',
      emissive: '#3d6999',
      emissiveIntensity: 0.32,
      roughness: 0.05,
      metalness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.8,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
    });

    // Shattered taillight ruby-red, amber turn-signal, and clear headlamp polycarbonate shards
    const lensMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      emissive: '#381212',
      emissiveIntensity: 0.45,
      roughness: 0.12,
      metalness: 0.22,
    });

    // Glossy wet-black Pajero sheet metal, silver chrome trim & scuffed yellow truck paint fragments
    const panelMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.24,
      metalness: 0.68,
      envMapIntensity: 1.45,
      side: THREE.DoubleSide,
    });

    // Deterministic scatter coordinates clustered around Pajero front impact, flanks, and rear
    const glassTransforms: { x: number; z: number; rotY: number; rotX: number; sx: number; sz: number }[] = [];
    let seedIdx = 0;
    while (glassTransforms.length < GLASS_SPLINTER_COUNT && seedIdx < 900) {
      seedIdx++;
      const cluster = seedIdx % 5;
      let gx: number;
      let gz: number;
      if (cluster <= 2) {
        // Dense windshield & headlight shatter fan around front-right / front-left nose
        const r = seededRange('p2-gl-r', 0.55, 3.85, seedIdx);
        const ang = seededRange('p2-gl-a', -Math.PI * 0.95, Math.PI * 0.95, seedIdx);
        gx = px + Math.sin(ang) * r * 0.92 + 0.25;
        gz = pz - 1.55 - Math.cos(ang) * r * 0.72;
      } else if (cluster === 3) {
        // Right flank beneath camera low-angle glide (X = -0.5 .. +1.15, Z = -3.8 .. +3.2)
        gx = px + seededRange('p2-gl-rx', 0.95, 2.85, seedIdx);
        gz = pz + seededRange('p2-gl-rz', -2.4, 4.8, seedIdx);
      } else {
        // Rear window & taillight scatter behind Pajero
        gx = px + seededRange('p2-gl-bx', -1.45, 2.15, seedIdx);
        gz = pz + seededRange('p2-gl-bz', 1.85, 4.9, seedIdx);
      }

      if (isInsidePhoneSightlineZone(gx, gz)) continue;

      glassTransforms.push({
        x: gx,
        z: gz,
        rotY: seededRange('p2-gl-ry', 0, Math.PI * 2, seedIdx),
        rotX: seededSigned('p2-gl-rx2', seedIdx) * 0.08,
        sx: seededRange('p2-gl-sx', 0.65, 1.95, seedIdx),
        sz: seededRange('p2-gl-sz', 0.65, 2.1, seedIdx),
      });
    }

    const lensTransforms: {
      x: number;
      z: number;
      rotY: number;
      scale: number;
      kind: 'red' | 'amber' | 'clear';
    }[] = [];
    let lSeed = 0;
    while (lensTransforms.length < LENS_SHARD_COUNT && lSeed < 300) {
      lSeed++;
      const isRear = lSeed % 3 === 0;
      const lx = isRear
        ? px + seededRange('p2-ln-rx', -1.1, 1.85, lSeed)
        : px + seededRange('p2-ln-fx', -1.65, 2.25, lSeed);
      const lz = isRear
        ? pz + seededRange('p2-ln-rz', 2.05, 4.45, lSeed)
        : pz + seededRange('p2-ln-fz', -3.65, -1.35, lSeed);

      if (isInsidePhoneSightlineZone(lx, lz)) continue;

      const rnd = seededRandom('p2-ln-k', lSeed);
      const kind: 'red' | 'amber' | 'clear' = isRear
        ? rnd < 0.72
          ? 'red'
          : 'amber'
        : rnd < 0.38
          ? 'amber'
          : 'clear';

      lensTransforms.push({
        x: lx,
        z: lz,
        rotY: seededRange('p2-ln-ry', 0, Math.PI * 2, lSeed),
        scale: seededRange('p2-ln-sc', 0.75, 1.85, lSeed),
        kind,
      });
    }

    const panelTransforms: {
      x: number;
      z: number;
      rotY: number;
      rotZ: number;
      sx: number;
      sz: number;
      palette: 'pajeroBlack' | 'chrome' | 'truckYellow';
    }[] = [];
    let pSeed = 0;
    while (panelTransforms.length < METAL_PANEL_COUNT && pSeed < 120) {
      pSeed++;
      const pxWorld = px + seededRange('p2-pn-x', -2.35, 2.45, pSeed);
      const pzWorld = pz + seededRange('p2-pn-z', -4.2, 3.6, pSeed);
      // Keep out of Pajero footprint interior and phone sightline zone
      if (
        (pxWorld > px - 0.95 && pxWorld < px + 0.95 && pzWorld > pz - 2.1 && pzWorld < pz + 2.1) ||
        isInsidePhoneSightlineZone(pxWorld, pzWorld)
      ) {
        continue;
      }
      const palette: 'pajeroBlack' | 'chrome' | 'truckYellow' =
        pSeed % 6 === 0
          ? 'truckYellow'
          : pSeed % 4 === 0
            ? 'chrome'
            : 'pajeroBlack';
      panelTransforms.push({
        x: pxWorld,
        z: pzWorld,
        rotY: seededRange('p2-pn-ry', 0, Math.PI * 2, pSeed),
        rotZ: seededSigned('p2-pn-rz', pSeed) * 0.16,
        sx: seededRange('p2-pn-sx', 0.65, 1.55, pSeed),
        sz: seededRange('p2-pn-sz', 0.65, 1.5, pSeed),
        palette,
      });
    }

    return {
      glassGeo,
      panelGeo,
      lensGeo,
      glassMat,
      lensMat,
      panelMat,
      glassTransforms,
      lensTransforms,
      panelTransforms,
    };
  }, [px, pz]);

  useEffect(() => {
    return () => {
      res.glassGeo.dispose();
      res.panelGeo.dispose();
      res.lensGeo.dispose();
      res.glassMat.dispose();
      res.lensMat.dispose();
      res.panelMat.dispose();
    };
  }, [res]);

  useLayoutEffect(() => {
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    if (glassRef.current) {
      glassRef.current.count = res.glassTransforms.length;
      for (let i = 0; i < res.glassTransforms.length; i++) {
        const g = res.glassTransforms[i];
        dummy.position.set(g.x, 0.008, g.z);
        dummy.rotation.set(g.rotX, g.rotY, 0);
        dummy.scale.set(g.sx, 1, g.sz);
        dummy.updateMatrix();
        glassRef.current.setMatrixAt(i, dummy.matrix);
      }
      glassRef.current.instanceMatrix.needsUpdate = true;
    }

    if (lensRef.current) {
      lensRef.current.count = res.lensTransforms.length;
      for (let i = 0; i < res.lensTransforms.length; i++) {
        const l = res.lensTransforms[i];
        dummy.position.set(l.x, 0.011, l.z);
        dummy.rotation.set(0.05, l.rotY, -0.04);
        dummy.scale.set(l.scale, 1, l.scale);
        dummy.updateMatrix();
        lensRef.current.setMatrixAt(i, dummy.matrix);

        if (l.kind === 'red') {
          color.set('#d91c24');
        } else if (l.kind === 'amber') {
          color.set('#eb8c1c');
        } else {
          color.set('#cfe4ff');
        }
        lensRef.current.setColorAt(i, color);
      }
      lensRef.current.instanceMatrix.needsUpdate = true;
      if (lensRef.current.instanceColor) {
        lensRef.current.instanceColor.needsUpdate = true;
      }
    }

    if (panelRef.current) {
      panelRef.current.count = res.panelTransforms.length;
      for (let i = 0; i < res.panelTransforms.length; i++) {
        const p = res.panelTransforms[i];
        dummy.position.set(p.x, 0.016, p.z);
        dummy.rotation.set(0, p.rotY, p.rotZ);
        dummy.scale.set(p.sx, 1, p.sz);
        dummy.updateMatrix();
        panelRef.current.setMatrixAt(i, dummy.matrix);

        if (p.palette === 'truckYellow') {
          color.set('#c7961e');
        } else if (p.palette === 'chrome') {
          color.set('#aeb8c7');
        } else {
          color.set('#141922');
        }
        panelRef.current.setColorAt(i, color);
      }
      panelRef.current.instanceMatrix.needsUpdate = true;
      if (panelRef.current.instanceColor) {
        panelRef.current.instanceColor.needsUpdate = true;
      }
    }
  }, [res]);

  return (
    <group name="part2-wreckage-debris-field" frustumCulled={false}>
      {/* 1. Shattered glistening tempered windshield & door glass splinters */}
      <instancedMesh
        ref={glassRef}
        args={[res.glassGeo, res.glassMat, GLASS_SPLINTER_COUNT]}
        frustumCulled={false}
      />

      {/* 2. Broken ruby-red taillight, amber blinker & clear headlamp lens fragments */}
      <instancedMesh
        ref={lensRef}
        args={[res.lensGeo, res.lensMat, LENS_SHARD_COUNT]}
        frustumCulled={false}
      />

      {/* 3. Torn & buckled sheet-metal body panels, chrome trim & yellow truck paint splinters */}
      <instancedMesh
        ref={panelRef}
        args={[res.panelGeo, res.panelMat, METAL_PANEL_COUNT]}
        frustumCulled={false}
      />

      {/* 4. Hero foreground detached Pajero front bumper fascia & twisted chrome grille assembly */}
      <group
        position={[px + 0.95, 0.075, pz - 2.55]}
        rotation={[0.11, -0.58, -0.14]}
        frustumCulled={false}
      >
        {/* Main torn black bumper skin */}
        <mesh castShadow receiveShadow frustumCulled={false}>
          <boxGeometry args={[1.48, 0.16, 0.34]} />
          <meshStandardMaterial color="#12161f" roughness={0.26} metalness={0.55} />
        </mesh>
        {/* Chrome Dynamic-Shield style bent trim bar */}
        <mesh position={[0.22, 0.03, -0.17]} rotation={[0, 0.08, 0.18]} frustumCulled={false}>
          <boxGeometry args={[0.92, 0.045, 0.04]} />
          <meshStandardMaterial color="#c4cedb" roughness={0.14} metalness={0.88} />
        </mesh>
        {/* Cracked fog-lamp bezel housing */}
        <mesh position={[0.58, -0.01, -0.16]} frustumCulled={false}>
          <boxGeometry args={[0.22, 0.11, 0.06]} />
          <meshStandardMaterial color="#0b0e14" roughness={0.45} metalness={0.3} />
        </mesh>
      </group>

      {/* 5. Hero detached broken side-mirror & door trim lying along Segment 1 low-angle camera path */}
      <group
        position={[px + 1.58, 0.048, pz + 0.45]}
        rotation={[0.22, 0.95, -0.28]}
        frustumCulled={false}
      >
        <mesh castShadow receiveShadow frustumCulled={false}>
          <boxGeometry args={[0.22, 0.09, 0.15]} />
          <meshStandardMaterial color="#141922" roughness={0.24} metalness={0.58} />
        </mesh>
        <mesh position={[0, 0.047, 0]} rotation={[-Math.PI / 2, 0, 0]} frustumCulled={false}>
          <planeGeometry args={[0.18, 0.11]} />
          <meshStandardMaterial color="#a8c2e0" roughness={0.05} metalness={0.92} />
        </mesh>
      </group>

      {/* 6. Torn crumpled hood/fender corner panel near right front wheel */}
      <group
        position={[px + 1.42, 0.055, pz - 1.05]}
        rotation={[-0.08, 0.44, 0.16]}
        frustumCulled={false}
      >
        <mesh castShadow receiveShadow frustumCulled={false}>
          <boxGeometry args={[0.78, 0.032, 0.48]} />
          <meshStandardMaterial color="#151a24" roughness={0.22} metalness={0.65} />
        </mesh>
      </group>

      {/* 7. Torn tire rubber shreds, skid/scrape fragments & micro shards around crushed front-right & front-left wheels */}
      <group name="part2-wheel-contact-debris" frustumCulled={false}>
        {[
          { x: px + 1.24, y: 0.012, z: pz - 1.22, ry: 0.42, sx: 0.24, sy: 0.024, sz: 0.08, c: '#111317', r: 0.92 },
          { x: px + 1.38, y: 0.01, z: pz - 1.04, ry: -0.65, sx: 0.18, sy: 0.018, sz: 0.06, c: '#16181d', r: 0.9 },
          { x: px + 1.12, y: 0.011, z: pz - 1.56, ry: 1.12, sx: 0.28, sy: 0.02, sz: 0.07, c: '#0f1115', r: 0.94 },
          { x: px + 1.48, y: 0.008, z: pz - 1.36, ry: 0.22, sx: 0.14, sy: 0.015, sz: 0.05, c: '#1c2028', r: 0.85 },
          { x: px + 1.06, y: 0.009, z: pz - 0.88, ry: -1.1, sx: 0.16, sy: 0.016, sz: 0.06, c: '#13161b', r: 0.92 },
          { x: px + 1.28, y: 0.008, z: pz - 1.42, ry: 0.78, sx: 0.11, sy: 0.012, sz: 0.09, c: '#7a8494', r: 0.52 },
          { x: px - 0.62, y: 0.011, z: pz - 1.58, ry: -0.38, sx: 0.22, sy: 0.02, sz: 0.07, c: '#111317', r: 0.93 },
          { x: px - 0.78, y: 0.01, z: pz - 1.32, ry: 0.85, sx: 0.17, sy: 0.016, sz: 0.055, c: '#15181e', r: 0.9 },
          { x: px + 0.98, y: 0.01, z: pz + 1.12, ry: 0.35, sx: 0.16, sy: 0.016, sz: 0.055, c: '#12151a', r: 0.92 },
        ].map((sh, idx) => (
          <mesh
            key={`tire-shred-${idx}`}
            position={[sh.x, sh.y, sh.z]}
            rotation={[0.04 * (idx % 3 - 1), sh.ry, 0.05 * (idx % 2 === 0 ? 1 : -1)]}
            castShadow
            receiveShadow
            frustumCulled={false}
          >
            <boxGeometry args={[sh.sx, sh.sy, sh.sz]} />
            <meshStandardMaterial color={sh.c} roughness={sh.r} metalness={0.12} />
          </mesh>
        ))}

        {/* Small dull dark asphalt scuff/rubber streak directly under the crushed front-right wheel */}
        <mesh
          position={[px + 1.18, 0.0045, pz - 1.26]}
          rotation={[-Math.PI / 2, 0, -0.32]}
          frustumCulled={false}
        >
          <planeGeometry args={[0.58, 1.35]} />
          <meshStandardMaterial
            color="#0b0d11"
            roughness={0.88}
            metalness={0.04}
            transparent
            opacity={0.76}
          />
        </mesh>
      </group>
    </group>
  );
});

WreckageDebrisField3D.displayName = 'WreckageDebrisField3D';
