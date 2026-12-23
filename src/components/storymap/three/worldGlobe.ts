// '세계' 전체 경로 모드 전용 3D 구형 지구본 시스템:
// - 외부 주소 없이 자체 타일 API(/api/story-tiles/sat/2/{x}/{y}.webp) 16장을 1024×1024 캔버스에 이어 붙여
//   진짜 3D 구체 위에 메르카토르 UV로 정밀 투영(Sentinel-2 cloudless 2022).
// - 우주 별빛 배경 + 둥근 지구 가장자리 푸른 대기 글로우 + 겹겹이 빛나는 대권 비행 호 + 도시 마커 점 + 이름표 투영.

import * as THREE from 'three';
import type { StoryChapter } from '../../../api';
import { DEG2RAD, MAX_MERC_LAT } from './coords';
import type { ProjectedLabel } from './pinsAndLabels';

const GLOBE_RADIUS = 100;

/** 위경도(deg)와 고도 오프셋을 3D 지구 구체 위 직교 좌표로 변환한다(Y=북극, +X=경도0°, -Z=동경90°). */
function lngLatToSphere(lngDeg: number, latDeg: number, radius: number, out = new THREE.Vector3()): THREE.Vector3 {
  const lat = Math.max(-85, Math.min(85, latDeg)) * DEG2RAD;
  const lng = lngDeg * DEG2RAD;
  const cosLat = Math.cos(lat);
  // Three.js SphereGeometry UV u=0.5 → lng=0°, u=1 → lng=+180° 와 일치하도록 배치
  out.set(
    -Math.cos(lng) * cosLat * radius,
    Math.sin(lat) * radius,
    Math.sin(lng) * cosLat * radius,
  );
  return out;
}

