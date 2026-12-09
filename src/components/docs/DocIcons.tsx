import type { ReactNode } from 'react';
import type { DocType } from './format';

// 바텀탭 아이콘과 같은 언어(24 박스, 둥근 선)
function Svg({ size = 20, stroke = 2, children }: { size?: number; stroke?: number; children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export function TypeIcon({ type, size = 22 }: { type: DocType; size?: number }) {
  if (type === 'pdf') {
    return (
      <Svg size={size} stroke={1.8}>
        <path d="M14 2.5H7a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7.5z" />
        <path d="M14 2.5v5h5" />
        <path d="M8.5 15.5h1.3a1.3 1.3 0 0 0 0-2.6H8.5v4.1M13 12.9v4.1h.9a1.6 1.6 0 0 0 1.6-1.6v-.9a1.6 1.6 0 0 0-1.6-1.6zM17.5 12.9h-1.3v4.1M16.2 15h1.1" strokeWidth={1.4} />
      </Svg>
    );
  }
  if (type === 'image') {
    return (
      <Svg size={size} stroke={1.8}>
        <rect x="3" y="4" width="18" height="16" rx="2.5" />
        <circle cx="9" cy="10" r="1.8" />
        <path d="m21 16-4.6-4.6a1.6 1.6 0 0 0-2.3 0L5 20" />
      </Svg>
    );
  }
  if (type === 'report') {
    return (
      <Svg size={size} stroke={1.8}>
        <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
        <path d="M19 3.5l.7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7z" strokeWidth={1.3} />
      </Svg>
    );
  }
  if (type === 'video') {
    return (
      <Svg size={size} stroke={1.8}>
        <rect x="2.5" y="5" width="14" height="14" rx="2.5" />
        <path d="m16.5 10.2 4.2-2.6a.6.6 0 0 1 .9.5v7.8a.6.6 0 0 1-.9.5l-4.2-2.6" />
        <path d="M8 9.6v4.8l3.8-2.4z" strokeWidth={1.5} />
      </Svg>
    );
  }
  if (type === 'audio') {
    return (
      <Svg size={size} stroke={1.8}>
        <path d="M9 18V5.5l11-2v12.5" />
        <circle cx="6.5" cy="18" r="2.5" />
        <circle cx="17.5" cy="16" r="2.5" />
      </Svg>
    );
  }
  if (type === 'archive') {
    return (
      <Svg size={size} stroke={1.8}>
        <path d="M4 7.5h16v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
        <path d="M3 4.5h18v3H3z" />
        <path d="M10 11.5h4" />
      </Svg>
    );
  }
  return (
    <Svg size={size} stroke={1.8}>
      <path d="M14 2.5H7a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7.5z" />
      <path d="M14 2.5v5h5M9 13h6M9 17h4" />
    </Svg>
  );
}

export const LockIcon = ({ size = 16 }: { size?: number }) => (
  <Svg size={size}><rect x="4.5" y="10.5" width="15" height="10" rx="2.2" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></Svg>
);
export const PeopleIcon = ({ size = 16 }: { size?: number }) => (
  <Svg size={size}><circle cx="9" cy="8" r="3.2" /><path d="M3 20v-.8A4.7 4.7 0 0 1 7.7 14.5h2.6A4.7 4.7 0 0 1 15 19.2v.8" /><path d="M16 4.9a3.2 3.2 0 0 1 0 6.2M18.5 14.6A4.7 4.7 0 0 1 21 18.8v1.2" /></Svg>
);
export const SearchIcon = ({ size = 18 }: { size?: number }) => (
  <Svg size={size}><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></Svg>
);
export const CloseIcon = ({ size = 20 }: { size?: number }) => (
  <Svg size={size} stroke={2.2}><path d="M18 6 6 18M6 6l12 12" /></Svg>
);
export const BackIcon = ({ size = 22 }: { size?: number }) => (
  <Svg size={size} stroke={2.2}><path d="M15 18l-6-6 6-6" /></Svg>
);
export const MoreIcon = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <circle cx="5.5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="18.5" cy="12" r="1.9" />
  </svg>
);
export const PlusIcon = ({ size = 24 }: { size?: number }) => (
  <Svg size={size} stroke={2.4}><path d="M12 5v14M5 12h14" /></Svg>
);
export const DownloadIcon = ({ size = 20 }: { size?: number }) => (
  <Svg size={size}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m7 10 5 5 5-5M12 15V3" /></Svg>
);
export const EditIcon = ({ size = 20 }: { size?: number }) => (
  <Svg size={size}><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></Svg>
);
export const TrashIcon = ({ size = 20 }: { size?: number }) => (
  <Svg size={size}><path d="M3 6h18M8 6V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5V6M19 6l-1 13.5a2 2 0 0 1-2 1.5H8a2 2 0 0 1-2-1.5L5 6" /><path d="M10 11v6M14 11v6" /></Svg>
);
export const CheckIcon = ({ size = 16 }: { size?: number }) => (
  <Svg size={size} stroke={2.6}><path d="M20 6 9 17l-5-5" /></Svg>
);
export const AlertIcon = ({ size = 16 }: { size?: number }) => (
  <Svg size={size}><circle cx="12" cy="12" r="9.5" /><path d="M12 7.5v5.5M12 16.5h.01" /></Svg>
);
export const FolderIcon = ({ size = 20 }: { size?: number }) => (
  <Svg size={size} stroke={1.8}><path d="M3 7.5a2 2 0 0 1 2-2h4.2l2 2.2H19a2 2 0 0 1 2 2v8.8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M3 10.5h18" /></Svg>
);
export const ChevronIcon = ({ size = 18 }: { size?: number }) => (
  <Svg size={size} stroke={2.2}><path d="m9 6 6 6-6 6" /></Svg>
);
export const StackIcon = ({ size = 16 }: { size?: number }) => (
  <Svg size={size}><path d="M5 6.5h14M5 12h14M5 17.5h9" /></Svg>
);
export const HomeFolderIcon = ({ size = 16 }: { size?: number }) => (
  <Svg size={size}><path d="M3.5 11 12 4l8.5 7" /><path d="M5.5 9.5V19a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5V9.5" /></Svg>
);
