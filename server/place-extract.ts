import fs from 'fs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import exifr from 'exifr';

const execFileAsync = promisify(execFile);

export interface Coords {
  lat: number;
  lng: number;
}

/** EXIF·영상 메타데이터에서 읽은 좌표 유효성 검사 (Null Island 0,0 포함 비정상 값 제외) */
export function isValidExifCoords(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  return true;
}

/**
 * ISO 6709 문자열 파싱.
 * 예: "+37.4386+127.1378/", "+01.3119+103.7933+015.230/", "-33.8688+151.2093CRSWGS_84/"
 */
export function parseIso6709Location(raw: unknown): Coords | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;

  const iso = s.match(
    /^([+-]\d{1,2}(?:\.\d+)?)([+-]\d{1,3}(?:\.\d+)?)(?:[+-]\d+(?:\.\d+)?)?(?:CRS[^/\s]+)?\/?$/i,
  );
  if (iso) {
    const lat = Number(iso[1]);
    const lng = Number(iso[2]);
    if (isValidExifCoords(lat, lng)) return { lat, lng };
    return null;
  }

  // 드문 폴백: "37.4386, 127.1378" 또는 "37.4386 127.1378"
  const pair = s.match(/^([+-]?\d{1,2}(?:\.\d+)?)[,\s]+([+-]?\d{1,3}(?:\.\d+)?)$/);
  if (pair) {
    const lat = Number(pair[1]);
    const lng = Number(pair[2]);
    if (isValidExifCoords(lat, lng)) return { lat, lng };
  }

  return null;
}

function isLocationTagKey(key: string): boolean {
  const k = key.toLowerCase();
  if (k === 'location' || k.startsWith('location-')) return true;
  if (k === 'com.apple.quicktime.location.iso6709') return true;
  if (k === 'xyz' || k === '©xyz') return true;
  return false;
}

function extractFromTags(tags: Record<string, unknown> | undefined | null): Coords | null {
  if (!tags || typeof tags !== 'object') return null;
  for (const [key, val] of Object.entries(tags)) {
    if (!isLocationTagKey(key)) continue;
    const coords = parseIso6709Location(val);
    if (coords) return coords;
  }
  return null;
}

/** ffprobe JSON 출력에서 위치 태그(format.tags, streams[].tags) 추출 */
export function extractCoordsFromFfprobeJson(probe: any): Coords | null {
  if (!probe || typeof probe !== 'object') return null;
  const fromFormat = extractFromTags(probe.format?.tags);
  if (fromFormat) return fromFormat;
  if (Array.isArray(probe.streams)) {
    for (const s of probe.streams) {
      const fromStream = extractFromTags(s?.tags);
      if (fromStream) return fromStream;
    }
  }
  return null;
}

/** 사진(JPEG/HEIC/PNG/WebP/TIFF 등)에서 EXIF GPS 좌표 읽기 */
export async function extractImageGps(filePath: string): Promise<Coords | null> {
  try {
    if (!fs.existsSync(filePath)) return null;
    const gps = await exifr.gps(filePath);
    if (gps && isValidExifCoords(gps.latitude, gps.longitude)) {
      return { lat: gps.latitude, lng: gps.longitude };
    }
    return null;
  } catch {
    return null;
  }
}

/** 영상에서 ffprobe 위치 태그 읽기 */
export async function extractVideoGps(filePath: string): Promise<Coords | null> {
  try {
    if (!fs.existsSync(filePath)) return null;
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { timeout: 15_000, maxBuffer: 4 * 1024 * 1024 },
    );
    const probe = JSON.parse(stdout);
    return extractCoordsFromFfprobeJson(probe);
  } catch {
    return null;
  }
}

export async function extractMediaGps(filePath: string, type: string): Promise<Coords | null> {
  if (type === 'video') return extractVideoGps(filePath);
  return extractImageGps(filePath);
}
