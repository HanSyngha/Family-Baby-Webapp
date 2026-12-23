// 하늘 돔(시간대별 분위기·태양 원반·고고도 지구 대기 빛 띠·별빛),
// 겹겹의 옅은 3D 구름층(지형 구름 그림자와 동기화), 경량 PMREM 환경맵.

import * as THREE from 'three';
import type { TimeMood } from './coords';
import { getSharedTextures } from './textures';

export interface AtmosphereState {
  zenith: THREE.Color;
  midSky: THREE.Color;
  horizon: THREE.Color;
  fogColor: THREE.Color;
  sunColor: THREE.Color;
  sunDir: THREE.Vector3;
  sunIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  cloudTint: THREE.Color;
  cloudShadowTint: THREE.Color;
  waterDeep: THREE.Color;
  waterMid: THREE.Color;
  waterShallow: THREE.Color;
  nightMix: number; // 0=낮/아침/노을, 1=푸른 저녁(야경)
  exposure: number;
}

const MOOD_PRESETS: Record<TimeMood, {
  zenith: number;
  midSky: number;
  horizon: number;
  fogColor: number;
  sunColor: number;
  sunDir: [number, number, number];
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  cloudTint: number;
  cloudShadowTint: number;
  waterDeep: number;
  waterMid: number;
  waterShallow: number;
  nightMix: number;
  exposure: number;
}> = {
  morning: {
    zenith: 0x337ec7,
    midSky: 0x90c4e6,
    horizon: 0xf4dec8,
    fogColor: 0xdce6ee,
    sunColor: 0xffe2b2,
    sunDir: [0.74, 0.32, 0.30],
    sunIntensity: 3.3,
    hemiSky: 0xcde4ff,
    hemiGround: 0x6c6556,
    hemiIntensity: 0.64,
    cloudTint: 0xfff5e8,
    cloudShadowTint: 0xa2b6ce,
    waterDeep: 0x0a4470,
    waterMid: 0x137ca6,
    waterShallow: 0x45cec8,
    nightMix: 0,
    exposure: 1.04,
  },
  day: {
    zenith: 0x246ec0,
    midSky: 0x77b8e8,
    horizon: 0xd1e8f7,
    fogColor: 0xcbe3f4,
    sunColor: 0xffe8c2,
    sunDir: [-0.66, 0.42, -0.34],
    sunIntensity: 3.6,
    hemiSky: 0xc6e2ff,
    hemiGround: 0x626452,
    hemiIntensity: 0.60,
    cloudTint: 0xffffff,
    cloudShadowTint: 0x9cb4cf,
    waterDeep: 0x07406a,
    waterMid: 0x0d88a8,
    waterShallow: 0x3be0d2,
    nightMix: 0,
    exposure: 1.05,
  },
  sunset: {
    zenith: 0x243b70,
    midSky: 0xb06c80,
    horizon: 0xffaa68,
    fogColor: 0xeca778,
    sunColor: 0xff9a48,
    sunDir: [-0.84, 0.22, 0.18],
    sunIntensity: 3.85,
    hemiSky: 0xe6b09c,
    hemiGround: 0x4b403c,
    hemiIntensity: 0.52,
    cloudTint: 0xffc89a,
    cloudShadowTint: 0x6a5572,
    waterDeep: 0x0e2f52,
    waterMid: 0x225a78,
    waterShallow: 0x5ca09e,
    nightMix: 0.12,
    exposure: 1.03,
  },
  night: {
    zenith: 0x0a1733,
    midSky: 0x152c56,
    horizon: 0x284b7e,
    fogColor: 0x1b345c,
    sunColor: 0x9ec4ff,
    sunDir: [-0.45, 0.52, -0.35],
    sunIntensity: 1.35,
    hemiSky: 0x4a76b8,
    hemiGround: 0x1e2838,
    hemiIntensity: 0.62,
    cloudTint: 0x52709e,
    cloudShadowTint: 0x203252,
    waterDeep: 0x05152c,
    waterMid: 0x0a2648,
    waterShallow: 0x18466a,
    nightMix: 1.0,
    exposure: 1.0,
  },
};

