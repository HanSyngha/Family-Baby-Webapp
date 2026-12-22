// Persistent single-renderer 3D Singapore Map & Venue Front-View Canvas.
// Features:
// - Single WebGLRenderer across Overview <-> Place transitions (zero context churn, zero memory leaks)
// - Smooth aerial -> front-view camera swoop transitions
// - Adaptive quality tier (high/med/low) based on live frame-time sampling
// - Responsive aspect-aware framing for 280 / 360 / 768 / 1024 / 1920 viewports
// - Zero-overlap 3D-projected Korean pill labels with >=40px touch targets
// - Vertical page scroll preserved via touch-action: pan-y

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import * as THREE from 'three';
import type { Ticket, Venue } from '../types';
import { accessOf } from '../access';
import { buildEnvScene,
  buildPlaceScene, HORIZON_HEX, buildSgOverviewScene, type BuiltScene, type QualityTier } from './scenes';

export interface Singapore3DProps {
  /** null = Singapore aerial overview, Venue = front view of that place */
  venue: Venue | null;
  /** Active ticket (place mode only) */
  ticket: Ticket | null;
  /** Selected zone ID (place mode only) */
  selectedZoneId: string | null;
  /** Called when user taps a place in overview */
  onOpenPlace: (placeId: string) => void;
  /** Called when user taps a zone in place view */
  onSelectZone: (zoneId: string) => void;
  /** Called if WebGL fails to initialize or loses context permanently */
  onWebGLFailed: () => void;
}

interface DebugStats {
  drawCalls: number;
  triangles: number;
  quality: QualityTier;
  firstFrameMs: number | null;
  mode: 'overview' | 'place';
  placeId: string | null;
  cameraArrived: boolean;
  geometries: number;
  textures: number;
}

declare global {
  interface Window {
    __SG3D_STATS__?: DebugStats;
  }
}

interface CamPose {
  azimuth: number;
  polar: number;
  distance: number;
  target: THREE.Vector3;
}

const FOV_DEG = 30;
const FOV_RAD = (FOV_DEG * Math.PI) / 180;

