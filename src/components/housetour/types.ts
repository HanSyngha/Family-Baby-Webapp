// Generic 3D Architectural House Tour data schema (public-repo safe — actual property data lives on NAS)

export type PriceMode = 'negotiable' | 'starting_from' | 'fixed';

export type FloorMaterialKey =
  | 'marble_beige'
  | 'marble_white'
  | 'parquet_honey'
  | 'oak_light'
  | 'granite_black'
  | 'travertine_beige'
  | 'deck_dark'
  | 'tile_kitchen_cream'
  | 'tile_grey_matte';

export type WallMaterialKey =
  | 'plaster_white'
  | 'plaster_warm'
  | 'venetian_taupe'
  | 'tile_subway_white'
  | 'travertine_beige'
  | 'travertine_fluted_brown'
  | 'marble_white_bath'
  | 'concrete_shelter';

export type ExteriorBackdropKey =
  | 'lagoon_blocks'
  | 'pool_palms'
  | 'reflections_courtyard'
  | 'construction_west'
  | 'corals_canal_cablecar';

export type FixtureKind =
  | 'door_hinge'
  | 'door_double'
  | 'sliding_glass'
  | 'window_casement'
  | 'kitchen_base_cabinet'
  | 'kitchen_upper_cabinet'
  | 'kitchen_drawer'
  | 'kitchen_sink'
  | 'kitchen_hob_gas'
  | 'kitchen_hob_induction'
  | 'oven'
  | 'fridge_tall'
  | 'washer_dryer'
  | 'dishwasher'
  | 'wardrobe_hinge'
  | 'wardrobe_slide'
  | 'shoe_bench_cabinet'
  | 'display_cabinet'
  | 'bathtub'
  | 'toilet_bidet'
  | 'toilet_plain'
  | 'vanity_glass_vessel'
  | 'vanity_modern'
  | 'shower_stall'
  | 'curtain'
  | 'blinds'
  | 'sofa_l'
  | 'sofa_curved'
  | 'sofa_compact'
  | 'dining_table'
  | 'coffee_table'
  | 'armchair'
  | 'bed'
  | 'desk'
  | 'bookshelf'
  | 'tv_console'
  | 'storage_rack'
  | 'pendant_light'
  | 'ac_linear'
  | 'bike_decor'
  | 'rug'
  | 'plant'
  | 'wall_art'
  | 'nightstand_lamp'
  | 'towel_rail'
  | 'mirror_led'
  | 'microwave'
  | 'balcony_set'
  | 'tv_wall'
  | 'ceiling_fan';

export type InteractionMode =
  | 'none'
  | 'hinge_y'
  | 'hinge_y_double'
  | 'hinge_x_down'
  | 'slide_x'
  | 'slide_z'
  | 'curtain_slide'
  | 'blinds_lift'
  | 'fold_bench'
  | 'lid_lift'
  | 'inspect';

export type ConditionGrade = 'new' | 'good' | 'fair' | 'worn' | 'missing';

export interface RoomDef {
  id: string;
  name: string;
  /** Axis-aligned rectangle in meters [x1, z1, x2, z2] */
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  floor: FloorMaterialKey;
  wall: WallMaterialKey;
  ceilingHeight?: number;
  isBalcony?: boolean;
  skirtingColor?: string;
  /** Optional angled outer clip edge (for Libeskind angled balcony/walls) */
  polygon?: [number, number][];
}

export interface WallOpening {
  /** Offset from start of wall segment in meters */
  offset: number;
  width: number;
  bottom: number;
  top: number;
  kind: 'doorway' | 'window' | 'glass_slider' | 'balcony_open';
  label?: string;
}

export interface WallSegmentDef {
  id: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  height?: number;
  thickness?: number;
  material?: WallMaterialKey;
  openings?: WallOpening[];
  /** Exterior facing wall that transmits sunlight */
  isExterior?: boolean;
  /** Marks wall as glass railing (low height) */
  isRailing?: boolean;
}

export interface FixtureInspectInfo {
  title: string;
  room: string;
  condition: ConditionGrade;
  conditionLabel: string;
  brand?: string;
  summary: string;
  compareNote?: string;
  /** Filename inside NAS data/house-tour/snaps/ */
  snapFile?: string;
  /** Original family gallery media ID */
  mediaId?: number;
  mediaType?: 'image' | 'video';
}

