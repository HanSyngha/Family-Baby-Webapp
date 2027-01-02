import * as THREE from 'three';
import { CollisionWorld } from './collision';
import type { MaterialPalette } from './materials';
import { getExteriorBackdropTexture } from './textures';
import type { FixtureDef, TourProperty, WallSegmentDef } from './types';

/**
 * Architectural & Multi-Part Interactive Fixture 3D Builder.
 * Produces detailed, tactile, mobile-optimized Three.js scenes with true hinge/slide physics,
 * condition-accurate PBR finishes (brand-new vs aged wear-and-tear), volumetric sunbeams,
 * and toggleable floor solar heat-gain thermal maps.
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

function tagInteractive(obj: THREE.Object3D, fixtureId: string) {
  obj.traverse(child => {
    child.userData.fixtureId = fixtureId;
  });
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
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

/** Builds a wall segment with exact cutouts for doorways, windows, and sliding glass doors. */
function buildWallSegment(
  w: WallSegmentDef,
  mats: MaterialPalette,
  glazingMats: THREE.MeshPhysicalMaterial[],
  sunbeamAnchorPositions: Array<{ pos: THREE.Vector3; normal: THREE.Vector3; width: number; height: number }>,
): THREE.Group {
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
    // Architectural glass balcony railing with dark aluminum top rail & posts
    const glassMat = mats.clearGlass.clone();
    glassMat.opacity = 0.34;
    glazingMats.push(glassMat);
    group.add(makeBox(len, 0.96, 0.025, glassMat, len * 0.5, 0.54, 0, false, false));
    group.add(makeBox(len + 0.04, 0.055, 0.07, mats.blackMetal, len * 0.5, 1.05, 0, true, true));
    group.add(makeBox(len, 0.08, 0.07, mats.blackMetal, len * 0.5, 0.04, 0, false, true));
    const posts = Math.max(2, Math.round(len / 1.4) + 1);
    for (let i = 0; i < posts; i++) {
      const px = (i / (posts - 1)) * len;
      group.add(makeBox(0.045, 1.04, 0.055, mats.blackMetal, px, 0.52, 0, false, true));
    }
    return group;
  }

  const wallMat = mats.wall(w.material ?? 'plaster_white');
  const openings = [...(w.openings ?? [])].sort((a, b) => a.offset - b.offset);

  // World-space inward normal of exterior wall for sunbeams
  const ux = dx / len;
  const uz = dz / len;
  // Normal pointing into unit (will be oriented dynamically toward unit center)
  const rawNormal = new THREE.Vector3(-uz, 0, ux).normalize();

  let cursor = 0;
  for (const op of openings) {
    const start = Math.max(cursor, op.offset);
    const end = Math.min(len, op.offset + op.width);
    // Solid section before opening
    if (start - cursor > 0.02) {
      const sw = start - cursor;
      group.add(makeBox(sw, wallH, thick, wallMat, cursor + sw * 0.5, wallH * 0.5, 0, true, true));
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
    // Sill below window opening
    if (opBottom > 0.02) {
      group.add(makeBox(ow, opBottom, thick, wallMat, cx, opBottom * 0.5, 0, true, true));
      // Subtle window sill ledge
      group.add(makeBox(ow + 0.04, 0.035, thick + 0.05, mats.whiteMatte, cx, opBottom + 0.015, 0, false, true));
    }

    // Architectural frame & glazing for windows/glass sliders
    if (op.kind === 'window' || op.kind === 'glass_slider') {
      const oh = opTop - opBottom;
      const cy = opBottom + oh * 0.5;
      const frameMat = mats.blackMetal;
      // Perimeter aluminum mullions
      group.add(makeBox(ow, 0.045, thick * 0.65, frameMat, cx, opTop - 0.022, 0, false, true));
      group.add(makeBox(ow, 0.045, thick * 0.65, frameMat, cx, opBottom + 0.022, 0, false, true));
      group.add(makeBox(0.045, oh, thick * 0.65, frameMat, start + 0.022, cy, 0, false, true));
      group.add(makeBox(0.045, oh, thick * 0.65, frameMat, end - 0.022, cy, 0, false, true));

      if (op.kind === 'window') {
        // Fixed/casement window glazing + center mullion
        const gMat = mats.clearGlass.clone();
        glazingMats.push(gMat);
        group.add(makeBox(ow - 0.06, oh - 0.06, 0.015, gMat, cx, cy, 0, false, false));
        if (ow > 1.3) {
          group.add(makeBox(0.035, oh - 0.06, thick * 0.55, frameMat, cx, cy, 0, false, true));
        }
      }

      if (w.isExterior && ow >= 0.8) {
        const worldPos = new THREE.Vector3(w.x1 + ux * cx, opBottom + oh * 0.55, w.z1 + uz * cx);
        sunbeamAnchorPositions.push({ pos: worldPos, normal: rawNormal.clone(), width: ow, height: oh });
      }
    } else if (op.kind === 'doorway') {
      // Timber door jamb casing
      const oh = opTop - opBottom;
      const cy = opBottom + oh * 0.5;
      const trimMat = mats.honeyWood;
      group.add(makeBox(0.035, oh, thick + 0.02, trimMat, start + 0.018, cy, 0, false, true));
      group.add(makeBox(0.035, oh, thick + 0.02, trimMat, end - 0.018, cy, 0, false, true));
      group.add(makeBox(ow, 0.04, thick + 0.02, trimMat, cx, opTop - 0.02, 0, false, true));
    }

    cursor = Math.max(cursor, end);
  }

  // Remaining solid wall after last opening
  if (len - cursor > 0.02) {
    const sw = len - cursor;
    group.add(makeBox(sw, wallH, thick, wallMat, cursor + sw * 0.5, wallH * 0.5, 0, true, true));
  }

  return group;
}