function computeIdealDistance(boundsRadius: number, aspect: number, distMult: number): number {
  const halfV = FOV_RAD * 0.5;
  const halfH = Math.atan(Math.tan(halfV) * Math.max(0.42, aspect));
  const minHalf = Math.min(halfV, halfH);
  return (boundsRadius / Math.sin(minHalf)) * distMult;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function initialQuality(): QualityTier {
  // Start at 'med' (crisp contact shadows, <=1.5x DPR) for fast first-frame and instant 50-60fps
  // on mid-range mobile & tablets; adaptive sampler promotes to 'high' on fast GPUs or drops to 'low'.
  return 'med';
}

export default function Singapore3DCanvas({
  venue,
  ticket,
  selectedZoneId,
  onOpenPlace,
  onSelectZone,
  onWebGLFailed,
}: Singapore3DProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const labelRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const leaderLineRefs = useRef<Map<string, SVGLineElement>>(new Map());
  const leaderDotRefs = useRef<Map<string, SVGCircleElement>>(new Map());
  const [labelVersion, setLabelVersion] = useState(0);
  const [viewportW, setViewportW] = useState(360);
  const [isZoomed, setIsZoomed] = useState(false);

  // Latest callbacks in refs to avoid tearing down WebGL on prop updates
  const callbacksRef = useRef({ onOpenPlace, onSelectZone, onWebGLFailed });
  callbacksRef.current = { onOpenPlace, onSelectZone, onWebGLFailed };

  const ticketRef = useRef(ticket);
  ticketRef.current = ticket;
  const selectedRef = useRef(selectedZoneId);
  selectedRef.current = selectedZoneId;

  // Engine state kept outside React for 60fps zero-GC loop
  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    threeScene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    sunLight: THREE.DirectionalLight;
    built: BuiltScene | null;
    quality: QualityTier;
    curCam: CamPose;
    startCam: CamPose;
    goalCam: CamPose;
    animT: number; // 0..1
    animDur: number;
    zoomFactor: number; // 0.55..1.4
    baseDist: number;
    needsLabelUpdate: boolean;
    visible: boolean;
    startTime: number;
    firstFrameMs: number | null;
    applyQuality: (q: QualityTier) => void;
    recomputeGoalDist: (snap?: boolean) => void;
    zoomBy: (mult: number) => void;
    resetView: () => void;
  } | null>(null);

  // Build & mount single persistent WebGLRenderer
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const mountStart = performance.now();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      callbacksRef.current.onWebGLFailed();
      return;
    }

    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.className = 'sg3dCanvas';
    container.insertBefore(renderer.domElement, container.firstChild);

    const threeScene = new THREE.Scene();
    threeScene.background = new THREE.Color(0xcdeafa);
    threeScene.fog = new THREE.Fog(HORIZON_HEX, 90, 260);

    // 하늘빛 반사(환경맵) — 작은 하늘 장면을 한 번만 구워 유리·물·금속이 하늘을 비추게 한다
    const envScene = buildEnvScene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(envScene.scene, 0.03);
    pmrem.dispose();
    envScene.dispose();
    threeScene.environment = envRT.texture;
    threeScene.environmentIntensity = 0.62;

    const camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 2, 460);

    // Warm golden-hour sunlit tropical diorama lighting
    const hemi = new THREE.HemisphereLight(0xbfe0ff, 0xb9a27a, 0.42);
    threeScene.add(hemi);

    const sunLight = new THREE.DirectionalLight(0xffe2b4, 2.7);
    sunLight.position.set(-30, 34, 22);
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 120;
    sunLight.shadow.camera.left = -28;
    sunLight.shadow.camera.right = 28;
    sunLight.shadow.camera.top = 28;
    sunLight.shadow.camera.bottom = -28;
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.04;
    sunLight.shadow.intensity = 0.82;
    threeScene.add(sunLight);

    const rim = new THREE.DirectionalLight(0x9fd6ff, 0.5);
    rim.position.set(26, 14, -24);
    threeScene.add(rim);

    let shadowsOff = false;
    const applyQuality = (q: QualityTier) => {
      const dpr = window.devicePixelRatio || 1;
      const targetDpr = q === 'high' ? Math.min(dpr, 2) : q === 'med' ? Math.min(dpr, 1.6) : Math.min(dpr, 1.2);
      renderer.setPixelRatio(targetDpr);
      // 장면이 거의 안 움직이므로 그림자는 장면을 바꿀 때 한 번만 그린다(매 프레임 비용 없음)
      // 화질을 낮출 때도 해상도부터 줄이고, 그래도 느릴 때만 그림자를 끈다
      const enableShadows = !shadowsOff;
      renderer.shadowMap.enabled = enableShadows;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = true;
      sunLight.castShadow = enableShadows;
      if (engineRef.current) engineRef.current.quality = q;
    };

    const q0 = initialQuality();
    applyQuality(q0);

    const mkPose = (): CamPose => ({
      azimuth: 0.12,
      polar: 0.72,
      distance: 60,
      target: new THREE.Vector3(),
    });

    const eng = {
      renderer,
      threeScene,
      camera,
      sunLight,
      built: null as BuiltScene | null,
      quality: q0,
      curCam: mkPose(),
      startCam: mkPose(),
      goalCam: mkPose(),
      animT: 1,
      animDur: 0.7,
      zoomFactor: 1,
      baseDist: 60,
      needsLabelUpdate: true,
      visible: true,
      startTime: mountStart,
      firstFrameMs: null as number | null,
      applyQuality,
      recomputeGoalDist: (snap = false) => {
        const b = eng.built;
        if (!b) return;
        const w = Math.max(1, container.clientWidth);
        const h = Math.max(1, container.clientHeight);
        const aspect = w / h;
        const dist = computeIdealDistance(b.boundsRadius, aspect, b.defaultCam.distMult);
        eng.baseDist = dist;
        eng.goalCam.distance = dist * eng.zoomFactor;
        if (snap) {
          eng.curCam.distance = eng.goalCam.distance;
        }
        eng.needsLabelUpdate = true;
      },
      zoomBy: (mult: number) => {
        eng.zoomFactor = Math.max(0.52, Math.min(1.38, eng.zoomFactor * mult));
        eng.startCam = {
          azimuth: eng.curCam.azimuth,
          polar: eng.curCam.polar,
          distance: eng.curCam.distance,
          target: eng.curCam.target.clone(),
        };
        eng.goalCam.distance = eng.baseDist * eng.zoomFactor;
        eng.animT = 0;
        eng.animDur = 0.28;
        setIsZoomed(Math.abs(eng.zoomFactor - 1) > 0.06 || Math.abs(eng.curCam.azimuth - (eng.built?.defaultCam.azimuth ?? 0)) > 0.08);
      },
      resetView: () => {
        const b = eng.built;
        if (!b) return;
        eng.zoomFactor = 1;
        eng.startCam = {
          azimuth: eng.curCam.azimuth,
          polar: eng.curCam.polar,
          distance: eng.curCam.distance,
          target: eng.curCam.target.clone(),
        };
        eng.goalCam = {
          azimuth: b.defaultCam.azimuth,
          polar: b.defaultCam.polar,
          distance: eng.baseDist,
          target: b.defaultCam.target.clone(),
        };
        eng.animT = 0;
        eng.animDur = 0.45;
        setIsZoomed(false);
      },
    };
    engineRef.current = eng;

    const resize = () => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      setViewportW(w);
      eng.recomputeGoalDist(eng.animT >= 1);
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const io = new IntersectionObserver(
      entries => {
        eng.visible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.02 },
    );
    io.observe(container);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      callbacksRef.current.onWebGLFailed();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);

    // Reusable projection & declutter buffers (zero per-frame allocations)
    const projVec = new THREE.Vector3();
    const pinVec = new THREE.Vector3();
    const updateLabels = () => {
      const b = eng.built;
      if (!b) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;

      const offScale = Math.max(0.68, Math.min(1.25, w / 360));
      const items: {
        id: string;
        el: HTMLButtonElement;
        x: number;
        y: number;
        px: number;
        py: number;
        hw: number;
        hh: number;
        prio: number;
      }[] = [];

      for (const a of b.anchors) {
        const el = labelRefs.current.get(a.id);
        const lineEl = leaderLineRefs.current.get(a.id);
        const dotEl = leaderDotRefs.current.get(a.id);
        if (!el) continue;

        // On ultra-narrow folded phones (<320px), hide minor labels to keep scene airy
        if (w < 320 && a.minor) {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
          if (lineEl) lineEl.style.opacity = '0';
          if (dotEl) dotEl.style.opacity = '0';
          continue;
        }
        projVec.copy(a.pos).project(camera);
        if (projVec.z > 1) {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
          if (lineEl) lineEl.style.opacity = '0';
          if (dotEl) dotEl.style.opacity = '0';
          continue;
        }
        pinVec.copy(a.pinBase).project(camera);
        const px = (pinVec.x * 0.5 + 0.5) * w;
        const py = (-pinVec.y * 0.5 + 0.5) * h;

        let sx = (projVec.x * 0.5 + 0.5) * w;
        let sy = (-projVec.y * 0.5 + 0.5) * h;
        if (a.screenOffset) {
          sx += a.screenOffset[0] * offScale;
          sy += a.screenOffset[1] * offScale;
        } else if (b.mode === 'place') {
          // Lift place labels slightly above building top so landmarks stay uncovered!
          sy -= 14 * offScale;
        }

        const bw = el.offsetWidth || 64;
        const bh = el.offsetHeight || 22;
        const prio = a.id === selectedRef.current ? 3 : a.access === 'in' ? 2 : a.access === 'free' ? 1 : 0;
        items.push({ id: a.id, el, x: sx, y: sy, px, py, hw: bw * 0.5, hh: bh * 0.5, prio });
      }

      // Sort highest-priority labels first so included/selected labels hold their ideal spot
      items.sort((a, b2) => b2.prio - a.prio || a.y - b2.y);

      const padX = 5;
      const padTop = 6;
      const padBottom = 30;
      const padRight = 50; // avoid top-right zoom controls
      const gap = 3;

      const placed: {
        id: string;
        el: HTMLButtonElement;
        cx: number;
        cy: number;
        px: number;
        py: number;
        hw: number;
        hh: number;
      }[] = [];

      const hits = (cx: number, cy: number, hw: number, hh: number, skipIdx = -1) => {
        const l = cx - hw, t = cy - hh, r = cx + hw, b2 = cy + hh;
        for (let i = 0; i < placed.length; i++) {
          if (i === skipIdx) continue;
          const p = placed[i];
          if (l < p.cx + p.hw + gap && r > p.cx - p.hw - gap && t < p.cy + p.hh + gap && b2 > p.cy - p.hh - gap) {
            return true;
          }
        }
        return false;
      };

      const clampPos = (x: number, y: number, hw: number, hh: number): [number, number] => {
        const maxR = y < 102 ? w - padRight : w - padX;
        return [
          Math.max(padX + hw, Math.min(maxR - hw, x)),
          Math.max(padTop + hh, Math.min(h - padBottom - hh, y)),
        ];
      };

      // Upward-biased spiral search so colliding place labels rise into the open sky rather than covering buildings!
      const goldenAngle = 2.3999632;
      for (const it of items) {
        let [cx, cy] = clampPos(it.x, it.y, it.hw, it.hh);
        if (hits(cx, cy, it.hw, it.hh)) {
          for (let step = 1; step <= 72; step++) {
            const rad = 8 + step * 3.8;
            const ang = step * goldenAngle;
            const biasY = b.mode === 'place' ? -step * 0.55 : 0;
            const [nx, ny] = clampPos(
              it.x + Math.cos(ang) * rad * 1.2,
              it.y + Math.sin(ang) * rad * 0.85 + biasY,
              it.hw,
              it.hh,
            );
            if (!hits(nx, ny, it.hw, it.hh)) {
              cx = nx;
              cy = ny;
              break;
            }
          }
        }
        placed.push({ id: it.id, el: it.el, cx, cy, px: it.px, py: it.py, hw: it.hw, hh: it.hh });
      }

      // Final pairwise box-separation relaxation
      for (let iter = 0; iter < 14; iter++) {
        let anyHit = false;
        for (let i = 0; i < placed.length; i++) {
          for (let j = i + 1; j < placed.length; j++) {
            const a = placed[i];
            const b2 = placed[j];
            const ox = a.hw + b2.hw + gap - Math.abs(a.cx - b2.cx);
            const oy = a.hh + b2.hh + gap - Math.abs(a.cy - b2.cy);
            if (ox > 0 && oy > 0) {
              anyHit = true;
              if (oy <= ox) {
                const dir = a.cy <= b2.cy ? -1 : 1;
                const shift = oy * 0.55;
                a.cy += dir * shift;
                b2.cy -= dir * shift;
              } else {
                const dir = a.cx <= b2.cx ? -1 : 1;
                const shift = ox * 0.55;
                a.cx += dir * shift;
                b2.cx -= dir * shift;
              }
              [a.cx, a.cy] = clampPos(a.cx, a.cy, a.hw, a.hh);
              [b2.cx, b2.cy] = clampPos(b2.cx, b2.cy, b2.hw, b2.hh);
            }
          }
        }
        if (!anyHit) break;
      }

      for (const p of placed) {
        p.el.style.opacity = '1';
        p.el.style.pointerEvents = 'auto';
        p.el.style.transform = `translate3d(${(p.cx - p.hw).toFixed(1)}px, ${(p.cy - p.hh).toFixed(1)}px, 0)`;

        const lineEl = leaderLineRefs.current.get(p.id);
        const dotEl = leaderDotRefs.current.get(p.id);
        const dist = Math.hypot(p.cx - p.px, p.cy - p.py);
        const showLeader = dist > 14 && p.px >= 0 && p.px <= w && p.py >= 0 && p.py <= h;
        if (lineEl) {
          if (showLeader) {
            lineEl.setAttribute('x1', p.cx.toFixed(1));
            lineEl.setAttribute('y1', p.cy.toFixed(1));
            lineEl.setAttribute('x2', p.px.toFixed(1));
            lineEl.setAttribute('y2', p.py.toFixed(1));
            lineEl.style.opacity = '1';
          } else {
            lineEl.style.opacity = '0';
          }
        }
        if (dotEl) {
          if (showLeader) {
            dotEl.setAttribute('cx', p.px.toFixed(1));
            dotEl.setAttribute('cy', p.py.toFixed(1));
            dotEl.style.opacity = '1';
          } else {
            dotEl.style.opacity = '0';
          }
        }
      }
    };

    // Adaptive quality rolling frame-time sampler
    const frameTimes: number[] = [];
    let lastAdaptiveCheck = performance.now();
    let sampledScene: BuiltScene | null = null;
    let prevNow = performance.now();
    let rafId = 0;
    let alive = true;

    const applyCameraFromPose = (p: CamPose) => {
      const sinP = Math.sin(p.polar);
      const cosP = Math.cos(p.polar);
      camera.position.set(
        p.target.x + p.distance * sinP * Math.sin(p.azimuth),
        p.target.y + p.distance * cosP,
        p.target.z + p.distance * sinP * Math.cos(p.azimuth),
      );
      camera.lookAt(p.target);
    };

    const loop = (now: number) => {
      if (!alive) return;
      rafId = requestAnimationFrame(loop);
      if (document.hidden || !eng.visible) {
        prevNow = now;
        return;
      }

      const rawDt = now - prevNow;
      prevNow = now;
      const dt = Math.min(0.05, Math.max(0.001, rawDt * 0.001));

      // Adaptive quality check (after initial warmup, step down if FPS drops, step up on strong devices)
      // 장면을 막 바꾼 뒤 2초(셰이더 준비·비행)는 재지 않는다
      if (eng.built !== sampledScene) {
        sampledScene = eng.built;
        frameTimes.length = 0;
        lastAdaptiveCheck = now + 2000;
      }
      if (now > lastAdaptiveCheck && rawDt > 2 && rawDt < 250) {
        frameTimes.push(rawDt);
        if (frameTimes.length > 48) frameTimes.shift();
      }
      if (now - lastAdaptiveCheck > 700 && frameTimes.length >= 15) {
        lastAdaptiveCheck = now;
        const sorted = [...frameTimes].sort((a, b) => a - b);
        const med = sorted[Math.floor(sorted.length * 0.5)];
        if (med > 22 && eng.quality === 'high') {
          applyQuality('med');
          frameTimes.length = 0;
        } else if (med > 23 && eng.quality === 'med') {
          applyQuality('low');
          frameTimes.length = 0;
        } else if (med > 28 && eng.quality === 'low' && !shadowsOff) {
          shadowsOff = true;
          applyQuality('low');
          frameTimes.length = 0;
        } else if (med < 13.5 && eng.quality === 'med' && window.innerWidth >= 768) {
          applyQuality('high');
          frameTimes.length = 0;
        }
      }

      // Camera transition interpolation
      let camMoved = false;
      if (eng.animT < 1) {
        eng.animT = Math.min(1, eng.animT + dt / Math.max(0.05, eng.animDur));
        const k = easeInOutCubic(eng.animT);
        eng.curCam.azimuth = eng.startCam.azimuth + (eng.goalCam.azimuth - eng.startCam.azimuth) * k;
        eng.curCam.polar = eng.startCam.polar + (eng.goalCam.polar - eng.startCam.polar) * k;
        eng.curCam.distance = eng.startCam.distance + (eng.goalCam.distance - eng.startCam.distance) * k;
        eng.curCam.target.lerpVectors(eng.startCam.target, eng.goalCam.target, k);
        camMoved = true;
      }

      applyCameraFromPose(eng.curCam);

      const elapsed = (now - eng.startTime) * 0.001;
      eng.built?.tick(elapsed, dt);

      renderer.render(threeScene, camera);

      if (eng.firstFrameMs === null) {
        eng.firstFrameMs = Math.round(performance.now() - eng.startTime);
      }

      if (camMoved || eng.needsLabelUpdate) {
        updateLabels();
        eng.needsLabelUpdate = false;
      }

      // Expose non-intrusive telemetry for automated verification
      window.__SG3D_STATS__ = {
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        quality: eng.quality,
        firstFrameMs: eng.firstFrameMs,
        mode: eng.built?.mode ?? 'overview',
        placeId: eng.built?.placeId ?? null,
        cameraArrived: eng.animT >= 0.999,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
      };
    };

    rafId = requestAnimationFrame(loop);

    return () => {
      alive = false;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      io.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      if (eng.built) {
        threeScene.remove(eng.built.root);
        eng.built.dispose();
        eng.built = null;
      }
      envRT.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      engineRef.current = null;
    };
  }, []);

  // Swap scene & run smooth aerial <-> front-view camera transition when `venue` changes
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;

    const prevBuilt = eng.built;
    const prevMode = prevBuilt?.mode ?? null;

    // Build next scene
    const nextBuilt = venue
      ? buildPlaceScene(venue, eng.quality)
      : buildSgOverviewScene(eng.quality);

    // Apply current ticket immediately before first render so colors are right on frame 1!
    if (venue && ticketRef.current && nextBuilt.applyTicket) {
      nextBuilt.applyTicket(ticketRef.current, selectedRef.current);
    }

    // Swap in Three.js scene & cleanly dispose previous GPU resources (zero memory growth!)
    if (prevBuilt) {
      eng.threeScene.remove(prevBuilt.root);
      prevBuilt.dispose();
    }
    eng.threeScene.add(nextBuilt.root);
    eng.renderer.shadowMap.needsUpdate = true;
    eng.built = nextBuilt;
    eng.zoomFactor = 1;
    setIsZoomed(false);

    const w = Math.max(1, mountRef.current?.clientWidth ?? 360);
    const h = Math.max(1, mountRef.current?.clientHeight ?? 360);
    const goalDist = computeIdealDistance(nextBuilt.boundsRadius, w / h, nextBuilt.defaultCam.distMult);
    eng.baseDist = goalDist;
    const fog = eng.threeScene.fog as THREE.Fog;
    // 장소 화면은 배경을 일찍 흐려 주인공이 도드라지게
    fog.near = goalDist * (venue ? 1.08 : 1.2);
    fog.far = goalDist * (venue ? 2.4 : 3.4);
    // 그림자 범위를 장면 크기에 딱 맞춰 선명하게
    const t0 = nextBuilt.defaultCam.target;
    const sh = eng.sunLight.shadow.camera;
    const sr = nextBuilt.boundsRadius * 1.25;
    sh.left = sh.bottom = -sr;
    sh.right = sh.top = sr;
    sh.updateProjectionMatrix();
    eng.sunLight.position.set(t0.x - 30, 34, t0.z + 22);
    eng.sunLight.target.position.set(t0.x, 0, t0.z);
    eng.sunLight.target.updateMatrixWorld();

    eng.goalCam = {
      azimuth: nextBuilt.defaultCam.azimuth,
      polar: nextBuilt.defaultCam.polar,
      distance: goalDist,
      target: nextBuilt.defaultCam.target.clone(),
    };

    if (!prevMode) {
      // Initial page open: subtle gentle settle into aerial/front view (fast, immediate first frame)
      eng.startCam = {
        azimuth: nextBuilt.defaultCam.azimuth - 0.14,
        polar: Math.max(0.45, nextBuilt.defaultCam.polar - 0.14),
        distance: goalDist * 1.12,
        target: nextBuilt.defaultCam.target.clone(),
      };
      eng.curCam = {
        azimuth: eng.startCam.azimuth,
        polar: eng.startCam.polar,
        distance: eng.startCam.distance,
        target: eng.startCam.target.clone(),
      };
      eng.animT = 0;
      eng.animDur = 0.55;
    } else if (venue) {
      // Overview -> Place: dramatic swoop from higher aerial angle down into front view!
      eng.startCam = {
        azimuth: nextBuilt.defaultCam.azimuth - 0.35,
        polar: 0.42, // high aerial entry
        distance: goalDist * 1.48,
        target: new THREE.Vector3(0, 0.2, 0),
      };
      eng.curCam = {
        azimuth: eng.startCam.azimuth,
        polar: eng.startCam.polar,
        distance: eng.startCam.distance,
        target: eng.startCam.target.clone(),
      };
      eng.animT = 0;
      eng.animDur = 1.1;
    } else {
      // Place -> Overview: pull back up to Singapore aerial view
      eng.startCam = {
        azimuth: nextBuilt.defaultCam.azimuth + 0.22,
        polar: 1.05,
        distance: goalDist * 0.62,
        target: nextBuilt.defaultCam.target.clone(),
      };
      eng.curCam = {
        azimuth: eng.startCam.azimuth,
        polar: eng.startCam.polar,
        distance: eng.startCam.distance,
        target: eng.startCam.target.clone(),
      };
      eng.animT = 0;
      eng.animDur = 1.0;
    }

    eng.needsLabelUpdate = true;
    setLabelVersion(v => v + 1);
  }, [venue]);

  // Apply ticket & selected zone highlights instantly (zero scene rebuild!)
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng || !eng.built || !venue || !ticket) return;
    eng.built.applyTicket?.(ticket, selectedZoneId);
    eng.renderer.shadowMap.needsUpdate = true;
    eng.needsLabelUpdate = true;
    setLabelVersion(v => v + 1);
  }, [venue, ticket, selectedZoneId]);

  // Pointer orbit, pinch zoom, and tap raycasting (preserving vertical page scroll!)
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const activePts = new Map<number, { x: number; y: number }>();
    let dragStart: { x: number; y: number; az0: number; pol0: number; moved: boolean; onLabel: boolean } | null = null;
    let pinchStart: { d0: number; z0: number; a0: number; az0: number } | null = null;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      // 이름표 위에서 시작한 손가락도 돌리기·확대에 쓴다(폰은 이름표가 화면을 많이 차지한다). 누르기는 이름표가 처리.
      if (target.closest('.sg3dCtrl')) return;
      const onLabel = !!target.closest('.sg3dLabel');
      activePts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const eng = engineRef.current;
      if (!eng) return;

      if (activePts.size === 1) {
        dragStart = {
          x: e.clientX,
          y: e.clientY,
          az0: eng.curCam.azimuth,
          pol0: eng.curCam.polar,
          moved: false,
          onLabel,
        };
      } else if (activePts.size === 2) {
        const [a, b] = [...activePts.values()];
        pinchStart = {
          d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
          z0: eng.zoomFactor,
          a0: Math.atan2(b.y - a.y, b.x - a.x),
          az0: eng.curCam.azimuth,
        };
        dragStart = null;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!activePts.has(e.pointerId)) return;
      activePts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const eng = engineRef.current;
      if (!eng || !eng.built) return;

      if (activePts.size >= 2 && pinchStart) {
        const [a, b] = [...activePts.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        const nextZ = Math.max(0.52, Math.min(1.38, pinchStart.z0 * (pinchStart.d0 / dist)));
        eng.zoomFactor = nextZ;
        eng.curCam.distance = eng.baseDist * nextZ;
        eng.goalCam.distance = eng.curCam.distance;
        // 두 손가락을 비틀면 회전(2026-12-21 승하: "두손가락 터치로 회전이 안되네")
        let da = Math.atan2(b.y - a.y, b.x - a.x) - pinchStart.a0;
        while (da > Math.PI) da -= 2 * Math.PI;
        while (da < -Math.PI) da += 2 * Math.PI;
        const baseAz = eng.built.defaultCam.azimuth;
        const nextAz = Math.max(baseAz - 1.15, Math.min(baseAz + 1.15, pinchStart.az0 + da));
        eng.curCam.azimuth = nextAz;
        eng.goalCam.azimuth = nextAz;
        eng.animT = 1;
        eng.needsLabelUpdate = true;
        setIsZoomed(true);
        return;
      }

      if (dragStart && activePts.size === 1) {
        const dx = e.clientX - dragStart.x;
        const dy = e.clientY - dragStart.y;
        if (Math.hypot(dx, dy) > 7) dragStart.moved = true;
        // Orbit horizontally (vertical touch scroll is handled natively by touch-action: pan-y!)
        if (dragStart.moved && (Math.abs(dx) > Math.abs(dy) * 0.7 || e.pointerType === 'mouse')) {
          const baseAz = eng.built.defaultCam.azimuth;
          const nextAz = Math.max(baseAz - 1.15, Math.min(baseAz + 1.15, dragStart.az0 - dx * 0.0065));
          eng.curCam.azimuth = nextAz;
          eng.goalCam.azimuth = nextAz;
          if (e.pointerType === 'mouse') {
            const nextPol = Math.max(0.45, Math.min(1.18, dragStart.pol0 - dy * 0.004));
            eng.curCam.polar = nextPol;
            eng.goalCam.polar = nextPol;
          }
          eng.animT = 1;
          eng.needsLabelUpdate = true;
          setIsZoomed(true);
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!activePts.has(e.pointerId)) return;
      activePts.delete(e.pointerId);

      // Tap -> Raycast pick place or zone!
      if (dragStart && !dragStart.moved && !dragStart.onLabel && activePts.size === 0) {
        const eng = engineRef.current;
        if (eng && eng.built) {
          const rect = el.getBoundingClientRect();
          ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(ndc, eng.camera);
          const hits = raycaster.intersectObjects(eng.built.pickables, true);
          for (const h of hits) {
            const pid = h.object.userData.placeId as string | undefined;
            const zid = h.object.userData.zoneId as string | undefined;
            if (pid && eng.built.mode === 'overview') {
              callbacksRef.current.onOpenPlace(pid);
              break;
            }
            if (zid && eng.built.mode === 'place') {
              callbacksRef.current.onSelectZone(zid);
              break;
            }
          }
        }
      }

      if (activePts.size === 0) {
        dragStart = null;
        pinchStart = null;
      }
    };

    const onWheel = (e: WheelEvent) => {
      const eng = engineRef.current;
      if (!eng) return;
      if (!e.ctrlKey && Math.abs(eng.zoomFactor - 1) < 0.05) return;
      e.preventDefault();
      const mult = Math.exp(e.deltaY * (e.ctrlKey ? 0.008 : 0.002));
      eng.zoomFactor = Math.max(0.52, Math.min(1.38, eng.zoomFactor * mult));
      eng.curCam.distance = eng.baseDist * eng.zoomFactor;
      eng.goalCam.distance = eng.curCam.distance;
      eng.animT = 1;
      eng.needsLabelUpdate = true;
      setIsZoomed(Math.abs(eng.zoomFactor - 1) > 0.05);
    };

    el.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    el.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      el.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  const setLabelRef = useCallback((id: string, node: HTMLButtonElement | null) => {
    if (node) labelRefs.current.set(id, node);
    else labelRefs.current.delete(id);
  }, []);

  const setLeaderLineRef = useCallback((id: string, node: SVGLineElement | null) => {
    if (node) leaderLineRefs.current.set(id, node);
    else leaderLineRefs.current.delete(id);
  }, []);

  const setLeaderDotRef = useCallback((id: string, node: SVGCircleElement | null) => {
    if (node) leaderDotRefs.current.set(id, node);
    else leaderDotRefs.current.delete(id);
  }, []);

  const anchors = engineRef.current?.built?.anchors ?? [];
  const isNarrow = viewportW < 420;
  const activeColor = ticket?.color ?? '#E0457B';

  return (
    <div
      ref={mountRef}
      data-no-tab-swipe
      className={`sg3dViewport${venue ? ' isPlace' : ' isOverview'}`}
      style={{ '--oz-c': activeColor } as CSSProperties}
      data-label-v={labelVersion}
    >
      {/* Crisp thin SVG leader lines connecting floating tags to their 3D landmarks */}
      <svg className="sg3dLeaders" aria-hidden="true">
        {anchors.map(a => {
          const zone = venue ? venue.zones.find(z => z.id === a.id) : null;
          const acc = zone && ticket ? accessOf(zone, ticket) : 'in';
          const cls = venue ? `sg3dLeader oz-${acc}` : 'sg3dLeader isPlacePin';
          return (
            <g key={a.id} className={cls}>
              <line ref={n => setLeaderLineRef(a.id, n)} />
              <circle ref={n => setLeaderDotRef(a.id, n)} r={2.8} />
            </g>
          );
        })}
      </svg>

      {/* Projected interactive 3D labels */}
      <div className="sg3dLabels" aria-hidden={false}>
        {anchors.map(a => {
          if (!venue) {
            return (
              <button
                key={a.id}
                ref={n => setLabelRef(a.id, n)}
                type="button"
                className="sg3dLabel sg3dPlaceLabel"
                onClick={() => onOpenPlace(a.id)}
              >
                <span className="sg3dEmoji" aria-hidden="true">{a.emoji}</span>
                <span>{isNarrow ? a.shortText : a.text}</span>
              </button>
            );
          }

          const zone = venue.zones.find(z => z.id === a.id);
          const acc = zone && ticket ? accessOf(zone, ticket) : 'out';
          const isSel = selectedZoneId === a.id;
          return (
            <button
              key={a.id}
              ref={n => setLabelRef(a.id, n)}
              type="button"
              className={`sg3dLabel sg3dZoneLabel oz-${acc}${isSel ? ' isSel' : ''}${acc !== 'in' && !isSel ? ' isDot' : ''}`}
              onClick={() => onSelectZone(a.id)}
              aria-label={`${a.text} — ${acc === 'in' ? '입장 가능' : acc === 'free' ? '무료' : '이 표로 안 됨'}`}
            >
              <span className="sg3dEmoji" aria-hidden="true">
                {a.emoji}
              </span>
              {acc === 'out' && <span className="sg3dLock" aria-hidden="true">{a.evening ? '🌙' : '🔒'}</span>}
              {(acc === 'in' || isSel) && <span>{a.shortText}</span>}
            </button>
          );
        })}
      </div>

      {/* On-screen camera controls (>=40px touch targets) */}
      <div className="sg3dCtrl">
        <button type="button" onClick={() => engineRef.current?.zoomBy(0.76)} aria-label="확대">+</button>
        <button type="button" onClick={() => engineRef.current?.zoomBy(1.28)} aria-label="축소">−</button>
        {isZoomed && (
          <button type="button" className="sg3dReset" onClick={() => engineRef.current?.resetView()} aria-label="정면 보기">
            {venue ? '정면' : '전체'}
          </button>
        )}
      </div>

      {/* Subtle bottom guidance pill */}
      <span className="sg3dHint">
        {venue ? '좌우로 돌려 보기 · 구역을 누르면 자세히' : '장소를 누르면 정면 지도로 이동'}
      </span>
    </div>
  );
}
