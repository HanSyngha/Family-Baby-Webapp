import * as THREE from 'three';
import type { SolarConfig } from './types';

/**
 * Singapore Keppel Bay (1.266°N, 103.814°E, UTC+8) Solar Path Physics.
 * Computes solar altitude, compass azimuth, scene directional vector,
 * indoor floor penetration depth, glare index, thermal heat gain (W/m²),
 * and ArchViz-calibrated daylight/golden-hour/evening lighting parameters.
 * Note: Singapore solar noon occurs around ~13:05 SGT because UTC+8 is ~16° east of 103.8°E.
 */

export interface SolarFrameState {
  hour: number;
  timeText: string;
  altitudeDeg: number;
  azimuthDeg: number;
  /** Direction vector FROM origin TOWARD the sun in Three.js world space */
  sunDir: THREE.Vector3;
  /** Warmth-adjusted direct sun color */
  sunColor: THREE.Color;
  /** Sky/ambient tint */
  skyColor: THREE.Color;
  /** Direct sun light intensity (0..4.5) */
  sunIntensity: number;
  /** Ambient/hemisphere fill intensity */
  ambientIntensity: number;
  /** How directly the sun hits the main facade (0..1) */
  facadeIncidence: number;
  /** Effective indoor sun penetration depth from window wall in meters */
  penetrationMeters: number;
  /** Effective glare score (0..100), attenuated by curtain/blind closure */
  glareIndex: number;
  /** Estimated indoor solar heat gain near window (W/m²) */
  heatGainWm2: number;
  /** Estimated indoor peak lux near window */
  indoorLux: number;
  /** Human-readable solar state tag */
  statusLabel: string;
  statusTone: 'calm' | 'bright' | 'intense' | 'night';
}

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const LAT_RAD = 1.266 * DEG;
// Early January (viewing date ~Jan 2) solar declination blended with tropical annual average
// to accurately reflect viewing sun while clearly demonstrating NW/SW afternoon exposure.
const DECLINATION_RAD = -11.5 * DEG;
const SOLAR_NOON_SGT = 13.08; // 13:05 SGT in Singapore

