/**
 * The master pelvis sway (`0x1455ab8b0`, master branch), two-legged, from
 * findings/mesh-spring-damper.md "Research part 5", "The pelvis sway, per
 * update": a lagged copy of the mesh root's nominal position follows the
 * real one through three stock float springs (one per world axis, float32
 * on world coordinates), toward a target with a slope lean, a floor
 * drag-down and a forced-turn pull. The lag, in the capsule's frame and
 * negated, is the sway offset: next update's tilt input (the spring-damper
 * runs first) and this update's pelvis shift (the mesh location).
 */
import { evalCurve } from '../../data/rich_curve';
import type { ChassisAnimSettings } from '../../data/chassis_anim';
import {
  add,
  dot,
  f32,
  safeNormal,
  safeNormal2D,
  scale,
  size,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../math/vec';
import {
  quatRotateVector,
  quatUnrotateVector,
  type QuatIn,
} from '../../math/quat';
import { rotatorRotateVector } from '../../math/ue_rotation';
import {
  fInterpTo,
  floatSpringInterp,
  newFloatSpringState,
  vInterpTo,
  type FloatSpringState,
} from '../../math/spring';

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

/** Constants of `0x1455ab8b0` (part 5, "Constants"). */
export const SWAY = {
  /** Stiffness when idle or not in a valid mode, and the near-clamp
   * target (X, Y, Z). */
  idleStiffness: [26, 26, 10] as const,
  idleDamping: [1, 1, 1] as const,
  /** Near-clamp softening start and width, times R. */
  clampStart: 0.7,
  clampWidth: 0.3,
  /** Cap on the offset's length, times R. */
  maxOffset: 2,
  /** Z correction `-0.5 (|L.x| + |L.y|)`. */
  zCorrection: 0.5,
  /** Reset thresholds (offset and spring velocity). */
  resetThreshold: 0.1,
  /** Forced-turn pelvis pull back and down, cm. */
  forcedTurnBack: 75,
  forcedTurnDown: 50,
  /** FInterpTo speed of the forced-turn lean and the drag-down. */
  interpSpeed: 3,
  /** VInterpTo speed of the smoothed surface direction. */
  upInterpSpeed: 2,
  /** "Within 30 degrees of up" on the surface direction (`0x1441b5f00`). */
  surfaceLimitDeg: 30,
} as const;

export interface SwayInput {
  dt: number;
  /** The capsule's world rotation and centre. */
  capsuleRotation: QuatIn;
  capsuleLocation: Vec3;
  /** The mesh root's placement in the capsule's frame (0, 0, -700). */
  meshBase: Vec3;
  velocity: Vec3;
  acceleration: Vec3;
  /** Walking (`IsMovingOnGround`). */
  onGround: boolean;
  /** Falling (`IsFalling`; the robot never flies in the MVP). */
  air: boolean;
  forcedTurn: boolean;
  forcedTurnRotationRatio: number;
  /** `CurrentFloor` blocking and walkable (`+0x418 & 3 == 3`). */
  floorWalkable: boolean;
  /** `CurrentFloor.HitResult.ImpactNormal` (`+0x480`). */
  floorImpactNormal: Vec3;
}

/** Keep `b` within `limitDeg` of `ref` (unit), rotating it back onto the
 * cone when it reaches the limit (`0x1441b5f00` / `0x1441b5f20`). */
export function limitToCone(b: Vec3, ref: Vec3, limitDeg: number): Vec3 {
  const length = size(b);
  if (length === 0) return b;
  const n = scale(b, 1 / length);
  const angle = Math.acos(Math.min(Math.max(dot(n, ref), -1), 1));
  const limit = limitDeg * DEG_TO_RAD;
  if (angle < limit) return b;
  const perp = safeNormal(sub(n, scale(ref, dot(n, ref))));
  if (perp.x === 0 && perp.y === 0 && perp.z === 0) return b;
  return scale(
    add(scale(ref, Math.cos(limit)), scale(perp, Math.sin(limit))),
    length
  );
}

/** `0x145585cf0`: `up` made perpendicular to the velocity; `up` itself
 * when the velocity is about zero or parallel to it. */
function surfaceUp(up: Vec3, velocity: Vec3): Vec3 {
  const vn = safeNormal(velocity);
  if (vn.x === 0 && vn.y === 0 && vn.z === 0) return up;
  const s = safeNormal(sub(up, scale(vn, dot(up, vn))));
  return s.x === 0 && s.y === 0 && s.z === 0 ? up : s;
}

/** `DragDown(n, V, a, b)` (`0x145583640`). */
export function dragDown(
  normal: Vec3,
  velocity: Vec3,
  stepLength: number,
  clampCm: number
): number {
  const n = safeNormal(normal);
  const v = safeNormal2D(velocity);
  if (!(n.z > 1e-4) || (v.x === 0 && v.y === 0)) return 0;
  const nz = Math.min(Math.max(n.z, 0), 1);
  return (
    -Math.min(Math.abs(dot(v, n) / n.z) * stepLength, clampCm) * nz * nz * nz
  );
}

const lerp = (a: number, b: number, t: number): number =>
  f32(a + f32(f32(b - a) * t));

export class PelvisSway {
  /** `+0x125a`. */
  initialised = false;
  /** The sway offset (`+0x12c0`), capsule frame, cm. */
  offset: Vec3 = ZERO;
  /** `+0x1390`, `+0x1394`, `+0x1398`. */
  flyBlend = 0;
  forcedLean = 0;
  drag = 0;
  private lag: Vec3 = ZERO;
  private springs: FloatSpringState[] = [];
  private upSm: Vec3 = vec(0, 0, 1);
  private upSm2: Vec3 = vec(0, 0, 1);

  constructor(
    private readonly settings: ChassisAnimSettings,
    private readonly pivot: Vec3 | null
  ) {
    this.reset();
  }

  /** `0x1455a0e00`. */
  reset(): void {
    this.initialised = false;
    this.offset = ZERO;
    this.flyBlend = 0;
    this.forcedLean = 0;
    this.drag = 0;
    this.lag = ZERO;
    this.springs = [
      newFloatSpringState(),
      newFloatSpringState(),
      newFloatSpringState(),
    ];
    this.upSm = vec(0, 0, 1);
    this.upSm2 = vec(0, 0, 1);
  }

  update(input: SwayInput): void {
    const s = this.settings;
    const dt = f32(input.dt);
    const Q = input.capsuleRotation;
    const up = quatRotateVector(Q, vec(0, 0, 1));
    const validMode = input.onGround || input.air;
    // The mesh root's nominal position (world): the applied sway
    // translation is subtracted out, so this is capsule + Q base.
    const P = add(input.capsuleLocation, quatRotateVector(Q, input.meshBase));
    const R = s.minMaxPelvisOffset;

    if (!this.initialised) {
      if (!validMode) {
        this.offset = ZERO;
        return;
      }
      this.lag = P;
      this.springs = [
        newFloatSpringState(),
        newFloatSpringState(),
        newFloatSpringState(),
      ];
      this.flyBlend = 0;
      this.forcedLean = 0;
      this.drag = 0;
      this.upSm = up;
      this.upSm2 = up;
      this.initialised = true;
    }

    const V = input.velocity;
    const A = input.acceleration;
    const nearZero = (v: Vec3): boolean =>
      Math.abs(v.x) <= 1e-4 && Math.abs(v.y) <= 1e-4 && Math.abs(v.z) <= 1e-4;
    const idle =
      input.onGround && nearZero(V) && nearZero(A) && !input.forcedTurn;
    const blendStep = f32(dt / Math.max(f32(s.flyStateBlendTime), 1e-4));
    this.flyBlend = Math.min(
      Math.max(
        f32(this.flyBlend + (validMode && input.air ? blendStep : -blendStep)),
        0
      ),
      1
    );
    this.forcedLean = input.forcedTurn
      ? f32(input.forcedTurnRotationRatio)
      : fInterpTo(this.forcedLean, 0, dt, SWAY.interpSpeed);

    let T = P;
    let dragTarget = 0;
    if (validMode) {
      const surface = surfaceUp(up, V);
      let step = sub(surface, this.upSm);
      const stepLength = size(step);
      if (stepLength > dt) step = scale(step, dt / stepLength);
      this.upSm = safeNormal(add(this.upSm, step));
      let b = add(this.upSm, scale(sub(up, this.upSm), this.flyBlend));
      b = limitToCone(b, up, SWAY.surfaceLimitDeg);
      this.upSm2 = vInterpTo(this.upSm2, b, dt, SWAY.upInterpSpeed);
      if (this.pivot) {
        const u = quatUnrotateVector(Q, this.upSm2);
        const pitch = evalCurve(
          s.surfacePitchCurve,
          Math.atan2(u.x, u.z) * RAD_TO_DEG
        );
        const roll = evalCurve(
          s.surfaceRollCurve,
          -Math.atan2(u.y, u.z) * RAD_TO_DEG
        );
        const turned = rotatorRotateVector({ pitch, yaw: 0, roll }, this.pivot);
        T = add(T, quatRotateVector(Q, sub(turned, this.pivot)));
      }
      T = add(
        T,
        scale(safeNormal2D(V), -SWAY.forcedTurnBack * this.forcedLean)
      );
      T = vec(T.x, T.y, T.z - SWAY.forcedTurnDown * this.forcedLean);
      dragTarget =
        input.onGround && input.floorWalkable
          ? dragDown(
              input.floorImpactNormal,
              V,
              s.walkStepLengthMax,
              s.dragDownToFootsClamp
            )
          : 0;
    }
    this.drag = fInterpTo(this.drag, dragTarget, dt, SWAY.interpSpeed);
    T = vec(T.x, T.y, T.z + this.drag);

    const fb = this.flyBlend;
    const K = [0, 1, 2].map((i) =>
      lerp(s.walking.stiffness[i], s.flying.stiffness[i], fb)
    );
    const D = [0, 1, 2].map((i) =>
      lerp(s.walking.damping[i], s.flying.damping[i], fb)
    );
    const M = [0, 1, 2].map((i) =>
      lerp(s.walking.mass[i], s.flying.mass[i], fb)
    );
    if (!validMode || idle) {
      for (let i = 0; i < 3; i++) {
        K[i] = SWAY.idleStiffness[i];
        D[i] = SWAY.idleDamping[i];
      }
    }
    const lag = [this.lag.x, this.lag.y, this.lag.z];
    const p = [P.x, P.y, P.z];
    const target = [T.x, T.y, T.z];
    for (let i = 0; i < 3; i++) {
      const e = Math.abs(lag[i] - p[i]);
      if (e >= SWAY.clampStart * R) {
        const r = Math.min(
          Math.max(
            f32(f32(e - SWAY.clampStart * R) / f32(SWAY.clampWidth * R)),
            0
          ),
          1
        );
        const f = f32(r * r);
        K[i] = f32(K[i] + f32(f32(SWAY.idleStiffness[i] - K[i]) * f));
        D[i] = f32(D[i] + f32(f32(1 - D[i]) * f));
      }
    }
    const springDt = Math.min(dt, 1);
    for (let i = 0; i < 3; i++) {
      lag[i] = floatSpringInterp(
        lag[i],
        target[i],
        this.springs[i],
        K[i],
        D[i],
        springDt,
        M[i],
        1
      );
    }
    this.lag = vec(lag[0], lag[1], lag[2]);

    const L = quatUnrotateVector(Q, sub(this.lag, P));
    let offset = vec(
      -L.x,
      -L.y,
      L.z - SWAY.zCorrection * (Math.abs(L.x) + Math.abs(L.y))
    );
    const length = size(offset);
    if (length > SWAY.maxOffset * R)
      offset = scale(offset, (SWAY.maxOffset * R) / length);
    const settled =
      !validMode &&
      Math.abs(offset.x) <= SWAY.resetThreshold &&
      Math.abs(offset.y) <= SWAY.resetThreshold &&
      Math.abs(offset.z) <= SWAY.resetThreshold &&
      this.springs.every((sp) => Math.abs(sp.velocity) <= SWAY.resetThreshold);
    const finite = [offset.x, offset.y, offset.z, ...lag].every(
      Number.isFinite
    );
    if (!finite || settled) {
      this.reset();
      return;
    }
    this.offset = offset;
  }
}
