/**
 * The landing back-pitch (`0x145583ed0`) and the `MeshLandingResponse`
 * sweep it reads (`0x1455a8d80`, result `0x145599790`), display only:
 * findings/mesh-spring-damper.md part 4 section 5 (air step 3) and
 * findings/static-gaps.md section 10.
 *
 * - **Start** (`0x1455a8d80`, once per spring-damper update, before the air
 *   lean): only while descending (`V . up < 0`) and with no sweep pending;
 *   otherwise the state is reset (`0x1455a924e`). One capsule sweep down
 *   gravity from the capsule's location: radius `R`, half-height
 *   `max(HH - shrink, R)` with `shrink = max(0, 0.1 (HH - R))` (10 for the
 *   600 / 700 capsule), length `L = max(LandingDistanceRange) + shrink`,
 *   the capsule's rotation, the capsule's own channel with the owner
 *   ignored (the movement sweeps' filter).
 * - **Result** (`0x145599790`): asynchronous; stock `UWorld::Tick` runs the
 *   previous frame's delegates at its start, so a sweep started in update N
 *   is applied at the start of update N + 1, before its movement. The world
 *   is static here, so the sweep runs at once and only its result waits. A
 *   blocking, non-penetrating, walkable hit within edge tolerance sets hit
 *   and `distance = clamp(Time L - shrink, 0, max(0, L - shrink))`; a miss
 *   keeps the last hit and distance for two misses, the third clears them.
 * - **Back-pitch** (`0x145583ed0`, after the air lean): with a hit while
 *   descending, `k = (1 - SmoothStep(500, 3500, distance)) x SmoothStep(0,
 *   1500, fall speed)`; `pitch = lerp(pitch, LandingBackPitchDegrees, k)`,
 *   `roll *= 1 - k`.
 */
import type { Capsule, CollisionWorld } from '../../collision/world';
import {
  KINDA_SMALL_NUMBER,
  sizeSquared2D,
  sub,
  vec,
  type Vec3,
} from '../../math/vec';
import type { Tilt } from './tilt';

/** `SMeshMovementResponseSettings` C++ defaults the landing reads
 * (findings/mesh-spring-damper.md section 7). */
export const LANDING_RESPONSE = {
  /** `LandingDistanceRange` (X, Y), cm. */
  distanceRange: { x: 3500, y: 500 },
  /** `LandingBackPitchDegrees`. */
  backPitch: 10,
  /** The fall speed at which the back-pitch is full (`FullSpeed.Y`), cm/s. */
  fullFallSpeed: 1500,
} as const;

/** Stock `UCharacterMovementComponent::SWEEP_EDGE_REJECT_DISTANCE`. */
const SWEEP_EDGE_REJECT_DISTANCE = 0.15;
/** The miss that clears a held hit (`0x145599af1`..`0x145599b09`). */
const MISSES_TO_CLEAR = 3;

/** Stock `FMath::SmoothStep` (`0x145572ea0`). */
export function smoothStep(a: number, b: number, x: number): number {
  if (x < a) return 0;
  if (x >= b) return 1;
  const t = (x - a) / (b - a);
  return t * t * (3 - 2 * t);
}

/** What the landing sweep needs of the movement component. */
export interface LandingSweepInput {
  collision: CollisionWorld;
  capsule: Capsule;
  location: Vec3;
  velocity: Vec3;
  rotation: readonly [number, number, number, number];
  walkableFloorZ: number;
}

interface SweepResult {
  hit: boolean;
  distance: number;
}

export class LandingSweep {
  /** `+0x1485`. */
  hit = false;
  /** `+0x1486`. */
  misses = 0;
  /** `+0x1488`, cm from the capsule's bottom (less the shrink). */
  distance = 0;
  /** A sweep started last update, applied at the start of this one
   * (`+0x1484` pending). */
  private pending: SweepResult | null = null;

  /** The state reset (`0x1455a924e`; also a new robot): pending results
   * are dropped (the counter `+0x1480` moves on). */
  reset(): void {
    this.hit = false;
    this.misses = 0;
    this.distance = 0;
    this.pending = null;
  }

  /** Start of an update: the previous update's result arrives. */
  deliver(): void {
    const r = this.pending;
    if (!r) return;
    this.pending = null;
    if (r.hit) {
      this.hit = true;
      this.misses = 0;
      this.distance = r.distance;
      return;
    }
    this.misses++;
    if (this.misses >= MISSES_TO_CLEAR) {
      this.hit = false;
      this.distance = 0;
    }
  }

  /** `0x1455a8d80`, from the spring-damper update. */
  start(m: LandingSweepInput): void {
    // V . up < 0, up (0, 0, 1).
    if (!(m.velocity.z < 0)) {
      this.reset();
      return;
    }
    if (this.pending) return;
    const R = m.capsule.radius;
    const HH = m.capsule.halfHeight;
    const shrink = Math.max(0, 0.1 * (HH - R));
    const shape: Capsule = {
      radius: R,
      halfHeight: Math.max(HH - shrink, R),
    };
    const L =
      Math.max(
        LANDING_RESPONSE.distanceRange.x,
        LANDING_RESPONSE.distanceRange.y
      ) + shrink;
    const start = m.location;
    const end = vec(start.x, start.y, start.z - L);
    const q = m.collision.sweepCapsule(start, end, shape, {
      rotation: m.rotation,
    });
    const reduced = Math.max(
      SWEEP_EDGE_REJECT_DISTANCE + KINDA_SMALL_NUMBER,
      R - SWEEP_EDGE_REJECT_DISTANCE
    );
    const accepted =
      q !== null &&
      !q.startPenetrating &&
      q.impactNormal.z >= KINDA_SMALL_NUMBER &&
      q.impactNormal.z >= m.walkableFloorZ &&
      sizeSquared2D(sub(q.impactPoint, q.location)) < reduced * reduced;
    this.pending = accepted
      ? {
          hit: true,
          distance: Math.min(
            Math.max(q.time * L - shrink, 0),
            Math.max(0, L - shrink)
          ),
        }
      : { hit: false, distance: 0 };
  }

  /** `0x145583ed0`: the back-pitch blend toward `LandingBackPitchDegrees`. */
  backPitch(tilt: Tilt, velocity: Vec3): Tilt {
    if (!this.hit || !(velocity.z < 0)) return tilt;
    const r = LANDING_RESPONSE;
    const near = Math.min(r.distanceRange.x, r.distanceRange.y);
    const far = Math.max(r.distanceRange.x, r.distanceRange.y);
    const k =
      (1 - smoothStep(near, far, this.distance)) *
      smoothStep(0, r.fullFallSpeed, -velocity.z);
    return {
      pitch: tilt.pitch + (r.backPitch - tilt.pitch) * k,
      roll: tilt.roll * (1 - k),
    };
  }
}
