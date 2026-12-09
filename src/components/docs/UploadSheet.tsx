import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type DocItem, type DocSpace, type User } from '../../api';
import { useBackClose } from '../../hooks/useBackClose';
import { showToast } from '../ui/Toast';
import { Sheet, useEscape } from './DocViewer';
import { AlertIcon, CheckIcon, CloseIcon, FolderIcon, LockIcon, PeopleIcon, TypeIcon } from './DocIcons';
import {
  DOC_CATEGORIES, DOC_MAX_BYTES, PDF_TEXT_MAX_BYTES, fileExt, fmtSize, folderLabel, isHtmlFile, partnerName, titleFromFileName, typeFromExt,
  type DocType,
} from './format';

type Status = 'ready' | 'skip' | 'reading' | 'uploading' | 'done' | 'dup' | 'error';

interface Entry {
  key: string;
  file: File;
  html: boolean;
  title: string;
  category: string;
  tags: string;
  docDate: string;
  status: Status;
  progress: number;
  message: string;
  doc: DocItem | null;
}

interface Props {
  files: File[];
  space: DocSpace;
  /** 폴더 보기에서 열었으면 지금 폴더('' = 서버 기본 폴더) */
  folder: string;
  user: User;
  onClose: () => void;
  /** 한 건이라도 올라갔으면(목록 새로고침) */
  onUploaded: () => void;
  onOpenDoc: (doc: DocItem) => void;
}

const PDF_TEXT_TIMEOUT_MS = 20_000;

function entryType(e: Entry): DocType {
  if (e.html) return 'report';
  return typeFromExt(fileExt(e.file.name, e.file.type));
}

function makeEntries(files: File[]): Entry[] {
  return files.map((file, i) => {
    const html = isHtmlFile(file);
    const tooBig = file.size > DOC_MAX_BYTES;
    return {
      key: `${i}-${file.name}-${file.size}`,
      file,
      html,
      title: titleFromFileName(file.name),
      category: html ? '보고서' : '기타',
      tags: '',
      docDate: '',
      status: tooBig || file.size === 0 ? 'skip' : 'ready',
      progress: 0,
      message: tooBig ? '2GB가 넘어요' : file.size === 0 ? '빈 파일이에요' : '',
      doc: null,
    };
  });
}

/** PDF 본문 글자(검색용)·쪽수. 실패하거나 오래 걸리면 없이 올린다. */
async function readPdfText(file: File): Promise<{ text: string; pages: number } | null> {
  try {
    const { extractPdfText } = await import('./pdf');
    return await Promise.race([
      extractPdfText(file),
      new Promise<null>(resolve => setTimeout(() => resolve(null), PDF_TEXT_TIMEOUT_MS)),
    ]);
  } catch {
    return null;
  }
}