/** Builds a detailed multi-part 3D fixture and returns its interactive pivot/slider handle. */
function buildFixture(f: FixtureDef, mats: MaterialPalette): InteractiveHandle {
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
      // Hinge at left edge (-w/2)
      const pivot = new THREE.Group();
      pivot.position.set(-f.w * 0.5, 0, 0);
      const doorMat = f.style === 'white' ? mats.whiteMatte : f.style === 'dark' ? mats.walnutDark : mats.honeyWood;
      const leaf = makeBox(f.w, f.h, f.d, doorMat, f.w * 0.5, f.h * 0.5, 0, true, true);
      pivot.add(leaf);
      // Recessed panel detail
      pivot.add(makeBox(f.w * 0.72, f.h * 0.36, f.d + 0.012, doorMat, f.w * 0.5, f.h * 0.7, 0));
      pivot.add(makeBox(f.w * 0.72, f.h * 0.32, f.d + 0.012, doorMat, f.w * 0.5, f.h * 0.28, 0));
      // Chrome lever handle on both sides
      pivot.add(makeBox(0.12, 0.024, 0.09, mats.chrome, f.w - 0.12, 1.02, 0));
      root.add(pivot);
      animPart = pivot;
      break;
    }

    case 'door_double': {
      const halfW = f.w * 0.495;
      const doorMat = f.style === 'white' ? mats.whiteMatte : f.style === 'dark' ? mats.walnutDark : mats.honeyWood;
      const p1 = new THREE.Group();
      p1.position.set(-f.w * 0.5, 0, 0);
      p1.add(makeBox(halfW, f.h, f.d, doorMat, halfW * 0.5, f.h * 0.5, 0, true, true));
      p1.add(makeBox(0.11, 0.026, 0.09, mats.chrome, halfW - 0.1, 1.02, 0));
      root.add(p1);

      const p2 = new THREE.Group();
      p2.position.set(f.w * 0.5, 0, 0);
      p2.add(makeBox(halfW, f.h, f.d, doorMat, -halfW * 0.5, f.h * 0.5, 0, true, true));
      p2.add(makeBox(0.11, 0.026, 0.09, mats.chrome, -halfW + 0.1, 1.02, 0));
      root.add(p2);

      animPart = p1;
      animPart2 = p2;
      break;
    }

    case 'sliding_glass': {
      // Fixed pane + sliding pane in dark aluminum track
      const paneW = f.w * 0.52;
      // Fixed pane on right
      const fixed = new THREE.Group();
      fixed.position.set(f.w * 0.24, 0, -0.025);
      fixed.add(makeBox(paneW, f.h, 0.018, mats.clearGlass, 0, f.h * 0.5, 0, false, false));
      fixed.add(makeBox(paneW, 0.045, 0.04, mats.blackMetal, 0, f.h - 0.022, 0));
      fixed.add(makeBox(paneW, 0.045, 0.04, mats.blackMetal, 0, 0.022, 0));
      fixed.add(makeBox(0.045, f.h, 0.04, mats.blackMetal, -paneW * 0.5 + 0.022, f.h * 0.5, 0));
      fixed.add(makeBox(0.045, f.h, 0.04, mats.blackMetal, paneW * 0.5 - 0.022, f.h * 0.5, 0));
      root.add(fixed);

      // Sliding pane on left
      const slider = new THREE.Group();
      slider.position.set(-f.w * 0.24, 0, 0.025);
      slider.add(makeBox(paneW, f.h, 0.018, mats.clearGlass, 0, f.h * 0.5, 0, false, false));
      slider.add(makeBox(paneW, 0.045, 0.04, mats.blackMetal, 0, f.h - 0.022, 0));
      slider.add(makeBox(paneW, 0.045, 0.04, mats.blackMetal, 0, 0.022, 0));
      slider.add(makeBox(0.045, f.h, 0.04, mats.blackMetal, -paneW * 0.5 + 0.022, f.h * 0.5, 0));
      slider.add(makeBox(0.045, f.h, 0.04, mats.blackMetal, paneW * 0.5 - 0.022, f.h * 0.5, 0));
      // Vertical handle pull
      slider.add(makeBox(0.028, 0.24, 0.07, mats.chrome, -paneW * 0.44, 1.05, 0.02));
      root.add(slider);
      animPart = slider;
      break;
    }

    case 'window_casement': {
      const pivot = new THREE.Group();
      pivot.position.set(-f.w * 0.5, 0, 0);
      pivot.add(makeBox(f.w, f.h, 0.016, mats.clearGlass, f.w * 0.5, f.h * 0.5, 0, false, false));
      pivot.add(makeBox(f.w, 0.04, 0.04, mats.blackMetal, f.w * 0.5, f.h - 0.02, 0));
      pivot.add(makeBox(f.w, 0.04, 0.04, mats.blackMetal, f.w * 0.5, 0.02, 0));
      pivot.add(makeBox(0.04, f.h, 0.04, mats.blackMetal, 0.02, f.h * 0.5, 0));
      pivot.add(makeBox(0.04, f.h, 0.04, mats.blackMetal, f.w - 0.02, f.h * 0.5, 0));
      pivot.add(makeBox(0.025, 0.11, 0.06, mats.chrome, f.w - 0.05, f.h * 0.45, 0.02));
      root.add(pivot);
      animPart = pivot;
      break;
    }

    case 'kitchen_base_cabinet': {
      const counterH = 0.04;
      const bodyH = f.h - counterH;
      // Carcass & inner shelf
      root.add(makeBox(f.w, bodyH, f.d - 0.03, mats.whiteMatte, 0, bodyH * 0.5, -0.015, true, true));
      root.add(makeBox(f.w * 0.9, 0.02, f.d * 0.75, mats.honeyWood, 0, bodyH * 0.5, -0.02));
      // Countertop overhang
      const topMat = f.style === 'dark_marble' ? mats.darkMarble : mats.creamQuartz;
      root.add(makeBox(f.w + 0.02, counterH, f.d + 0.04, topMat, 0, f.h - counterH * 0.5, 0.015, true, true));
      // Recessed toe-kick plinth
      root.add(makeBox(f.w - 0.02, 0.09, f.d - 0.08, mats.blackMetal, 0, 0.045, -0.03));

      // Double cabinet doors
      const dw = f.w * 0.485;
      const dh = bodyH - 0.11;
      const p1 = new THREE.Group();
      p1.position.set(-f.w * 0.49, 0.1, f.d * 0.5);
      p1.add(makeBox(dw, dh, 0.022, cabMat, dw * 0.5, dh * 0.5, 0, true, true));
      p1.add(makeBox(0.016, 0.16, 0.032, mats.chrome, dw - 0.05, dh * 0.75, 0.018));
      root.add(p1);

      const p2 = new THREE.Group();
      p2.position.set(f.w * 0.49, 0.1, f.d * 0.5);
      p2.add(makeBox(dw, dh, 0.022, cabMat, -dw * 0.5, dh * 0.5, 0, true, true));
      p2.add(makeBox(0.016, 0.16, 0.032, mats.chrome, -dw + 0.05, dh * 0.75, 0.018));
      root.add(p2);

      animPart = p1;
      animPart2 = p2;
      break;
    }

    case 'kitchen_upper_cabinet': {
      root.add(makeBox(f.w, f.h, f.d - 0.025, mats.whiteMatte, 0, f.h * 0.5, -0.012, true, true));
      // Under-cabinet warm LED strip
      root.add(makeBox(f.w * 0.9, 0.012, 0.03, mats.warmLed, 0, 0.008, 0.05));
      const dw = f.w * 0.485;
      const p1 = new THREE.Group();
      p1.position.set(-f.w * 0.49, 0, f.d * 0.5);
      p1.add(makeBox(dw, f.h - 0.01, 0.022, cabMat, dw * 0.5, f.h * 0.5, 0, true, true));
      p1.add(makeBox(0.014, 0.14, 0.028, mats.chrome, dw - 0.045, 0.14, 0.016));
      root.add(p1);

      const p2 = new THREE.Group();
      p2.position.set(f.w * 0.49, 0, f.d * 0.5);
      p2.add(makeBox(dw, f.h - 0.01, 0.022, cabMat, -dw * 0.5, f.h * 0.5, 0, true, true));
      p2.add(makeBox(0.014, 0.14, 0.028, mats.chrome, -dw + 0.045, 0.14, 0.016));
      root.add(p2);
      animPart = p1;
      animPart2 = p2;
      break;
    }

    case 'kitchen_drawer': {
      const counterH = 0.04;
      const bodyH = f.h - counterH;
      root.add(makeBox(f.w, bodyH, f.d - 0.03, mats.whiteMatte, 0, bodyH * 0.5, -0.015, true, true));
      const topMat = f.style === 'dark_marble' ? mats.darkMarble : mats.creamQuartz;
      root.add(makeBox(f.w + 0.02, counterH, f.d + 0.04, topMat, 0, f.h - counterH * 0.5, 0.015, true, true));

      // Top sliding cutlery drawer with organizer tray!
      const drawer = new THREE.Group();
      drawer.position.set(0, bodyH - 0.14, 0);
      drawer.add(makeBox(f.w - 0.02, 0.2, 0.024, cabMat, 0, 0, f.d * 0.5, true, true));
      drawer.add(makeBox(0.18, 0.016, 0.032, mats.chrome, 0, 0.03, f.d * 0.5 + 0.02));
      // Drawer box & cutlery divider inside
      drawer.add(makeBox(f.w - 0.06, 0.02, f.d - 0.08, mats.taupeCabinet, 0, -0.07, 0));
      drawer.add(makeBox(0.015, 0.08, f.d - 0.12, mats.whiteMatte, -f.w * 0.16, -0.02, 0));
      drawer.add(makeBox(0.015, 0.08, f.d - 0.12, mats.whiteMatte, f.w * 0.16, -0.02, 0));
      // Silverware bars
      for (let i = -2; i <= 2; i++) {
        drawer.add(makeBox(0.015, 0.012, 0.2, mats.chrome, i * 0.055, -0.05, 0.05));
      }
      root.add(drawer);

      // Lower static drawer fronts
      root.add(makeBox(f.w - 0.02, 0.24, 0.022, cabMat, 0, 0.36, f.d * 0.5));
      root.add(makeBox(0.18, 0.016, 0.032, mats.chrome, 0, 0.39, f.d * 0.5 + 0.02));
      root.add(makeBox(f.w - 0.02, 0.24, 0.022, cabMat, 0, 0.12, f.d * 0.5));
      root.add(makeBox(0.18, 0.016, 0.032, mats.chrome, 0, 0.15, f.d * 0.5 + 0.02));

      animPart = drawer;
      break;
    }

    case 'kitchen_sink': {
      // Base unit + stainless recessed sink basin + pull-out chrome gooseneck faucet
      root.add(makeBox(f.w, f.h - 0.04, f.d - 0.02, cabMat, 0, (f.h - 0.04) * 0.5, 0, true, true));
      root.add(makeBox(f.w + 0.02, 0.04, f.d + 0.04, mats.creamQuartz, 0, f.h - 0.02, 0.015, true, true));
      // Stainless basin rim + recessed interior
      root.add(makeBox(f.w * 0.72, 0.025, f.d * 0.7, mats.cleanSteel, 0, f.h + 0.005, 0.02));
      root.add(makeBox(f.w * 0.62, 0.028, f.d * 0.58, mats.blackMetal, 0, f.h + 0.008, 0.02));
      // Chrome faucet riser & spout
      root.add(makeBox(0.03, 0.28, 0.03, mats.chrome, 0, f.h + 0.14, -f.d * 0.36));
      root.add(makeBox(0.026, 0.026, 0.2, mats.chrome, 0, f.h + 0.27, -f.d * 0.26));
      root.add(makeBox(0.024, 0.06, 0.024, mats.chrome, 0, f.h + 0.24, -f.d * 0.17));
      // Under-sink cabinet door
      const p = new THREE.Group();
      p.position.set(-f.w * 0.48, 0.08, f.d * 0.5);
      p.add(makeBox(f.w * 0.96, f.h - 0.14, 0.022, cabMat, f.w * 0.48, (f.h - 0.14) * 0.5, 0));
      p.add(makeBox(0.16, 0.016, 0.03, mats.chrome, f.w * 0.48, f.h - 0.24, 0.02));
      root.add(p);
      animPart = p;
      break;
    }

    case 'kitchen_hob_gas': {
      // Stainless 4-burner gas hob + cast iron grates + overhead stainless range hood
      root.add(makeBox(f.w, 0.025, f.d, metalMat, 0, 0.012, 0, true, true));
      const burners = [
        [-f.w * 0.24, -f.d * 0.2],
        [f.w * 0.24, -f.d * 0.2],
        [-f.w * 0.24, f.d * 0.18],
        [f.w * 0.24, f.d * 0.18],
      ];
      for (const [bx, bz] of burners) {
        const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.025, 16), mats.blackMetal);
        ring.position.set(bx, 0.032, bz);
        root.add(ring);
        root.add(makeBox(0.19, 0.012, 0.016, mats.blackMetal, bx, 0.048, bz));
        root.add(makeBox(0.016, 0.012, 0.19, mats.blackMetal, bx, 0.048, bz));
      }
      // Control knobs
      for (let i = 0; i < 4; i++) {
        const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.02, 12), mats.chrome);
        knob.position.set(-f.w * 0.3 + i * (f.w * 0.2), 0.03, f.d * 0.42);
        root.add(knob);
      }
      // Range hood above
      root.add(makeBox(f.w + 0.1, 0.08, f.d * 0.9, metalMat, 0, 0.85, -0.02, true, true));
      root.add(makeBox(f.w * 0.35, 0.72, f.d * 0.45, metalMat, 0, 1.24, -f.d * 0.18));
      break;
    }

    case 'kitchen_hob_induction': {
      // Sleek frameless black glass De Dietrich / Miele induction hob + flush extractor
      root.add(makeBox(f.w, 0.016, f.d, mats.darkGlass, 0, 0.008, 0, false, true));
      // Subtle glowing cooking zone outlines
      for (const [bx, bz] of [[-0.2, -0.1], [0.2, -0.1], [-0.2, 0.12], [0.2, 0.12]]) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.065, 0.072, 24),
          new THREE.MeshBasicMaterial({ color: 0x94a3b8, side: THREE.DoubleSide }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(bx, 0.018, bz);
        root.add(ring);
      }
      // Sleek integrated hood above
      root.add(makeBox(f.w + 0.08, 0.055, f.d * 0.8, mats.cleanSteel, 0, 0.86, -0.04));
      break;
    }

    case 'oven': {
      // Condition-accurate Built-in Oven!
      // Caribbean #1: clean Bosch stainless + crisp glass + warm interior light when opened
      // Caribbean #2: visibly worn/aged metal, yellowed rotary dials, dulled glass
      // Corals: sleek flush black-glass built-in oven inside walnut column
      const isFlushDark = f.style === 'corals' || f.style === 'black_glass';
      const bodyMat = isFlushDark ? mats.blackMetal : metalMat;
      // Cavity interior (revealed when door hinges downward!)
      root.add(makeBox(f.w, f.h, f.d - 0.03, mats.blackMetal, 0, f.h * 0.5, -0.015, true, true));
      // Chrome oven racks inside
      root.add(makeBox(f.w * 0.82, 0.012, f.d * 0.72, isWorn ? mats.wornSteel : mats.chrome, 0, f.h * 0.35, 0));
      root.add(makeBox(f.w * 0.82, 0.012, f.d * 0.72, isWorn ? mats.wornSteel : mats.chrome, 0, f.h * 0.58, 0));
      // Top control fascia + knobs/display
      root.add(makeBox(f.w, 0.11, 0.035, bodyMat, 0, f.h - 0.055, f.d * 0.5));
      // Digital clock display (clean blue/white vs dim amber on worn)
      const dispMat = new THREE.MeshBasicMaterial({ color: isWorn ? 0xb45309 : isNew ? 0x38bdf8 : 0xe2e8f0 });
      root.add(makeBox(0.14, 0.036, 0.04, dispMat, 0, f.h - 0.055, f.d * 0.5 + 0.004));
      for (const kx of [-0.2, -0.13, 0.13, 0.2]) {
        const knob = new THREE.Mesh(
          new THREE.CylinderGeometry(0.017, 0.019, 0.025, 14),
          isWorn ? mats.ceramicAged : mats.chrome,
        );
        knob.rotation.x = Math.PI / 2;
        knob.position.set(kx, f.h - 0.055, f.d * 0.5 + 0.02);
        root.add(knob);
      }

      // Drop-down hinged oven door (pivots around bottom X axis!)
      const doorH = f.h - 0.12;
      const doorPivot = new THREE.Group();
      doorPivot.position.set(0, 0.01, f.d * 0.5);
      doorPivot.add(makeBox(f.w - 0.01, doorH, 0.03, bodyMat, 0, doorH * 0.5, 0, true, true));
      const glassMat = isWorn
        ? new THREE.MeshStandardMaterial({ color: 0x38332b, roughness: 0.45, metalness: 0.2 })
        : mats.darkGlass;
      doorPivot.add(makeBox(f.w * 0.76, doorH * 0.68, 0.034, glassMat, 0, doorH * 0.48, 0.004));
      // Bar handle
      doorPivot.add(makeBox(f.w * 0.78, 0.022, 0.045, isWorn ? mats.wornSteel : mats.chrome, 0, doorH - 0.05, 0.032));
      root.add(doorPivot);
      animPart = doorPivot;
      break;
    }

    case 'fridge_tall': {
      const fMat = f.style === 'integrated_walnut'
        ? mats.walnutDark
        : f.style === 'integrated_white'
          ? mats.whiteGloss
          : f.style === 'dark'
            ? mats.blackMetal
            : mats.cleanSteel;
      // Carcass with glowing cool-white interior revealed on open!
      root.add(makeBox(f.w, f.h, f.d - 0.04, mats.whiteMatte, 0, f.h * 0.5, -0.02, true, true));
      for (const sy of [0.55, 0.95, 1.35, 1.68]) {
        root.add(makeBox(f.w * 0.88, 0.016, f.d * 0.75, mats.clearGlass, 0, sy, 0));
      }
      const pivot = new THREE.Group();
      pivot.position.set(-f.w * 0.5, 0, f.d * 0.5);
      pivot.add(makeBox(f.w, f.h, 0.045, fMat, f.w * 0.5, f.h * 0.5, 0, true, true));
      pivot.add(makeBox(0.022, 0.48, 0.05, mats.chrome, f.w - 0.06, f.h * 0.58, 0.03));
      root.add(pivot);
      animPart = pivot;
      break;
    }

    case 'washer_dryer': {
      // LG 2-in-1 Front-load Washer/Dryer (visible in Caribbean #1 & Reflections #1!)
      root.add(makeBox(f.w, f.h, f.d, mats.whiteGloss, 0, f.h * 0.5, 0, true, true));
      // Control panel band
      root.add(makeBox(f.w - 0.02, 0.14, 0.02, mats.whiteMatte, 0, f.h - 0.08, f.d * 0.5 + 0.005));
      const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.04, 0.026, 18), mats.chrome);
      dial.rotation.x = Math.PI / 2;
      dial.position.set(0, f.h - 0.08, f.d * 0.5 + 0.02);
      root.add(dial);
      // Circular front drum door
      const pivot = new THREE.Group();
      pivot.position.set(-0.22, f.h * 0.44, f.d * 0.5 + 0.01);
      const drumRing = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.028, 12, 24), mats.chrome);
      drumRing.position.set(0.22, 0, 0);
      pivot.add(drumRing);
      const drumGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.175, 0.03, 24), mats.darkGlass);
      drumGlass.rotation.x = Math.PI / 2;
      drumGlass.position.set(0.22, 0, 0);
      pivot.add(drumGlass);
      root.add(pivot);
      animPart = pivot;
      break;
    }

    case 'dishwasher': {
      // Electrolux Countertop / Miele / De Dietrich Integrated Dishwasher
      const isIntegrated = f.style === 'integrated';
      const bodyMat = isIntegrated ? cabMat : mats.whiteGloss;
      root.add(makeBox(f.w, f.h, f.d - 0.03, mats.cleanSteel, 0, f.h * 0.5, -0.015, true, true));
      // Dish rack inside
      root.add(makeBox(f.w * 0.84, 0.02, f.d * 0.72, mats.taupeCabinet, 0, f.h * 0.35, 0));
      const pivot = new THREE.Group();
      pivot.position.set(0, 0.02, f.d * 0.5);
      pivot.add(makeBox(f.w, f.h - 0.02, 0.03, bodyMat, 0, (f.h - 0.02) * 0.5, 0, true, true));
      pivot.add(makeBox(f.w * 0.65, 0.024, 0.035, mats.chrome, 0, f.h - 0.08, 0.02));
      root.add(pivot);
      animPart = pivot;
      break;
    }

    case 'wardrobe_hinge': {
      // Built-in floor-to-ceiling wardrobe with interior hanging rail & wood shelves
      const interiorMat = isDarkWood ? mats.walnutDark : mats.honeyWood;
      root.add(makeBox(f.w, f.h, f.d - 0.03, interiorMat, 0, f.h * 0.5, -0.015, true, true));
      // Hanging rail
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, f.w * 0.9, 10), mats.chrome);
      rail.rotation.z = Math.PI / 2;
      rail.position.set(0, f.h * 0.72, 0.04);
      root.add(rail);
      root.add(makeBox(f.w * 0.92, 0.024, f.d * 0.8, interiorMat, 0, f.h * 0.82, -0.02));
      root.add(makeBox(f.w * 0.92, 0.024, f.d * 0.8, interiorMat, 0, 0.42, -0.02));

      const dw = f.w * 0.49;
      const wMat = f.style === 'frosted' ? mats.frostedGlass : cabMat;
      const p1 = new THREE.Group();
      p1.position.set(-f.w * 0.495, 0, f.d * 0.5);
      p1.add(makeBox(dw, f.h - 0.02, 0.026, wMat, dw * 0.5, f.h * 0.5, 0, true, true));
      p1.add(makeBox(0.018, 0.28, 0.035, mats.chrome, dw - 0.06, 1.15, 0.02));
      root.add(p1);

      const p2 = new THREE.Group();
      p2.position.set(f.w * 0.495, 0, f.d * 0.5);
      p2.add(makeBox(dw, f.h - 0.02, 0.026, wMat, -dw * 0.5, f.h * 0.5, 0, true, true));
      p2.add(makeBox(0.018, 0.28, 0.035, mats.chrome, -dw + 0.06, 1.15, 0.02));
      root.add(p2);
      animPart = p1;
      animPart2 = p2;
      break;
    }

    case 'wardrobe_slide': {
      // Poliform / Reflections sliding wardrobe with dark walnut interior drawers
      const interiorMat = isDarkWood ? mats.walnutDark : mats.taupeCabinet;
      root.add(makeBox(f.w, f.h, f.d - 0.04, interiorMat, 0, f.h * 0.5, -0.02, true, true));
      // Built-in chest of drawers inside sliding wardrobe
      root.add(makeBox(f.w * 0.44, 0.72, f.d * 0.75, interiorMat, -f.w * 0.24, 0.36, -0.02));
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, f.w * 0.9, 10), mats.chrome);
      rail.rotation.z = Math.PI / 2;
      rail.position.set(0, f.h * 0.76, 0.04);
      root.add(rail);

      const dw = f.w * 0.51;
      const doorMat = f.style === 'white_glass' ? mats.whiteGloss : cabMat;
      // Fixed right door
      root.add(makeBox(dw, f.h - 0.02, 0.026, doorMat, f.w * 0.24, f.h * 0.5, f.d * 0.46, true, true));
      // Sliding left door
      const slider = new THREE.Group();
      slider.position.set(-f.w * 0.24, 0, f.d * 0.5);
      slider.add(makeBox(dw, f.h - 0.02, 0.026, doorMat, 0, f.h * 0.5, 0, true, true));
      slider.add(makeBox(0.022, f.h * 0.92, 0.035, mats.chrome, -dw * 0.46, f.h * 0.5, 0.015));
      root.add(slider);
      animPart = slider;
      break;
    }

    case 'shoe_bench_cabinet': {
      // Custom taupe foyer cabinet with fold-down sitting bench
      root.add(makeBox(f.w, f.h, f.d, mats.taupeCabinet, 0, f.h * 0.5, 0, true, true));
      // Black steel slim base legs
      root.add(makeBox(f.w - 0.04, 0.14, 0.03, mats.blackMetal, 0, 0.07, f.d * 0.45));
      // Fold-down cushioned bench compartment!
      const benchPivot = new THREE.Group();
      benchPivot.position.set(f.w * 0.24, 0.18, f.d * 0.5);
      benchPivot.add(makeBox(f.w * 0.42, 0.48, 0.03, mats.taupeCabinet, 0, 0.24, 0, true, true));
      benchPivot.add(makeBox(f.w * 0.36, 0.4, 0.05, mats.fabricGrey, 0, 0.24, -0.025));
      root.add(benchPivot);
      animPart = benchPivot;
      break;
    }

    case 'display_cabinet': {
      // Dark oak + glass sliding display cabinet with warm LED backlighting
      root.add(makeBox(f.w, f.h, f.d, mats.walnutDark, 0, f.h * 0.5, 0, true, true));
      // Warm LED vertical accent strips inside
      root.add(makeBox(0.02, f.h * 0.85, 0.02, mats.warmLed, -f.w * 0.42, f.h * 0.5, -f.d * 0.35));
      root.add(makeBox(0.02, f.h * 0.85, 0.02, mats.warmLed, f.w * 0.42, f.h * 0.5, -f.d * 0.35));
      for (let i = 1; i <= 3; i++) {
        root.add(makeBox(f.w * 0.92, 0.022, f.d * 0.8, mats.walnutDark, 0, (f.h / 4) * i, -0.02));
      }
      const slider = new THREE.Group();
      slider.position.set(-f.w * 0.24, 0, f.d * 0.5);
      slider.add(makeBox(f.w * 0.5, f.h - 0.04, 0.02, mats.clearGlass, 0, f.h * 0.5, 0, false, false));
      slider.add(makeBox(f.w * 0.5, 0.035, 0.03, mats.blackMetal, 0, f.h - 0.02, 0));
      slider.add(makeBox(f.w * 0.5, 0.035, 0.03, mats.blackMetal, 0, 0.02, 0));
      root.add(slider);
      animPart = slider;
      break;
    }

    case 'bathtub': {
      // Sculpted acrylic built-in bathtub: gleaming clearcoat white (Caribbean #1 new!) vs aged
      const tubMat = isWorn ? mats.ceramicAged : mats.ceramicNew;
      const apronMat = f.style === 'travertine' ? mats.wall('travertine_beige') : tubMat;
      // Outer deck / apron
      root.add(makeBox(f.w, f.h, f.d, apronMat, 0, f.h * 0.5, 0, true, true));
      // Raised crisp white rim
      root.add(makeBox(f.w - 0.04, 0.045, f.d - 0.04, tubMat, 0, f.h + 0.02, 0, true, true));
      // Inner recessed basin
      const basinMat = isNew
        ? new THREE.MeshPhysicalMaterial({ color: 0xf4f9fc, roughness: 0.06, clearcoat: 1.0 })
        : new THREE.MeshStandardMaterial({ color: 0xdcdad4, roughness: 0.32 });
      root.add(makeBox(f.w - 0.22, 0.03, f.d - 0.22, basinMat, 0, f.h + 0.028, 0));
      // Chrome deck-mounted mixer & handheld wand
      root.add(makeBox(0.24, 0.035, 0.07, mats.chrome, f.w * 0.34, f.h + 0.055, -f.d * 0.38));
      root.add(makeBox(0.032, 0.14, 0.14, mats.chrome, f.w * 0.34, f.h + 0.11, -f.d * 0.3));
      // Drain chrome cap
      const drain = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.01, 14), mats.chrome);
      drain.position.set(f.w * 0.3, f.h + 0.044, 0);
      root.add(drain);
      break;
    }

    case 'toilet_bidet':
    case 'toilet_plain': {
      const hasBidet = f.kind === 'toilet_bidet';
      const cerMat = isWorn ? mats.ceramicAged : mats.ceramicNew;
      // Cistern tank (or concealed wall-mount look)
      if (f.style !== 'wall_hung') {
        root.add(makeBox(0.38, 0.42, 0.18, cerMat, 0, 0.62, -f.d * 0.36, true, true));
        // Chrome flush button
        const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.015, 14), mats.chrome);
        btn.position.set(0, 0.835, -f.d * 0.36);
        root.add(btn);
      } else {
        // Concealed flush plate on wall behind
        root.add(makeBox(0.22, 0.14, 0.02, mats.chrome, 0, 1.02, -f.d * 0.48));
      }
      // Pedestal & sculpted bowl
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.36, 18), cerMat);
      ped.position.set(0, 0.18, 0.02);
      ped.castShadow = true;
      root.add(ped);
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.2, 20), cerMat);
      bowl.scale.set(0.92, 1, 1.24);
      bowl.position.set(0, 0.36, 0.07);
      bowl.castShadow = true;
      root.add(bowl);

      // Animated soft-close seat lid
      const lidPivot = new THREE.Group();
      lidPivot.position.set(0, 0.47, -0.15);
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.195, 0.026, 20), hasBidet ? mats.ceramicNew : cerMat);
      lid.scale.set(0.92, 1, 1.24);
      lid.position.set(0, 0, 0.22);
      lidPivot.add(lid);
      root.add(lidPivot);
      animPart = lidPivot;

      if (hasBidet) {
        // Unmistakable NEW Electronic Bidet Side Control Panel + Glowing LEDs + Supply Hose!
        root.add(makeBox(0.11, 0.04, 0.22, mats.bidetPanel, 0.23, 0.47, 0.04, true, true));
        root.add(makeBox(0.03, 0.015, 0.03, mats.bidetLed, 0.24, 0.495, 0.08));
        root.add(makeBox(0.03, 0.015, 0.03, new THREE.MeshBasicMaterial({ color: 0x38bdf8 }), 0.24, 0.495, 0.02));
        // Flexible water supply hose on left
        const hose = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.012, 8, 16, Math.PI), mats.whiteMatte);
        hose.position.set(-0.22, 0.35, -0.14);
        root.add(hose);
      }
      break;
    }

    case 'vanity_glass_vessel': {
      // Signature Caribbean Master Bath travertine counter + green glass circular vessel sink!
      root.add(makeBox(f.w, 0.09, f.d, mats.wall('travertine_beige'), 0, 0.78, 0, true, true));
      root.add(makeBox(f.w * 0.85, 0.32, f.d * 0.75, mats.honeyWood, 0, 0.57, -0.04));
      // Green tinted glass vessel bowl
      const vessel = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.14, 0.14, 24), mats.greenVesselGlass);
      vessel.position.set(0, 0.89, 0.04);
      root.add(vessel);
      // Chrome mixer
      root.add(makeBox(0.03, 0.22, 0.03, mats.chrome, 0, 0.93, -f.d * 0.34));
      root.add(makeBox(0.025, 0.025, 0.14, mats.chrome, 0, 1.03, -f.d * 0.26));
      // Mirror above
      root.add(makeBox(f.w * 0.92, 0.9, 0.025, mats.cleanSteel, 0, 1.56, -f.d * 0.48));
      break;
    }

    case 'vanity_modern': {
      // Black granite or modern floating bathroom vanity + mirror cabinet
      const topMat = f.style === 'black_granite' ? mats.blackGranite : mats.creamQuartz;
      const bodyMat = f.style === 'walnut' ? mats.walnutDark : mats.whiteGloss;
      root.add(makeBox(f.w, 0.42, f.d - 0.03, bodyMat, 0, 0.58, -0.01, true, true));
      root.add(makeBox(f.w + 0.02, 0.06, f.d + 0.02, topMat, 0, 0.82, 0, true, true));
      // White ceramic basin
      const basin = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.36), mats.ceramicNew);
      basin.position.set(0, 0.87, 0.02);
      root.add(basin);
      root.add(makeBox(0.028, 0.16, 0.028, mats.chrome, 0, 0.92, -f.d * 0.32));
      root.add(makeBox(0.024, 0.024, 0.12, mats.chrome, 0, 0.99, -f.d * 0.25));
      // Mirror cabinet with warm cove light
      const mirrorPivot = new THREE.Group();
      mirrorPivot.position.set(-f.w * 0.46, 1.12, -f.d * 0.38);
      mirrorPivot.add(makeBox(f.w * 0.92, 0.84, 0.12, mats.cleanSteel, f.w * 0.46, 0.42, 0));
      root.add(mirrorPivot);
      root.add(makeBox(f.w * 0.9, 0.02, 0.04, mats.warmLed, 0, 1.98, -f.d * 0.35));
      animPart = mirrorPivot;
      break;
    }

    case 'shower_stall': {
      // Frameless glass shower enclosure with hinged glass door & chrome rain shower column
      const glassMat = mats.clearGlass;
      // Fixed side panel
      root.add(makeBox(0.018, f.h, f.d, glassMat, -f.w * 0.5, f.h * 0.5, 0, false, false));
      // Hinged front glass door
      const doorPivot = new THREE.Group();
      doorPivot.position.set(-f.w * 0.5, 0, f.d * 0.5);
      doorPivot.add(makeBox(f.w * 0.96, f.h, 0.018, glassMat, f.w * 0.48, f.h * 0.5, 0, false, false));
      // Chrome handle bar
      doorPivot.add(makeBox(0.02, 0.36, 0.06, mats.chrome, f.w * 0.86, 1.05, 0.01));
      root.add(doorPivot);
      // Chrome shower riser & rain head on back wall
      root.add(makeBox(0.026, 1.35, 0.026, mats.chrome, 0, 1.5, -f.d * 0.45));
      const head = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.02, 18), mats.chrome);
      head.position.set(0, 2.12, -f.d * 0.28);
      root.add(head);
      root.add(makeBox(0.2, 0.05, 0.07, mats.chrome, 0, 1.08, -f.d * 0.43));
      animPart = doorPivot;
      break;
    }

    case 'curtain': {
      // Dual-panel floor-to-ceiling drapery that slides open/closed AND attenuates sunlight!
      const cMat = f.style === 'gold' ? mats.fabricCurtainGold : mats.fabricCurtain;
      // Ceiling track
      root.add(makeBox(f.w, 0.035, 0.06, mats.whiteMatte, 0, f.h, 0));
      const leftPanel = new THREE.Group();
      leftPanel.position.set(-f.w * 0.5, 0, 0);
      // Pleated folds
      const folds = 6;
      const segW = (f.w * 0.5) / folds;
      for (let i = 0; i < folds; i++) {
        leftPanel.add(
          makeBox(segW * 0.92, f.h - 0.04, 0.07 + (i % 2) * 0.04, cMat, segW * (i + 0.5), f.h * 0.5 - 0.02, 0, true, true),
        );
      }
      root.add(leftPanel);

      const rightPanel = new THREE.Group();
      rightPanel.position.set(f.w * 0.5, 0, 0);
      for (let i = 0; i < folds; i++) {
        rightPanel.add(
          makeBox(segW * 0.92, f.h - 0.04, 0.07 + (i % 2) * 0.04, cMat, -segW * (i + 0.5), f.h * 0.5 - 0.02, 0, true, true),
        );
      }
      root.add(rightPanel);
      animPart = leftPanel;
      animPart2 = rightPanel;
      break;
    }

    case 'blinds': {
      // Venetian / zebra horizontal blinds that roll up/down & attenuate sunlight!
      const bMat = f.style === 'brown' ? mats.walnutDark : mats.taupeCabinet;
      root.add(makeBox(f.w, 0.06, 0.07, mats.whiteMatte, 0, f.h, 0));
      const slatGroup = new THREE.Group();
      slatGroup.position.set(0, f.h, 0);
      const count = Math.min(20, Math.max(8, Math.round(f.h * 9)));
      const step = f.h / count;
      for (let i = 0; i < count; i++) {
        slatGroup.add(makeBox(f.w - 0.02, step * 0.62, 0.025, bMat, 0, -(i + 0.5) * step, 0, false, true));
      }
      root.add(slatGroup);
      animPart = slatGroup;
      break;
    }

    case 'sofa_l': {
      const sMat = mats.fabricGrey;
      // Main seat + backrest + chaise lounge
      root.add(makeBox(f.w, 0.4, f.d * 0.46, sMat, 0, 0.2, -f.d * 0.27, true, true));
      root.add(makeBox(f.w, 0.45, 0.2, sMat, 0, 0.56, -f.d * 0.42, true, true));
      root.add(makeBox(0.2, 0.54, f.d * 0.46, sMat, -f.w * 0.5 + 0.1, 0.27, -f.d * 0.27, true, true));
      // L-chaise wing
      root.add(makeBox(f.w * 0.38, 0.4, f.d * 0.56, sMat, f.w * 0.31, 0.2, f.d * 0.22, true, true));
      break;
    }

    case 'sofa_curved': {
      // Sculptural curved cream bouclé sofa
      const sMat = mats.fabricCream;
      const segs = 5;
      for (let i = 0; i < segs; i++) {
        const a = ((i / (segs - 1)) - 0.5) * 1.1;
        const px = Math.sin(a) * (f.w * 0.46);
        const pz = (1 - Math.cos(a)) * 0.45;
        const seat = makeBox(f.w * 0.26, 0.4, 0.78, sMat, px, 0.2, pz, true, true);
        seat.rotation.y = -a;
        root.add(seat);
        const back = makeBox(f.w * 0.26, 0.42, 0.2, sMat, px - Math.sin(a) * 0.28, 0.54, pz - Math.cos(a) * 0.28, true, true);
        back.rotation.y = -a;
        root.add(back);
      }
      break;
    }

    case 'sofa_compact': {
      const sMat = mats.fabricGrey;
      root.add(makeBox(f.w, 0.38, f.d, sMat, 0, 0.23, 0, true, true));
      root.add(makeBox(f.w, 0.44, 0.2, sMat, 0, 0.56, -f.d * 0.4, true, true));
      root.add(makeBox(0.16, 0.52, f.d, sMat, -f.w * 0.5 + 0.08, 0.3, 0, true, true));
      root.add(makeBox(0.16, 0.52, f.d, sMat, f.w * 0.5 - 0.08, 0.3, 0, true, true));
      break;
    }

    case 'dining_table': {
      const topMat = f.style === 'dark_marble' ? mats.darkMarble : f.style === 'walnut' ? mats.walnutDark : mats.whiteGloss;
      const chairMat = f.style === 'leather_black' ? mats.leatherBlack : f.style === 'red' ? mats.leatherRed : mats.whiteMatte;
      root.add(makeBox(f.w, 0.05, f.d, topMat, 0, f.h - 0.025, 0, true, true));
      // Fluted pedestal or 4 slim legs
      if (f.style === 'pedestal') {
        const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, f.h - 0.05, 16), mats.blackMetal);
        ped.position.set(0, (f.h - 0.05) * 0.5, 0);
        root.add(ped);
      } else {
        for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          root.add(makeBox(0.05, f.h - 0.05, 0.05, mats.blackMetal, lx * (f.w * 0.44), (f.h - 0.05) * 0.5, lz * (f.d * 0.42)));
        }
      }
      // 4 chairs tucked neatly around table
      const chairPositions: [number, number, number][] = [
        [-f.w * 0.25, -f.d * 0.62, 0],
        [f.w * 0.25, -f.d * 0.62, 0],
        [-f.w * 0.25, f.d * 0.62, Math.PI],
        [f.w * 0.25, f.d * 0.62, Math.PI],
      ];
      for (const [cx, cz, ry] of chairPositions) {
        const ch = new THREE.Group();
        ch.position.set(cx, 0, cz);
        ch.rotation.y = ry;
        ch.add(makeBox(0.42, 0.05, 0.4, chairMat, 0, 0.45, 0, true, true));
        ch.add(makeBox(0.42, 0.36, 0.05, chairMat, 0, 0.65, -0.18, true, true));
        ch.add(makeBox(0.03, 0.44, 0.03, mats.blackMetal, -0.18, 0.22, -0.16));
        ch.add(makeBox(0.03, 0.44, 0.03, mats.blackMetal, 0.18, 0.22, -0.16));
        ch.add(makeBox(0.03, 0.44, 0.03, mats.blackMetal, -0.18, 0.22, 0.16));
        ch.add(makeBox(0.03, 0.44, 0.03, mats.blackMetal, 0.18, 0.22, 0.16));
        root.add(ch);
      }
      break;
    }

    case 'coffee_table': {
      const topMat = f.style === 'bronze' ? mats.bronzeMetal : mats.honeyWood;
      const top = new THREE.Mesh(new THREE.CylinderGeometry(f.w * 0.5, f.w * 0.5, 0.04, 24), topMat);
      top.position.set(0, f.h - 0.02, 0);
      top.castShadow = true;
      root.add(top);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(f.w * 0.26, f.w * 0.3, f.h - 0.04, 18), topMat);
      base.position.set(0, (f.h - 0.04) * 0.5, 0);
      root.add(base);
      break;
    }

    case 'armchair': {
      const aMat =
        f.style === 'magenta'
          ? mats.fabricMagenta
          : f.style === 'red'
            ? mats.leatherRed
            : f.style === 'tan'
              ? mats.leatherTan
              : mats.fabricCream;
      root.add(makeBox(f.w, 0.36, f.d, aMat, 0, 0.24, 0, true, true));
      root.add(makeBox(f.w, 0.46, 0.18, aMat, 0, 0.58, -f.d * 0.4, true, true));
      root.add(makeBox(0.14, 0.46, f.d * 0.9, aMat, -f.w * 0.44, 0.34, 0));
      root.add(makeBox(0.14, 0.46, f.d * 0.9, aMat, f.w * 0.44, 0.34, 0));
      break;
    }

    case 'bed': {
      const frameMat = f.style === 'leather' ? mats.leatherBlack : woodMat;
      const sheetMat = f.style === 'grey' ? mats.taupeCabinet : mats.mattressWhite;
      root.add(makeBox(f.w, 0.26, f.d, frameMat, 0, 0.13, 0, true, true));
      root.add(makeBox(f.w + 0.04, 1.05, 0.1, frameMat, 0, 0.55, -f.d * 0.5 + 0.05, true, true));
      root.add(makeBox(f.w - 0.06, 0.24, f.d - 0.12, sheetMat, 0, 0.38, 0.02, true, true));
      // Pillows
      root.add(makeBox(f.w * 0.38, 0.14, 0.38, mats.whiteGloss, -f.w * 0.22, 0.55, -f.d * 0.34));
      root.add(makeBox(f.w * 0.38, 0.14, 0.38, mats.whiteGloss, f.w * 0.22, 0.55, -f.d * 0.34));
      break;
    }

    case 'desk': {
      const topMat = f.style === 'dark' ? mats.taupeCabinet : mats.whiteGloss;
      root.add(makeBox(f.w, 0.04, f.d, topMat, 0, f.h - 0.02, 0, true, true));
      root.add(makeBox(0.04, f.h - 0.04, f.d - 0.06, mats.blackMetal, -f.w * 0.46, (f.h - 0.04) * 0.5, 0));
      root.add(makeBox(0.04, f.h - 0.04, f.d - 0.06, mats.blackMetal, f.w * 0.46, (f.h - 0.04) * 0.5, 0));
      if (f.style === 'power_track') {
        // Corals Bedroom 2 horizontal power-track rail on wall behind desk!
        root.add(makeBox(f.w * 1.1, 0.065, 0.03, mats.cleanSteel, 0, f.h + 0.22, -f.d * 0.5));
      }
      break;
    }

    case 'bookshelf': {
      root.add(makeBox(f.w, f.h, f.d, mats.whiteMatte, 0, f.h * 0.5, 0, true, true));
      // Decorative book blocks
      const bookCols = [0x3b82f6, 0xef4444, 0x10b981, 0xf59e0b, 0x475569];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 4; c++) {
          const bMat = new THREE.MeshStandardMaterial({ color: bookCols[(r * 4 + c) % bookCols.length], roughness: 0.7 });
          root.add(makeBox(f.w * 0.16, 0.22, f.d * 0.65, bMat, -f.w * 0.34 + c * (f.w * 0.22), 0.28 + r * 0.36, 0.05));
        }
      }
      break;
    }

    case 'tv_console': {
      root.add(makeBox(f.w, f.h, f.d, mats.blackMetal, 0, f.h * 0.5, 0, true, true));
      // Flat screen TV above
      root.add(makeBox(f.w * 0.78, 0.68, 0.04, mats.darkGlass, 0, f.h + 0.42, -f.d * 0.1));
      break;
    }

    case 'storage_rack': {
      // Heavy-duty black shelving rack (Corals bomb shelter!)
      for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        root.add(makeBox(0.035, f.h, 0.035, mats.blackMetal, lx * (f.w * 0.48), f.h * 0.5, lz * (f.d * 0.48)));
      }
      for (let s = 0; s < 5; s++) {
        root.add(makeBox(f.w, 0.025, f.d, mats.blackMetal, 0, 0.15 + s * ((f.h - 0.25) / 4), 0));
      }
      break;
    }

    case 'pendant_light': {
      // Sculptural blown-glass pendant lights (Corals!) or track spotlights (Reflections #1!)
      if (f.style === 'track') {
        root.add(makeBox(f.w, 0.03, 0.04, mats.cleanSteel, 0, 0, 0));
        for (let i = -1.5; i <= 1.5; i += 1) {
          const spot = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.09, 12), mats.cleanSteel);
          spot.position.set(i * (f.w * 0.25), -0.07, 0);
          root.add(spot);
        }
      } else {
        for (const ox of [-0.28, 0, 0.28]) {
          root.add(makeBox(0.01, f.h, 0.01, mats.chrome, ox, -f.h * 0.5, 0));
          const globe = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 12), mats.warmLed);
          globe.position.set(ox, -f.h, 0);
          root.add(globe);
        }
      }
      break;
    }

    case 'ac_linear': {
      root.add(makeBox(f.w, 0.04, f.d, mats.blackMetal, 0, 0, 0));
      root.add(makeBox(f.w + 0.04, 0.02, f.d + 0.04, mats.whiteMatte, 0, 0.01, 0));
      break;
    }

    case 'bike_decor': {
      // Road bike parked in Reflections #2 living room!
      const wheel1 = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.024, 10, 24), mats.blackMetal);
      wheel1.position.set(-0.48, 0.34, 0);
      root.add(wheel1);
      const wheel2 = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.024, 10, 24), mats.blackMetal);
      wheel2.position.set(0.48, 0.34, 0);
      root.add(wheel2);
      root.add(makeBox(0.95, 0.04, 0.04, mats.blackMetal, 0, 0.62, 0));
      root.add(makeBox(0.04, 0.55, 0.04, mats.blackMetal, -0.35, 0.64, 0));
      break;
    }
  }

  // Subtle interactive floating beacon dot on inspectable fixtures so users immediately spot key items!
  if (f.inspect) {
    const color =
      f.inspect.condition === 'new'
        ? 0x10b981
        : f.inspect.condition === 'worn' || f.inspect.condition === 'missing'
          ? 0xf43f5e
          : 0x38bdf8;
    const bMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.92, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.05, 0.085, 20), bMat);
    ring.position.set(0, Math.min(1.65, Math.max(0.65, f.h + 0.16)), f.d * 0.5 + 0.08);
    root.add(ring);
    beacon = ring;
  }

  if (f.interaction !== 'none' || f.inspect) {
    tagInteractive(root, f.id);
  }

  const focusWorld = new THREE.Vector3(f.x, f.y + Math.min(1.3, f.h * 0.55), f.z);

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

