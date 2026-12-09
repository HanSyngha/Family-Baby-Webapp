import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiError, type DocItem, type DocSpace, type DocTree, type User } from '../api';
import DocViewer from '../components/docs/DocViewer';
import UploadSheet from '../components/docs/UploadSheet';
import {
  BackIcon, ChevronIcon, CloseIcon, FolderIcon, HomeFolderIcon, LockIcon, PeopleIcon, PlusIcon, SearchIcon, StackIcon, TypeIcon,
} from '../components/docs/DocIcons';
import { docDateLabel, docType, fmtSize, folderLabel, folderSegs, partnerName, searchWords, splitHighlight, typeLabel } from '../components/docs/format';
import './Docs.css';

/**
 * 파일(옛 이름 '문서') — 중요 문서·보고서·백업 파일 모음 (승하·하람 전용, '전체' 탭 안).
 * 개인공간(기본, 나만) / 공유공간(둘 다). 보기는 '폴더'(기본, 실제 폴더 tree)와 '모아 보기'(날짜순 + 분류 칩).
 * 검색은 두 공간을 함께, 폴더와 상관없이 평면으로 찾는다.
 *
 * 지금 공간·보기·폴더는 주소(/docs?space=&view=&path=)에 둔다 → 새로고침해도 같은 자리.
 * 폴더에 들어갈 때마다 history를 한 칸씩 쌓아(state.fdepth = 깊이) 폰 뒤로 가기 = 위 폴더가 된다.
 */

interface Props {
  user: User;
}

type Counts = { total: number; categories: { name: string; count: number }[] };
type View = 'folders' | 'all';
interface Nav { space: DocSpace; view: View; path: string }
interface FolderData { tree: DocTree; items: DocItem[]; nextCursor: string | null }
interface Step { nav: Nav; replace: boolean }

function readNav(search: string): Nav {
  const p = new URLSearchParams(search);
  const view: View = p.get('view') === 'all' ? 'all' : 'folders';
  return {
    space: p.get('space') === 'shared' ? 'shared' : 'mine',
    view,
    path: view === 'all' ? '' : folderSegs(p.get('path') ?? '').join('/'),
  };
}

function navUrl(n: Nav): string {
  const p = new URLSearchParams();
  if (n.space === 'shared') p.set('space', 'shared');
  if (n.view === 'all') p.set('view', 'all');
  else if (n.path) p.set('path', n.path);
  const s = p.toString();
  return `/docs${s ? `?${s}` : ''}`;
}

const folderKeyOf = (n: Nav) => `${n.space}|${n.path}`;

/** 실제로 스크롤하는 요소(넓은 화면은 앱 본문, 폰은 문서 전체) */
function scrollerOf(el: HTMLElement | null): HTMLElement {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 4) return p;
  }
  return document.scrollingElement as HTMLElement;
}

/**
 * 주소 = 지금 자리. 폴더로 들어가면 한 칸 push, 위 폴더로 가면 그만큼 history.back —
 * 그래서 쌓인 기록이 늘 '맨 위 → … → 지금 폴더'와 같고, 폰 뒤로 가기가 위 폴더로 간다.
 */