export default function UploadSheet({ files, space, folder: initialFolder, user, onClose, onUploaded, onOpenDoc }: Props) {
  const [entries, setEntries] = useState<Entry[]>(() => makeEntries(files));
  const [folder, setFolder] = useState(initialFolder);
  const [phase, setPhase] = useState<'edit' | 'running' | 'finished'>('edit');
  const [run, setRun] = useState({ i: 0, n: 0 });
  const stopRef = useRef(false);
  const shared = space === 'shared';
  const partner = partnerName(user.id);

  const close = () => {
    if (phase === 'running') {
      stopRef.current = true;
      showToast('지금 올리는 것까지만 올리고 멈춰요', 'info');
    }
    onClose();
  };
  useBackClose(true, close, 'docs-upload');
  useEscape(close);

  useEffect(() => () => { stopRef.current = true; }, []);

  const update = (key: string, patch: Partial<Entry>) =>
    setEntries(prev => prev.map(e => (e.key === key ? { ...e, ...patch } : e)));

  const runnable = entries.filter(e => e.status === 'ready' || e.status === 'error');
  const doneCount = entries.filter(e => e.status === 'done').length;

  const start = async () => {
    const queue = entries.filter(e => e.status === 'ready' || e.status === 'error');
    if (queue.length === 0) return;
    if (queue.some(e => !e.title.trim())) {
      showToast('제목이 빈 파일이 있어요');
      return;
    }
    stopRef.current = false;
    setPhase('running');
    let uploaded = 0;
    for (const [i, e] of queue.entries()) {
      if (stopRef.current) break;
      setRun({ i: i + 1, n: queue.length });
      const form = new FormData();
      form.append('title', e.title.trim());
      form.append('category', e.category);
      if (e.tags.trim()) form.append('tags', e.tags);
      if (e.docDate) form.append('docDate', e.docDate);
      form.append('visibility', shared ? 'both' : 'me');
      form.append('kind', e.html ? 'html' : 'file');
      if (folder.trim()) form.append('folder', folder.trim());
      if (entryType(e) === 'pdf' && e.file.size <= PDF_TEXT_MAX_BYTES) {
        update(e.key, { status: 'reading', message: '' });
        const extracted = await readPdfText(e.file);
        if (extracted) {
          if (extracted.text) form.append('searchText', extracted.text);
          form.append('pages', String(extracted.pages));
        }
      }
      form.append('file', e.file, e.file.name);
      update(e.key, { status: 'uploading', progress: 0, message: '' });
      try {
        const { doc } = await api.uploadDoc(form, p => update(e.key, { progress: p }));
        update(e.key, { status: 'done', progress: 100, doc });
        uploaded++;
      } catch (err) {
        if (err instanceof ApiError && err.status === 409 && err.data?.doc) {
          update(e.key, { status: 'dup', message: err.message, doc: err.data.doc as DocItem });
        } else {
          update(e.key, { status: 'error', message: err instanceof ApiError && err.status !== 0 ? err.message : '서버에 연결할 수 없어요' });
        }
      }
    }
    setPhase('finished');
    if (uploaded > 0) onUploaded();
  };

  return (
    <Sheet label="파일 올리기" onClose={phase === 'running' ? () => {} : close} wide>
      <div className="dc-sheetHead">
        <div className="dc-sheetTitleWrap">
          <h2 className="dc-sheetTitle">파일 올리기</h2>
          <span className="dc-sheetSub">{entries.length}개 고름</span>
        </div>
        <button type="button" className="dc-iconBtn" onClick={close} aria-label="닫기"><CloseIcon /></button>
      </div>

      <div className={`dc-spaceBanner ${shared ? 'dc-spaceBannerShared' : ''}`}>
        {shared ? <PeopleIcon size={18} /> : <LockIcon size={18} />}
        <div>
          <strong>{shared ? '공유공간에 올립니다' : '개인공간에 올립니다'}</strong>
          <span>{shared ? `${partner}님도 볼 수 있어요` : '나만 볼 수 있어요. 나중에 공유할 수 있어요.'}</span>
        </div>
      </div>

      <label className="dc-field dc-folderField">
        <span className="dc-fieldLabel">폴더 <small>‘/’로 하위 폴더 · 비우면 ‘올린 파일’(보고서는 ‘보고서’)</small></span>
        <span className="dc-folderInputWrap">
          <span className="dc-folderInputIcon" aria-hidden="true"><FolderIcon size={18} /></span>
          <input
            className="dc-input dc-folderInput"
            value={folder}
            maxLength={400}
            placeholder="올린 파일"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            disabled={phase !== 'edit'}
            onChange={ev => setFolder(ev.target.value)}
          />
        </span>
      </label>
      <p className="dc-uploadLimit">어떤 형식이든 한 파일 2GB까지 올릴 수 있어요.</p>

      <div className="dc-uploadList">
        {entries.map(e => (
          <UploadCard
            key={e.key}
            entry={e}
            editable={phase === 'edit' && e.status === 'ready'}
            onChange={patch => update(e.key, patch)}
            onRemove={() => setEntries(prev => prev.filter(x => x.key !== e.key))}
            onOpen={doc => onOpenDoc(doc)}
          />
        ))}
      </div>

      <div className="dc-uploadFooter">
        {phase === 'edit' && (
          <button type="button" className="dc-primaryBtn dc-uploadGo" onClick={start} disabled={runnable.length === 0}>
            {runnable.length > 0 ? `${runnable.length}개 올리기` : '올릴 수 있는 파일이 없어요'}
          </button>
        )}
        {phase === 'running' && (
          <div className="dc-uploadRunning" aria-live="polite">
            <span className="dc-spinner dc-spinnerSm" aria-hidden="true" />
            올리는 중 {run.i}/{run.n}
          </div>
        )}
        {phase === 'finished' && (
          <div className="dc-uploadFinished">
            <span className="dc-uploadSummary">{doneCount > 0 ? `${doneCount}개 올렸어요` : '새로 올린 파일이 없어요'}</span>
            {runnable.length > 0 && (
              <button type="button" className="dc-secondaryBtn" onClick={start}>실패한 것 다시</button>
            )}
            <button type="button" className="dc-primaryBtn" onClick={close}>닫기</button>
          </div>
        )}
      </div>
    </Sheet>
  );
}

