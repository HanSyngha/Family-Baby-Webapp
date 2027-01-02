import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type User } from '../api';
import { hasWebGL } from '../components/outings/map3d/webgl';
import { computeSolarState, formatHour, type SolarFrameState } from '../components/housetour/solarPhysics';
import type {
  ConditionGrade,
  FixtureDef,
  FixtureInspectInfo,
  FloorMaterialKey,
  HouseTourComment,
  HouseTourData,
  HouseTourScore,
  PanoHotspot,
  TourProperty,
} from '../components/housetour/types';
import './HouseTour.css';

const MatterportCanvas = lazy(() => import('../components/housetour/MatterportCanvas'));
const HouseTourCanvas = lazy(() => import('../components/housetour/HouseTourCanvas'));

type TourMode = 'walk' | 'pano' | 'floorplan';
type TourModeInput = TourMode | 'dollhouse';

interface ActiveInspection {
  label: string;
  inspect: FixtureInspectInfo;
  openSnapFile?: string;
  closedSnapFile?: string;
}

const FLOOR_FILL_MAP: Record<FloorMaterialKey, string> = {
  marble_beige: 'rgba(232, 220, 198, 0.22)',
  marble_white: 'rgba(241, 245, 249, 0.22)',
  parquet_honey: 'rgba(196, 146, 86, 0.24)',
  oak_light: 'rgba(214, 180, 134, 0.24)',
  granite_black: 'rgba(71, 85, 105, 0.34)',
  travertine_beige: 'rgba(210, 192, 166, 0.24)',
  deck_dark: 'rgba(56, 189, 248, 0.20)',
  tile_kitchen_cream: 'rgba(236, 228, 208, 0.20)',
  tile_grey_matte: 'rgba(148, 163, 184, 0.22)',
};

function FloorplanModeView({
  property,
  activeNodeId,
  solarState,
  onEnterRoomNode,
  onEnterRoomSpot,
}: {
  property: TourProperty;
  activeNodeId: string;
  solarState: SolarFrameState | null;
  onEnterRoomNode: (nodeId: string) => void;
  onEnterRoomSpot: (x: number, z: number, yawDeg: number) => void;
}) {
  const { minX, maxX, minZ, maxZ } = useMemo(() => {
    let x1 = Infinity;
    let x2 = -Infinity;
    let z1 = Infinity;
    let z2 = -Infinity;
    for (const r of property.rooms) {
      x1 = Math.min(x1, r.x1, r.x2);
      x2 = Math.max(x2, r.x1, r.x2);
      z1 = Math.min(z1, r.z1, r.z2);
      z2 = Math.max(z2, r.z1, r.z2);
    }
    return { minX: x1 - 1.1, maxX: x2 + 1.1, minZ: z1 - 1.1, maxZ: z2 + 1.1 };
  }, [property]);

  // Scale metric coordinates by 100 (cm) so SVG fontSize uses normal 20-34px values (zero Chromium sub-pixel text squishing!)
  const S = 100;
  const vw = Math.max(6, maxX - minX) * S;
  const vh = Math.max(6, maxZ - minZ) * S;
  const cxPlan = (minX + maxX) * 0.5;
  const czPlan = (minZ + maxZ) * 0.5;
  const panoNodes = property.panoNodes ?? [];

  // Solar ray indicator on 2D floorplan
  const sunArrow = useMemo(() => {
    if (!solarState || solarState.altitudeDeg <= 1) return null;
    const rad = ((solarState.azimuthDeg - property.solar.planNorthDeg) * Math.PI) / 180;
    const sx = Math.sin(rad);
    const sz = -Math.cos(rad);
    const rOuter = (Math.max(vw, vh) / S) * 0.48;
    const rInner = (Math.max(vw, vh) / S) * 0.34;
    return {
      x1: (cxPlan + sx * rOuter) * S,
      y1: (czPlan + sz * rOuter) * S,
      x2: (cxPlan + sx * rInner) * S,
      y2: (czPlan + sz * rInner) * S,
    };
  }, [solarState, property.solar.planNorthDeg, vw, vh, cxPlan, czPlan]);

  return (
    <div className="htFloorplanStage">
      <svg
        className="htFloorplanSvg"
        viewBox={`${minX * S} ${minZ * S} ${vw} ${vh}`}
        preserveAspectRatio="xMidYMid meet"
        aria-label={`${property.shortName} 인터랙티브 평면도`}
      >
        <defs>
          <marker id="htSunArrow" markerWidth="6" markerHeight="6" refX="3" refY="3" orient="auto">
            <path d="M0,0 L6,3 L0,6 Z" fill="#fbbf24" />
          </marker>
        </defs>

        {/* Rooms with authentic material tint + crisp non-overlapping labels */}
        {property.rooms.map(r => {
          const x = Math.min(r.x1, r.x2) * S;
          const y = Math.min(r.z1, r.z2) * S;
          const w = Math.abs(r.x2 - r.x1) * S;
          const h = Math.abs(r.z2 - r.z1) * S;
          const rcx = x + w * 0.5;
          const rcy = y + h * 0.5;
          const linkedNode = panoNodes.find(n => n.roomId === r.id);
          const hasNodeNearCenter = Boolean(
            linkedNode && Math.hypot(linkedNode.x * S - rcx, linkedNode.z * S - rcy) < 55,
          );
          const labelY = hasNodeNearCenter ? rcy - Math.min(46, Math.max(32, h * 0.24)) : rcy - 8;
          const dimY = hasNodeNearCenter ? rcy + Math.min(54, Math.max(40, h * 0.30)) : rcy + 26;
          return (
            <g
              key={r.id}
              style={{ cursor: 'pointer' }}
              onClick={() => {
                if (linkedNode) onEnterRoomNode(linkedNode.id);
                else onEnterRoomSpot(rcx / S, rcy / S, 0);
              }}
            >
              <rect
                x={x}
                y={y}
                width={w}
                height={h}
                fill={FLOOR_FILL_MAP[r.floor] ?? 'rgba(255,255,255,0.14)'}
                stroke="rgba(226,232,240,0.48)"
                strokeWidth="6"
                rx="8"
              />
              <text
                x={rcx}
                y={labelY}
                textAnchor="middle"
                fill="#f8fafc"
                stroke="#0b1120"
                strokeWidth="6"
                paintOrder="stroke"
                fontSize={w < 170 ? '24' : '30'}
                fontWeight="800"
              >
                {r.name}
              </text>
              <text
                x={rcx}
                y={dimY}
                textAnchor="middle"
                fill="#94a3b8"
                stroke="#0b1120"
                strokeWidth="4"
                paintOrder="stroke"
                fontSize="20"
                fontWeight="600"
              >
                {(w / S).toFixed(1)}×{(h / S).toFixed(1)}m
              </text>
            </g>
          );
        })}

        {/* Architectural walls & glazed exterior windows */}
        {property.walls.map(w => (
          <line
            key={w.id}
            x1={w.x1 * S}
            y1={w.z1 * S}
            x2={w.x2 * S}
            y2={w.z2 * S}
            stroke={w.isRailing ? '#38bdf8' : w.isExterior ? '#7dd3fc' : '#e2e8f0'}
            strokeWidth={w.isRailing ? 9 : w.isExterior ? 15 : 12}
            strokeDasharray={w.isRailing ? '20 12' : undefined}
            strokeLinecap="round"
          />
        ))}

        {/* Live Solar Direction Vector */}
        {sunArrow && (
          <g>
            <line
              x1={sunArrow.x1}
              y1={sunArrow.y1}
              x2={sunArrow.x2}
              y2={sunArrow.y2}
              stroke="#fbbf24"
              strokeWidth="12"
              markerEnd="url(#htSunArrow)"
            />
            <circle cx={sunArrow.x1} cy={sunArrow.y1} r="24" fill="#f59e0b" stroke="#fef3c7" strokeWidth="6" />
          </g>
        )}

        {/* Clickable Matterport 360° Nodes */}
        {panoNodes.map(n => {
          const isCur = n.id === activeNodeId;
          return (
            <g key={n.id} style={{ cursor: 'pointer' }} onClick={() => onEnterRoomNode(n.id)}>
              <circle
                cx={n.x * S}
                cy={n.z * S}
                r={isCur ? 28 : 20}
                fill={isCur ? 'rgba(56,189,248,0.34)' : 'rgba(255,255,255,0.18)'}
                stroke={isCur ? '#38bdf8' : '#ffffff'}
                strokeWidth="6"
              />
              <circle cx={n.x * S} cy={n.z * S} r="10" fill={isCur ? '#38bdf8' : '#ffffff'} />
            </g>
          );
        })}
      </svg>

      <div className="htFloorplanLegend">
        <span>{property.spec.areaSqft} sf ({property.spec.areaSqm}㎡) · {property.solar.facingLabel}</span>
      </div>
    </div>
  );
}

