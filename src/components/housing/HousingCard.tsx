import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { api, type HousingListing, type HousingPick } from '../../api';
import { useBackClose } from '../../hooks/useBackClose';
import { groupOf, subareaOf, type AreaPick } from './AreaFilter';
import {
  fmtBuilt, fmtCommute, fmtKrw, fmtMonthDay, fmtMrt, fmtSgd, fmtShuttleLeg, fmtSize, fmtWalk, safeUrl,
} from './format';

export interface HousingCardProps {
  listing: HousingListing;
  /** 지금 보는 순위에서의 등수(순위 밖이면 null) */
  rank: number | null;
  pick: HousingPick | undefined;
  myId: number;
  photoV: string | null;
  fx: number | null;
  compared: boolean;
  flash: boolean;
  onToggleStar: (id: string) => void;
  onOpenMemo: (id: string) => void;
  onOpenPhoto: (id: string, index: number) => void;
  onToggleCompare: (id: string) => void;
  /** 지역 글자를 누르면 뜨는 메뉴(없으면 글자로만 보인다) */
  onPickArea?: (listing: HousingListing, how: AreaPick) => void;
  /** 지금 '이 동네만' 보는 중 */
  onlyThisSub?: boolean;
  /** 이 묶음에 동네가 둘 이상이면 '이 묶음 빼고 보기'도 보인다 */
  groupHasMany?: boolean;
}

export function StarIcon({ filled, size = 22 }: { filled: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3.2l2.6 5.5 6 .8-4.4 4.1 1.1 5.9L12 16.6l-5.3 2.9 1.1-5.9L3.4 9.5l6-.8z" />
    </svg>
  );
}

export function StarChips({ pick }: { pick: HousingPick | undefined }) {
  if (!pick || pick.stars.length === 0) return null;
  return (
    <div className="hs-starBy">
      {pick.stars.map(s => (
        <span key={s.userId} className="hs-starChip">★ {s.name}</span>
      ))}
    </div>
  );
}

/** 공용 메모 한 칸 — 누르면 입력 시트 */
export function MemoBox({ pick, onOpen }: { pick: HousingPick | undefined; onOpen: () => void }) {
  const m = pick?.memo;
  if (!m) {
    return (
      <button type="button" className="hs-memo hs-memoEmpty" onClick={onOpen}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 20h8" />
          <path d="M16.4 3.6a2 2 0 0 1 2.8 2.8L8.4 17.2 4 18.4l1.2-4.4z" />
        </svg>
        메모 남기기
      </button>
    );
  }
  return (
    <button type="button" className="hs-memo" onClick={onOpen} aria-label={`메모: ${m.text}. 눌러서 고치기`}>
      <span className="hs-memoText">{m.text}</span>
      <span className="hs-memoBy">{m.updatedByName} · {fmtMonthDay(m.updatedAt)}</span>
    </button>
  );
}

function PhotoStrip({
  listing,
  photoV,
  onOpen,
}: {
  listing: HousingListing;
  photoV: string | null;
  onOpen: (index: number) => void;
}) {
  const photos = listing.photos ?? [];
  const stripRef = useRef<HTMLDivElement>(null);
  const [idx, setIdx] = useState(0);
  // 보이는 장과 바로 다음 장까지만 주소를 단다 → 넘기지 않은 사진은 받지 않는다.
  const [loadUpTo, setLoadUpTo] = useState(0);
  const [failed, setFailed] = useState<Record<number, true>>({});

  if (photos.length === 0) {
    return <div className="hs-photos hs-photosEmpty">사진 없음</div>;
  }

  const onScroll = () => {
    const el = stripRef.current;
    if (!el || el.clientWidth === 0) return;
    const pos = el.scrollLeft / el.clientWidth;
    setIdx(Math.min(photos.length - 1, Math.max(0, Math.round(pos))));
    setLoadUpTo(m => Math.max(m, Math.min(photos.length - 1, Math.ceil(pos) + 1)));
  };

  const go = (dir: -1 | 1) => {
    const el = stripRef.current;
    if (!el) return;
    const next = Math.min(photos.length - 1, Math.max(0, idx + dir));
    setLoadUpTo(m => Math.max(m, Math.min(photos.length - 1, next + 1)));
    el.scrollTo({ left: next * el.clientWidth, behavior: 'smooth' });
  };

  return (
    <div className="hs-photos">
      <div className="hs-photoStrip" ref={stripRef} onScroll={onScroll}>
        {photos.map((p, i) => (
          <button
            key={p.file + i}
            type="button"
            className={`hs-photoSlide ${p.floorPlan ? 'hs-photoPlan' : ''}`}
            onClick={() => onOpen(i)}
            aria-label={`${p.floorPlan ? '평면도' : `사진 ${i + 1}`} 크게 보기`}
          >
            {i <= loadUpTo && !failed[i] && (
              <img
                src={api.housingPhotoUrl(p.file, photoV)}
                alt=""
                loading="lazy"
                decoding="async"
                draggable={false}
                onError={() => setFailed(f => ({ ...f, [i]: true }))}
              />
            )}
            {failed[i] && <span className="hs-photoFail">사진을 불러오지 못했어요</span>}
            {p.floorPlan && <span className="hs-planBadge">평면도</span>}
          </button>
        ))}
      </div>
      <span className="hs-photoCount" aria-hidden="true">{idx + 1}/{photos.length}</span>
      {photos.length > 1 && (
        <>
          <button type="button" className="hs-photoNav hs-photoPrev" onClick={() => go(-1)} disabled={idx === 0} aria-label="이전 사진">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <button type="button" className="hs-photoNav hs-photoNext" onClick={() => go(1)} disabled={idx === photos.length - 1} aria-label="다음 사진">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6" /></svg>
          </button>
        </>
      )}
    </div>
  );
}

