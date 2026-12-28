import React, { useEffect, useMemo } from 'react';
import { Easing, interpolate, useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import { MinecraftCharacter } from '../jakarta-hari-ini/MinecraftCharacter';
import type { Vec3 } from '../jakarta-hari-ini/types';
import { PART2_CUES, PART2_FPS, PART2_WORLD } from './timelinePart2';

/**
 * Si A (`Pengemudi Pajero.png`) stranded face-up on wet asphalt beside the wrecked Pajero.
 * Implements Segment 3's organic non-linear failed arm reach toward the glowing smartphone:
 * slow effortful lift -> trembling mid-air hesitation -> exhausted gravity drop onto wet road.
 */
export const SiAReachRig: React.FC = () => {
  const frame = useCurrentFrame();
  const timeSec = frame / PART2_FPS;

  // Soft puddle splash ring when Si A's hand drops limp back onto wet asphalt at frame ~2415
  const dropSplashGeo = useMemo(() => {
    const g = new THREE.RingGeometry(0.72, 1.0, 24);
    g.rotateX(-Math.PI / 2);
    return g;
  }, []);

  useEffect(() => {
    return () => {
      dropSplashGeo.dispose();
    };
  }, [dropSplashGeo]);

  // Subtle slow chest breathing throughout the 60s shot
  const breath = Math.sin(timeSec * 1.65) * 0.016;

  const {
    armReachLiftStartFrame,
    armReachPeakStartFrame,
    armReachDropStartFrame,
    armReachSettledFrame,
  } = PART2_CUES;

  // 1. Lift progress (0 -> 1 over frames 2070..2235) with slow heavy ease-in-out + brief mid-lift struggle
  let lift = 0;
  let extend = 0;
  let tremor = 0;

  if (frame >= armReachLiftStartFrame && frame < armReachPeakStartFrame) {
    const u =
      (frame - armReachLiftStartFrame) /
      (armReachPeakStartFrame - armReachLiftStartFrame);
    // Two-stage heavy effort curve: initial lift (0..0.55) -> brief pause -> push toward phone (0.55..1.0)
    const stage1 = interpolate(u, [0, 0.52], [0, 0.62], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.inOut(Easing.cubic),
    });
    const stage2 = interpolate(u, [0.52, 1], [0, 0.38], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.out(Easing.cubic),
    });
    lift = stage1 + stage2;
    extend = Easing.inOut(Easing.quad)(u);
    tremor = u * 0.65;
  } else if (
    frame >= armReachPeakStartFrame &&
    frame < armReachDropStartFrame
  ) {
    // 2. Hesitation / trembling hover near the smartphone (frames 2235..2365)
    const u =
      (frame - armReachPeakStartFrame) /
      (armReachDropStartFrame - armReachPeakStartFrame);
    // Pulls back slightly in doubt around u=0.45, reaches one last weak centimetre at u=0.78, then falters
    const doubtDip = Math.sin(u * Math.PI * 1.65) * 0.08;
    lift = 1.0 - u * 0.12 + doubtDip;
    extend = 1.0 - Math.max(0, Math.sin(u * Math.PI)) * 0.11;
    tremor = 1.0;
  } else if (
    frame >= armReachDropStartFrame &&
    frame <= armReachSettledFrame
  ) {
    // 3. Exhausted gravity drop back onto the wet asphalt + single soft damped settle (frames 2365..2455)
    const u =
      (frame - armReachDropStartFrame) /
      (armReachSettledFrame - armReachDropStartFrame);
    if (u < 0.56) {
      // Accelerating gravity fall to asphalt impact at u = 0.56 (~frame 2415)
      const fallU = u / 0.56;
      const fallEased = Easing.in(Easing.cubic)(fallU);
      lift = 0.88 * (1 - fallEased);
      extend = 1.0 - 0.82 * fallEased;
      tremor = (1 - fallU) * 0.4;
    } else {
      // Tiny realistic damped rebound settle on wet asphalt (u = 0.56 .. 1.0)
      const bounceU = (u - 0.56) / 0.44;
      lift = Math.sin(bounceU * Math.PI) * Math.exp(-bounceU * 3.2) * 0.075;
      extend = 0.18 * (1 - Easing.out(Easing.quad)(bounceU));
      tremor = 0;
    }
  }

  // Multi-frequency organic muscle-fatigue tremor (deterministic, zero Math.random)
  const tremorWave =
    (Math.sin(frame * 0.63) * 0.55 +
      Math.sin(frame * 1.19 + 1.1) * 0.3 +
      Math.cos(frame * 1.87 + 0.4) * 0.15) *
    tremor;

  // Standing-space arm Euler XYZ inside prone (+PI/2 X) pitch:
  // +rx lifts arm UP into +Y_world off the asphalt; +rz extends arm RIGHT (+X_world) toward the phone!
  const rightArmRx = -0.14 + lift * 0.62 + tremorWave * 0.028;
  const rightArmRy = -0.08 + extend * 0.12;
  const rightArmRz = 1.02 + extend * 0.34 + tremorWave * 0.022;

  // Head & shoulder roll subtly toward the glowing phone (+X) during the reach, relaxing on drop
  const headTurnTowardPhone = lift * 0.24;
  const headRot: Vec3 = [
    -0.06 + lift * 0.05,
    0.42 + headTurnTowardPhone,
    0.12 + lift * 0.06,
  ];
  const torsoRot: Vec3 = [
    breath + lift * 0.03,
    lift * 0.05,
    0.04 - lift * 0.06,
  ];

  // Subtle puddle impact ring around right hand at frame ~2415 when hand drops onto wet asphalt
  const handImpactFrame =
    armReachDropStartFrame +
    Math.round((armReachSettledFrame - armReachDropStartFrame) * 0.56);
  const rippleDt = frame - handImpactFrame;
  const showDropRipple = rippleDt >= 0 && rippleDt <= 34;
  const rippleU = showDropRipple ? rippleDt / 34 : 0;
  const rippleRadius = 0.08 + rippleU * 0.26;
  const rippleOpacity = showDropRipple ? (1 - rippleU) * 0.32 : 0;

  return (
    <group name="part2-si-a-reach-rig" frustumCulled={false}>
      <MinecraftCharacter
        characterId="pajeroDriver"
        preset="stranded-prone"
        presetProgress={timeSec * 0.25}
        position={PART2_WORLD.siAPos}
        rotation={PART2_WORLD.siARot}
        scale={PART2_WORLD.siAScale}
        headRot={headRot}
        torsoRot={torsoRot}
        rightArmRot={[rightArmRx, rightArmRy, rightArmRz]}
        leftArmRot={[0.1, 0.05, -0.68]}
        expression={lift > 0.25 ? 'guilty' : 'unconscious'}
        fromExpression="unconscious"
        expressionBlend={Math.min(1, lift * 1.35)}
        expressionOpacity={0.95}
      />

      {/* Soft key fill on Si A's face & reaching hand so darkwet jacket/skin stays legible against asphalt */}
      <pointLight
        position={[
          PART2_WORLD.siAPos[0] + 0.55,
          0.75,
          PART2_WORLD.siAPos[2] + 0.35,
        ]}
        color="#c8dcff"
        intensity={0.72}
        distance={2.6}
        decay={2}
      />

      {/* Permanently mounted puddle ripple where Si A's hand drops limp back onto the wet asphalt */}
      <mesh
        visible={showDropRipple}
        geometry={dropSplashGeo}
        position={[
          PART2_WORLD.siAPos[0] + 0.72,
          0.01,
          PART2_WORLD.siAPos[2] + 0.06,
        ]}
        scale={[rippleRadius, 1, rippleRadius]}
        frustumCulled={false}
      >
        <meshBasicMaterial
          color="#c2dcff"
          transparent
          opacity={rippleOpacity}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          side={THREE.DoubleSide}
        />
      </mesh>
    </group>
  );
};
