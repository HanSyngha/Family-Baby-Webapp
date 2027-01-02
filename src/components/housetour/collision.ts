import type { RoomDef, WallSegmentDef } from './types';

/**
 * 2D Capsule-vs-Segment Sliding Collision Engine for smooth 1st-person navigation.
 * Splits wall segments around doorways & sliding glass openings so players pass
 * cleanly through rooms without ever snagging on doorframes or corners.
 */

export interface WallColliderSeg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfThick: number;
}

export interface RoomBounds {
  id: string;
  name: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
}

export class CollisionWorld {
  readonly segments: WallColliderSeg[] = [];
  readonly rooms: RoomBounds[] = [];
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;

  constructor(rooms: RoomDef[], walls: WallSegmentDef[]) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const r of rooms) {
      const rx1 = Math.min(r.x1, r.x2);
      const rx2 = Math.max(r.x1, r.x2);
      const rz1 = Math.min(r.z1, r.z2);
      const rz2 = Math.max(r.z1, r.z2);
      this.rooms.push({ id: r.id, name: r.name, x1: rx1, z1: rz1, x2: rx2, z2: rz2 });
      if (rx1 < minX) minX = rx1;
      if (rx2 > maxX) maxX = rx2;
      if (rz1 < minZ) minZ = rz1;
      if (rz2 > maxZ) maxZ = rz2;
    }

    this.minX = Number.isFinite(minX) ? minX - 1 : -10;
    this.maxX = Number.isFinite(maxX) ? maxX + 1 : 10;
    this.minZ = Number.isFinite(minZ) ? minZ - 1 : -10;
    this.maxZ = Number.isFinite(maxZ) ? maxZ + 1 : 10;

    for (const w of walls) {
      const dx = w.x2 - w.x1;
      const dz = w.z2 - w.z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      const ux = dx / len;
      const uz = dz / len;
      const halfThick = (w.thickness ?? 0.14) * 0.5;

      // Passable openings: doorway, glass_slider, balcony_open
      const passable = (w.openings ?? [])
        .filter(o => o.kind === 'doorway' || o.kind === 'glass_slider' || o.kind === 'balcony_open')
        .sort((a, b) => a.offset - b.offset);

      let cursor = 0;
      for (const op of passable) {
        const start = Math.max(cursor, op.offset);
        const end = Math.min(len, op.offset + op.width);
        if (start - cursor > 0.06) {
          this.segments.push({
            ax: w.x1 + ux * cursor,
            az: w.z1 + uz * cursor,
            bx: w.x1 + ux * start,
            bz: w.z1 + uz * start,
            halfThick,
          });
        }
        cursor = Math.max(cursor, end);
      }
      if (len - cursor > 0.06) {
        this.segments.push({
          ax: w.x1 + ux * cursor,
          az: w.z1 + uz * cursor,
          bx: w.x2,
          bz: w.z2,
          halfThick,
        });
      }
    }
  }

  /**
   * Resolves a desired (x, z) position with a capsule radius using iterative projection
   * for crisp, snag-free wall sliding.
   */
  resolve(x: number, z: number, radius = 0.24): { x: number; z: number } {
    let px = Math.max(this.minX, Math.min(this.maxX, x));
    let pz = Math.max(this.minZ, Math.min(this.maxZ, z));

    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      for (let i = 0; i < this.segments.length; i++) {
        const s = this.segments[i];
        const abx = s.bx - s.ax;
        const abz = s.bz - s.az;
        const abLenSq = abx * abx + abz * abz;
        if (abLenSq < 1e-6) continue;
        const t = Math.max(0, Math.min(1, ((px - s.ax) * abx + (pz - s.az) * abz) / abLenSq));
        const cx = s.ax + abx * t;
        const cz = s.az + abz * t;
        const dx = px - cx;
        const dz = pz - cz;
        const distSq = dx * dx + dz * dz;
        const minDist = radius + s.halfThick;
        if (distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq);
          if (dist > 1e-5) {
            const push = minDist - dist;
            px += (dx / dist) * push;
            pz += (dz / dist) * push;
          } else {
            // Fallback normal push perpendicular to segment
            const invLen = 1 / Math.sqrt(abLenSq);
            px += -abz * invLen * minDist;
            pz += abx * invLen * minDist;
          }
          moved = true;
        }
      }
      if (!moved) break;
    }

    return { x: px, z: pz };
  }

  roomAt(x: number, z: number): string {
    for (const r of this.rooms) {
      if (x >= r.x1 && x <= r.x2 && z >= r.z1 && z <= r.z2) return r.name;
    }
    // Nearest room fallback
    let best = this.rooms[0]?.name ?? '실내';
    let bestD = Infinity;
    for (const r of this.rooms) {
      const cx = (r.x1 + r.x2) * 0.5;
      const cz = (r.z1 + r.z2) * 0.5;
      const d = Math.hypot(x - cx, z - cz);
      if (d < bestD) {
        bestD = d;
        best = r.name;
      }
    }
    return best;
  }
}