/** 지역 '동네 · 묶음' (동네가 없는 옛 자료는 묶음만) */
function AreaText({ listing }: { listing: HousingListing }) {
  const sub = subareaOf(listing);
  const group = groupOf(listing);
  return (
    <span className="hs-areaTxt">
      {sub}
      {group !== sub && <span className="hs-areaGroupTxt"> · {group}</span>}
    </span>
  );
}

/** 지역 글자 → 작은 메뉴: 이 동네 빼고 / 이 동네만 / 이 묶음 빼고 */
function AreaButton({
  listing,
  onlyThisSub,
  groupHasMany,
  onPick,
}: {
  listing: HousingListing;
  onlyThisSub: boolean;
  groupHasMany: boolean;
  onPick: (listing: HousingListing, how: AreaPick) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useBackClose(open, close, 'housing-area-menu');

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pick = (how: AreaPick) => {
    setOpen(false);
    onPick(listing, how);
  };

  return (
    <div className="hs-areaWrap" ref={wrapRef}>
      <button type="button" className="hs-areaBtn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <AreaText listing={listing} />
        <svg className={open ? 'hs-chevUp' : ''} width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="hs-areaMenu" role="menu" aria-label="구역 거르기">
          <button type="button" role="menuitem" className="hs-areaMenuItem" onClick={() => pick('exclude')}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M6 18 18 6" /></svg>
            이 동네 빼고 보기
          </button>
          <button type="button" role="menuitem" className="hs-areaMenuItem" disabled={onlyThisSub} onClick={() => pick('only')}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="3" /></svg>
            {onlyThisSub ? '지금 이 동네만 보는 중' : '이 동네만 보기'}
          </button>
          {groupHasMany && (
            <button type="button" role="menuitem" className="hs-areaMenuItem" onClick={() => pick('excludeGroup')}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4" /><path d="m7.5 16.5 9-9" /></svg>
              <span>이 묶음({groupOf(listing)}) 빼고 보기</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function HousingCard({
  listing: l,
  rank,
  pick,
  myId,
  photoV,
  fx,
  compared,
  flash,
  onToggleStar,
  onOpenMemo,
  onOpenPhoto,
  onToggleCompare,
  onPickArea,
  onlyThisSub = false,
  groupHasMany = false,
}: HousingCardProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const mine = !!pick?.stars.some(s => s.userId === myId);
  const life = l.life ?? null;
  const krw = fmtKrw(l.rentSgd, fx);
  const specs = [
    fmtSize(l),
    l.beds != null ? `침실 ${l.beds}` : null,
    l.baths != null ? `욕실 ${l.baths}` : null,
    fmtBuilt(l.built),
  ].filter(Boolean);
  const shopCounts = life
    ? [
        life.restaurants != null ? `식당 ${life.restaurants}` : null,
        life.cafes != null ? `카페 ${life.cafes}` : null,
        life.shops != null ? `가게 ${life.shops}` : null,
      ].filter(Boolean)
    : [];
  const commute = fmtCommute(l);
  const mrt = fmtMrt(l);
  const url = safeUrl(l.url);
  const drop = typeof l.priceChangeSgd === 'number' && l.priceChangeSgd < 0 ? `${fmtSgd(-l.priceChangeSgd)} 내림` : null;
  const facilities = [
    l.pool != null ? `수영장 ${l.pool ? '있음' : '없음'}` : null,
    l.gym != null ? `헬스장 ${l.gym ? '있음' : '없음'}` : null,
  ].filter(Boolean);

  return (
    <article className={`hs-card ${flash ? 'hs-cardFlash' : ''}`} data-listing-id={l.id}>
      <PhotoStrip listing={l} photoV={photoV} onOpen={i => onOpenPhoto(l.id, i)} />

      <div className="hs-cardBody">
        {/* 2. 순위 · 이름 · 지역 + 내 별 */}
        <div className="hs-titleRow">
          <div className="hs-titleText">
            <div className="hs-nameLine">
              {rank != null
                ? <span className="hs-rankBadge">{rank}위</span>
                : <span className="hs-rankBadge hs-rankBadgeOff">순위 밖</span>}
              <h3 className="hs-name">{l.name}</h3>
            </div>
            {subareaOf(l) && (onPickArea
              ? <AreaButton listing={l} onlyThisSub={onlyThisSub} groupHasMany={groupHasMany} onPick={onPickArea} />
              : <div className="hs-area"><AreaText listing={l} /></div>)}
          </div>
          <button
            type="button"
            className={`hs-starBtn ${mine ? 'hs-starOn' : ''}`}
            onClick={() => onToggleStar(l.id)}
            aria-pressed={mine}
            aria-label={mine ? '내 별 빼기' : '별 붙이기'}
          >
            <StarIcon filled={mine} size={24} />
          </button>
        </div>
        <StarChips pick={pick} />

        {/* 3. 월세 */}
        <div className="hs-priceRow">
          <span className="hs-rent">{fmtSgd(l.rentSgd)}</span>
          <span className="hs-rentUnit">/월</span>
          {krw && <span className="hs-krw">{krw}</span>}
          {l.priceNote && <span className="hs-priceNote">{l.priceNote}</span>}
        </div>

        {/* 4. 넓이 · 침실 · 욕실 · 준공 */}
        {specs.length > 0 && <div className="hs-specs">{specs.join(' · ')}</div>}

        {/* 5. 동네 */}
        {life && (
          <div className="hs-life">
            {(life.nearbyWord || shopCounts.length > 0) && (
              <p>
                {life.nearbyWord && <strong>{life.nearbyWord}</strong>}
                {life.nearbyWord && shopCounts.length > 0 && ' · '}
                {shopCounts.length > 0 && <>걸어서 5분 안 {shopCounts.join(' · ')}</>}
              </p>
            )}
            {life.hawker?.name && (
              <p className="hs-lifeRow"><span className="hs-lifeLabel">호커</span><span>{life.hawker.name} {fmtWalk(life.hawker)}</span></p>
            )}
            {life.mall?.name && (
              <p className="hs-lifeRow"><span className="hs-lifeLabel">몰</span><span>{life.mall.name} {fmtWalk(life.mall)}</span></p>
            )}
          </div>
        )}

        {/* 6. 출근 · MRT */}
        {(commute || mrt) && (
          <div className="hs-commute">
            {commute && <span><strong>출근 {commute}</strong></span>}
            {commute && mrt && <span className="hs-dot" aria-hidden="true">·</span>}
            {mrt && <span>{mrt}</span>}
          </div>
        )}

        {/* 7. 태그 · 아기침대 방 */}
        {((l.tags?.length ?? 0) > 0 || l.babyBedRoom) && (
          <div className="hs-tags">
            {l.tags?.map((t, i) => (
              <span key={t + i} className={`hs-tag ${t.startsWith('⚠') ? 'hs-tagWarn' : ''}`}>{t}</span>
            ))}
            {l.babyBedRoom && <span className="hs-tag hs-tagBaby">아기침대 방: {l.babyBedRoom}</span>}
          </div>
        )}

        {/* 8. 한 줄 */}
        {l.oneLine && <p className="hs-oneLine">{l.oneLine}</p>}

        {/* 9. 원문 · 올라온 지 · 내린 값 */}
        <div className="hs-linkRow">
          {url && (
            <a className="hs-srcLink" href={url} target="_blank" rel="noopener noreferrer">
              원문 보기
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9" /></svg>
            </a>
          )}
          {l.onMarketDays != null && <span className="hs-meta">올라온 지 {l.onMarketDays}일째</span>}
          {drop && <span className="hs-meta hs-drop">{drop}</span>}
        </div>

        <div className="hs-cardActions">
          <button type="button" className="hs-moreBtn" aria-expanded={moreOpen} onClick={() => setMoreOpen(o => !o)}>
            {moreOpen ? '접기' : '주소·소아 진료·계약'}
            <svg className={moreOpen ? 'hs-chevUp' : ''} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
          </button>
          <label className={`hs-compareToggle ${compared ? 'hs-compareOn' : ''}`}>
            <input type="checkbox" checked={compared} onChange={() => onToggleCompare(l.id)} />
            <span className="hs-checkBox" aria-hidden="true">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            </span>
            비교
          </label>
        </div>

        {moreOpen && (
          <dl className="hs-details">
            {l.address && (<><dt>주소</dt><dd>{l.address}</dd></>)}
            {life?.clinic?.name && (<><dt>소아 진료</dt><dd>{life.clinic.name} {fmtWalk(life.clinic)}</dd></>)}
            {(l.shuttle?.board || l.shuttle?.alight) && (<><dt>출근 셔틀</dt><dd>{fmtShuttleLeg('탈 때', l.shuttle.board)} · {fmtShuttleLeg('내릴 때', l.shuttle.alight)}</dd></>)}
            {l.churchBus && (<><dt>교회 셔틀</dt><dd>{l.churchBus.stop}{l.churchBus.walkMin != null ? ` 걸어서 ${l.churchBus.walkMin}분` : ''}</dd></>)}
            {l.lease && (<><dt>계약</dt><dd>{l.lease}</dd></>)}
            {facilities.length > 0 && (<><dt>시설</dt><dd>{facilities.join(' · ')}</dd></>)}
          </dl>
        )}

        <MemoBox pick={pick} onOpen={() => onOpenMemo(l.id)} />
      </div>
    </article>
  );
}

export default memo(HousingCard);
