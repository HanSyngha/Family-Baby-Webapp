import type { CookState } from './lib/cookRank';
import type { HouseTourComment, HouseTourData, HouseTourScore } from './components/housetour/types';

const BASE = '/api';

// 올리기 중계(Cloudflare 터널): 서버 init이 relay를 주면 중계 주소에 '한국 밖에서 올리는 중인지'를 묻고, 맞을 때만 조각을 그쪽으로 보낸다.
// 싱가포르→한국 직통 길이 연결 하나당 초당 0.15MB로 묶여 있어서다(2026-12-09 실측). 서버의 data/upload-relay.json이 없으면 relay가 오지 않는다.
type UploadRelay = { base: string; key: string };
const relayUse = new Map<string, { at: number; use: boolean }>();
async function shouldUseRelay(base: string): Promise<boolean> {
  const cached = relayUse.get(base);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.use;
  let use = false;
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    const r = await fetch(`${base}/api/media/upload/relay`, { signal: ctl.signal, cache: 'no-store' });
    clearTimeout(timer);
    use = r.ok && (await r.json()).use === true;
  } catch { use = false; }
  relayUse.set(base, { at: Date.now(), use });
  return use;
}
function putChunkViaRelay(relay: UploadRelay, path: string, blob: Blob, onLoaded: (loaded: number) => void): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', relay.base + path);
    xhr.timeout = 90_000;
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-Upload-Key', relay.key);
    xhr.upload.onprogress = (e) => onLoaded(e.loaded);
    xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
    xhr.onerror = () => reject(Object.assign(new Error('네트워크 오류'), { status: 0 }));
    xhr.ontimeout = () => reject(Object.assign(new Error('시간 초과'), { status: 408 }));
    xhr.onabort = () => reject(Object.assign(new Error('업로드 중단됨'), { status: 0 }));
    xhr.send(blob);
  });
}

// 사진·영상 주소의 캐시 버전. 서버가 미디어를 1년 캐시(immutable)로 내려주므로,
// 썸네일·파생본을 같은 파일명으로 다시 만들었을 때만 이 값을 올려 모든 기기가 새로 받게 한다.
const MEDIA_CV = '1';
const IS_PWA = typeof window !== 'undefined' && window.matchMedia('(display-mode: standalone)').matches;
type RefreshResult = 'ok' | 'unauthorized' | 'not_allowed' | 'error';
let refreshPromise: Promise<RefreshResult> | null = null;

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: any;
  constructor(message: string, status: number, code?: string, data?: any) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

function buildFetchOptions(fetchOptions?: RequestInit): RequestInit {
  return {
    credentials: 'include',
    ...fetchOptions,
    headers: {
      'X-App-Mode': IS_PWA ? 'pwa' : 'browser',
      ...(!fetchOptions?.body || fetchOptions.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...fetchOptions?.headers,
    },
  };
}

// 앱(안드로이드 2.7+)의 조각 전송기. 브라우저·옛 앱이면 null → 화면이 직접(XHR) 보낸다.
type NativeChunkSender = (path: string, blob: Blob) => Promise<number>;
let nativeChunkSender: NativeChunkSender | null | undefined;
// 앱 2.9+: 중계 주소로도 앱이 연결 16개로 보낸다(화면에서 보내면 한 연결에 겹쳐 실려 3분의 1 속도였다 — 2026-12-10 실측).
let nativeRelaySender: ((relay: UploadRelay, path: string, blob: Blob) => Promise<number>) | null = null;
const blobToBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => { const s = String(reader.result); resolve(s.slice(s.indexOf(',') + 1)); };
  reader.onerror = () => reject(reader.error ?? new Error('read failed'));
  reader.readAsDataURL(blob);
});
async function getNativeChunkSender(): Promise<NativeChunkSender | null> {
  if (nativeChunkSender !== undefined) return nativeChunkSender;
  nativeChunkSender = null;
  try {
    const { backup, backupHas } = await import('./lib/backup');
    if (backupHas('putChunk')) {
      nativeChunkSender = async (path, blob) => {
        const data = await blobToBase64(blob);
        return (await backup.putChunk({ path, data, appMode: IS_PWA ? 'pwa' : 'browser' })).status;
      };
    }
    if (backupHas('putRelayChunk')) {
      nativeRelaySender = async (relay, path, blob) =>
        (await backup.putRelayChunk({ base: relay.base, key: relay.key, path, data: await blobToBase64(blob) })).status;
    }
  } catch { /* 브라우저 */ }
  return nativeChunkSender;
}

