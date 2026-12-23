// 스토리맵 3D 모형 통합 진입점 (공유 규약 준수)
// - 모든 모형은 크기 1(가장 긴 변), 바닥 y=0, 앞 -Z.
// - 텍스처 파일 없이 Three.js 지오메트리·정점 색·aRM 속성으로 1~2 드로콜 병합.

import * as THREE from 'three';
import { bakeRawToGeos, instantiateBaked, type BakedGeos } from './kit';
import { createParasail } from './parasail';
import { createVehicle, setCarPlate, type VehicleKind, type VehicleModel } from './vehicles';
import {
  buildBanpoBridge,
  buildBuilding63,
  buildEverland,
  buildGwanggyoLake,
  buildGyeongbokgung,
  buildHwahongmun,
  buildIncheonAirport,
  buildLotteWorldTower,
  buildNSeoulTower,
  buildPajuBookcity,
  buildParadiseCity,
  buildSeoulBotanic,
  buildYeouido,
} from './landmarksKorea1';
import {
  buildCheomseongdae,
  buildDaewangamBridge,
  buildGangneungLighthouse,
  buildGwanganBridge,
  buildHaeundaeTowers,
  buildHahoeVillage,
  buildJejuHallasan,
  buildMungyeongSaejae,
  buildNurimaru,
  buildSamcheokBeach,
  buildSokchoSeorak,
  buildSoyangDam,
  buildYeosuCherry,
} from './landmarksKorea2';
import {
  buildAlhambra,
  buildBlueMosque,
  buildBurjKhalifa,
  buildDubrovnikWalls,
  buildGalataTower,
  buildGrossmunster,
  buildJungfrauStation,
  buildKapellbrucke,
  buildMadridPalace,
  buildMezquita,
  buildPlazaEspana,
  buildPlitviceFalls,
  buildPuenteNuevo,
  buildSagradaFamilia,
  buildZagrebCathedral,
} from './landmarksEuropeME';
import {
  buildBieiHills,
  buildCrystalMosque,
  buildFuranoSnowTree,
  buildHongkongIfc,
  buildHongkongWheel,
  buildKkMosque,
  buildNoboribetsu,
  buildOrientalPearl,
  buildOtaruCanal,
  buildPetronasTowers,
  buildPingAn,
  buildRedangBeach,
  buildSapporoClockTower,
  buildSapporoTvTower,
  buildShanghaiTower,
  buildVictoriaPeak,
} from './landmarksAsia';
import {
  buildHomeBuilding,
  createBroadleafTree,
  createCityBlock,
  createCloud,
  createConiferTree,
  createPalmTree,
  createPin,
  createTree,
  type PinModel,
  type PropAsset,
  type TreeKind,
} from './props';

// ============================================================================
// 공유 규약: 탈것·명소·공용 부품 타입 및 팩토리 내보내기
// ============================================================================

export {
  createVehicle,
  createParasail,
  setCarPlate,
  type VehicleKind,
  type VehicleModel,
  createCityBlock,
  createTree,
  createConiferTree,
  createBroadleafTree,
  createPalmTree,
  createCloud,
  createPin,
  type TreeKind,
  type PropAsset,
  type PinModel,
};

export interface LandmarkDef {
  id: string;
  name: string;
  lat: number;
  lng: number;
  kind: string;
  /** 화면에서 보일 과장된 높이의 기준(km) */
  heightKm: number;
}