const GLOBE_VERT = /* glsl */ `
  varying vec3 vNormalWorld;
  varying vec3 vPosWorld;
  varying vec3 vUnitPos;

  void main() {
    vUnitPos = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPosWorld = wp.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const GLOBE_FRAG = /* glsl */ `
  uniform sampler2D uSatAtlas;
  uniform vec3 uSunDir;

  varying vec3 vNormalWorld;
  varying vec3 vPosWorld;
  varying vec3 vUnitPos;

  void main() {
    vec3 n = normalize(vUnitPos);
    // 3D 구면 단위 벡터 → 위경도 → 표준 XYZ 웹 메르카토르 UV(flipY=false 기준 V=0 북, V=1 남)
    float lat = asin(clamp(n.y, -0.996, 0.996));
    float lng = atan(n.z, -n.x); // -PI..+PI (lng=0 -> -X, 동쪽 +90° -> +Z)
    float u = fract(lng / 6.2831853 + 0.5);
    float sinLat = sin(clamp(lat, -1.4844, 1.4844));
    float mercY = 0.5 * log((1.0 + sinLat) / max(1e-5, 1.0 - sinLat));
    float v = clamp(0.5 - mercY / 6.2831853, 0.002, 0.998);

    vec3 satRaw = texture2D(uSatAtlas, vec2(u, v)).rgb;

    // 2022 위성 색 보정(어두운 육지는 생생하게, 사막·눈은 과노출 방지, 바다는 맑은 사파이어)
    float rawLuma = dot(satRaw, vec3(0.299, 0.587, 0.114));
    float isOcean = smoothstep(0.015, -0.015, satRaw.r - satRaw.b * 0.92) * smoothstep(0.24, 0.06, satRaw.r);
    float brightDamp = smoothstep(0.12, 0.44, rawLuma);
    float gain = mix(2.35, 1.08, brightDamp);
    vec3 land = pow(max(satRaw * gain, vec3(0.0)), vec3(mix(0.84, 0.98, brightDamp)));
    float luma = dot(land, vec3(0.30, 0.59, 0.11));
    land = mix(vec3(luma), land, mix(1.18, 1.04, brightDamp)) * mix(vec3(1.03, 1.00, 0.95), vec3(1.0), brightDamp);
    land = land / (vec3(1.0) + max(land - vec3(0.76), vec3(0.0)) * 0.5);

    vec3 ocean = mix(vec3(0.025, 0.145, 0.32), vec3(0.048, 0.255, 0.46), clamp(satRaw.b * 2.2, 0.0, 1.0));
    vec3 albedo = mix(land, ocean, isOcean * 0.86);

    vec3 nw = normalize(vNormalWorld);
    vec3 viewDir = normalize(cameraPosition - vPosWorld);
    float ndl = dot(nw, normalize(uSunDir));
    float sunLit = smoothstep(-0.22, 0.85, ndl);

    // 따뜻한 태양광 + 우주 반대편의 부드러운 푸른 감청빛
    vec3 col = albedo * (vec3(0.22, 0.30, 0.44) + vec3(1.08, 1.02, 0.94) * sunLit);

    // 바다 위 은은한 태양 광택
    vec3 halfV = normalize(normalize(uSunDir) + viewDir);
    float spec = pow(max(dot(nw, halfV), 0.0), 64.0) * isOcean * 0.28 * sunLit;
    col += vec3(0.95, 0.96, 1.0) * spec;

    // 둥근 지구 가장자리 푸른 대기 산란 띠(Atmospheric Fresnel rim)
    float rim = pow(1.0 - max(dot(nw, viewDir), 0.0), 3.1);
    col += vec3(0.26, 0.68, 1.0) * rim * (0.48 + 0.55 * sunLit);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class WorldGlobeSystem {
  public readonly group = new THREE.Group();
  private atlasCanvas: HTMLCanvasElement;
  private atlasCtx: CanvasRenderingContext2D;
  private atlasTex: THREE.CanvasTexture;
  private atlasStarted = false;
  private atlasLoadedCount = 0;

  private globeMesh: THREE.Mesh;
  private haloMesh: THREE.Mesh;
  private starsMesh: THREE.Points;
  private arcsGroup = new THREE.Group();
  private dotsMesh: THREE.InstancedMesh;

  // 카메라 구면 좌표(중심 경도·위도 + 거리)
  public camLngDeg = 74;
  public camLatDeg = 32;
  public camDist = 295;
  private targetLngDeg = 74;
  private targetLatDeg = 32;
  private initializedPose = false;

  private chapters: StoryChapter[];
  private projVec = new THREE.Vector3();
  private tmpNormal = new THREE.Vector3();
  private tmpCamDir = new THREE.Vector3();

  constructor(chapters: StoryChapter[]) {
    this.chapters = chapters;
    this.group.visible = false;

    // 1) z=2 타일 4×4(16장)을 이어 붙일 1024×1024 자체 아틀라스 캔버스
    this.atlasCanvas = document.createElement('canvas');
    this.atlasCanvas.width = 1024;
    this.atlasCanvas.height = 1024;
    this.atlasCtx = this.atlasCanvas.getContext('2d')!;
    this.atlasCtx.fillStyle = '#0c2e54';
    this.atlasCtx.fillRect(0, 0, 1024, 1024);

    this.atlasTex = new THREE.CanvasTexture(this.atlasCanvas);
    this.atlasTex.colorSpace = THREE.SRGBColorSpace;
    this.atlasTex.flipY = false;
    this.atlasTex.wrapS = THREE.RepeatWrapping;
    this.atlasTex.wrapT = THREE.ClampToEdgeWrapping;
    this.atlasTex.anisotropy = 8;

    // 2) 지구 구체 본체
    const sphereGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 72, 48);
    const sphereMat = new THREE.ShaderMaterial({
      vertexShader: GLOBE_VERT,
      fragmentShader: GLOBE_FRAG,
      uniforms: {
        uSatAtlas: { value: this.atlasTex },
        uSunDir: { value: new THREE.Vector3(-0.35, 0.48, 0.80).normalize() },
      },
    });
    this.globeMesh = new THREE.Mesh(sphereGeo, sphereMat);
    this.group.add(this.globeMesh);

    // 3) 지구 외곽 푸른 대기 글로우 껍질
    const haloGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.055, 48, 32);
    const haloMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        varying vec3 vNormalW;
        varying vec3 vViewDir;
        void main() {
          float rim = pow(clamp(0.68 - dot(normalize(vNormalW), normalize(vViewDir)), 0.0, 1.0), 2.8);
          vec3 col = mix(vec3(0.16, 0.54, 1.0), vec3(0.55, 0.88, 1.0), rim);
          gl_FragColor = vec4(col * rim * 1.65, rim * 0.92);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.haloMesh = new THREE.Mesh(haloGeo, haloMat);
    this.group.add(this.haloMesh);

    // 4) 깊은 우주 별빛 입자 배경(1드로콜)
    const starCount = 700;
    const starPos = new Float32Array(starCount * 3);
    let seed = 9187;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < starCount; i++) {
      const u = rng();
      const v = rng();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const r = 900 + rng() * 500;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi);
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xdbeeff,
      size: 2.2,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.starsMesh = new THREE.Points(starGeo, starMat);
    this.group.add(this.starsMesh);

    // 5) 겹겹이 빛나는 3D 대권 비행 호 + 육로 호 구축
    this.group.add(this.arcsGroup);
    this.dotsMesh = this.buildArcsAndDots();
    this.group.add(this.dotsMesh);
    this.computeInitialCenter();
  }

  /** 중복 지역(예: 서울 다수 장)을 묶어 권역별 대표 지점의 중심을 계산 → 한국·유럽·동남아가 한 반구에 모두 담김. */
  private computeInitialCenter(): void {
    const stops = this.chapters.flatMap(c => c.stops);
    if (!stops.length) return;
    // 18° 이상 떨어진 권역 대표점만 추출해 한 지역에 치우치지 않게 평균
    const clusters: Array<{ lat: number; lng: number }> = [];
    for (const s of stops) {
      const dup = clusters.some(c => Math.hypot(c.lat - s.lat, c.lng - s.lng) < 18);
      if (!dup) clusters.push({ lat: s.lat, lng: s.lng });
    }
    let sx = 0, sy = 0, sz = 0;
    const v = new THREE.Vector3();
    for (const c of clusters) {
      lngLatToSphere(c.lng, c.lat, 1, v);
      sx += v.x;
      sy += v.y;
      sz += v.z;
    }
    const avg = new THREE.Vector3(sx, sy, sz).normalize();
    this.targetLatDeg = Math.max(-40, Math.min(48, Math.asin(avg.y) / DEG2RAD));
    this.targetLngDeg = Math.atan2(avg.z, -avg.x) / DEG2RAD;
    this.camLngDeg = this.targetLngDeg;
    this.camLatDeg = this.targetLatDeg;
  }

  private buildArcsAndDots(): THREE.InstancedMesh {
    const dotGeo = new THREE.SphereGeometry(1, 12, 10);
    const dotMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const dots = new THREE.InstancedMesh(dotGeo, dotMat, 360);
    const dummy = new THREE.Object3D();
    const colPlane = new THREE.Color(0x52e0ff);
    const colTrip = new THREE.Color(0xff9b4a);
    const colDay = new THREE.Color(0xff6b3d);

    let dotIdx = 0;
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();

    // 비행 호는 3겹(눈부신 흰 심 + 시안 중광 + 부드러운 외곽 가산 글로우)으로 겹겹이 빛나게 표현
    const flightCoreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const flightMidMat = new THREE.MeshBasicMaterial({
      color: 0x4ae0ff,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const flightGlowMat = new THREE.MeshBasicMaterial({
      color: 0x2698ff,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const overseasLinkCoreMat = new THREE.MeshBasicMaterial({ color: 0xfff0c8 });
    const overseasLinkGlowMat = new THREE.MeshBasicMaterial({
      color: 0xff944d,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const landCoreMat = new THREE.MeshBasicMaterial({ color: 0xffd28a });
    const landGlowMat = new THREE.MeshBasicMaterial({
      color: 0xff6236,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });

    const addGreatCircleArc = (
      aLat: number,
      aLng: number,
      bLat: number,
      bLng: number,
      style: 'plane' | 'overseasLink' | 'land',
      layerOffset: number,
    ) => {
      lngLatToSphere(aLng, aLat, 1, pA);
      lngLatToSphere(bLng, bLat, 1, pB);
      const angle = Math.acos(Math.max(-1, Math.min(1, pA.dot(pB))));
      if (angle < 0.002) return;

      const isHigh = style !== 'land';
      const lift = isHigh
        ? Math.min(34, 7 + angle * 25) + layerOffset
        : Math.min(7, 1.1 + angle * 8);
      const segs = isHigh ? 48 : 18;
      const pts: THREE.Vector3[] = [];
      const sinA = Math.max(1e-5, Math.sin(angle));
      for (let k = 0; k <= segs; k++) {
        const t = k / segs;
        const w0 = Math.sin((1 - t) * angle) / sinA;
        const w1 = Math.sin(t * angle) / sinA;
        const dir = new THREE.Vector3(
          pA.x * w0 + pB.x * w1,
          pA.y * w0 + pB.y * w1,
          pA.z * w0 + pB.z * w1,
        ).normalize();
        const h = GLOBE_RADIUS + 0.45 + Math.sin(Math.PI * t) * lift;
        pts.push(dir.multiplyScalar(h));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      if (style === 'plane') {
        this.arcsGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, segs, 0.56, 6, false), flightCoreMat));
        this.arcsGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, segs, 1.35, 6, false), flightMidMat));
        this.arcsGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, segs, 2.75, 6, false), flightGlowMat));
      } else if (style === 'overseasLink') {
        this.arcsGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, segs, 0.46, 6, false), overseasLinkCoreMat));
        this.arcsGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, segs, 1.55, 6, false), overseasLinkGlowMat));
      } else {
        this.arcsGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, segs, 0.42, 6, false), landCoreMat));
        this.arcsGroup.add(new THREE.Mesh(new THREE.TubeGeometry(curve, segs, 1.05, 6, false), landGlowMat));
      }
    };

    // 기준 국내 거점(해외 장에 출발 항공 구간이 없을 때 세계 지구본에서 출발 연결 호로 표현)
    const homeStop = this.chapters.find(c => !c.overseas && c.stops.length > 0)?.stops[0];

    for (let ci = 0; ci < this.chapters.length; ci++) {
      const ch = this.chapters[ci];
      const dotCol = ch.overseas ? colPlane : ch.kind === 'trip' ? colTrip : colDay;

      for (let si = 0; si < ch.stops.length && dotIdx < 360; si++) {
        const st = ch.stops[si];
        lngLatToSphere(st.lng, st.lat, GLOBE_RADIUS + 0.55, pA);
        dummy.position.copy(pA);
        dummy.scale.setScalar(si === 0 ? 1.55 : 0.95);
        dummy.updateMatrix();
        dots.setMatrixAt(dotIdx, dummy.matrix);
        dots.setColorAt(dotIdx, dotCol);
        dotIdx++;
      }

      let hasPlaneLeg = false;
      for (let li = 0; li < ch.legs.length; li++) {
        const leg = ch.legs[li];
        const a = ch.stops[leg.from];
        const b = ch.stops[leg.to];
        if (!a || !b) continue;
        if (leg.mode === 'plane') hasPlaneLeg = true;
        addGreatCircleArc(a.lat, a.lng, b.lat, b.lng, leg.mode === 'plane' ? 'plane' : 'land', (ci % 3) * 2.2);
      }
      // 해외 여행인데 첫 구간이 항공이 아니면(예: 현지 선착장 시작) 본국에서 날아간 여정 호를 은은히 이어 겹겹이 빛나는 세계 항로 완성
      if (ch.overseas && !hasPlaneLeg && homeStop && ch.stops[0]) {
        addGreatCircleArc(homeStop.lat, homeStop.lng, ch.stops[0].lat, ch.stops[0].lng, 'overseasLink', 2.4 + (ci % 3) * 1.8);
      }
    }

    dots.count = dotIdx;
    dots.instanceMatrix.needsUpdate = true;
    if (dots.instanceColor) dots.instanceColor.needsUpdate = true;
    return dots;
  }

  /** 로컬 타일 API에서 z=2(4×4=16장) 위성 타일을 비동기로 받아 지구본 텍스처를 완성한다. */
  public ensureAtlasLoaded(): void {
    if (this.atlasStarted) return;
    this.atlasStarted = true;
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        fetch(`/api/story-tiles/sat/2/${x}/${y}.webp`)
          .then(r => (r.ok ? r.blob() : Promise.reject()))
          .then(blob => createImageBitmap(blob, { imageOrientation: 'none' }))
          .then(bmp => {
            this.atlasCtx.drawImage(bmp, x * 256, y * 256, 256, 256);
            bmp.close();
            this.atlasLoadedCount++;
            this.atlasTex.needsUpdate = true;
          })
          .catch(() => {});
      }
    }
  }

  public get atlasPending(): number {
    return this.atlasStarted ? Math.max(0, 16 - this.atlasLoadedCount) : 0;
  }

  public applyDrag(dxPx: number, dyPx: number, w: number, h: number): void {
    const s = Math.max(240, Math.min(w, h));
    this.camLngDeg -= (dxPx / s) * 145;
    this.camLatDeg = Math.max(-72, Math.min(72, this.camLatDeg + (dyPx / s) * 115));
  }

  public applyZoom(factor: number): void {
    this.camDist = Math.max(155, Math.min(540, this.camDist * factor));
  }

  public snapToDefault(aspect: number): void {
    this.camLngDeg = this.targetLngDeg;
    this.camLatDeg = this.targetLatDeg;
    // 모바일 세로 화면에서도 둥근 지구 전체와 좌우 대기 림·한국~유럽 비행 호가 넉넉히 들어오도록 거리 조정
    this.camDist = aspect < 0.65 ? 465 : aspect < 1.0 ? 345 : 275;
    this.initializedPose = true;
  }

  /**
   * 세계 3D 지구본 카메라 배치 및 앞면(보이는 반구)의 대표 이름표 최대 6개 투영.
   */
  public update(params: {
    camera: THREE.PerspectiveCamera;
    viewportW: number;
    viewportH: number;
    chapterIdx: number;
    manual: boolean;
    dt: number;
  }): ProjectedLabel[] {
    const { camera, viewportW, viewportH, chapterIdx, manual, dt } = params;
    this.ensureAtlasLoaded();

    const aspect = Math.max(0.35, viewportW / Math.max(1, viewportH));
    if (!this.initializedPose) {
      this.snapToDefault(aspect);
    }
    if (!manual) {
      const targetDist = aspect < 0.65 ? 465 : aspect < 1.0 ? 345 : 275;
      const a = 1 - Math.exp(-dt * 5.5);
      this.camDist += (targetDist - this.camDist) * a;
      this.camLngDeg += (this.targetLngDeg - this.camLngDeg) * a;
      this.camLatDeg += (this.targetLatDeg - this.camLatDeg) * a;
    }

    camera.fov = 38;
    camera.aspect = aspect;
    camera.near = 2;
    camera.far = 3000;
    camera.clearViewOffset();
    camera.updateProjectionMatrix();

    lngLatToSphere(this.camLngDeg, this.camLatDeg, this.camDist, camera.position);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    // 지구본 정면 조명이 항상 보기 좋게(카메라 왼쪽 위 약 35°에서 비춤)
    this.tmpCamDir.copy(camera.position).normalize();
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), this.tmpCamDir).normalize();
    const sunDir = this.tmpCamDir.clone().multiplyScalar(0.82).addScaledVector(right, -0.45).add(new THREE.Vector3(0, 0.36, 0)).normalize();
    ((this.globeMesh.material as THREE.ShaderMaterial).uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);

    // 지구 앞면에 있는 대표 장 이름표(최대 6개, 겹침 방지) 투영
    const raw: ProjectedLabel[] = [];
    for (let ci = 0; ci < this.chapters.length; ci++) {
      const ch = this.chapters[ci];
      // 해외 여행은 대표 목적지(예: 취리히/루체른, 레당섬)에 이름표를 띄워 한국과 덜 겹치게
      const pickIdx = ch.overseas && ch.stops.length > 1 ? Math.min(ch.stops.length - 1, 1) : 0;
      const st = ch.stops[pickIdx];
      if (!st) continue;
      lngLatToSphere(st.lng, st.lat, GLOBE_RADIUS + 2.2, this.projVec);
      this.tmpNormal.copy(this.projVec).normalize();
      if (this.tmpNormal.dot(this.tmpCamDir) < 0.16) continue; // 지구 뒷면 숨김

      this.projVec.project(camera);
      if (this.projVec.z < -1 || this.projVec.z > 1) continue;
      const sx = (this.projVec.x * 0.5 + 0.5) * viewportW;
      const sy = (-this.projVec.y * 0.5 + 0.5) * viewportH;
      if (sx < 10 || sx > viewportW - 10 || sy < 92 || sy > viewportH - 106) continue;

      raw.push({
        id: `gl-${ci}`,
        text: ch.title,
        subText: ch.date.replace(/-/g, '.'),
        x: sx,
        y: sy,
        isPrimary: ci === chapterIdx,
        chapterIdx: ci,
        stopIdx: pickIdx,
        opacity: 1,
      });
    }

    const out: ProjectedLabel[] = [];
    const sorted = raw.sort((a, b) => (b.isPrimary ? 1 : 0) - (a.isPrimary ? 1 : 0));
    const padX = Math.min(82, viewportW * 0.24);
    for (const lb of sorted) {
      const x = Math.max(padX, Math.min(viewportW - padX, lb.x));
      const y = Math.max(106, Math.min(viewportH - 116, lb.y - 12));
      const collides = out.some(o => Math.abs(o.x - x) < 112 && Math.abs(o.y - y) < 42);
      if (collides && !lb.isPrimary) continue;
      out.push({ ...lb, x, y });
      if (out.length >= 6) break;
    }
    return out;
  }

  public dispose(): void {
    this.atlasTex.dispose();
    this.globeMesh.geometry.dispose();
    (this.globeMesh.material as THREE.Material).dispose();
    this.haloMesh.geometry.dispose();
    (this.haloMesh.material as THREE.Material).dispose();
    this.starsMesh.geometry.dispose();
    (this.starsMesh.material as THREE.Material).dispose();
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    this.arcsGroup.traverse(o => {
      if (o instanceof THREE.Mesh) {
        geos.add(o.geometry);
        mats.add(o.material as THREE.Material);
      }
    });
    geos.forEach(g => g.dispose());
    mats.forEach(m => m.dispose());
    this.dotsMesh.geometry.dispose();
    (this.dotsMesh.material as THREE.Material).dispose();
  }
}

export { MAX_MERC_LAT };
