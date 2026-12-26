import React, { useLayoutEffect } from 'react';
import { useThree } from '@react-three/fiber';
import { useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import { fbm3D, valueNoise1D } from './prng';
import { getImpactShakeEnvelope } from './timeline';
import type { CameraPose, Vec3 } from './types';

export interface CameraDirectorProps {
  /** Deterministic camera pose for the current frame. */
  readonly pose: CameraPose;
  /** Apply deterministic 18-frame collision shake at Act 3 impact (default true). */
  readonly enableImpactShake?: boolean;
  /** Base intensity of the camera-rigged soft fill pointLight (default 1.25). */
  readonly fillLightIntensity?: number;
  /** Distance falloff of the camera-rigged soft fill pointLight in meters (default 11). */
  readonly fillLightDistance?: number;
  /** Color of the camera-rigged soft fill pointLight (default '#dce8ff'). */
  readonly fillLightColor?: string;
}

export interface ResolvedCameraState {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly fov: number;
  readonly roll: number;
  readonly shakeEnvelope: number;
}

const SHAKE_POS_AMPLITUDE = 0.28;
const SHAKE_TARGET_AMPLITUDE = 0.22;
const SHAKE_ROLL_AMPLITUDE = 0.055;

/**
 * Pure deterministic camera state resolver combining the scene's CameraPose
 * with organic cinema handheld/gimbal breathing and the Act 3 impact shake burst.
 */
export function resolveCameraState(
  pose: CameraPose,
  frame: number,
  enableImpactShake = true,
): ResolvedCameraState {
  const shakeEnv = enableImpactShake ? getImpactShakeEnvelope(frame) : 0;
  const hh = pose.handheldIntensity ?? 0.28;

  // Organic multi-octave Steadicam / Russian-Arm breathing & micro-drift (100% deterministic)
  const t = frame / 60;
  const breathPx =
    hh *
    (0.055 * Math.sin(t * 1.15 + 0.4) +
      0.032 * valueNoise1D(t * 2.4, 'cam-hh-px'));
  const breathPy =
    hh *
    (0.048 * Math.sin(t * 1.62 + 1.9) +
      0.026 * valueNoise1D(t * 2.9 + 5.1, 'cam-hh-py'));
  const breathPz =
    hh *
    (0.036 * Math.cos(t * 0.92 + 2.7) +
      0.022 * valueNoise1D(t * 2.1 + 9.3, 'cam-hh-pz'));

  const breathTx =
    hh *
    (0.032 * Math.sin(t * 0.88 + 3.1) +
      0.018 * valueNoise1D(t * 1.9 + 14.2, 'cam-hh-tx'));
  const breathTy =
    hh *
    (0.028 * Math.cos(t * 1.34 + 0.7) +
      0.016 * valueNoise1D(t * 2.2 + 19.6, 'cam-hh-ty'));
  const breathRoll =
    hh *
    (0.012 * Math.sin(t * 0.95 + 1.1) +
      0.008 * valueNoise1D(t * 2.6 + 25.4, 'cam-hh-roll'));

  let shakePx = 0;
  let shakePy = 0;
  let shakePz = 0;
  let shakeTx = 0;
  let shakeTy = 0;
  let shakeTz = 0;
  let shakeRoll = 0;

  if (shakeEnv > 0) {
    const fFast = frame * 1.45;
    const fSlow = frame * 0.48;

    shakePx =
      SHAKE_POS_AMPLITUDE *
      shakeEnv *
      (0.65 * valueNoise1D(fFast, 'cam-shake-px') +
        0.35 * fbm3D(fSlow, 1.3, 0.7, 2, 'cam-shake-fbm-px'));
    shakePy =
      SHAKE_POS_AMPLITUDE *
      shakeEnv *
      (0.65 * valueNoise1D(fFast + 17.3, 'cam-shake-py') +
        0.35 * fbm3D(fSlow, 3.1, 2.4, 2, 'cam-shake-fbm-py'));
    shakePz =
      SHAKE_POS_AMPLITUDE *
      0.75 *
      shakeEnv *
      valueNoise1D(fFast + 31.7, 'cam-shake-pz');

    shakeTx =
      SHAKE_TARGET_AMPLITUDE *
      shakeEnv *
      valueNoise1D(fFast + 47.1, 'cam-shake-tx');
    shakeTy =
      SHAKE_TARGET_AMPLITUDE *
      shakeEnv *
      valueNoise1D(fFast + 63.9, 'cam-shake-ty');
    shakeTz =
      SHAKE_TARGET_AMPLITUDE *
      0.6 *
      shakeEnv *
      valueNoise1D(fFast + 81.2, 'cam-shake-tz');

    shakeRoll =
      SHAKE_ROLL_AMPLITUDE *
      shakeEnv *
      valueNoise1D(frame * 1.25 + 11.4, 'cam-shake-roll');
  }

  return {
    position: [
      pose.position[0] + breathPx + shakePx,
      pose.position[1] + breathPy + shakePy,
      pose.position[2] + breathPz + shakePz,
    ],
    target: [
      pose.target[0] + breathTx + shakeTx,
      pose.target[1] + breathTy + shakeTy,
      pose.target[2] + shakeTz,
    ],
    fov: pose.fov,
    roll: (pose.roll ?? 0) + breathRoll + shakeRoll,
    shakeEnvelope: shakeEnv,
  };
}

export const CameraDirector: React.FC<CameraDirectorProps> = ({
  pose,
  enableImpactShake = true,
  fillLightIntensity = 1.25,
  fillLightDistance = 11,
  fillLightColor = '#dce8ff',
}) => {
  const frame = useCurrentFrame();
  const camera = useThree((state) => state.camera);

  const resolved = resolveCameraState(pose, frame, enableImpactShake);
  const [px, py, pz] = resolved.position;
  const [tx, ty, tz] = resolved.target;
  const { fov, roll } = resolved;

  useLayoutEffect(() => {
    camera.position.set(px, py, pz);

    // Guard against gimbal lock if view direction approaches pure vertical.
    const horizDist = Math.hypot(tx - px, tz - pz);
    if (horizDist < 1e-4) {
      camera.up.set(0, 0, -1);
    } else {
      camera.up.set(0, 1, 0);
    }

    camera.lookAt(tx, ty, tz);

    if (Math.abs(roll) > 1e-6) {
      camera.rotateZ(roll);
    }

    if (
      camera instanceof THREE.PerspectiveCamera &&
      Math.abs(camera.fov - fov) > 1e-4
    ) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }

    camera.updateMatrixWorld(true);
  }, [camera, px, py, pz, tx, ty, tz, fov, roll]);

  const effectiveFillIntensity =
    fillLightIntensity * (pose.fillLightIntensity ?? 1);
  const effectiveFillDistance = pose.fillLightDistance ?? fillLightDistance;

  return (
    <pointLight
      position={[px + 0.25, py + 0.35, pz + 0.15]}
      intensity={effectiveFillIntensity}
      distance={effectiveFillDistance}
      decay={1.4}
      color={fillLightColor}
    />
  );
};