/** 누구나 아는 공개 명소 좌표 목록 (57종 고유 3D 모형 + 동해안 등대 2곳 배치 = 총 58곳) */
export const LANDMARKS: LandmarkDef[] = [
  // 서울·수도권 (13)
  { id: 'n-seoul-tower', name: 'N서울타워', lat: 37.5512, lng: 126.9882, kind: 'n_seoul_tower', heightKm: 0.78 },
  { id: 'gyeongbokgung', name: '경복궁 근정전', lat: 37.5788, lng: 126.9770, kind: 'gyeongbokgung', heightKm: 0.48 },
  { id: 'lotte-world-tower', name: '롯데월드타워', lat: 37.5125, lng: 127.1025, kind: 'lotte_world_tower', heightKm: 1.15 },
  { id: 'building-63', name: '63빌딩', lat: 37.5194, lng: 126.9403, kind: 'building_63', heightKm: 0.72 },
  { id: 'banpo-bridge', name: '반포대교', lat: 37.5152, lng: 126.9960, kind: 'banpo_bridge', heightKm: 0.36 },
  { id: 'yeouido', name: '여의도', lat: 37.5256, lng: 126.9269, kind: 'yeouido', heightKm: 0.64 },
  { id: 'hwahongmun', name: '수원화성 화홍문', lat: 37.2872, lng: 127.0177, kind: 'hwahongmun', heightKm: 0.44 },
  { id: 'gwanggyo-lake', name: '광교호수공원', lat: 37.2830, lng: 127.0650, kind: 'gwanggyo_lake', heightKm: 0.56 },
  { id: 'everland', name: '에버랜드', lat: 37.2939, lng: 127.2025, kind: 'everland', heightKm: 0.56 },
  { id: 'seoul-botanic', name: '서울식물원 온실', lat: 37.5694, lng: 126.8351, kind: 'seoul_botanic', heightKm: 0.42 },
  { id: 'incheon-airport', name: '인천국제공항', lat: 37.4602, lng: 126.4407, kind: 'incheon_airport', heightKm: 0.52 },
  { id: 'paradise-city', name: '파라다이스시티', lat: 37.4372, lng: 126.4573, kind: 'paradise_city', heightKm: 0.46 },
  { id: 'paju-bookcity', name: '파주출판도시', lat: 37.7105, lng: 126.6873, kind: 'paju_bookcity', heightKm: 0.42 },

  // 강원·영남·호남·제주 (14)
  { id: 'soyang-dam', name: '소양강댐', lat: 37.9458, lng: 127.8124, kind: 'soyang_dam', heightKm: 0.46 },
  { id: 'sokcho-seorak', name: '속초 설악산·대관람차', lat: 38.1904, lng: 128.6033, kind: 'sokcho_seorak', heightKm: 0.54 },
  { id: 'gangneung-lighthouse', name: '강릉 등대', lat: 37.7736, lng: 128.9476, kind: 'gangneung_lighthouse', heightKm: 0.46 },
  { id: 'donghae-lighthouse', name: '동해 묵호등대', lat: 37.5547, lng: 129.1187, kind: 'gangneung_lighthouse', heightKm: 0.46 },
  { id: 'samcheok-beach', name: '삼척 해변', lat: 37.4706, lng: 129.1694, kind: 'samcheok_beach', heightKm: 0.38 },
  { id: 'gwangan-bridge', name: '부산 광안대교', lat: 35.1475, lng: 129.1303, kind: 'gwangan_bridge', heightKm: 0.52 },
  { id: 'haeundae-towers', name: '해운대 고층', lat: 35.1601, lng: 129.1688, kind: 'haeundae_towers', heightKm: 0.76 },
  { id: 'nurimaru', name: '동백섬 누리마루', lat: 35.1520, lng: 129.1516, kind: 'nurimaru', heightKm: 0.40 },
  { id: 'daewangam-bridge', name: '울산 대왕암 출렁다리', lat: 35.4932, lng: 129.4426, kind: 'daewangam_bridge', heightKm: 0.42 },
  { id: 'cheomseongdae', name: '경주 첨성대', lat: 35.8347, lng: 129.2190, kind: 'cheomseongdae', heightKm: 0.44 },
  { id: 'hahoe-village', name: '안동 하회마을', lat: 36.5391, lng: 128.5180, kind: 'hahoe_village', heightKm: 0.40 },
  { id: 'mungyeong-saejae', name: '문경새재 관문', lat: 36.7623, lng: 128.0757, kind: 'mungyeong_saejae', heightKm: 0.46 },
  { id: 'yeosu-cherry', name: '여수·남도 벚꽃길', lat: 34.7393, lng: 127.7438, kind: 'yeosu_cherry', heightKm: 0.42 },
  { id: 'jeju-hallasan', name: '제주 한라산 돌하르방', lat: 33.3617, lng: 126.5292, kind: 'jeju_hallasan', heightKm: 0.58 },

  // 중동·유럽 (15)
  { id: 'burj-khalifa', name: '두바이 부르즈 할리파', lat: 25.1972, lng: 55.2744, kind: 'burj_khalifa', heightKm: 1.35 },
  { id: 'dubrovnik-walls', name: '두브로브니크 성벽', lat: 42.6407, lng: 18.1083, kind: 'dubrovnik_walls', heightKm: 0.46 },
  { id: 'plitvice-falls', name: '플리트비체 폭포', lat: 44.8654, lng: 15.5820, kind: 'plitvice_falls', heightKm: 0.46 },
  { id: 'zagreb-cathedral', name: '자그레브 대성당', lat: 45.8145, lng: 15.9797, kind: 'zagreb_cathedral', heightKm: 0.64 },
  { id: 'grossmunster', name: '취리히 그로스뮌스터', lat: 47.3701, lng: 8.5441, kind: 'grossmunster', heightKm: 0.58 },
  { id: 'kapellbrucke', name: '루체른 카펠교', lat: 47.0516, lng: 8.3075, kind: 'kapellbrucke', heightKm: 0.44 },
  { id: 'jungfrau-station', name: '융프라우 산악열차 역', lat: 46.5475, lng: 7.9852, kind: 'jungfrau_station', heightKm: 0.66 },
  { id: 'blue-mosque', name: '이스탄불 블루모스크', lat: 41.0054, lng: 28.9768, kind: 'blue_mosque', heightKm: 0.60 },
  { id: 'galata-tower', name: '이스탄불 갈라타탑', lat: 41.0256, lng: 28.9741, kind: 'galata_tower', heightKm: 0.58 },
  { id: 'sagrada-familia', name: '사그라다 파밀리아', lat: 41.4036, lng: 2.1744, kind: 'sagrada_familia', heightKm: 0.78 },
  { id: 'plaza-espana', name: '세비야 스페인광장', lat: 37.3772, lng: -5.9869, kind: 'plaza_espana', heightKm: 0.48 },
  { id: 'puente-nuevo', name: '론다 누에보 다리', lat: 36.7406, lng: -5.1659, kind: 'puente_nuevo', heightKm: 0.56 },
  { id: 'alhambra', name: '그라나다 알람브라', lat: 37.1761, lng: -3.5881, kind: 'alhambra', heightKm: 0.52 },
  { id: 'mezquita', name: '코르도바 메스키타', lat: 37.8789, lng: -4.7794, kind: 'mezquita', heightKm: 0.50 },
  { id: 'madrid-palace', name: '마드리드 왕궁', lat: 40.4180, lng: -3.7143, kind: 'madrid_palace', heightKm: 0.48 },

  // 중국·홍콩·동남아·일본 (16)
  { id: 'oriental-pearl', name: '상하이 동방명주', lat: 31.2397, lng: 121.4998, kind: 'oriental_pearl', heightKm: 0.88 },
  { id: 'shanghai-tower', name: '상하이타워', lat: 31.2335, lng: 121.5057, kind: 'shanghai_tower', heightKm: 1.18 },
  { id: 'hongkong-ifc', name: '홍콩 IFC', lat: 22.2855, lng: 114.1583, kind: 'hongkong_ifc', heightKm: 0.90 },
  { id: 'hongkong-wheel', name: '홍콩 대관람차', lat: 22.2852, lng: 114.1618, kind: 'hongkong_wheel', heightKm: 0.48 },
  { id: 'victoria-peak', name: '홍콩 빅토리아피크', lat: 22.2711, lng: 114.1498, kind: 'victoria_peak', heightKm: 0.56 },
  { id: 'ping-an', name: '선전 핑안금융센터', lat: 22.5333, lng: 114.0558, kind: 'ping_an', heightKm: 1.10 },
  { id: 'petronas-towers', name: '페트로나스 트윈타워', lat: 3.1579, lng: 101.7116, kind: 'petronas_towers', heightKm: 0.96 },
  { id: 'crystal-mosque', name: '크리스털 모스크', lat: 5.3227, lng: 103.1205, kind: 'crystal_mosque', heightKm: 0.52 },
  { id: 'redang-beach', name: '르당 섬 해변 방갈로', lat: 5.7844, lng: 103.0067, kind: 'redang_beach', heightKm: 0.38 },
  { id: 'kk-mosque', name: '코타키나발루 모스크', lat: 5.9958, lng: 116.1076, kind: 'kk_mosque', heightKm: 0.52 },
  { id: 'sapporo-tv-tower', name: '삿포로 TV타워', lat: 43.0611, lng: 141.3564, kind: 'sapporo_tv_tower', heightKm: 0.56 },
  { id: 'sapporo-clock-tower', name: '삿포로 시계탑', lat: 43.0626, lng: 141.3536, kind: 'sapporo_clock_tower', heightKm: 0.42 },
  { id: 'otaru-canal', name: '오타루 운하 창고', lat: 43.1995, lng: 141.0017, kind: 'otaru_canal', heightKm: 0.42 },
  { id: 'noboribetsu', name: '노보리베츠 온천', lat: 42.4981, lng: 141.1483, kind: 'noboribetsu', heightKm: 0.44 },
  { id: 'furano-snow-tree', name: '후라노 눈 덮인 나무', lat: 43.3421, lng: 142.3832, kind: 'furano_snow_tree', heightKm: 0.42 },
  { id: 'biei-hills', name: '비에이 언덕·청의 호수', lat: 43.5861, lng: 142.4660, kind: 'biei_hills', heightKm: 0.44 },
];

