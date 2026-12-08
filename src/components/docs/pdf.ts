/**
 * PDF 그리기·글자 뽑기 (pdfjs-dist). 문서 화면에서 PDF를 열거나 PDF를 올릴 때만 받는 별도 청크.
 *
 * - 안드로이드 WebView에는 PDF 보기가 없어 직접 그린다.
 * - worker·CMap(한글 등 CJK 글꼴 표)은 번들 자산으로 같이 낸다(외부 CDN 없음).
 * - legacy 빌드: 조금 오래된 WebView에서도 돌게(최신 빌드는 Promise.withResolvers 등을 그대로 쓴다).
 */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { api } from '../../api';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

// 글꼴을 품지 않은 한글 PDF(UniKS-UCS2-H 등)는 CMap이 있어야 글자가 보인다. 필요한 것만 그때 받는다.
const CMAP_URLS = import.meta.glob<string>('/node_modules/pdfjs-dist/cmaps/*.bcmap', {
  query: '?url&no-inline',
  import: 'default',
  eager: true,
});
const cmapUrlByName = new Map(
  Object.entries(CMAP_URLS).map(([p, url]) => [p.slice(p.lastIndexOf('/') + 1, -'.bcmap'.length), url]),
);

class BundledCMapReaderFactory {
  async fetch({ name }: { name: string }) {
    const url = cmapUrlByName.get(name);
    if (!url) throw new Error(`CMap ${name} 없음`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`CMap ${name} HTTP ${res.status}`);
    return { cMapData: new Uint8Array(await res.arrayBuffer()), isCompressed: true };
  }
}

const COMMON = {
  CMapReaderFactory: BundledCMapReaderFactory,
  isEvalSupported: false,
} as const;

export type { PDFDocumentProxy };

/** 서버의 PDF를 연다(Range로 필요한 부분부터). 401이면 세션을 이어 붙이고 한 번 더. */
export async function openPdf(url: string, onProgress?: (ratio: number) => void): Promise<PDFDocumentProxy> {
  const attempt = () => {
    const task = pdfjs.getDocument({ ...COMMON, url });
    if (onProgress) task.onProgress = ({ loaded, total }: { loaded: number; total: number }) => { if (total) onProgress(loaded / total); };
    return task.promise;
  };
  try {
    return await attempt();
  } catch (err) {
    if ((err as { status?: number }).status === 401 && (await api.refreshDocSession())) return attempt();
    throw err;
  }
}

const TEXT_MAX = 200_000;
const TEXT_PAGES_MAX = 500;

/** 올리기 전에 PDF 본문 글자(검색용)와 쪽수를 뽑는다. 스캔본이면 글자가 비어 있다. */
export async function extractPdfText(file: File): Promise<{ text: string; pages: number }> {
  const doc = await pdfjs.getDocument({ ...COMMON, data: new Uint8Array(await file.arrayBuffer()) }).promise;
  try {
    const parts: string[] = [];
    let length = 0;
    const last = Math.min(doc.numPages, TEXT_PAGES_MAX);
    for (let i = 1; i <= last && length < TEXT_MAX; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      // pdf.js가 낱말 사이 빈칸은 str에 넣어 준다 → 그대로 잇는다(사이에 빈칸을 더 넣으면 '계 약 서'처럼 끊긴다)
      let line = '';
      for (const item of content.items) {
        if (!('str' in item)) continue;
        line += item.str;
        if (item.hasEOL) line += '\n';
      }
      page.cleanup();
      const text = line.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
      if (text) {
        parts.push(text);
        length += text.length + 2;
      }
    }
    return { text: parts.join('\n\n').slice(0, TEXT_MAX), pages: doc.numPages };
  } finally {
    void doc.destroy();
  }
}
