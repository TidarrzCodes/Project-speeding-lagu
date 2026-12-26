import React, { useEffect, useLayoutEffect, useMemo } from 'react';
import { useCurrentFrame, useVideoConfig } from 'remotion';
import * as THREE from 'three';

export interface VolumetricStormSkyProps {
  /** Camera world X so the infinite sky dome stays centered horizontally on camera. */
  readonly cameraX?: number;
  /** Camera world Z so the infinite sky dome stays centered horizontally on camera. */
  readonly cameraZ?: number;
  /** Deterministic lightning flash envelope [0..1] illuminating storm clouds from within. */
  readonly lightning?: number;
  /** FBM octaves (4 preview / 6 ultra). */
  readonly octaves?: number;
  /** Raymarch steps through curved cloud shell (10 preview / 22 ultra). */
  readonly raymarchSteps?: number;
}

const SKY_VERT_SHADER = /* glsl */ `
  varying vec3 vLocalDir;

  void main() {
    vLocalDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

function buildSkyFragmentShader(octaves: number, steps: number): string {
  return /* glsl */ `
    precision highp float;

    uniform float uTime;
    uniform float uLightning;
    uniform vec3 uFogColor;

    varying vec3 vLocalDir;

    // 3D value noise (seamless spherical sampling — zero 2D UV seams, zero zenith pinching)
    float hash31(vec3 p) {
      p = fract(p * 0.1031);
      p += dot(p, p.yzx + 33.33);
      return fract((p.x + p.y) * p.z);
    }

    float noise3D(vec3 x) {
      vec3 i = floor(x);
      vec3 f = fract(x);
      f = f * f * (3.0 - 2.0 * f);

      return mix(
        mix(
          mix(hash31(i + vec3(0.0, 0.0, 0.0)), hash31(i + vec3(1.0, 0.0, 0.0)), f.x),
          mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x),
          f.y
        ),
        mix(
          mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x),
          mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x),
          f.y
        ),
        f.z
      );
    }

    float fbm(vec3 p) {
      float sum = 0.0;
      float amp = 0.52;
      float freq = 1.0;
      for (int i = 0; i < ${octaves}; i++) {
        sum += amp * noise3D(p * freq);
        p = p.yzx * 1.04 + vec3(13.7, 7.3, 19.1);
        freq *= 2.02;
        amp *= 0.49;
      }
      return sum;
    }

    // Domain-warped cumulonimbus / nimbostratus density field
    float sampleCloudDensity(vec3 p, float heightFrac) {
      // Gentle deterministic wind advection + slow vertical storm morphing
      vec3 wind = vec3(uTime * 0.045, uTime * 0.01, uTime * 0.02);
      vec3 q = p + wind;

      // Multi-scale domain warp for sculpted, billowing storm cloud banks & wispy edges
      vec3 warp = vec3(
        noise3D(q * 0.95 + vec3(2.1, 0.0, 4.3)),
        noise3D(q * 0.95 + vec3(8.4, 3.2, 1.7)),
        noise3D(q * 0.95 + vec3(5.2, 9.1, 6.8))
      ) - 0.5;

      float base = fbm(q + warp * 0.92);

      // Vertical cloud profile: sculpted dark rain-heavy base, billowing tops, clear dark sky gaps
      float profile = smoothstep(0.0, 0.24, heightFrac) * smoothstep(1.0, 0.38, heightFrac);
      float density = smoothstep(0.47, 0.76, base) * profile;
      return clamp(density, 0.0, 1.0);
    }

    void main() {
      vec3 dir = normalize(vLocalDir);

      // Deep stormy Jakarta night sky gradient (#050914 zenith -> #0d1626 horizon)
      float skyT = clamp(dir.y, 0.0, 1.0);
      vec3 zenithCol = vec3(0.014, 0.026, 0.056);
      vec3 midSkyCol = vec3(0.045, 0.075, 0.132);
      vec3 skyCol = mix(midSkyCol, zenithCol, pow(skyT, 0.62));

      // Veiled full moon glowing softly behind the upper storm clouds
      vec3 moonDir = normalize(vec3(-0.22, 0.28, -0.93));
      float moonDot = clamp(dot(dir, moonDir), 0.0, 1.0);
      float moonHalo = pow(moonDot, 12.0) * 0.18 + pow(moonDot, 140.0) * 0.55;
      skyCol += vec3(0.38, 0.54, 0.82) * moonHalo;

      // Below-horizon hemisphere melts directly into city fog
      if (dir.y <= 0.005) {
        gl_FragColor = vec4(uFogColor, 1.0);
        return;
      }

      // Curved atmospheric shell projection (planet curvature keeps clouds shrinking naturally to horizon)
      float curvedY = max(dir.y, 0.055);
      float shellDist = 1.0 / (curvedY + 0.12);

      // Volumetric raymarching across curved storm cloud deck
      vec3 accumLight = vec3(0.0);
      float transmittance = 1.0;

      // Jakarta city light pollution warm amber under-glow (#2c1d16 -> #452b1e) subtle near horizon
      float horizonGlowMask = pow(clamp(1.0 - skyT * 1.8, 0.0, 1.0), 1.8);
      vec3 cityUnderGlow = mix(vec3(0.03, 0.02, 0.018), vec3(0.18, 0.105, 0.068), horizonGlowMask);
      vec3 stormDarkBase = vec3(0.012, 0.018, 0.032);
      vec3 moonSilverRim = vec3(0.24, 0.36, 0.54);

      // Localized distant sheet-lightning pocket inside the cloud deck
      vec3 boltCenterDir = normalize(vec3(-0.14, 0.22, -0.96));
      float boltMask = pow(clamp(dot(dir, boltCenterDir), 0.0, 1.0), 5.0);

      float stepInv = 1.0 / float(${steps});
      for (int i = 0; i < ${steps}; i++) {
        float fi = (float(i) + 0.5) * stepInv; // 0 = cloud bottom, 1 = cloud top
        float tDist = shellDist * (1.25 + fi * 0.65);
        vec3 samplePos = vec3(dir.x * tDist * 1.35, fi * 1.6, dir.z * tDist * 1.35);

        float d = sampleCloudDensity(samplePos, fi);
        if (d > 0.004) {
          // Volumetric dark rain-heavy cloud belly + subtle amber city under-glow + cool moonlit silver rim
          vec3 cloudCol = mix(stormDarkBase, midSkyCol * 0.95, fi * 0.55);
          cloudCol += cityUnderGlow * (1.0 - fi) * (0.45 + 0.55 * (1.0 - d));
          cloudCol += moonSilverRim * pow(fi, 1.55) * (0.22 + 0.78 * pow(moonDot, 4.0)) * (1.0 - d * 0.6);
          if (uLightning > 0.01) {
            cloudCol += vec3(0.55, 0.76, 1.0) * uLightning * (0.35 + 1.45 * boltMask) * (0.45 + 0.55 * (1.0 - d));
          }

          float stepAlpha = 1.0 - exp(-d * stepInv * 5.2);
          accumLight += transmittance * cloudCol * stepAlpha;
          transmittance *= (1.0 - stepAlpha);
          if (transmittance < 0.03) break;
        }
      }

      vec3 finalSky = accumLight + transmittance * skyCol;

      // Seamless horizon blend into exact <fogExp2> city fog (#070b14) across dir.y in [0.0..0.16]
      float horizonBlend = smoothstep(0.0, 0.16, dir.y);
      finalSky = mix(uFogColor, finalSky, horizonBlend);

      gl_FragColor = vec4(finalSky, 1.0);
    }
  `;
}

/**
 * Full-sky 360° camera-locked volumetric night storm cloud dome (radius 900m, zero clipping,
 * zero seams, Jakarta city amber under-glow, moon silver lining, internal sheet lightning,
 * and seamless horizon blend into #070b14 fogExp2). 100% deterministic via useCurrentFrame().
 */
export const VolumetricStormSky: React.FC<VolumetricStormSkyProps> = ({
  cameraX = 0,
  cameraZ = 0,
  lightning = 0,
  octaves = 6,
  raymarchSteps = 22,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const { geometry, material } = useMemo(() => {
    const geo = new THREE.SphereGeometry(900, 64, 32);
    const mat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT_SHADER,
      fragmentShader: buildSkyFragmentShader(octaves, raymarchSteps),
      uniforms: {
        uTime: { value: 0 },
        uLightning: { value: 0 },
        uFogColor: { value: new THREE.Color('#070b14') },
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    return { geometry: geo, material: mat };
  }, [octaves, raymarchSteps]);

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  useLayoutEffect(() => {
    material.uniforms.uTime.value = frame / fps;
    material.uniforms.uLightning.value = lightning;
    material.uniforms.uFogColor.value.set(lightning > 0.02 ? '#142542' : '#070b14');
  }, [material, frame, fps, lightning]);

  return (
    <mesh
      name="volumetric-storm-sky-dome"
      position={[cameraX, 0, cameraZ]}
      geometry={geometry}
      material={material}
      frustumCulled={false}
      renderOrder={-100}
    />
  );
};