const LANDMARK_BUILDERS: Record<string, () => THREE.Group> = {
  home: buildHomeBuilding,
  n_seoul_tower: buildNSeoulTower,
  gyeongbokgung: buildGyeongbokgung,
  lotte_world_tower: buildLotteWorldTower,
  building_63: buildBuilding63,
  banpo_bridge: buildBanpoBridge,
  yeouido: buildYeouido,
  hwahongmun: buildHwahongmun,
  gwanggyo_lake: buildGwanggyoLake,
  everland: buildEverland,
  seoul_botanic: buildSeoulBotanic,
  incheon_airport: buildIncheonAirport,
  paradise_city: buildParadiseCity,
  paju_bookcity: buildPajuBookcity,

  soyang_dam: buildSoyangDam,
  sokcho_seorak: buildSokchoSeorak,
  gangneung_lighthouse: buildGangneungLighthouse,
  samcheok_beach: buildSamcheokBeach,
  gwangan_bridge: buildGwanganBridge,
  haeundae_towers: buildHaeundaeTowers,
  nurimaru: buildNurimaru,
  daewangam_bridge: buildDaewangamBridge,
  cheomseongdae: buildCheomseongdae,
  hahoe_village: buildHahoeVillage,
  mungyeong_saejae: buildMungyeongSaejae,
  yeosu_cherry: buildYeosuCherry,
  jeju_hallasan: buildJejuHallasan,

  burj_khalifa: buildBurjKhalifa,
  dubrovnik_walls: buildDubrovnikWalls,
  plitvice_falls: buildPlitviceFalls,
  zagreb_cathedral: buildZagrebCathedral,
  grossmunster: buildGrossmunster,
  kapellbrucke: buildKapellbrucke,
  jungfrau_station: buildJungfrauStation,
  blue_mosque: buildBlueMosque,
  galata_tower: buildGalataTower,
  sagrada_familia: buildSagradaFamilia,
  plaza_espana: buildPlazaEspana,
  puente_nuevo: buildPuenteNuevo,
  alhambra: buildAlhambra,
  mezquita: buildMezquita,
  madrid_palace: buildMadridPalace,

  oriental_pearl: buildOrientalPearl,
  shanghai_tower: buildShanghaiTower,
  hongkong_ifc: buildHongkongIfc,
  hongkong_wheel: buildHongkongWheel,
  victoria_peak: buildVictoriaPeak,
  ping_an: buildPingAn,
  petronas_towers: buildPetronasTowers,
  crystal_mosque: buildCrystalMosque,
  redang_beach: buildRedangBeach,
  kk_mosque: buildKkMosque,
  sapporo_tv_tower: buildSapporoTvTower,
  sapporo_clock_tower: buildSapporoClockTower,
  otaru_canal: buildOtaruCanal,
  noboribetsu: buildNoboribetsu,
  furano_snow_tree: buildFuranoSnowTree,
  biei_hills: buildBieiHills,
};

/** 구워진 명소 지오메트리 캐시 (같은 명소를 여러 번 생성해도 재계산하지 않는다) */
const landmarkCache = new Map<string, BakedGeos>();

/**
 * 지정한 kind의 3D 명소 모형을 생성한다.
 * 크기 1(가장 긴 변), 바닥 y=0, 앞 -Z, 1~2 드로콜.
 */
export function createLandmark(kind: string): { group: THREE.Group; dispose(): void } {
  let baked = landmarkCache.get(kind);
  if (!baked) {
    const builder = LANDMARK_BUILDERS[kind] ?? buildNSeoulTower;
    const raw = builder();
    baked = bakeRawToGeos(raw, {
      normalizeSize: 1.0,
      alignBottomY: true,
      centerXZ: true,
      aoHeight: 0.24,
      aoStrength: 0.24,
      defaultCrease: 0.58,
    });
    landmarkCache.set(kind, baked);
  }
  const inst = instantiateBaked(baked);
  inst.group.userData.kind = kind;
  return inst;
}
