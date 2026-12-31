import { Capacitor, registerPlugin } from '@capacitor/core';
import { api, type User } from '../api';

export interface FolderInfo {
  name: string;
  count: number;
}

export interface BackupStatus {
  enabled: boolean;
  wifiOnly: boolean;
  chargingOnly: boolean;
  includeVideos: boolean;
  batteryNotLow: boolean;
  backupExisting: boolean;
  folders: string[];
  intervalMinutes: number;
  uploading: boolean;
  pending: number;
  lastRunAt: number;
  lastError?: string;
  hasAuth: boolean;
  hasMediaPermission: boolean;
}

export interface BackupConfig {
  enabled: boolean;
  wifiOnly: boolean;
  chargingOnly: boolean;
  includeVideos: boolean;
  batteryNotLow: boolean;
  backupExisting: boolean;
  folders: string[];
  intervalMinutes: number;
}

export interface UpdateInfo {
  available: boolean;
  versionCode?: number;
  versionName?: string;
  notes?: string;
  url?: string;
}

export interface BackupProgress {
  photoTotal: number;
  photoDone: number;
  videoTotal: number;
  videoDone: number;
  /** 최초 전체 대조가 끝났는지. false면 숫자가 실제보다 낮게 보일 수 있다. */
  sweepDone: boolean;
}

export interface MoodLockStatus {
  enabled: boolean;
  cooldownMinutes: number;
  hasOverlayPermission: boolean;
  hasFullScreenIntentPermission?: boolean;
  lastShownAt: number;
  lastAnsweredAt: number;
}

interface PeanutBackupPlugin {
  getStatus(): Promise<BackupStatus>;
  getBackupProgress(): Promise<BackupProgress>;
  setAuth(opts: { refreshToken: string | null }): Promise<void>;
  setConfig(cfg: BackupConfig): Promise<void>;
  runNow(): Promise<void>;
  stopBackup(): Promise<void>;
  /** 앱 2.7+. 손으로 올리는 파일의 조각 하나를 네이티브가 연결을 따로 써서 보낸다. data는 base64. */
  putChunk(opts: { path: string; data: string; appMode: string }): Promise<{ status: number }>;
  /** 앱 2.9+. 같은 일을 올리기 중계 주소로(쿠키 없이 조각 열쇠로). */
  putRelayChunk(opts: { base: string; key: string; path: string; data: string }): Promise<{ status: number }>;
  listFolders(opts: { includeVideos: boolean }): Promise<{ folders: FolderInfo[] }>;
  ensurePermissions(): Promise<{ granted: boolean }>;
  openBatterySettings(): Promise<void>;
  checkUpdate(): Promise<UpdateInfo>;
  downloadAndInstall(opts: { url: string }): Promise<void>;
  /** 앱 2.15+. 땅콩 기분 잠금화면 체크. */
  getMoodLockStatus(): Promise<MoodLockStatus>;
  setMoodLockConfig(opts: { enabled: boolean; cooldownMinutes: number }): Promise<MoodLockStatus>;
  openOverlaySettings(): Promise<void>;
  openFullScreenIntentSettings(): Promise<void>;
  previewMoodLock(): Promise<void>;
  /** 앱 2.16+. 남콩 카드 잠금화면 GIF 미리보기(저장되지 않음). */
  previewNamkongCard(opts: { cardKey: string; withSong?: boolean }): Promise<void>;
  /** 앱 2.23+. 삐용삐용 짱짱님 기상 비상 화면 미리보기(저장·발송 없음). */
  previewBabyWake?(): Promise<void>;
}

export const backup = registerPlugin<PeanutBackupPlugin>('PeanutBackup');

/** Capacitor 네이티브 앱(안드로이드 APK) 안에서 실행 중인지. */
export const isNativeApp = Capacitor.isNativePlatform();

/** 설치된 앱이 그 명령을 갖고 있는지(옛 앱에는 새 명령이 없다). */
export function backupHas(method: string): boolean {
  if (!isNativeApp) return false;
  const headers = (window as any).Capacitor?.PluginHeaders as { name: string; methods?: { name: string }[] }[] | undefined;
  return !!headers?.find(h => h.name === 'PeanutBackup')?.methods?.some(m => m.name === method);
}

/** 로그인 상태와 네이티브 백업 refresh token을 같은 사용자로 맞춘다. */
export async function syncBackupAuth(user: User): Promise<void> {
  if (!isNativeApp) return;
  try {
    if (user.role !== 'master') {
      await backup.setAuth({ refreshToken: null });
      return;
    }
    // 이미 토큰이 있으면 재등록하지 않는다. 매 실행마다 등록하면 앱을 열 때마다 서버에
    // 기기 세션이 하나씩 쌓인다(실제로 1,700개까지 불어남). 토큰이 서버에서 폐기되면
    // 네이티브 워커가 401을 받고 저장 토큰을 지우므로 다음 실행 때 여기서 다시 등록된다.
    const { hasAuth } = await backup.getStatus();
    if (hasAuth) return;
    const deviceName = (navigator.userAgent || 'Android').slice(0, 60);
    const { refreshToken } = await api.registerDevice(deviceName);
    await backup.setAuth({ refreshToken });
  } catch {
    // 실패해도 앱 동작엔 영향 없음. 다음 실행 때 재시도.
  }
}

export async function clearBackupAuth(): Promise<void> {
  if (!isNativeApp) return;
  try {
    await backup.setAuth({ refreshToken: null });
  } catch {
    // 로그아웃은 서버 쿠키 정리가 우선이다.
  }
}
