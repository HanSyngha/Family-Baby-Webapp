import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { api, ApiError, type DocItem, type User } from '../../api';
import { useBackClose } from '../../hooks/useBackClose';
import { showToast } from '../ui/Toast';
import { DOC_CATEGORIES, docDateLabel, docType, fmtDate, fmtSize, folderLabel, isViewableImage, partnerName, typeLabel } from './format';
import { AlertIcon, CloseIcon, DownloadIcon, EditIcon, FolderIcon, LockIcon, MoreIcon, PeopleIcon, TrashIcon, TypeIcon } from './DocIcons';
import { ZoomImage } from './zoom';

// pdf.js는 PDF를 열 때만 받는다(별도 청크).
const PdfView = lazy(() => import('./PdfView'));

interface Props {
  doc: DocItem;
  user: User;
  onClose: () => void;
  onChanged: (doc: DocItem) => void;
  onDeleted: (doc: DocItem) => void;
}

type Confirm = 'share' | 'unshare' | 'delete';

export default function DocViewer({ doc, user, onClose, onChanged, onDeleted }: Props) {
  const type = docType(doc);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [editing, setEditing] = useState(false);
  const [barHidden, setBarHidden] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [frameLoaded, setFrameLoaded] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const layerOpen = menuOpen || !!confirm || editing;
  const fileUrl = api.docFileUrl(doc);
  useBackClose(true, onClose, 'docs-viewer');

  useEffect(() => {
    setFailed(null);
    setFrameLoaded(false);
  }, [doc.id, doc.v]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !layerOpen) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [layerOpen, onClose]);

  // 보고서는 불투명 출처라 스크롤을 직접 못 본다 → 서버가 붙인 작은 스크립트가 방향만 알려 준다
  useEffect(() => {
    if (type !== 'report') return;
    const onMessage = (e: MessageEvent) => {
      if (!iframeRef.current || e.source !== iframeRef.current.contentWindow) return;
      const d = e.data as { pfDocsScroll?: number; y?: number; d?: number } | null;
      if (!d || d.pfDocsScroll !== 1) return;
      if (typeof d.y === 'number' && d.y < 24) setBarHidden(false);
      else if (d.d === 1) setBarHidden(true);
      else if (d.d === -1) setBarHidden(false);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [type]);

  const viewableImage = type === 'image' && isViewableImage(doc);
  const dark = !failed && (type === 'pdf' || viewableImage || type === 'video');
  const partner = partnerName(user.id);

  return createPortal(
    <div
      className={`dc-viewer ${dark ? 'dc-viewerDark' : ''} ${type === 'report' ? 'dc-viewerReport' : ''} ${barHidden ? 'dc-viewerBarHidden' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={doc.title}
      data-no-tab-swipe
    >
      <div className="dc-viewerBar">
        <button type="button" className="dc-viewerBtn" onClick={onClose} aria-label="닫기">
          <CloseIcon size={22} />
        </button>
        <div className="dc-viewerTitleWrap">
          <div className="dc-viewerTitle">{doc.title}</div>
          <div className="dc-viewerSub">
            {doc.space === 'shared' ? <PeopleIcon size={12} /> : <LockIcon size={12} />}
            <span>{doc.space === 'shared' ? '공유' : '개인'}</span>
            <span aria-hidden="true">·</span>
            <span>{typeLabel(doc)}</span>
            {doc.pages ? <><span aria-hidden="true">·</span><span>{doc.pages}쪽</span></> : null}
          </div>
        </div>
        <button type="button" className="dc-viewerBtn" onClick={() => setMenuOpen(true)} aria-label="더보기">
          <MoreIcon />
        </button>
      </div>

      <div className="dc-viewerBody">
        {type === 'report' && (
          <>
            {!frameLoaded && (
              <div className="dc-viewerLoading"><span className="dc-spinner" aria-hidden="true" /><span>보고서 여는 중…</span></div>
            )}
            <iframe
              ref={iframeRef}
              key={fileUrl}
              src={fileUrl}
              title={doc.title}
              className="dc-reportFrame"
              sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
              referrerPolicy="no-referrer"
              onLoad={() => setFrameLoaded(true)}
            />
          </>
        )}
        {type === 'pdf' && (failed
          ? <Fallback doc={doc} message={failed} />
          : (
            <Suspense fallback={<div className="dc-viewerLoading dc-viewerLoadingDark"><span className="dc-spinner" aria-hidden="true" /><span>PDF 보기 준비 중…</span></div>}>
              <PdfView key={fileUrl} url={fileUrl} onFail={setFailed} />
            </Suspense>
          ))}
        {type === 'image' && (viewableImage && !failed
          ? <ZoomImage key={fileUrl} src={fileUrl} alt={doc.title} onError={() => setFailed('사진을 불러오지 못했어요')} />
          : <Fallback doc={doc} message={failed ?? undefined} />)}
        {type === 'video' && (failed
          ? <Fallback doc={doc} message={failed} />
          : <MediaView key={fileUrl} kind="video" doc={doc} url={fileUrl} onFail={setFailed} />)}
        {type === 'audio' && (failed
          ? <Fallback doc={doc} message={failed} />
          : <MediaView key={fileUrl} kind="audio" doc={doc} url={fileUrl} onFail={setFailed} />)}
        {(type === 'archive' || type === 'other') && <Fallback doc={doc} />}
      </div>

      {menuOpen && (
        <MoreSheet
          doc={doc}
          partner={partner}
          onClose={() => setMenuOpen(false)}
          onPick={action => {
            setMenuOpen(false);
            if (action === 'edit') setEditing(true);
            else setConfirm(action);
          }}
        />
      )}
      {confirm && (
        <ConfirmSheet
          kind={confirm}
          doc={doc}
          partner={partner}
          onClose={() => setConfirm(null)}
          onDone={updated => {
            setConfirm(null);
            if (updated) onChanged(updated);
            else onDeleted(doc);
          }}
        />
      )}
      {editing && (
        <EditSheet
          doc={doc}
          onClose={() => setEditing(false)}
          onSaved={updated => {
            setEditing(false);
            onChanged(updated);
            showToast('고쳤어요', 'info');
          }}
        />
      )}
    </div>,
    document.body,
  );
}

/**
 * 영상·소리: 서버 주소(Range 스트리밍)를 그대로 재생한다. 재생 오류면 세션을 한 번 이어 붙여 다시 해 보고,
 * 그래도 안 되면(mov·mkv 코덱 등) 내려받기 카드로.
 */
function MediaView({ kind, doc, url, onFail }: { kind: 'video' | 'audio'; doc: DocItem; url: string; onFail: (msg: string) => void }) {
  const [attempt, setAttempt] = useState(0);
  const failMsg = kind === 'video'
    ? '이 영상은 앱에서 재생할 수 없어요. 내려받아서 열어 주세요.'
    : '이 소리 파일은 앱에서 재생할 수 없어요. 내려받아서 열어 주세요.';
  const onError = () => {
    if (attempt > 0) {
      onFail(failMsg);
      return;
    }
    void api.refreshDocSession().then(ok => (ok ? setAttempt(1) : onFail(failMsg)), () => onFail(failMsg));
  };
  if (kind === 'video') {
    return (
      <div className="dc-videoStage">
        <video key={attempt} className="dc-video" src={url} controls playsInline preload="metadata" onError={onError} />
      </div>
    );
  }
  return (
    <div className="dc-fallback">
      <div className="dc-fallbackCard dc-audioCard">
        <span className="dc-typeTile dc-typeTileLg dc-type-audio"><TypeIcon type="audio" size={30} /></span>
        <div className="dc-fallbackName">{doc.title}</div>
        <div className="dc-fallbackMeta">{typeLabel(doc)} · {fmtSize(doc.size)}</div>
        <audio key={attempt} className="dc-audio" src={url} controls preload="metadata" onError={onError} />
        <FileFacts doc={doc} />
        <a className="dc-secondaryBtn" href={api.docFileUrl(doc, true)} download={doc.origName}>
          <DownloadIcon size={18} /> 내려받기
        </a>
      </div>
    </div>
  );
}

/** 날짜·폴더·원래 파일 이름 */
function FileFacts({ doc }: { doc: DocItem }) {
  return (
    <dl className="dc-facts">
      <div><dt>날짜</dt><dd>{docDateLabel(doc)}</dd></div>
      <div><dt>폴더</dt><dd><FolderIcon size={13} /> {folderLabel(doc.folder)}</dd></div>
      <div><dt>파일</dt><dd className="dc-factsName">{doc.origName}</dd></div>
    </dl>
  );
}

/** 앱에서 바로 못 보는 형식(docx·압축 등)·열기 실패: 아이콘·이름·크기·날짜·폴더 + 내려받기 + 본문 앞부분(압축은 들어 있는 파일) */
function Fallback({ doc, message }: { doc: DocItem; message?: string }) {
  const type = docType(doc);
  const heic = doc.mime === 'image/heic';
  const text = doc.mime.startsWith('text/') && !!doc.preview;
  const archive = type === 'archive';
  return (
    <div className="dc-fallback">
      <div className="dc-fallbackCard">
        <span className={`dc-typeTile dc-typeTileLg dc-type-${type}`}><TypeIcon type={type} size={30} /></span>
        <div className="dc-fallbackName">{doc.title}</div>
        <div className="dc-fallbackMeta">{typeLabel(doc)} · {fmtSize(doc.size)}</div>
        <FileFacts doc={doc} />
        <p className="dc-fallbackMsg">
          {message ?? (heic
            ? 'HEIC 사진은 앱에서 바로 볼 수 없어요. 내려받아서 열어 주세요.'
            : text
              ? '글 파일이에요. 아래에서 내용을 볼 수 있어요.'
              : archive
                ? (doc.preview ? '압축 파일이에요. 아래에서 들어 있는 파일을 볼 수 있어요.' : '압축 파일은 앱에서 열 수 없어요. 내려받아서 열어 주세요.')
                : '미리 볼 수 없는 형식이에요. 내려받아서 열어 주세요.')}
        </p>
        <a className="dc-primaryBtn" href={api.docFileUrl(doc, true)} download={doc.origName}>
          <DownloadIcon size={18} /> 내려받기
        </a>
      </div>
      {doc.preview && (
        <section className={`dc-previewText ${archive ? 'dc-previewList' : ''}`} aria-label={archive ? '들어 있는 파일' : '본문 미리보기'}>
          <div className="dc-previewLabel">{archive ? '들어 있는 파일' : '본문 미리보기'}</div>
          {archive
            ? <pre>{doc.preview}{doc.preview.length >= 1500 ? '\n…' : ''}</pre>
            : <p>{doc.preview}{doc.preview.length >= 1500 ? '…' : ''}</p>}
        </section>
      )}
    </div>
  );
}

// ============================================================
// 더보기 · 정보
// ============================================================

function MoreSheet({ doc, partner, onClose, onPick }: {
  doc: DocItem;
  partner: string;
  onClose: () => void;
  onPick: (action: Confirm | 'edit') => void;
}) {
  useBackClose(true, onClose, 'docs-more');
  useEscape(onClose);
  return (
    <Sheet label="파일 더보기" onClose={onClose}>
      <div className="dc-infoHead">
        <div className="dc-sheetTitle">{doc.title}</div>
        <div className="dc-infoMeta">
          <span className="dc-catPill">{doc.category}</span>
          <span>{docDateLabel(doc)}</span>
          <span>{typeLabel(doc)} · {fmtSize(doc.size)}{doc.pages ? ` · ${doc.pages}쪽` : ''}</span>
        </div>
        {doc.tags.length > 0 && (
          <div className="dc-tags">{doc.tags.map(t => <span key={t} className="dc-tag">#{t}</span>)}</div>
        )}
        {doc.summary && <p className="dc-infoSummary">{doc.summary}</p>}
        <div className="dc-infoFile">폴더 {folderLabel(doc.folder)} · 파일 {doc.origName} · {fmtDate(doc.createdAt)} 올림{doc.space === 'shared' ? ` · ${doc.createdByName}` : ''}</div>
      </div>
      <div className="dc-actions">
        <a className="dc-action" href={api.docFileUrl(doc, true)} download={doc.origName} onClick={onClose}>
          <DownloadIcon /> <span>내려받기</span>
        </a>
        {doc.mine ? (
          <>
            {doc.space === 'mine' ? (
              <button type="button" className="dc-action" onClick={() => onPick('share')}>
                <PeopleIcon size={20} /> <span>공유공간에 올리기<small>{partner}님도 볼 수 있게</small></span>
              </button>
            ) : (
              <button type="button" className="dc-action" onClick={() => onPick('unshare')}>
                <LockIcon size={20} /> <span>공유 취소<small>나만 보는 개인공간으로</small></span>
              </button>
            )}
            <button type="button" className="dc-action" onClick={() => onPick('edit')}>
              <EditIcon /> <span>정보 고치기</span>
            </button>
            <button type="button" className="dc-action dc-actionDanger" onClick={() => onPick('delete')}>
              <TrashIcon /> <span>삭제</span>
            </button>
          </>
        ) : (
          <p className="dc-readOnlyNote">
            <AlertIcon /> {doc.createdByName}님이 올린 파일이에요. 보기·내려받기만 할 수 있어요.
          </p>
        )}
      </div>
    </Sheet>
  );
}

function ConfirmSheet({ kind, doc, partner, onClose, onDone }: {
  kind: Confirm;
  doc: DocItem;
  partner: string;
  onClose: () => void;
  onDone: (updated: DocItem | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  useBackClose(true, onClose, 'docs-confirm');
  useEscape(onClose);

  const copy = {
    share: {
      title: '공유공간에 올릴까요?',
      desc: `${partner}님도 볼 수 있게 됩니다. 언제든 공유를 취소할 수 있어요.`,
      button: '공유공간에 올리기',
    },
    unshare: {
      title: '공유를 취소할까요?',
      desc: `${partner}님은 더 이상 볼 수 없어요. 내 개인공간으로 돌아와요.`,
      button: '공유 취소',
    },
    delete: {
      title: '이 파일을 지울까요?',
      desc: `파일까지 지워지고 되돌릴 수 없어요.${doc.space === 'shared' ? ` ${partner}님도 더 이상 볼 수 없어요.` : ''}`,
      button: '지우기',
    },
  }[kind];

  const run = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (kind === 'delete') {
        await api.deleteDoc(doc.id);
        showToast('지웠어요', 'info');
        onDone(null);
      } else {
        const { doc: updated } = await api.updateDoc(doc.id, { visibility: kind === 'share' ? 'both' : 'me' });
        showToast(kind === 'share' ? '공유공간에 올렸어요' : '개인공간으로 옮겼어요', 'info');
        onDone(updated);
      }
    } catch (err) {
      setBusy(false);
      showToast(err instanceof ApiError && err.status !== 0 ? err.message : '서버에 연결할 수 없어요');
    }
  };

  return (
    <Sheet label={copy.title} onClose={onClose}>
      <div className="dc-confirm">
        <div className={`dc-confirmIcon ${kind === 'delete' ? 'dc-confirmIconDanger' : ''}`}>
          {kind === 'delete' ? <TrashIcon size={22} /> : kind === 'share' ? <PeopleIcon size={22} /> : <LockIcon size={22} />}
        </div>
        <h2 className="dc-sheetTitle">{copy.title}</h2>
        <p className="dc-confirmDesc">{copy.desc}</p>
        <div className="dc-confirmDoc">{doc.title}</div>
        <div className="dc-sheetActions">
          <button type="button" className="dc-secondaryBtn" onClick={onClose} disabled={busy}>취소</button>
          <button type="button" className={`dc-primaryBtn ${kind === 'delete' ? 'dc-dangerBtn' : ''}`} onClick={run} disabled={busy}>
            {busy ? <span className="dc-spinner dc-spinnerSm" aria-label="처리 중" /> : copy.button}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

function EditSheet({ doc, onClose, onSaved }: { doc: DocItem; onClose: () => void; onSaved: (doc: DocItem) => void }) {
  const [title, setTitle] = useState(doc.title);
  const [category, setCategory] = useState(doc.category);
  const [tags, setTags] = useState(doc.tags.join(', '));
  const [summary, setSummary] = useState(doc.summary);
  const [docDate, setDocDate] = useState(doc.docDate ?? '');
  const [busy, setBusy] = useState(false);
  useBackClose(true, onClose, 'docs-edit');
  useEscape(onClose);

  const save = async () => {
    if (!title.trim()) {
      showToast('제목을 적어 주세요');
      return;
    }
    setBusy(true);
    try {
      const { doc: updated } = await api.updateDoc(doc.id, { title: title.trim(), category, tags, summary, docDate: docDate || null });
      onSaved(updated);
    } catch (err) {
      setBusy(false);
      showToast(err instanceof ApiError && err.status !== 0 ? err.message : '서버에 연결할 수 없어요');
    }
  };

  return (
    <Sheet label="정보 고치기" onClose={onClose}>
      <div className="dc-sheetHead">
        <h2 className="dc-sheetTitle">정보 고치기</h2>
        <button type="button" className="dc-iconBtn" onClick={onClose} aria-label="닫기"><CloseIcon /></button>
      </div>
      <form className="dc-form" onSubmit={e => { e.preventDefault(); void save(); }}>
        <label className="dc-field">
          <span className="dc-fieldLabel">제목</span>
          <input className="dc-input" value={title} maxLength={200} onChange={e => setTitle(e.target.value)} />
        </label>
        <div className="dc-fieldRow">
          <label className="dc-field">
            <span className="dc-fieldLabel">분류</span>
            <select className="dc-input dc-select" value={category} onChange={e => setCategory(e.target.value)}>
              {DOC_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="dc-field">
            <span className="dc-fieldLabel">날짜</span>
            <input className="dc-input" type="date" value={docDate} onChange={e => setDocDate(e.target.value)} />
          </label>
        </div>
        <label className="dc-field">
          <span className="dc-fieldLabel">꼬리표 <small>쉼표로 나눠요</small></span>
          <input className="dc-input" value={tags} placeholder="예: 원본, 2026" onChange={e => setTags(e.target.value)} />
        </label>
        <label className="dc-field">
          <span className="dc-fieldLabel">설명</span>
          <textarea className="dc-input dc-textarea" value={summary} maxLength={2000} rows={3} placeholder="한 줄 설명" onChange={e => setSummary(e.target.value)} />
        </label>
        <div className="dc-sheetActions">
          <button type="button" className="dc-secondaryBtn" onClick={onClose} disabled={busy}>취소</button>
          <button type="submit" className="dc-primaryBtn" disabled={busy}>
            {busy ? <span className="dc-spinner dc-spinnerSm" aria-label="저장 중" /> : '저장'}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

// ============================================================
// 공용: 아래에서 올라오는 시트
// ============================================================

export function Sheet({ label, onClose, children, wide }: { label: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return createPortal(
    <div
      className="dc-sheetBackdrop"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      data-no-tab-swipe
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className={`dc-sheet ${wide ? 'dc-sheetWide' : ''}`}>
        <div className="dc-sheetHandle" aria-hidden="true" />
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function useEscape(onClose: () => void) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); ref.current(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}
