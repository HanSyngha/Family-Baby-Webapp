import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { CollisionWorld } from './collision';
import type { MaterialPalette } from './materials';
import type { FixtureDef, TourProperty, WallSegmentDef } from './types';

/**
 * High-Detail ArchViz 3D Architectural & Multi-Part Interactive Fixture Builder.
 * Builds lived-in luxury Singapore waterfront condo walkthroughs with:
 * - Architectural skirting baseboards, recessed ceiling coves with warm indirect LED strips,
 *   instanced multi-point recessed downlights, stepped aluminum window frames & stone sills,
 *   and stainless-spigot tempered glass balcony railings.
 * - Photorealistic multi-part sculpted furniture (RoundedBox cushions, Lathe vases/basins/lamps,
 *   TubeGeometry gooseneck faucets & hoses, sinusoidal pleated drapery + sheer voile,
 *   hollow sculpted bathtubs, backlit LED mirrors, botanical multi-leaf plants, gallery wall art).
 * - Grounded radial contact shadow / ambient occlusion planes under every major object.
 * - Real 360° photographic exterior panoramas aligned to eye-level horizon (1.56m).
 */

export interface InteractiveHandle {
  def: FixtureDef;
  root: THREE.Object3D;
  /** Primary animated pivot/slider node */
  animPart: THREE.Object3D;
  /** Optional second door leaf for double doors/wardrobes */
  animPart2?: THREE.Object3D;
  /** Target openness 0..1 */
  targetOpen: number;
  /** Current animated openness 0..1 */
  currentOpen: number;
  /** World-space focus point for camera inspect glide */
  focusWorld: THREE.Vector3;
  /** Indicator badge/ring mesh */
  beacon?: THREE.Mesh;
}

export interface BuiltTourScene {
  property: TourProperty;
  root: THREE.Group;
  /** Static procedural shell + non-interactive furniture (swapped out when Cycles-baked GLB loads) */
  staticVisualGroup: THREE.Group;
  collision: CollisionWorld;
  interactives: InteractiveHandle[];
  raycastTargets: THREE.Object3D[];
  /** Volumetric sunbeam meshes angled from exterior glazing */
  sunbeamGroup: THREE.Group;
  sunbeamMats: THREE.MeshBasicMaterial[];
  /** Thermal heat-gain floor overlay mesh */
  heatOverlayMesh: THREE.Mesh;
  heatOverlayMat: THREE.ShaderMaterial;
  /** Backdrop cylinder mesh */
  backdropMesh: THREE.Mesh;
  /** Window glass meshes for glare sheen boost */
  glazingMats: THREE.MeshPhysicalMaterial[];
  /** Interior warm ceiling point lights (brighten at dusk) */
  interiorLights: THREE.PointLight[];
  /** Center of property floorplan for solar targeting */
  center: THREE.Vector3;
  /** Bounding size */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  dispose: () => void;
}

interface BuildContext {
  mats: MaterialPalette;
  resolveSnapUrl?: (file: string) => string;
  ownedMats: THREE.Material[];
  skirtingMat: THREE.Material;
  doorTrimMat: THREE.Material;
  sillMat: THREE.Material;
  floorEdgeAoMat: THREE.ShaderMaterial;
  cornerCaps: Map<
    string,
    { x: number; z: number; h: number; thick: number; wallMat: THREE.Material; addSkirting: boolean }
  >;
  bookMats: THREE.MeshStandardMaterial[];
  soilMat: THREE.MeshStandardMaterial;
  shadeMat: THREE.MeshStandardMaterial;
  wornGlassMat: THREE.MeshStandardMaterial;
  basinNewMat: THREE.MeshPhysicalMaterial;
  basinWornMat: THREE.MeshStandardMaterial;
  blueDisplayMat: THREE.MeshBasicMaterial;
  amberDisplayMat: THREE.MeshBasicMaterial;
  cleanDisplayMat: THREE.MeshBasicMaterial;
  inductionRingMat: THREE.MeshBasicMaterial;
  ledBlueMat: THREE.MeshBasicMaterial;
}

function tagInteractive(obj: THREE.Object3D, fixtureId: string) {
  obj.traverse(child => {
    child.userData.fixtureId = fixtureId;
  });
}

function hashIndex(seed: string, mod: number): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % mod;
}

