import React, { useEffect, useLayoutEffect, useMemo } from 'react';
import { useCurrentFrame } from 'remotion';
import * as THREE from 'three';
import type { Vec3 } from './types';

export interface VolumetricConeProps {
  /** World/local position of the cone center. */
  readonly position?: Vec3;
  /** Euler rotation [x, y, z] in radians. */
  readonly rotation?: Vec3;
  /** Bottom radius of the volumetric light cone in meters. */
  readonly radius: number;
  /** Length/height of the volumetric light cone in meters. */
  readonly length: number;
  /** Hex/CSS color of the light beam. */
  readonly color: string;
  /** Peak additive opacity multiplier (typical 0.14..0.32). */
  readonly opacity?: number;
  /** Fresnel edge-softening exponent (higher = softer edges, default 1.85). */
  readonly fresnelPower?: number;
  /** Longitudinal attenuation exponent (default 2.1). */
  readonly attenuation?: number;
}

const VOLUMETRIC_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPosition.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const VOLUMETRIC_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uFresnelPower;
  uniform float uAttenuation;
  uniform float uTime;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    // ConeGeometry UV.y = 1.0 at apex (lamp lens), 0.0 at far base
    float apexFade = smoothstep(1.0, 0.86, vUv.y);
    float baseFade = smoothstep(0.0, 0.32, vUv.y);
    float distFade = pow(clamp(vUv.y, 0.0, 1.0), uAttenuation);

    // Soft Fresnel grazing-angle falloff eliminates hard 2D triangle edges even from bird's-eye views
    vec3 N = normalize(vNormalView);
    vec3 V = normalize(vViewPos);
    float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
    float fresnel = pow(smoothstep(0.08, 0.95, ndotv), uFresnelPower + 0.85);

    // Subtle deterministic rain-mist shimmer moving downward along the beam
    float mist = 0.88 + 0.12 * sin(vUv.y * 18.0 + uTime * 2.2 + vUv.x * 12.566);

    float alpha = apexFade * baseFade * distFade * fresnel * mist * uOpacity;
    if (alpha < 0.002) discard;

    // Clamped soft glow to prevent HDR Bloom NaN / black-dot overflow
    vec3 finalColor = uColor * (0.9 + 0.28 * pow(clamp(vUv.y, 0.0, 1.0), 2.5));
    gl_FragColor = vec4(finalColor, clamp(alpha, 0.0, 0.55));
  }
`;

/**
 * Custom GLSL Fresnel volumetric light cone for headlights and streetlights.
 * 100% deterministic via useCurrentFrame() — zero useFrame() mutations.
 */
export const VolumetricCone: React.FC<VolumetricConeProps> = ({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  radius,
  length,
  color,
  opacity = 0.22,
  fresnelPower = 1.85,
  attenuation = 2.1,
}) => {
  const frame = useCurrentFrame();

  const { geometry, material } = useMemo(() => {
    const geo = new THREE.ConeGeometry(radius, length, 24, 1, true);
    const mat = new THREE.ShaderMaterial({
      vertexShader: VOLUMETRIC_VERTEX_SHADER,
      fragmentShader: VOLUMETRIC_FRAGMENT_SHADER,
      uniforms: {
        uColor: { value: new THREE.Color(color) },
        uOpacity: { value: opacity },
        uFresnelPower: { value: fresnelPower },
        uAttenuation: { value: attenuation },
        uTime: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    return { geometry: geo, material: mat };
  }, [radius, length, fresnelPower, attenuation]);

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  useLayoutEffect(() => {
    material.uniforms.uColor.value.set(color);
    material.uniforms.uOpacity.value = opacity;
    material.uniforms.uTime.value = frame / 60;
  }, [material, color, opacity, frame]);

  if (opacity <= 0.002) {
    return null;
  }

  return (
    <mesh
      position={position}
      rotation={rotation}
      geometry={geometry}
      material={material}
      frustumCulled={false}
    />
  );
};
