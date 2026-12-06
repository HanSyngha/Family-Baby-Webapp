import { useState, useEffect, useCallback, useRef } from 'react';
import { api, ApiError, type User } from '../api';
import { clearBackupAuth, syncBackupAuth } from '../lib/backup';
import { clearFcmState, getCachedFcmToken } from '../lib/fcm';

export type AuthErrorKind = 'offline' | 'banned' | 'denied' | null;

const RETRY_DELAYS_MS = [2000, 4000, 8000, 15000, 30000];

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<AuthErrorKind>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  const userRef = useRef<User | null>(null);
  userRef.current = user;
  const inFlightRef = useRef(false);

  const checkAuth = useCallback(async (isRetry = false): Promise<boolean> => {
    if (inFlightRef.current) return false;
    inFlightRef.current = true;
    if (isRetry) setRetrying(true);
    try {
      const u = await api.getMe();
      setUser(u);
      setAuthError(null);
      setRetryTick(0);
      if (u) syncBackupAuth(u);
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
        setAuthError(null);
        clearBackupAuth();
        clearFcmState();
        return true;
      }
      if (err instanceof ApiError && err.status === 403 && err.message === 'Banned') {
        setUser(null);
        setAuthError('banned');
        clearBackupAuth();
        clearFcmState();
        return true;
      }
      if (err instanceof ApiError && err.status === 403 && err.message === 'NotAllowed') {
        setUser(null);
        setAuthError('denied');
        clearBackupAuth();
        clearFcmState();
        return true;
      }
      // 네트워크/5xx 오류: 이미 로그인된 상태면 유지, 첫 실행이면 연결 오류 안내
      if (!userRef.current) {
        setAuthError('offline');
        setRetryTick(t => t + 1);
      }
      return false;
    } finally {
      inFlightRef.current = false;
      setLoading(false);
      setRetrying(false);
    }
  }, []);

  useEffect(() => {
    checkAuth(false);
  }, [checkAuth]);

  // 첫 실행 연결 실패 시: 온라인 복귀 즉시 재시도 + 점점 늘어나는 간격으로 자동 재시도
  useEffect(() => {
    if (authError !== 'offline') return;
    const delay = RETRY_DELAYS_MS[Math.min(Math.max(0, retryTick - 1), RETRY_DELAYS_MS.length - 1)];
    const timer = window.setTimeout(() => { checkAuth(true); }, delay);
    const onOnline = () => {
      setRetryTick(0);
      checkAuth(true);
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [authError, retryTick, checkAuth]);

  const retry = useCallback(async () => {
    setRetryTick(0);
    await checkAuth(true);
  }, [checkAuth]);

  const logout = useCallback(async () => {
    await clearBackupAuth();
    const fcmToken = getCachedFcmToken();
    clearFcmState();
    try {
      await api.logout(fcmToken);
    } catch { /* 오프라인/차단 상태여도 클라이언트 세션 정리 */ }
    setUser(null);
    setAuthError(null);
  }, []);

  return { user, loading, authError, retrying, retry, logout };
}