function makeBox(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  cast = false,
  receive = true,
): THREE.Mesh {
  const sw = Number.isFinite(w) ? Math.max(0.002, Math.abs(w)) : 0.05;
  const sh = Number.isFinite(h) ? Math.max(0.002, Math.abs(h)) : 0.05;
  const sd = Number.isFinite(d) ? Math.max(0.002, Math.abs(d)) : 0.05;
  const m = new THREE.Mesh(new THREE.BoxGeometry(sw, sh, sd), mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

function makeRoundedBox(
  w: number,
  h: number,
  d: number,
  radius: number,
  segs: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  cast = false,
  receive = true,
): THREE.Mesh {
  const sw = Number.isFinite(w) ? Math.max(0.004, Math.abs(w)) : 0.05;
  const sh = Number.isFinite(h) ? Math.max(0.004, Math.abs(h)) : 0.05;
  const sd = Number.isFinite(d) ? Math.max(0.004, Math.abs(d)) : 0.05;
  const r = Math.max(0.001, Math.min(radius, sw * 0.44, sh * 0.44, sd * 0.44));
  const m = new THREE.Mesh(new RoundedBoxGeometry(sw, sh, sd, segs, r), mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

function makeLathe(
  profile: Array<[number, number]>,
  segs: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  cast = false,
  receive = true,
): THREE.Mesh {
  const pts = profile.map(([r, py]) => new THREE.Vector2(Math.max(0.001, r), py));
  const m = new THREE.Mesh(new THREE.LatheGeometry(pts, segs), mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

function makeTube(
  pts: Array<[number, number, number]>,
  radius: number,
  tubularSegs: number,
  radialSegs: number,
  mat: THREE.Material,
  cast = false,
): THREE.Mesh {
  const clean: THREE.Vector3[] = [];
  for (const [x, y, z] of pts) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    const v = new THREE.Vector3(x, y, z);
    if (clean.length === 0 || clean[clean.length - 1].distanceToSquared(v) > 1e-8) {
      clean.push(v);
    }
  }
  if (clean.length < 2) {
    return makeBox(radius * 2, radius * 2, radius * 2, mat, pts[0]?.[0] ?? 0, pts[0]?.[1] ?? 0, pts[0]?.[2] ?? 0, cast);
  }
  const curve = new THREE.CatmullRomCurve3(clean);
  const m = new THREE.Mesh(
    new THREE.TubeGeometry(curve, Math.max(2, tubularSegs), Math.max(0.001, radius), Math.max(4, radialSegs), false),
    mat,
  );
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

/** Grounded soft radial ambient occlusion plane on floor (y = 0.004) so objects never float. */
function addContactShadow(
  parent: THREE.Object3D,
  mats: MaterialPalette,
  w: number,
  d: number,
  x = 0,
  z = 0,
  y = 0.004,
) {
  const sw = Math.max(0.08, Math.abs(w) * 1.18);
  const sd = Math.max(0.08, Math.abs(d) * 1.18);
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(sw, sd), mats.contactShadow);
  plane.rotation.x = -Math.PI / 2;
  plane.position.set(x, y, z);
  plane.renderOrder = 1;
  parent.add(plane);
}

/** Creates a smoothly rippled sinusoidal curtain drapery panel anchored at x = 0. */
function makePleatedCurtainMesh(
  width: number,
  height: number,
  dir: 1 | -1,
  folds: number,
  waveDepth: number,
  mat: THREE.Material,
): THREE.Mesh {
  const sw = Math.max(0.05, Math.abs(width));
  const sh = Math.max(0.05, Math.abs(height));
  const segX = Math.max(18, folds * 6);
  const segY = 5;
  const geo = new THREE.PlaneGeometry(sw, sh, segX, segY);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i); // -sw/2 .. +sw/2
    const ly = pos.getY(i); // -sh/2 .. +sh/2
    // Normalize u from 0 (pinned edge) to 1 (leading meeting edge)
    const u = Math.max(0, Math.min(1, (lx + sw * 0.5) / sw));
    const v = Math.max(0, Math.min(1, (ly + sh * 0.5) / sh)); // 0 bottom .. 1 top
    // Slightly fuller ripples near the floor hem, crisp pleats at top track
    const fullness = 0.8 + (1 - v) * 0.35;
    const zWave = Math.sin(u * folds * Math.PI * 2) * waveDepth * 0.5 * fullness;
    const xPos = dir > 0 ? u * sw : -u * sw;
    pos.setXYZ(i, xPos, ly + sh * 0.5, zWave);
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Creates an organic arched tropical leaf blade (Monstera/Fiddle/Palm) with midrib V-fold. */
function makeBotanicalLeafGeo(length: number, width: number): THREE.BufferGeometry {
  const sl = Math.max(0.03, Math.abs(length));
  const sw = Math.max(0.02, Math.abs(width));
  const geo = new THREE.PlaneGeometry(sw, sl, 4, 6);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i); // -sw/2 .. sw/2
    const y = pos.getY(i); // -sl/2 .. sl/2
    // Clamp t strictly to [0, 1] so Math.pow(t, 0.72) NEVER receives -1e-17 -> NaN!
    const t = Math.max(0, Math.min(1, (y + sl * 0.5) / sl));
    // Taper width organically: wide oval-heart near base/middle, pointed tip
    const profile = Math.sin(Math.pow(t, 0.72) * Math.PI);
    const nx = x * profile;
    // Natural outward arch along stem + slight V-cup across midrib
    const archZ = Math.sin(t * Math.PI * 0.85) * sl * 0.16 - t * t * sl * 0.12;
    const vCup = Math.abs(nx / Math.max(0.01, sw * 0.5)) * 0.022 * profile;
    pos.setXYZ(i, nx, t * sl, archZ + vCup);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Builds a realistic potted indoor tropical plant with ceramic planter, soil, and arched leaves. */
function addTropicalPlant(
  parent: THREE.Object3D,
  ctx: BuildContext,
  totalHeight: number,
  radius: number,
  seed: string,
  x = 0,
  y = 0,
  z = 0,
) {
  const { mats } = ctx;
  const group = new THREE.Group();
  group.position.set(x, y, z);

  const potH = Math.max(0.22, Math.min(0.46, totalHeight * 0.28));
  const potTopR = Math.max(0.11, Math.min(0.22, radius * 0.52));
  const potBotR = potTopR * 0.72;

  // Grounded contact shadow if resting on floor
  if (y <= 0.05) {
    addContactShadow(group, mats, potTopR * 2.4, potTopR * 2.4, 0, 0, 0.004);
  }

  // Sculpted ceramic planter pot via LatheGeometry
  const pot = makeLathe(
    [
      [0.01, 0],
      [potBotR, 0],
      [potTopR * 1.03, potH * 0.78],
      [potTopR, potH],
      [potTopR * 0.88, potH],
      [potTopR * 0.86, potH * 0.86],
    ],
    18,
    mats.ceramicPot,
    0,
    0,
    0,
    true,
    true,
  );
  group.add(pot);

  // Subtle brass planter rim band
  const rim = new THREE.Mesh(new THREE.TorusGeometry(potTopR * 0.99, 0.007, 8, 22), mats.goldBrass);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = potH - 0.012;
  group.add(rim);

  // Dark potting soil mound
  const soil = new THREE.Mesh(new THREE.CylinderGeometry(potTopR * 0.87, potTopR * 0.84, 0.04, 16), ctx.soilMat);
  soil.position.y = potH * 0.88;
  group.add(soil);

  // 11–14 multi-layered curved botanical stems & arched leaves
  const leafCount = totalHeight > 1.0 ? 13 : 9;
  const baseSeed = hashIndex(seed, 997);
  const leafGeoBig = makeBotanicalLeafGeo(Math.min(0.42, totalHeight * 0.34), Math.min(0.24, radius * 0.58));
  const leafGeoSmall = makeBotanicalLeafGeo(Math.min(0.28, totalHeight * 0.24), Math.min(0.17, radius * 0.42));

  for (let i = 0; i < leafCount; i++) {
    const tier = i / leafCount; // 0 lower outer .. 1 upper crown
    const angle = (baseSeed * 0.37) + i * 2.39996; // golden angle phyllotaxis
    const stemH = potH * 0.82 + (totalHeight - potH) * (0.28 + tier * 0.62);
    const spread = radius * (0.78 - tier * 0.42);

    const sx = Math.cos(angle) * potTopR * 0.22;
    const sz = Math.sin(angle) * potTopR * 0.22;
    const mx = Math.cos(angle) * spread * 0.55;
    const mz = Math.sin(angle) * spread * 0.55;
    const ex = Math.cos(angle) * spread;
    const ez = Math.sin(angle) * spread;

    const stem = makeTube(
      [
        [sx, potH * 0.84, sz],
        [mx, potH * 0.85 + (stemH - potH * 0.85) * 0.62, mz],
        [ex, stemH, ez],
      ],
      0.0085,
      6,
      5,
      mats.plantLeafDark,
      false,
    );
    group.add(stem);

    const leafMat = i % 2 === 0 ? mats.plantLeaf : mats.plantLeafDark;
    const leaf = new THREE.Mesh(tier > 0.65 ? leafGeoSmall : leafGeoBig, leafMat);
    leaf.position.set(ex, stemH, ez);
    // Point leaf radially outward and tilt gracefully downward
    leaf.rotation.order = 'YXZ';
    leaf.rotation.y = Math.atan2(ex, ez);
    leaf.rotation.x = 0.52 + (1 - tier) * 0.42;
    leaf.rotation.z = ((i % 3) - 1) * 0.14;
    leaf.castShadow = i < 7;
    leaf.receiveShadow = true;
    group.add(leaf);
  }

  parent.add(group);
}

/** Adds a stylish stack of 2 hardcover art books + mini ceramic cup/vase. */
function addTableBooksAndDeco(
  parent: THREE.Object3D,
  ctx: BuildContext,
  y: number,
  x = 0,
  z = 0,
  seed = 'book',
) {
  const { mats, bookMats } = ctx;
  const g = new THREE.Group();
  g.position.set(x, y, z);
  const idx = hashIndex(seed, bookMats.length);

  // Bottom art book
  g.add(makeRoundedBox(0.24, 0.026, 0.18, 0.004, 1, bookMats[idx], -0.05, 0.013, 0.02, true, true));
  g.add(makeBox(0.228, 0.02, 0.172, mats.whiteMatte, -0.05, 0.013, 0.022));
  // Top slightly rotated book
  const topBook = makeRoundedBox(0.2, 0.022, 0.15, 0.004, 1, bookMats[(idx + 2) % bookMats.length], -0.04, 0.037, 0.01, true, true);
  topBook.rotation.y = 0.16;
  g.add(topBook);

  // Small ceramic coaster & espresso cup
  const saucer = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.048, 0.008, 16), mats.ceramicPot);
  saucer.position.set(0.14, 0.004, -0.04);
  g.add(saucer);
  const cup = makeLathe(
    [
      [0.01, 0],
      [0.028, 0],
      [0.036, 0.055],
      [0.032, 0.058],
    ],
    14,
    mats.ceramicNew,
    0.14,
    0.008,
    -0.04,
    false,
    true,
  );
  g.add(cup);

  parent.add(g);
}

/** Builds a wall segment with architectural skirting baseboards, deep stepped window frames,
 *  stone/wood sills, door jamb architraves, and stainless-spigot glass balcony railings. */
function buildWallSegment(
  w: WallSegmentDef,
  ctx: BuildContext,
  glazingMats: THREE.MeshPhysicalMaterial[],
  sunbeamAnchorPositions: Array<{ pos: THREE.Vector3; normal: THREE.Vector3; width: number; height: number }>,
): THREE.Group {
  const { mats, skirtingMat, doorTrimMat, sillMat } = ctx;
  const group = new THREE.Group();
  const dx = w.x2 - w.x1;
  const dz = w.z2 - w.z1;
  const len = Math.hypot(dx, dz);
  if (len < 0.04) return group;

  const angle = Math.atan2(dz, dx);
  group.position.set(w.x1, 0, w.z1);
  group.rotation.y = -angle;

  const wallH = w.isRailing ? 1.08 : (w.height ?? 2.85);
  const thick = w.isRailing ? 0.06 : (w.thickness ?? 0.14);

  if (w.isRailing) {
    // Luxury balcony glass railing: stone/wood kerb, stainless bottom spigots, tempered glass, brushed handrail
    const glassMat = mats.clearGlass.clone();
    glassMat.opacity = 0.3;
    glazingMats.push(glassMat);

    // Subtle dark wood/stone floor edge kerb & slat trim
    group.add(makeBox(len + 0.04, 0.06, 0.11, mats.walnutDark, len * 0.5, 0.03, 0, false, true));

    // Tempered glass bays with 2cm clean vertical gap
    const bays = Math.max(1, Math.round(len / 1.35));
    const bayW = len / bays;
    for (let i = 0; i < bays; i++) {
      const bx = (i + 0.5) * bayW;
      group.add(makeBox(bayW - 0.022, 0.92, 0.018, glassMat, bx, 0.57, 0, false, false));
      // Twin stainless steel floor spigots per glass panel
      for (const frac of [0.22, 0.78]) {
        const sx = i * bayW + bayW * frac;
        group.add(makeRoundedBox(0.055, 0.15, 0.055, 0.008, 1, mats.chrome, sx, 0.115, 0, true, true));
        group.add(makeBox(0.075, 0.018, 0.075, mats.chrome, sx, 0.062, 0, false, true));
      }
    }

    // Brushed aluminum/stainless cylindrical top handrail
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, len + 0.05, 14), mats.cleanSteel);
    rail.rotation.z = Math.PI / 2;
    rail.position.set(len * 0.5, 1.05, 0);
    rail.castShadow = true;
    group.add(rail);

    // Sleek dark architectural end & intermediate stanchion posts
    const posts = Math.max(2, bays + 1);
    for (let i = 0; i < posts; i++) {
      const px = (i / (posts - 1)) * len;
      group.add(makeRoundedBox(0.036, 1.01, 0.044, 0.006, 1, mats.blackMetal, px, 0.54, 0, false, true));
    }
    return group;
  }

  const wallMatKey = w.material ?? 'plaster_white';
  const wallMat = mats.wall(wallMatKey);
  const isTiledWall =
    wallMatKey === 'tile_subway_white' ||
    wallMatKey === 'travertine_beige' ||
    wallMatKey === 'travertine_fluted_brown' ||
    wallMatKey === 'marble_white_bath' ||
    wallMatKey === 'concrete_shelter';

  const addSkirtingRun = (startX: number, runLen: number) => {
    if (runLen < 0.05) return;
    const cx = startX + runLen * 0.5;
    if (!isTiledWall) {
      // 9cm tall architectural skirting baseboard proud on both faces of interior plaster wall
      group.add(makeBox(runLen, 0.09, thick + 0.022, skirtingMat, cx, 0.045, 0, false, true));
      // Subtle top bevel cap strip
      group.add(makeBox(runLen, 0.008, thick + 0.016, skirtingMat, cx, 0.092, 0, false, true));
    }
    // Subtle photographic wall-to-floor perimeter AO gradient strip on both sides (y = 0.003)
    const aoDepth = 0.26;
    const aoPos = new THREE.Mesh(new THREE.PlaneGeometry(runLen, aoDepth), ctx.floorEdgeAoMat);
    aoPos.rotation.x = -Math.PI / 2;
    aoPos.position.set(cx, 0.003, thick * 0.5 + aoDepth * 0.5);
    aoPos.renderOrder = 1;
    group.add(aoPos);

    const aoNeg = new THREE.Mesh(new THREE.PlaneGeometry(runLen, aoDepth), ctx.floorEdgeAoMat);
    aoNeg.rotation.set(-Math.PI / 2, 0, Math.PI);
    aoNeg.position.set(cx, 0.003, -(thick * 0.5 + aoDepth * 0.5));
    aoNeg.renderOrder = 1;
    group.add(aoNeg);
  };

  const openings = [...(w.openings ?? [])].sort((a, b) => a.offset - b.offset);

  // Register solid wall endpoints for watertight corner seam cap posts (eliminates any hairline corner gaps!)
  const hasStartGap = openings.some(op => op.offset <= 0.04 && op.bottom <= 0.04);
  const hasEndGap = openings.some(op => op.offset + op.width >= len - 0.04 && op.bottom <= 0.04);
  const registerCorner = (px: number, pz: number) => {
    const key = `${Math.round(px * 50)}_${Math.round(pz * 50)}`;
    const prev = ctx.cornerCaps.get(key);
    if (!prev || wallH > prev.h) {
      ctx.cornerCaps.set(key, {
        x: px,
        z: pz,
        h: Math.max(wallH, prev?.h ?? 0),
        thick: Math.max(thick, prev?.thick ?? 0),
        wallMat,
        addSkirting: (!isTiledWall) || (prev?.addSkirting ?? false),
      });
    }
  };
  if (!hasStartGap) registerCorner(w.x1, w.z1);
  if (!hasEndGap) registerCorner(w.x2, w.z2);

  // World-space inward normal of exterior wall for sunbeams
  const ux = dx / len;
  const uz = dz / len;
  const rawNormal = new THREE.Vector3(-uz, 0, ux).normalize();

  let cursor = 0;
  for (const op of openings) {
    const start = Math.max(cursor, op.offset);
    const end = Math.min(len, op.offset + op.width);
    // Solid section before opening
    if (start - cursor > 0.02) {
      const sw = start - cursor;
      group.add(makeBox(sw, wallH, thick, wallMat, cursor + sw * 0.5, wallH * 0.5, 0, true, true));
      addSkirtingRun(cursor, sw);
    }
    const ow = Math.max(0.05, end - start);
    const cx = start + ow * 0.5;
    const opBottom = Math.max(0, op.bottom);
    const opTop = Math.min(wallH, op.top);

    // Header (lintel) above opening
    if (wallH - opTop > 0.02) {
      const hh = wallH - opTop;
      group.add(makeBox(ow, hh, thick, wallMat, cx, opTop + hh * 0.5, 0, true, true));
    }
    // Sill wall below window opening
    if (opBottom > 0.02) {
      group.add(makeBox(ow, opBottom, thick, wallMat, cx, opBottom * 0.5, 0, true, true));
      if (opBottom > 0.14) addSkirtingRun(start, ow);
      // Deep beveled stone/wood window sill ledge
      group.add(
        makeRoundedBox(ow + 0.06, 0.038, thick + 0.085, 0.006, 1, sillMat, cx, opBottom + 0.016, 0, false, true),
      );
    }

    // Deep Architectural Window Frames & Glazing
    if (op.kind === 'window' || op.kind === 'glass_slider') {
      const oh = opTop - opBottom;
      const cy = opBottom + oh * 0.5;
      const outerFrame = mats.blackMetal;
      const innerSash = mats.blackMetal;

      // Outer deep aluminum perimeter casing
      group.add(makeBox(ow, 0.052, thick * 0.86, outerFrame, cx, opTop - 0.026, 0, true, true));
      group.add(makeBox(ow, 0.048, thick * 0.86, outerFrame, cx, opBottom + 0.024, 0, false, true));
      group.add(makeBox(0.052, oh, thick * 0.86, outerFrame, start + 0.026, cy, 0, true, true));
      group.add(makeBox(0.052, oh, thick * 0.86, outerFrame, end - 0.026, cy, 0, true, true));

      // Recessed inner sash profile for realistic shadow depth
      group.add(makeBox(ow - 0.08, 0.028, thick * 0.42, innerSash, cx, opTop - 0.062, 0, false, true));
      group.add(makeBox(ow - 0.08, 0.028, thick * 0.42, innerSash, cx, opBottom + 0.058, 0, false, true));
      group.add(makeBox(0.028, oh - 0.08, thick * 0.42, innerSash, start + 0.062, cy, 0, false, true));
      group.add(makeBox(0.028, oh - 0.08, thick * 0.42, innerSash, end - 0.062, cy, 0, false, true));

      if (op.kind === 'window') {
        // Reflective low-iron architectural glass pane + mullions/transom
        const gMat = mats.clearGlass.clone();
        glazingMats.push(gMat);
        group.add(makeBox(ow - 0.09, oh - 0.09, 0.014, gMat, cx, cy, 0, false, false));
        if (ow > 2.2) {
          group.add(makeBox(0.036, oh - 0.08, thick * 0.52, outerFrame, start + ow * 0.333, cy, 0, false, true));
          group.add(makeBox(0.036, oh - 0.08, thick * 0.52, outerFrame, start + ow * 0.667, cy, 0, false, true));
        } else if (ow > 1.25) {
          group.add(makeBox(0.036, oh - 0.08, thick * 0.52, outerFrame, cx, cy, 0, false, true));
        }
        if (oh > 2.05) {
          group.add(makeBox(ow - 0.08, 0.032, thick * 0.5, outerFrame, cx, opTop - 0.42, 0, false, true));
        }
      }

      if (w.isExterior && ow >= 0.8) {
        const worldPos = new THREE.Vector3(w.x1 + ux * cx, opBottom + oh * 0.55, w.z1 + uz * cx);
        sunbeamAnchorPositions.push({ pos: worldPos, normal: rawNormal.clone(), width: ow, height: oh });
      }
    } else if (op.kind === 'doorway') {
      // Architectural timber/white door jamb & raised architrave casing
      const oh = opTop - opBottom;
      const cy = opBottom + oh * 0.5;
      group.add(makeBox(0.042, oh, thick + 0.026, doorTrimMat, start + 0.021, cy, 0, false, true));
      group.add(makeBox(0.042, oh, thick + 0.026, doorTrimMat, end - 0.021, cy, 0, false, true));
      group.add(makeBox(ow + 0.08, 0.048, thick + 0.026, doorTrimMat, cx, opTop - 0.024, 0, false, true));
    }

    cursor = Math.max(cursor, end);
  }

  // Remaining solid wall after last opening
  if (len - cursor > 0.02) {
    const sw = len - cursor;
    group.add(makeBox(sw, wallH, thick, wallMat, cursor + sw * 0.5, wallH * 0.5, 0, true, true));
    addSkirtingRun(cursor, sw);
  }

  return group;
}

/** Builds a photorealistic multi-part 3D fixture and returns its interactive pivot/slider handle. */
function buildFixture(f: FixtureDef, ctx: BuildContext): InteractiveHandle {
  const { mats } = ctx;
  const root = new THREE.Group();
  root.position.set(f.x, f.y, f.z);
  root.rotation.y = f.rotY ?? 0;

  let animPart: THREE.Object3D = root;
  let animPart2: THREE.Object3D | undefined;
  let beacon: THREE.Mesh | undefined;

  const isWorn = f.condition === 'worn';
  const isNew = f.condition === 'new';
  const isDarkWood = f.style === 'walnut' || f.style === 'corals';
  const isTaupe = f.style === 'taupe';
  const cabMat = isDarkWood ? mats.walnutDark : isTaupe ? mats.taupeCabinet : mats.whiteGloss;
  const woodMat = isDarkWood ? mats.walnutDark : mats.honeyWood;
  const metalMat = isWorn ? mats.wornSteel : mats.cleanSteel;

  switch (f.kind) {
    case 'door_hinge': {
      const pivot = new THREE.Group();
      pivot.position.set(-f.w * 0.5, 0, 0);
      const doorMat = f.style === 'white' ? mats.whiteMatte : f.style === 'dark' ? mats.walnutDark : mats.honeyWood;
      pivot.add(makeRoundedBox(f.w - 0.008, f.h, f.d, 0.006, 1, doorMat, f.w * 0.5, f.h * 0.5, 0, true, true));
      // Subtle architectural recessed molding panels
      pivot.add(makeRoundedBox(f.w * 0.68, f.h * 0.36, f.d + 0.01, 0.004, 1, doorMat, f.w * 0.5, f.h * 0.71, 0));
      pivot.add(makeRoundedBox(f.w * 0.68, f.h * 0.3, f.d + 0.01, 0.004, 1, doorMat, f.w * 0.5, f.h * 0.28, 0));
      // Brushed chrome escutcheon rose & sculpted lever handle (both faces)
      for (const side of [-1, 1]) {
        const rose = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.012, 16), mats.chrome);
        rose.rotation.x = Math.PI / 2;
        rose.position.set(f.w - 0.1, 1.02, side * (f.d * 0.5 + 0.006));
        pivot.add(rose);
        pivot.add(makeRoundedBox(0.125, 0.018, 0.018, 0.006, 1, mats.chrome, f.w - 0.145, 1.02, side * (f.d * 0.5 + 0.042)));
        pivot.add(makeBox(0.018, 0.018, 0.042, mats.chrome, f.w - 0.1, 1.02, side * (f.d * 0.5 + 0.02)));
      }
      root.add(pivot);
      animPart = pivot;
      break;
    }

    case 'door_double': {
      const halfW = f.w * 0.494;
      const doorMat = f.style === 'white' ? mats.whiteMatte : f.style === 'dark' ? mats.walnutDark : mats.honeyWood;
      const buildLeaf = (anchorX: number, sign: 1 | -1) => {
        const p = new THREE.Group();
        p.position.set(anchorX, 0, 0);
        p.add(makeRoundedBox(halfW, f.h, f.d, 0.006, 1, doorMat, sign * halfW * 0.5, f.h * 0.5, 0, true, true));
        p.add(makeRoundedBox(halfW * 0.66, f.h * 0.36, f.d + 0.01, 0.004, 1, doorMat, sign * halfW * 0.5, f.h * 0.71, 0));
        p.add(makeRoundedBox(halfW * 0.66, f.h * 0.3, f.d + 0.01, 0.004, 1, doorMat, sign * halfW * 0.5, f.h * 0.28, 0));
        for (const side of [-1, 1]) {
          p.add(makeRoundedBox(0.11, 0.018, 0.018, 0.006, 1, mats.chrome, sign * (halfW - 0.12), 1.02, side * (f.d * 0.5 + 0.036)));
        }
        root.add(p);
        return p;
      };
      animPart = buildLeaf(-f.w * 0.5, 1);
      animPart2 = buildLeaf(f.w * 0.5, -1);
      break;
    }

    case 'sliding_glass': {
      // Heavy architectural double-track sliding glass balcony doors
      const paneW = f.w * 0.52;
      // Floor flush aluminum threshold rail
      root.add(makeBox(f.w, 0.018, 0.11, mats.cleanSteel, 0, 0.009, 0, false, true));

      const buildGlassLeaf = (xPos: number, zPos: number, hasHandle: boolean) => {
        const g = new THREE.Group();
        g.position.set(xPos, 0, zPos);
        g.add(makeBox(paneW - 0.06, f.h - 0.06, 0.016, mats.clearGlass, 0, f.h * 0.5, 0, false, false));
        g.add(makeBox(paneW, 0.05, 0.044, mats.blackMetal, 0, f.h - 0.025, 0));
        g.add(makeBox(paneW, 0.05, 0.044, mats.blackMetal, 0, 0.025, 0));
        g.add(makeBox(0.05, f.h, 0.044, mats.blackMetal, -paneW * 0.5 + 0.025, f.h * 0.5, 0));
        g.add(makeBox(0.05, f.h, 0.044, mats.blackMetal, paneW * 0.5 - 0.025, f.h * 0.5, 0));
        if (hasHandle) {
          g.add(makeRoundedBox(0.026, 0.28, 0.058, 0.008, 1, mats.chrome, -paneW * 0.44, 1.06, 0.024));
        }
        root.add(g);
        return g;
      };
      buildGlassLeaf(f.w * 0.24, -0.026, false);
      animPart = buildGlassLeaf(-f.w * 0.24, 0.026, true);
      break;
    }

    case 'window_casement': {
      const pivot = new THREE.Group();
      pivot.position.set(-f.w * 0.5, 0, 0);
      pivot.add(makeBox(f.w - 0.05, f.h - 0.05, 0.014, mats.clearGlass, f.w * 0.5, f.h * 0.5, 0, false, false));
      pivot.add(makeBox(f.w, 0.042, 0.042, mats.blackMetal, f.w * 0.5, f.h - 0.021, 0));
      pivot.add(makeBox(f.w, 0.042, 0.042, mats.blackMetal, f.w * 0.5, 0.021, 0));
      pivot.add(makeBox(0.042, f.h, 0.042, mats.blackMetal, 0.021, f.h * 0.5, 0));
      pivot.add(makeBox(0.042, f.h, 0.042, mats.blackMetal, f.w - 0.021, f.h * 0.5, 0));
      pivot.add(makeRoundedBox(0.024, 0.12, 0.052, 0.006, 1, mats.chrome, f.w - 0.048, f.h * 0.45, 0.022));
      root.add(pivot);
      animPart = pivot;
      break;
    }

    case 'kitchen_base_cabinet': {
      addContactShadow(root, mats, f.w, f.d, 0, 0, 0.004);
      const counterH = 0.042;
      const bodyH = f.h - counterH;
      // Carcass & inner shelf
      root.add(makeBox(f.w - 0.008, bodyH - 0.09, f.d - 0.036, mats.whiteMatte, 0, 0.09 + (bodyH - 0.09) * 0.5, -0.018, true, true));
      root.add(makeBox(f.w * 0.9, 0.02, f.d * 0.74, mats.woodOakLight, 0, bodyH * 0.52, -0.02));
      // Bullnose quartz/marble countertop + crisp 5cm backsplash upstand
      const topMat = f.style === 'dark_marble' ? mats.darkMarble : mats.creamQuartz;
      root.add(makeRoundedBox(f.w + 0.02, counterH, f.d + 0.04, 0.008, 2, topMat, 0, f.h - counterH * 0.5, 0.015, true, true));
      root.add(makeBox(f.w + 0.01, 0.06, 0.018, topMat, 0, f.h + 0.028, -f.d * 0.5 + 0.008, false, true));
      // Recessed matte black toe-kick plinth
      root.add(makeBox(f.w - 0.01, 0.095, f.d - 0.09, mats.blackMetal, 0, 0.0475, -0.035));

      // Beveled cabinet doors with shadow reveals
      const dw = f.w * 0.486;
      const dh = bodyH - 0.108;
      const handleMat = isDarkWood ? mats.goldBrass : mats.chrome;
      const p1 = new THREE.Group();
      p1.position.set(-f.w * 0.492, 0.1, f.d * 0.5);
      p1.add(makeRoundedBox(dw - 0.006, dh, 0.022, 0.005, 1, cabMat, dw * 0.5, dh * 0.5, 0, true, true));
      p1.add(makeRoundedBox(0.014, 0.16, 0.028, 0.004, 1, handleMat, dw - 0.048, dh * 0.78, 0.018));
      root.add(p1);

      const p2 = new THREE.Group();
      p2.position.set(f.w * 0.492, 0.1, f.d * 0.5);
      p2.add(makeRoundedBox(dw - 0.006, dh, 0.022, 0.005, 1, cabMat, -dw * 0.5, dh * 0.5, 0, true, true));
      p2.add(makeRoundedBox(0.014, 0.16, 0.028, 0.004, 1, handleMat, -dw + 0.048, dh * 0.78, 0.018));
      root.add(p2);

      // Subtle lived-in countertop wooden cutting board & ceramic jar on wider counters
      if (f.w >= 0.75 && f.style !== 'bare') {
        root.add(makeRoundedBox(0.3, 0.018, 0.2, 0.005, 1, mats.woodOakLight, -f.w * 0.22, f.h + 0.009, 0.02, true, true));
        const canister = makeLathe(
          [
            [0.01, 0],
            [0.048, 0],
            [0.052, 0.12],
            [0.044, 0.14],
          ],
          14,
          mats.ceramicPot,
          f.w * 0.28,
          f.h,
          -f.d * 0.18,
          true,
          true,
        );
        root.add(canister);
        const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.016, 14), mats.woodOakLight);
        lid.position.set(f.w * 0.28, f.h + 0.144, -f.d * 0.18);
        root.add(lid);
      }

      animPart = p1;
      animPart2 = p2;
      break;
    }

    case 'kitchen_upper_cabinet': {
      root.add(makeBox(f.w - 0.006, f.h, f.d - 0.028, mats.whiteMatte, 0, f.h * 0.5, -0.014, true, true));
      // Recessed warm under-cabinet LED task strip
      root.add(makeBox(f.w * 0.92, 0.012, 0.026, mats.warmLed, 0, 0.006, f.d * 0.24));
      const dw = f.w * 0.486;
      const handleMat = isDarkWood ? mats.goldBrass : mats.chrome;
      const p1 = new THREE.Group();
      p1.position.set(-f.w * 0.492, 0, f.d * 0.5);
      p1.add(makeRoundedBox(dw - 0.006, f.h - 0.008, 0.022, 0.005, 1, cabMat, dw * 0.5, f.h * 0.5, 0, true, true));
      p1.add(makeRoundedBox(0.013, 0.14, 0.026, 0.004, 1, handleMat, dw - 0.045, 0.13, 0.016));
      root.add(p1);

      const p2 = new THREE.Group();
      p2.position.set(f.w * 0.492, 0, f.d * 0.5);
      p2.add(makeRoundedBox(dw - 0.006, f.h - 0.008, 0.022, 0.005, 1, cabMat, -dw * 0.5, f.h * 0.5, 0, true, true));
      p2.add(makeRoundedBox(0.013, 0.14, 0.026, 0.004, 1, handleMat, -dw + 0.045, 0.13, 0.016));
      root.add(p2);
      animPart = p1;
      animPart2 = p2;
      break;
    }

    case 'kitchen_drawer': {
      addContactShadow(root, mats, f.w, f.d, 0, 0, 0.004);
      const counterH = 0.042;
      const bodyH = f.h - counterH;
      root.add(makeBox(f.w - 0.006, bodyH - 0.09, f.d - 0.036, mats.whiteMatte, 0, 0.09 + (bodyH - 0.09) * 0.5, -0.018, true, true));
      root.add(makeBox(f.w - 0.01, 0.095, f.d - 0.09, mats.blackMetal, 0, 0.0475, -0.035));
      const topMat = f.style === 'dark_marble' ? mats.darkMarble : mats.creamQuartz;
      root.add(makeRoundedBox(f.w + 0.02, counterH, f.d + 0.04, 0.008, 2, topMat, 0, f.h - counterH * 0.5, 0.015, true, true));
      root.add(makeBox(f.w + 0.01, 0.06, 0.018, topMat, 0, f.h + 0.028, -f.d * 0.5 + 0.008));

      const handleMat = isDarkWood ? mats.goldBrass : mats.chrome;
      // Top sliding cutlery drawer with detailed wood organizer tray & silverware
      const drawer = new THREE.Group();
      drawer.position.set(0, bodyH - 0.13, 0);
      drawer.add(makeRoundedBox(f.w - 0.014, 0.195, 0.024, 0.005, 1, cabMat, 0, 0, f.d * 0.5, true, true));
      drawer.add(makeRoundedBox(0.2, 0.015, 0.03, 0.004, 1, handleMat, 0, 0.028, f.d * 0.5 + 0.02));
      drawer.add(makeBox(f.w - 0.06, 0.018, f.d - 0.08, mats.woodOakLight, 0, -0.068, 0));
      // Drawer side rails
      drawer.add(makeBox(0.016, 0.09, f.d - 0.08, mats.cleanSteel, -f.w * 0.46, -0.02, 0));
      drawer.add(makeBox(0.016, 0.09, f.d - 0.08, mats.cleanSteel, f.w * 0.46, -0.02, 0));
      for (const divX of [-f.w * 0.18, f.w * 0.18]) {
        drawer.add(makeBox(0.014, 0.065, f.d - 0.12, mats.woodOakLight, divX, -0.028, 0));
      }
      for (let i = -2; i <= 2; i++) {
        drawer.add(makeRoundedBox(0.014, 0.01, 0.22, 0.003, 1, mats.chrome, i * 0.055, -0.052, 0.04));
      }
      root.add(drawer);

      // Lower beveled drawer fronts with clean horizontal shadow reveals
      root.add(makeRoundedBox(f.w - 0.014, 0.24, 0.022, 0.005, 1, cabMat, 0, 0.43, f.d * 0.5, true, true));
      root.add(makeRoundedBox(0.2, 0.015, 0.03, 0.004, 1, handleMat, 0, 0.465, f.d * 0.5 + 0.02));
      root.add(makeRoundedBox(f.w - 0.014, 0.26, 0.022, 0.005, 1, cabMat, 0, 0.175, f.d * 0.5, true, true));
      root.add(makeRoundedBox(0.2, 0.015, 0.03, 0.004, 1, handleMat, 0, 0.215, f.d * 0.5 + 0.02));

      // Small electric kettle on countertop corner
      const kettle = makeLathe(
        [
          [0.01, 0],
          [0.072, 0],
          [0.076, 0.04],
          [0.062, 0.18],
          [0.055, 0.195],
        ],
        16,
        mats.cleanSteel,
        f.w * 0.24,
        f.h,
        -0.06,
        true,
        true,
      );
      root.add(kettle);
      root.add(makeTube([[f.w * 0.24 + 0.06, f.h + 0.15, -0.06], [f.w * 0.24 + 0.105, f.h + 0.11, -0.06], [f.w * 0.24 + 0.07, f.h + 0.05, -0.06]], 0.009, 10, 6, mats.blackMetal));

      animPart = drawer;
      break;
    }

    case 'kitchen_sink': {
      addContactShadow(root, mats, f.w, f.d, 0, 0, 0.004);
      const topMat = f.style === 'dark_marble' ? mats.darkMarble : mats.creamQuartz;
      const bodyH = f.h - 0.042;
      // Toe-kick + cabinet sides
      root.add(makeBox(f.w - 0.01, 0.095, f.d - 0.09, mats.blackMetal, 0, 0.0475, -0.035));
      root.add(makeBox(f.w - 0.01, bodyH - 0.24, f.d - 0.03, cabMat, 0, 0.095 + (bodyH - 0.24) * 0.5, -0.01, true, true));

      // Countertop split cleanly around TRUE recessed hollow sink basin!
      const basinW = Math.min(0.68, f.w * 0.56);
      const basinD = f.d * 0.66;
      const basinDepth = 0.18;
      const sideW = (f.w + 0.02 - basinW) * 0.5;
      const frontStripD = (f.d + 0.04 - basinD) * 0.5;
      // Left & right countertop slabs
      root.add(makeRoundedBox(sideW, 0.042, f.d + 0.04, 0.006, 1, topMat, -(basinW + sideW) * 0.5, f.h - 0.021, 0.015, true, true));
      root.add(makeRoundedBox(sideW, 0.042, f.d + 0.04, 0.006, 1, topMat, (basinW + sideW) * 0.5, f.h - 0.021, 0.015, true, true));
      // Front & rear countertop rims around basin
      root.add(makeBox(basinW, 0.042, frontStripD, topMat, 0, f.h - 0.021, basinD * 0.5 + frontStripD * 0.5 + 0.015));
      root.add(makeBox(basinW, 0.042, frontStripD, topMat, 0, f.h - 0.021, -basinD * 0.5 - frontStripD * 0.5 + 0.015));
      root.add(makeBox(f.w + 0.01, 0.06, 0.018, topMat, 0, f.h + 0.028, -f.d * 0.5 + 0.008));

      // Hollow recessed stainless steel sink basin (4 walls + floor + rim + chrome strainer!)
      root.add(makeBox(basinW, 0.012, basinD, mats.cleanSteel, 0, f.h - basinDepth, 0.015));
      root.add(makeBox(0.012, basinDepth, basinD, mats.cleanSteel, -basinW * 0.5 + 0.006, f.h - basinDepth * 0.5, 0.015));
      root.add(makeBox(0.012, basinDepth, basinD, mats.cleanSteel, basinW * 0.5 - 0.006, f.h - basinDepth * 0.5, 0.015));
      root.add(makeBox(basinW, basinDepth, 0.012, mats.cleanSteel, 0, f.h - basinDepth * 0.5, 0.015 - basinD * 0.5 + 0.006));
      root.add(makeBox(basinW, basinDepth, 0.012, mats.cleanSteel, 0, f.h - basinDepth * 0.5, 0.015 + basinD * 0.5 - 0.006));
      // Chrome strainer basket at bottom of basin
      const strainer = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.042, 0.008, 18), mats.chrome);
      strainer.position.set(0, f.h - basinDepth + 0.008, 0.015);
      root.add(strainer);
      const drainHole = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.01, 14), mats.blackMetal);
      drainHole.position.set(0, f.h - basinDepth + 0.009, 0.015);
      root.add(drainHole);

      // Sculpted curved chrome gooseneck pull-out faucet via TubeGeometry!
      const tapZ = -f.d * 0.36;
      const tapBase = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.07, 16), mats.chrome);
      tapBase.position.set(0, f.h + 0.035, tapZ);
      root.add(tapBase);
      const gooseneck = makeTube(
        [
          [0, f.h + 0.05, tapZ],
          [0, f.h + 0.25, tapZ],
          [0, f.h + 0.34, tapZ + 0.06],
          [0, f.h + 0.33, tapZ + 0.16],
          [0, f.h + 0.23, tapZ + 0.21],
        ],
        0.0115,
        20,
        10,
        mats.chrome,
        true,
      );
      root.add(gooseneck);
      // Aerator nozzle + side mixer lever
      const aerator = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.014, 0.035, 14), mats.chrome);
      aerator.position.set(0, f.h + 0.215, tapZ + 0.21);
      root.add(aerator);
      root.add(makeRoundedBox(0.075, 0.012, 0.014, 0.004, 1, mats.chrome, 0.045, f.h + 0.065, tapZ));

      // Countertop soap dispenser bottle beside faucet
      const soapX = Math.min(f.w * 0.38, basinW * 0.5 + 0.09);
      const soap = makeLathe(
        [
          [0.01, 0],
          [0.032, 0],
          [0.035, 0.11],
          [0.018, 0.13],
          [0.018, 0.155],
        ],
        14,
        mats.ceramicPot,
        soapX,
        f.h,
        tapZ + 0.03,
      );
      root.add(soap);
      root.add(makeBox(0.012, 0.012, 0.042, mats.chrome, soapX, f.h + 0.158, tapZ + 0.048));

      // Under-sink hinged cabinet doors
      const p = new THREE.Group();
      p.position.set(-f.w * 0.485, 0.1, f.d * 0.5);
      p.add(makeRoundedBox(f.w * 0.97, bodyH - 0.11, 0.022, 0.005, 1, cabMat, f.w * 0.485, (bodyH - 0.11) * 0.5, 0, true, true));
      p.add(makeRoundedBox(0.18, 0.015, 0.03, 0.004, 1, mats.chrome, f.w * 0.485, bodyH - 0.18, 0.02));
      root.add(p);
      animPart = p;
      break;
    }

    case 'kitchen_hob_gas': {
      // Sculpted stainless 4-burner Bosch gas hob + cast-iron spider grates + chimney hood with warm light
      root.add(makeRoundedBox(f.w, 0.026, f.d, 0.006, 1, metalMat, 0, 0.013, 0, true, true));
      const burners: Array<[number, number, number]> = [
        [-f.w * 0.24, -f.d * 0.19, 0.088],
        [f.w * 0.24, -f.d * 0.19, 0.068],
        [-f.w * 0.24, f.d * 0.16, 0.068],
        [f.w * 0.24, f.d * 0.16, 0.082],
      ];
      for (const [bx, bz, br] of burners) {
        const base = new THREE.Mesh(new THREE.CylinderGeometry(br * 0.85, br, 0.022, 18), mats.cleanSteel);
        base.position.set(bx, 0.032, bz);
        root.add(base);
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(br * 0.82, br * 0.86, 0.012, 18), mats.blackMetal);
        cap.position.set(bx, 0.047, bz);
        root.add(cap);
        // Subtle blue pilot/accent ring glow
        const accentRing = new THREE.Mesh(new THREE.TorusGeometry(br * 0.84, 0.003, 6, 18), mats.waterFaucetGlow);
        accentRing.rotation.x = Math.PI / 2;
        accentRing.position.set(bx, 0.04, bz);
        root.add(accentRing);
        // Cast-iron spider grate bars
        root.add(makeBox(br * 2.4, 0.014, 0.016, mats.blackMetal, bx, 0.056, bz));
        root.add(makeBox(0.016, 0.014, br * 2.4, mats.blackMetal, bx, 0.056, bz));
      }
      // Sculpted rotary control knobs
      for (let i = 0; i < 4; i++) {
        const kx = -f.w * 0.3 + i * (f.w * 0.2);
        const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.02, 0.024, 14), isWorn ? mats.wornSteel : mats.chrome);
        knob.position.set(kx, 0.034, f.d * 0.41);
        root.add(knob);
      }
      // Sculpted stainless chimney range hood with glowing task light strip underneath
      root.add(makeRoundedBox(f.w + 0.12, 0.075, f.d * 0.92, 0.008, 1, metalMat, 0, 0.86, -0.02, true, true));
      root.add(makeBox(f.w * 0.72, 0.012, f.d * 0.56, mats.blackMetal, 0, 0.822, -0.02));
      root.add(makeBox(f.w * 0.65, 0.01, 0.03, mats.warmLed, 0, 0.82, -f.d * 0.32));
      root.add(makeBox(f.w * 0.36, 0.74, f.d * 0.44, metalMat, 0, 1.26, -f.d * 0.18, true, true));
      break;
    }

    case 'kitchen_hob_induction': {
      // Ultra-sleek frameless bevel-edged black ceramic glass induction hob + architectural extractor
      root.add(makeRoundedBox(f.w, 0.016, f.d, 0.004, 1, mats.darkGlass, 0, 0.008, 0, false, true));
      for (const [bx, bz, r] of [[-0.2, -0.1, 0.08], [0.2, -0.1, 0.068], [-0.2, 0.12, 0.068], [0.2, 0.12, 0.082]]) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.006, r, 24), ctx.inductionRingMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(bx, 0.017, bz);
        root.add(ring);
        const cross = new THREE.Mesh(new THREE.PlaneGeometry(0.024, 0.004), ctx.inductionRingMat);
        cross.rotation.x = -Math.PI / 2;
        cross.position.set(bx, 0.0172, bz);
        root.add(cross);
      }
      // Glowing touch slider indicator bar
      root.add(makeBox(0.18, 0.004, 0.016, mats.warmLed, 0, 0.017, f.d * 0.38));
      // Sleek integrated hood above with warm under-glow
      root.add(makeRoundedBox(f.w + 0.08, 0.055, f.d * 0.82, 0.006, 1, mats.cleanSteel, 0, 0.86, -0.04, true, true));
      root.add(makeBox(f.w * 0.78, 0.01, 0.028, mats.warmLed, 0, 0.83, -f.d * 0.25));
      break;
    }

    case 'oven': {
      // Condition-accurate photorealistic Built-in Oven with TRUE recessed hollow cavity,
      // twin chrome wire racks, and warm glowing interior cavity bulb when opened!
      const isFlushDark = f.style === 'corals' || f.style === 'black_glass';
      const bodyMat = isFlushDark ? mats.blackMetal : metalMat;
      const wallT = 0.035;
      const cavH = f.h - 0.12;
      const cavD = f.d - 0.04;

      // Recessed hollow oven cavity (5 walls, open at +Z!)
      root.add(makeBox(f.w, cavH, wallT, mats.blackMetal, 0, cavH * 0.5, -f.d * 0.5 + wallT * 0.5));
      root.add(makeBox(wallT, cavH, cavD, mats.blackMetal, -f.w * 0.5 + wallT * 0.5, cavH * 0.5, -0.02));
      root.add(makeBox(wallT, cavH, cavD, mats.blackMetal, f.w * 0.5 - wallT * 0.5, cavH * 0.5, -0.02));
      root.add(makeBox(f.w, wallT, cavD, mats.blackMetal, 0, wallT * 0.5, -0.02));
      root.add(makeBox(f.w, wallT, cavD, mats.blackMetal, 0, cavH - wallT * 0.5, -0.02));

      // Warm glowing interior oven bulb on rear wall (dimmer on worn oven)
      const bulbMat = isWorn ? ctx.amberDisplayMat : mats.ovenGlow;
      const cavityLamp = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 10), bulbMat);
      cavityLamp.position.set(0, cavH * 0.78, -f.d * 0.5 + wallT + 0.015);
      root.add(cavityLamp);

      // Twin multi-bar chrome/worn oven racks inside recessed cavity
      const rackMat = isWorn ? mats.wornSteel : mats.chrome;
      for (const ry of [cavH * 0.34, cavH * 0.6]) {
        root.add(makeBox(f.w - wallT * 2.2, 0.008, 0.012, rackMat, 0, ry, cavD * 0.38));
        root.add(makeBox(f.w - wallT * 2.2, 0.008, 0.012, rackMat, 0, ry, -cavD * 0.34));
        for (let b = -3; b <= 3; b++) {
          root.add(makeBox(0.007, 0.007, cavD * 0.76, rackMat, b * ((f.w - 0.14) / 6), ry, 0.02));
        }
      }

      // Top control fascia + crisp digital LED clock + rotary knobs
      root.add(makeRoundedBox(f.w, 0.115, 0.04, 0.004, 1, bodyMat, 0, f.h - 0.058, f.d * 0.5 - 0.01, true, true));
      const dispMat = isWorn ? ctx.amberDisplayMat : isNew ? ctx.blueDisplayMat : ctx.cleanDisplayMat;
      root.add(makeBox(0.15, 0.038, 0.012, mats.blackMetal, 0, f.h - 0.058, f.d * 0.5 + 0.008));
      root.add(makeBox(0.125, 0.024, 0.014, dispMat, 0, f.h - 0.058, f.d * 0.5 + 0.01));
      for (const kx of [-0.21, -0.135, 0.135, 0.21]) {
        const knob = new THREE.Mesh(
          new THREE.CylinderGeometry(0.018, 0.02, 0.026, 16),
          isWorn ? mats.ceramicAged : mats.chrome,
        );
        knob.rotation.x = Math.PI / 2;
        knob.position.set(kx, f.h - 0.058, f.d * 0.5 + 0.022);
        root.add(knob);
      }

      // Framed multi-part drop-down oven door (pivots around bottom X axis!)
      const doorH = f.h - 0.125;
      const doorPivot = new THREE.Group();
      doorPivot.position.set(0, 0.008, f.d * 0.5);
      // 4 perimeter door frame rails so the viewing glass window is truly see-through into the lit cavity!
      const railW = f.w * 0.12;
      const railH = doorH * 0.16;
      doorPivot.add(makeRoundedBox(f.w - 0.008, railH, 0.032, 0.004, 1, bodyMat, 0, doorH - railH * 0.5, 0, true, true));
      doorPivot.add(makeRoundedBox(f.w - 0.008, railH, 0.032, 0.004, 1, bodyMat, 0, railH * 0.5, 0, true, true));
      doorPivot.add(makeBox(railW, doorH - railH * 1.8, 0.032, bodyMat, -f.w * 0.5 + railW * 0.5, doorH * 0.5, 0, true, true));
      doorPivot.add(makeBox(railW, doorH - railH * 1.8, 0.032, bodyMat, f.w * 0.5 - railW * 0.5, doorH * 0.5, 0, true, true));
      // Viewing glass window (smudged/opaque on worn Caribbean #2 vs crisp dark clearcoat glass on clean ovens!)
      const glassMat = isWorn ? ctx.wornGlassMat : mats.darkGlass;
      doorPivot.add(makeBox(f.w - railW * 1.9, doorH - railH * 1.9, 0.016, glassMat, 0, doorH * 0.5, 0.002));
      // Real photographed oven front face when faceSnapFile is provided (swings open with door!)
      if (f.faceSnapFile && ctx.resolveSnapUrl) {
        const photoMat = mats.photoSurface(ctx.resolveSnapUrl(f.faceSnapFile), isWorn ? 0.44 : 0.2, isWorn ? 0.16 : 0.34);
        const facePlane = new THREE.Mesh(
          new THREE.PlaneGeometry(Math.max(0.1, f.w - 0.02), Math.max(0.1, doorH - 0.02)),
          photoMat,
        );
        facePlane.position.set(0, doorH * 0.5, 0.018);
        doorPivot.add(facePlane);
      }
      // Sculpted tubular bar handle + standoffs
      const hMat = isWorn ? mats.wornSteel : mats.chrome;
      const handleBar = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, f.w * 0.8, 12), hMat);
      handleBar.rotation.z = Math.PI / 2;
      handleBar.position.set(0, doorH - 0.045, 0.044);
      doorPivot.add(handleBar);
      doorPivot.add(makeBox(0.018, 0.018, 0.036, hMat, -f.w * 0.34, doorH - 0.045, 0.024));
      doorPivot.add(makeBox(0.018, 0.018, 0.036, hMat, f.w * 0.34, doorH - 0.045, 0.024));
      root.add(doorPivot);
      animPart = doorPivot;
      break;
    }

    case 'fridge_tall': {
      addContactShadow(root, mats, f.w, f.d, 0, 0, 0.004);
      const fMat = f.style === 'integrated_walnut'
        ? mats.walnutDark
        : f.style === 'integrated_white'
          ? mats.whiteGloss
          : f.style === 'dark'
            ? mats.blackMetal
            : mats.cleanSteel;
      // Bright recessed interior revealed on open
      root.add(makeBox(f.w - 0.01, f.h, f.d - 0.05, mats.whiteMatte, 0, f.h * 0.5, -0.025, true, true));
      root.add(makeBox(f.w * 0.72, 0.018, 0.04, mats.warmLed, 0, f.h - 0.05, 0));
      for (const sy of [0.46, 0.86, 1.24, 1.58]) {
        root.add(makeBox(f.w * 0.88, 0.014, f.d * 0.74, mats.clearGlass, 0, sy, 0));
      }
      const pivot = new THREE.Group();
      pivot.position.set(-f.w * 0.5, 0, f.d * 0.5);
      // Upper fridge & lower freezer subtle split groove
      pivot.add(makeRoundedBox(f.w, f.h * 0.65, 0.046, 0.008, 1, fMat, f.w * 0.5, f.h * 0.675, 0, true, true));
      pivot.add(makeRoundedBox(f.w, f.h * 0.34, 0.046, 0.008, 1, fMat, f.w * 0.5, f.h * 0.17, 0, true, true));
      // Tall brushed chrome bar handle + digital temp display
      const hBar = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.52, 12), mats.chrome);
      hBar.position.set(f.w - 0.065, f.h * 0.6, 0.044);
      pivot.add(hBar);
      pivot.add(makeBox(0.018, 0.018, 0.032, mats.chrome, f.w - 0.065, f.h * 0.6 + 0.22, 0.024));
      pivot.add(makeBox(0.018, 0.018, 0.032, mats.chrome, f.w - 0.065, f.h * 0.6 - 0.22, 0.024));
      if (f.style !== 'integrated_walnut' && f.style !== 'integrated_white') {
        pivot.add(makeBox(0.09, 0.14, 0.012, mats.blackMetal, f.w * 0.5, f.h * 0.72, 0.022));
        pivot.add(makeBox(0.055, 0.025, 0.014, ctx.blueDisplayMat, f.w * 0.5, f.h * 0.74, 0.024));
      }
      root.add(pivot);
      animPart = pivot;
      break;
    }

    case 'washer_dryer': {
      addContactShadow(root, mats, f.w, f.d, 0, 0, 0.004);
      // Detailed LG 2-in-1 Front-load Washer/Dryer with stainless recessed drum & chrome porthole!
      root.add(makeRoundedBox(f.w, f.h, f.d - 0.02, 0.012, 2, mats.whiteGloss, 0, f.h * 0.5, -0.01, true, true));
      // Top control fascia + detergent drawer + LED display + chrome program dial
      root.add(makeRoundedBox(f.w - 0.02, 0.145, 0.024, 0.005, 1, mats.whiteMatte, 0, f.h - 0.082, f.d * 0.5 - 0.004));
      root.add(makeBox(0.16, 0.095, 0.026, mats.whiteGloss, -f.w * 0.3, f.h - 0.082, f.d * 0.5));
      root.add(makeBox(0.14, 0.05, 0.026, mats.blackMetal, f.w * 0.26, f.h - 0.082, f.d * 0.5));
      root.add(makeBox(0.08, 0.02, 0.028, ctx.blueDisplayMat, f.w * 0.26, f.h - 0.082, f.d * 0.5 + 0.002));
      const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.042, 0.028, 20), mats.chrome);
      dial.rotation.x = Math.PI / 2;
      dial.position.set(0, f.h - 0.082, f.d * 0.5 + 0.016);
      root.add(dial);

      // Visible recessed metallic stainless drum cavity behind porthole
      const drumCavity = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.14, 24), mats.cleanSteel);
      drumCavity.rotation.x = Math.PI / 2;
      drumCavity.position.set(0, f.h * 0.43, f.d * 0.5 - 0.07);
      root.add(drumCavity);

      // Hinged circular chrome porthole door + tinted curved glass
      const pivot = new THREE.Group();
      pivot.position.set(-0.21, f.h * 0.43, f.d * 0.5 + 0.012);
      const outerRing = new THREE.Mesh(new THREE.TorusGeometry(0.192, 0.026, 14, 28), mats.chrome);
      outerRing.position.set(0.21, 0, 0);
      pivot.add(outerRing);
      const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.168, 0.012, 10, 24), mats.blackMetal);
      innerRing.position.set(0.21, 0, 0.008);
      pivot.add(innerRing);
      const drumGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.15, 0.034, 24), mats.darkGlass);
      drumGlass.rotation.x = Math.PI / 2;
      drumGlass.position.set(0.21, 0, 0.004);
      pivot.add(drumGlass);
      root.add(pivot);
      // Real photographed washer front mapped behind 3D chrome porthole bezel when faceSnapFile is provided
      if (f.faceSnapFile && ctx.resolveSnapUrl) {
        const photoMat = mats.photoSurface(ctx.resolveSnapUrl(f.faceSnapFile), 0.26, 0.18);
        const facePlane = new THREE.Mesh(
          new THREE.PlaneGeometry(Math.max(0.1, f.w - 0.02), Math.max(0.1, f.h - 0.02)),
          photoMat,
        );
        facePlane.position.set(0, f.h * 0.5, f.d * 0.5 + 0.003);
        root.add(facePlane);
      }
      animPart = pivot;
      break;
    }

    case 'dishwasher': {
      // Electrolux / Miele / De Dietrich Dishwasher with recessed stainless tub & multi-wire dish racks!
      const isIntegrated = f.style === 'integrated';
      const bodyMat = isIntegrated ? cabMat : mats.whiteGloss;
      const t = 0.028;
      // Recessed hollow stainless tub
      root.add(makeBox(f.w, f.h, t, mats.cleanSteel, 0, f.h * 0.5, -f.d * 0.5 + t * 0.5));
      root.add(makeBox(t, f.h, f.d - 0.04, mats.cleanSteel, -f.w * 0.5 + t * 0.5, f.h * 0.5, -0.02));
      root.add(makeBox(t, f.h, f.d - 0.04, mats.cleanSteel, f.w * 0.5 - t * 0.5, f.h * 0.5, -0.02));
      root.add(makeBox(f.w, t, f.d - 0.04, mats.cleanSteel, 0, t * 0.5, -0.02));
      root.add(makeBox(f.w, t, f.d - 0.04, mats.cleanSteel, 0, f.h - t * 0.5, -0.02));

      // Lower & upper dish racks with plate tines
      for (const ry of [f.h * 0.28, f.h * 0.64]) {
        root.add(makeBox(f.w * 0.84, 0.014, f.d * 0.72, mats.taupeCabinet, 0, ry, 0));
        for (let p = -2; p <= 2; p++) {
          root.add(makeBox(0.008, 0.075, f.d * 0.52, mats.whiteMatte, p * (f.w * 0.14), ry + 0.04, 0));
        }
      }

      const pivot = new THREE.Group();
      pivot.position.set(0, 0.015, f.d * 0.5);
      pivot.add(makeRoundedBox(f.w - 0.006, f.h - 0.015, 0.032, 0.006, 1, bodyMat, 0, (f.h - 0.015) * 0.5, 0, true, true));
      if (!isIntegrated) {
        pivot.add(makeBox(f.w * 0.82, 0.055, 0.01, mats.blackMetal, 0, f.h - 0.07, 0.014));
        pivot.add(makeBox(0.07, 0.018, 0.012, ctx.blueDisplayMat, 0.1, f.h - 0.07, 0.016));
      }
      // Real photographed dishwasher front face when faceSnapFile is provided
      if (f.faceSnapFile && ctx.resolveSnapUrl) {
        const photoMat = mats.photoSurface(ctx.resolveSnapUrl(f.faceSnapFile), 0.24, 0.22);
        const facePlane = new THREE.Mesh(
          new THREE.PlaneGeometry(Math.max(0.1, f.w - 0.02), Math.max(0.1, f.h - 0.035)),
          photoMat,
        );
        facePlane.position.set(0, (f.h - 0.015) * 0.5, 0.018);
        pivot.add(facePlane);
      }
      pivot.add(makeRoundedBox(f.w * 0.62, 0.02, 0.034, 0.005, 1, mats.chrome, 0, f.h - 0.115, 0.026));
      root.add(pivot);
      animPart = pivot;
      break;
    }

    case 'microwave': {
      // Sleek countertop black-glass microwave with brushed handle & digital LED clock
      root.add(makeRoundedBox(f.w, f.h, f.d, 0.01, 2, mats.blackMetal, 0, f.h * 0.5, 0, true, true));
      // Mirrored dark glass door on left 74%
      const doorW = f.w * 0.72;
      root.add(makeRoundedBox(doorW, f.h * 0.84, 0.018, 0.005, 1, mats.darkGlass, -f.w * 0.12, f.h * 0.5, f.d * 0.5 + 0.002));
      // Brushed stainless vertical handle
      root.add(makeRoundedBox(0.016, f.h * 0.66, 0.032, 0.005, 1, mats.chrome, f.w * 0.21, f.h * 0.5, f.d * 0.5 + 0.02));
      // Right control panel + glowing cyan digital clock + keypad
      root.add(makeBox(f.w * 0.22, f.h * 0.84, 0.012, mats.blackMetal, f.w * 0.37, f.h * 0.5, f.d * 0.5 + 0.002));
      root.add(makeBox(f.w * 0.16, 0.032, 0.014, ctx.blueDisplayMat, f.w * 0.37, f.h * 0.74, f.d * 0.5 + 0.005));
      const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.022, 0.02, 14), mats.chrome);
      dial.rotation.x = Math.PI / 2;
      dial.position.set(f.w * 0.37, f.h * 0.36, f.d * 0.5 + 0.012);
      root.add(dial);
      break;
    }

    case 'wardrobe_hinge': {
      addContactShadow(root, mats, f.w, f.d, 0, 0, 0.004);
      const interiorMat = isDarkWood ? mats.walnutDark : mats.woodOakLight;
      root.add(makeBox(f.w, f.h, f.d - 0.032, interiorMat, 0, f.h * 0.5, -0.016, true, true));
      // Hanging rail + interior shelves + warm vertical LED strip
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, f.w * 0.9, 12), mats.chrome);
      rail.rotation.z = Math.PI / 2;
      rail.position.set(0, f.h * 0.72, 0.04);
      root.add(rail);
      root.add(makeBox(f.w * 0.92, 0.024, f.d * 0.8, interiorMat, 0, f.h * 0.82, -0.02));
      root.add(makeBox(f.w * 0.92, 0.024, f.d * 0.8, interiorMat, 0, 0.44, -0.02));
      root.add(makeBox(0.016, f.h * 0.72, 0.016, mats.warmLed, 0, f.h * 0.52, -f.d * 0.42));

      const dw = f.w * 0.492;
      const wMat = f.style === 'frosted' ? mats.frostedGlass : cabMat;
      const hMat = isDarkWood ? mats.goldBrass : mats.chrome;
      const p1 = new THREE.Group();
      p1.position.set(-f.w * 0.495, 0, f.d * 0.5);
      p1.add(makeRoundedBox(dw - 0.006, f.h - 0.02, 0.026, 0.005, 1, wMat, dw * 0.5, f.h * 0.5, 0, true, true));
      p1.add(makeRoundedBox(0.016, 0.34, 0.032, 0.004, 1, hMat, dw - 0.055, 1.15, 0.02));
      root.add(p1);

      const p2 = new THREE.Group();
      p2.position.set(f.w * 0.495, 0, f.d * 0.5);
      p2.add(makeRoundedBox(dw - 0.006, f.h - 0.02, 0.026, 0.005, 1, wMat, -dw * 0.5, f.h * 0.5, 0, true, true));
      p2.add(makeRoundedBox(0.016, 0.34, 0.032, 0.004, 1, hMat, -dw + 0.055, 1.15, 0.02));
      root.add(p2);
      animPart = p1;
      animPart2 = p2;
      break;
    }

    case 'wardrobe_slide': {
      addContactShadow(root, mats, f.w, f.d, 0, 0, 0.004);
      const interiorMat = isDarkWood ? mats.walnutDark : mats.taupeCabinet;
      root.add(makeBox(f.w, f.h, f.d - 0.04, interiorMat, 0, f.h * 0.5, -0.02, true, true));
      root.add(makeBox(f.w * 0.44, 0.72, f.d * 0.75, interiorMat, -f.w * 0.24, 0.36, -0.02));
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, f.w * 0.9, 12), mats.chrome);
      rail.rotation.z = Math.PI / 2;
      rail.position.set(0, f.h * 0.76, 0.04);
      root.add(rail);
      // Recessed warm wardrobe lighting strip
      root.add(makeBox(f.w * 0.86, 0.014, 0.02, mats.warmLed, 0, f.h - 0.06, 0.02));

      const dw = f.w * 0.51;
      const doorMat = f.style === 'white_glass' ? mats.whiteGloss : cabMat;
      const trimMat = isDarkWood ? mats.goldBrass : mats.chrome;
      root.add(makeRoundedBox(dw, f.h - 0.02, 0.026, 0.005, 1, doorMat, f.w * 0.24, f.h * 0.5, f.d * 0.46, true, true));
      const slider = new THREE.Group();
      slider.position.set(-f.w * 0.24, 0, f.d * 0.5);
      slider.add(makeRoundedBox(dw, f.h - 0.02, 0.026, 0.005, 1, doorMat, 0, f.h * 0.5, 0, true, true));
      slider.add(makeBox(0.022, f.h * 0.94, 0.036, trimMat, -dw * 0.465, f.h * 0.5, 0.014));
      root.add(slider);
      animPart = slider;
      break;
    }

    case 'shoe_bench_cabinet': {
      addContactShadow(root, mats, f.w, f.d, 0, 0, 0.004);
      root.add(makeRoundedBox(f.w, f.h - 0.12, f.d, 0.008, 1, mats.taupeCabinet, 0, 0.12 + (f.h - 0.12) * 0.5, 0, true, true));
      // Slim matte-black architectural frame legs
      for (const lx of [-f.w * 0.46, f.w * 0.46]) {
        for (const lz of [-f.d * 0.4, f.d * 0.4]) {
          root.add(makeBox(0.028, 0.13, 0.028, mats.blackMetal, lx, 0.065, lz));
        }
      }
      root.add(makeBox(f.w - 0.04, 0.026, 0.026, mats.blackMetal, 0, 0.12, f.d * 0.42));
      // Fold-down cushioned sitting bench compartment
      const benchPivot = new THREE.Group();
      benchPivot.position.set(f.w * 0.24, 0.18, f.d * 0.5);
      benchPivot.add(makeRoundedBox(f.w * 0.42, 0.48, 0.03, 0.006, 1, mats.taupeCabinet, 0, 0.24, 0, true, true));
      benchPivot.add(makeRoundedBox(f.w * 0.36, 0.4, 0.055, 0.016, 2, mats.fabricGrey, 0, 0.24, -0.028));
      root.add(benchPivot);
      animPart = benchPivot;
      break;
    }

    case 'display_cabinet': {
      addContactShadow(root, mats, f.w, f.d, 0, 0, 0.004);
      root.add(makeRoundedBox(f.w, f.h, f.d - 0.03, 0.006, 1, mats.walnutDark, 0, f.h * 0.5, -0.015, true, true));
      root.add(makeBox(0.018, f.h * 0.88, 0.018, mats.warmLed, -f.w * 0.43, f.h * 0.5, -f.d * 0.35));
      root.add(makeBox(0.018, f.h * 0.88, 0.018, mats.warmLed, f.w * 0.43, f.h * 0.5, -f.d * 0.35));
      for (let i = 1; i <= 3; i++) {
        const sy = (f.h / 4) * i;
        root.add(makeBox(f.w * 0.92, 0.022, f.d * 0.78, mats.walnutDark, 0, sy, -0.02));
        // Decorative ceramic vases & art objects inside illuminated showcase!
        const vase = makeLathe(
          [[0.01, 0], [0.045, 0], [0.06, 0.1], [0.032, 0.2], [0.038, 0.23]],
          14,
          i % 2 === 0 ? mats.ceramicPot : mats.goldBrass,
          (i - 2) * (f.w * 0.22),
          sy + 0.011,
          0.02,
        );
        root.add(vase);
      }
      const slider = new THREE.Group();
      slider.position.set(-f.w * 0.24, 0, f.d * 0.5);
      slider.add(makeBox(f.w * 0.5, f.h - 0.04, 0.018, mats.clearGlass, 0, f.h * 0.5, 0, false, false));
      slider.add(makeBox(f.w * 0.5, 0.035, 0.03, mats.blackMetal, 0, f.h - 0.02, 0));
      slider.add(makeBox(f.w * 0.5, 0.035, 0.03, mats.blackMetal, 0, 0.02, 0));
      root.add(slider);
      animPart = slider;
      break;
    }

    case 'bathtub': {
      // TRULY RECESSED HOLLOW SCULPTED ACRYLIC BATHTUB!
      // 4 contoured walls + sloped ergonomic backrest + glossy recessed inner floor
      // + chrome overflow ring + floor drain + deck-mounted mixer & handheld shower wand!
      addContactShadow(root, mats, f.w, f.d, 0, 0, 0.004);
      const tubMat = isWorn ? mats.ceramicAged : mats.ceramicNew;
      const apronMat = f.style === 'travertine' ? mats.wall('travertine_beige') : tubMat;
      const innerMat = isNew ? ctx.basinNewMat : ctx.basinWornMat;
      const hwMat = isWorn ? mats.wornSteel : mats.chrome;

      const rimThick = 0.095;
      const innerW = Math.max(0.4, f.w - rimThick * 2);
      const innerD = Math.max(0.32, f.d - rimThick * 2);
      const floorY = 0.13;

      // Outer apron shell built around hollow interior (4 perimeter walls + recessed inner bottom)
      root.add(makeBox(f.w, f.h - 0.03, rimThick, apronMat, 0, (f.h - 0.03) * 0.5, f.d * 0.5 - rimThick * 0.5, true, true));
      root.add(makeBox(f.w, f.h - 0.03, rimThick, apronMat, 0, (f.h - 0.03) * 0.5, -f.d * 0.5 + rimThick * 0.5, true, true));
      root.add(makeBox(rimThick, f.h - 0.03, innerD, apronMat, -f.w * 0.5 + rimThick * 0.5, (f.h - 0.03) * 0.5, 0, true, true));
      root.add(makeBox(rimThick, f.h - 0.03, innerD, apronMat, f.w * 0.5 - rimThick * 0.5, (f.h - 0.03) * 0.5, 0, true, true));

      // Contoured rounded acrylic top rim (4 beveled bars around the opening)
      root.add(makeRoundedBox(f.w, 0.048, rimThick + 0.015, 0.018, 2, tubMat, 0, f.h - 0.01, f.d * 0.5 - rimThick * 0.5, true, true));
      root.add(makeRoundedBox(f.w, 0.048, rimThick + 0.015, 0.018, 2, tubMat, 0, f.h - 0.01, -f.d * 0.5 + rimThick * 0.5, true, true));
      root.add(makeRoundedBox(rimThick + 0.015, 0.048, innerD + 0.02, 0.018, 2, tubMat, -f.w * 0.5 + rimThick * 0.5, f.h - 0.01, 0, true, true));
      root.add(makeRoundedBox(rimThick + 0.015, 0.048, innerD + 0.02, 0.018, 2, tubMat, f.w * 0.5 - rimThick * 0.5, f.h - 0.01, 0, true, true));

      // Glossy inner acrylic cavity walls + curved recessed basin floor
      root.add(makeBox(innerW, 0.03, innerD, innerMat, 0, floorY, 0, false, true));
      root.add(makeBox(innerW, f.h - floorY - 0.02, 0.022, innerMat, 0, floorY + (f.h - floorY) * 0.5, innerD * 0.5 - 0.011));
      root.add(makeBox(innerW, f.h - floorY - 0.02, 0.022, innerMat, 0, floorY + (f.h - floorY) * 0.5, -innerD * 0.5 + 0.011));
      root.add(makeBox(0.022, f.h - floorY - 0.02, innerD, innerMat, innerW * 0.5 - 0.011, floorY + (f.h - floorY) * 0.5, 0));

      // Sloped ergonomic backrest on the left (-X) end of tub!
      const backLen = Math.hypot(0.24, f.h - floorY - 0.02);
      const backrest = makeRoundedBox(0.035, backLen, innerD - 0.02, 0.012, 1, innerMat, -innerW * 0.5 + 0.12, floorY + (f.h - floorY) * 0.48, 0);
      backrest.rotation.z = 0.5;
      root.add(backrest);

      // Chrome pop-up floor drain + circular overflow ring on faucet end
      const drain = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.008, 18), hwMat);
      drain.position.set(innerW * 0.34, floorY + 0.018, 0);
      root.add(drain);
      const overflow = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.006, 8, 18), hwMat);
      overflow.rotation.y = Math.PI / 2;
      overflow.position.set(innerW * 0.5 - 0.024, f.h - 0.13, 0);
      root.add(overflow);

      // Deck-mounted chrome mixer + curved waterfall spout + handheld shower wand on flexible hose!
      const fx = f.w * 0.34;
      const fz = -f.d * 0.5 + rimThick * 0.5;
      root.add(makeRoundedBox(0.24, 0.032, 0.062, 0.008, 1, hwMat, fx, f.h + 0.03, fz, true, true));
      // Spout curving into tub
      root.add(
        makeTube(
          [
            [fx - 0.04, f.h + 0.035, fz],
            [fx - 0.04, f.h + 0.13, fz + 0.04],
            [fx - 0.04, f.h + 0.12, fz + 0.15],
          ],
          0.013,
          12,
          8,
          hwMat,
          true,
        ),
      );
      // Handheld shower wand seated on deck bracket + draped hose
      const wand = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.012, 0.16, 12), hwMat);
      wand.rotation.x = 0.25;
      wand.position.set(fx + 0.08, f.h + 0.1, fz + 0.02);
      root.add(wand);
      const hose = makeTube(
        [
          [fx + 0.08, f.h + 0.04, fz + 0.01],
          [fx + 0.12, f.h - 0.06, fz + 0.09],
          [fx + 0.04, f.h - 0.14, fz + 0.12],
          [fx + 0.02, f.h + 0.02, fz + 0.03],
        ],
        0.007,
        14,
        6,
        hwMat,
      );
      root.add(hose);
      break;
    }

    case 'toilet_bidet':
    case 'toilet_plain': {
      addContactShadow(root, mats, 0.46, 0.72, 0, 0.02, 0.004);
      const hasBidet = f.kind === 'toilet_bidet';
      const cerMat = isWorn ? mats.ceramicAged : mats.ceramicNew;

      // Sculpted cistern tank with rounded lid + dual-flush chrome button (or concealed wall-hung plate)
      if (f.style !== 'wall_hung') {
        root.add(makeRoundedBox(0.38, 0.42, 0.175, 0.028, 2, cerMat, 0, 0.61, -f.d * 0.35, true, true));
        root.add(makeRoundedBox(0.395, 0.035, 0.19, 0.014, 2, cerMat, 0, 0.825, -f.d * 0.35, true, true));
        const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.012, 16), mats.chrome);
        btn.position.set(0, 0.848, -f.d * 0.35);
        root.add(btn);
      } else {
        root.add(makeRoundedBox(0.23, 0.145, 0.016, 0.006, 1, mats.chrome, 0, 1.04, -f.d * 0.48));
        root.add(makeBox(0.07, 0.07, 0.02, mats.cleanSteel, -0.045, 1.04, -f.d * 0.476));
        root.add(makeBox(0.045, 0.07, 0.02, mats.cleanSteel, 0.045, 1.04, -f.d * 0.476));
      }

      // Smooth Lathe sculpted porcelain pedestal & oval bowl
      const ped = makeLathe(
        [
          [0.01, 0],
          [0.145, 0],
          [0.125, 0.12],
          [0.138, 0.28],
          [0.185, 0.42],
          [0.195, 0.455],
          [0.155, 0.455],
          [0.12, 0.32],
          [0.04, 0.24],
        ],
        24,
        cerMat,
        0,
        0,
        0.06,
        true,
        true,
      );
      ped.scale.set(0.92, 1, 1.24);
      root.add(ped);

      // Subtle water surface inside hollow bowl (revealed when lid lifts!)
      const water = new THREE.Mesh(new THREE.CircleGeometry(0.085, 16), mats.clearGlass);
      water.rotation.x = -Math.PI / 2;
      water.position.set(0, 0.29, 0.08);
      root.add(water);

      // Sculpted seat ring
      const seatRing = new THREE.Mesh(new THREE.TorusGeometry(0.148, 0.028, 10, 24), hasBidet ? mats.ceramicNew : cerMat);
      seatRing.rotation.x = Math.PI / 2;
      seatRing.scale.set(0.94, 1.24, 0.65);
      seatRing.position.set(0, 0.462, 0.065);
      root.add(seatRing);

      // Animated soft-close contoured lid
      const lidPivot = new THREE.Group();
      lidPivot.position.set(0, 0.478, -0.15);
      const lid = makeRoundedBox(0.36, 0.024, 0.44, 0.012, 2, hasBidet ? mats.ceramicNew : cerMat, 0, 0.008, 0.215, true, true);
      lidPivot.add(lid);
      root.add(lidPivot);
      animPart = lidPivot;

      if (hasBidet) {
        // UNMISTAKABLE NEW Electronic Bidet Side Control Arm + Glowing Green & Cyan LEDs + Nozzle + Hose!
        root.add(makeRoundedBox(0.115, 0.036, 0.23, 0.012, 2, mats.bidetPanel, 0.225, 0.468, 0.04, true, true));
        // Power / Eco / Wash status LEDs
        root.add(makeBox(0.026, 0.01, 0.024, mats.bidetLed, 0.235, 0.49, 0.1));
        root.add(makeBox(0.026, 0.01, 0.024, mats.waterFaucetGlow, 0.235, 0.49, 0.045));
        root.add(makeBox(0.026, 0.01, 0.024, ctx.ledBlueMat, 0.235, 0.49, -0.01));
        root.add(makeBox(0.065, 0.006, 0.045, mats.taupeCabinet, 0.23, 0.488, -0.055));
        // Chrome spray nozzle accent tucked under rear rim
        root.add(makeRoundedBox(0.026, 0.014, 0.055, 0.005, 1, mats.chrome, 0, 0.435, -0.06));
        // Flexible curved white water supply hose on left side + chrome wall valve
        const hose = makeTube(
          [
            [-0.17, 0.44, -0.14],
            [-0.25, 0.38, -0.18],
            [-0.27, 0.26, -0.22],
            [-0.21, 0.22, -0.34],
          ],
          0.01,
          14,
          8,
          mats.whiteMatte,
        );
        root.add(hose);
        const valve = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.03, 12), mats.chrome);
        valve.rotation.x = Math.PI / 2;
        valve.position.set(-0.21, 0.22, -0.35);
        root.add(valve);
      }
      break;
    }

    case 'vanity_glass_vessel': {
      // Signature Caribbean Master Bath: travertine stone counter, sculpted hollow green glass vessel bowl,
      // curved chrome mixer, soap dispenser, folded hand towel, AND backlit LED mirror!
      addContactShadow(root, mats, f.w * 0.92, f.d * 0.85, 0, 0, 0.004);
      root.add(makeRoundedBox(f.w, 0.085, f.d, 0.008, 2, mats.wall('travertine_beige'), 0, 0.78, 0, true, true));
      root.add(makeRoundedBox(f.w * 0.88, 0.34, f.d * 0.78, 0.006, 1, mats.honeyWood, 0, 0.56, -0.03, true, true));
      // Recessed drawer reveal line
      root.add(makeBox(f.w * 0.86, 0.008, 0.01, mats.blackMetal, 0, 0.56, f.d * 0.365));

      // Hollow sculpted green glass vessel sink via LatheGeometry!
      const vessel = makeLathe(
        [
          [0.01, 0],
          [0.11, 0],
          [0.17, 0.045],
          [0.215, 0.135],
          [0.2, 0.138],
          [0.155, 0.055],
          [0.095, 0.016],
          [0.01, 0.016],
        ],
        28,
        mats.greenVesselGlass,
        0,
        0.822,
        0.04,
        true,
        true,
      );
      root.add(vessel);
      // Chrome drain pop-up inside vessel
      const drain = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.01, 14), mats.chrome);
      drain.position.set(0, 0.84, 0.04);
      root.add(drain);

      // Tall sculpted chrome vessel mixer
      const tapZ = -f.d * 0.35;
      root.add(makeTube([[0, 0.82, tapZ], [0, 1.03, tapZ], [0, 1.06, tapZ + 0.07], [0, 1.02, tapZ + 0.15]], 0.012, 14, 8, mats.chrome, true));
      // Liquid soap bottle + folded fluffy white hand towel
      root.add(makeLathe([[0.01, 0], [0.028, 0], [0.03, 0.1], [0.016, 0.13]], 12, mats.ceramicPot, -f.w * 0.34, 0.822, 0.02));
      root.add(makeRoundedBox(0.18, 0.032, 0.14, 0.012, 2, mats.towelWhite, f.w * 0.33, 0.838, 0.04, false, true));

      // Backlit glowing LED mirror above vanity!
      const mw = f.w * 0.92;
      const mh = 0.92;
      root.add(makeBox(mw + 0.04, mh + 0.04, 0.016, mats.warmLed, 0, 1.56, -f.d * 0.475));
      root.add(makeRoundedBox(mw, mh, 0.024, 0.008, 1, mats.mirrorGlass, 0, 1.56, -f.d * 0.458));
      break;
    }

    case 'vanity_modern': {
      addContactShadow(root, mats, f.w * 0.92, f.d * 0.85, 0, 0, 0.004);
      const topMat = f.style === 'black_granite' ? mats.blackGranite : mats.creamQuartz;
      const bodyMat = f.style === 'walnut' ? mats.walnutDark : mats.whiteGloss;
      root.add(makeRoundedBox(f.w, 0.42, f.d - 0.03, 0.008, 1, bodyMat, 0, 0.58, -0.01, true, true));
      root.add(makeBox(f.w - 0.02, 0.008, 0.012, mats.blackMetal, 0, 0.58, f.d * 0.48));
      root.add(makeRoundedBox(f.w + 0.02, 0.056, f.d + 0.02, 0.006, 1, topMat, 0, 0.82, 0, true, true));

      // Sculpted hollow ceramic countertop basin
      const basin = makeLathe(
        [
          [0.01, 0],
          [0.16, 0],
          [0.21, 0.085],
          [0.195, 0.09],
          [0.15, 0.02],
          [0.01, 0.02],
        ],
        24,
        mats.ceramicNew,
        0,
        0.848,
        0.02,
        true,
        true,
      );
      basin.scale.set(1.22, 1, 0.86);
      root.add(basin);
      const drain = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.01, 14), mats.chrome);
      drain.position.set(0, 0.87, 0.02);
      root.add(drain);

      // Angled chrome mixer + soap bottle + folded hand towel
      const tapZ = -f.d * 0.32;
      root.add(makeTube([[0, 0.845, tapZ], [0, 0.98, tapZ], [0, 1.0, tapZ + 0.11]], 0.011, 12, 8, mats.chrome, true));
      root.add(makeLathe([[0.01, 0], [0.026, 0], [0.028, 0.1], [0.014, 0.125]], 12, mats.ceramicPot, -f.w * 0.34, 0.848, 0.02));
      root.add(makeRoundedBox(0.16, 0.03, 0.13, 0.01, 2, mats.towelWhite, f.w * 0.34, 0.864, 0.04));

      // Backlit reflective mirror cabinet with warm LED perimeter halo
      const mirrorPivot = new THREE.Group();
      mirrorPivot.position.set(-f.w * 0.46, 1.12, -f.d * 0.38);
      mirrorPivot.add(makeBox(f.w * 0.92, 0.84, 0.11, bodyMat, f.w * 0.46, 0.42, -0.008, true, true));
      mirrorPivot.add(makeBox(f.w * 0.92, 0.84, 0.014, mats.mirrorGlass, f.w * 0.46, 0.42, 0.052));
      root.add(mirrorPivot);
      // Top & bottom warm indirect LED wash
      root.add(makeBox(f.w * 0.92, 0.018, 0.03, mats.warmLed, 0, 1.98, -f.d * 0.4));
      root.add(makeBox(f.w * 0.92, 0.014, 0.025, mats.warmLed, 0, 1.105, -f.d * 0.4));
      animPart = mirrorPivot;
      break;
    }

    case 'shower_stall': {
      // Frameless tempered glass shower stall with chrome wall clamps, vertical handle,
      // rain shower + handheld hose + stainless floor drain + recessed shampoo wall niche!
      const glassMat = mats.clearGlass;
      // Low waterproof tiled curb & stainless linear floor drain
      root.add(makeRoundedBox(f.w, 0.042, 0.055, 0.006, 1, mats.whiteMatte, 0, 0.021, f.d * 0.5, false, true));
      root.add(makeBox(f.w * 0.55, 0.006, 0.065, mats.chrome, 0, 0.004, -f.d * 0.25));

      // Fixed side tempered glass panel + polished chrome wall clamps
      root.add(makeBox(0.016, f.h, f.d, glassMat, -f.w * 0.5, f.h * 0.5, 0, false, false));
      for (const cy of [0.32, f.h - 0.28]) {
        root.add(makeRoundedBox(0.048, 0.048, 0.048, 0.006, 1, mats.chrome, -f.w * 0.5, cy, -f.d * 0.48));
        root.add(makeRoundedBox(0.048, 0.048, 0.048, 0.006, 1, mats.chrome, -f.w * 0.5, cy, f.d * 0.48));
      }

      // Hinged frameless front glass door + vertical chrome pull handle
      const doorPivot = new THREE.Group();
      doorPivot.position.set(-f.w * 0.5, 0, f.d * 0.5);
      doorPivot.add(makeBox(f.w * 0.96, f.h, 0.016, glassMat, f.w * 0.48, f.h * 0.5, 0, false, false));
      const pullBar = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.42, 12), mats.chrome);
      pullBar.position.set(f.w * 0.86, 1.08, 0.036);
      doorPivot.add(pullBar);
      doorPivot.add(makeBox(0.016, 0.016, 0.044, mats.chrome, f.w * 0.86, 1.25, 0.014));
      doorPivot.add(makeBox(0.016, 0.016, 0.044, mats.chrome, f.w * 0.86, 0.91, 0.014));
      root.add(doorPivot);

      // Chrome rain shower column + overhead circular rain head + thermostatic mixer + handheld wand & hose
      const backZ = -f.d * 0.46;
      const riser = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.38, 12), mats.chrome);
      riser.position.set(0, 1.54, backZ);
      root.add(riser);
      root.add(makeTube([[0, 2.22, backZ], [0, 2.24, backZ + 0.16], [0, 2.18, backZ + 0.28]], 0.011, 12, 8, mats.chrome));
      const rainHead = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.115, 0.016, 22), mats.chrome);
      rainHead.position.set(0, 2.17, backZ + 0.28);
      root.add(rainHead);
      // Thermostatic bar mixer
      const mixer = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.24, 14), mats.chrome);
      mixer.rotation.z = Math.PI / 2;
      mixer.position.set(0, 1.06, backZ + 0.04);
      root.add(mixer);
      // Handheld shower wand + curved flexible hose
      const handWand = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.011, 0.18, 12), mats.chrome);
      handWand.rotation.x = 0.28;
      handWand.position.set(0.15, 1.24, backZ + 0.06);
      root.add(handWand);
      root.add(
        makeTube(
          [
            [0.06, 1.04, backZ + 0.04],
            [0.14, 0.72, backZ + 0.08],
            [0.18, 0.94, backZ + 0.07],
            [0.15, 1.15, backZ + 0.05],
          ],
          0.007,
          14,
          6,
          mats.chrome,
        ),
      );

      // Recessed illuminated shampoo wall niche with minimalist bottles
      root.add(makeBox(0.36, 0.26, 0.04, mats.blackMetal, -0.24, 1.24, backZ + 0.01));
      root.add(makeBox(0.32, 0.01, 0.02, mats.warmLed, -0.24, 1.355, backZ + 0.02));
      for (let b = 0; b < 3; b++) {
        const bottle = new THREE.Mesh(
          new THREE.CylinderGeometry(0.024, 0.026, 0.14 + (b % 2) * 0.03, 12),
          b === 1 ? mats.ceramicPot : mats.honeyWood,
        );
        bottle.position.set(-0.33 + b * 0.09, 1.19 + (b % 2) * 0.015, backZ + 0.025);
        root.add(bottle);
      }

      animPart = doorPivot;
      break;
    }

    case 'curtain': {
      // Luxury dual-layer drapery: recessed ceiling pelmet box + inner sheer white voile +
      // smoothly pleated sinusoidal outer drape panels!
      const cMat = f.style === 'gold' ? mats.fabricCurtainGold : mats.fabricCurtain;
      // Recessed ceiling pelmet / cornice box hiding the curtain track
      root.add(makeBox(f.w + 0.14, 0.11, 0.18, mats.whiteMatte, 0, f.h - 0.04, 0, false, true));
      root.add(makeBox(f.w + 0.04, 0.018, 0.025, mats.cleanSteel, 0, f.h - 0.085, 0.02));

      // Translucent sheer white inner voile layer softly diffusing window light
      const sheer = makePleatedCurtainMesh(f.w * 0.98, f.h - 0.1, 1, 12, 0.035, mats.sheerCurtain);
      sheer.position.set(-f.w * 0.49, 0.02, -0.045);
      sheer.castShadow = false;
      root.add(sheer);

      // Left sinusoidal draped blackout panel (anchored at -f.w/2, extends +X)
      const leftPanel = new THREE.Group();
      leftPanel.position.set(-f.w * 0.5, 0.015, 0.025);
      leftPanel.add(makePleatedCurtainMesh(f.w * 0.505, f.h - 0.095, 1, 7, 0.075, cMat));
      root.add(leftPanel);

      // Right sinusoidal draped blackout panel (anchored at +f.w/2, extends -X)
      const rightPanel = new THREE.Group();
      rightPanel.position.set(f.w * 0.5, 0.015, 0.025);
      rightPanel.add(makePleatedCurtainMesh(f.w * 0.505, f.h - 0.095, -1, 7, 0.075, cMat));
      root.add(rightPanel);

      animPart = leftPanel;
      animPart2 = rightPanel;
      break;
    }

    case 'blinds': {
      // Modern recessed cassette venetian/zebra blinds with slim headrail, slats & weighted bottom bar
      const bMat = f.style === 'brown' ? mats.walnutDark : mats.taupeCabinet;
      root.add(makeRoundedBox(f.w + 0.04, 0.068, 0.078, 0.008, 1, mats.whiteMatte, 0, f.h - 0.02, 0));
      const slatGroup = new THREE.Group();
      slatGroup.position.set(0, f.h - 0.04, 0);
      const spanH = f.h - 0.06;
      const count = Math.min(20, Math.max(9, Math.round(spanH * 9)));
      const step = spanH / count;
      for (let i = 0; i < count; i++) {
        const slat = makeBox(f.w - 0.02, step * 0.58, 0.026, bMat, 0, -(i + 0.5) * step, 0, false, true);
        slat.rotation.x = 0.22;
        slatGroup.add(slat);
      }
      // Weighted bottom rail bar
      slatGroup.add(makeRoundedBox(f.w - 0.01, 0.028, 0.032, 0.006, 1, mats.cleanSteel, 0, -spanH, 0));
      root.add(slatGroup);
      animPart = slatGroup;
      break;
    }

    case 'sofa_l': {
      // Photorealistic multi-cushion L-shape luxury sectional sofa with beveled RoundedBox cushions,
      // tapered metal legs, colorful throw pillows, draped linen blanket & grounded contact shadow!
      addContactShadow(root, mats, f.w * 1.04, f.d * 1.04, 0, 0, 0.004);
      const sMat = mats.fabricGrey;
      const mainD = f.d * 0.48;
      const mainZ = -f.d * 0.26;
      const chaiseW = f.w * 0.38;
      const chaiseD = f.d * 0.54;
      const chaiseX = f.w * 0.31;
      const chaiseZ = f.d * 0.22;

      // Slim dark metal/wood base legs lifting frame 11cm off floor
      for (const [lx, lz] of [
        [-f.w * 0.46, mainZ - mainD * 0.4],
        [f.w * 0.46, mainZ - mainD * 0.4],
        [-f.w * 0.46, mainZ + mainD * 0.4],
        [chaiseX - chaiseW * 0.42, chaiseZ + chaiseD * 0.42],
        [chaiseX + chaiseW * 0.42, chaiseZ + chaiseD * 0.42],
      ]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.012, 0.12, 10), mats.blackMetal);
        leg.position.set(lx, 0.06, lz);
        root.add(leg);
      }

      // Upholstered lower plinth deck
      root.add(makeRoundedBox(f.w, 0.16, mainD, 0.024, 2, sMat, 0, 0.19, mainZ, true, true));
      root.add(makeRoundedBox(chaiseW, 0.16, chaiseD, 0.024, 2, sMat, chaiseX, 0.19, chaiseZ, true, true));

      // 3 distinct plush beveled seat cushions + extended chaise cushion
      const seatW = (f.w - 0.22) / 3;
      for (let i = 0; i < 3; i++) {
        const sx = -f.w * 0.5 + 0.16 + seatW * (i + 0.5);
        const isChaise = i === 2;
        const cD = isChaise ? f.d * 0.94 : mainD * 0.92;
        const cZ = isChaise ? 0.02 : mainZ + 0.04;
        root.add(makeRoundedBox(seatW - 0.02, 0.16, cD, 0.045, 3, sMat, sx, 0.34, cZ, true, true));
      }

      // Sculpted outer back frame + 3 slightly reclined plush backrest pillows
      root.add(makeRoundedBox(f.w, 0.54, 0.14, 0.03, 2, sMat, 0, 0.46, -f.d * 0.45, true, true));
      for (let i = 0; i < 3; i++) {
        const sx = -f.w * 0.5 + 0.16 + seatW * (i + 0.5);
        const bc = makeRoundedBox(seatW - 0.03, 0.38, 0.17, 0.055, 3, sMat, sx, 0.56, -f.d * 0.34, true, true);
        bc.rotation.x = -0.15;
        root.add(bc);
      }

      // Sculpted rounded armrest on left
      root.add(makeRoundedBox(0.18, 0.46, mainD, 0.05, 3, sMat, -f.w * 0.5 + 0.09, 0.36, mainZ, true, true));

      // 4 angled decorative throw pillows
      const pillowSpecs: Array<[number, number, number, number, THREE.Material]> = [
        [-f.w * 0.36, 0.53, mainZ - 0.06, 0.25, mats.pillowAccent],
        [-f.w * 0.22, 0.52, mainZ - 0.1, -0.18, mats.fabricCream],
        [f.w * 0.12, 0.52, mainZ - 0.1, 0.14, mats.linenThrow],
        [f.w * 0.36, 0.53, mainZ - 0.08, -0.26, mats.pillowAccent],
      ];
      for (const [px, py, pz, ry, pMat] of pillowSpecs) {
        const p = makeRoundedBox(0.38, 0.34, 0.12, 0.05, 2, pMat, px, py, pz, true, true);
        p.rotation.set(-0.22, ry, 0.06);
        root.add(p);
      }

      // Casually draped woven throw blanket over chaise edge
      root.add(makeRoundedBox(chaiseW * 0.72, 0.04, 0.46, 0.018, 2, mats.linenThrow, chaiseX, 0.43, chaiseZ + chaiseD * 0.18, false, true));
      root.add(makeRoundedBox(chaiseW * 0.72, 0.22, 0.04, 0.016, 2, mats.linenThrow, chaiseX, 0.32, chaiseZ + chaiseD * 0.44, false, true));
      break;
    }

    case 'sofa_curved': {
      // Sculptural luxury curved cream bouclé designer sofa (Corals!) with brass plinth,
      // rounded continuous curved cushions, 4 accent pillows & draped throw!
      addContactShadow(root, mats, f.w * 1.08, 1.35, 0, 0.2, 0.004);
      const sMat = mats.fabricCream;
      const segs = 7;
      for (let i = 0; i < segs; i++) {
        const t = i / (segs - 1) - 0.5;
        const a = t * 1.15;
        const px = Math.sin(a) * (f.w * 0.46);
        const pz = (1 - Math.cos(a)) * 0.48;
        // Subtle recessed brushed brass plinth
        const plinth = makeRoundedBox(f.w * 0.22, 0.07, 0.72, 0.01, 1, mats.goldBrass, px, 0.035, pz);
        plinth.rotation.y = -a;
        root.add(plinth);
        // Plush rounded bouclé seat deck & bolster cushion
        const seat = makeRoundedBox(f.w * 0.23, 0.34, 0.82, 0.085, 3, sMat, px, 0.24, pz, true, true);
        seat.rotation.y = -a;
        root.add(seat);
        // Curved wrap-around sculptural rounded backrest
        const bx = px - Math.sin(a) * 0.29;
        const bz = pz - Math.cos(a) * 0.29;
        const back = makeRoundedBox(f.w * 0.24, 0.46, 0.24, 0.095, 3, sMat, bx, 0.52, bz, true, true);
        back.rotation.y = -a;
        root.add(back);
      }
      // 4 contrasting designer pillows (terracotta/accent + tan leather + linen)
      const pAngles = [-0.42, -0.16, 0.16, 0.42];
      const pMats = [mats.pillowAccent, mats.leatherTan, mats.linenThrow, mats.pillowAccent];
      for (let i = 0; i < 4; i++) {
        const a = pAngles[i];
        const px = Math.sin(a) * (f.w * 0.42);
        const pz = (1 - Math.cos(a)) * 0.44 - Math.cos(a) * 0.1;
        const pil = makeRoundedBox(0.36, 0.32, 0.12, 0.05, 2, pMats[i], px, 0.53, pz, true, true);
        pil.rotation.set(-0.2, -a + (i % 2 === 0 ? 0.18 : -0.18), 0.05);
        root.add(pil);
      }
      // Draped linen throw blanket on right curve
      const dr = makeRoundedBox(0.42, 0.04, 0.58, 0.018, 2, mats.linenThrow, f.w * 0.34, 0.42, 0.18);
      dr.rotation.y = -0.45;
      root.add(dr);
      break;
    }

    case 'sofa_compact': {
      addContactShadow(root, mats, f.w * 1.05, f.d * 1.08, 0, 0, 0.004);
      const sMat = mats.fabricGrey;
      // 4 tapered legs
      for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.012, 0.13, 10), mats.walnutDark);
        leg.position.set(lx * (f.w * 0.44), 0.065, lz * (f.d * 0.4));
        root.add(leg);
      }
      root.add(makeRoundedBox(f.w, 0.15, f.d, 0.025, 2, sMat, 0, 0.19, 0, true, true));
      // Twin rounded seat & backrest cushions
      const cw = (f.w - 0.32) * 0.5;
      for (const side of [-1, 1]) {
        root.add(makeRoundedBox(cw - 0.016, 0.16, f.d * 0.88, 0.048, 3, sMat, side * cw * 0.5, 0.33, 0.04, true, true));
        const bc = makeRoundedBox(cw - 0.02, 0.38, 0.16, 0.055, 3, sMat, side * cw * 0.5, 0.56, -f.d * 0.34, true, true);
        bc.rotation.x = -0.14;
        root.add(bc);
      }
      root.add(makeRoundedBox(f.w, 0.52, 0.13, 0.03, 2, sMat, 0, 0.45, -f.d * 0.44, true, true));
      root.add(makeRoundedBox(0.16, 0.46, f.d, 0.048, 3, sMat, -f.w * 0.5 + 0.08, 0.36, 0, true, true));
      root.add(makeRoundedBox(0.16, 0.46, f.d, 0.048, 3, sMat, f.w * 0.5 - 0.08, 0.36, 0, true, true));
      // 3 throw pillows
      const p1 = makeRoundedBox(0.35, 0.32, 0.11, 0.048, 2, mats.pillowAccent, -f.w * 0.3, 0.52, -f.d * 0.18, true, true);
      p1.rotation.set(-0.2, 0.25, 0.06);
      root.add(p1);
      const p2 = makeRoundedBox(0.34, 0.3, 0.11, 0.048, 2, mats.fabricCream, f.w * 0.28, 0.52, -f.d * 0.18, true, true);
      p2.rotation.set(-0.2, -0.25, -0.05);
      root.add(p2);
      break;
    }

    case 'armchair': {
      addContactShadow(root, mats, f.w * 1.08, f.d * 1.08, 0, 0, 0.004);
      const aMat =
        f.style === 'magenta'
          ? mats.fabricMagenta
          : f.style === 'red'
            ? mats.leatherRed
            : f.style === 'tan'
              ? mats.leatherTan
              : mats.fabricCream;
      // 4 angled tapered wooden legs
      for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.011, 0.2, 10), mats.walnutDark);
        leg.position.set(lx * (f.w * 0.38), 0.1, lz * (f.d * 0.36));
        leg.rotation.z = -lx * 0.1;
        leg.rotation.x = lz * 0.1;
        root.add(leg);
      }
      root.add(makeRoundedBox(f.w * 0.94, 0.18, f.d * 0.9, 0.05, 3, aMat, 0, 0.28, 0.02, true, true));
      const back = makeRoundedBox(f.w * 0.92, 0.46, 0.16, 0.055, 3, aMat, 0, 0.56, -f.d * 0.35, true, true);
      back.rotation.x = -0.16;
      root.add(back);
      root.add(makeRoundedBox(0.13, 0.36, f.d * 0.86, 0.045, 3, aMat, -f.w * 0.42, 0.42, 0, true, true));
      root.add(makeRoundedBox(0.13, 0.36, f.d * 0.86, 0.045, 3, aMat, f.w * 0.42, 0.42, 0, true, true));
      // Accent lumbar pillow
      const lumbar = makeRoundedBox(f.w * 0.55, 0.22, 0.09, 0.04, 2, mats.fabricCream, 0, 0.46, -f.d * 0.2, true, true);
      lumbar.rotation.x = -0.2;
      root.add(lumbar);
      break;
    }

    case 'dining_table': {
      addContactShadow(root, mats, f.w * 1.18, f.d * 1.45, 0, 0, 0.004);
      const topMat = f.style === 'dark_marble' ? mats.darkMarble : f.style === 'walnut' ? mats.walnutDark : mats.whiteGloss;
      const chairMat =
        f.style === 'leather_black' || f.style === 'dark_marble'
          ? mats.leatherBlack
          : f.style === 'red'
            ? mats.leatherRed
            : mats.fabricCream;

      // Beveled luxury stone/wood tabletop + chamfered underside apron
      root.add(makeRoundedBox(f.w, 0.046, f.d, 0.014, 2, topMat, 0, f.h - 0.023, 0, true, true));
      root.add(makeBox(f.w * 0.86, 0.032, f.d * 0.78, mats.blackMetal, 0, f.h - 0.056, 0));

      if (f.style === 'pedestal') {
        const ped = makeLathe(
          [
            [0.01, 0],
            [0.32, 0],
            [0.3, 0.03],
            [0.16, 0.08],
            [0.15, f.h - 0.08],
            [0.24, f.h - 0.05],
          ],
          20,
          mats.blackMetal,
          0,
          0,
          0,
          true,
          true,
        );
        root.add(ped);
        const brassRing = new THREE.Mesh(new THREE.TorusGeometry(0.305, 0.008, 8, 24), mats.goldBrass);
        brassRing.rotation.x = Math.PI / 2;
        brassRing.position.y = 0.032;
        root.add(brassRing);
      } else {
        for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.018, f.h - 0.05, 12), mats.blackMetal);
          leg.position.set(lx * (f.w * 0.42), (f.h - 0.05) * 0.5, lz * (f.d * 0.38));
          leg.rotation.z = -lx * 0.06;
          leg.rotation.x = lz * 0.06;
          leg.castShadow = true;
          root.add(leg);
        }
      }

      // Sculpted architectural table centerpiece: wooden tray + ceramic vase + botanical stems!
      root.add(makeRoundedBox(0.42, 0.018, 0.24, 0.006, 1, mats.woodOakLight, 0, f.h + 0.009, 0, false, true));
      const vase = makeLathe(
        [
          [0.01, 0],
          [0.05, 0],
          [0.072, 0.09],
          [0.042, 0.2],
          [0.048, 0.24],
          [0.038, 0.24],
        ],
        18,
        mats.ceramicPot,
        -0.06,
        f.h + 0.018,
        0,
        true,
        true,
      );
      root.add(vase);
      const miniLeafGeo = makeBotanicalLeafGeo(0.14, 0.08);
      for (let s = 0; s < 4; s++) {
        const ang = s * 1.55 + 0.4;
        const sx = -0.06 + Math.cos(ang) * 0.055;
        const sz = Math.sin(ang) * 0.055;
        root.add(makeTube([[-0.06, f.h + 0.22, 0], [sx, f.h + 0.38 + (s % 2) * 0.04, sz]], 0.004, 6, 5, mats.plantLeafDark));
        const lf = new THREE.Mesh(miniLeafGeo, s % 2 === 0 ? mats.plantLeaf : mats.plantLeafDark);
        lf.position.set(sx, f.h + 0.38 + (s % 2) * 0.04, sz);
        lf.rotation.set(0.7, ang, 0.2);
        root.add(lf);
      }
      // Small decorative bowl next to vase
      root.add(makeLathe([[0.01, 0], [0.04, 0], [0.062, 0.045], [0.055, 0.048]], 14, mats.ceramicNew, 0.1, f.h + 0.018, 0.02));

      // 4 sculpted ergonomic dining chairs with tapered angled legs & contoured upholstered backs
      const chairPositions: [number, number, number][] = [
        [-f.w * 0.26, -f.d * 0.62, 0],
        [f.w * 0.26, -f.d * 0.62, 0],
        [-f.w * 0.26, f.d * 0.62, Math.PI],
        [f.w * 0.26, f.d * 0.62, Math.PI],
      ];
      for (const [cx, cz, ry] of chairPositions) {
        const ch = new THREE.Group();
        ch.position.set(cx, 0, cz);
        ch.rotation.y = ry;
        ch.add(makeRoundedBox(0.45, 0.065, 0.43, 0.024, 2, chairMat, 0, 0.45, 0, true, true));
        const back = makeRoundedBox(0.44, 0.36, 0.06, 0.024, 2, chairMat, 0, 0.67, -0.19, true, true);
        back.rotation.x = -0.12;
        ch.add(back);
        for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.01, 0.44, 8), mats.blackMetal);
          leg.position.set(lx * 0.17, 0.22, lz * 0.16);
          leg.rotation.z = -lx * 0.07;
          leg.rotation.x = lz * 0.07;
          ch.add(leg);
        }
        root.add(ch);
      }
      break;
    }

    case 'coffee_table': {
      addContactShadow(root, mats, f.w * 1.15, f.d * 1.15, 0, 0, 0.004);
      const topMat = f.style === 'bronze' ? mats.bronzeMetal : f.style === 'dark_marble' ? mats.darkMarble : mats.woodOakLight;
      // Beveled tabletop cylinder + subtle chamfered lip
      const top = new THREE.Mesh(new THREE.CylinderGeometry(f.w * 0.5, f.w * 0.485, 0.036, 32), topMat);
      top.position.set(0, f.h - 0.018, 0);
      top.castShadow = true;
      top.receiveShadow = true;
      root.add(top);
      // Sculpted fluted/tapered pedestal base
      const base = makeLathe(
        [
          [0.01, 0],
          [f.w * 0.3, 0],
          [f.w * 0.27, 0.04],
          [f.w * 0.21, f.h * 0.5],
          [f.w * 0.24, f.h - 0.036],
        ],
        24,
        f.style === 'bronze' ? mats.bronzeMetal : mats.blackMetal,
        0,
        0,
        0,
        true,
        true,
      );
      root.add(base);
      // Stacked coffee-table art books + ceramic espresso cup!
      addTableBooksAndDeco(root, ctx, f.h, 0, 0, f.id);
      break;
    }

    case 'bed': {
      // Luxury hotel-grade layered bed: channeled upholstered headboard, timber/leather platform base,
      // thick beveled mattress, folded duvet cuff, woven foot throw blanket, 4 plump pillows & contact shadow!
      addContactShadow(root, mats, f.w * 1.06, f.d * 1.04, 0, 0, 0.004);
      const frameMat = f.style === 'leather' ? mats.leatherBlack : woodMat;
      const duvetMat = f.style === 'grey' ? mats.taupeCabinet : mats.fabricCream;
      const headboardMat = f.style === 'leather' ? mats.leatherBlack : mats.fabricGrey;

      // Slim corner feet + upholstered base frame
      for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.018, 0.09, 10), mats.walnutDark);
        leg.position.set(lx * (f.w * 0.45), 0.045, lz * (f.d * 0.46));
        root.add(leg);
      }
      root.add(makeRoundedBox(f.w, 0.22, f.d, 0.025, 2, frameMat, 0, 0.19, 0, true, true));

      // Tall luxury vertically channeled upholstered headboard with wood/brass outer surround
      const hbZ = -f.d * 0.5 + 0.055;
      root.add(makeRoundedBox(f.w + 0.08, 1.14, 0.075, 0.018, 2, frameMat, 0, 0.59, hbZ - 0.018, true, true));
      const channels = 6;
      const chW = (f.w - 0.04) / channels;
      for (let c = 0; c < channels; c++) {
        const cx = -f.w * 0.5 + 0.02 + chW * (c + 0.5);
        root.add(makeRoundedBox(chW - 0.012, 0.98, 0.065, 0.026, 2, headboardMat, cx, 0.65, hbZ + 0.016, true, true));
      }

      // Thick rounded crisp white mattress
      root.add(makeRoundedBox(f.w - 0.08, 0.24, f.d - 0.14, 0.05, 3, mats.mattressWhite, 0, 0.4, 0.03, true, true));

      // Plush layered duvet covering lower 72% with folded turn-down top cuff!
      const duvetLen = f.d * 0.68;
      const duvetZ = f.d * 0.5 - duvetLen * 0.5 - 0.02;
      root.add(makeRoundedBox(f.w - 0.01, 0.12, duvetLen, 0.048, 3, duvetMat, 0, 0.495, duvetZ, true, true));
      // Folded crisp white cuff edge at top of duvet
      root.add(makeRoundedBox(f.w - 0.02, 0.075, 0.16, 0.032, 2, mats.mattressWhite, 0, 0.54, duvetZ - duvetLen * 0.5 + 0.06, false, true));
      // Textured woven throw runner folded across foot of bed
      root.add(makeRoundedBox(f.w + 0.02, 0.055, 0.42, 0.022, 2, mats.linenThrow, 0, 0.545, f.d * 0.34, false, true));

      // 4 plump sculpted pillows: 2 tall upright sleeping pillows + 2 accent pillows in front!
      for (const side of [-1, 1]) {
        const up = makeRoundedBox(f.w * 0.39, 0.32, 0.15, 0.06, 3, mats.mattressWhite, side * f.w * 0.22, 0.62, -f.d * 0.35, true, true);
        up.rotation.x = -0.26;
        root.add(up);
        const acc = makeRoundedBox(f.w * 0.28, 0.24, 0.12, 0.05, 2, mats.pillowAccent, side * f.w * 0.18, 0.58, -f.d * 0.22, true, true);
        acc.rotation.set(-0.34, side * -0.14, 0);
        root.add(acc);
      }
      break;
    }

    case 'desk': {
      addContactShadow(root, mats, f.w * 1.04, f.d * 1.1, 0, 0, 0.004);
      const topMat = f.style === 'dark' ? mats.walnutDark : mats.whiteGloss;
      root.add(makeRoundedBox(f.w, 0.038, f.d, 0.008, 1, topMat, 0, f.h - 0.019, 0, true, true));
      // Slim architectural side trestle frames
      for (const sx of [-f.w * 0.45, f.w * 0.45]) {
        root.add(makeBox(0.032, f.h - 0.04, 0.032, mats.blackMetal, sx, (f.h - 0.04) * 0.5, -f.d * 0.42));
        root.add(makeBox(0.032, f.h - 0.04, 0.032, mats.blackMetal, sx, (f.h - 0.04) * 0.5, f.d * 0.42));
        root.add(makeBox(0.032, 0.028, f.d * 0.86, mats.blackMetal, sx, 0.04, 0));
      }
      // Sleek laptop + desk lamp on desktop so study corner looks lived-in!
      root.add(makeRoundedBox(0.32, 0.012, 0.22, 0.004, 1, mats.cleanSteel, -0.08, f.h + 0.006, 0.04));
      const screen = makeRoundedBox(0.32, 0.21, 0.009, 0.003, 1, mats.darkGlass, -0.08, f.h + 0.11, -0.075);
      screen.rotation.x = -0.18;
      root.add(screen);
      // Small desk chair tucked in front (+Z)
      const ch = new THREE.Group();
      ch.position.set(0.05, 0, f.d * 0.62);
      ch.rotation.y = Math.PI + 0.18;
      ch.add(makeRoundedBox(0.44, 0.06, 0.42, 0.022, 2, mats.fabricGrey, 0, 0.45, 0, true, true));
      ch.add(makeRoundedBox(0.42, 0.34, 0.055, 0.022, 2, mats.fabricGrey, 0, 0.65, -0.19, true, true));
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.36, 10), mats.blackMetal);
      stem.position.y = 0.24;
      ch.add(stem);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.025, 5), mats.blackMetal);
      base.position.y = 0.04;
      ch.add(base);
      root.add(ch);

      if (f.style === 'power_track') {
        root.add(makeRoundedBox(f.w * 1.08, 0.065, 0.028, 0.006, 1, mats.cleanSteel, 0, f.h + 0.22, -f.d * 0.5));
      }
      break;
    }

    case 'bookshelf': {
      addContactShadow(root, mats, f.w * 1.04, f.d * 1.08, 0, 0, 0.004);
      // Open architectural shelving carcass (sides + top + bottom + back + 4 shelves)
      const t = 0.026;
      const frameMat = isDarkWood ? mats.walnutDark : mats.whiteMatte;
      root.add(makeBox(t, f.h, f.d, frameMat, -f.w * 0.5 + t * 0.5, f.h * 0.5, 0, true, true));
      root.add(makeBox(t, f.h, f.d, frameMat, f.w * 0.5 - t * 0.5, f.h * 0.5, 0, true, true));
      root.add(makeBox(f.w, f.h, 0.014, frameMat, 0, f.h * 0.5, -f.d * 0.5 + 0.007));
      const shelfCount = 4;
      for (let s = 0; s <= shelfCount; s++) {
        const sy = 0.04 + (s / shelfCount) * (f.h - 0.06);
        root.add(makeBox(f.w - t, t, f.d, frameMat, 0, sy, 0, true, true));
        if (s < shelfCount) {
          // Tasteful curated hardcover books & ceramic objects on each shelf
          for (let c = 0; c < 4; c++) {
            const bMat = ctx.bookMats[(s * 3 + c) % ctx.bookMats.length];
            const bh = 0.18 + ((s + c) % 3) * 0.035;
            root.add(
              makeRoundedBox(
                f.w * 0.12,
                bh,
                f.d * 0.62,
                0.004,
                1,
                bMat,
                -f.w * 0.34 + c * (f.w * 0.16),
                sy + t * 0.5 + bh * 0.5,
                0.02,
              ),
            );
          }
          if (s % 2 === 1) {
            const pot = makeLathe([[0.01, 0], [0.045, 0], [0.055, 0.12], [0.035, 0.16]], 12, mats.ceramicPot, f.w * 0.32, sy + t * 0.5, 0.02);
            root.add(pot);
          }
        }
      }
      break;
    }

    case 'tv_console':
    case 'tv_wall': {
      // Luxury floating architectural media console + thin-bezel 65" OLED TV + soundbar + art books + warm under-glow!
      addContactShadow(root, mats, f.w * 1.04, f.d * 1.15, 0, 0, 0.004);
      const consoleMat = isDarkWood ? mats.walnutDark : f.style === 'white' ? mats.whiteGloss : mats.woodOakLight;
      const consH = f.kind === 'tv_wall' ? 0.34 : Math.min(0.46, Math.max(0.32, f.h));
      const consY = f.kind === 'tv_wall' ? 0.24 : 0.08;
      // Floating console body + dark shadow reveal drawers + warm indirect floor wash LED!
      root.add(makeRoundedBox(f.w, consH, f.d, 0.01, 2, consoleMat, 0, consY + consH * 0.5, 0, true, true));
      root.add(makeRoundedBox(f.w + 0.02, 0.022, f.d + 0.02, 0.005, 1, mats.darkMarble, 0, consY + consH + 0.01, 0, true, true));
      root.add(makeBox(f.w * 0.88, 0.012, 0.024, mats.warmLed, 0, consY - 0.006, 0.04));
      // Vertical fluted/drawer reveal seams
      for (const frac of [-0.18, 0.18]) {
        root.add(makeBox(0.008, consH - 0.03, 0.012, mats.blackMetal, f.w * frac, consY + consH * 0.5, f.d * 0.5 + 0.002));
      }
      if (f.kind === 'tv_console') {
        for (const lx of [-f.w * 0.44, f.w * 0.44]) {
          root.add(makeBox(0.028, 0.08, f.d * 0.72, mats.blackMetal, lx, 0.04, 0));
        }
      }

      // Slim black Dolby Atmos soundbar centered on console top
      const topY = consY + consH + 0.022;
      root.add(makeRoundedBox(Math.min(1.05, f.w * 0.52), 0.06, 0.09, 0.012, 2, mats.blackMetal, 0, topY + 0.03, 0.03, true, true));
      // Decorative art books + mini ceramic vase flanking soundbar
      addTableBooksAndDeco(root, ctx, topY, -f.w * 0.34, 0.02, f.id);
      const miniVase = makeLathe([[0.01, 0], [0.04, 0], [0.052, 0.11], [0.03, 0.19]], 14, mats.ceramicPot, f.w * 0.35, topY, -0.02, true, true);
      root.add(miniVase);

      // Wall-mounted ultra-thin-bezel 65" OLED TV!
      const tvW = Math.min(1.52, Math.max(1.18, f.w * 0.74));
      const tvH = tvW * 0.5625;
      const tvY = Math.max(topY + tvH * 0.5 + 0.24, 1.32);
      const tvZ = -f.d * 0.38;
      // Wall bracket + slim black frame + glossy reflective OLED panel
      root.add(makeBox(tvW * 0.45, tvH * 0.35, 0.035, mats.blackMetal, 0, tvY, tvZ - 0.025));
      root.add(makeRoundedBox(tvW + 0.022, tvH + 0.022, 0.024, 0.005, 1, mats.blackMetal, 0, tvY, tvZ, true, true));
      root.add(makeBox(tvW, tvH, 0.008, mats.darkGlass, 0, tvY, tvZ + 0.013));
      break;
    }

    case 'storage_rack': {
      addContactShadow(root, mats, f.w, f.d, 0, 0, 0.004);
      for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        root.add(makeBox(0.032, f.h, 0.032, mats.blackMetal, lx * (f.w * 0.48), f.h * 0.5, lz * (f.d * 0.48)));
      }
      for (let s = 0; s < 5; s++) {
        const sy = 0.14 + s * ((f.h - 0.24) / 4);
        root.add(makeBox(f.w, 0.024, f.d, mats.blackMetal, 0, sy, 0));
        if (s < 3) {
          // Neatly stacked fabric storage boxes on shelves
          root.add(makeRoundedBox(f.w * 0.38, 0.22, f.d * 0.78, 0.012, 1, mats.fabricCream, -f.w * 0.24, sy + 0.125, 0));
          root.add(makeRoundedBox(f.w * 0.38, 0.22, f.d * 0.78, 0.012, 1, mats.taupeCabinet, f.w * 0.24, sy + 0.125, 0));
        }
      }
      break;
    }

    case 'pendant_light': {
      // Sculptural luxury blown-glass chandelier globes (Corals!) or architectural track spotlights
      if (f.style === 'track') {
        root.add(makeBox(f.w, 0.026, 0.038, mats.blackMetal, 0, -0.013, 0));
        for (let i = -1.5; i <= 1.5; i += 1) {
          const sx = i * (f.w * 0.26);
          const spot = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.095, 14), mats.blackMetal);
          spot.rotation.x = 0.25;
          spot.position.set(sx, -0.075, 0);
          root.add(spot);
          const lens = new THREE.Mesh(new THREE.CircleGeometry(0.03, 12), mats.warmLed);
          lens.rotation.x = Math.PI / 2 + 0.25;
          lens.position.set(sx, -0.118, 0.012);
          root.add(lens);
        }
      } else {
        // Sleek brushed brass ceiling canopy + 3 staggered blown-glass outer globes with glowing filament core!
        root.add(makeRoundedBox(0.95, 0.026, 0.12, 0.008, 1, mats.goldBrass, 0, -0.013, 0));
        const drops: Array<[number, number]> = [[-0.3, f.h * 0.92], [0, f.h * 1.06], [0.3, f.h * 0.86]];
        for (const [ox, dh] of drops) {
          const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, dh, 8), mats.blackMetal);
          cord.position.set(ox, -dh * 0.5, 0);
          root.add(cord);
          const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.032, 0.04, 14), mats.goldBrass);
          cap.position.set(ox, -dh + 0.08, 0);
          root.add(cap);
          const innerBulb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 14, 12), mats.warmLed);
          innerBulb.position.set(ox, -dh, 0);
          root.add(innerBulb);
          const outerGlass = new THREE.Mesh(new THREE.SphereGeometry(0.115, 18, 14), mats.clearGlass);
          outerGlass.position.set(ox, -dh, 0);
          root.add(outerGlass);
        }
      }
      break;
    }

    case 'ac_linear': {
      // Flush architectural linear slot air-conditioning diffuser in ceiling
      root.add(makeBox(f.w + 0.05, 0.012, f.d + 0.05, mats.whiteMatte, 0, -0.006, 0));
      root.add(makeBox(f.w, 0.022, f.d * 0.35, mats.blackMetal, 0, -0.01, -f.d * 0.2));
      root.add(makeBox(f.w, 0.022, f.d * 0.35, mats.blackMetal, 0, -0.01, f.d * 0.2));
      break;
    }

    case 'bike_decor': {
      // Detailed road bike parked in Reflections #2 living room
      addContactShadow(root, mats, 1.4, 0.45, 0, 0, 0.004);
      for (const wx of [-0.48, 0.48]) {
        const tire = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.022, 10, 28), mats.blackMetal);
        tire.position.set(wx, 0.34, 0);
        root.add(tire);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.295, 0.008, 8, 24), mats.cleanSteel);
        rim.position.set(wx, 0.34, 0);
        root.add(rim);
      }
      // Diamond frame tubes + saddle + drop handlebars
      root.add(makeTube([[-0.48, 0.34, 0], [-0.06, 0.34, 0], [0.34, 0.72, 0], [-0.22, 0.72, 0], [-0.48, 0.34, 0]], 0.014, 16, 8, mats.blackMetal, true));
      root.add(makeTube([[-0.06, 0.34, 0], [-0.25, 0.84, 0]], 0.013, 8, 8, mats.blackMetal));
      root.add(makeRoundedBox(0.22, 0.036, 0.11, 0.012, 1, mats.leatherBlack, -0.26, 0.86, 0));
      root.add(makeTube([[0.48, 0.34, 0], [0.34, 0.84, 0]], 0.013, 8, 8, mats.blackMetal));
      root.add(makeTube([[0.34, 0.84, -0.18], [0.34, 0.84, 0.18]], 0.012, 8, 8, mats.blackMetal));
      break;
    }

    // ── NEW DRESSING FIXTURES (ZERO EMPTY WALLS OR CORNERS!) ───────────────────

    case 'rug': {
      // Soft textured woven area rug with subtle stitched perimeter border trim at y=0.006
      const rugMat = f.style === 'cream' ? mats.rugCream : mats.rugWoven;
      const borderMat = f.style === 'cream' ? mats.linenThrow : mats.taupeCabinet;
      root.add(makeRoundedBox(f.w + 0.04, 0.009, f.d + 0.04, 0.004, 1, borderMat, 0, 0.0045, 0, false, true));
      root.add(makeRoundedBox(f.w, 0.012, f.d, 0.005, 1, rugMat, 0, 0.006, 0, false, true));
      break;
    }

    case 'plant': {
      // Multi-stem potted tropical indoor plant (Monstera/Fiddle Leaf/Palm)
      const pH = Math.max(0.65, f.h || 1.45);
      const pR = Math.max(0.28, (f.w || 0.6) * 0.55);
      addTropicalPlant(root, ctx, pH, pR, f.id, 0, 0, 0);
      break;
    }

    case 'wall_art': {
      // Beveled gallery wood/brass frame + recessed white mat board + curated canvas + glass front!
      // Mounted centered around local y = 0, back flush at z = 0, front facing +Z.
      const artW = Math.max(0.45, f.w || 0.9);
      const artH = Math.max(0.45, f.h || 0.72);
      const frameT = 0.036;
      const frameD = 0.038;
      const frameMat = f.style === 'gold' || f.style === 'brass' ? mats.goldBrass : mats.artFrame;

      // 4 mitered gallery frame rails
      root.add(makeRoundedBox(artW, frameT, frameD, 0.004, 1, frameMat, 0, artH * 0.5 - frameT * 0.5, frameD * 0.5, true, true));
      root.add(makeRoundedBox(artW, frameT, frameD, 0.004, 1, frameMat, 0, -artH * 0.5 + frameT * 0.5, frameD * 0.5, true, true));
      root.add(makeRoundedBox(frameT, artH - frameT * 1.6, frameD, 0.004, 1, frameMat, -artW * 0.5 + frameT * 0.5, 0, frameD * 0.5, true, true));
      root.add(makeRoundedBox(frameT, artH - frameT * 1.6, frameD, 0.004, 1, frameMat, artW * 0.5 - frameT * 0.5, 0, frameD * 0.5, true, true));

      // Crisp recessed white museum mat board
      root.add(makeBox(artW - frameT * 1.8, artH - frameT * 1.8, 0.012, mats.whiteMatte, 0, 0, 0.014, false, true));

      // Select artwork canvas (1=coastal, 2=geometric, 3=botanical)
      const pick =
        f.style === '1' || f.style === 'coastal'
          ? 0
          : f.style === '2' || f.style === 'geometric'
            ? 1
            : f.style === '3' || f.style === 'botanical'
              ? 2
              : hashIndex(f.id, 3);
      const artMat = pick === 0 ? mats.artCanvas1 : pick === 1 ? mats.artCanvas2 : mats.artCanvas3;
      const canvasW = (artW - frameT * 2) * 0.8;
      const canvasH = (artH - frameT * 2) * 0.8;
      const canvas = new THREE.Mesh(new THREE.PlaneGeometry(canvasW, canvasH), artMat);
      canvas.position.set(0, 0, 0.023);
      root.add(canvas);

      // Subtle reflective glass glazing pane in front
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(artW - frameT * 1.9, artH - frameT * 1.9), mats.clearGlass);
      glass.position.set(0, 0, frameD - 0.006);
      root.add(glass);
      break;
    }

    case 'nightstand_lamp': {
      // Sleek wooden bedside table with drawer + ceramic table lamp with warm glowing linen shade!
      const nw = f.w || 0.48;
      const nd = f.d || 0.42;
      const tableH = Math.min(0.58, Math.max(0.46, (f.h || 0.95) * 0.54));
      addContactShadow(root, mats, nw * 1.12, nd * 1.12, 0, 0, 0.004);

      const nWood = isDarkWood ? mats.walnutDark : mats.woodOakLight;
      // 4 slim tapered legs
      for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.01, tableH - 0.2, 10), nWood);
        leg.position.set(lx * (nw * 0.42), (tableH - 0.2) * 0.5, lz * (nd * 0.4));
        root.add(leg);
      }
      // Table cabinet box + drawer front + brass pull knob
      root.add(makeRoundedBox(nw, 0.22, nd, 0.01, 2, nWood, 0, tableH - 0.11, 0, true, true));
      root.add(makeRoundedBox(nw - 0.04, 0.14, 0.016, 0.005, 1, nWood, 0, tableH - 0.11, nd * 0.5 + 0.004));
      const pull = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), mats.goldBrass);
      pull.position.set(0, tableH - 0.11, nd * 0.5 + 0.02);
      root.add(pull);

      // Sculpted ceramic bedside lamp base + brass neck + warm glowing linen drum shade
      const lx = -nw * 0.06;
      const lz = -nd * 0.05;
      const lampBase = makeLathe(
        [
          [0.01, 0],
          [0.065, 0],
          [0.088, 0.08],
          [0.078, 0.16],
          [0.036, 0.22],
        ],
        18,
        mats.ceramicPot,
        lx,
        tableH,
        lz,
        true,
        true,
      );
      root.add(lampBase);
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.014, 0.06, 10), mats.goldBrass);
      neck.position.set(lx, tableH + 0.24, lz);
      root.add(neck);
      // Glowing warm bulb inside shade
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.034, 12, 10), mats.warmLed);
      bulb.position.set(lx, tableH + 0.3, lz);
      root.add(bulb);
      // Warm translucent linen drum shade
      const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.14, 0.2, 22, 1, true), ctx.shadeMat);
      shade.position.set(lx, tableH + 0.32, lz);
      root.add(shade);

      // Small hardcover book resting beside lamp
      root.add(makeRoundedBox(0.14, 0.02, 0.18, 0.004, 1, ctx.bookMats[hashIndex(f.id, ctx.bookMats.length)], nw * 0.22, tableH + 0.01, nd * 0.16));
      break;
    }

    case 'towel_rail': {
      // Polished chrome bathroom rail with 2 softly draped fluffy white hotel bath towels!
      // Centered around local y = 0, mounted on wall at z = 0, extending toward +Z.
      const rw = Math.max(0.45, f.w || 0.65);
      // Wall mounting roses + standoffs
      for (const sx of [-rw * 0.44, rw * 0.44]) {
        const rose = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.012, 14), mats.chrome);
        rose.rotation.x = Math.PI / 2;
        rose.position.set(sx, 0, 0.006);
        root.add(rose);
        const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.075, 10), mats.chrome);
        arm.rotation.x = Math.PI / 2;
        arm.position.set(sx, 0, 0.042);
        root.add(arm);
      }
      // Horizontal chrome bar
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, rw, 12), mats.chrome);
      bar.rotation.z = Math.PI / 2;
      bar.position.set(0, 0, 0.078);
      root.add(bar);

      // Two neatly folded/draped plush white bath towels hanging over bar
      const towelW = rw * 0.36;
      for (const tx of [-rw * 0.2, rw * 0.2]) {
        const topFold = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, towelW, 12), mats.towelWhite);
        topFold.rotation.z = Math.PI / 2;
        topFold.position.set(tx, 0.006, 0.078);
        root.add(topFold);
        // Front & back hanging towel layers
        root.add(makeRoundedBox(towelW, 0.44, 0.022, 0.01, 2, mats.towelWhite, tx, -0.21, 0.095, true, true));
        root.add(makeRoundedBox(towelW, 0.38, 0.018, 0.008, 2, mats.towelWhite, tx, -0.18, 0.062, false, true));
      }
      break;
    }

    case 'mirror_led': {
      // Circular or rounded-rectangular luxury backlit LED bathroom/foyer mirror!
      // Centered around local y = 0, back near z = 0, facing +Z.
      const mw = Math.max(0.45, f.w || 0.78);
      const mh = Math.max(0.45, f.h || 0.85);
      const isRound = f.style === 'round' || Math.abs(mw - mh) < 0.12;
      const rimMat = f.style === 'brass' ? mats.goldBrass : mats.blackMetal;

      if (isRound) {
        const rad = Math.min(mw, mh) * 0.5;
        // Backlit warm halo ring slightly behind mirror
        const halo = new THREE.Mesh(new THREE.RingGeometry(rad * 0.92, rad * 1.07, 36), mats.warmLed);
        halo.position.set(0, 0, 0.01);
        root.add(halo);
        // Slim circular rim + reflective mirror face
        const frame = new THREE.Mesh(new THREE.TorusGeometry(rad, 0.014, 10, 36), rimMat);
        frame.position.set(0, 0, 0.024);
        root.add(frame);
        const face = new THREE.Mesh(new THREE.CircleGeometry(rad - 0.006, 36), mats.mirrorGlass);
        face.position.set(0, 0, 0.028);
        root.add(face);
      } else {
        // Rectangular backlit spa mirror with recessed warm LED glow frame
        root.add(makeRoundedBox(mw + 0.055, mh + 0.055, 0.014, 0.02, 2, mats.warmLed, 0, 0, 0.01));
        root.add(makeRoundedBox(mw + 0.018, mh + 0.018, 0.022, 0.016, 2, rimMat, 0, 0, 0.02));
        root.add(makeRoundedBox(mw - 0.008, mh - 0.008, 0.01, 0.012, 2, mats.mirrorGlass, 0, 0, 0.03));
      }
      break;
    }

    case 'balcony_set': {
      // Resort outdoor bistro set: 2 sculpted cafe chairs + round teak/metal table + coffee mugs + balcony planter!
      const spanW = Math.max(1.2, f.w || 1.6);
      addContactShadow(root, mats, spanW * 0.9, 0.85, 0, 0, 0.004);

      // Center round bistro table
      const tableH = 0.68;
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.27, 0.026, 24), mats.woodOakLight);
      top.position.set(0, tableH, 0);
      top.castShadow = true;
      top.receiveShadow = true;
      root.add(top);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.024, tableH - 0.02, 12), mats.blackMetal);
      pole.position.set(0, tableH * 0.5, 0);
      root.add(pole);
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.02, 18), mats.blackMetal);
      foot.position.set(0, 0.01, 0);
      root.add(foot);
      // 2 ceramic morning coffee mugs on table
      for (const [mx, mz] of [[-0.09, 0.05], [0.09, -0.04]]) {
        const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.028, 0.075, 12), mats.ceramicNew);
        mug.position.set(mx, tableH + 0.048, mz);
        root.add(mug);
      }

      // 2 sleek outdoor bistro chairs angled toward the table
      for (const side of [-1, 1]) {
        const ch = new THREE.Group();
        ch.position.set(side * Math.min(0.56, spanW * 0.34), 0, 0.04);
        ch.rotation.y = side * -1.35;
        ch.add(makeRoundedBox(0.42, 0.05, 0.4, 0.018, 2, mats.linenThrow, 0, 0.44, 0, true, true));
        const back = makeRoundedBox(0.42, 0.34, 0.045, 0.018, 2, mats.woodOakLight, 0, 0.65, -0.18, true, true);
        back.rotation.x = -0.14;
        ch.add(back);
        for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.009, 0.43, 8), mats.blackMetal);
          leg.position.set(lx * 0.16, 0.215, lz * 0.15);
          leg.rotation.z = -lx * 0.08;
          ch.add(leg);
        }
        root.add(ch);
      }

      // Compact tropical balcony planter beside the set
      addTropicalPlant(root, ctx, 0.78, 0.28, `${f.id}_balplant`, spanW * 0.46, 0, -0.18);
      break;
    }

    case 'ceiling_fan': {
      // Sleek modern Singapore condo ceiling fan hanging from ceiling (y = 0 downwards)
      const bladeMat = isDarkWood ? mats.walnutDark : mats.whiteMatte;
      const span = Math.max(0.9, f.w || 1.25);
      // Canopy + downrod + cylindrical motor housing + integrated warm LED diffuser
      const canopy = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.06, 0.045, 16), mats.blackMetal);
      canopy.position.y = -0.022;
      root.add(canopy);
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.22, 10), mats.blackMetal);
      rod.position.y = -0.13;
      root.add(rod);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.105, 0.08, 20), mats.blackMetal);
      hub.position.y = -0.26;
      root.add(hub);
      const ledDome = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.075, 0.028, 18), mats.warmLed);
      ledDome.position.y = -0.305;
      root.add(ledDome);

      // 3 aerodynamic pitched blades
      const bladeCount = f.style === '5blade' ? 5 : 3;
      const bladeLen = span * 0.46;
      for (let i = 0; i < bladeCount; i++) {
        const ang = (i / bladeCount) * Math.PI * 2;
        const arm = new THREE.Group();
        arm.rotation.y = ang;
        arm.position.y = -0.26;
        const blade = makeRoundedBox(bladeLen, 0.014, 0.11, 0.005, 1, bladeMat, bladeLen * 0.5 + 0.08, 0, 0, true, false);
        blade.rotation.x = 0.14;
        arm.add(blade);
        root.add(arm);
      }
      break;
    }
  }

  // Subtle interactive floating beacon ring on inspectable fixtures
  if (f.inspect) {
    const color =
      f.inspect.condition === 'new'
        ? 0x10b981
        : f.inspect.condition === 'worn' || f.inspect.condition === 'missing'
          ? 0xf43f5e
          : 0x38bdf8;
    const bMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.92, side: THREE.DoubleSide });
    ctx.ownedMats.push(bMat);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.048, 0.082, 22), bMat);
    ring.position.set(0, Math.min(1.65, Math.max(0.65, f.h + 0.16)), f.d * 0.5 + 0.09);
    root.add(ring);
    beacon = ring;
  }

  if (f.interaction !== 'none' || f.inspect) {
    tagInteractive(root, f.id);
  }

  const focusY =
    f.kind === 'wall_art' || f.kind === 'mirror_led' || f.kind === 'towel_rail'
      ? f.y
      : f.y + Math.min(1.3, f.h * 0.55);
  const focusWorld = new THREE.Vector3(f.x, focusY, f.z);

  return {
    def: f,
    root,
    animPart,
    animPart2,
    targetOpen: 0,
    currentOpen: 0,
    focusWorld,
    beacon,
  };
}