function UploadCard({ entry: e, editable, onChange, onRemove, onOpen }: {
  entry: Entry;
  editable: boolean;
  onChange: (patch: Partial<Entry>) => void;
  onRemove: () => void;
  onOpen: (doc: DocItem) => void;
}) {
  const type = entryType(e);
  return (
    <div className={`dc-uploadCard dc-uploadCard-${e.status}`}>
      <div className="dc-uploadTop">
        <span className={`dc-typeTile dc-typeTileSm dc-type-${type}`}><TypeIcon type={type} size={18} /></span>
        <div className="dc-uploadName">
          <span className="dc-uploadFile">{e.file.name}</span>
          <span className="dc-uploadSize">{fmtSize(e.file.size)}{e.html ? ' · 보고서' : ''}</span>
        </div>
        {editable || e.status === 'skip' ? (
          <button type="button" className="dc-iconBtn dc-iconBtnSm" onClick={onRemove} aria-label="빼기"><CloseIcon size={16} /></button>
        ) : (
          <StatusMark status={e.status} />
        )}
      </div>

      {editable && (
        <div className="dc-form dc-formTight">
          <label className="dc-field">
            <span className="dc-fieldLabel">제목</span>
            <input className="dc-input" value={e.title} maxLength={200} onChange={ev => onChange({ title: ev.target.value })} />
          </label>
          <div className="dc-fieldRow">
            <label className="dc-field">
              <span className="dc-fieldLabel">분류</span>
              <select className="dc-input dc-select" value={e.category} onChange={ev => onChange({ category: ev.target.value })}>
                {DOC_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="dc-field">
              <span className="dc-fieldLabel">날짜</span>
              <input className="dc-input" type="date" value={e.docDate} onChange={ev => onChange({ docDate: ev.target.value })} />
            </label>
          </div>
          <label className="dc-field">
            <span className="dc-fieldLabel">꼬리표 <small>쉼표로 나눠요</small></span>
            <input className="dc-input" value={e.tags} placeholder="예: 원본, 2026" onChange={ev => onChange({ tags: ev.target.value })} />
          </label>
        </div>
      )}

      {!editable && e.status !== 'ready' && (
        <div className="dc-uploadStatus">
          {e.status === 'skip' && <span className="dc-uploadMsg dc-uploadMsgWarn"><AlertIcon size={14} /> {e.message}</span>}
          {e.status === 'reading' && <span className="dc-uploadMsg">PDF 글자 읽는 중…</span>}
          {e.status === 'uploading' && (
            <>
              <span className="dc-uploadMsg">{e.title} · {e.progress}%</span>
              <span className="dc-progress"><span style={{ width: `${e.progress}%` }} /></span>
            </>
          )}
          {e.status === 'done' && (
            <span className="dc-uploadMsg dc-uploadMsgOk">{e.title}{e.doc ? <span className="dc-uploadWhere">· {folderLabel(e.doc.folder)}</span> : null}</span>
          )}
          {e.status === 'dup' && (
            <span className="dc-uploadMsg dc-uploadMsgWarn">
              {e.message}
              {e.doc && <button type="button" className="dc-linkBtn" onClick={() => onOpen(e.doc!)}>그 파일 열기</button>}
            </span>
          )}
          {e.status === 'error' && <span className="dc-uploadMsg dc-uploadMsgErr"><AlertIcon size={14} /> {e.message}</span>}
        </div>
      )}
      {!editable && e.status === 'ready' && <div className="dc-uploadStatus"><span className="dc-uploadMsg">기다리는 중</span></div>}
    </div>
  );
}

function StatusMark({ status }: { status: Status }) {
  if (status === 'done') return <span className="dc-statusMark dc-statusOk" aria-label="올림"><CheckIcon /></span>;
  if (status === 'error') return <span className="dc-statusMark dc-statusErr" aria-label="실패"><AlertIcon /></span>;
  if (status === 'dup') return <span className="dc-statusMark dc-statusWarn" aria-label="이미 있음"><AlertIcon /></span>;
  if (status === 'reading' || status === 'uploading') return <span className="dc-spinner dc-spinnerSm" aria-label="올리는 중" />;
  return null;
}
