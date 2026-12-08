import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError, type DocItem, type DocSpace, type User } from '../api';
import DocViewer from '../components/docs/DocViewer';
import UploadSheet from '../components/docs/UploadSheet';
import { BackIcon, CloseIcon, LockIcon, PeopleIcon, PlusIcon, SearchIcon, TypeIcon } from '../components/docs/DocIcons';
import { DOC_ACCEPT, docDateLabel, docType, partnerName, searchWords, splitHighlight, typeLabel } from '../components/docs/format';
import './Docs.css';

/**
 * 문서 — 중요 문서·보고서 모음 (승하·하람 전용, '전체' 탭 안).
 * 개인공간(기본, 나만) / 공유공간(둘 다). 검색은 두 공간을 함께 찾는다.
 */

interface Props {
  user: User;
}

type Counts = { total: number; categories: { name: string; count: number }[] };

export default function Docs({ user }: Props) {
  const [space, setSpace] = useState<DocSpace>('mine');
  const [query, setQuery] = useState('');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [items, setItems] = useState<DocItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [moreState, setMoreState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [counts, setCounts] = useState<Counts | null>(null);
  const [viewer, setViewer] = useState<DocItem | null>(null);
  const [uploadFiles, setUploadFiles] = useState<File[] | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const hasData = useRef(false);
  const searching = q.length > 0;
  const words = searching ? searchWords(q) : [];

  // 입력이 멈추면 찾는다
  useEffect(() => {
    const t = window.setTimeout(() => setQ(query.trim()), 300);
    return () => window.clearTimeout(t);
  }, [query]);

  const load = useCallback(async (silent: boolean) => {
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
      setErrorMsg(err instanceof ApiError && err.status === 0 ? '서버에 연결할 수 없어요' : '잠시 후 다시 시도해 주세요.');
      setStatus('error');
    }
  }, [space, category, q]);

  const loadCounts = useCallback(() => {
    api.getDocCategories(space).then(setCounts).catch(() => { /* 칩만 못 보임 */ });
  }, [space]);

  useEffect(() => { void load(false); }, [load]);
  useEffect(() => { loadCounts(); }, [loadCounts]);
  // 앱이 다시 보이면 조용히 새로(상대가 공유한 문서 반영 + 세션 이어 붙이기)
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void load(true);
      loadCounts();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load, loadCounts]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || moreState === 'loading') return;
    const my = seq.current;
    setMoreState('loading');
    try {
      const res = await api.getDocs(q ? { q, cursor: nextCursor } : { space, category, cursor: nextCursor });
      if (my !== seq.current) return;
      setItems(prev => [...prev, ...res.items.filter(d => !prev.some(p => p.id === d.id))]);
      setNextCursor(res.nextCursor);
      setMoreState('idle');
    } catch {
      if (my === seq.current) setMoreState('error');
    }
  }, [nextCursor, moreState, q, space, category]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !nextCursor || moreState !== 'idle') return;
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) void loadMore();
    }, { rootMargin: '400px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [nextCursor, moreState, loadMore]);

  const switchSpace = (next: DocSpace) => {
    if (next === space && !searching) return;
    setSpace(next);
    setCategory(null);
    setQuery('');
    setQ('');
  };

  const clearSearch = () => {
    setQuery('');
    setQ('');
  };

  const onChanged = (updated: DocItem) => {
    setItems(prev => {
      if (!searching && (updated.space !== space || (category && updated.category !== category))) {
        return prev.filter(d => d.id !== updated.id);
      }
      return prev.map(d => (d.id === updated.id ? { ...updated, snippet: d.snippet } : d));
    });
    setViewer(v => (v && v.id === updated.id ? updated : v));
    loadCounts();
  };

  const onDeleted = (doc: DocItem) => {
    setViewer(null);
    setItems(prev => prev.filter(d => d.id !== doc.id));
    loadCounts();
  };

  const pickFiles = () => fileInputRef.current?.click();

  const chips = counts?.categories ?? [];
  const showChips = !searching && (counts?.total ?? 0) > 0;
  const partner = partnerName(user.id);

  return (
    <div className="dc-root">
      <header className="dc-header">
        <div className="dc-headerRow">
          <Link to="/all" className="dc-backBtn" aria-label="전체로 돌아가기"><BackIcon /></Link>
          <h1 className="dc-title">문서</h1>
        </div>

        <div className={`dc-segment ${searching ? 'dc-segmentDim' : ''}`} role="tablist" aria-label="공간">
          <button type="button" role="tab" aria-selected={!searching && space === 'mine'} className={`dc-segBtn ${space === 'mine' ? 'dc-segBtnOn' : ''}`} onClick={() => switchSpace('mine')}>
            <LockIcon size={15} /> 개인공간
          </button>
          <button type="button" role="tab" aria-selected={!searching && space === 'shared'} className={`dc-segBtn ${space === 'shared' ? 'dc-segBtnOn' : ''}`} onClick={() => switchSpace('shared')}>
            <PeopleIcon size={15} /> 공유공간
          </button>
        </div>
        <p className="dc-spaceHint">
          {space === 'mine' ? '나만 보는 문서예요. 문서마다 공유할 수 있어요.' : `${partner}님과 함께 보는 문서예요.`}
        </p>

        <div className="dc-search">
          <span className="dc-searchIcon"><SearchIcon /></span>
          <input
            className="dc-searchInput"
            type="search"
            inputMode="search"
            enterKeyHint="search"
            placeholder="제목·꼬리표·내용으로 찾기"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') setQ(query.trim()); }}
            aria-label="문서 검색"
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
        {searching && status === 'ready' && items.length > 0 && (
          <p className="dc-searchNote">개인·공유 두 공간에서 찾았어요 · {items.length}{nextCursor ? '+' : ''}건</p>
        )}
      </header>

      <div className="dc-main">
        {status === 'loading' && <SkeletonList />}
        {status === 'error' && (
          <div className="app-error-state">
            <div className="app-error-icon" aria-hidden="true">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9.5" /><path d="M12 7.5v5.5M12 16.5h.01" /></svg>
            </div>
            <p className="app-error-title">문서를 불러오지 못했어요</p>
            <p className="app-error-desc">{errorMsg}</p>
            <button type="button" className="app-error-btn" onClick={() => void load(false)}>다시 시도</button>
          </div>
        )}
        {status === 'ready' && items.length === 0 && (
          searching ? (
            <div className="dc-empty">
              <div className="dc-emptyIcon dc-emptyIconSearch" aria-hidden="true"><SearchIcon size={28} /></div>
              <p className="dc-emptyTitle">‘{q}’에 맞는 문서가 없어요</p>
              <p className="dc-emptyDesc">제목·꼬리표·설명·본문에서 모든 낱말을 찾아요.</p>
              <button type="button" className="dc-secondaryBtn" onClick={clearSearch}>검색 지우기</button>
            </div>
          ) : category ? (
            <div className="dc-empty">
              <p className="dc-emptyTitle">이 분류에는 문서가 없어요</p>
              <button type="button" className="dc-secondaryBtn" onClick={() => setCategory(null)}>전체 보기</button>
            </div>
          ) : (
            <div className="dc-empty">
              <div className="dc-emptyArt" aria-hidden="true">
                <span className="dc-emptySheet dc-emptySheet1" />
                <span className="dc-emptySheet dc-emptySheet2" />
                <span className="dc-emptySheet dc-emptySheet3">{space === 'mine' ? <LockIcon size={20} /> : <PeopleIcon size={20} />}</span>
              </div>
              <p className="dc-emptyTitle">아직 문서가 없어요</p>
              <p className="dc-emptyDesc">
                {space === 'mine'
                  ? '여권·비자·계약서처럼 중요한 문서를 올려 두면 나만 볼 수 있어요.'
                  : `공유공간에 올린 문서는 ${partner}님과 함께 봐요.`}
              </p>
              <button type="button" className="dc-primaryBtn" onClick={pickFiles}><PlusIcon size={18} /> 문서 올리기</button>
            </div>
          )
        )}
        {status === 'ready' && items.length > 0 && (
          <ul className="dc-list">
            {items.map((d, i) => (
              <li key={d.id} style={{ animationDelay: `${Math.min(i, 12) * 30}ms` }}>
                <DocCard doc={d} words={words} showSpace={searching} onOpen={() => setViewer(d)} />
              </li>
            ))}
          </ul>
        )}
        {status === 'ready' && nextCursor && (
          moreState === 'error' ? (
            <div className="app-loadmore-error">
              더 불러오지 못했어요
              <button type="button" className="app-loadmore-btn" onClick={() => { setMoreState('idle'); void loadMore(); }}>다시 시도</button>
            </div>
          ) : (
            <div ref={sentinelRef} className="dc-sentinel"><span className="dc-spinner" aria-label="더 불러오는 중" /></div>
          )
        )}
      </div>

      <button type="button" className="dc-fab" onClick={pickFiles} aria-label={space === 'shared' && !searching ? '공유공간에 문서 올리기' : '문서 올리기'}>
        <PlusIcon />
      </button>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={DOC_ACCEPT}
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
          user={user}
          onClose={() => setUploadFiles(null)}
          onUploaded={() => { void load(true); loadCounts(); }}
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

function DocCard({ doc, words, showSpace, onOpen }: { doc: DocItem; words: string[]; showSpace: boolean; onOpen: () => void }) {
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
      {doc.space === 'shared' && !doc.mine && <span className="dc-byTag">{doc.createdByName} 올림</span>}
      {doc.space === 'shared' && doc.mine && <span className="dc-byTag dc-byTagMine">내가 올림</span>}
    </>
  );

  if (type === 'report') {
    return (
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
    );
  }

  return (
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
