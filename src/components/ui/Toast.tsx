import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export interface AppToastOptions {
  title?: string;
  position?: 'bottom' | 'top';
  durationMs?: number;
  onClick?: () => void;
}

export interface AppToastItem {
  id: number;
  title?: string;
  message: string;
  variant: 'error' | 'info';
  position: 'bottom' | 'top';
  onClick?: () => void;
}

type Listener = (toast: AppToastItem | null) => void;

const listeners = new Set<Listener>();
let seq = 0;
let dismissTimer: ReturnType<typeof setTimeout> | null = null;

export function showToast(
  message: string,
  variant: 'error' | 'info' = 'error',
  options?: AppToastOptions,
) {
  const item: AppToastItem = {
    id: ++seq,
    title: options?.title,
    message,
    variant,
    position: options?.position ?? 'bottom',
    onClick: options?.onClick,
  };
  if (dismissTimer) clearTimeout(dismissTimer);
  listeners.forEach(fn => fn(item));
  dismissTimer = setTimeout(() => {
    dismissTimer = null;
    listeners.forEach(fn => fn(null));
  }, options?.durationMs ?? 3200);
}

export function clearToast() {
  if (dismissTimer) {
    clearTimeout(dismissTimer);
    dismissTimer = null;
  }
  listeners.forEach(fn => fn(null));
}

export function ToastHost() {
  const [toast, setToast] = useState<AppToastItem | null>(null);

  useEffect(() => {
    listeners.add(setToast);
    return () => {
      listeners.delete(setToast);
    };
  }, []);

  if (!toast || typeof document === 'undefined') return null;

  const isTopPush = toast.position === 'top';

  const handleClick = () => {
    const action = toast.onClick;
    clearToast();
    action?.();
  };

  return createPortal(
    <div
      className={`app-toast-wrap ${isTopPush ? 'app-toast-wrap-top' : ''}`}
      role="status"
      aria-live="polite"
    >
      <button
        type="button"
        key={toast.id}
        className={`app-toast ${toast.variant === 'error' ? 'app-toast-error' : ''} ${isTopPush ? 'app-toast-push' : ''}`}
        onClick={handleClick}
      >
        {toast.variant === 'error' && (
          <svg className="app-toast-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9.5" />
            <path d="M12 7.5v5.5M12 16.5h.01" />
          </svg>
        )}
        {isTopPush && toast.variant !== 'error' && (
          <span className="app-toast-push-badge" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
          </span>
        )}
        {toast.title ? (
          <span className="app-toast-body-wrap">
            <span className="app-toast-title">{toast.title}</span>
            {toast.message && <span className="app-toast-body">{toast.message}</span>}
          </span>
        ) : (
          <span className={isTopPush ? 'app-toast-title' : undefined}>{toast.message}</span>
        )}
      </button>
    </div>,
    document.body,
  );
}