/** Builds a complete, self-contained 3D architectural scene for one property. */
export function buildTourScene(property: TourProperty, mats: MaterialPalette): BuiltTourScene {
  const root = new THREE.Group();
  const collision = new CollisionWorld(property.rooms, property.walls);
  const glazingMats: THREE.MeshPhysicalMaterial[] = [];
  const sunbeamAnchors: Array<{ pos: THREE.Vector3; normal: THREE.Vector3; width: number; height: number }> = [];
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];

  const bounds = {
    minX: collision.minX + 1,
    maxX: collision.maxX - 1,
    minZ: collision.minZ + 1,
    maxZ: collision.maxZ - 1,
  };
  const center = new THREE.Vector3((bounds.minX + bounds.maxX) * 0.5, 1.4, (bounds.minZ + bounds.maxZ) * 0.5);

  // 1. Rooms: Floors, Ceilings, Recessed Ceiling Downlights
  const interiorLights: THREE.PointLight[] = [];
  for (let i = 0; i < property.rooms.length; i++) {
    const r = property.rooms[i];
    const rw = Math.abs(r.x2 - r.x1);
    const rd = Math.abs(r.z2 - r.z1);
    const cx = (r.x1 + r.x2) * 0.5;
    const cz = (r.z1 + r.z2) * 0.5;
    const ch = r.ceilingHeight ?? 2.85;

    // Floor slab
    const floorMat = mats.floor(r.floor, Math.max(1, rw * 0.55), Math.max(1, rd * 0.55));
    const floorGeo = new THREE.PlaneGeometry(rw, rd);
    ownedGeos.push(floorGeo);
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.set(cx, r.isBalcony ? -0.02 : 0, cz);
    floorMesh.receiveShadow = true;
    root.add(floorMesh);

    // Ceiling (balconies have lighter soffit overhang)
    const ceilGeo = new THREE.PlaneGeometry(rw, rd);
    ownedGeos.push(ceilGeo);
    const ceilMesh = new THREE.Mesh(ceilGeo, mats.whiteMatte);
    ceilMesh.rotation.x = Math.PI / 2;
    ceilMesh.position.set(cx, ch, cz);
    root.add(ceilMesh);

    // Recessed LED downlight fixture on ceiling
    if (!r.isBalcony && rw * rd >= 2.2) {
      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.015, 14), mats.warmLed);
      lamp.position.set(cx, ch - 0.008, cz);
      root.add(lamp);
      // Keep real PointLights to top 3 largest rooms for crisp mobile 60-120fps performance
      if (interiorLights.length < 3 && rw * rd >= 7.5) {
        const pl = new THREE.PointLight(0xfff4e0, 0.55, 9.5, 1.6);
        pl.position.set(cx, ch - 0.25, cz);
        root.add(pl);
        interiorLights.push(pl);
      }
    }
  }

  // 2. Walls & Openings
  for (const w of property.walls) {
    const wg = buildWallSegment(w, mats, glazingMats, sunbeamAnchors);
    root.add(wg);
  }

  // 3. Interactive & Architectural Fixtures
  const interactives: InteractiveHandle[] = [];
  const raycastTargets: THREE.Object3D[] = [];
  for (const f of property.fixtures) {
    const handle = buildFixture(f, mats);
    root.add(handle.root);
    interactives.push(handle);
    if (f.interaction !== 'none' || f.inspect) {
      raycastTargets.push(handle.root);
    }
  }

  // 4. 360° Painted Exterior Vista Cylinder (matches exact condo view: lagoon/pool/courtyard/construction/canal+cablecar!)
  const backdropTex = getExteriorBackdropTexture(property.exteriorBackdrop);
  const backdropGeo = new THREE.CylinderGeometry(36, 36, 26, 36, 1, true);
  ownedGeos.push(backdropGeo);
  const backdropMat = new THREE.MeshBasicMaterial({ map: backdropTex, side: THREE.BackSide, fog: false });
  ownedMats.push(backdropMat);
  const backdropMesh = new THREE.Mesh(backdropGeo, backdropMat);
  backdropMesh.position.set(center.x, 4.5, center.z);
  root.add(backdropMesh);

  // Exterior ground plane outside balcony so looking down never sees void
  const extGroundGeo = new THREE.PlaneGeometry(76, 76);
  ownedGeos.push(extGroundGeo);
  const extGroundMat = new THREE.MeshBasicMaterial({
    color:
      property.exteriorBackdrop === 'construction_west'
        ? 0xa88a62
        : property.exteriorBackdrop === 'pool_palms'
          ? 0x2299c8
          : 0x2b7e7c,
  });
  ownedMats.push(extGroundMat);
  const extGround = new THREE.Mesh(extGroundGeo, extGroundMat);
  extGround.rotation.x = -Math.PI / 2;
  extGround.position.set(center.x, -4.2, center.z);
  root.add(extGround);

  // 5. Volumetric Sunbeam Shafts anchored at Exterior Glazing
  const sunbeamGroup = new THREE.Group();
  const sunbeamMats: THREE.MeshBasicMaterial[] = [];
  for (const a of sunbeamAnchors) {
    // Orient normal inward toward unit center
    const toCenter = center.clone().sub(a.pos);
    toCenter.y = 0;
    if (a.normal.dot(toCenter) < 0) a.normal.negate();

    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffe4a8,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    ownedMats.push(beamMat);
    sunbeamMats.push(beamMat);

    // Floor sun patch projected inward from window
    const patchGeo = new THREE.PlaneGeometry(Math.min(4.2, a.width * 0.92), 3.6);
    ownedGeos.push(patchGeo);
    const patch = new THREE.Mesh(patchGeo, beamMat);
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
  const heatGeo = new THREE.PlaneGeometry(spanX, spanZ, 1, 1);
  ownedGeos.push(heatGeo);
  // Find primary exterior glazed edge Z or X to compute distance from sunlit facade
  const mainAnchor = sunbeamAnchors[0] ?? {
    pos: new THREE.Vector3(center.x, 1.2, bounds.minZ),
    normal: new THREE.Vector3(0, 0, 1),
  };
  const heatOverlayMat = new THREE.ShaderMaterial({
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
  });
  ownedMats.push(heatOverlayMat);
  const heatOverlayMesh = new THREE.Mesh(heatGeo, heatOverlayMat);
  heatOverlayMesh.rotation.x = -Math.PI / 2;
  heatOverlayMesh.position.set(center.x, 0.028, center.z);
  heatOverlayMesh.visible = false;
  root.add(heatOverlayMesh);

  return {
    property,
    root,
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
      for (const g of ownedGeos) g.dispose();
      for (const m of ownedMats) m.dispose();
      for (const gm of glazingMats) gm.dispose();
    },
  };
}
