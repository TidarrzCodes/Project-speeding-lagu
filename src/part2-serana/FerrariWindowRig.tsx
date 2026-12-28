import React, { useEffect, useLayoutEffect, useMemo } from 'react';
import { useGLTF } from '@react-three/drei';
import { Easing, interpolate, useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import { MODEL_PATHS, MODEL_SPECS } from '../jakarta-hari-ini/assets';
import { MinecraftCharacter } from '../jakarta-hari-ini/MinecraftCharacter';
import type { Vec3 } from '../jakarta-hari-ini/types';
import { FERRARI_SEATS } from '../jakarta-hari-ini/Vehicles';
import { VolumetricCone } from '../jakarta-hari-ini/VolumetricCone';
import { TireWaterSpray3Layer } from '../jakarta-hari-ini/WaterSplashFX';
import { evaluateFerrariZ } from './OneTakeCameraRig';
import { PART2_CUES, PART2_WORLD } from './timelinePart2';

export interface FerrariWindowRigProps {
  readonly splashDensity?: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

const SLIDING_WINDOW_VERT = /* glsl */ `
  uniform float uSlideDown;
  varying float vWorldRawY;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vec3 displaced = position;
    displaced.y -= uSlideDown;
    vWorldRawY = displaced.y;

    vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const SLIDING_WINDOW_FRAG = /* glsl */ `
  uniform float uTopEdgeY;
  varying float vWorldRawY;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    // Discard glass smoothly once rolled down inside the door beltline sill (y_raw = 0.825)
    if (vWorldRawY < 0.825) discard;

    vec3 N = normalize(vNormalView);
    vec3 V = normalize(vViewPos);
    float fresnel = pow(clamp(1.0 - abs(dot(N, V)), 0.0, 1.0), 2.0);

    // Subtle polished glass top bevel highlight descending visibly as window opens
    float topBevel = smoothstep(0.018, 0.0, abs(vWorldRawY - uTopEdgeY));
    vec3 tint = mix(vec3(0.03, 0.05, 0.09), vec3(0.45, 0.62, 0.84), fresnel * 0.65);
    tint += vec3(0.52, 0.68, 0.88) * topBevel * 0.55;

    float alpha = clamp(0.42 + fresnel * 0.34 + topBevel * 0.35, 0.0, 0.86);
    gl_FragColor = vec4(tint, alpha);
  }
`;

/**
 * Splits `canopy-glass` BufferGeometry into:
 * 1. `fixedGeo`: windshield, rear glass, roof strip & opposite right door window
 * 2. `leftWindowGeo`: the exact passenger-side (raw +X = world -X) door glass triangles
 *    between A-pillar, B-pillar, roof rail & door beltline so it rolls down physically!
 */
function partitionCanopyGlass(sourceGeo: THREE.BufferGeometry): {
  readonly fixedGeo: THREE.BufferGeometry;
  readonly leftWindowGeo: THREE.BufferGeometry;
  readonly maxWindowRawY: number;
} {
  const posAttr = sourceGeo.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = sourceGeo.getAttribute('normal') as THREE.BufferAttribute;
  const idxAttr = sourceGeo.getIndex();

  const fixedIndices: number[] = [];
  const windowIndices: number[] = [];
  let maxWindowRawY = 1.13;

  const triCount = idxAttr ? idxAttr.count / 3 : posAttr.count / 3;
  const getIdx = (k: number) => (idxAttr ? idxAttr.getX(k) : k);

  for (let t = 0; t < triCount; t++) {
    const a = getIdx(t * 3);
    const b = getIdx(t * 3 + 1);
    const c = getIdx(t * 3 + 2);

    const cx = (posAttr.getX(a) + posAttr.getX(b) + posAttr.getX(c)) / 3;
    const cy = (posAttr.getY(a) + posAttr.getY(b) + posAttr.getY(c)) / 3;
    const cz = (posAttr.getZ(a) + posAttr.getZ(b) + posAttr.getZ(c)) / 3;
    const nx = normAttr
      ? (normAttr.getX(a) + normAttr.getX(b) + normAttr.getX(c)) / 3
      : 0;

    // A-pillar slope in raw Ferrari +Z-forward coordinates: (y=1.14, z=0.19) -> (y=0.82, z=0.86)
    const zFrontLimit = 0.19 + Math.max(0, (1.145 - cy) / 0.325) * 0.67;
    const isLeftSideWindow =
      cx > 0.52 &&
      cz > -0.375 &&
      cz < zFrontLimit &&
      cy > 0.805 &&
      cy < 1.148 &&
      Math.abs(nx) > 0.42;

    if (isLeftSideWindow) {
      windowIndices.push(a, b, c);
      maxWindowRawY = Math.max(
        maxWindowRawY,
        posAttr.getY(a),
        posAttr.getY(b),
        posAttr.getY(c),
      );
    } else {
      fixedIndices.push(a, b, c);
    }
  }

  const fixedGeo = sourceGeo.clone();
  fixedGeo.setIndex(fixedIndices);

  const leftWindowGeo = sourceGeo.clone();
  leftWindowGeo.setIndex(windowIndices);

  return { fixedGeo, leftWindowGeo, maxWindowRawY };
}

export const FerrariWindowRig: React.FC<FerrariWindowRigProps> = ({
  splashDensity = 1,
}) => {
  const frame = useCurrentFrame();
  const gltf = useGLTF(MODEL_PATHS.ferrari);
  const spec = MODEL_SPECS.ferrari;

  const rig = useMemo(() => {
    const cloned = gltf.scene.clone(true);

    interface PartitionedGeos {
      readonly fixedGeo: THREE.BufferGeometry;
      readonly leftWindowGeo: THREE.BufferGeometry;
      readonly maxWindowRawY: number;
    }

    const clonedMaterials: THREE.Material[] = [];
    let slidingWindowMat = null as THREE.ShaderMaterial | null;
    let partitionedGeos = null as PartitionedGeos | null;

    cloned.traverse((node) => {
      node.frustumCulled = false;
      if (node instanceof THREE.Light) {
        node.visible = false;
      }
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = true;
      node.receiveShadow = true;

      if (Array.isArray(node.material)) {
        node.material = node.material.map((m) => {
          const cm = m.clone();
          clonedMaterials.push(cm);
          return cm;
        });
      } else if (node.material) {
        const cm = node.material.clone();
        clonedMaterials.push(cm);
        node.material = cm;
      }

      if (node.name === 'canopy-glass' && !partitionedGeos) {
        partitionedGeos = partitionCanopyGlass(node.geometry);
        node.geometry = partitionedGeos.fixedGeo;
        if (node.material instanceof THREE.MeshStandardMaterial) {
          node.material.transparent = true;
          node.material.opacity = 0.34;
          node.material.depthWrite = false;
          node.material.roughness = 0.08;
        }

        slidingWindowMat = new THREE.ShaderMaterial({
          vertexShader: SLIDING_WINDOW_VERT,
          fragmentShader: SLIDING_WINDOW_FRAG,
          uniforms: {
            uSlideDown: { value: 0 },
            uTopEdgeY: { value: partitionedGeos.maxWindowRawY },
          },
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
        });

        const slidingMesh = new THREE.Mesh(
          partitionedGeos.leftWindowGeo,
          slidingWindowMat,
        );
        slidingMesh.name = 'ferrari-sliding-left-window';
        slidingMesh.frustumCulled = false;
        node.parent?.add(slidingMesh);
      }
    });

    // Hide bucket seats (cockpit-interior children[4] & [5]) so Minecraft characters sit cleanly without clipping
    const cockpitInterior = cloned.getObjectByName('cockpit-interior');
    if (cockpitInterior) {
      for (const seatIdx of [4, 5]) {
        if (cockpitInterior.children[seatIdx]) {
          cockpitInterior.children[seatIdx].visible = false;
        }
      }
    }

    const rootNode =
      cloned.children.length === 1 && cloned.children[0].children.length >= 5
        ? cloned.children[0]
        : cloned;

    const wheelSpinTargets: { target: THREE.Object3D; radius: number }[] = [];
    const wheelGroupSet = new Set<THREE.Object3D>();
    for (let i = 1; i <= 4 && i < rootNode.children.length; i++) {
      const wg = rootNode.children[i];
      wheelGroupSet.add(wg);
      const isFront = i <= 2;
      wheelSpinTargets.push({
        target: wg.children[0] ?? wg,
        radius: isFront ? spec.wheelRadii.front : spec.wheelRadii.rear,
      });
    }

    const chassisNode =
      rootNode.children[0] && !wheelGroupSet.has(rootNode.children[0])
        ? rootNode.children[0]
        : null;
    const baseChassisPosY = chassisNode ? chassisNode.position.y : 0;
    const baseChassisRot = chassisNode
      ? chassisNode.rotation.clone()
      : new THREE.Euler();

    return {
      scene: cloned,
      clonedMaterials,
      slidingWindowMat,
      partitionedGeos,
      wheelSpinTargets,
      chassisNode,
      baseChassisPosY,
      baseChassisRot,
    };
  }, [gltf.scene, spec.wheelRadii.front, spec.wheelRadii.rear]);

  useEffect(() => {
    return () => {
      for (const m of rig.clonedMaterials) m.dispose();
      rig.slidingWindowMat?.dispose();
      rig.partitionedGeos?.fixedGeo.dispose();
      rig.partitionedGeos?.leftWindowGeo.dispose();
    };
  }, [rig]);

  // Evaluate deterministic Ferrari world Z, cumulative distance traveled, window slide, and suspension dynamics
  // Mounted continuously from frame 0 (pre-parked far up +Z highway) to frame 3600 (far down -Z highway) — ZERO pop-in!
  const ferrariZ = evaluateFerrariZ(frame);
  const distanceTraveled = Math.max(0, PART2_WORLD.ferrariPreParkZ - ferrariZ);

  // Smooth window roll-down (16.0s .. 18.0s): rolls completely down into door sill (0.34m travel)
  const windowOpenProgress = interpolate(
    frame,
    [PART2_CUES.ferrariWindowOpenStartFrame, PART2_CUES.ferrariWindowOpenEndFrame],
    [0, 1],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.inOut(Easing.cubic),
    },
  );

  // Braking nose-dive (+pitch) during arrival (frames 850..990) & aggressive acceleration squat (-pitch) on launch (1335..1440)
  const brakeDive =
    interpolate(frame, [830, 930, 995], [0, 0.018, 0], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    });
  const launchSquat =
    interpolate(
      frame,
      [
        PART2_CUES.ferrariLaunchFrame,
        PART2_CUES.ferrariLaunchFrame + 22,
        PART2_CUES.ferrariLaunchFrame + 110,
      ],
      [0, -0.034, -0.012],
      {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.out(Easing.cubic),
      },
    );
  const engineIdleMicroVib =
    frame >= 975 && frame <= 1340 ? Math.sin(frame * 0.85) * 0.0012 : 0;
  const suspensionPitch = brakeDive + launchSquat;
  const suspensionHeaveY =
    launchSquat * 0.36 + engineIdleMicroVib;

  // Water spray intensity erupts as Ferrari floors the throttle at frame 1335
  const approachSpray = interpolate(frame, [720, 860, 970], [0.42, 0.25, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const launchSpray = interpolate(
    frame,
    [
      PART2_CUES.ferrariLaunchFrame,
      PART2_CUES.ferrariLaunchFrame + 18,
      PART2_CUES.ferrariGoneFrame - 20,
      PART2_CUES.ferrariGoneFrame,
    ],
    [0, 1.25, 0.95, 0],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
    },
  );
  const sprayIntensity = Math.max(approachSpray, launchSpray);

  useLayoutEffect(() => {
    if (rig.slidingWindowMat && rig.partitionedGeos) {
      const slideMeters = windowOpenProgress * 0.335;
      rig.slidingWindowMat.uniforms.uSlideDown.value = slideMeters;
      rig.slidingWindowMat.uniforms.uTopEdgeY.value =
        rig.partitionedGeos.maxWindowRawY - slideMeters;
    }

    if (rig.chassisNode) {
      rig.chassisNode.position.y =
        rig.baseChassisPosY + suspensionHeaveY / spec.scale;
      rig.chassisNode.rotation.set(
        rig.baseChassisRot.x - suspensionPitch,
        rig.baseChassisRot.y,
        rig.baseChassisRot.z,
      );
    }

    for (const w of rig.wheelSpinTargets) {
      w.target.rotation.x = distanceTraveled / w.radius;
    }
  }, [
    rig,
    windowOpenProgress,
    suspensionHeaveY,
    suspensionPitch,
    spec.scale,
    distanceTraveled,
  ]);

  // Head turn progress for Cewek.png & Pengemudi Ferrari.png looking left (+Y yaw in Three.js turns -Z face toward -X left window!)
  const gazeIn = interpolate(frame, [985, 1075], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });
  const gazeOut = interpolate(frame, [1275, 1335], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.inOut(Easing.cubic),
  });
  const gazeFactor = clamp01(gazeIn * (1 - gazeOut));

  // Subtle head micro-movement while observing the crash site so characters feel alive
  const subtleNod = Math.sin(frame * 0.06) * 0.035 * gazeFactor;
  const cewekHeadRot: Vec3 = [
    0.04 + subtleNod,
    1.18 * gazeFactor, // +1.18 rad (~68 deg left) turns face cleanly toward open window & TKP
    -0.04 * gazeFactor,
  ];
  const driverHeadRot: Vec3 = [
    0.02 + subtleNod * 0.6,
    1.04 * gazeFactor, // +1.04 rad (~60 deg left) looks past passenger out the open window
    0.02 * gazeFactor,
  ];

  // Stagger driver slightly rearward (+0.12m Z) & raise both slightly (+0.048m Y) so full faces sit cleanly above door sill
  const driverPos: Vec3 = [
    FERRARI_SEATS.driver[0] - 0.03 * gazeFactor,
    FERRARI_SEATS.driver[1] + 0.048 + 0.015 * gazeFactor,
    FERRARI_SEATS.driver[2] + 0.12 * gazeFactor,
  ];
  const cewekPos: Vec3 = [
    FERRARI_SEATS.passenger[0],
    FERRARI_SEATS.passenger[1] + 0.048,
    FERRARI_SEATS.passenger[2] - 0.05 * gazeFactor,
  ];

  const isBraking = frame >= 840 && frame <= 1325;
  const ferrariPos: Vec3 = [PART2_WORLD.ferrariLaneX, 0, ferrariZ];

  return (
    <group name="part2-ferrari-window-rig" frustumCulled={false}>
      <group position={ferrariPos}>
        {/* Raw Ferrari F8 GLB with physically sliding left door window */}
        <group
          position={spec.offset}
          rotation={spec.rotation}
          scale={spec.scale}
        >
          <primitive object={rig.scene} />
        </group>

        {/* Pitched cabin contents & forward-only LED beams (ZERO glare toward side window camera) */}
        <group
          position={[0, suspensionHeaveY, 0]}
          rotation={[suspensionPitch, 0, 0]}
        >
          {/* Forward-pointing 6000K LED volumetric headlight cones (aimed strictly along -Z away from side window) */}
          <VolumetricCone
            position={[-0.68, 0.48, -5.8]}
            rotation={[Math.PI / 2 - 0.04, 0, 0]}
            radius={1.15}
            length={7.6}
            color="#e4f2ff"
            opacity={0.18}
          />
          <VolumetricCone
            position={[0.68, 0.48, -5.8]}
            rotation={[Math.PI / 2 - 0.04, 0, 0]}
            radius={1.15}
            length={7.6}
            color="#e4f2ff"
            opacity={0.18}
          />

          {/* Crimson twin rear taillight glow */}
          {([-0.74, -0.52, 0.52, 0.74] as const).map((tx, idx) => (
            <mesh key={idx} position={[tx, 0.73, 2.24]} frustumCulled={false}>
              <sphereGeometry args={[0.055, 10, 10]} />
              <meshStandardMaterial
                color="#ff1a24"
                emissive="#ff1420"
                emissiveIntensity={isBraking ? 1.85 : 1.15}
                roughness={0.2}
                toneMapped
              />
            </mesh>
          ))}

          {/* Clean neutral-warm interior cabin fill light so Cewek.png & Pengemudi Ferrari.png are 100% readable */}
          <pointLight
            position={[-0.08, 0.96, -0.14]}
            color="#e2ecff"
            intensity={1.35}
            distance={2.1}
            decay={2}
          />

          {/* Passenger (-X window side): Cewek.png turning toward TKP */}
          <MinecraftCharacter
            characterId="girlfriend"
            preset="laughing-passenger"
            position={cewekPos}
            scale={FERRARI_SEATS.scale}
            headRot={cewekHeadRot}
            torsoRot={[0.04, 0.24 * gazeFactor, 0]}
            expression={gazeFactor > 0.45 ? 'guilty' : 'neutral'}
            fromExpression="neutral"
            expressionBlend={gazeFactor}
            expressionOpacity={0.95}
          />

          {/* Driver (+X RHD side): Pengemudi Ferrari.png looking across toward TKP then flooring gas */}
          <MinecraftCharacter
            characterId="ferrariDriver"
            preset="driving-ferrari"
            position={driverPos}
            scale={FERRARI_SEATS.scale}
            headRot={driverHeadRot}
            torsoRot={[0.05, 0.16 * gazeFactor, 0]}
            expression="neutral"
            expressionOpacity={0.92}
          />
        </group>
      </group>

      {/* Wet-asphalt tire water splash permanently mounted from frame 0 (visible when sprayIntensity > 0.02) */}
      {splashDensity > 0 && (
        <TireWaterSpray3Layer
          position={ferrariPos}
          rotationY={0}
          intensity={sprayIntensity}
          splashDensity={splashDensity}
        />
      )}
    </group>
  );
};