function useDocsNav() {
  const location = useLocation();
  const navigate = useNavigate();
  const nav = useMemo(() => readNav(location.search), [location.search]);
  const depth = folderSegs(nav.path).length;
  const fdepth = (location.state as { fdepth?: unknown } | null)?.fdepth;
  const stacked = depth === 0 || fdepth === depth;
  const pending = useRef<{ at: string; steps: Step[] } | null>(null);
  const stackedFor = useRef<string | null>(null);

  const apply = useCallback((steps: Step[]) => {
    for (const s of steps) navigate(navUrl(s.nav), { replace: s.replace, state: { fdepth: folderSegs(s.nav.path).length } });
  }, [navigate]);

  // 깊은 주소로 바로 들어왔으면(위 폴더 기록 없음) 맨 위 → … → 지금 폴더를 history에 깐다
  useEffect(() => {
    // StrictMode가 effect를 두 번 돌려도 한 번만 깐다
    if (stacked || stackedFor.current === location.key) return;
    stackedFor.current = location.key;
    const segs = folderSegs(nav.path);
    apply([
      { nav: { ...nav, path: '' }, replace: true },
      ...segs.map((_, i) => ({ nav: { ...nav, path: segs.slice(0, i + 1).join('/') }, replace: false })),
    ]);
  }, [stacked, nav, apply, location.key]);

  // 위로 돌아간 뒤(history.back은 비동기) 이어서 할 일
  useEffect(() => {
    const p = pending.current;
    pending.current = null;
    if (p && navUrl(nav) === p.at) apply(p.steps);
  }, [location.key, nav, apply]);

  const goTo = useCallback((next: Nav) => {
    const target: Nav = { ...next, path: next.view === 'all' ? '' : next.path };
    const cur = folderSegs(nav.path);
    const tgt = folderSegs(target.path);
    const sameMode = target.space === nav.space && target.view === nav.view;
    let common = 0;
    if (sameMode) while (common < cur.length && common < tgt.length && cur[common] === tgt[common]) common++;
    const up = cur.length - common;
    const steps: Step[] = [];
    // 공간·보기가 바뀌면 맨 위 기록을 새 자리로 바꿔 쓴다
    if (!sameMode) steps.push({ nav: { ...target, path: '' }, replace: true });
    for (let i = common; i < tgt.length; i++) steps.push({ nav: { ...target, path: tgt.slice(0, i + 1).join('/') }, replace: false });
    if (up === 0) {
      apply(steps);
    } else if (stacked) {
      pending.current = { at: navUrl({ ...nav, path: cur.slice(0, common).join('/') }), steps };
      navigate(-up);
    } else {
      apply([{ nav: { ...target, path: tgt.slice(0, common).join('/') }, replace: true }, ...steps.filter(s => !s.replace)]);
    }
  }, [nav, stacked, apply, navigate]);

  return { nav, goTo };
}

