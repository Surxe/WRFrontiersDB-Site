/**
 * Small operations the leg stepping repeats (UE 5.4.4 and the game's own),
 * with the address of the game's copy.
 */
import { evalCurve } from '../../../data/rich_curve';
import type { VectorCurve } from '../../../data/anim_reader';
import { sinCos } from '../../../math/sincos';
import {
  normalizeAxisDeg,
  quatDot,
  quatMul,
  quatNormalize,
  quatRotateVector,
  type Quat,
  type QuatIn,
} from '../../../math/quat';
import { quatSlerp, type Transform } from '../../../math/transform';
import type { Rotator } from '../../../math/ue_rotation';
import {
  add,
  cross,
  dot,
  f32,
  lerp,
  safeNormal,
  scale,
  size,
  sizeSquared,
  SMALL_NUMBER,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../../math/vec';

export const RAD_TO_DEG = 180 / Math.PI;

export const clamp = (x: number, low: number, high: number): number =>
  Math.max(Math.min(x, high), low);
export const clamp01 = (x: number): number => clamp(x, 0, 1);

/** `UKismetMathLibrary::SafeDivide` (`0x1438c5030`). */
export const safeDivide = (a: number, b: number): number =>
  b === 0 ? 0 : a / b;

export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** `sinf(x pi)` held to 0..1: a half wave over a step. */
export const halfWave = (x: number): number => clamp01(Math.sin(x * Math.PI));

/** FMath::FInterpTo on doubles (`0x145373cb0`). */
export function interpTo(
  current: number,
  target: number,
  dt: number,
  speed: number
): number {
  const d = target - current;
  if (speed <= 0 || d * d < SMALL_NUMBER) return target;
  return current + d * clamp01(f32(dt * speed));
}

/** FMath::RInterpTo (`0x141110570`). */
export function rInterpTo(
  current: Rotator,
  target: Rotator,
  dt: number,
  speed: number
): Rotator {
  if (dt === 0) return current;
  if (speed <= 0) return target;
  const d = rotatorDelta(current, target);
  const near = (x: number) => Math.abs(x) <= 1e-4;
  if (near(d.pitch) && near(d.yaw) && near(d.roll)) return target;
  return turned(current, d, clamp01(f32(dt * speed)));
}

/** `(to - from).GetNormalized()`. */
export const rotatorDelta = (from: Rotator, to: Rotator): Rotator => ({
  pitch: normalizeAxisDeg(to.pitch - from.pitch),
  yaw: normalizeAxisDeg(to.yaw - from.yaw),
  roll: normalizeAxisDeg(to.roll - from.roll),
});

/** `r + d * t`. */
export const turned = (r: Rotator, d: Rotator, t: number): Rotator => ({
  pitch: r.pitch + d.pitch * t,
  yaw: r.yaw + d.yaw * t,
  roll: r.roll + d.roll * t,
});

/** FMath::QInterpConstantTo (`0x1410ff550`); `speed` in radians a second. */
export function qInterpConstantTo(
  current: QuatIn,
  target: QuatIn,
  dt: number,
  speed: number
): Quat {
  const c = quatDot(current, target);
  const angle = Math.max(Math.acos(clamp(2 * c * c - 1, -1, 1)), SMALL_NUMBER);
  const step = clamp01(f32(dt * speed));
  return quatSlerp(current, target, clamp01(step / angle));
}

/** UKismetMathLibrary::TLerp, quaternion interpolation (`0x1438c8650`). */
export const blendTransform = (
  a: Transform,
  b: Transform,
  t: number
): Transform => ({
  Rotation: quatSlerp(quatNormalize(a.Rotation), quatNormalize(b.Rotation), t),
  Translation: lerp(a.Translation, b.Translation, t),
  Scale3D: lerp(a.Scale3D, b.Scale3D, t),
});

/** UKismetMathLibrary::TInterpTo (`0x1438c85c0`). */
export const tInterpTo = (
  current: Transform,
  target: Transform,
  dt: number,
  speed: number
): Transform => blendTransform(current, target, clamp01(f32(dt * speed)));

/** FQuat::FindBetween (`0x141107e40`), for unit vectors. */
export function quatBetween(a: Vec3, b: Vec3): Quat {
  const w = 1 + dot(a, b);
  if (w >= 1e-6) {
    const c = cross(a, b);
    return quatNormalize([c.x, c.y, c.z, w]);
  }
  return Math.abs(a.x) > Math.abs(a.y)
    ? quatNormalize([-a.z, 0, a.x, 0])
    : quatNormalize([0, -a.z, a.y, 0]);
}

/**
 * `0x1441b5f20`: `v` turned toward `toward` until it is within `limitDeg`
 * of it. Within the limit it is returned as it is.
 */
export function limitToCone(v: Vec3, toward: Vec3, limitDeg: number): Vec3 {
  const n = safeNormal(v);
  const t = safeNormal(toward);
  if (sizeSquared(n) === 0 || sizeSquared(t) === 0) return v;
  const q = quatBetween(n, t);
  const angle = 2 * Math.acos(clamp(q[3], -1, 1));
  const limit = (limitDeg * Math.PI) / 180;
  if (angle < limit) return v;
  const axis = safeNormal(vec(q[0], q[1], q[2]));
  const [s, c] = sinCos((angle - limit) * 0.5);
  return quatRotateVector([axis.x * s, axis.y * s, axis.z * s, c], v);
}

/** FVector::ToOrientationQuat (`0x141115f10`). */
export function directionQuat(v: Vec3): Quat {
  const yaw = Math.atan2(v.y, v.x) * 0.5;
  const pitch = Math.atan2(v.z, Math.sqrt(v.x * v.x + v.y * v.y)) * 0.5;
  const [sp, cp] = sinCos(pitch);
  const [sy, cy] = sinCos(yaw);
  return [sp * sy, -sp * cy, cp * sy, cp * cy];
}

/** A part of a cone about an axis: the radius grows from `nearRadius` at
 * `near` along it to `farRadius` at `far`. */
export interface Cone {
  origin: Vec3;
  axis: Vec3;
  nearRadius: number;
  farRadius: number;
  near: number;
  far: number;
}

/** `0x1453a8790`: the point of the cone nearest to `p` by its own rule:
 * along the axis first, then across. */
export function clampToCone(p: Vec3, cone: Cone): Vec3 {
  const { origin, axis, near, far } = cone;
  const d = sub(p, origin);
  const along = f32(dot(d, axis));
  if (along < near) return add(origin, scale(axis, near));
  const t = f32(clamp(along, near, far));
  const radius = f32(
    mix(cone.nearRadius, cone.farRadius, clamp01((t - near) / (far - near)))
  );
  const across = sub(d, scale(axis, along));
  const length = size(across);
  const out =
    radius < 1e-4
      ? ZERO
      : length > radius
        ? scale(across, radius / length)
        : across;
  return add(add(origin, scale(axis, t)), out);
}

export const evalVectorCurve = (c: VectorCurve, t: number): Vec3 =>
  vec(evalCurve(c.x, t), evalCurve(c.y, t), evalCurve(c.z, t));

/** A world rotation, seen from the mesh. */
export const relativeRotation = (world: QuatIn, mesh: QuatIn): Quat =>
  quatMul([-mesh[0], -mesh[1], -mesh[2], mesh[3]], world);