export function createAtmosphereState(mood: TimeMood = 'day'): AtmosphereState {
  const p = MOOD_PRESETS[mood];
  return {
    zenith: new THREE.Color(p.zenith),
    midSky: new THREE.Color(p.midSky),
    horizon: new THREE.Color(p.horizon),
    fogColor: new THREE.Color(p.fogColor),
    sunColor: new THREE.Color(p.sunColor),
    sunDir: new THREE.Vector3(...p.sunDir).normalize(),
    sunIntensity: p.sunIntensity,
    hemiSky: new THREE.Color(p.hemiSky),
    hemiGround: new THREE.Color(p.hemiGround),
    hemiIntensity: p.hemiIntensity,
    cloudTint: new THREE.Color(p.cloudTint),
    cloudShadowTint: new THREE.Color(p.cloudShadowTint),
    waterDeep: new THREE.Color(p.waterDeep),
    waterMid: new THREE.Color(p.waterMid),
    waterShallow: new THREE.Color(p.waterShallow),
    nightMix: p.nightMix,
    exposure: p.exposure,
  };
}

/** 현재 분위기를 목표 시간대 분위기로 부드럽게 보간한다. */
export function blendAtmosphereTowards(cur: AtmosphereState, targetMood: TimeMood, alpha: number): void {
  const p = MOOD_PRESETS[targetMood];
  const a = Math.max(0, Math.min(1, alpha));
  const tmpC = new THREE.Color();
  const tmpV = new THREE.Vector3(...p.sunDir).normalize();

  cur.zenith.lerp(tmpC.setHex(p.zenith), a);
  cur.midSky.lerp(tmpC.setHex(p.midSky), a);
  cur.horizon.lerp(tmpC.setHex(p.horizon), a);
  cur.fogColor.lerp(tmpC.setHex(p.fogColor), a);
  cur.sunColor.lerp(tmpC.setHex(p.sunColor), a);
  cur.sunDir.lerp(tmpV, a).normalize();
  cur.sunIntensity += (p.sunIntensity - cur.sunIntensity) * a;
  cur.hemiSky.lerp(tmpC.setHex(p.hemiSky), a);
  cur.hemiGround.lerp(tmpC.setHex(p.hemiGround), a);
  cur.hemiIntensity += (p.hemiIntensity - cur.hemiIntensity) * a;
  cur.cloudTint.lerp(tmpC.setHex(p.cloudTint), a);
  cur.cloudShadowTint.lerp(tmpC.setHex(p.cloudShadowTint), a);
  cur.waterDeep.lerp(tmpC.setHex(p.waterDeep), a);
  cur.waterMid.lerp(tmpC.setHex(p.waterMid), a);
  cur.waterShallow.lerp(tmpC.setHex(p.waterShallow), a);
  cur.nightMix += (p.nightMix - cur.nightMix) * a;
  cur.exposure += (p.exposure - cur.exposure) * a;
}

/** 경량 환경맵(PMREM) 생성 — 유리·금속 모형이 하늘빛과 따뜻한 해를 반사한다. */
export function createSkyEnvMap(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const envScene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(10, 32, 18);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 col = mix(vec3(0.84, 0.92, 0.98), vec3(0.18, 0.48, 0.84), smoothstep(0.0, 0.72, d.y));
        col = mix(vec3(0.32, 0.34, 0.30), col, smoothstep(-0.14, 0.04, d.y));
        float sun = max(0.0, dot(d, normalize(vec3(-0.56, 0.44, -0.26))));
        col += vec3(1.0, 0.88, 0.65) * (pow(sun, 260.0) * 24.0 + pow(sun, 12.0) * 0.85);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(geo, mat));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.03);
  pmrem.dispose();
  geo.dispose();
  mat.dispose();
  return rt;
}

