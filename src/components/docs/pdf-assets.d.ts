// Vite 자산 주소 가져오기(이 앱은 vite/client 타입을 전역으로 쓰지 않아 PDF 보기에 필요한 것만 선언한다).
declare module 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url' {
  const src: string;
  export default src;
}

interface ImportMeta {
  glob<T = unknown>(pattern: string, options: { query?: string; import?: string; eager: true }): Record<string, T>;
}