async function refreshSession(): Promise<RefreshResult> {
  if (!refreshPromise) {
    refreshPromise = fetch(BASE + '/auth/refresh', buildFetchOptions({ method: 'POST' }))
      .then(async (res): Promise<RefreshResult> => {
        if (res.ok) return 'ok';
        if (res.status === 403) {
          const data = await res.json().catch(() => ({})) as any;
          if (data.error === 'NotAllowed') return 'not_allowed';
          return 'unauthorized';
        }
        if (res.status === 401) return 'unauthorized';
        return 'error';
      })
      .catch((): RefreshResult => 'error')
      .finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

function takePrefetch(url: string): Promise<Response> | null {
  if (typeof window === 'undefined') return null;
  const pf = (window as unknown as { __PF__?: Record<string, Promise<Response>> }).__PF__;
  if (!pf || !(url in pf)) return null;
  const p = pf[url];
  delete pf[url];
  return p;
}

async function request<T>(url: string, options?: RequestInit & { skipAuthRedirect?: boolean }): Promise<T> {
  const { skipAuthRedirect, ...fetchOptions } = options || {};
  const isGet = !fetchOptions.method || fetchOptions.method.toUpperCase() === 'GET';
  let res: Response | null = null;
  if (isGet) {
    const pf = takePrefetch(url);
    if (pf) {
      const pfRes = await pf.catch(() => null);
      // 401·오류 응답은 버리고 아래 정상 요청(리프레시·에러 처리) 흐름으로 넘긴다.
      if (pfRes && pfRes.ok) res = pfRes;
    }
  }
  if (!res) {
    res = await fetch(BASE + url, buildFetchOptions(fetchOptions));
  }
  if (res.status === 401 && url !== '/auth/refresh' && url !== '/auth/logout') {
    const refreshed = await refreshSession();
    if (refreshed === 'ok') {
      res = await fetch(BASE + url, buildFetchOptions(fetchOptions));
    } else if (refreshed === 'not_allowed') {
      if (!skipAuthRedirect && !window.location.pathname.startsWith('/login')) {
        window.location.href = '/login?denied=1';
      }
      throw new ApiError('NotAllowed', 403);
    } else if (refreshed === 'error') {
      throw new ApiError('서버에 연결할 수 없어요', 0);
    }
  }
  if (res.status === 401) {
    if (!skipAuthRedirect && !window.location.pathname.startsWith('/login')) {
      window.location.href = '/login';
    }
    throw new ApiError('Unauthorized', 401);
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({})) as any;
    if (res.status === 403 && data.error === 'NotAllowed') {
      if (!skipAuthRedirect && !window.location.pathname.startsWith('/login')) {
        window.location.href = '/login?denied=1';
      }
    }
    throw new ApiError(data.error || res.statusText || `HTTP ${res.status}`, res.status, data.code, data);
  }
  return res.json();
}

// ============================================================
// Types
// ============================================================

export interface User {
  id: number;
  name: string;
  profileImage: string | null;
  role: string;
  createdAt: string;
  notesEnabled?: boolean;
}

export interface MediaItem {
  id: number;
  uploaderId: number;
  filename: string;
  originalName: string;
  mimeType: string;
  type: 'image' | 'video';
  size: number;
  width: number | null;
  height: number | null;
  duration: number | null;
  createdAt: string;
  uploadedAt: string | null;
  uploaderName: string;
  uploaderImage: string | null;
  camera?: string | null; // 'insta360' = 액션캠 영상
  likeCount: number;
  commentCount: number;
  viewCount: number;
  shareCount: number;
  liked: boolean;
  viewers: { userId: number; name: string; profileImage: string | null }[];
  downloaders: { userId: number; name: string; profileImage: string | null }[];
  takenAt?: string | null;
  visibility?: 'shared' | 'private';
  ownerId?: number | null;
  inTrip?: boolean;        // 여행 앨범에 들어있나
  inPeanut?: boolean;      // 땅콩땅콩(구앱)에 공유됐나
  externalShared?: number;         // Peanut World(외부 공개)에 올라갔나 (0/1)
  externalSharedAt?: string | null;// 외부에 공개된 시각
  lat?: number | null;
  lng?: number | null;
  livePhotoGroup?: string | null;
  placeId?: number | null;
  place?: string | null;
  hasNote?: boolean;
}

export interface NoteAuthor {
  id: number;
  name: string;
}

export interface NoteInfo {
  text: string | null;
  updatedBy?: NoteAuthor | null;
  updatedAt?: string | null;
  unavailable?: boolean;
}

export interface NoteRevision {
  id: number;
  text: string;
  editedBy: NoteAuthor;
  editedAt: string;
}

export interface ResolvedNoteMedia {
  mediaId: number;
  type: 'image' | 'video';
  width: number | null;
  height: number | null;
}

export interface DayNotePhoto {
  mediaId: number;
  key: string;
  type: 'image' | 'video';
  takenAt: string;
  width: number | null;
  height: number | null;
}

export interface TodayNoteSummary {
  date: string;
  text: string | null;
  updatedBy: NoteAuthor | null;
  updatedAt: string | null;
  photoTotal: number;
  photoNoted: number;
}

export type MediaPlaceSource = 'exif' | 'borrowed' | 'manual';

export interface NearbyPlaceSuggestion {
  lat: number | null;
  lng: number | null;
  label: string | null;
  autoName: string | null;
  displayName: string;
  time: string;
  diffMin: number;
  count: number;
}

export interface RecentPlaceSuggestion {
  label: string;
  lat: number | null;
  lng: number | null;
  autoName: string | null;
}

export interface PlaceSuggestions {
  nearby: NearbyPlaceSuggestion[];
  recent: RecentPlaceSuggestion[];
}

export interface MediaPlacePresent {
  none?: false;
  lat: number | null;
  lng: number | null;
  label: string | null;
  autoName: string | null;
  source: MediaPlaceSource;
  suggestions?: PlaceSuggestions;
  sameDayWithoutPlaceCount?: number;
}

export interface MediaPlaceNone {
  none: true;
  suggestions?: PlaceSuggestions;
  sameDayWithoutPlaceCount?: number;
}

export type MediaPlaceInfo = MediaPlacePresent | MediaPlaceNone;

export interface SaveMediaPlaceResult {
  lat: number | null;
  lng: number | null;
  label: string | null;
  autoName: string | null;
  source: MediaPlaceSource;
  appliedCount: number;
}

export interface PlaceSearchItem {
  name: string;
  nameEn: string;
  autoName: string;
  country: string;
  countryName: string;
  admin1: string;
  lat: number;
  lng: number;
  population: number;
}

export interface TripPlace {
  id: number;
  name: string;
  lat: number | null;
  lng: number | null;
  startAt: string | null;
  endAt: string | null;
  sortOrder: number;
  items?: MediaItem[];
}

export interface Album {
  id: number;
  kind: 'seol' | 'trip';
  title: string;
  color: string;
  coverMediaId: number | null;
  coverId?: number | null;
  startDate: string | null;
  endDate: string | null;
  sortOrder: number;
  itemCount?: number;
}

export interface PlaceSuggestion {
  suggestedName: string;
  lat: number;
  lng: number;
  startAt: string;
  endAt: string;
  mediaIds: number[];
}

// ============================================================
// 여행 계획(견적)
// ============================================================

export type TripPlanStatus = 'draft' | 'published' | 'archived';
export type TripOptionCategory = 'flight' | 'lodging' | 'transport' | 'activity' | 'food' | 'etc';

export interface TripPlan {
  id: number;
  ownerId: number;
  title: string;
  destination: string;
  startDate: string | null;
  endDate: string | null;
  adults: number;
  children: number;
  budgetKrw: number | null;
  memo: string;
  status: TripPlanStatus;
  /** 플래너에게만 실제 값이 내려온다(뷰어는 항상 0). */
  displayDiscountPct: number;
  albumId: number | null;
  sortOrder: number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  /** 목록 카드용 집계 */
  totalKrw?: number | null;
  scenarioCount?: number;
  optionCount?: number;
}

export interface TripPlanOption {
  id: number;
  planId: number;
  category: TripOptionCategory;
  title: string;
  provider: string;
  priceKrw: number | null;
  priceNote: string;
  startAt: string | null;
  endAt: string | null;
  durationMin: number | null;
  location: string;
  url: string;
  rating: number | null;
  pros: string;
  cons: string;
  memo: string;
  createdBy: 'manual' | 'agent';
  sortOrder: number;
  lat?: number | null;
  lng?: number | null;
  photos?: TripOptionPhoto[];
}

export interface TripOptionPhoto {
  id: number;
  filename: string;
  caption: string;
}

export interface TripPlanScenario {
  id: number;
  planId: number;
  title: string;
  memo: string;
  extraKrw: number;
  isPreferred: boolean;
  sortOrder: number;
  optionIds: number[];
  optionQty: Record<string, number>;
  optionsKrw: number;
  totalKrw: number;
}

export interface TripPlanItem {
  id: number;
  planId: number;
  scenarioId: number | null;
  optionId: number | null;
  dayIndex: number;
  date: string | null;
  startTime: string | null;
  endTime: string | null;
  title: string;
  place: string;
  costKrw: number | null;
  memo: string;
  sortOrder: number;
  lat?: number | null;
  lng?: number | null;
}

export interface TripPlanRequest {
  id: number;
  planId: number;
  content: string;
  status: 'open' | 'done';
  resultNote: string;
  createdAt: string;
  resolvedAt: string | null;
}

export interface TripPlanDetail {
  plan: TripPlan;
  options: TripPlanOption[];
  scenarios: TripPlanScenario[];
  items: TripPlanItem[];
  requests: TripPlanRequest[];
  isPlanner: boolean;
  /** 실제 플래너 화면으로 응답했는지 (와이프 뷰 미리보기면 false) */
  asPlanner?: boolean;
  preview?: boolean;
  previewNotVisibleYet?: boolean;
}

export interface Comment {
  id: number;
  content: string;
  createdAt: string;
  userId: number;
  name: string;
  profileImage: string | null;
  parentId: number | null;
  editedAt: string | null;
}

export interface GalleryEvent {
  id: number;
  startDate: string;
  endDate: string;
  title: string;
  color: string;
}
export type GalleryEventInput = { startDate: string; endDate: string; title: string; color: string };

export type CalendarEventTag = 'google' | null;

export interface CalendarEvent {
  id: number;
  creatorId: number;
  title: string;
  description: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  color: string;
  tag?: CalendarEventTag;
  location: string;
  isPrivate: boolean;
  createdAt: string;
  creatorName?: string;
  creatorImage?: string | null;
  participants: { userId: number; name: string; profileImage: string | null; status: string }[];
  recurrence?: {
    type: string;
    interval: number;
    daysOfWeek?: number[];
    dayOfMonth?: number;
    monthOfYear?: number;
    endDate?: string;
    count?: number;
  } | null;
  reminders: number[];
  instanceDate?: string; // 반복 일정 인스턴스의 실제 날짜
  originalEventId?: number;
}

export interface Todo {
  id: number;
  parentId: number | null;
  creatorId: number;
  title: string;
  description: string;
  descriptionPolished: string | null;
  status: 'todo' | 'in_progress' | 'done';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  dueDate: string | null;
  completedAt: string | null;
  completionNote: string | null;
  completionNotePolished: string | null;
  topicName: string | null;
  isPrivate: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  creatorName: string;
  creatorImage: string | null;
  assignees: { userId: number; name: string; profileImage: string | null }[];
  commentCount: number;
  subtasks: Todo[];
}

export interface TodoComment {
  id: number;
  todoId: number;
  userId: number;
  content: string;
  createdAt: string;
  userName: string;
  userImage: string | null;
}

export interface NoteTopic {
  id: number;
  creatorId: number;
  name: string;
  icon: string;
  isPrivate: boolean;
  sortOrder: number;
  createdAt: string;
  noteCount: number;
}

export interface Note {
  id: number;
  topicId: number;
  creatorId: number;
  title: string;
  content: string;
  contentPolished: string | null;
  todoId: number | null;
  isPrivate: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  creatorName: string;
  creatorImage: string | null;
  topicName?: string;
}

export interface Baby {
  id: number;
  name: string;
  birthDate: string | null;
  gender: 'M' | 'F' | null;
  createdAt: string;
}

export interface Feeding {
  id: number;
  babyId: number;
  recorderId: number;
  recorderName: string;
  recorderImage: string | null;
  type: 'formula' | 'breast';
  side: 'left' | 'right' | null;
  amountMl: number | null;
  durationSec: number | null;
  startedAt: string;
  endedAt: string | null;
  memo: string;
  createdAt: string;
}

export interface Sleep {
  id: number;
  babyId: number;
  recorderId: number;
  recorderName: string;
  recorderImage: string | null;
  startedAt: string;
  endedAt: string | null;
  durationSec: number | null;
  memo: string;
  createdAt: string;
}

export interface Diaper {
  id: number;
  babyId: number;
  recorderId: number;
  recorderName: string;
  recorderImage: string | null;
  type: 'pee' | 'poop' | 'both';
  changedAt: string;
  color: string | null;
  consistency: string | null;
  memo: string;
  createdAt: string;
}

export interface BabyObservation {
  id: number;
  babyId: number;
  content: string;
  severity: 'pending' | 'common' | 'watch' | 'danger';
  llmReasoning: string | null;
  status: 'active' | 'resolved';
  recordedBy: number;
  recorderName: string;
  recorderImage: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface BabyChatMessage {
  id: number;
  babyId: number;
  role: 'user' | 'assistant';
  content: string;
  userId: number | null;
  userName: string | null;
  userImage: string | null;
  createdAt: string;
}

export interface VaccineItem {
  code: string;
  name: string;
  dose: number;
  ageMonths: number;
  ageEndMonths: number;
  ageLabel: string;
  description: string;
}

export interface VaccinationCompletion {
  vaccineCode: string;
  completedDate: string;
  hospital: string;
  memo: string;
}

export interface VaccinationData {
  schedule: VaccineItem[];
  completions: VaccinationCompletion[];
  choices: { combo: string; rota: string; je: string };
}

export interface GrowthRecord {
  id: number;
  babyId: number;
  measuredDate: string;
  weightKg: number | null;
  heightCm: number | null;
  headCm: number | null;
  memo: string;
  recordedBy: number;
  recorderName: string;
  recorderImage: string | null;
  createdAt: string;
}

export interface WHOPercentiles {
  months: number[];
  P3: number[];
  P15: number[];
  P50: number[];
  P85: number[];
  P97: number[];
}

export interface WHOStandards {
  weight: WHOPercentiles;
  height: WHOPercentiles;
  head: WHOPercentiles;
}

export interface GrowthData {
  records: GrowthRecord[];
  standards: WHOStandards;
  gender: 'M' | 'F';
}

export interface BabySummary {
  today: {
    feedingCount: number;
    totalFormulaMl: number;
    breastCount: number;
    totalSleepMin: number;
    sleepCount: number;
    diaperCount: number;
    peeCount: number;
    poopCount: number;
  };
  lastFeeding: Feeding | null;
  lastSleep: Sleep | null;
  lastDiaper: Diaper | null;
  prediction: {
    feeding: { predictedAt: string; reasoning: string } | null;
    sleep: { predictedAt: string; reasoning: string } | null;
    diaper: { predictedAt: string; reasoning: string } | null;
  };
}

export interface HomeSummary {
  family: { name: string; birthDate: string | null; type: string; role?: string; profileImage: string | null }[];
  upcomingBirthdays: { name: string; monthDay: string; daysUntil: number; turningAge: number; type: string }[];
  todayEvents: { id: number; title: string; startAt: string; endAt: string; allDay: boolean; color: string; tag?: CalendarEventTag }[];
  upcomingEvents: { id: number; title: string; startAt: string; endAt: string; allDay: boolean; color: string; tag?: CalendarEventTag }[];
  babySummaries: {
    babyId: number;
    babyName: string;
    babyBirthDate: string | null;
    todayFeedingCount: number;
    totalFormulaMl: number;
    totalSleepMin: number;
    lastFeeding: { startedAt: string; type: string; amountMl: number | null; side: string | null; durationSec: number | null } | null;
    lastSleep: { startedAt: string; endedAt: string | null; durationSec: number | null } | null;
    todayDiaperCount: number;
    todayPeeCount: number;
    todayPoopCount: number;
    lastDiaper: { changedAt: string; type: string; color: string | null; consistency: string | null } | null;
    feedingPrediction: { predictedAt: string; reasoning: string } | null;
    sleepPrediction: { predictedAt: string; reasoning: string } | null;
    diaperPrediction: { predictedAt: string; reasoning: string } | null;
  }[];
  todoSummary: {
    activeCount: number;
    overdueCount: number;
  };
  todayNote?: TodayNoteSummary;
}

export interface LlmConfig {
  id: number;
  name: string;
  endpoint: string;
  apiKey: string;
  model: string;
  maxTokens: number;
  temperature: number;
  extraHeaders: string;
  extraBody: string;
  isActive: boolean;
  lastHealthCheck: string | null;
  lastHealthStatus: string;
  createdAt: string;
}

// ============================================================
// API
// ============================================================

export const api = {
  // Home
  getHomeSummary: () => request<HomeSummary>('/home/summary'),

  // Auth
  getMe: () => request<User>('/auth/me', { skipAuthRedirect: true }),
  logout: (fcmToken?: string | null) =>
    request<{ ok: boolean }>(
      '/auth/logout',
      fcmToken ? { method: 'POST', body: JSON.stringify({ fcmToken }) } : { method: 'POST' },
    ),

  // Push (FCM + 테스트 알림)
  registerFcmToken: (token: string, deviceName?: string) =>
    request<{ ok: boolean }>('/push/fcm', {
      method: 'POST',
      body: JSON.stringify({ token, deviceName }),
    }),
  deleteFcmToken: (token: string) =>
    request<{ ok: boolean }>('/push/fcm', {
      method: 'DELETE',
      body: JSON.stringify({ token }),
    }),
  sendTestPush: () =>
    request<{ web: number; fcm: number }>('/push/test', { method: 'POST' }),

  // 기기 세션(네이티브 백업용 refresh token + 원격 로그아웃)
  registerDevice: (deviceName: string) =>
    request<{ refreshToken: string }>('/auth/device', { method: 'POST', body: JSON.stringify({ deviceName }) }),
  getSessions: () =>
    request<{ id: number; deviceName: string | null; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }[]>('/auth/sessions'),
  revokeSession: (id: number) =>
    request<{ ok: boolean }>(`/auth/sessions/${id}/revoke`, { method: 'POST' }),

  // Users
  getUsers: () => request<User[]>('/users'),
  getUsersAdmin: () => request<any[]>('/users/admin'),
  banUser: (id: number, banned: boolean) =>
    request<{ ok: boolean }>(`/users/${id}/ban`, { method: 'POST', body: JSON.stringify({ banned }) }),
  deleteUser: (id: number) => request<{ ok: boolean }>(`/users/${id}`, { method: 'DELETE' }),

  // Admin
  getAdminUsers: () => request<any[]>('/admin/users'),
  getAdminActivity: () => request<any[]>('/admin/activity'),

  // Media (Gallery)
  getMedia: (cursor?: string | null, sort?: string, scope?: string, limit?: number) => {
    const params = new URLSearchParams();
    if (cursor) params.set('cursor', cursor);
    if (sort) params.set('sort', sort);
    if (scope) params.set('scope', scope);
    if (limit) params.set('limit', String(limit));
    const qs = params.toString();
    return request<{ items: MediaItem[]; nextCursor: string | null }>(
      `/media${qs ? `?${qs}` : ''}`,
    );
  },
  // 날짜 점프 후 위로: after('createdAt|id')보다 최근 것 (최신순으로 옴)
  getMediaNewer: (after: string, scope?: string) => {
    const params = new URLSearchParams({ after, sort: 'recent' });
    if (scope) params.set('scope', scope);
    return request<{ items: MediaItem[]; prevCursor: string | null }>(`/media?${params}`);
  },
  getVideoFeed:(cursor?: string | null, scope?: string) => {
    const params = new URLSearchParams();
    if (cursor) params.set('cursor', cursor);
    if (scope) params.set('scope', scope);
    const qs = params.toString();
    return request<{ items: MediaItem[]; nextCursor: string | null }>(
      `/media/videos${qs ? `?${qs}` : ''}`,
    );
  },
  getMediaDetail: (id: number) => request<MediaItem>(`/media/${id}`),
  getMediaDates: (scope?: string) => request<{ days: string[]; version: string }>(`/media/dates${scope ? `?scope=${scope}` : ''}`),
  getMediaVersion: (scope?: string) => request<{ version: string }>(`/media/version${scope ? `?scope=${scope}` : ''}`),
  uploadFile: async (
    file: File,
    onProgress?: (pct: number) => void,
    visibility?: string,
    albumId?: number,
    options?: { hash?: string; resume?: { uploadId?: string; chunkSize?: number; relay?: UploadRelay; completed: Set<number> } },
  ): Promise<{ ok: boolean; filename?: string; duplicate?: boolean; shared?: boolean }> => {
    // 앱(2.7+)에서는 조각을 네이티브가 연결을 따로 써서 보낸다. WebView·브라우저는 HTTP/2라 조각을 몇 개 동시에 보내도
    // TCP 연결 하나에 겹쳐 실려, 싱가포르→한국처럼 연결 하나의 속도가 묶인 구간에서는 빨라지지 않는다(2026-12-09 실측).
    // 그래서 앱에서는 더 작은 파일부터, 더 잘게 나눠, 16개씩 보낸다(앱의 BackupApi.PARALLEL과 같은 수).
    const nativePut = await getNativeChunkSender();
    const MB = 1024 * 1024;
    const CHUNK_THRESHOLD = MB; // 이보다 크면 조각 분할·병렬 업로드 (저속 국제망에서도 60초 프록시 제한 안전 회피)
    const CHUNK_SIZE = options?.resume?.uploadId && options.resume.chunkSize
      ? options.resume.chunkSize   // 이어 올리기는 처음 정한 크기 그대로
      : file.size <= 64 * MB ? MB / 2 : file.size <= 1024 * MB ? MB : 2 * MB;
    const CHUNK_CONCURRENCY = nativePut ? 16 : 3;
    const CHUNK_MAX_ATTEMPTS = 4;
    const XHR_TIMEOUT_MS = 90_000;

    const sendXhr = (
      method: string,
      url: string,
      body: FormData | Blob,
      contentType?: string,
      onChunkProgress?: (loaded: number, total: number) => void,
    ): Promise<{ status: number; text: string }> => {
      const attempt = () => new Promise<{ status: number; text: string }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open(method, url);
        xhr.withCredentials = true;
        xhr.timeout = XHR_TIMEOUT_MS;
        xhr.setRequestHeader('X-App-Mode', IS_PWA ? 'pwa' : 'browser');
        if (contentType) xhr.setRequestHeader('Content-Type', contentType);
        xhr.upload.onprogress = (e) => {
          if (onChunkProgress) onChunkProgress(e.loaded, e.lengthComputable ? e.total : (body instanceof Blob ? body.size : 0));
        };
        xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
        xhr.onerror = () => reject(Object.assign(new Error('네트워크 오류'), { status: 0 }));
        xhr.ontimeout = () => reject(Object.assign(new Error('시간 초과'), { status: 408 }));
        xhr.onabort = () => reject(Object.assign(new Error('업로드 중단됨'), { status: 0 }));
        xhr.send(body);
      });

      return attempt().then(async (res) => {
        if (res.status === 401) {
          const refreshed = await refreshSession();
          if (refreshed === 'ok') return attempt();
        }
        return res;
      });
    };

    // 네이티브로 조각 하나 보내기(진행률은 조각이 끝날 때 한 번에 오른다)
    const sendNative = async (path: string, blob: Blob): Promise<{ status: number; text: string }> => {
      let status = await nativePut!(path, blob);
      if (status === 401 && (await refreshSession()) === 'ok') status = await nativePut!(path, blob);
      if (status === 0) throw Object.assign(new Error('네트워크 오류'), { status: 0 });
      return { status, text: '' };
    };

    const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

    // 소용량 파일(<= 8MB): 기존 단일 업로드 + 401 자동 갱신 + 90초 타임아웃
    if (file.size <= CHUNK_THRESHOLD) {
      const qp = new URLSearchParams();
      if (visibility) qp.set('visibility', visibility);
      if (albumId) qp.set('albumId', String(albumId));
      const qs = qp.toString();
      const formData = new FormData();
      formData.append('file', file);
      const res = await sendXhr(
        'POST',
        `${BASE}/media/upload${qs ? `?${qs}` : ''}`,
        formData,
        undefined,
        (loaded, total) => { if (total > 0 && onProgress) onProgress(Math.min(99, Math.round((loaded / total) * 100))); },
      );
      if (res.status >= 200 && res.status < 300) return JSON.parse(res.text);
      const msg = res.status === 401 ? '인증 만료' : `HTTP ${res.status}`;
      throw Object.assign(new Error(msg), { status: res.status });
    }

    // 대용량 파일(> 8MB): 4MB 청크 분할 + 3개 병렬 + 청크별 백오프 재시도 + 이어올리기
    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
    const resume = options?.resume ?? { completed: new Set<number>() };

    if (!resume.uploadId) {
      const init = await request<{ ok: boolean; uploadId?: string; duplicate?: boolean; shared?: boolean; relay?: UploadRelay }>('/media/upload/init', {
        method: 'POST',
        body: JSON.stringify({
          filename: file.name,
          mimeType: file.type,
          size: file.size,
          totalChunks,
          chunkSize: CHUNK_SIZE,
          hash: options?.hash,
          visibility,
          albumId: albumId ?? null,
        }),
      });
      if (init.duplicate) return { ok: true, duplicate: true, shared: init.shared };
      if (!init.uploadId) throw new Error('업로드 초기화 실패');
      resume.uploadId = init.uploadId;
      resume.relay = init.relay && (await shouldUseRelay(init.relay.base)) ? init.relay : undefined;
      resume.chunkSize = CHUNK_SIZE;
      resume.completed.clear();
    }

    const uploadId = resume.uploadId;
    const relay = resume.relay;   // 있으면 조각을 중계 주소로(한국 밖). 없으면 직통.
    const chunkLoaded = new Float64Array(totalChunks);
    for (const idx of resume.completed) {
      const start = idx * CHUNK_SIZE;
      chunkLoaded[idx] = Math.min(CHUNK_SIZE, file.size - start);
    }
    const emitProgress = () => {
      if (!onProgress) return;
      let sum = 0;
      for (let i = 0; i < totalChunks; i++) sum += chunkLoaded[i];
      onProgress(Math.min(99, Math.round((sum / file.size) * 100)));
    };
    emitProgress();

    const pendingIndices: number[] = [];
    for (let i = 0; i < totalChunks; i++) {
      if (!resume.completed.has(i)) pendingIndices.push(i);
    }

    let cursor = 0;
    let firstError: Error | null = null;

    const uploadOneChunk = async (idx: number) => {
      const start = idx * CHUNK_SIZE;
      const end = Math.min(file.size, start + CHUNK_SIZE);
      const blob = file.slice(start, end);
      const expected = end - start;

      for (let attempt = 0; attempt < CHUNK_MAX_ATTEMPTS; attempt++) {
        if (firstError) return;
        try {
          const res = relay && nativeRelaySender
            ? await nativeRelaySender(relay, `${BASE}/media/upload/chunk/${uploadId}/${idx}`, blob).then(status => {
                if (status === 0) throw Object.assign(new Error('네트워크 오류'), { status: 0 });
                return { status, text: '' };
              })
            : relay
            ? await putChunkViaRelay(relay, `${BASE}/media/upload/chunk/${uploadId}/${idx}`, blob, (loaded) => { chunkLoaded[idx] = Math.min(expected, loaded); emitProgress(); })
            : nativePut
            ? await sendNative(`${BASE}/media/upload/chunk/${uploadId}/${idx}`, blob)
            : await sendXhr(
              'PUT',
              `${BASE}/media/upload/chunk/${uploadId}/${idx}`,
              blob,
              'application/octet-stream',
              (loaded) => {
                chunkLoaded[idx] = Math.min(expected, loaded);
                emitProgress();
              },
            );
          if (res.status >= 200 && res.status < 300) {
            chunkLoaded[idx] = expected;
            resume.completed.add(idx);
            emitProgress();
            return;
          }
          if (res.status === 404) {
            // 서버 재시작/만료로 세션이 사라졌으면 초기화 후 상위에서 재시도
            resume.uploadId = undefined;
            resume.completed.clear();
            throw Object.assign(new Error('세션 만료'), { status: 404, fatal: true });
          }
          if (res.status === 401 || res.status === 403) {
            throw Object.assign(new Error('인증 만료'), { status: res.status, fatal: true });
          }
          throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
        } catch (err: any) {
          chunkLoaded[idx] = 0;
          emitProgress();
          if (err?.fatal || attempt === CHUNK_MAX_ATTEMPTS - 1) {
            // 중계로 안 되면 다음 시도는 직통으로(받은 조각은 그대로 이어 쓴다)
            if (relay) { relayUse.set(relay.base, { at: Date.now(), use: false }); resume.relay = undefined; }
            throw err;
          }
          await sleep(1000 * Math.pow(2.5, attempt));
        }
      }
    };

    const workers = Array.from({ length: Math.min(relay ? (nativeRelaySender ? 16 : Math.max(8, CHUNK_CONCURRENCY)) : CHUNK_CONCURRENCY, pendingIndices.length) }, async () => {
      while (!firstError) {
        const nextPos = cursor++;
        if (nextPos >= pendingIndices.length) return;
        try {
          await uploadOneChunk(pendingIndices[nextPos]);
        } catch (err: any) {
          if (!firstError) firstError = err instanceof Error ? err : new Error(String(err));
          return;
        }
      }
    });
    await Promise.all(workers);
    if (firstError) throw firstError;

    try {
      const done = await request<{ ok: boolean; filename?: string; duplicate?: boolean; shared?: boolean }>(`/media/upload/complete/${uploadId}`, {
        method: 'POST',
      });
      resume.uploadId = undefined;
      resume.completed.clear();
      return done;
    } catch (err: any) {
      if (String(err?.message || '').includes('not found')) {
        resume.uploadId = undefined;
        resume.completed.clear();
      }
      throw err;
    }
  },
  // share: 공유 자리(땅땅&콩콩·여행 앨범)로 올릴 때. 이미 있는 원본이면 서버가 그 자리에 공유로 건다(shared: true).
  checkDuplicate: (hash: string, share?: { albumId?: number | null }) =>
    request<{ duplicate: boolean; shared?: boolean; existingId: number | null; tombstone?: boolean }>('/media/check-duplicate', {
      method: 'POST',
      body: JSON.stringify({ hash, share }),
    }),
  hashFile: async (file: File): Promise<string> => {
    const CHUNK = 4 * 1024 * 1024;
    if (file.size <= CHUNK) {
      const buffer = await file.arrayBuffer();
      const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
    }
    const head = await file.slice(0, CHUNK).arrayBuffer();
    const tail = await file.slice(-CHUNK).arrayBuffer();
    const sizeBuf = new ArrayBuffer(8);
    new DataView(sizeBuf).setFloat64(0, file.size);
    const combined = new Uint8Array(head.byteLength + tail.byteLength + 8);
    combined.set(new Uint8Array(head), 0);
    combined.set(new Uint8Array(tail), head.byteLength);
    combined.set(new Uint8Array(sizeBuf), head.byteLength + tail.byteLength);
    const hashBuffer = await crypto.subtle.digest('SHA-256', combined);
    return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
  },
  getProcessingStatus: () => request<{
    current: { filename: string; originalName: string; startedAt: number } | null;
    queue: { filename: string; originalName: string }[];
    recentResults: { filename: string; originalName: string; status: 'done' | 'error'; error?: string; elapsed: number }[];
  }>('/media/processing'),
  updateMediaDate: (id: number, createdAt: string) =>
    request<{ ok: boolean; createdAt: string }>(`/media/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ createdAt }),
    }),
  // 개인 사진 메타 수정: 시간(takenAt) / 장소(place)
  updateMediaMeta: (id: number, data: { takenAt?: string; place?: string }) =>
    request<{ ok: boolean; createdAt: string; takenAt: string | null; place: string | null }>(`/media/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteMedia: (id: number) => request<{ ok: boolean }>(`/media/${id}`, { method: 'DELETE' }),

  // 갤러리 이벤트 자막
  getGalleryEvents: () => request<GalleryEvent[]>('/gallery-events'),
  createGalleryEvent: (e: GalleryEventInput) => request<GalleryEvent>('/gallery-events', { method: 'POST', body: JSON.stringify(e) }),
  updateGalleryEvent: (id: number, e: GalleryEventInput) => request<GalleryEvent>(`/gallery-events/${id}`, { method: 'PATCH', body: JSON.stringify(e) }),
  deleteGalleryEvent: (id: number) => request<{ ok: boolean }>(`/gallery-events/${id}`, { method: 'DELETE' }),
  applyEventToPeanut: (id: number) => request<{ ok: boolean }>(`/gallery-events/${id}/apply-to-peanut`, { method: 'POST' }),

  // 앨범(여행) + 장소 + 멤버십
  getAlbums: (kind = 'trip') => request<{ items: Album[] }>(`/albums?kind=${kind}`),
  getAlbum: (id: number) => request<{ album: Album; places: TripPlace[]; unplaced: MediaItem[] }>(`/albums/${id}`),
  createAlbum: (title: string, color?: string, kind = 'trip') => request<Album>('/albums', { method: 'POST', body: JSON.stringify({ title, color, kind }) }),
  updateAlbum: (id: number, patch: Partial<{ title: string; color: string; coverMediaId: number | null; sortOrder: number }>) => request<Album>(`/albums/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteAlbum: (id: number) => request<{ ok: boolean }>(`/albums/${id}`, { method: 'DELETE' }),
  addAlbumItems: (id: number, mediaIds: number[], placeId?: number | null) => request<{ ok: boolean; added: number }>(`/albums/${id}/items`, { method: 'POST', body: JSON.stringify({ mediaIds, placeId }) }),
  removeAlbumItems: (id: number, mediaIds: number[]) => request<{ ok: boolean }>(`/albums/${id}/items`, { method: 'DELETE', body: JSON.stringify({ mediaIds }) }),
  createPlace: (albumId: number, name: string, lat?: number, lng?: number) => request<TripPlace>(`/albums/${albumId}/places`, { method: 'POST', body: JSON.stringify({ name, lat, lng }) }),
  createPlacesBulk: (albumId: number, places: { name: string; lat?: number; lng?: number; mediaIds: number[] }[]) => request<{ ok: boolean }>(`/albums/${albumId}/places/bulk`, { method: 'POST', body: JSON.stringify({ places }) }),
  updatePlace: (id: number, patch: Partial<{ name: string; lat: number; lng: number; sortOrder: number }>) => request<TripPlace>(`/places/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deletePlace: (id: number) => request<{ ok: boolean }>(`/places/${id}`, { method: 'DELETE' }),
  suggestPlaces: (mediaIds: number[]) => request<{ clusters: PlaceSuggestion[]; noGpsMediaIds: number[] }>('/albums/suggest-places', { method: 'POST', body: JSON.stringify({ mediaIds }) }),
  promoteToShared: (mediaIds: number[], albumId?: number | null) => request<{ ok: boolean; promoted: number; addedToAlbum: number }>('/media/promote-to-shared', { method: 'POST', body: JSON.stringify({ mediaIds, albumId }) }),
  unshare: (mediaIds: number[]) => request<{ ok: boolean; unshared: number; kept?: number }>('/media/unshare', { method: 'POST', body: JSON.stringify({ mediaIds }) }),
  // Peanut World(외부 공개) 토글. 땅땅&콩콩에 이미 올라간 사진만 공개할 수 있다(서버가 강제).
  // 폰 백업 진행률(안드로이드 앱이 보고한 값). 앱이 한 번도 안 돌았으면 reported:false.
  getBackupProgress: () => request<{
    reported: boolean; deviceName?: string; updatedAt?: string;
    photoTotal?: number; photoDone?: number; videoTotal?: number; videoDone?: number;
  }>('/backup/progress'),

  externalShare: (mediaIds: number[], on: boolean) =>
    request<{ ok: boolean; changed: number; skipped: number }>('/media/external-share', { method: 'POST', body: JSON.stringify({ mediaIds, on }) }),
  copyToPeanut: (ids: number[]) =>
    request<{ copied: number; duplicates: number; errors: string[] }>(
      '/media/copy-to-peanut',
      { method: 'POST', body: JSON.stringify({ ids }) }
    ),
  // copy-to-peanut의 짝. 땅콩땅콩에서만 내린다(가족 공유는 그대로 유지).
  removeFromPeanut: (mediaIds: number[]) =>
    request<{ ok: boolean; removed: number; kept?: number }>('/media/remove-from-peanut', { method: 'POST', body: JSON.stringify({ mediaIds }) }),
  recordView: (id: number) => request<{ ok: boolean }>(`/media/${id}/view`, { method: 'POST' }),
  toggleLike: (id: number) => request<{ liked: boolean }>(`/media/${id}/like`, { method: 'POST' }),
  recordShare: (id: number) => request<{ ok: boolean }>(`/media/${id}/share`, { method: 'POST' }),
  getComments: (id: number) => request<Comment[]>(`/media/${id}/comments`),
  addComment: (id: number, content: string, parentId?: number) =>
    request<Comment>(`/media/${id}/comments`, {
      method: 'POST',
      body: JSON.stringify({ content, parentId }),
    }),
  editComment: (id: number, content: string) =>
    request<Comment>(`/comments/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ content }),
    }),
  deleteComment: (id: number) =>
    request<{ ok: boolean }>(`/comments/${id}`, { method: 'DELETE' }),

  // 여행 계획(견적) — 작성은 플래너(한승하)만, 다른 master는 공개된 것만 읽기
  // viewAs='viewer'면 상대(황하람)가 보는 화면을 서버가 그대로 만들어 준다.
  getTripPlans: (viewAs?: 'viewer') =>
    request<{ items: TripPlan[]; isPlanner: boolean; asPlanner: boolean; preview: boolean; plannerName: string }>(
      `/trip-plans${viewAs ? `?viewAs=${viewAs}` : ''}`,
    ),
  getTripPlan: (id: number, viewAs?: 'viewer') =>
    request<TripPlanDetail>(`/trip-plans/${id}${viewAs ? `?viewAs=${viewAs}` : ''}`),
  createTripPlan: (data: { title: string; destination?: string; startDate?: string | null; endDate?: string | null; adults?: number; children?: number; budgetKrw?: number | null; memo?: string }) =>
    request<TripPlan>('/trip-plans', { method: 'POST', body: JSON.stringify(data) }),
  updateTripPlan: (id: number, data: Partial<Pick<TripPlan, 'title' | 'destination' | 'startDate' | 'endDate' | 'adults' | 'children' | 'budgetKrw' | 'memo' | 'status' | 'displayDiscountPct' | 'sortOrder'>>) =>
    request<TripPlan>(`/trip-plans/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteTripPlan: (id: number) => request<{ ok: boolean }>(`/trip-plans/${id}`, { method: 'DELETE' }),

  addTripOptions: (planId: number, options: Partial<TripPlanOption>[]) =>
    request<{ ok: boolean; added: number; options: TripPlanOption[] }>(`/trip-plans/${planId}/options`, { method: 'POST', body: JSON.stringify({ options }) }),
  updateTripOption: (id: number, data: Partial<TripPlanOption>) =>
    request<TripPlanOption>(`/trip-plan-options/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteTripOption: (id: number) => request<{ ok: boolean }>(`/trip-plan-options/${id}`, { method: 'DELETE' }),
  addTripPhotos: (optionId: number, photos: { url: string; caption?: string }[]) =>
    request<{ ok: boolean; saved: number; requested: number }>(`/trip-plan-options/${optionId}/photos`, { method: 'POST', body: JSON.stringify({ photos }) }),
  deleteTripPhoto: (id: number) => request<{ ok: boolean }>(`/trip-plan-photos/${id}`, { method: 'DELETE' }),
  tripPhotoUrl: (filename: string) => `${BASE}/trip-photos/${filename}`,

  createTripScenario: (planId: number, data: { title: string; memo?: string; extraKrw?: number; optionIds?: number[] }) =>
    request<TripPlanScenario>(`/trip-plans/${planId}/scenarios`, { method: 'POST', body: JSON.stringify(data) }),
  updateTripScenario: (id: number, data: { title?: string; memo?: string; extraKrw?: number; isPreferred?: boolean; optionIds?: number[] }) =>
    request<TripPlanScenario>(`/trip-plan-scenarios/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteTripScenario: (id: number) => request<{ ok: boolean }>(`/trip-plan-scenarios/${id}`, { method: 'DELETE' }),

  addTripItems: (planId: number, items: Partial<TripPlanItem>[]) =>
    request<{ ok: boolean; added: number; items: TripPlanItem[] }>(`/trip-plans/${planId}/items`, { method: 'POST', body: JSON.stringify({ items }) }),
  updateTripItem: (id: number, data: Partial<TripPlanItem>) =>
    request<TripPlanItem>(`/trip-plan-items/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteTripItem: (id: number) => request<{ ok: boolean }>(`/trip-plan-items/${id}`, { method: 'DELETE' }),

  createTripRequest: (planId: number, content: string) =>
    request<TripPlanRequest>(`/trip-plans/${planId}/requests`, { method: 'POST', body: JSON.stringify({ content }) }),
  updateTripRequest: (id: number, data: { status?: 'open' | 'done'; content?: string; resultNote?: string }) =>
    request<TripPlanRequest>(`/trip-plan-requests/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteTripRequest: (id: number) => request<{ ok: boolean }>(`/trip-plan-requests/${id}`, { method: 'DELETE' }),

  // Calendar
  getCalendarEvents: (month: string) =>
    request<CalendarEvent[]>(`/calendar/events?month=${month}`),
  getCalendarEvent: (id: number) =>
    request<CalendarEvent>(`/calendar/events/${id}`),
  createCalendarEvent: (data: Partial<CalendarEvent> & { participantIds?: number[]; recurrence?: any; reminders?: number[] }) =>
    request<CalendarEvent>('/calendar/events', { method: 'POST', body: JSON.stringify(data) }),
  updateCalendarEvent: (id: number, data: Partial<CalendarEvent> & { participantIds?: number[]; recurrence?: any; reminders?: number[]; occurrenceStartAt?: string }) =>
    request<CalendarEvent>(`/calendar/events/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCalendarEvent: (id: number) =>
    request<{ ok: boolean }>(`/calendar/events/${id}`, { method: 'DELETE' }),
  respondCalendarEvent: (id: number, status: string) =>
    request<{ ok: boolean }>(`/calendar/events/${id}/respond`, { method: 'POST', body: JSON.stringify({ status }) }),

  // Todos
  getTodos: (params?: { status?: string; parentId?: string; assigneeId?: number }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.parentId !== undefined) qs.set('parentId', params.parentId);
    if (params?.assigneeId) qs.set('assigneeId', String(params.assigneeId));
    const q = qs.toString();
    return request<Todo[]>(`/todos${q ? `?${q}` : ''}`);
  },
  getTodo: (id: number) => request<Todo>(`/todos/${id}`),
  createTodo: (data: Partial<Todo> & { assigneeIds?: number[] }) =>
    request<Todo>('/todos', { method: 'POST', body: JSON.stringify(data) }),
  updateTodo: (id: number, data: Partial<Todo> & { assigneeIds?: number[] }) =>
    request<Todo>(`/todos/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTodo: (id: number) =>
    request<{ ok: boolean }>(`/todos/${id}`, { method: 'DELETE' }),
  getTodoComments: (id: number) =>
    request<TodoComment[]>(`/todos/${id}/comments`),
  addTodoComment: (id: number, content: string) =>
    request<TodoComment>(`/todos/${id}/comments`, { method: 'POST', body: JSON.stringify({ content }) }),
  deleteTodoComment: (id: number) =>
    request<{ ok: boolean }>(`/todos/comments/${id}`, { method: 'DELETE' }),

  // Notes
  getNoteTopics: () => request<NoteTopic[]>('/notes/topics'),
  createNoteTopic: (data: { name: string; icon?: string; isPrivate?: boolean }) =>
    request<NoteTopic>('/notes/topics', { method: 'POST', body: JSON.stringify(data) }),
  updateNoteTopic: (id: number, data: { name?: string; icon?: string; isPrivate?: boolean }) =>
    request<NoteTopic>(`/notes/topics/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteNoteTopic: (id: number) =>
    request<{ ok: boolean }>(`/notes/topics/${id}`, { method: 'DELETE' }),
  getNotes: (topicId?: number) => {
    const qs = topicId ? `?topicId=${topicId}` : '';
    return request<Note[]>(`/notes${qs}`);
  },
  getNote: (id: number) => request<Note>(`/notes/${id}`),
  createNote: (data: { topicId: number; title: string; content?: string; isPrivate?: boolean }) =>
    request<Note>('/notes', { method: 'POST', body: JSON.stringify(data) }),
  updateNote: (id: number, data: { title?: string; content?: string; topicId?: number; isPrivate?: boolean }) =>
    request<Note>(`/notes/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteNote: (id: number) =>
    request<{ ok: boolean }>(`/notes/${id}`, { method: 'DELETE' }),

  // LLM
  getLlmConfigs: () => request<LlmConfig[]>('/llm/configs'),
  createLlmConfig: (data: Partial<LlmConfig>) =>
    request<LlmConfig>('/llm/configs', { method: 'POST', body: JSON.stringify(data) }),
  updateLlmConfig: (id: number, data: Partial<LlmConfig>) =>
    request<LlmConfig>(`/llm/configs/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteLlmConfig: (id: number) =>
    request<{ ok: boolean }>(`/llm/configs/${id}`, { method: 'DELETE' }),
  activateLlmConfig: (id: number) =>
    request<{ ok: boolean }>(`/llm/configs/${id}/activate`, { method: 'POST' }),
  deactivateLlmConfig: (id: number) =>
    request<{ ok: boolean }>(`/llm/configs/${id}/deactivate`, { method: 'POST' }),
  testLlmConfig: (id: number) =>
    request<{ ok: boolean; responseTimeMs: number; response?: string }>(`/llm/configs/${id}/test`, { method: 'POST' }),
  getLlmHealth: () =>
    request<{ configId: number; logs: { status: string; responseTimeMs: number; error: string | null; checkedAt: string }[] }>('/llm/health'),
  fetchLlmModels: (endpoint: string, apiKey: string, extraHeaders?: string) =>
    request<{ models: string[] }>('/llm/models', { method: 'POST', body: JSON.stringify({ endpoint, apiKey, extraHeaders }) }),

  // Baby - Babies
  getBabies: () => request<Baby[]>('/baby/babies'),
  createBaby: (data: { name: string; birthDate?: string; gender?: string }) =>
    request<Baby>('/baby/babies', { method: 'POST', body: JSON.stringify(data) }),
  updateBaby: (id: number, data: { name?: string; birthDate?: string; gender?: string }) =>
    request<Baby>(`/baby/babies/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteBaby: (id: number) =>
    request<{ ok: boolean }>(`/baby/babies/${id}`, { method: 'DELETE' }),

  // Baby - Feeding
  getFeedings: (babyId: number, date?: string) => {
    const qs = new URLSearchParams({ babyId: String(babyId) });
    if (date) qs.set('date', date);
    return request<Feeding[]>(`/baby/feedings?${qs}`);
  },
  createFeeding: (data: { babyId: number; type: string; side?: string; amountMl?: number; durationSec?: number; startedAt: string; endedAt?: string; memo?: string }) =>
    request<Feeding>('/baby/feedings', { method: 'POST', body: JSON.stringify(data) }),
  updateFeeding: (id: number, data: Partial<Feeding>) =>
    request<Feeding>(`/baby/feedings/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteFeeding: (id: number) =>
    request<{ ok: boolean }>(`/baby/feedings/${id}`, { method: 'DELETE' }),

  // Baby - Sleep
  getSleeps: (babyId: number, date?: string) => {
    const qs = new URLSearchParams({ babyId: String(babyId) });
    if (date) qs.set('date', date);
    return request<Sleep[]>(`/baby/sleeps?${qs}`);
  },
  createSleep: (data: { babyId: number; startedAt: string; endedAt?: string; durationSec?: number; memo?: string }) =>
    request<Sleep>('/baby/sleeps', { method: 'POST', body: JSON.stringify(data) }),
  updateSleep: (id: number, data: Partial<Sleep>) =>
    request<Sleep>(`/baby/sleeps/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteSleep: (id: number) =>
    request<{ ok: boolean }>(`/baby/sleeps/${id}`, { method: 'DELETE' }),
  wakeSleep: (data: { babyId: number; endedAt: string }) =>
    request<Sleep>('/baby/sleeps/wake', { method: 'POST', body: JSON.stringify(data) }),

  // Baby - Diaper
  getDiapers: (babyId: number, date?: string) => {
    const qs = new URLSearchParams({ babyId: String(babyId) });
    if (date) qs.set('date', date);
    return request<Diaper[]>(`/baby/diapers?${qs}`);
  },
  createDiaper: (data: { babyId: number; type: string; changedAt: string; color?: string; consistency?: string; memo?: string }) =>
    request<Diaper>('/baby/diapers', { method: 'POST', body: JSON.stringify(data) }),
  updateDiaper: (id: number, data: Partial<Diaper>) =>
    request<Diaper>(`/baby/diapers/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteDiaper: (id: number) =>
    request<{ ok: boolean }>(`/baby/diapers/${id}`, { method: 'DELETE' }),

  // Baby - Summary & Settings
  getBabySummary: (babyId: number) => request<BabySummary>(`/baby/summary?babyId=${babyId}`),
  triggerPrediction: (babyId: number, type: 'feeding' | 'sleep' | 'diaper') =>
    request<{ ok: boolean }>('/baby/predict', { method: 'POST', body: JSON.stringify({ babyId, type }) }),
  getBabySettings: () => request<{ key: string; value: string }[]>('/baby/settings'),
  updateBabySetting: (key: string, value: string) =>
    request<{ ok: boolean }>('/baby/settings', { method: 'PUT', body: JSON.stringify({ key, value }) }),

  // Baby - Observations
  getObservations: (babyId: number) => request<BabyObservation[]>(`/baby/${babyId}/observations`),
  createObservation: (babyId: number, content: string) =>
    request<BabyObservation>(`/baby/${babyId}/observations`, { method: 'POST', body: JSON.stringify({ content }) }),
  toggleObservation: (id: number) =>
    request<BabyObservation>(`/baby/observations/${id}/toggle`, { method: 'PUT' }),
  deleteObservation: (id: number) =>
    request<{ ok: boolean }>(`/baby/observations/${id}`, { method: 'DELETE' }),
  evaluateObservation: (id: number) =>
    request<BabyObservation>(`/baby/observations/${id}/evaluate`, { method: 'POST' }),

  // Baby - Vaccinations
  getVaccinations: (babyId: number) => request<VaccinationData>(`/baby/${babyId}/vaccinations`),
  completeVaccination: (babyId: number, data: { vaccineCode: string; completedDate: string; hospital?: string; memo?: string }) =>
    request<{ ok: boolean }>(`/baby/${babyId}/vaccinations`, { method: 'POST', body: JSON.stringify(data) }),
  uncompleteVaccination: (babyId: number, code: string) =>
    request<{ ok: boolean }>(`/baby/${babyId}/vaccinations/${encodeURIComponent(code)}`, { method: 'DELETE' }),
  updateVaccinationChoices: (babyId: number, choices: { combo?: string; rota?: string; je?: string }) =>
    request<{ ok: boolean }>(`/baby/${babyId}/vaccinations/choices`, { method: 'PUT', body: JSON.stringify(choices) }),

  // Baby - Growth Records
  getGrowthRecords: (babyId: number) => request<GrowthData>(`/baby/${babyId}/growth`),
  createGrowthRecord: (babyId: number, data: { measuredDate: string; weightKg?: number; heightCm?: number; headCm?: number; memo?: string }) =>
    request<{ ok: boolean; record: GrowthRecord }>(`/baby/${babyId}/growth`, { method: 'POST', body: JSON.stringify(data) }),
  deleteGrowthRecord: (babyId: number, id: number) =>
    request<{ ok: boolean }>(`/baby/${babyId}/growth/${id}`, { method: 'DELETE' }),

  // Baby - Worry Chat
  getChatMessages: (babyId: number) => request<BabyChatMessage[]>(`/baby/${babyId}/chat`),
  sendChatMessage: (babyId: number, content: string) =>
    request<{ userMessage: BabyChatMessage; assistantMessage: BabyChatMessage }>(`/baby/${babyId}/chat`, { method: 'POST', body: JSON.stringify({ content }) }),
  clearChat: (babyId: number) =>
    request<{ ok: boolean }>(`/baby/${babyId}/chat`, { method: 'DELETE' }),

  // 이민 탭 (승하·하람 둘만 — 다른 계정은 403)
  getImmigrationSummary: () => request<ImmSummary>('/immigration/summary'),
  uploadImmPhoto: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<ImmPhoto>('/immigration/photos', { method: 'POST', body: form });
  },
  getImmAgendas: () => request<{ agendas: ImmAgenda[] }>('/immigration/agendas'),
  getImmAgenda: (id: number) => request<{ agenda: ImmAgenda; comments: ImmComment[] }>(`/immigration/agendas/${id}`),
  createImmAgenda: (data: { title: string; body: string; photoIds: number[] }) =>
    request<ImmAgenda>('/immigration/agendas', { method: 'POST', body: JSON.stringify(data) }),
  updateImmAgenda: (id: number, data: { title: string; body: string; photoIds: number[]; removePhotoIds: number[] }) =>
    request<ImmAgenda>(`/immigration/agendas/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteImmAgenda: (id: number) => request<{ ok: boolean }>(`/immigration/agendas/${id}`, { method: 'DELETE' }),
  voteImmAgenda: (id: number, value: ImmVote | null) =>
    request<ImmAgenda>(`/immigration/agendas/${id}/vote`, { method: 'PUT', body: JSON.stringify({ value }) }),
  addImmComment: (agendaId: number, data: { kind: ImmCommentKind; body: string; photoIds: number[] }) =>
    request<{ ok: boolean; id: number }>(`/immigration/agendas/${agendaId}/comments`, { method: 'POST', body: JSON.stringify(data) }),
  deleteImmComment: (id: number) => request<{ ok: boolean }>(`/immigration/comments/${id}`, { method: 'DELETE' }),
  getImmItems: () => request<{ todo: ImmItem[]; done: ImmItem[] }>('/immigration/items'),
  createImmItem: (data: Partial<Pick<ImmItem, 'title' | 'memo' | 'dueDate' | 'assigneeId' | 'status' | 'doneDate'>>) =>
    request<ImmItem>('/immigration/items', { method: 'POST', body: JSON.stringify(data) }),
  updateImmItem: (id: number, data: Partial<Pick<ImmItem, 'title' | 'memo' | 'dueDate' | 'assigneeId' | 'status' | 'doneDate'>>) =>
    request<ImmItem>(`/immigration/items/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteImmItem: (id: number) => request<{ ok: boolean }>(`/immigration/items/${id}`, { method: 'DELETE' }),

  // 가계부 (승하 전용 — 다른 계정은 404)
  getLedgerSummary: (params?: { from?: string; to?: string }) => {
    const qs = new URLSearchParams();
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    const q = qs.toString();
    return request<LedgerSummary>(`/ledger/summary${q ? `?${q}` : ''}`);
  },
  getLedgerEntries: (params?: { from?: string; to?: string; category?: string }) => {
    const qs = new URLSearchParams();
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    if (params?.category) qs.set('category', params.category);
    const q = qs.toString();
    return request<{ entries: LedgerEntry[] }>(`/ledger/entries${q ? `?${q}` : ''}`);
  },
  createLedgerEntry: (data: LedgerEntryInput) =>
    request<LedgerEntry>('/ledger/entries', { method: 'POST', body: JSON.stringify(data) }),
  bulkCreateLedgerEntries: (entries: LedgerEntryInput[]) =>
    request<{ inserted: number; ids: number[] }>('/ledger/entries/bulk', {
      method: 'POST',
      body: JSON.stringify({ entries }),
    }),
  updateLedgerEntry: (id: number, data: Partial<LedgerEntryInput>) =>
    request<LedgerEntry>(`/ledger/entries/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteLedgerEntry: (id: number) =>
    request<{ ok: boolean }>(`/ledger/entries/${id}`, { method: 'DELETE' }),
  getLedgerUploads: (status?: 'pending' | 'done' | 'error') =>
    request<{ uploads: LedgerUpload[] }>(`/ledger/uploads${status ? `?status=${status}` : ''}`),
  uploadLedgerScreenshot: (file: File, memo?: string) => {
    const fd = new FormData();
    fd.append('file', file);
    if (memo) fd.append('memo', memo);
    return request<{ upload: LedgerUpload }>('/ledger/uploads', { method: 'POST', body: fd });
  },
  deleteLedgerUpload: (id: number) =>
    request<{ ok: boolean }>(`/ledger/uploads/${id}`, { method: 'DELETE' }),

  // 마트 분석 (승하·하람 공용 — 그 외 계정은 404)
  getMartSummary: () => request<MartSummary>('/mart/summary'),
  getMartReceipts: (status?: 'pending' | 'done' | 'error') =>
    request<{ receipts: MartReceipt[] }>(`/mart/receipts${status ? `?status=${status}` : ''}`),
  getMartReceipt: (id: number) =>
    request<{ receipt: MartReceipt; items: MartItem[] }>(`/mart/receipts/${id}`),
  uploadMartReceipt: (file: File, meta?: { memo?: string; storeName?: string; purchasedAt?: string }) => {
    const fd = new FormData();
    fd.append('file', file);
    if (meta?.memo) fd.append('memo', meta.memo);
    if (meta?.storeName) fd.append('storeName', meta.storeName);
    if (meta?.purchasedAt) fd.append('purchasedAt', meta.purchasedAt);
    return request<{ receipt: MartReceipt }>('/mart/receipts', { method: 'POST', body: fd });
  },
  martReceiptImageUrl: (id: number) => `${BASE}/mart/receipts/${id}/image`,
  deleteMartReceipt: (id: number) =>
    request<{ ok: boolean }>(`/mart/receipts/${id}`, { method: 'DELETE' }),
  getMartCompare: (params?: { q?: string; category?: string; store?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.category) qs.set('category', params.category);
    if (params?.store) qs.set('store', params.store);
    const q = qs.toString();
    return request<{ items: MartCompareItem[] }>(`/mart/compare${q ? `?${q}` : ''}`);
  },

  // 킹 (승하 전용 — 다른 계정은 404)
  getKingSummary: () => request<{ total: number; pendingTranscript: number }>('/king/summary'),
  getKingRecordings: (params?: { q?: string; status?: 'pending' | 'done' | 'error' }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.status) qs.set('status', params.status);
    const q = qs.toString();
    return request<{ recordings: KingRecording[] }>(`/king/recordings${q ? `?${q}` : ''}`);
  },
  uploadKingRecording: (
    file: Blob,
    filename: string,
    meta?: { recordedAt?: string; durationSec?: number; lat?: number; lng?: number; memo?: string },
  ) => {
    const fd = new FormData();
    fd.append('file', file, filename);
    if (meta?.recordedAt) fd.append('recordedAt', meta.recordedAt);
    if (meta?.durationSec != null) fd.append('durationSec', String(meta.durationSec));
    if (meta?.lat != null && meta?.lng != null) {
      fd.append('lat', String(meta.lat));
      fd.append('lng', String(meta.lng));
    }
    if (meta?.memo) fd.append('memo', meta.memo);
    return request<{ recording: KingRecording }>('/king/recordings', { method: 'POST', body: fd });
  },
  kingAudioUrl: (id: number) => `${BASE}/king/recordings/${id}/audio`,
  updateKingRecording: (id: number, data: { memo?: string; placeName?: string | null; transcript?: string | null; transcriptStatus?: 'pending' | 'done' | 'error' }) =>
    request<{ recording: KingRecording }>(`/king/recordings/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteKingRecording: (id: number) =>
    request<{ ok: boolean }>(`/king/recordings/${id}`, { method: 'DELETE' }),
  sendKingAlert: () =>
    request<{ ok: boolean; id?: number; targets: number; sent: number }>('/king/alert', { method: 'POST' }),
  getKingAlerts: (limit = 30) =>
    request<{ alerts: KingAlert[] }>(`/king/alerts?limit=${limit}`),

  // 땅콩 기분 (승하·하람 공용)
  getMoodSummary: () => request<MoodSummary>('/mood/summary'),
  getMoodLogs: (params?: { date?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.date) qs.set('date', params.date);
    if (params?.limit) qs.set('limit', String(params.limit));
    const q = qs.toString();
    return request<{ logs: MoodLog[] }>(`/mood/logs${q ? `?${q}` : ''}`);
  },
  createMoodLog: (data: { mood: MoodKey; recordedAt?: string; lat?: number | null; lng?: number | null; placeName?: string | null; memo?: string }) =>
    request<{ log: MoodLog }>('/mood/logs', { method: 'POST', body: JSON.stringify(data) }),
  updateMoodLog: (id: number, data: { mood?: MoodKey; memo?: string; placeName?: string | null }) =>
    request<{ log: MoodLog }>(`/mood/logs/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteMoodLog: (id: number) =>
    request<{ ok: boolean }>(`/mood/logs/${id}`, { method: 'DELETE' }),

  // 남콩·땅콩 카드 (승하 ↔ 하람 양방향 다음 잠금화면 1회 표시)
  sendNamkongCard: (cardKey: NamkongCardKey, withSong = false) =>
    request<{ card: NamkongCard }>('/mood/cards', { method: 'POST', body: JSON.stringify({ cardKey, withSong }) }),
  getNamkongSongStatus: (who?: 'namkong' | 'ddangkong') =>
    request<{ hasSong: boolean; size: number; who?: 'namkong' | 'ddangkong' }>(`/mood/song/status${who ? `?who=${who}` : ''}`),
  namkongSongUrl: (who?: 'namkong' | 'ddangkong') => `${BASE}/mood/song${who ? `?who=${who}` : ''}`,
  getNamkongCards: () =>
    request<{ cards: NamkongCard[] }>('/mood/cards'),
  getPendingNamkongCard: () =>
    request<{ card: NamkongCard | null }>('/mood/cards/pending'),
  markNamkongCardSeen: (id: number) =>
    request<{ card: NamkongCard }>(`/mood/cards/${id}/seen`, { method: 'POST' }),
  sendBabyWake: () =>
    request<{ ok: boolean; wakeId: string; fcmSent: number; fcmTotal: number }>('/mood/baby-wake', { method: 'POST', body: '{}' }),

  // 집 구하기 (승하·하람 전용 — 다른 계정은 404)
  getHousing: () => request<HousingData>('/housing/listings'),
  setHousingStar: (id: string, on: boolean) =>
    request<{ pick: HousingPick | null }>(`/housing/listings/${encodeURIComponent(id)}/star`, { method: 'PUT', body: JSON.stringify({ on }) }),
  setHousingMemo: (id: string, text: string) =>
    request<{ pick: HousingPick | null }>(`/housing/listings/${encodeURIComponent(id)}/memo`, { method: 'PUT', body: JSON.stringify({ text }) }),
  // v = 자료의 updatedAt. 사진을 갈아 끼우면 주소가 바뀌어 1년 캐시를 새로 받는다.
  housingPhotoUrl: (file: string, v: string | null) =>
    `${BASE}/housing/photos/${encodeURIComponent(file)}${v ? `?v=${encodeURIComponent(v)}` : ''}`,
  // 뷰잉기록 (승하·하람 전용)
  getHousingViewings: () => request<{ viewings: HousingViewing[] }>('/housing/viewings'),
  setHousingViewingMemo: (id: number, text: string) =>
    request<{ viewing: HousingViewing }>(`/housing/viewings/${id}/memo`, { method: 'PUT', body: JSON.stringify({ text }) }),
  housingViewingVideoUrl: (id: number, v?: number) =>
    `${BASE}/housing/viewings/${id}/video${v ? `?v=${v}` : ''}`,
  housingViewingPosterUrl: (id: number, v?: number) =>
    `${BASE}/housing/viewings/${id}/poster${v ? `?v=${v}` : ''}`,
  housingViewingMediaThumbUrl: (viewingId: number, mediaId: number) =>
    `${BASE}/housing/viewings/${viewingId}/media/${mediaId}/thumb`,
  housingViewingMediaFileUrl: (viewingId: number, mediaId: number) =>
    `${BASE}/housing/viewings/${viewingId}/media/${mediaId}/file`,
  // 3D 집 투어 (승하·하람 전용 — 다른 계정은 404)
  getHouseTour: () => request<HouseTourData>('/house-tour/data'),
  houseTourSnapUrl: (file: string, v: string | null) =>
    `${BASE}/house-tour/snaps/${encodeURIComponent(file)}${v ? `?v=${encodeURIComponent(v)}` : ''}`,
  addHouseTourComment: (propertyId: string, text: string, roomLabel = '') =>
    request<{ comment: HouseTourComment }>(`/house-tour/properties/${encodeURIComponent(propertyId)}/comments`, {
      method: 'POST',
      body: JSON.stringify({ text, roomLabel }),
    }),
  deleteHouseTourComment: (commentId: number) =>
    request<{ ok: boolean }>(`/house-tour/comments/${commentId}`, { method: 'DELETE' }),
  setHouseTourScore: (propertyId: string, score: number, verdict = '') =>
    request<{ scores: HouseTourScore[] }>(`/house-tour/properties/${encodeURIComponent(propertyId)}/score`, {
      method: 'PUT',
      body: JSON.stringify({ score, verdict }),
    }),
  // 집밥 월드컵 (승하·하람 전용)
  getCooking: () => request<CookingData>('/cooking'),
  saveCookingState: (rev: number, state: CookState | null) =>
    request<{ rev: number }>('/cooking/state', { method: 'PUT', body: JSON.stringify({ rev, state }) }),
  addCookingItems: (mediaIds: number[]) =>
    request<{ added: number; skipped: { id: number; reason: 'not_found' | 'not_image' | 'already' }[] }>('/cooking/items', { method: 'POST', body: JSON.stringify({ mediaIds }) }),
  removeCookingItem: (id: number) => request<{ ok: true }>(`/cooking/items/${id}`, { method: 'DELETE' }),
  /** 후보 사진 — 상대의 개인공간 사진도 후보면 보인다. w가 없으면 300px. */
  cookingPhotoUrl: (id: number, w?: 640 | 1280) => `${BASE}/cooking/photo/${id}?cv=${MEDIA_CV}${w ? `&w=${w}` : ''}`,

  // 파일(옛 문서) (승하·하람 전용 — 다른 계정은 404). space를 빼고 q를 주면 두 공간을 함께 찾는다.
  // folder를 주면 정확히 그 폴더('' = 맨 위)만 이름순, 안 주면 날짜순.
  getDocs: (params: { space?: DocSpace; q?: string; category?: string | null; folder?: string | null; cursor?: string | null }) => {
    const qs = new URLSearchParams();
    if (params.space) qs.set('space', params.space);
    if (params.q) qs.set('q', params.q);
    if (params.category) qs.set('category', params.category);
    if (params.folder !== undefined && params.folder !== null) qs.set('folder', params.folder);
    if (params.cursor) qs.set('cursor', params.cursor);
    return request<{ items: DocItem[]; nextCursor: string | null }>(`/docs?${qs}`);
  },
  /** 폴더 한 단계: path 바로 아래 폴더들(각각 아래 전체 합계)과 path 아래 전체 합계 */
  getDocTree: (space: DocSpace, path: string) =>
    request<DocTree>(`/docs/tree?${new URLSearchParams({ space, path })}`),
  getDocCategories: (space: DocSpace) =>
    request<{ total: number; categories: { name: string; count: number }[] }>(`/docs/categories?space=${space}`),
  updateDoc: (id: number, patch: DocPatch) =>
    request<{ doc: DocItem }>(`/docs/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteDoc: (id: number) => request<{ ok: boolean }>(`/docs/${id}`, { method: 'DELETE' }),
  // v = 파일 판(sha256 앞부분). 파일을 바꾸면 주소가 바뀌어 하루 캐시를 새로 받는다.
  docFileUrl: (doc: Pick<DocItem, 'id' | 'v'>, download = false) =>
    `${BASE}/docs/${doc.id}/file?v=${encodeURIComponent(doc.v)}${download ? '&download=1' : ''}`,
  /** 문서 한 개 올리기(진행률). 409(이미 있음)는 ApiError.data.doc에 그 문서가 온다. */
  uploadDoc: (form: FormData, onProgress?: (percent: number) => void) => {
    const attempt = () => new Promise<{ status: number; text: string }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${BASE}/docs`);
      xhr.withCredentials = true;
      xhr.setRequestHeader('X-App-Mode', IS_PWA ? 'pwa' : 'browser');
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)));
      };
      xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
      xhr.onerror = () => reject(new ApiError('서버에 연결할 수 없어요', 0));
      xhr.onabort = () => reject(new ApiError('올리기를 멈췄어요', 0));
      xhr.send(form);
    });
    return attempt()
      .then(async (res) => {
        if (res.status === 401 && (await refreshSession()) === 'ok') return attempt();
        return res;
      })
      .then((res) => {
        const data = (() => { try { return JSON.parse(res.text); } catch { return {}; } })() as any;
        if (res.status >= 200 && res.status < 300) return data as { doc: DocItem };
        throw new ApiError(data.error || `HTTP ${res.status}`, res.status, undefined, data);
      });
  },
  /** 문서 파일을 직접 받는 곳(PDF 보기)이 401을 받았을 때 세션을 이어 붙인다. */
  refreshDocSession: async () => (await refreshSession()) === 'ok',

  // Media URLs
  // w: 640 | 1280 → 서버가 원본에서 파생본을 만들어 캐시해 돌려준다. 생략하면 기존 300px.
  // 오늘의 이동: 그날 찍은 곳을 시간순 '머문 곳'으로 (가족앱 전용)
  getMoves: (date: string) => request<MovesDay>(`/moves/${date}`),
  // 타임라인: 처음부터 지금까지 해·달별 큰 일
  getTravelLog: (id: number) => request<TravelLog>(`/travel-logs/${id}`),
  // 여행 사진: 떠난 날부터 순서대로
  getTravelMedia: (id: number, cursor?: string | null) =>
    request<{ items: MediaItem[]; nextCursor: string | null }>(`/media?trip=${id}&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),
  getTimeline: (scope: 'shared' | 'private' = 'shared') => request<Timeline>(`/timeline?scope=${scope}`),
  // 우리 이야기 지도: 공유 이야기 전체 또는 여행 하나의 이동 경로
  getStoryRoute: (tripId?: number) =>
    request<StoryRouteResponse>(tripId != null ? `/story-route?trip=${tripId}` : '/story-route'),
  getTravelLogModes: (tripId: number) =>
    request<{ items: TravelLogMode[] }>(`/travel-logs/${tripId}/modes`),
  saveTravelLogModes: (tripId: number, items: Omit<TravelLogMode, 'id'>[]) =>
    request<{ items: TravelLogMode[] }>(`/travel-logs/${tripId}/modes`, {
      method: 'PUT',
      body: JSON.stringify({ items }),
    }),
  getMilestones: () => request<{ met: string | null; wedding: string | null }>('/milestones'),
  thumbUrl: (id: number, v?: string, w?: 640 | 1280 | 2048) => {
    const q = new URLSearchParams({ cv: MEDIA_CV });
    if (v) q.set('v', v);
    if (w) q.set('w', String(w));
    return `${BASE}/media/${id}/thumb?${q}`;
  },
  // 한 줄 기록 (관리자 전용)
  getMediaNote: (mediaId: number) => request<NoteInfo>(`/notes/media/${mediaId}`),
  saveMediaNote: (mediaId: number, text: string, baseUpdatedAt?: string | null) =>
    request<NoteInfo>(`/notes/media/${mediaId}`, {
      method: 'PUT',
      body: JSON.stringify(baseUpdatedAt === undefined ? { text } : { text, baseUpdatedAt }),
    }),
  getDayNote: (date: string) => request<NoteInfo>(`/notes/day/${encodeURIComponent(date)}`),
  saveDayNote: (date: string, text: string, baseUpdatedAt?: string | null) =>
    request<NoteInfo>(`/notes/day/${encodeURIComponent(date)}`, {
      method: 'PUT',
      body: JSON.stringify(baseUpdatedAt === undefined ? { text } : { text, baseUpdatedAt }),
    }),
  getDayNotes: (dates: string[]) => {
    if (dates.length === 0) return Promise.resolve({ notes: {} as Record<string, NoteInfo> });
    return request<{ notes: Record<string, NoteInfo> }>(`/notes/days?dates=${encodeURIComponent(dates.join(','))}`);
  },
  getNoteHistory: (params: { kind: 'media'; id: number } | { kind: 'day'; date: string }) => {
    const qs = new URLSearchParams({ kind: params.kind });
    if (params.kind === 'media') qs.set('id', String(params.id));
    else qs.set('date', params.date);
    return request<{ items: NoteRevision[] }>(`/notes/history?${qs}`);
  },
  resolveNotePhotos: (keys: string[]) => {
    if (keys.length === 0) return Promise.resolve({ map: {} as Record<string, ResolvedNoteMedia | null> });
    return request<{ map: Record<string, ResolvedNoteMedia | null> }>('/notes/resolve', {
      method: 'POST',
      body: JSON.stringify({ keys }),
    });
  },
  getDayNotePhotos: (date: string) =>
    request<{ items: DayNotePhoto[] }>(`/notes/day/${encodeURIComponent(date)}/photos`),

  // 사진·영상 위치(장소) — 가족앱 전용
  // lite: 위치만 받는다(추천·같은 날 개수 없음). 뷰어가 사진을 넘길 때마다 부르는 쪽은 lite로 — 서버가 넓게 훑는 조회 3개를 건너뛴다.
  getMediaPlace: (mediaId: number, lite = false) => request<MediaPlaceInfo>(`/media/${mediaId}/place${lite ? '?lite=1' : ''}`),
  saveMediaPlace: (
    mediaId: number,
    data: { lat?: number | null; lng?: number | null; label?: string | null; applyToSameDay?: boolean },
  ) =>
    request<SaveMediaPlaceResult>(`/media/${mediaId}/place`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deleteMediaPlace: (mediaId: number) =>
    request<{ ok: boolean; deleted: boolean }>(`/media/${mediaId}/place`, { method: 'DELETE' }),
  searchPlaces: (q: string) =>
    request<{ items: PlaceSearchItem[] }>(`/places/search?q=${encodeURIComponent(q)}`),
  reversePlace: (lat: number, lng: number) =>
    request<{ autoName: string | null }>(
      `/places/reverse?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`,
    ),

  fileUrl: (id: number, v?: string) => `${BASE}/media/${id}/file?cv=${MEDIA_CV}${v ? `&v=${v}` : ''}`,
  hlsUrl: (id: number) => `${BASE}/media/${id}/hls/playlist.m3u8`,
  /** hls.js가 직접 받는 재생목록·조각이 401을 받았을 때 세션을 이어 붙인다. */
  refreshMediaSession: async () => (await refreshSession()) === 'ok',
  downloadUrl: (id: number) => `${BASE}/media/${id}/download`,
};

// ============================================================
// 이민 탭
// ============================================================

export type ImmVote = 'yes' | 'no';
export type ImmCommentKind = 'opinion' | 'question';
export type ImmItemStatus = 'todo' | 'done' | 'waiting';

export interface ImmPerson {
  id: number;
  name: string;
  profileImage: string | null;
}

export interface ImmSummary {
  people: ImmPerson[];
  pendingVotes: number;
  /** 하람이 하트 누른 설이 사진 (설이 응원 연출용) */
  cheerPhotoIds: number[];
}

export interface ImmPhoto {
  id: number;
  full: string;
  thumb: string;
  width: number | null;
  height: number | null;
}

export interface ImmAgenda {
  id: number;
  title: string;
  body: string;
  authorId: number;
  authorName: string;
  revision: number;
  revisedAt: string;
  confirmedAt: string | null;
  createdAt: string;
  opinionCount: number;
  questionCount: number;
  votes: Record<number, ImmVote>;
  photos: ImmPhoto[];
}

export interface ImmComment {
  id: number;
  kind: ImmCommentKind;
  body: string;
  authorId: number;
  authorName: string;
  createdAt: string;
  photos: ImmPhoto[];
}

export interface ImmItem {
  id: number;
  title: string;
  memo: string;
  dueDate: string | null;
  assigneeId: number | null;   // null = 둘 다
  status: ImmItemStatus;
  doneDate: string | null;
  creatorId: number;
  createdAt: string;
  updatedAt: string;
}

// ============================================================
// 가계부 (승하 전용)
// ============================================================

export interface LedgerEntry {
  id: number;
  spentAt: string;
  merchant: string;
  category: string;
  amount: number;
  amountCents: number;
  source: string;
  original: string | null;
  memo: string;
  /** 쓴 나라 — 기본 '싱가포르' */
  country: string;
  createdAt: string;
  updatedAt: string;
}

export interface LedgerCategorySummary {
  category: string;
  total: number;
  totalCents: number;
  count: number;
}

export interface LedgerDaySummary {
  date: string;
  total: number;
  totalCents: number;
  count: number;
}

export interface LedgerSummary {
  total: number;
  totalCents: number;
  count: number;
  byCategory: LedgerCategorySummary[];
  byDay: LedgerDaySummary[];
  firstDate: string | null;
  lastDate: string | null;
  recentSources?: string[];
}

export interface LedgerEntryInput {
  spentAt: string;
  merchant: string;
  category: string;
  amount: number;
  source?: string;
  original?: string | null;
  memo?: string;
  country?: string;
}

export interface LedgerUpload {
  id: number;
  uploaderId: number;
  mimeType: string;
  size: number;
  status: 'pending' | 'done' | 'error';
  extractedCount: number;
  insertedCount: number;
  skippedCount: number;
  memo: string;
  errorMessage: string | null;
  analyzedAt: string | null;
  createdAt: string;
}

// ============================================================
// 집밥 월드컵 (승하·하람 전용)
// ============================================================

export interface CookingItem { id: number; /** 찍은 날 YYYY-MM-DD */ date: string; addedBy: number }

export interface CookingData {
  items: CookingItem[];
  me: { state: CookState | null; rev: number };
  /** started: 월드컵을 하는 중이거나 끝냈다(1등을 뽑기 전에는 order가 비어 있다) */
  other: { name: string; order: number[]; started: boolean } | null;
  /** 두 사람 순위의 평균 순 */
  combined: number[];
  /** 내가 순위를 매길 사람인가. 아니면 요리한 사람이다 */
  judge: boolean;
  /** 요리한 사람 이름 */
  cook: string;
}

// ============================================================
// 집 구하기 (승하·하람 전용) — 자료 형식은 서버 housing/listings.json 그대로
// ============================================================

export interface HousingPlace {
  name: string;
  walkMin: number | null;
  transitMin: number | null;
}

export interface HousingShuttleLeg { stop: string; walkMin: number | null; route?: string | null }

export interface HousingListing {
  id: string;
  name: string;
  area: string;
  address: string;
  rank: Record<string, number | undefined>;
  rentSgd: number;
  negotiable?: boolean;
  priceNote?: string | null;
  sizeSqft?: number | null;
  sizeM2?: number | null;
  beds?: number | null;
  baths?: number | null;
  mrt?: string | null;
  walkMin?: number | null;
  commuteMin?: number | null;
  commuteMeasured?: boolean;
  built?: number | string | null;
  lease?: string | null;
  life?: {
    restaurants?: number | null;
    cafes?: number | null;
    shops?: number | null;
    nearbyWord?: string | null;
    hawker?: HousingPlace | null;
    mall?: HousingPlace | null;
    clinic?: HousingPlace | null;
  } | null;
  babyBedRoom?: string | null;
  stairs?: boolean | null;
  pool?: boolean | null;
  gym?: boolean | null;
  churchBus?: { stop: string; walkMin: number | null } | null;
  /** 출근 셔틀: 아침에 타는 정류장(board)과 저녁에 내리는 정류장(alight), 각각 걸어서 걸리는 분 */
  shuttle?: { board?: HousingShuttleLeg | null; alight?: HousingShuttleLeg | null } | null;
  onMarketDays?: number | null;
  priceChangeSgd?: number | null;
  url?: string | null;
  lat?: number | null;
  lng?: number | null;
  tags?: string[];
  oneLine?: string | null;
  photos?: { file: string; floorPlan: boolean }[];
}

export interface HousingRanking {
  key: string;
  title: string;
  desc: string;
}

export interface HousingPick {
  stars: { userId: number; name: string }[];
  memo: { text: string; updatedByName: string; updatedAt: string } | null;
}

export interface HousingGone {
  id: string;
  name: string | null;
  area: string | null;
  rentSgd: number | null;
  url: string | null;
  lastSeenAt: string | null;
}

export interface HousingData {
  available: boolean;
  updatedAt: string | null;
  fxKrwPerSgd?: number | null;
  rankings: HousingRanking[];
  listings: HousingListing[];
  picks: Record<string, HousingPick>;
  gone: HousingGone[];
}

export interface HousingViewingChapter {
  time: number;
  label: string;
}

export interface HousingViewingMedia {
  id: number;
  type: 'image' | 'video';
  width: number | null;
  height: number | null;
  duration: number | null;
  createdAt: string;
}

export interface HousingViewing {
  id: number;
  code: string;
  pgId: string;
  name: string;
  viewedAt: string;
  price: string;
  specs: string;
  memo: string;
  mediaIds: number[];
  media: HousingViewingMedia[];
  tourVideo: string;
  tourVideoReady: boolean;
  tourVideoSize: number;
  tourVideoVersion: number;
  tourPosterReady: boolean;
  tourChapters: HousingViewingChapter[];
  tourSummary: string;
  sortOrder: number;
  updatedByName: string | null;
  updatedAt: string;
}

// ============================================================
// 문서 (승하·하람 전용) — 개인공간(me)·공유공간(both)
// ============================================================

export type DocSpace = 'mine' | 'shared';

export interface DocItem {
  id: number;
  kind: 'file' | 'html';
  title: string;
  category: string;
  tags: string[];
  summary: string;
  docDate: string | null;
  origName: string;
  mime: string;
  size: number;
  pages: number | null;
  visibility: 'me' | 'both';
  space: DocSpace;
  mine: boolean;
  createdBy: number;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  v: string;
  preview: string | null;
  /** 폴더 자리('a/b', 맨 위는 '') */
  folder: string;
  /** 파일이 폴더 tree에 원래 이름으로 있는지(아니면 옛 저장소) */
  inTree: boolean;
  snippet?: string | null;
}

export interface DocFolder {
  name: string;
  path: string;
  files: number;
  size: number;
}

export interface DocTree {
  path: string;
  folders: DocFolder[];
  files: number;
  size: number;
}

export interface DocPatch {
  title?: string;
  category?: string;
  tags?: string[] | string;
  summary?: string;
  docDate?: string | null;
  visibility?: 'me' | 'both';
}

export interface MoveStop {
  lat: number;
  lng: number;
  label: string | null;
  from: string;
  to: string;
  count: number;
  by: number[];   // 이곳에서 찍은 사람(올린 사람) id — 둘 이상이면 함께 있었던 곳
  items: { id: number; type: string; v: string; at: string }[];
}
export interface TravelLog {
  id: number; scope: 'shared' | 'private'; title: string; place: string; startDate: string; endDate: string; total: number;
  cover: { id: number; v: string } | null;
  days: { date: string; count: number; places: string[] }[];
}
export interface TimelineItem {
  date: string; endDate?: string; kind: 'milestone' | 'trip' | 'event' | 'story' | 'busy'; tripId?: number; place?: string; title: string | null;
  count: number; scope: 'shared' | 'private'; cover: { id: number; v: string } | null;
}
export interface Timeline {
  total: number; first: string | null;
  years: { year: string; total: number; months: { ym: string; total: number; scope: 'shared' | 'private'; items: TimelineItem[] }[] }[];
}

export interface MovesDay {
  date: string;
  prevDate: string | null;
  nextDate: string | null;
  total: number;
  located: number;
  people: { id: number; name: string }[];
  stops: MoveStop[];
}

export type StoryMode = 'car' | 'plane' | 'train' | 'ship';

export interface StoryStopItem {
  id: number;
  type: string;
  v: string;
}

export interface StoryStop {
  lat: number;
  lng: number;
  label: string;
  from: string;
  to: string;
  count: number;
  items: StoryStopItem[];
  role?: 'home' | 'pickup' | 'dropoff' | 'transit'; // 사진 없는 자리: 집·데리러 감·데려다줌·공항
  who?: number[]; // 이 자리를 떠날 때 함께 타고 있는 사람 id
  activity?: string; // 그 자리에서 한 일(지도에서 따로 연출: 'parasail')
}

export interface StoryLeg {
  from: number;
  to: number;
  mode: StoryMode;
}

export interface StoryChapter {
  key: string;
  kind: 'day' | 'trip';
  tripId?: number;
  date: string;
  endDate: string;
  title: string;
  place: string;
  count: number;
  overseas: boolean;
  stops: StoryStop[];
  legs: StoryLeg[];
}

export interface StoryRouteResponse {
  chapters: StoryChapter[];
  birthDate?: string; // 설이가 태어난 날(전체 이야기만)
  people?: { id: number; name: string; image: string | null }[]; // 타고 내리는 두 사람
  car?: { plate: string }; // 우리 차 번호판(NAS 자료에만 있다)
}

export interface TravelLogMode {
  id?: number;
  fromAt: string;
  toAt: string;
  mode: StoryMode;
  lat?: number | null;
  lng?: number | null;
  label?: string | null;
}

// 마트 분석 (승하·하람 공용)
export interface MartSummary {
  pendingCount: number;
  receiptCount: number;
  itemCount: number;
  storeCount: number;
}

export interface MartReceipt {
  id: number;
  uploaderId: number;
  mimeType: string;
  size: number;
  status: 'pending' | 'done' | 'error';
  storeName: string | null;
  branch?: string | null;
  address?: string | null;
  paymentMethod?: string | null;
  purchasedAt: string | null;
  totalCents: number | null;
  memo: string;
  errorMessage: string | null;
  analyzedAt: string | null;
  createdAt: string;
  itemCount: number;
}

export interface MartItem {
  id: number;
  receiptId: number;
  itemName: string;
  rawName: string;
  category: string;
  storeName: string;
  branch?: string | null;
  purchasedAt: string;
  priceCents: number;
  quantity: number;
  unitQty: number | null;
  unitType: string | null;
  unitLabel: string | null;
  unitPriceCents: number | null;
  memo: string;
  createdAt: string;
}

export interface MartCompareStore {
  storeName: string;
  branch?: string | null;
  displayName?: string;
  latestPriceCents: number;
  minPriceCents: number;
  latestDate: string;
  unitLabel: string | null;
  latestUnitPriceCents: number | null;
  minUnitPriceCents: number | null;
  count: number;
}

export interface MartCompareItem {
  itemName: string;
  category: string;
  count: number;
  minPriceCents: number;
  minStore: string;
  latestPriceCents: number;
  latestStore: string;
  latestDate: string;
  unitLabel: string | null;
  minUnitPriceCents: number | null;
  minUnitStore: string | null;
  stores: MartCompareStore[];
  history: {
    id: number;
    receiptId: number;
    rawName: string;
    storeName: string;
    purchasedAt: string;
    priceCents: number;
    quantity: number;
    unitQty: number | null;
    unitType: string | null;
    unitLabel: string | null;
    unitPriceCents: number | null;
  }[];
}

// 킹 (승하 전용)
export interface KingRecording {
  id: number;
  userId: number;
  mimeType: string;
  size: number;
  durationSec: number | null;
  recordedAt: string;
  lat: number | null;
  lng: number | null;
  placeName: string | null;
  transcript: string | null;
  transcriptStatus: 'pending' | 'done' | 'error';
  memo: string;
  createdAt: string;
}

export interface KingAlert {
  id: number;
  userId: number;
  userName: string | null;
  targets: number;
  sent: number;
  createdAt: string;
}

// 땅콩 기분 (승하·하람 공용)
export type MoodKey = 'kingkong' | 'pout' | 'gloomy' | 'happy' | 'excited';

export interface MoodLog {
  id: number;
  userId: number;
  userName?: string | null;
  mood: MoodKey;
  recordedAt: string;
  lat: number | null;
  lng: number | null;
  placeName: string | null;
  memo: string;
  createdAt: string;
}

export interface MoodSummary {
  todayCount: number;
  latest: MoodLog | null;
  recentCounts: Record<MoodKey, number>;
}

export type NamkongCardKey =
  | 'apology' | 'heart' | 'spine' | 'bow'
  | 'bored' | 'lookup' | 'massage' | 'lost';

export interface NamkongCard {
  id: number;
  senderId: number;
  targetId: number;
  cardKey: NamkongCardKey;
  message: string;
  withSong?: boolean;
  songWho?: 'namkong' | 'ddangkong';
  status: 'pending' | 'seen';
  createdAt: string;
  seenAt: string | null;
}