export interface FixtureDef {
  id: string;
  kind: FixtureKind;
  label: string;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rotY?: number;
  interaction: InteractionMode;
  /** Open angle (radians) or slide distance (meters) */
  openAmount?: number;
  /** Base visual style variant */
  style?: string;
  color?: string;
  condition?: ConditionGrade;
  /** Blocks walk collision when closed */
  collidable?: boolean;
  /** Attenuates solar gain when closed (curtains/blinds) */
  sunBlocker?: boolean;
  /** Optional real viewing photo filename in snaps/ mapped onto 3D appliance front face */
  faceSnapFile?: string;
  inspect?: FixtureInspectInfo;
}

export interface SolarConfig {
  /** Compass azimuth in degrees that the main glass facade faces (0=N, 90=E, 180=S, 270=W, 315=NW, 135=SE) */
  facingAzimuthDeg: number;
  facingLabel: string;
  /** Compass direction in world space: angle (deg) from world -Z (up on plan) to True North */
  planNorthDeg: number;
  /** Multiplier for afternoon/direct glare severity */
  glareSeverity: number; // 0.3..1.5
  /** Base heat gain factor W/m2 at peak perpendicular sun */
  peakHeatWm2: number;
  /** Default time-of-day hour (e.g. 16.0 for NW afternoon check, 13.5 for viewing time) */
  defaultHour: number;
  sunSummary: string;
  visitTimeNote: string;
}

export interface PropertyPricing {
  rentSgd: number;
  mode: PriceMode;
  badgeText: string;
  targetRangeText?: string;
  warningText?: string;
  marketNote: string;
}

export interface PropertyHighlight {
  label: string;
  value: string;
  tone: 'good' | 'warn' | 'bad' | 'info';
}

export interface PropertySpecSheet {
  condoName: string;
  layoutType: string;
  areaSqft: number;
  areaSqm: number;
  beds: number;
  baths: number;
  floorLevelLabel: string;
  viewSummary: string;
  builtYear: number;
  appliancesSummary: string;
  bathSummary: string;
  storageSummary: string;
  pros: string[];
  cons: string[];
  highlights: PropertyHighlight[];
  /** Reference photos/videos from family album */
  galleryMediaIds: Array<{ id: number; type: 'image' | 'video'; label: string; snapFile?: string }>;
}

export interface PanoWaypoint {
  targetNodeId: string;
  label: string;
  yawDeg: number;
  pitchDeg?: number;
}

export interface PanoHotspot {
  id: string;
  label: string;
  yawDeg: number;
  pitchDeg: number;
  kind: 'fixture' | 'openable' | 'view';
  condition?: ConditionGrade;
  openSnapFile?: string;
  closedSnapFile?: string;
  inspect: FixtureInspectInfo;
}

export interface PanoNode {
  id: string;
  roomId: string;
  label: string;
  panoFile: string;
  x: number;
  z: number;
  defaultYawDeg: number;
  windowYawDeg: number;
  windowExposure: number;
  waypoints: PanoWaypoint[];
  hotspots: PanoHotspot[];
}

export interface TourProperty {
  id: string;
  shortName: string;
  fullName: string;
  order: number;
  accentColor: string;
  pricing: PropertyPricing;
  solar: SolarConfig;
  spec: PropertySpecSheet;
  exteriorBackdrop: ExteriorBackdropKey;
  /** Optional real photographic 360° exterior panorama filename inside snaps/ */
  exteriorPanoramaFile?: string;
  /** Matterport-grade 360° equirectangular room photospheres & navigation graph */
  panoNodes?: PanoNode[];
  /** Initial Matterport node ID for default 360° walkthrough entry */
  defaultNodeId?: string;
  /** Camera spawn point in meters */
  spawn: { x: number; z: number; yawDeg: number };
  /** Quick room teleport points */
  roomSpots: Array<{ id: string; label: string; x: number; z: number; yawDeg: number }>;
  rooms: RoomDef[];
  walls: WallSegmentDef[];
  fixtures: FixtureDef[];
}

export interface HouseTourComment {
  id: number;
  propertyId: string;
  userId: number;
  userName: string;
  text: string;
  roomLabel: string;
  createdAt: string;
}

export interface HouseTourScore {
  propertyId: string;
  userId: number;
  userName: string;
  score: number;
  verdict: string;
  updatedAt: string;
}

export interface HouseTourData {
  available: boolean;
  updatedAt: string | null;
  tourDate: string | null;
  title?: string;
  properties: TourProperty[];
  commentsByProperty: Record<string, HouseTourComment[]>;
  scoresByProperty: Record<string, HouseTourScore[]>;
}