interface Props {
  user: User;
}

const CONDITION_META: Record<ConditionGrade, { label: string; cls: string }> = {
  new: { label: '신품 / 최상', cls: 'condNew' },
  good: { label: '양호 / 상급', cls: 'condGood' },
  fair: { label: '보통', cls: 'condFair' },
  worn: { label: '노후 / 사용감', cls: 'condWorn' },
  missing: { label: '미설치', cls: 'condMissing' },
};

function fmtRent(sgd: number): string {
  return `S$${sgd.toLocaleString('en-US')}`;
}

export default function HouseTour({ user }: Props) {
  const [data, setData] = useState<HouseTourData | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [activeId, setActiveId] = useState<string>('');
  const [webglOk, setWebglOk] = useState<boolean>(() => hasWebGL());

  // Live 1st-Person 3D / Photosphere HUD states (DEFAULT = true 1:1 walkable 1st-person 3D!)
  const [mode, setMode] = useState<TourMode>('walk');
  const [activeNodeId, setActiveNodeId] = useState<string>('');
  const lastWalkPoseRef = useRef<{ x: number; z: number } | null>(null);
  const [sunHour, setSunHour] = useState<number>(14.5);
  const [solarState, setSolarState] = useState<SolarFrameState | null>(null);
  const [heatOverlay, setHeatOverlay] = useState<boolean>(false);
  const [curtainsClosed, setCurtainsClosed] = useState<boolean>(false);
  const [currentRoom, setCurrentRoom] = useState<string>('거실');
  const [sunPanelOpen, setSunPanelOpen] = useState<boolean>(false);
  const [reelOpen, setReelOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : false,
  );
  const [showMinimap, setShowMinimap] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : false,
  );
  const [actionToast, setActionToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Overlays / Sheets
  const [inspected, setInspected] = useState<ActiveInspection | null>(null);
  const [inspectPhotoState, setInspectPhotoState] = useState<'closed' | 'open'>('closed');
  const [rawMediaView, setRawMediaView] = useState<{ id: number; type: 'image' | 'video'; label: string } | null>(null);
  const [compareOpen, setCompareOpen] = useState<boolean>(false);
  const [memoOpen, setMemoOpen] = useState<boolean>(false);
  const [specOpen, setSpecOpen] = useState<boolean>(false);

  // Teleport request
  const [teleportReq, setTeleportReq] = useState<{ seq: number; x: number; z: number; yawDeg: number } | null>(null);

  // Comments & Score draft state
  const [commentDraft, setCommentDraft] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [verdictDraft, setVerdictDraft] = useState('');
  const [savingScore, setSavingScore] = useState(false);

  const loadData = useCallback(() => {
    setStatus('loading');
    api
      .getHouseTour()
      .then(res => {
        setData(res);
        setStatus('ready');
        if (res.properties.length > 0) {
          setActiveId(prev => (prev && res.properties.some(p => p.id === prev) ? prev : res.properties[0].id));
        }
      })
      .catch(() => {
        setStatus('error');
      });
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const activeProperty: TourProperty | null = useMemo(() => {
    if (!data?.properties.length) return null;
    return data.properties.find(p => p.id === activeId) ?? data.properties[0];
  }, [data, activeId]);

  const hasPanoNodes = Boolean(activeProperty?.panoNodes && activeProperty.panoNodes.length > 0);
  const effectiveMode: TourMode = mode === 'pano' && !hasPanoNodes ? 'walk' : mode;

  // Find nearest 360° photosphere node to current 1st-person 3D walk position
  const findNearestPanoNodeId = useCallback(
    (prop: TourProperty | null, x: number, z: number): string => {
      const nodes = prop?.panoNodes ?? [];
      if (!nodes.length) return '';
      let bestId = nodes[0].id;
      let bestDist = Infinity;
      for (const n of nodes) {
        const d = Math.hypot(n.x - x, n.z - z);
        if (d < bestDist) {
          bestDist = d;
          bestId = n.id;
        }
      }
      return bestId;
    },
    [],
  );

  // Unified mode switcher syncing spatial position between 🚶 1st-person 3D walk & 📷 360° photosphere
  const switchMode = useCallback(
    (nextRaw: TourModeInput) => {
      const next: TourMode = nextRaw === 'dollhouse' ? 'walk' : nextRaw;
      if (next === 'pano' && activeProperty?.panoNodes?.length) {
        const pose = lastWalkPoseRef.current;
        if (pose) {
          const syncedId = findNearestPanoNodeId(activeProperty, pose.x, pose.z);
          if (syncedId) setActiveNodeId(syncedId);
        }
      } else if (next === 'walk' && effectiveMode === 'pano' && activeProperty?.panoNodes?.length) {
        const curNode = activeProperty.panoNodes.find(n => n.id === activeNodeId);
        if (curNode) {
          setTeleportReq(prev => ({
            seq: (prev?.seq ?? 0) + 1,
            x: curNode.x,
            z: curNode.z,
            yawDeg: curNode.defaultYawDeg,
          }));
        }
      }
      setMode(next);
    },
    [activeProperty, activeNodeId, effectiveMode, findNearestPanoNodeId],
  );

  const handleWalkPoseSync = useCallback((x: number, z: number) => {
    lastWalkPoseRef.current = { x, z };
  }, []);

  // When switching properties, adopt its recommended solar inspection hour, default node & reset overlays
  useEffect(() => {
    if (!activeProperty) return;
    setSunHour(activeProperty.solar.defaultHour);
    setCurtainsClosed(false);
    setInspected(null);
    setInspectPhotoState('closed');
    setRawMediaView(null);
    lastWalkPoseRef.current = { x: activeProperty.spawn.x, z: activeProperty.spawn.z };
    const initNode =
      activeProperty.panoNodes?.find(n => n.id === activeProperty.defaultNodeId) ??
      activeProperty.panoNodes?.[0] ??
      null;
    setActiveNodeId(initNode?.id ?? '');
    if (initNode) setCurrentRoom(initNode.label);
    const myScore = (data?.scoresByProperty[activeProperty.id] ?? []).find(s => s.userId === user.id);
    setVerdictDraft(myScore?.verdict ?? '');
  }, [activeProperty?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep solarState & window.__HOUSE_TOUR__ live even while in 2D Floorplan mode
  useEffect(() => {
    if (!activeProperty || effectiveMode !== 'floorplan') return;
    const s = computeSolarState(sunHour, activeProperty.solar, curtainsClosed ? 1 : 0);
    setSolarState(s);
    window.__HOUSE_TOUR__ = {
      mode: 'floorplan',
      nodeId: activeNodeId,
      fps: 60,
      drawCalls: 0,
      triangles: 0,
      propertyId: activeProperty.id,
      roomName: currentRoom,
      pos: { x: 0, z: 0 },
      yawDeg: 0,
      pitchDeg: 0,
      sunHour,
      glareIndex: s.glareIndex,
      heatGainWm2: s.heatGainWm2,
      heatOverlay,
      interactives: [],
      interactById: () => false,
      teleport: (x: number, z: number, yawDeg = 0) => {
        setMode('walk');
        setTeleportReq(prev => ({ seq: (prev?.seq ?? 0) + 1, x, z, yawDeg }));
      },
      goToNode: (nodeId: string) => {
        if (!activeProperty.panoNodes?.some(n => n.id === nodeId)) return false;
        setActiveNodeId(nodeId);
        setMode('pano');
        return true;
      },
      setMode: (m: TourModeInput) => switchMode(m),
      nudgeMove: () => {},
      nudgeLook: () => {},
      setSunHour: (h: number) => setSunHour(Math.max(7, Math.min(19.5, h))),
      closeModals: () => {
        setInspected(null);
        setRawMediaView(null);
        setCompareOpen(false);
        setMemoOpen(false);
        setSpecOpen(false);
      },
      setHeatOverlay: (on: boolean) => setHeatOverlay(Boolean(on)),
      setCurtainsClosed: (c: boolean) => setCurtainsClosed(Boolean(c)),
      setSunPanelOpen: (o: boolean) => setSunPanelOpen(Boolean(o)),
    };
  }, [activeProperty, effectiveMode, sunHour, curtainsClosed, heatOverlay, activeNodeId, currentRoom, switchMode]);

  const showActionToast = useCallback((msg: string) => {
    setActionToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setActionToast(null), 2400);
  }, []);

  const handleSelectProperty = useCallback((prop: TourProperty) => {
    setActiveId(prop.id);
    setCompareOpen(false);
    setSpecOpen(false);
  }, []);

  const handleInspectFixture = useCallback((f: FixtureDef) => {
    if (!f.inspect) return;
    setInspectPhotoState('closed');
    setInspected({ label: f.label, inspect: f.inspect });
  }, []);

  const handleInspectHotspot = useCallback((hs: PanoHotspot) => {
    setInspectPhotoState(hs.openSnapFile && !hs.closedSnapFile ? 'open' : 'closed');
    setInspected({
      label: hs.label,
      inspect: hs.inspect,
      openSnapFile: hs.openSnapFile,
      closedSnapFile: hs.closedSnapFile ?? hs.inspect.snapFile,
    });
  }, []);

  const handleTeleport = useCallback((x: number, z: number, yawDeg: number) => {
    setTeleportReq(prev => ({ seq: (prev?.seq ?? 0) + 1, x, z, yawDeg }));
  }, []);

  const handleAddComment = useCallback(async () => {
    if (!activeProperty || !commentDraft.trim() || submittingComment) return;
    setSubmittingComment(true);
    try {
      const { comment } = await api.addHouseTourComment(activeProperty.id, commentDraft.trim(), currentRoom);
      setData(prev => {
        if (!prev) return prev;
        const list = prev.commentsByProperty[activeProperty.id] ?? [];
        return {
          ...prev,
          commentsByProperty: {
            ...prev.commentsByProperty,
            [activeProperty.id]: [comment, ...list],
          },
        };
      });
      setCommentDraft('');
    } catch {
      showActionToast('메모 저장에 실패했어요');
    } finally {
      setSubmittingComment(false);
    }
  }, [activeProperty, commentDraft, currentRoom, submittingComment, showActionToast]);

  const handleDeleteComment = useCallback(
    async (commentId: number) => {
      if (!activeProperty) return;
      try {
        await api.deleteHouseTourComment(commentId);
        setData(prev => {
          if (!prev) return prev;
          const list = (prev.commentsByProperty[activeProperty.id] ?? []).filter(c => c.id !== commentId);
          return {
            ...prev,
            commentsByProperty: {
              ...prev.commentsByProperty,
              [activeProperty.id]: list,
            },
          };
        });
      } catch {
        showActionToast('메모 삭제에 실패했어요');
      }
    },
    [activeProperty, showActionToast],
  );

  const handleSetScore = useCallback(
    async (score: number, verdict = verdictDraft) => {
      if (!activeProperty || savingScore) return;
      setSavingScore(true);
      try {
        const { scores } = await api.setHouseTourScore(activeProperty.id, score, verdict);
        setData(prev => {
          if (!prev) return prev;
          return {
            ...prev,
            scoresByProperty: {
              ...prev.scoresByProperty,
              [activeProperty.id]: scores,
            },
          };
        });
        showActionToast(`${activeProperty.shortName} ★${score}점 저장`);
      } catch {
        showActionToast('평점 저장에 실패했어요');
      } finally {
        setSavingScore(false);
      }
    },
    [activeProperty, verdictDraft, savingScore, showActionToast],
  );

  const handleWebGLFailed = useCallback(() => setWebglOk(false), []);

  const handleCloseModals = useCallback(() => {
    setInspected(null);
    setRawMediaView(null);
    setCompareOpen(false);
    setMemoOpen(false);
    setSpecOpen(false);
  }, []);

  const updatedAt = data?.updatedAt ?? null;
  const resolveSnapUrl = useCallback(
    (file: string) => api.houseTourSnapUrl(file, updatedAt),
    [updatedAt],
  );

  const cleanWarningText = useMemo(() => {
    const raw = activeProperty?.pricing.warningText;
    if (!raw) return '';
    return raw.replace(/^(?:⚠️|⚠)\s*/u, '').trim();
  }, [activeProperty?.pricing.warningText]);

  const comments: HouseTourComment[] = activeProperty ? (data?.commentsByProperty[activeProperty.id] ?? []) : [];
  const scores: HouseTourScore[] = activeProperty ? (data?.scoresByProperty[activeProperty.id] ?? []) : [];
  const myScore = scores.find(s => s.userId === user.id);

  // Inspectable key fixtures list for quick access
  const keyFixtures = useMemo(
    () => (activeProperty?.fixtures ?? []).filter(f => Boolean(f.inspect)),
    [activeProperty],
  );

  if (status === 'loading') {
    return (
      <div className="htShell htCentered">
        <div className="htSpinner" />
        <p className="htStateText">3D 매물 시뮬레이터를 불러오는 중…</p>
      </div>
    );
  }

  if (status === 'error' || !data) {
    return (
      <div className="htShell htCentered">
        <p className="htStateText">3D 투어 데이터를 불러오지 못했어요.</p>
        <button type="button" className="htRetryBtn" onClick={loadData}>다시 시도</button>
      </div>
    );
  }

  if (!data.available || !activeProperty) {
    return (
      <div className="htShell htCentered">
        <Link to="/all" className="htBackStandalone">← 전체 메뉴</Link>
        <p className="htStateText">아직 등록된 3D 투어 매물 데이터가 없어요.</p>
      </div>
    );
  }

  return (
    <div className="htShell" data-no-tab-swipe>
      {/* ── Ultra-Slim Single-Row Top Bar: Back + 5-Property Switcher ─────────── */}
      <header className="htTopBar">
        <Link to="/all" className="htBackBtn" aria-label="전체 메뉴로 돌아가기">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </Link>

        <div className="htSwitcher" role="tablist" aria-label="오늘 본 집 5선 전환">
          {data.properties.map(p => {
            const active = p.id === activeProperty.id;
            return (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`htSwitchPill${active ? ' active' : ''}`}
                onClick={() => handleSelectProperty(p)}
              >
                <span className="htSwitchName">{p.shortName}</span>
                <span className={`htSwitchPrice ${p.pricing.mode}`}>
                  {p.pricing.mode === 'starting_from'
                    ? `Starting ${p.pricing.rentSgd.toLocaleString()}`
                    : `${p.pricing.rentSgd.toLocaleString()} ${p.pricing.mode === 'negotiable' ? '협상' : ''}`}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      {/* ── Main Interactive Viewport (88%+ Pure Unobstructed Matterport Space) ─ */}
      <div className="htStage">
        {effectiveMode === 'floorplan' ? (
          <FloorplanModeView
            property={activeProperty}
            activeNodeId={activeNodeId}
            solarState={solarState}
            onEnterRoomNode={nodeId => {
              const target = activeProperty.panoNodes?.find(n => n.id === nodeId);
              setActiveNodeId(nodeId);
              setMode('walk');
              if (target) handleTeleport(target.x, target.z, target.defaultYawDeg);
            }}
            onEnterRoomSpot={(x, z, yawDeg) => {
              setMode('walk');
              handleTeleport(x, z, yawDeg);
            }}
          />
        ) : webglOk ? (
          <Suspense
            fallback={
              <div className="htCentered htStageFallback">
                <div className="htSpinner" />
              </div>
            }
          >
            {effectiveMode === 'pano' && hasPanoNodes ? (
              <MatterportCanvas
                property={activeProperty}
                activeNodeId={activeNodeId}
                sunHour={sunHour}
                heatOverlay={heatOverlay}
                curtainsClosed={curtainsClosed}
                sunPanelOpen={sunPanelOpen}
                showMinimap={showMinimap}
                resolveSnapUrl={resolveSnapUrl}
                onSelectNode={setActiveNodeId}
                onSolarUpdate={setSolarState}
                onRoomChange={setCurrentRoom}
                onInspectHotspot={handleInspectHotspot}
                onActionToast={showActionToast}
                onSetMode={switchMode}
                onSetSunHour={setSunHour}
                onSetHeatOverlay={setHeatOverlay}
                onSetCurtainsClosed={setCurtainsClosed}
                onSetSunPanelOpen={setSunPanelOpen}
                onCloseModals={handleCloseModals}
                onWebGLFailed={handleWebGLFailed}
              />
            ) : (
              <HouseTourCanvas
                properties={data.properties}
                activePropertyId={activeProperty.id}
                sunHour={sunHour}
                heatOverlay={heatOverlay}
                curtainsClosed={curtainsClosed}
                sunPanelOpen={sunPanelOpen}
                showMinimap={showMinimap}
                resolveSnapUrl={resolveSnapUrl}
                onSolarUpdate={setSolarState}
                onRoomChange={setCurrentRoom}
                onInspectFixture={handleInspectFixture}
                onActionToast={showActionToast}
                onCurtainsSync={setCurtainsClosed}
                onSetSunHour={setSunHour}
                onSetHeatOverlay={setHeatOverlay}
                onSetSunPanelOpen={setSunPanelOpen}
                onSetMode={switchMode}
                onPoseSync={handleWalkPoseSync}
                onCloseModals={handleCloseModals}
                onWebGLFailed={handleWebGLFailed}
                teleportReq={teleportReq}
              />
            )}
          </Suspense>
        ) : (
          <div className="htCentered htStageFallback">
            <button type="button" className="htRetryBtn" onClick={() => setSpecOpen(true)}>매물 상세 열기</button>
          </div>
        )}

        {/* Minimal Floating Top-Left Property/Room Pill (tap for full Spec & notes) */}
        <button
          type="button"
          className="htFloatInfoPill"
          onPointerDown={e => e.stopPropagation()}
          onClick={() => setSpecOpen(true)}
          aria-label="매물 상세 정보 보기"
        >
          <span className="htFloatRoom">{currentRoom}</span>
          <span className="htFloatSep" aria-hidden="true">·</span>
          <span className={`htFloatPrice ${activeProperty.pricing.mode}`}>
            {activeProperty.pricing.mode === 'starting_from'
              ? `Starting ${activeProperty.pricing.rentSgd.toLocaleString()}`
              : `${activeProperty.pricing.rentSgd.toLocaleString()} ${activeProperty.pricing.mode === 'negotiable' ? '협상가능' : ''}`}
          </span>
          <span className="htFloatSep" aria-hidden="true">·</span>
          <span className="htFloatFacing">{activeProperty.solar.facingLabel}</span>
          {cleanWarningText && <span className="htFloatWarnDot" aria-hidden="true" />}
        </button>

        {/* Action Toast Feedback */}
        {actionToast && (
          <div className="htActionToast" role="status">
            {actionToast}
          </div>
        )}

        {/* ── Collapsible Matterport Highlight Reel (Photorealistic Room Filmstrip) */}
        {effectiveMode === 'pano' && hasPanoNodes && reelOpen && !sunPanelOpen && (
          <div
            className="htHighlightReel"
            onPointerDown={e => e.stopPropagation()}
            role="navigation"
            aria-label="공간 하이라이트"
          >
            {activeProperty.panoNodes!.map(node => {
              const isCur = node.id === activeNodeId;
              return (
                <button
                  key={node.id}
                  type="button"
                  className={`htReelCard${isCur ? ' active' : ''}`}
                  onClick={() => {
                    setActiveNodeId(node.id);
                    setCurrentRoom(node.label);
                  }}
                >
                  <img
                    src={resolveSnapUrl(node.panoFile)}
                    alt={node.label}
                    className="htReelThumb"
                    decoding="async"
                  />
                  <span className="htReelLabel">{node.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* ── Expandable Sun-Path Slider Panel (collapsed by default until ☀️ tapped) */}
        {sunPanelOpen && (
          <div className="htSunPanel" onPointerDown={e => e.stopPropagation()}>
            <div className="htSunHeader">
              <div className="htSunTitleRow">
                <span className="htSunTime">☀️ {formatHour(sunHour)}</span>
                {solarState && (
                  <span className={`htSolarBadge ${solarState.statusTone}`}>
                    {solarState.statusLabel}
                  </span>
                )}
              </div>
              <div className="htSunPresets">
                {[
                  { label: '09:00', h: 9.0 },
                  { label: '13:30', h: 13.5 },
                  { label: '16:30', h: 16.5 },
                  { label: '18:30', h: 18.5 },
                ].map(pr => (
                  <button
                    key={pr.label}
                    type="button"
                    className={`htSunPresetBtn${Math.abs(sunHour - pr.h) < 0.25 ? ' active' : ''}`}
                    onClick={() => setSunHour(pr.h)}
                  >
                    {pr.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="htSunCloseBtn"
                  onClick={() => setSunPanelOpen(false)}
                  aria-label="일조 닫기"
                >
                  ✕
                </button>
              </div>
            </div>

            <input
              type="range"
              className="htSunSlider"
              min={7}
              max={19.5}
              step={0.1}
              value={sunHour}
              onChange={e => setSunHour(Number(e.target.value))}
              aria-label="일조 시뮬레이션"
            />

            {solarState && (
              <div className="htSolarMetrics">
                <span>유입 {solarState.penetrationMeters}m</span>
                <span>눈부심 {solarState.glareIndex}%</span>
                <span>열기 {solarState.heatGainWm2}W/m²</span>
                <span className="htSolarMetricExtra">{solarState.indoorLux.toLocaleString()}lx</span>
              </div>
            )}
          </div>
        )}

        {/* ── Clean Icon-Only Bottom Floating Dock: 🚶 1인칭 3D 걷기 (DEFAULT) | 📷 360° 실사 | 📐 평면도 */}
        <div className="htBottomDock" onPointerDown={e => e.stopPropagation()} role="toolbar" aria-label="투어 컨트롤">
          <div className="htModeSeg" role="tablist" aria-label="보기 모드">
            <button
              type="button"
              role="tab"
              aria-selected={effectiveMode === 'walk'}
              aria-label="1인칭 3D 걷기"
              title="1인칭 3D 걷기"
              className={`htDockIconBtn${effectiveMode === 'walk' ? ' active' : ''}`}
              onClick={() => switchMode('walk')}
            >
              🚶
            </button>
            {hasPanoNodes && (
              <button
                type="button"
                role="tab"
                aria-selected={effectiveMode === 'pano'}
                aria-label="360° 실사 포토스피어"
                title="360° 실사 포토스피어"
                className={`htDockIconBtn${effectiveMode === 'pano' ? ' active' : ''}`}
                onClick={() => switchMode('pano')}
              >
                📷
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={effectiveMode === 'floorplan'}
              aria-label="2D 평면도"
              title="2D 평면도"
              className={`htDockIconBtn${effectiveMode === 'floorplan' ? ' active' : ''}`}
              onClick={() => switchMode('floorplan')}
            >
              📐
            </button>
          </div>

          <span className="htDockDiv" aria-hidden="true" />

          {effectiveMode === 'pano' && hasPanoNodes && (
            <button
              type="button"
              className={`htDockIconBtn${reelOpen && !sunPanelOpen ? ' on' : ''}`}
              aria-pressed={reelOpen && !sunPanelOpen}
              aria-label="공간 하이라이트"
              title="공간 하이라이트"
              onClick={() => {
                setSunPanelOpen(false);
                setReelOpen(v => !v);
              }}
            >
              🎞️
            </button>
          )}

          <button
            type="button"
            className={`htDockIconBtn${sunPanelOpen ? ' on' : ''}`}
            aria-pressed={sunPanelOpen}
            aria-label={`일조 ${formatHour(sunHour)}`}
            title={`일조 ${formatHour(sunHour)}`}
            onClick={() => setSunPanelOpen(v => !v)}
          >
            ☀️
          </button>

          <button
            type="button"
            className={`htDockIconBtn${heatOverlay ? ' onHeat' : ''}`}
            aria-pressed={heatOverlay}
            aria-label="열기 지도"
            title="열기 지도"
            onClick={() => setHeatOverlay(v => !v)}
          >
            🔥
          </button>

          <button
            type="button"
            className={`htDockIconBtn${curtainsClosed ? ' on' : ''}`}
            aria-pressed={curtainsClosed}
            aria-label={curtainsClosed ? '커튼 열기' : '커튼 닫기'}
            title={curtainsClosed ? '커튼 열기' : '커튼 닫기'}
            onClick={() => {
              const next = !curtainsClosed;
              setCurtainsClosed(next);
              showActionToast(next ? '차광 ON' : '차광 OFF');
            }}
          >
            🪟
          </button>

          {effectiveMode !== 'floorplan' && (
            <button
              type="button"
              className={`htDockIconBtn${showMinimap ? ' on' : ''}`}
              aria-pressed={showMinimap}
              aria-label="미니맵"
              title="미니맵"
              onClick={() => setShowMinimap(v => !v)}
            >
              🗺️
            </button>
          )}

          <button
            type="button"
            className="htDockIconBtn"
            aria-label="5선 비교"
            title="5선 비교"
            onClick={() => setCompareOpen(true)}
          >
            ⚖️
          </button>

          <button
            type="button"
            className="htDockIconBtn htDockBadgeWrap"
            aria-label="가족 메모"
            title="가족 메모"
            onClick={() => setMemoOpen(true)}
          >
            💬
            {comments.length > 0 && <span className="htDockCount">{comments.length}</span>}
          </button>
        </div>
      </div>

      {/* ── Fixture Inspection Popup Sheet (Real Viewing Photo + Condition + Compare) */}
      {inspected?.inspect && (
        <div className="htModalBackdrop" onClick={() => setInspected(null)}>
          <div className="htSheet" onClick={e => e.stopPropagation()} role="dialog" aria-label={inspected.inspect.title}>
            <div className="htSheetHead">
              <div>
                <div className="htSheetSub">{activeProperty.shortName} · {inspected.inspect.room}</div>
                <h2 className="htSheetTitle">{inspected.inspect.title}</h2>
              </div>
              <button type="button" className="htCloseBtn" onClick={() => setInspected(null)} aria-label="닫기">✕</button>
            </div>

            <div className="htInspectBadges">
              <span className={`htCondBadge ${CONDITION_META[inspected.inspect.condition].cls}`}>
                {inspected.inspect.conditionLabel || CONDITION_META[inspected.inspect.condition].label}
              </span>
              {inspected.inspect.brand && <span className="htBrandBadge">{inspected.inspect.brand}</span>}
            </div>

            {(() => {
              const hasDualPhoto = Boolean(
                inspected.openSnapFile &&
                  inspected.closedSnapFile &&
                  inspected.openSnapFile !== inspected.closedSnapFile,
              );
              const activeSnap =
                hasDualPhoto
                  ? inspectPhotoState === 'open'
                    ? inspected.openSnapFile
                    : inspected.closedSnapFile
                  : inspected.openSnapFile || inspected.closedSnapFile || inspected.inspect.snapFile;

              return (
                <>
                  {hasDualPhoto && (
                    <div className="htInspectStateToggle" role="tablist" aria-label="설비 열림·닫힘 실사 상태 전환">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={inspectPhotoState === 'closed'}
                        className={`htStateTab${inspectPhotoState === 'closed' ? ' active' : ''}`}
                        onClick={() => setInspectPhotoState('closed')}
                      >
                        🚪 닫힘 / 외관 실사
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={inspectPhotoState === 'open'}
                        className={`htStateTab${inspectPhotoState === 'open' ? ' active' : ''}`}
                        onClick={() => setInspectPhotoState('open')}
                      >
                        ✨ 열림 / 내부 실사
                      </button>
                    </div>
                  )}

                  {activeSnap && (
                    <div className="htInspectPhotoWrap">
                      <img
                        src={api.houseTourSnapUrl(activeSnap, data.updatedAt)}
                        alt={inspected.inspect.title}
                        className="htInspectPhoto"
                      />
                    </div>
                  )}
                </>
              );
            })()}

            <p className="htInspectSummary">{inspected.inspect.summary}</p>
            {inspected.inspect.compareNote && (
              <div className="htCompareCallout">
                <strong>매물 간 비교:</strong> {inspected.inspect.compareNote}
              </div>
            )}

            <div className="htSheetActions">
              {inspected.inspect.mediaId && (
                <button
                  type="button"
                  className="htPrimaryBtn"
                  onClick={() =>
                    setRawMediaView({
                      id: inspected.inspect!.mediaId!,
                      type: inspected.inspect!.mediaType ?? 'video',
                      label: `${activeProperty.shortName} · ${inspected.inspect!.title}`,
                    })
                  }
                >
                  🎬 가족 앨범 원본 {inspected.inspect.mediaType === 'image' ? '사진' : '영상'} 열기
                </button>
              )}
              <button type="button" className="htSecondaryBtn" onClick={() => setInspected(null)}>
                3D 탐색 계속
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Original Family Album Photo / Video Inline Modal ─────────────────── */}
      {rawMediaView && (
        <div className="htModalBackdrop htDarkModal" onClick={() => setRawMediaView(null)}>
          <div className="htMediaModal" onClick={e => e.stopPropagation()} role="dialog" aria-label={rawMediaView.label}>
            <div className="htSheetHead">
              <h2 className="htSheetTitle">{rawMediaView.label}</h2>
              <button type="button" className="htCloseBtn" onClick={() => setRawMediaView(null)} aria-label="닫기">✕</button>
            </div>
            {rawMediaView.type === 'image' ? (
              <img
                src={`/api/media/${rawMediaView.id}/file?w=1280`}
                alt={rawMediaView.label}
                className="htRawMedia"
              />
            ) : (
              <video
                src={`/api/media/${rawMediaView.id}/file`}
                controls
                playsInline
                autoPlay
                className="htRawMedia"
              />
            )}
          </div>
        </div>
      )}

      {/* ── Property Full Spec Sheet + Inspectable Fixtures + Real Photos ────── */}
      {specOpen && (
        <div className="htModalBackdrop" onClick={() => setSpecOpen(false)}>
          <div className="htSheet htSheetTall" onClick={e => e.stopPropagation()} role="dialog" aria-label="매물 상세 스펙">
            <div className="htSheetHead">
              <div>
                <div className="htSheetSub">{activeProperty.spec.condoName} · {activeProperty.spec.layoutType}</div>
                <h2 className="htSheetTitle">{activeProperty.fullName}</h2>
              </div>
              <button type="button" className="htCloseBtn" onClick={() => setSpecOpen(false)} aria-label="닫기">✕</button>
            </div>

            <div className="htSpecGrid">
              <div className="htSpecBox">
                <small>임대 조건</small>
                <strong>{fmtRent(activeProperty.pricing.rentSgd)}</strong>
                <span>{activeProperty.pricing.badgeText}</span>
              </div>
              <div className="htSpecBox">
                <small>전용 면적</small>
                <strong>{activeProperty.spec.areaSqft} sf</strong>
                <span>{activeProperty.spec.areaSqm} ㎡ · {activeProperty.spec.beds}방 {activeProperty.spec.baths}욕</span>
              </div>
              <div className="htSpecBox">
                <small>향 / 채광</small>
                <strong>{activeProperty.solar.facingLabel}</strong>
                <span>{activeProperty.solar.visitTimeNote}</span>
              </div>
              <div className="htSpecBox">
                <small>조망 / 층</small>
                <strong>{activeProperty.spec.floorLevelLabel}</strong>
                <span>{activeProperty.spec.viewSummary}</span>
              </div>
            </div>

            <div className="htMarketBox">
              <strong>URA 시세·협상 레버리지</strong>
              <p>{activeProperty.pricing.marketNote}</p>
            </div>

            {cleanWarningText && (
              <div className="htSpecWarnBox" role="note">
                ⚠️ {cleanWarningText}
              </div>
            )}

            <div className="htSpecSection">
              <h3>핵심 설비 체크 (누르면 3D 검수 팝업)</h3>
              <div className="htFixtureChips">
                {keyFixtures.map(f => (
                  <button
                    key={f.id}
                    type="button"
                    className={`htFixtureChip ${f.inspect ? CONDITION_META[f.inspect.condition].cls : ''}`}
                    onClick={() => {
                      setSpecOpen(false);
                      handleInspectFixture(f);
                    }}
                  >
                    <span>{f.label}</span>
                    <small>{f.inspect?.conditionLabel}</small>
                  </button>
                ))}
              </div>
            </div>

            <div className="htProCon">
              <div>
                <h4>👍 강점</h4>
                <ul>{activeProperty.spec.pros.map((p, i) => <li key={i}>{p}</li>)}</ul>
              </div>
              <div>
                <h4>⚠️ 체크·아쉬운 점</h4>
                <ul>{activeProperty.spec.cons.map((c, i) => <li key={i}>{c}</li>)}</ul>
              </div>
            </div>

            {activeProperty.spec.galleryMediaIds.length > 0 && (
              <div className="htSpecSection">
                <h3>오늘 촬영 현장 스냅 & 원본</h3>
                <div className="htSnapStrip">
                  {activeProperty.spec.galleryMediaIds.map(item => (
                    <button
                      key={`${item.id}-${item.label}`}
                      type="button"
                      className="htSnapCard"
                      onClick={() => setRawMediaView({ id: item.id, type: item.type, label: `${activeProperty.shortName} · ${item.label}` })}
                    >
                      {item.snapFile ? (
                        <img src={api.houseTourSnapUrl(item.snapFile, data.updatedAt)} alt={item.label} />
                      ) : (
                        <img src={`/api/media/${item.id}/thumbnail`} alt={item.label} />
                      )}
                      <span>{item.type === 'video' ? '▶ ' : ''}{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── 5-Property Side-by-Side Comparison Matrix ────────────────────────── */}
      {compareOpen && (
        <div className="htModalBackdrop" onClick={() => setCompareOpen(false)}>
          <div className="htSheet htSheetWide" onClick={e => e.stopPropagation()} role="dialog" aria-label="오늘 본 집 5선 한눈에 비교">
            <div className="htSheetHead">
              <div>
                <div className="htSheetSub">{data.tourDate ?? ''} 매물 답사</div>
                <h2 className="htSheetTitle">오늘 본 집 5선 정밀 비교</h2>
              </div>
              <button type="button" className="htCloseBtn" onClick={() => setCompareOpen(false)} aria-label="닫기">✕</button>
            </div>

            <div className="htCompareTableWrap">
              <table className="htCompareTable">
                <thead>
                  <tr>
                    <th>항목</th>
                    {data.properties.map(p => (
                      <th key={p.id} className={p.id === activeProperty.id ? 'cur' : ''}>
                        <button type="button" onClick={() => handleSelectProperty(p)}>
                          {p.shortName}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th>월세 / 조건</th>
                    {data.properties.map(p => (
                      <td key={p.id}>
                        <strong>{fmtRent(p.pricing.rentSgd)}</strong>
                        <div className={`htMiniTag ${p.pricing.mode}`}>{p.pricing.badgeText}</div>
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th>전용 면적</th>
                    {data.properties.map(p => (
                      <td key={p.id}>{p.spec.areaSqft} sf ({p.spec.areaSqm}㎡)</td>
                    ))}
                  </tr>
                  <tr>
                    <th>향 / 채광</th>
                    {data.properties.map(p => (
                      <td key={p.id}>
                        <strong>{p.solar.facingLabel}</strong>
                        <div className="htCellSub">{p.solar.sunSummary}</div>
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th>주방 / 오븐</th>
                    {data.properties.map(p => (
                      <td key={p.id}>{p.spec.appliancesSummary}</td>
                    ))}
                  </tr>
                  <tr>
                    <th>욕실 / 비데</th>
                    {data.properties.map(p => (
                      <td key={p.id}>{p.spec.bathSummary}</td>
                    ))}
                  </tr>
                  <tr>
                    <th>조망</th>
                    {data.properties.map(p => (
                      <td key={p.id}>{p.spec.viewSummary}</td>
                    ))}
                  </tr>
                  <tr>
                    <th>가족 평점</th>
                    {data.properties.map(p => {
                      const sc = data.scoresByProperty[p.id] ?? [];
                      return (
                        <td key={p.id}>
                          {sc.length > 0
                            ? sc.map(s => <div key={s.userId}>{s.userName} ★{s.score}</div>)
                            : <span className="htCellSub">미평가</span>}
                        </td>
                      );
                    })}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── Shared Family Comments & Star Rating Drawer ──────────────────────── */}
      {memoOpen && (
        <div className="htModalBackdrop" onClick={() => setMemoOpen(false)}>
          <div className="htSheet htSheetTall" onClick={e => e.stopPropagation()} role="dialog" aria-label="가족 공유 메모 및 평점">
            <div className="htSheetHead">
              <div>
                <div className="htSheetSub">{activeProperty.shortName} · 현재 위치: {currentRoom}</div>
                <h2 className="htSheetTitle">승하·하람 공유 메모 & 평점</h2>
              </div>
              <button type="button" className="htCloseBtn" onClick={() => setMemoOpen(false)} aria-label="닫기">✕</button>
            </div>

            <div className="htScoreBox">
              <div className="htScoreStars">
                <span>내 평점 ({user.name})</span>
                <div className="htStarRow">
                  {[1, 2, 3, 4, 5].map(n => (
                    <button
                      key={n}
                      type="button"
                      className={`htStarBtn${(myScore?.score ?? 0) >= n ? ' filled' : ''}`}
                      onClick={() => handleSetScore(n)}
                      disabled={savingScore}
                      aria-label={`${n}점`}
                    >
                      ★
                    </button>
                  ))}
                </div>
              </div>
              {scores.length > 0 && (
                <div className="htOtherScores">
                  {scores.map(s => (
                    <span key={s.userId} className="htScoreChip">
                      {s.userName}: ★{s.score} {s.verdict ? `· ${s.verdict}` : ''}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="htCommentComposer">
              <textarea
                value={commentDraft}
                onChange={e => setCommentDraft(e.target.value)}
                placeholder={`${activeProperty.shortName} (${currentRoom})에 대한 의견이나 협상 포인트를 남겨 보세요…`}
                maxLength={400}
                rows={2}
              />
              <button
                type="button"
                className="htPrimaryBtn"
                onClick={handleAddComment}
                disabled={submittingComment || !commentDraft.trim()}
              >
                {submittingComment ? '저장 중…' : '공유 메모 남기기'}
              </button>
            </div>

            <div className="htCommentList">
              {comments.length === 0 ? (
                <p className="htEmptyText">아직 남긴 메모가 없어요. 둘러보며 느낀 점을 기록해 보세요.</p>
              ) : (
                comments.map(c => (
                  <div key={c.id} className="htCommentItem">
                    <div className="htCommentMeta">
                      <strong>{c.userName}</strong>
                      {c.roomLabel && <span className="htCommentRoom">{c.roomLabel}</span>}
                      <span className="htCommentTime">{c.createdAt.slice(5, 16)}</span>
                      <button
                        type="button"
                        className="htCommentDel"
                        onClick={() => handleDeleteComment(c.id)}
                        aria-label="메모 삭제"
                      >
                        삭제
                      </button>
                    </div>
                    <p className="htCommentText">{c.text}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