export default function Docs({ user }: Props) {
  const { nav, goTo } = useDocsNav();
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  // 모아 보기·검색(평면 목록)
  const [items, setItems] = useState<DocItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  // 폴더 보기: 보이는 폴더(새 폴더를 받는 동안엔 전 폴더를 흐리게 둔다 — 깜빡임 없이)
  const [folder, setFolder] = useState<{ key: string; data: FolderData } | null>(null);
  const [folderError, setFolderError] = useState<{ key: string; msg: string } | null>(null);
  const [moreState, setMoreState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [counts, setCounts] = useState<Counts | null>(null);
  const [viewer, setViewer] = useState<DocItem | null>(null);
  const [uploadFiles, setUploadFiles] = useState<File[] | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const crumbRef = useRef<HTMLOListElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const hasData = useRef(false);
  const cache = useRef(new Map<string, FolderData>());
  const scrollMemory = useRef(new Map<string, number>());
  const shownKeyRef = useRef<string | null>(null);
  const searching = q.length > 0;
  const words = searching ? searchWords(q) : [];
  const mode: 'search' | 'all' | 'folders' = searching ? 'search' : nav.view === 'all' ? 'all' : 'folders';
  const folderKey = folderKeyOf(nav);
  const space = nav.space;

  // 입력이 멈추면 찾는다
  useEffect(() => {
    const t = window.setTimeout(() => setQ(query.trim()), 300);
    return () => window.clearTimeout(t);
  }, [query]);

  const errorText = (err: unknown) => (err instanceof ApiError && err.status === 0 ? '서버에 연결할 수 없어요' : '잠시 후 다시 시도해 주세요.');

  const loadFlat = useCallback(async (silent: boolean) => {
    const my = ++seq.current;
    if (!silent) setStatus('loading');
    try {
      const res = await api.getDocs(q ? { q } : { space, category });
      if (my !== seq.current) return;
      setItems(res.items);
      setNextCursor(res.nextCursor);
      setMoreState('idle');
      setStatus('ready');
      hasData.current = true;
    } catch (err) {
      if (my !== seq.current || (silent && hasData.current)) return;
      setErrorMsg(errorText(err));
      setStatus('error');
    }
  }, [space, category, q]);

  const loadFolder = useCallback(async (silent: boolean) => {
    const my = ++seq.current;
    const key = folderKey;
    const hit = cache.current.get(key);
    if (hit) setFolder({ key, data: hit });
    if (!silent) setFolderError(e => (e && e.key === key ? null : e));
    setMoreState('idle');
    try {
      const [tree, page] = await Promise.all([api.getDocTree(space, nav.path), api.getDocs({ space, folder: nav.path })]);
      if (my !== seq.current) return;
      const data = { tree, items: page.items, nextCursor: page.nextCursor };
      cache.current.set(key, data);
      setFolder({ key, data });
      setFolderError(null);
    } catch (err) {
      if (my !== seq.current || silent || hit) return;
      setFolderError({ key, msg: errorText(err) });
    }
  }, [folderKey, space, nav.path]);

  const loadCounts = useCallback(() => {
    api.getDocCategories(space).then(setCounts).catch(() => { /* 칩만 못 보임 */ });
  }, [space]);

  const reload = useCallback((silent: boolean) => {
    if (mode === 'folders') void loadFolder(silent);
    else void loadFlat(silent);
  }, [mode, loadFolder, loadFlat]);

  useEffect(() => { reload(false); }, [reload]);
  useEffect(() => { if (mode === 'all') loadCounts(); }, [mode, loadCounts]);
  // 앱이 다시 보이면 조용히 새로(상대가 공유한 파일 반영 + 세션 이어 붙이기)
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      cache.current.clear();
      reload(true);
      if (mode === 'all') loadCounts();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reload, mode, loadCounts]);

  const folderCursor = folder && folder.key === folderKey ? folder.data.nextCursor : null;
  const listCursor = mode === 'folders' ? folderCursor : nextCursor;

  const loadMore = useCallback(async () => {
    if (!listCursor || moreState === 'loading') return;
    const my = seq.current;
    setMoreState('loading');
    try {
      if (mode === 'folders') {
        const key = folderKey;
        const res = await api.getDocs({ space, folder: nav.path, cursor: listCursor });
        if (my !== seq.current) return;
        setFolder(prev => {
          if (!prev || prev.key !== key) return prev;
          const data = { ...prev.data, items: [...prev.data.items, ...res.items.filter(d => !prev.data.items.some(p => p.id === d.id))], nextCursor: res.nextCursor };
          cache.current.set(key, data);
          return { key, data };
        });
      } else {
        const res = await api.getDocs(q ? { q, cursor: listCursor } : { space, category, cursor: listCursor });
        if (my !== seq.current) return;
        setItems(prev => [...prev, ...res.items.filter(d => !prev.some(p => p.id === d.id))]);
        setNextCursor(res.nextCursor);
      }
      setMoreState('idle');
    } catch {
      if (my === seq.current) setMoreState('error');
    }
  }, [listCursor, moreState, mode, folderKey, space, nav.path, q, category]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !listCursor || moreState !== 'idle') return;
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) void loadMore();
    }, { rootMargin: '400px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [listCursor, moreState, loadMore]);

  // 폴더마다 스크롤 자리를 기억한다(들어가면 맨 위, 뒤로 오면 보던 자리)
  const shownKey = mode === 'folders' && folder ? folder.key : null;
  useEffect(() => {
    const onScroll = () => {
      if (shownKeyRef.current) scrollMemory.current.set(shownKeyRef.current, scrollerOf(rootRef.current).scrollTop);
    };
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', onScroll, { capture: true });
  }, []);
  useLayoutEffect(() => {
    const prev = shownKeyRef.current;
    shownKeyRef.current = shownKey;
    if (!shownKey || shownKey === prev) return;
    const sc = scrollerOf(rootRef.current);
    const behavior = sc.style.scrollBehavior;
    sc.style.scrollBehavior = 'auto';
    sc.scrollTop = scrollMemory.current.get(shownKey) ?? 0;
    sc.style.scrollBehavior = behavior;
  }, [shownKey]);

  // 경로 줄은 늘 끝(지금 폴더)이 보이게
  useLayoutEffect(() => {
    const el = crumbRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [nav.path, mode]);

  const switchSpace = (next: DocSpace) => {
    if (next === space && !searching) return;
    setCategory(null);
    setQuery('');
    setQ('');
    if (next !== space) goTo({ space: next, view: nav.view, path: '' });
  };

  const switchView = (next: View) => {
    if (next === nav.view && !searching) return;
    setCategory(null);
    setQuery('');
    setQ('');
    if (next !== nav.view) goTo({ space, view: next, path: '' });
  };

  const clearSearch = () => {
    setQuery('');
    setQ('');
  };

  const openFolder = (path: string, inSpace: DocSpace = space) => {
    clearSearch();
    setCategory(null);
    goTo({ space: inSpace, view: 'folders', path });
  };

  const refreshAfterChange = () => {
    cache.current.clear();
    reload(true);
    if (mode === 'all') loadCounts();
  };

  const onChanged = (updated: DocItem) => {
    if (mode === 'folders') {
      setFolder(prev => prev && {
        key: prev.key,
        data: {
          ...prev.data,
          items: updated.space !== space
            ? prev.data.items.filter(d => d.id !== updated.id)
            : prev.data.items.map(d => (d.id === updated.id ? updated : d)),
        },
      });
    } else {
      setItems(prev => {
        if (!searching && (updated.space !== space || (category && updated.category !== category))) {
          return prev.filter(d => d.id !== updated.id);
        }
        return prev.map(d => (d.id === updated.id ? { ...updated, snippet: d.snippet } : d));
      });
    }
    setViewer(v => (v && v.id === updated.id ? updated : v));
    refreshAfterChange();
  };

  const onDeleted = (doc: DocItem) => {
    setViewer(null);
    setItems(prev => prev.filter(d => d.id !== doc.id));
    setFolder(prev => prev && { key: prev.key, data: { ...prev.data, items: prev.data.items.filter(d => d.id !== doc.id) } });
    refreshAfterChange();
  };

  const pickFiles = () => fileInputRef.current?.click();

  const chips = counts?.categories ?? [];
  const showChips = mode === 'all' && (counts?.total ?? 0) > 0;
  const partner = partnerName(user.id);
  const segs = folderSegs(nav.path);

  // ---------- 폴더 보기 본문 ----------
  const fresh = folder && folder.key === folderKey ? folder.data : null;
  const stale = !fresh && folder ? folder.data : null;
  const shown = fresh ?? (folderError?.key === folderKey ? null : stale);
  const directFiles = shown ? shown.tree.files - shown.tree.folders.reduce((s, f) => s + f.files, 0) : 0;

  const errorBlock = (title: string, msg: string, retry: () => void) => (
    <div className="app-error-state">
      <div className="app-error-icon" aria-hidden="true">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9.5" /><path d="M12 7.5v5.5M12 16.5h.01" /></svg>
      </div>
      <p className="app-error-title">{title}</p>
      <p className="app-error-desc">{msg}</p>
      <button type="button" className="app-error-btn" onClick={retry}>다시 시도</button>
    </div>
  );

  const emptySpace = (
    <div className="dc-empty">
      <div className="dc-emptyArt" aria-hidden="true">
        <span className="dc-emptySheet dc-emptySheet1" />
        <span className="dc-emptySheet dc-emptySheet2" />
        <span className="dc-emptySheet dc-emptySheet3">{space === 'mine' ? <LockIcon size={20} /> : <PeopleIcon size={20} />}</span>
      </div>
      <p className="dc-emptyTitle">아직 파일이 없어요</p>
      <p className="dc-emptyDesc">
        {space === 'mine'
          ? '여권·비자·계약서 같은 중요 문서나 백업 파일을 올려 두면 나만 볼 수 있어요.'
          : `공유공간에 올린 파일은 ${partner}님과 함께 봐요.`}
      </p>
      <button type="button" className="dc-primaryBtn" onClick={pickFiles}><PlusIcon size={18} /> 파일 올리기</button>
    </div>
  );

  const moreBlock = listCursor && (
    moreState === 'error' ? (
      <div className="app-loadmore-error">
        더 불러오지 못했어요
        <button type="button" className="app-loadmore-btn" onClick={() => { setMoreState('idle'); void loadMore(); }}>다시 시도</button>
      </div>
    ) : (
      <div ref={sentinelRef} className="dc-sentinel"><span className="dc-spinner" aria-label="더 불러오는 중" /></div>
    )
  );

  const renderFolder = () => {
    if (!shown) {
      if (folderError?.key === folderKey) return errorBlock('파일을 불러오지 못했어요', folderError.msg, () => void loadFolder(false));
      return <FolderSkeleton />;
    }
    const { tree } = shown;
    const empty = tree.files === 0;
    return (
      <div className={`dc-folderView ${stale && !fresh ? 'dc-stale' : ''}`} aria-busy={!fresh}>
        {empty && (segs.length === 0 ? emptySpace : (
          <div className="dc-empty">
            <div className="dc-emptyIcon dc-emptyIconFolder" aria-hidden="true"><FolderIcon size={28} /></div>
            <p className="dc-emptyTitle">이 폴더는 비어 있어요</p>
            <p className="dc-emptyDesc">{space === 'mine' ? '개인공간' : '공유공간'}에서 이 폴더에 볼 수 있는 파일이 없어요.</p>
            <button type="button" className="dc-secondaryBtn" onClick={() => openFolder(segs.slice(0, -1).join('/'))}>위 폴더로</button>
          </div>
        ))}
        {tree.folders.length > 0 && (
          <ul className="dc-folders" aria-label="폴더">
            {tree.folders.map((f, i) => (
              <li key={f.path} style={{ animationDelay: `${Math.min(i, 12) * 25}ms` }}>
                <button type="button" className="dc-folderRow" onClick={() => openFolder(f.path)}>
                  <span className="dc-folderTile" aria-hidden="true"><FolderIcon size={22} /></span>
                  <span className="dc-folderText">
                    <span className="dc-folderName">{f.name}</span>
                    <span className="dc-folderMeta">{f.files.toLocaleString('ko-KR')}개 · {fmtSize(f.size)}</span>
                  </span>
                  <span className="dc-folderChevron" aria-hidden="true"><ChevronIcon /></span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {shown.items.length > 0 && (
          <>
            {tree.folders.length > 0 && (
              <p className="dc-sectionLabel">이 폴더의 파일 <span>{directFiles.toLocaleString('ko-KR')}개</span></p>
            )}
            <ul className="dc-list">
              {shown.items.map((d, i) => (
                <li key={d.id} style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }}>
                  <DocCard doc={d} words={[]} showSpace={false} onOpen={() => setViewer(d)} />
                </li>
              ))}
            </ul>
          </>
        )}
        {fresh && moreBlock}
      </div>
    );
  };

  // ---------- 모아 보기·검색 본문 ----------
  const renderFlat = () => {
    if (status === 'loading') return <SkeletonList />;
    if (status === 'error') return errorBlock('파일을 불러오지 못했어요', errorMsg, () => void loadFlat(false));
    if (items.length === 0) {
      if (searching) {
        return (
          <div className="dc-empty">
            <div className="dc-emptyIcon dc-emptyIconSearch" aria-hidden="true"><SearchIcon size={28} /></div>
            <p className="dc-emptyTitle">‘{q}’에 맞는 파일이 없어요</p>
            <p className="dc-emptyDesc">제목·꼬리표·설명·본문에서 모든 낱말을 찾아요.</p>
            <button type="button" className="dc-secondaryBtn" onClick={clearSearch}>검색 지우기</button>
          </div>
        );
      }
      if (category) {
        return (
          <div className="dc-empty">
            <p className="dc-emptyTitle">이 분류에는 파일이 없어요</p>
            <button type="button" className="dc-secondaryBtn" onClick={() => setCategory(null)}>전체 보기</button>
          </div>
        );
      }
      return emptySpace;
    }
    return (
      <>
        <ul className="dc-list">
          {items.map((d, i) => (
            <li key={d.id} style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }}>
              <DocCard
                doc={d}
                words={words}
                showSpace={searching}
                onOpen={() => setViewer(d)}
                onFolder={d.folder ? () => openFolder(d.folder, d.space) : undefined}
              />
            </li>
          ))}
        </ul>
        {moreBlock}
      </>
    );
  };

  return (
    <div className="dc-root" ref={rootRef}>
      <header className="dc-header">
        <div className="dc-headerRow">
          <Link to="/all" className="dc-backBtn" aria-label="전체로 돌아가기"><BackIcon /></Link>
          <h1 className="dc-title">파일</h1>
        </div>

        <div className={`dc-segment ${searching ? 'dc-segmentDim' : ''}`} role="tablist" aria-label="공간">
          <button type="button" role="tab" aria-selected={!searching && space === 'mine'} className={`dc-segBtn ${space === 'mine' ? 'dc-segBtnOn' : ''}`} onClick={() => switchSpace('mine')}>
            <LockIcon size={15} /> 개인공간
          </button>
          <button type="button" role="tab" aria-selected={!searching && space === 'shared'} className={`dc-segBtn ${space === 'shared' ? 'dc-segBtnOn' : ''}`} onClick={() => switchSpace('shared')}>
            <PeopleIcon size={15} /> 공유공간
          </button>
        </div>

        <div className="dc-subRow">
          <div className={`dc-viewSeg ${searching ? 'dc-segmentDim' : ''}`} role="tablist" aria-label="보기">
            <button type="button" role="tab" aria-selected={!searching && nav.view === 'folders'} className={`dc-viewBtn ${nav.view === 'folders' ? 'dc-viewBtnOn' : ''}`} onClick={() => switchView('folders')}>
              <FolderIcon size={15} /> 폴더
            </button>
            <button type="button" role="tab" aria-selected={!searching && nav.view === 'all'} className={`dc-viewBtn ${nav.view === 'all' ? 'dc-viewBtnOn' : ''}`} onClick={() => switchView('all')}>
              <StackIcon size={15} /> 모아 보기
            </button>
          </div>
          <p className="dc-spaceHint">
            {space === 'mine' ? '나만 보는 파일이에요. 파일마다 공유할 수 있어요.' : `${partner}님과 함께 보는 파일이에요.`}
          </p>
        </div>

        <div className="dc-search">
          <span className="dc-searchIcon"><SearchIcon /></span>
          <input
            className="dc-searchInput"
            type="search"
            inputMode="search"
            enterKeyHint="search"
            placeholder="이름·꼬리표·내용으로 찾기"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') setQ(query.trim()); }}
            aria-label="파일 검색"
          />
          {query && (
            <button type="button" className="dc-searchClear" onClick={clearSearch} aria-label="검색어 지우기"><CloseIcon size={16} /></button>
          )}
        </div>

        {showChips && (
          <div className="dc-chips" role="radiogroup" aria-label="분류">
            <button type="button" role="radio" aria-checked={!category} className={`dc-chip ${!category ? 'dc-chipOn' : ''}`} onClick={() => setCategory(null)}>
              전체 <span className="dc-chipCount">{counts!.total}</span>
            </button>
            {chips.map(c => (
              <button key={c.name} type="button" role="radio" aria-checked={category === c.name} className={`dc-chip ${category === c.name ? 'dc-chipOn' : ''}`} onClick={() => setCategory(cur => (cur === c.name ? null : c.name))}>
                {c.name} <span className="dc-chipCount">{c.count}</span>
              </button>
            ))}
            {category && !chips.some(c => c.name === category) && (
              <button type="button" role="radio" aria-checked className="dc-chip dc-chipOn" onClick={() => setCategory(null)}>
                {category} <span className="dc-chipCount">0</span>
              </button>
            )}
          </div>
        )}

        {mode === 'folders' && (
          <div className="dc-crumbBar">
            <nav className="dc-crumbs" aria-label="폴더 경로">
              <ol className="dc-crumbList" ref={crumbRef}>
                <li>
                  <button
                    type="button"
                    className={`dc-crumb dc-crumbRoot ${segs.length === 0 ? 'dc-crumbOn' : ''}`}
                    aria-current={segs.length === 0 ? 'page' : undefined}
                    onClick={() => openFolder('')}
                  >
                    <HomeFolderIcon size={15} /> 파일
                  </button>
                </li>
                {segs.map((s, i) => (
                  <li key={`${i}-${s}`}>
                    <span className="dc-crumbSep" aria-hidden="true"><ChevronIcon size={13} /></span>
                    <button
                      type="button"
                      className={`dc-crumb ${i === segs.length - 1 ? 'dc-crumbOn' : ''}`}
                      aria-current={i === segs.length - 1 ? 'page' : undefined}
                      onClick={() => openFolder(segs.slice(0, i + 1).join('/'))}
                    >
                      {s}
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
            <p className="dc-folderSum" aria-live="polite">
              {fresh
                ? <>{fresh.tree.files.toLocaleString('ko-KR')}개 · {fmtSize(fresh.tree.size)}</>
                : <span className="dc-skel dc-skelSum" aria-label="세는 중" />}
            </p>
          </div>
        )}

        {searching && status === 'ready' && items.length > 0 && (
          <p className="dc-searchNote">개인·공유 두 공간에서 찾았어요 · {items.length}{nextCursor ? '+' : ''}건</p>
        )}
      </header>

      <div className="dc-main">
        {mode === 'folders' ? renderFolder() : renderFlat()}
      </div>

      <button type="button" className="dc-fab" onClick={pickFiles} aria-label={space === 'shared' && !searching ? '공유공간에 파일 올리기' : '파일 올리기'}>
        <PlusIcon />
      </button>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={e => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) setUploadFiles(files);
        }}
      />

      {uploadFiles && (
        <UploadSheet
          files={uploadFiles}
          space={searching ? 'mine' : space}
          folder={mode === 'folders' ? nav.path : ''}
          user={user}
          onClose={() => setUploadFiles(null)}
          onUploaded={refreshAfterChange}
          onOpenDoc={doc => { setUploadFiles(null); setViewer(doc); }}
        />
      )}
      {viewer && (
        <DocViewer
          doc={viewer}
          user={user}
          onClose={() => setViewer(null)}
          onChanged={onChanged}
          onDeleted={onDeleted}
        />
      )}
    </div>
  );
}

function Highlight({ text, words }: { text: string; words: string[] }) {
  if (words.length === 0) return <>{text}</>;
  return <>{splitHighlight(text, words).map((p, i) => (p.hit ? <mark key={i} className="dc-mark">{p.text}</mark> : <span key={i}>{p.text}</span>))}</>;
}

function DocCard({ doc, words, showSpace, onOpen, onFolder }: {
  doc: DocItem;
  words: string[];
  showSpace: boolean;
  onOpen: () => void;
  /** 주면 카드 아래에 '어느 폴더' 줄(누르면 그 폴더로) */
  onFolder?: () => void;
}) {
  const type = docType(doc);
  const meta = (
    <>
      {showSpace && (
        <span className={`dc-spaceTag ${doc.space === 'shared' ? 'dc-spaceTagShared' : ''}`}>
          {doc.space === 'shared' ? <PeopleIcon size={11} /> : <LockIcon size={11} />}
          {doc.space === 'shared' ? '공유' : '개인'}
        </span>
      )}
      <span>{docDateLabel(doc)}</span>
      <span className="dc-dot" aria-hidden="true">·</span>
      <span>{doc.category}</span>
      {doc.pages ? <><span className="dc-dot" aria-hidden="true">·</span><span>{doc.pages}쪽</span></> : null}
      <span className="dc-dot" aria-hidden="true">·</span>
      <span>{fmtSize(doc.size)}</span>
      {doc.space === 'shared' && !doc.mine && <span className="dc-byTag">{doc.createdByName} 올림</span>}
      {doc.space === 'shared' && doc.mine && <span className="dc-byTag dc-byTagMine">내가 올림</span>}
    </>
  );

  const card = type === 'report' ? (
    <button type="button" className="dc-card dc-reportCard" onClick={onOpen}>
      <span className="dc-reportGlow" aria-hidden="true" />
      <span className="dc-reportTop">
        <span className="dc-reportBadge"><TypeIcon type="report" size={15} /> 보고서</span>
        <span className="dc-reportOpen" aria-hidden="true">펼쳐 보기 →</span>
      </span>
      <span className="dc-cardTitle dc-reportTitle"><Highlight text={doc.title} words={words} /></span>
      {doc.summary && <span className="dc-cardSummary dc-reportSummary"><Highlight text={doc.summary} words={words} /></span>}
      {doc.snippet && <span className="dc-snippet dc-reportSnippet"><Highlight text={doc.snippet} words={words} /></span>}
      <span className="dc-cardMeta dc-reportMeta">{meta}</span>
      {doc.tags.length > 0 && (
        <span className="dc-tags">{doc.tags.map(t => <span key={t} className="dc-tag dc-tagReport">#<Highlight text={t} words={words} /></span>)}</span>
      )}
    </button>
  ) : (
    <button type="button" className="dc-card" onClick={onOpen}>
      <span className={`dc-typeTile dc-type-${type}`}>
        <TypeIcon type={type} />
        <span className="dc-typeLabel">{typeLabel(doc)}</span>
      </span>
      <span className="dc-cardBody">
        <span className="dc-cardTitle"><Highlight text={doc.title} words={words} /></span>
        <span className="dc-cardMeta">{meta}</span>
        {doc.summary && <span className="dc-cardSummary"><Highlight text={doc.summary} words={words} /></span>}
        {doc.snippet && <span className="dc-snippet"><Highlight text={doc.snippet} words={words} /></span>}
        {doc.tags.length > 0 && (
          <span className="dc-tags">{doc.tags.map(t => <span key={t} className="dc-tag">#<Highlight text={t} words={words} /></span>)}</span>
        )}
      </span>
    </button>
  );

  if (!onFolder) return card;
  return (
    <div className={`dc-cardWrap ${type === 'report' ? 'dc-cardWrapReport' : ''}`}>
      {card}
      <button type="button" className="dc-cardFolder" onClick={onFolder} aria-label={`${folderLabel(doc.folder)} 폴더로 가기`}>
        <FolderIcon size={14} />
        <span className="dc-cardFolderPath">{folderLabel(doc.folder)}</span>
        <ChevronIcon size={14} />
      </button>
    </div>
  );
}

function SkeletonList() {
  return (
    <ul className="dc-list" aria-busy="true" aria-label="불러오는 중">
      {[0, 1, 2, 3].map(i => (
        <li key={i}>
          <div className="dc-card dc-skelCard">
            <span className="dc-skel dc-skelTile" />
            <span className="dc-cardBody">
              <span className="dc-skel dc-skelLine" style={{ width: '68%' }} />
              <span className="dc-skel dc-skelLine dc-skelLineSm" style={{ width: '42%' }} />
              <span className="dc-skel dc-skelLine dc-skelLineSm" style={{ width: '84%' }} />
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function FolderSkeleton() {
  return (
    <div aria-busy="true" aria-label="불러오는 중">
      <ul className="dc-folders">
        {[0, 1, 2].map(i => (
          <li key={i}>
            <div className="dc-folderRow dc-skelCard">
              <span className="dc-skel dc-skelFolderTile" />
              <span className="dc-folderText">
                <span className="dc-skel dc-skelLine" style={{ width: `${56 - i * 9}%` }} />
                <span className="dc-skel dc-skelLine dc-skelLineSm" style={{ width: '30%' }} />
              </span>
            </div>
          </li>
        ))}
      </ul>
      <SkeletonList />
    </div>
  );
}