export function formatHour(hour: number): string {
  const clamped = Math.max(0, Math.min(23.99, hour));
  const h = Math.floor(clamped);
  const m = Math.round((clamped - h) * 60);
  const hh = m === 60 ? h + 1 : h;
  const mm = m === 60 ? 0 : m;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function computeSolarState(
  hour: number,
  solar: SolarConfig,
  /** 0 = all curtains/blinds fully open, 1 = all closed */
  shadingFactor: number,
): SolarFrameState {
  const hAngleRad = (hour - SOLAR_NOON_SGT) * 15 * DEG;

  // Solar altitude (elevation)
  const sinAlt =
    Math.sin(LAT_RAD) * Math.sin(DECLINATION_RAD) +
    Math.cos(LAT_RAD) * Math.cos(DECLINATION_RAD) * Math.cos(hAngleRad);
  const altRad = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
  const altitudeDeg = altRad * RAD;

  // Solar compass azimuth (0=N, 90=E, 180=S, 270=W)
  const cosAlt = Math.max(0.001, Math.cos(altRad));
  const cosAz = (Math.sin(DECLINATION_RAD) - Math.sin(altRad) * Math.sin(LAT_RAD)) / (cosAlt * Math.cos(LAT_RAD));
  let azDeg = Math.acos(Math.max(-1, Math.min(1, cosAz))) * RAD;
  if (hAngleRad > 0) azDeg = 360 - azDeg; // afternoon -> West (180..360)

  // Convert compass azimuth to Three.js world space:
  // World -Z = planNorthDeg in compass degrees.
  const relRad = (azDeg - solar.planNorthDeg) * DEG;
  const horiz = Math.cos(Math.max(0.06, altRad));
  const sunDir = new THREE.Vector3(
    Math.sin(relRad) * horiz,
    Math.max(0.06, Math.sin(altRad)),
    -Math.cos(relRad) * horiz,
  ).normalize();

  const daylight = THREE.MathUtils.smoothstep(altitudeDeg, -1, 14);
  const goldenHour = 1 - THREE.MathUtils.smoothstep(altitudeDeg, 6, 36);
  const deepDusk = 1 - THREE.MathUtils.smoothstep(altitudeDeg, -2, 12);
  const isAfternoon = hour >= 13.5 && hour <= 19.2;

  // Angle between sun azimuth and facade facing azimuth
  const diff = Math.abs(((azDeg - solar.facingAzimuthDeg + 540) % 360) - 180);
  const rawCos = Math.cos(diff * DEG);
  const facadeIncidence = altitudeDeg > 2 ? Math.max(0, rawCos) : 0;

  // Effective transmittance through curtains/blinds (drapery blocks ~76% direct solar energy)
  const transmittance = 1 - Math.max(0, Math.min(1, shadingFactor)) * 0.76;

  // Floor penetration depth from 2.65m window head height: d = 2.65 / tan(alt) * cos(diff)
  const tanAlt = Math.max(0.18, Math.tan(Math.max(6, altitudeDeg) * DEG));
  const penetrationMeters =
    facadeIncidence > 0.05
      ? Math.min(6.8, (2.65 / tanAlt) * facadeIncidence * (0.25 + 0.75 * transmittance))
      : 0;

  // Direct solar heat gain W/m²
  const altFactor = Math.sin(Math.max(0, altRad));
  const afternoonBoost = hour >= 13.0 && hour <= 18.0 ? 1.18 : 1.0;
  const heatGainWm2 = Math.round(
    solar.peakHeatWm2 *
      facadeIncidence *
      Math.pow(Math.max(0, altFactor), 0.35) *
      afternoonBoost *
      transmittance,
  );

  // Glare index 0..100
  const lowAngleGlare = altitudeDeg > 4 && altitudeDeg < 58 ? 1.28 : 0.85;
  const glareIndex = Math.round(
    Math.min(
      100,
      facadeIncidence * daylight * solar.glareSeverity * lowAngleGlare * afternoonBoost * transmittance * 88,
    ),
  );

  // Estimated indoor lux near glazing
  const indoorLux = Math.round(
    220 + daylight * 420 + facadeIncidence * daylight * 3800 * solar.glareSeverity * transmittance,
  );

  // ArchViz-calibrated solar color temperature:
  // Midday: crisp luminous warm-white architectural sun (never sterile grey-blue)
  // Afternoon NW/W: rich golden-white shafts (5200K -> 3600K)
  // Dusk: warm luxury amber-peach transition
  const goldenBias = isAfternoon ? goldenHour * 1.05 : goldenHour * 0.85;
  const sunColor = new THREE.Color().setRGB(
    1.0,
    THREE.MathUtils.lerp(0.97, 0.79, Math.min(1, goldenBias)),
    THREE.MathUtils.lerp(0.92, 0.56, Math.min(1, goldenBias)),
  );

  // Bright airy daylight sky fill -> warm golden twilight -> cozy luxury warm-white evening ambience
  const daySky = new THREE.Color().setRGB(0.88, 0.94, 1.0);
  const duskSky = new THREE.Color().setRGB(0.99, 0.86, 0.73);
  const nightWarm = new THREE.Color().setRGB(0.95, 0.84, 0.71);
  const skyColor = daySky
    .clone()
    .lerp(duskSky, goldenHour * 0.58)
    .lerp(nightWarm, deepDusk * 0.85);

  // Punchy natural direct sunlight shafts + bright architectural interior bounce (zero muddy dark grey!)
  const westShaftBoost = isAfternoon && facadeIncidence > 0.25 ? 1.12 : 1.0;
  const rawSunIntensity =
    daylight *
    (1.6 + facadeIncidence * 2.35 * solar.glareSeverity * westShaftBoost) *
    (0.36 + 0.64 * transmittance);
  const sunIntensity = Math.min(4.4, rawSunIntensity);

  // High luminous ambient bounce in daylight (~1.38 open, ~1.22 shaded), transitioning cleanly to cozy ~0.58 evening
  const ambientIntensity =
    THREE.MathUtils.lerp(0.58, 0.78, daylight) + daylight * 0.62 * (0.76 + 0.24 * transmittance);

  let statusLabel = '간접 채광 · 쾌적';
  let statusTone: SolarFrameState['statusTone'] = 'calm';
  if (altitudeDeg <= 1) {
    statusLabel = '일몰 · 실내 조명';
    statusTone = 'night';
  } else if (glareIndex >= 68 || heatGainWm2 >= 420) {
    statusLabel = shadingFactor > 0.5 ? '강한 직사광 (커튼 차광 중)' : '강렬한 직사광 · 눈부심 주의';
    statusTone = shadingFactor > 0.5 ? 'bright' : 'intense';
  } else if (glareIndex >= 35 || facadeIncidence >= 0.42) {
    statusLabel = '직사광 유입 · 밝음';
    statusTone = 'bright';
  }

  return {
    hour,
    timeText: formatHour(hour),
    altitudeDeg: Math.round(altitudeDeg * 10) / 10,
    azimuthDeg: Math.round(azDeg),
    sunDir,
    sunColor,
    skyColor,
    sunIntensity,
    ambientIntensity,
    facadeIncidence,
    penetrationMeters: Math.round(penetrationMeters * 10) / 10,
    glareIndex,
    heatGainWm2,
    indoorLux,
    statusLabel,
    statusTone,
  };
}