/** Builds a complete, self-contained photorealistic 3D architectural scene for one property. */
export function buildTourScene(
  property: TourProperty,
  mats: MaterialPalette,
  resolveSnapUrl?: (file: string) => string,
): BuiltTourScene {
  const root = new THREE.Group();
  const collision = new CollisionWorld(property.rooms, property.walls);
  const glazingMats: THREE.MeshPhysicalMaterial[] = [];
  const sunbeamAnchors: Array<{ pos: THREE.Vector3; normal: THREE.Vector3; width: number; height: number }> = [];
  const ownedMats: THREE.Material[] = [];

  const regMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };

  // Property-specific architectural trim palette
  const isCaribbean = property.id.startsWith('caribbean');
  const isCorals = property.id.startsWith('corals');
  const skirtingMat = isCaribbean ? mats.honeyWood : isCorals ? mats.walnutDark : mats.whiteMatte;
  const doorTrimMat = isCaribbean ? mats.honeyWood : isCorals ? mats.walnutDark : mats.whiteMatte;
  const sillMat = isCorals ? mats.darkMarble : isCaribbean ? mats.creamQuartz : mats.whiteGloss;

  const floorEdgeAoMat = regMat(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        void main() {
          float ao = pow(clamp(vUv.y, 0.0, 1.0), 2.3) * 0.24;
          gl_FragColor = vec4(0.05, 0.04, 0.035, ao);
        }
      `,
    }),
  );

  const ctx: BuildContext = {
    mats,
    resolveSnapUrl,
    ownedMats,
    skirtingMat,
    doorTrimMat,
    sillMat,
    floorEdgeAoMat,
    cornerCaps: new Map(),
    bookMats: [
      regMat(new THREE.MeshStandardMaterial({ color: 0x2c4257, roughness: 0.62 })),
      regMat(new THREE.MeshStandardMaterial({ color: 0x8f4f3b, roughness: 0.66 })),
      regMat(new THREE.MeshStandardMaterial({ color: 0x3b5949, roughness: 0.64 })),
      regMat(new THREE.MeshStandardMaterial({ color: 0xc2a57a, roughness: 0.68 })),
      regMat(new THREE.MeshStandardMaterial({ color: 0x33363c, roughness: 0.6 })),
    ],
    soilMat: regMat(new THREE.MeshStandardMaterial({ color: 0x2e241b, roughness: 0.96, metalness: 0.0 })),
    shadeMat: regMat(
      new THREE.MeshStandardMaterial({
        color: 0xfaf3e3,
        emissive: 0xffd79b,
        emissiveIntensity: 0.45,
        roughness: 0.85,
        side: THREE.DoubleSide,
      }),
    ),
    wornGlassMat: regMat(new THREE.MeshStandardMaterial({ color: 0x3a342a, roughness: 0.46, metalness: 0.18 })),
    basinNewMat: regMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xf7fbfe,
        roughness: 0.05,
        metalness: 0.02,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
      }),
    ),
    basinWornMat: regMat(new THREE.MeshStandardMaterial({ color: 0xdedad0, roughness: 0.36, metalness: 0.02 })),
    blueDisplayMat: regMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8 })),
    amberDisplayMat: regMat(new THREE.MeshBasicMaterial({ color: 0xb45309 })),
    cleanDisplayMat: regMat(new THREE.MeshBasicMaterial({ color: 0xe2e8f0 })),
    inductionRingMat: regMat(new THREE.MeshBasicMaterial({ color: 0x94a3b8, side: THREE.DoubleSide })),
    ledBlueMat: regMat(new THREE.MeshBasicMaterial({ color: 0x60a5fa })),
  };

  const bounds = {
    minX: collision.minX + 1,
    maxX: collision.maxX - 1,
    minZ: collision.minZ + 1,
    maxZ: collision.maxZ - 1,
  };
  const center = new THREE.Vector3((bounds.minX + bounds.maxX) * 0.5, 1.4, (bounds.minZ + bounds.maxZ) * 0.5);

  // 1. Rooms: Floors, Recessed Coffered Ceilings + Warm Indirect Cove Strips + Downlight Grid
  // All static procedural architecture + non-interactive furniture live in staticVisualGroup
  // so Cycles-baked GLB can swap them out cleanly while keeping collision, interactives & exterior intact.
  const staticVisualGroup = new THREE.Group();
  staticVisualGroup.name = 'staticVisualGroup';
  root.add(staticVisualGroup);

  const interiorLights: THREE.PointLight[] = [];
  const downlightPositions: Array<{ x: number; y: number; z: number }> = [];

  for (let i = 0; i < property.rooms.length; i++) {
    const r = property.rooms[i];
    const rw = Math.abs(r.x2 - r.x1);
    const rd = Math.abs(r.z2 - r.z1);
    const cx = (r.x1 + r.x2) * 0.5;
    const cz = (r.z1 + r.z2) * 0.5;
    const ch = r.ceilingHeight ?? 2.85;
    const area = rw * rd;

    // Floor slab
    const floorMat = mats.floor(r.floor, Math.max(1, rw * 0.55), Math.max(1, rd * 0.55));
    const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(rw, rd), floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.set(cx, r.isBalcony ? -0.02 : 0, cz);
    floorMesh.receiveShadow = true;
    staticVisualGroup.add(floorMesh);

    // Ceiling plane
    const ceilMesh = new THREE.Mesh(new THREE.PlaneGeometry(rw, rd), mats.whiteMatte);
    ceilMesh.rotation.x = Math.PI / 2;
    ceilMesh.position.set(cx, ch, cz);
    ceilMesh.receiveShadow = true;
    staticVisualGroup.add(ceilMesh);

    if (!r.isBalcony) {
      // Luxury recessed perimeter ceiling bulkhead + warm indirect cove light strips in Living/Dining/Master!
      const isFeatureRoom =
        area >= 8.5 ||
        r.id.includes('living') ||
        r.id.includes('master') ||
        r.id.includes('dining');

      if (isFeatureRoom && rw >= 2.2 && rd >= 2.0) {
        const dropH = 0.11;
        const rimW = Math.min(0.32, Math.min(rw, rd) * 0.12);
        const cy = ch - dropH * 0.5;
        // 4-sided perimeter ceiling drop soffit
        staticVisualGroup.add(makeBox(rw, dropH, rimW, mats.whiteMatte, cx, cy, r.z1 + rimW * 0.5, false, true));
        staticVisualGroup.add(makeBox(rw, dropH, rimW, mats.whiteMatte, cx, cy, r.z2 - rimW * 0.5, false, true));
        staticVisualGroup.add(makeBox(rimW, dropH, rd - rimW * 2, mats.whiteMatte, r.x1 + rimW * 0.5, cy, cz, false, true));
        staticVisualGroup.add(makeBox(rimW, dropH, rd - rimW * 2, mats.whiteMatte, r.x2 - rimW * 0.5, cy, cz, false, true));

        // Continuous warm indirect cove LED light strips tucked along inner soffit lip!
        const coveY = ch - dropH + 0.022;
        const innerW = Math.max(0.4, rw - rimW * 2);
        const innerD = Math.max(0.4, rd - rimW * 2);
        staticVisualGroup.add(makeBox(innerW, 0.016, 0.018, mats.warmLed, cx, coveY, r.z1 + rimW + 0.008));
        staticVisualGroup.add(makeBox(innerW, 0.016, 0.018, mats.warmLed, cx, coveY, r.z2 - rimW - 0.008));
        staticVisualGroup.add(makeBox(0.018, 0.016, innerD, mats.warmLed, r.x1 + rimW + 0.008, coveY, cz));
        staticVisualGroup.add(makeBox(0.018, 0.016, innerD, mats.warmLed, r.x2 - rimW - 0.008, coveY, cz));
      } else if (area >= 2.0) {
        // Crisp minimalist architectural ceiling shadow-gap reveal around perimeter
        const sgY = ch - 0.012;
        staticVisualGroup.add(makeBox(rw, 0.022, 0.018, mats.blackMetal, cx, sgY, r.z1 + 0.012));
        staticVisualGroup.add(makeBox(rw, 0.022, 0.018, mats.blackMetal, cx, sgY, r.z2 - 0.012));
        staticVisualGroup.add(makeBox(0.018, 0.022, rd, mats.blackMetal, r.x1 + 0.012, sgY, cz));
        staticVisualGroup.add(makeBox(0.018, 0.022, rd, mats.blackMetal, r.x2 - 0.012, sgY, cz));
      }

      // Multi-point recessed ceiling downlight cans spaced cleanly every 1.8-2.2m
      if (area >= 1.6) {
        const nx = Math.max(1, Math.min(3, Math.round(rw / 2.0)));
        const nz = Math.max(1, Math.min(3, Math.round(rd / 2.0)));
        const padX = isFeatureRoom ? 0.58 : 0.42;
        const padZ = isFeatureRoom ? 0.58 : 0.42;
        const usableW = Math.max(0.1, rw - padX * 2);
        const usableD = Math.max(0.1, rd - padZ * 2);
        for (let ix = 0; ix < nx; ix++) {
          for (let iz = 0; iz < nz; iz++) {
            const lx = nx === 1 ? cx : r.x1 + padX + (ix / (nx - 1)) * usableW;
            const lz = nz === 1 ? cz : r.z1 + padZ + (iz / (nz - 1)) * usableD;
            downlightPositions.push({ x: lx, y: ch, z: lz });
          }
        }
      }

      // Keep real PointLights to max 4 largest rooms for smooth 60fps mobile WebGL2
      if (interiorLights.length < 4 && area >= 7.0) {
        const pl = new THREE.PointLight(0xfff1dc, 0.5, 9.5, 1.7);
        pl.position.set(cx, ch - 0.28, cz);
        root.add(pl);
        interiorLights.push(pl);
      }
    }
  }

  // Render ALL multi-point recessed ceiling downlight cans in just 3 InstancedMeshes!
  if (downlightPositions.length > 0) {
    const n = downlightPositions.length;
    const flangeInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.068, 0.068, 0.008, 16), mats.whiteMatte, n);
    const baffleInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.052, 0.048, 0.016, 16), mats.blackMetal, n);
    const bulbInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.036, 0.036, 0.018, 14), mats.warmLed, n);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      const p = downlightPositions[i];
      dummy.position.set(p.x, p.y - 0.004, p.z);
      dummy.updateMatrix();
      flangeInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(p.x, p.y - 0.009, p.z);
      dummy.updateMatrix();
      baffleInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(p.x, p.y - 0.012, p.z);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(i, dummy.matrix);
    }
    flangeInst.instanceMatrix.needsUpdate = true;
    baffleInst.instanceMatrix.needsUpdate = true;
    bulbInst.instanceMatrix.needsUpdate = true;
    staticVisualGroup.add(flangeInst, baffleInst, bulbInst);
  }

  // 2. Walls, Baseboards, Window Frames, Door Architraves, Glass Railings & Watertight Corner Caps
  for (const w of property.walls) {
    const wg = buildWallSegment(w, ctx, glazingMats, sunbeamAnchors);
    staticVisualGroup.add(wg);
  }
  for (const cap of ctx.cornerCaps.values()) {
    staticVisualGroup.add(makeBox(cap.thick, cap.h, cap.thick, cap.wallMat, cap.x, cap.h * 0.5, cap.z, true, true));
    if (cap.addSkirting) {
      staticVisualGroup.add(makeBox(cap.thick + 0.022, 0.09, cap.thick + 0.022, skirtingMat, cap.x, 0.045, cap.z, false, true));
    }
  }

  // 3. Photorealistic Multi-Part Interactive & Dressing Fixtures
  // Exact deterministic split synced with Blender Cycles `.glb` baker:
  // - Static living/bedroom/decor kinds go into staticVisualGroup (replaced by Cycles SubD + GI `.glb` when loaded;
  //   if inspectable like sofa_curved / dining_table / tv_wall, an invisible raycast hitbox stays on `root`).
  // - Animated/openable doors, curtains, kitchen cabinetry/appliances, wardrobes & bathroom fixtures stay on `root`.
  const BAKED_STATIC_FIXTURE_KINDS = new Set<string>([
    'sofa_l',
    'sofa_curved',
    'sofa_compact',
    'dining_table',
    'coffee_table',
    'armchair',
    'bed',
    'desk',
    'bookshelf',
    'tv_console',
    'tv_wall',
    'rug',
    'plant',
    'wall_art',
    'nightstand_lamp',
    'balcony_set',
    'pendant_light',
    'mirror_led',
    'towel_rail',
    'ac_linear',
    'bike_decor',
    'ceiling_fan',
  ]);
  const hitProxyMat = regMat(new THREE.MeshBasicMaterial({ visible: false }));

  const interactives: InteractiveHandle[] = [];
  const raycastTargets: THREE.Object3D[] = [];
  for (const f of property.fixtures) {
    const handle = buildFixture(f, ctx);
    const isBakedInGlb =
      BAKED_STATIC_FIXTURE_KINDS.has(f.kind) && (f.interaction === 'none' || f.interaction === 'inspect');

    if (isBakedInGlb) {
      staticVisualGroup.add(handle.root);
      if (f.inspect) {
        // Keep lightweight invisible click hitbox on `root` so Cycles-baked hero furniture stays inspectable!
        const proxy = new THREE.Mesh(
          new THREE.BoxGeometry(Math.max(0.25, f.w), Math.max(0.25, f.h), Math.max(0.25, f.d)),
          hitProxyMat,
        );
        proxy.position.set(f.x, f.y + f.h * 0.5, f.z);
        proxy.rotation.y = f.rotY ?? 0;
        proxy.userData.fixtureId = f.id;
        root.add(proxy);
        raycastTargets.push(proxy);
      }
    } else {
      root.add(handle.root);
      if (f.interaction !== 'none' || f.inspect) {
        raycastTargets.push(handle.root);
      }
    }
    interactives.push(handle);
  }

  // 4. Real Photographic 360° Exterior Panorama Cylinder (28m radius, 22m height)
  // Positioned at y = 2.2 so eye level (1.56m) aligns cleanly with the photo horizon!
  const panoUrl =
    property.exteriorPanoramaFile && resolveSnapUrl ? resolveSnapUrl(property.exteriorPanoramaFile) : null;
  const backdropMat = mats.exteriorPanorama(panoUrl, property.exteriorBackdrop);
  const backdropMesh = new THREE.Mesh(new THREE.CylinderGeometry(28, 28, 22, 48, 1, true), backdropMat);
  backdropMesh.position.set(center.x, 2.2, center.z);
  root.add(backdropMesh);

  // Exterior ground/water plane outside balcony so looking straight down never sees empty void
  const extGroundMat = regMat(
    new THREE.MeshBasicMaterial({
      color:
        property.exteriorBackdrop === 'construction_west'
          ? 0x8f7a5e
          : property.exteriorBackdrop === 'pool_palms'
            ? 0x1d8ab5
            : 0x246b6a,
    }),
  );
  const extGround = new THREE.Mesh(new THREE.PlaneGeometry(64, 64), extGroundMat);
  extGround.rotation.x = -Math.PI / 2;
  extGround.position.set(center.x, -6.2, center.z);
  root.add(extGround);

  // 5. Volumetric Sunbeam Shafts anchored at Exterior Glazing
  const sunbeamGroup = new THREE.Group();
  const sunbeamMats: THREE.MeshBasicMaterial[] = [];
  for (const a of sunbeamAnchors) {
    const toCenter = center.clone().sub(a.pos);
    toCenter.y = 0;
    if (a.normal.dot(toCenter) < 0) a.normal.negate();

    const beamMat = regMat(
      new THREE.MeshBasicMaterial({
        color: 0xffe4a8,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    sunbeamMats.push(beamMat);

    const patch = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(4.2, a.width * 0.92), 3.6), beamMat);
    patch.rotation.x = -Math.PI / 2;
    const patchYaw = Math.atan2(a.normal.x, a.normal.z);
    patch.rotation.z = -patchYaw;
    patch.position.set(a.pos.x + a.normal.x * 1.85, 0.015, a.pos.z + a.normal.z * 1.85);
    patch.userData.anchorPos = a.pos.clone();
    patch.userData.inwardNormal = a.normal.clone();
    sunbeamGroup.add(patch);
  }
  root.add(sunbeamGroup);

  // 6. Toggleable Solar Heat Gain Thermal Overlay Shader on Floor
  const spanX = Math.max(8, bounds.maxX - bounds.minX);
  const spanZ = Math.max(8, bounds.maxZ - bounds.minZ);
  const mainAnchor = sunbeamAnchors[0] ?? {
    pos: new THREE.Vector3(center.x, 1.2, bounds.minZ),
    normal: new THREE.Vector3(0, 0, 1),
  };
  const heatOverlayMat = regMat(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uHeatNorm: { value: 0.0 },
        uPenetration: { value: 2.5 },
        uOrigin: { value: new THREE.Vector2(mainAnchor.pos.x, mainAnchor.pos.z) },
        uNormal: { value: new THREE.Vector2(mainAnchor.normal.x, mainAnchor.normal.z) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uHeatNorm;
        uniform float uPenetration;
        uniform vec2 uOrigin;
        uniform vec2 uNormal;
        varying vec3 vWorldPos;
        void main() {
          vec2 rel = vec2(vWorldPos.x, vWorldPos.z) - uOrigin;
          float dist = max(0.0, dot(rel, uNormal));
          float falloff = exp(-dist / max(0.8, uPenetration));
          float intensity = clamp(uHeatNorm * falloff, 0.0, 1.0);
          vec3 cool = vec3(0.09, 0.45, 0.92);
          vec3 warm = vec3(0.98, 0.68, 0.12);
          vec3 hot = vec3(0.95, 0.18, 0.12);
          vec3 col = intensity < 0.5
            ? mix(cool, warm, intensity * 2.0)
            : mix(warm, hot, (intensity - 0.5) * 2.0);
          float alpha = mix(0.14, 0.62, intensity);
          gl_FragColor = vec4(col, alpha);
          #include <colorspace_fragment>
        }
      `,
    }),
  );
  const heatOverlayMesh = new THREE.Mesh(new THREE.PlaneGeometry(spanX, spanZ, 1, 1), heatOverlayMat);
  heatOverlayMesh.rotation.x = -Math.PI / 2;
  heatOverlayMesh.position.set(center.x, 0.028, center.z);
  heatOverlayMesh.visible = false;
  root.add(heatOverlayMesh);

  return {
    property,
    root,
    staticVisualGroup,
    collision,
    interactives,
    raycastTargets,
    sunbeamGroup,
    sunbeamMats,
    heatOverlayMesh,
    heatOverlayMat,
    backdropMesh,
    glazingMats,
    interiorLights,
    center,
    bounds,
    dispose: () => {
      const disposedGeos = new Set<THREE.BufferGeometry>();
      root.traverse(obj => {
        if ((obj as THREE.Mesh).geometry) {
          const g = (obj as THREE.Mesh).geometry;
          if (!disposedGeos.has(g)) {
            disposedGeos.add(g);
            g.dispose();
          }
        }
      });
      for (const m of ownedMats) m.dispose();
      for (const gm of glazingMats) gm.dispose();
    },
  };
}
