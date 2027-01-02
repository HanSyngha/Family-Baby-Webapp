import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type User } from '../api';
import { hasWebGL } from '../components/outings/map3d/webgl';
import { formatHour, type SolarFrameState } from '../components/housetour/solarPhysics';
import type {
  ConditionGrade,
  FixtureDef,
  HouseTourComment,
  HouseTourData,
  HouseTourScore,
  TourProperty,
} from '../components/housetour/types';
import './HouseTour.css';

const HouseTourCanvas = lazy(() => import('../components/housetour/HouseTourCanvas'));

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

  // Live 3D HUD states
  const [sunHour, setSunHour] = useState<number>(14.5);
  const [solarState, setSolarState] = useState<SolarFrameState | null>(null);
  const [heatOverlay, setHeatOverlay] = useState<boolean>(false);
  const [curtainsClosed, setCurtainsClosed] = useState<boolean>(false);
  const [currentRoom, setCurrentRoom] = useState<string>('거실');
  const [sunPanelOpen, setSunPanelOpen] = useState<boolean>(true);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Overlays / Sheets
  const [inspected, setInspected] = useState<FixtureDef | null>(null);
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

  // When switching properties, adopt its recommended solar inspection hour & reset overlays
  useEffect(() => {
    if (!activeProperty) return;
    setSunHour(activeProperty.solar.defaultHour);
    setCurtainsClosed(false);
    setInspected(null);
    setRawMediaView(null);
    const myScore = (data?.scoresByProperty[activeProperty.id] ?? []).find(s => s.userId === user.id);
    setVerdictDraft(myScore?.verdict ?? '');
  }, [activeProperty?.id]); // eslint-disable-line react-hooks/exhaustive-deps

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
      {/* ── Top Bar: Back + 5-Property Instant Switcher ───────────────────────── */}
      <header className="htTopBar">
        <Link to="/all" className="htBackBtn" aria-label="전체 메뉴로 돌아가기">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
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
                  {p.pricing.mode === 'starting_from' ? `부터 ${p.pricing.rentSgd.toLocaleString()}` : p.pricing.rentSgd.toLocaleString()}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      {/* ── Pricing, Orientation & Quick Action Ribbon ────────────────────────── */}
      <div className="htInfoStrip">
        <div className="htPriceBlock">
          <strong className="htPriceVal">{fmtRent(activeProperty.pricing.rentSgd)}</strong>
          <span className={`htPriceBadge ${activeProperty.pricing.mode}`}>
            {activeProperty.pricing.badgeText}
          </span>
          {activeProperty.pricing.targetRangeText && (
            <span className="htTargetHint">{activeProperty.pricing.targetRangeText}</span>
          )}
          <span className="htOrientChip">{activeProperty.solar.facingLabel}</span>
          <span className="htAreaChip">{activeProperty.spec.areaSqft}sf · {currentRoom}</span>
        </div>

        <div className="htQuickBtns">
          <button
            type="button"
            className={`htHudBtn${sunPanelOpen ? ' on' : ''}`}
            onClick={() => setSunPanelOpen(v => !v)}
            aria-pressed={sunPanelOpen}
          >
            ☀️ 일조
          </button>
          <button
            type="button"
            className={`htHudBtn${heatOverlay ? ' onHeat' : ''}`}
            onClick={() => setHeatOverlay(v => !v)}
            aria-pressed={heatOverlay}
          >
            🔥 열기
          </button>
          <button
            type="button"
            className={`htHudBtn${curtainsClosed ? ' on' : ''}`}
            onClick={() => {
              const next = !curtainsClosed;
              setCurtainsClosed(next);
              showActionToast(next ? '커튼·블라인드 닫힘 (직사광 차광)' : '커튼·블라인드 열림');
            }}
            aria-pressed={curtainsClosed}
          >
            {curtainsClosed ? '🪟 열기' : '🪟 차광'}
          </button>
          <button type="button" className="htHudBtn" onClick={() => setSpecOpen(true)}>
            📋 스펙
          </button>
          <button type="button" className="htHudBtn" onClick={() => setCompareOpen(true)}>
            ⚖️ 5선비교
          </button>
          <button type="button" className="htHudBtn" onClick={() => setMemoOpen(true)}>
            💬 {comments.length > 0 ? comments.length : '메모'}
          </button>
        </div>
      </div>

      {/* Warning banner for Starting-From or Extreme West Sun */}
      {activeProperty.pricing.warningText && (
        <div className="htWarningBar" role="note">
          ⚠️ {activeProperty.pricing.warningText}
        </div>
      )}

      {/* ── Main 3D Interactive Viewport ──────────────────────────────────────── */}
      <div className="htStage">
        {webglOk ? (
          <Suspense
            fallback={
              <div className="htCentered htStageFallback">
                <div className="htSpinner" />
                <p className="htStateText">3D 공간 엔진 초기화 중…</p>
              </div>
            }
          >
            <HouseTourCanvas
              properties={data.properties}
              activePropertyId={activeProperty.id}
              sunHour={sunHour}
              heatOverlay={heatOverlay}
              curtainsClosed={curtainsClosed}
              onSolarUpdate={setSolarState}
              onRoomChange={setCurrentRoom}
              onInspectFixture={setInspected}
              onActionToast={showActionToast}
              onWebGLFailed={handleWebGLFailed}
              teleportReq={teleportReq}
            />
          </Suspense>
        ) : (
          <div className="htCentered htStageFallback">
            <p className="htStateText">이 기기는 WebGL을 지원하지 않아 스펙·사진 보기로 전환합니다.</p>
            <button type="button" className="htRetryBtn" onClick={() => setSpecOpen(true)}>매물 상세·사진 열기</button>
          </div>
        )}

        {/* Quick Room Teleport & Fixture Jump Bar (top-left inside 3D stage) */}
        <div className="htRoomBar" role="navigation" aria-label="방 빠른 이동">
          {activeProperty.roomSpots.map(spot => (
            <button
              key={spot.id}
              type="button"
              className={`htRoomChip${currentRoom === spot.label ? ' cur' : ''}`}
              onClick={() => handleTeleport(spot.x, spot.z, spot.yawDeg)}
            >
              {spot.label}
            </button>
          ))}
        </div>

        {/* Action Toast Feedback */}
        {actionToast && (
          <div className="htActionToast" role="status">
            {actionToast}
          </div>
        )}

        {/* ── Dynamic Sun-Path Slider Panel (07:00 ~ 19:30 SGT) ───────────────── */}
        {sunPanelOpen && (
          <div className="htSunPanel" onPointerDown={e => e.stopPropagation()}>
            <div className="htSunHeader">
              <div className="htSunTitleRow">
                <span className="htSunTime">☀️ {formatHour(sunHour)} SGT</span>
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
              aria-label="싱가포르 시간대별 일조량 시뮬레이션"
            />

            {solarState && (
              <div className="htSolarMetrics">
                <span>고도 {solarState.altitudeDeg}° · 방위 {solarState.azimuthDeg}°</span>
                <span>유입 {solarState.penetrationMeters}m</span>
                <span>눈부심 {solarState.glareIndex}%</span>
                <span>열기 {solarState.heatGainWm2}W/m²</span>
                <span>{solarState.indoorLux.toLocaleString()}lx</span>
              </div>
            )}
          </div>
        )}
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

            {inspected.inspect.snapFile && (
              <div className="htInspectPhotoWrap">
                <img
                  src={api.houseTourSnapUrl(inspected.inspect.snapFile, data.updatedAt)}
                  alt={inspected.inspect.title}
                  className="htInspectPhoto"
                />
              </div>
            )}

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
                      setInspected(f);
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