/**
 * 하늘 돔 + 2겹의 옅은 구름층(저층 뭉게구름·고층 새털구름).
 * 고도가 높아지면 천정이 우주 감청색으로 깊어지고 둥근 지평선을 따라 푸른 대기 빛 띠가 드러난다.
 */
export class SkyAndCloudsSystem {
  public readonly group = new THREE.Group();
  private skyMesh: THREE.Mesh;
  private skyUniforms: Record<string, THREE.IUniform>;
  private cloudLayers: {
    mesh: THREE.Mesh;
    uniforms: Record<string, THREE.IUniform>;
    baseAltKm: number;
    scaleKm: number;
    driftSpeed: number;
  }[] = [];

  constructor() {
    const tex = getSharedTextures();

    // 1) 하늘 돔 (카메라를 따라다님, depthWrite=false)
    this.skyUniforms = {
      uZenith: { value: new THREE.Color(0x2f7bc9) },
      uMidSky: { value: new THREE.Color(0x85c2ec) },
      uHorizon: { value: new THREE.Color(0xd5ebf7) },
      uSunColor: { value: new THREE.Color(0xffe6be) },
      uSunDir: { value: new THREE.Vector3(-0.56, 0.44, -0.26).normalize() },
      uSpaceMix: { value: 0 }, // 고고도 비행 시 0→1
      uHorizonDip: { value: 0 }, // 지평선 내림각(라디안)
      uNightMix: { value: 0 },
      uTime: { value: 0 },
      uDetailTex: { value: tex.detailTex },
    };

    const skyGeo = new THREE.SphereGeometry(1, 32, 24);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      uniforms: this.skyUniforms,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uZenith, uMidSky, uHorizon, uSunColor, uSunDir;
        uniform float uSpaceMix, uHorizonDip, uNightMix, uTime;
        uniform sampler2D uDetailTex;
        varying vec3 vDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(234.34, 435.345));
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }

        void main() {
          vec3 d = normalize(vDir);
          // 고고도에서는 지평선이 수평 아래로 내려가므로 그 기준선에서 고도각 측정
          float elev = asin(clamp(d.y, -1.0, 1.0)) + uHorizonDip;
          float h = max(elev / 1.5708, 0.0);

          // 우주 고도(80~200km)에 가까워지면 천정이 깊은 우주 감청색으로 어두워지고 둥근 푸른 대기 빛 띠가 선명해짐
          vec3 spaceZenith = vec3(0.008, 0.022, 0.082);
          vec3 spaceMid = vec3(0.022, 0.085, 0.28);
          vec3 spaceHor = vec3(0.24, 0.68, 1.0);
          vec3 zen = mix(uZenith, spaceZenith, uSpaceMix * 0.96);
          vec3 mid = mix(uMidSky, spaceMid, uSpaceMix * 0.90);
          vec3 hor = mix(uHorizon, spaceHor, uSpaceMix * 0.88);

          vec3 col = mix(hor, mid, smoothstep(0.0, 0.16 - uSpaceMix * 0.06, h));
          col = mix(col, zen, smoothstep(0.11 - uSpaceMix * 0.04, 0.44 - uSpaceMix * 0.16, h));

          // 고고도 지평선 대기 빛 띠(Atmospheric limb glow — 80~200km에서 선명한 푸른 대기 띠)
          float limbBand = exp(-pow(abs(elev - 0.010) / (0.030 + uSpaceMix * 0.014), 2.0));
          float limbHalo = exp(-pow(max(0.0, elev) / (0.10 + uSpaceMix * 0.04), 1.6));
          vec3 limbColor = mix(vec3(0.22, 0.72, 1.0), vec3(0.82, 0.95, 1.0), limbBand * 0.55);
          limbColor = mix(limbColor, vec3(1.0, 0.86, 0.66), smoothstep(0.35, 0.95, max(0.0, dot(d, uSunDir))) * 0.28);
          col += limbColor * (limbBand * (0.18 + uSpaceMix * 1.35) + limbHalo * uSpaceMix * 0.42) * (1.0 - uNightMix * 0.65);

          // 수평선 아래(지형 뒤)는 안개/지평선 색으로 부드럽게 채워 틈이 안 보이게
          col = mix(hor * (1.0 - uSpaceMix * 0.35), col, smoothstep(-0.08, 0.02, elev));

          // 태양 글로우 및 원반
          float sunDot = max(0.0, dot(d, normalize(uSunDir)));
          float sunGlow = pow(sunDot, 12.0) * 0.32 + pow(sunDot, 96.0) * 0.55;
          float sunDisc = smoothstep(0.9988, 0.9996, sunDot) * 1.4;
          col += uSunColor * (sunGlow + sunDisc) * (1.0 - uNightMix * 0.82) * smoothstep(-0.04, 0.05, elev);

          // 원거리 하늘의 아주 옅은 새털구름결
          if (elev > 0.02 && uSpaceMix < 0.7) {
            vec2 q = d.xz / (max(elev, 0.08) + 0.18);
            float c1 = texture2D(uDetailTex, q * 0.045 + vec2(uTime * 0.0012, 0.21)).b;
            float c2 = texture2D(uDetailTex, q * 0.11 - vec2(uTime * 0.0018, 0.43)).b;
            float wisp = smoothstep(0.56, 0.82, c1 * 0.65 + c2 * 0.35);
            vec3 wCol = mix(vec3(1.0), uSunColor, 0.28);
            col = mix(col, wCol, wisp * smoothstep(0.02, 0.16, elev) * (1.0 - uSpaceMix) * (1.0 - uNightMix * 0.75) * 0.35);
          }

          // 고고도 또는 푸른 저녁의 은은한 별빛(선명한 점 광원, 사각 아티팩트 제거)
          float starVis = max(uNightMix * 0.85, uSpaceMix * 0.92) * smoothstep(0.14, 0.44, h);
          if (starVis > 0.01) {
            vec2 gridUv = vec2(atan(d.z, d.x), asin(clamp(d.y, -1.0, 1.0))) * 220.0;
            vec2 sp = floor(gridUv);
            vec2 f = fract(gridUv) - 0.5;
            float r = hash21(sp);
            if (r > 0.992) {
              float dotShape = smoothstep(0.28, 0.03, length(f));
              float tw = 0.65 + 0.35 * sin(uTime * 2.2 + r * 900.0);
              col += vec3(0.88, 0.94, 1.0) * starVis * tw * dotShape * smoothstep(0.992, 0.9995, r) * 1.3;
            }
          }

          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.renderOrder = -100;
    this.skyMesh.frustumCulled = false;
    this.group.add(this.skyMesh);

    // 2) 겹겹의 옅은 3D 구름층 2겹 (저층 뭉게구름 4.4km는 은은하게 0.24, 고층 광역 구름띠 12.5km는 80~200km 순항 시 선명)
    const layerSpecs = [
      { baseAltKm: 4.4, scaleKm: 460, driftSpeed: 0.0022, opacity: 0.24, repeat: 0.011 },
      { baseAltKm: 12.5, scaleKm: 1850, driftSpeed: 0.0014, opacity: 0.80, repeat: 0.0038 },
    ];

    for (const spec of layerSpecs) {
      const geo = new THREE.PlaneGeometry(2, 2, 28, 28);
      geo.rotateX(-Math.PI / 2);
      const uniforms: Record<string, THREE.IUniform> = {
        uDetailTex: { value: tex.detailTex },
        uCloudTint: { value: new THREE.Color(0xffffff) },
        uCloudShadowTint: { value: new THREE.Color(0x9cb4cf) },
        uSunDir: { value: new THREE.Vector3(-0.66, 0.42, -0.34).normalize() },
        uFogColor: { value: new THREE.Color(0xcbe3f4) },
        uOriginMod: { value: new THREE.Vector2(0, 0) },
        uHalfSpan: { value: spec.scaleKm },
        uBaseAlt: { value: spec.baseAltKm },
        uCosLat: { value: 0.8 },
        uCurveMul: { value: 1.0 },
        uRepeat: { value: spec.repeat },
        uTime: { value: 0 },
        uOpacity: { value: spec.opacity },
        uFade: { value: 1.0 },
      };

      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms,
        vertexShader: `
          uniform float uHalfSpan, uBaseAlt, uCosLat, uCurveMul;
          varying vec2 vLocalXZ;
          varying float vDist;
          void main() {
            vec2 xz = position.xz * uHalfSpan;
            float drop = min(4600.0, dot(xz, xz) * uCosLat * uCurveMul / (2.0 * 6371.0));
            vec3 wp = vec3(xz.x, uBaseAlt - drop, xz.y);
            vLocalXZ = xz;
            vDist = length(xz);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(wp, 1.0);
          }
        `,
        fragmentShader: `
          uniform sampler2D uDetailTex;
          uniform vec3 uCloudTint, uCloudShadowTint, uSunDir, uFogColor;
          uniform vec2 uOriginMod;
          uniform float uHalfSpan, uRepeat, uTime, uOpacity, uFade;
          varying vec2 vLocalXZ;
          varying float vDist;

          void main() {
            // 월드 고정 UV(카메라가 움직여도 구름이 땅 위에 자연스럽게 떠 있음)
            vec2 wUV = (vLocalXZ + uOriginMod) * uRepeat;
            vec2 drift = vec2(uTime * 0.0045, uTime * 0.0018);
            float n1 = texture2D(uDetailTex, wUV + drift).b;
            float n2 = texture2D(uDetailTex, wUV * 2.35 - drift * 1.4).b;
            float n3 = texture2D(uDetailTex, wUV * 5.2 + drift * 0.7).r;
            float density = n1 * 0.56 + n2 * 0.30 + n3 * 0.14;

            float alpha = smoothstep(0.47, 0.60, density);
            // 외곽 부드러운 페이드
            float edge = 1.0 - smoothstep(uHalfSpan * 0.48, uHalfSpan * 0.96, vDist);
            alpha *= edge * uOpacity * uFade;
            if (alpha < 0.006) discard;

            // 해 방향 쪽은 눈부신 순백, 반대쪽은 차가운 하늘빛 그늘로 입체감 강조
            vec2 sunOff = normalize(uSunDir.xz + vec2(1e-4)) * 0.022;
            float litSample = texture2D(uDetailTex, wUV + drift + sunOff).b;
            float lit = clamp(0.72 + (n1 - litSample) * 3.6 + 0.16 * (1.0 - density), 0.0, 1.0);
            vec3 col = mix(uCloudShadowTint, uCloudTint * 1.18, lit);
            // 원거리 안개 블렌드(고고도 순항에서 흰 구름층이 대지 위로 또렷이 보이게 유지)
            col = mix(col, uFogColor, smoothstep(uHalfSpan * 0.58, uHalfSpan * 0.98, vDist) * 0.24);

            gl_FragColor = vec4(col, alpha);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 4;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.cloudLayers.push({
        mesh,
        uniforms,
        baseAltKm: spec.baseAltKm,
        scaleKm: spec.scaleKm,
        driftSpeed: spec.driftSpeed,
      });
    }
  }

  public update(
    camera: THREE.PerspectiveCamera,
    atmo: AtmosphereState,
    originX: number,
    originZ: number,
    cosLat: number,
    camAltKm: number,
    tSec: number,
    curveMul = 1.0,
    clearView = 0, // 1이면 구름을 걷어 아래 지도가 보이게(이동 줌)
  ): void {
    // 하늘 돔을 카메라 위치로 고정하고 far 안에 여유 있게 배치
    this.skyMesh.position.copy(camera.position);
    const skyR = Math.max(100, camera.far * 0.65);
    this.skyMesh.scale.setScalar(skyR);

    // 80~200km 순항 고도에서 깊은 우주 하늘 + 선명한 푸른 대기 빛 띠가 드러나도록 곡선 조정
    const spaceMix = Math.max(0, Math.min(1, (camAltKm - 32) / 115));
    const effR = 6371 / Math.max(0.18, curveMul * Math.max(0.35, cosLat));
    const horizonDip = Math.acos(effR / (effR + Math.max(0, camAltKm)));

    this.skyUniforms.uZenith.value.copy(atmo.zenith);
    this.skyUniforms.uMidSky.value.copy(atmo.midSky);
    this.skyUniforms.uHorizon.value.copy(atmo.horizon);
    this.skyUniforms.uSunColor.value.copy(atmo.sunColor);
    this.skyUniforms.uSunDir.value.copy(atmo.sunDir);
    this.skyUniforms.uSpaceMix.value = spaceMix;
    this.skyUniforms.uHorizonDip.value = horizonDip;
    this.skyUniforms.uNightMix.value = atmo.nightMix;
    this.skyUniforms.uTime.value = tSec;

    for (let i = 0; i < this.cloudLayers.length; i++) {
      const layer = this.cloudLayers[i];
      const u = layer.uniforms;
      const period = 1 / (u.uRepeat.value as number);
      // 배정밀도 JS에서 모듈로 계산해 float32 떨림 완전 차단
      const ox = ((originX % period) + period) % period;
      const oz = ((originZ % period) + period) % period;

      // 80~200km 고고도 순항에서는 과장된 히말라야·고원 지형(최대 ~16km) 위로 구름층이 떠 있도록 고도를 24km까지 부드럽게 상승
      const cruiseLift = i === 1 ? Math.max(0, Math.min(1, (camAltKm - 32) / 60)) * 12.5 : 0;
      const effBaseAlt = layer.baseAltKm + cruiseLift;
      const altGap = Math.abs(camAltKm - effBaseAlt);
      const passFade = Math.min(1, Math.max(0, (altGap - 0.5) / 2.0));
      // 80~200km 순항 중 아래로 펼쳐진 구름층이 풍부하게 보이되,
      // 고층 구름층(i=1, 12.5km)은 비행 순항 진입(camAltKm > 26km) 이후에만 등장해 머문 곳(15km 이하)이 안개처럼 덮이지 않게 차단!
      const cruiseDeckIn = i === 1 ? Math.max(0, Math.min(1, (camAltKm - 26) / 28)) : 1;
      const highFade = (i === 0
        ? 1 - Math.max(0, Math.min(1, (camAltKm - 160) / 140))
        : 1 - Math.max(0, Math.min(1, (camAltKm - 340) / 160))) * cruiseDeckIn;
      const span = Math.max(layer.scaleKm, camAltKm * (i === 0 ? 5.2 : 11.5));

      u.uCloudTint.value.copy(atmo.cloudTint);
      u.uCloudShadowTint.value.copy(atmo.cloudShadowTint);
      u.uSunDir.value.copy(atmo.sunDir);
      u.uFogColor.value.copy(atmo.fogColor);
      (u.uOriginMod.value as THREE.Vector2).set(ox, oz);
      u.uHalfSpan.value = Math.min(4800, span);
      u.uBaseAlt.value = effBaseAlt;
      u.uCosLat.value = cosLat;
      u.uCurveMul.value = curveMul;
      u.uTime.value = tSec;
      const fade = passFade * highFade * (1 - clearView * 0.85);
      u.uFade.value = fade;
      layer.mesh.visible = fade > 0.02;
    }
  }

  public dispose(): void {
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    for (const l of this.cloudLayers) {
      l.mesh.geometry.dispose();
      (l.mesh.material as THREE.Material).dispose();
    }
  }
}
