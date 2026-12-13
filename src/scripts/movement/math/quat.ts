/**
 * FQuat (UE 5.4.4 `TQuat<double>`, Core/Public/Math/Quat.h) as plain
 * `[x, y, z, w]` tuples: the operations the mesh pose (rules/mesh_pose/)
 * needs. `FRotator::Quaternion` is in rotator_quat.ts (UE's bits, D27).
 *
 * Products use the Hamilton formula in doubles (UE's `operator*` is the
 * same product through `VectorQuaternionMultiply2`, whose operation order
 * may differ in the last bit). `a * b` applies `b` first, as in UE.
 */
import { vec, type Vec3 } from './vec';
import { rotatorQuaternion, type Quat } from './rotator_quat';
import type { Rotator } from './ue_rotation';

export type { Quat };
/** A quaternion argument (readonly tuples welcome). */
export type QuatIn = readonly [number, number, number, number];

export const IDENTITY_QUAT: Quat = [0, 0, 0, 1];

/** `a * b`. */
export function quatMul(a: QuatIn, b: QuatIn): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

/** FQuat::Inverse (the conjugate of a unit quaternion). */
export const quatInverse = ([x, y, z, w]: QuatIn): Quat => [-x, -y, -z, w];

/** `a | b`. */
export const quatDot = (a: QuatIn, b: QuatIn): number =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];

export const quatScale = (q: QuatIn, s: number): Quat => [
  q[0] * s,
  q[1] * s,
  q[2] * s,
  q[3] * s,
];

export const quatAdd = (a: QuatIn, b: QuatIn): Quat => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
  a[3] + b[3],
];

export const quatSub = (a: QuatIn, b: QuatIn): Quat => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
  a[3] - b[3],
];

/** FQuat::GetNormalized (tolerance UE_SMALL_NUMBER): identity when too
 * short. */
export function quatNormalize(q: QuatIn): Quat {
  const sq = quatDot(q, q);
  if (sq >= 1e-8) return quatScale(q, 1 / Math.sqrt(sq));
  return IDENTITY_QUAT;
}

export const isFiniteQuat = (q: QuatIn): boolean => q.every(Number.isFinite);

/** FQuat::RotateVector: `v + w T + q x T`, `T = 2 (q x v)`. */
export function quatRotateVector(q: QuatIn, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v.z - z * v.y);
  const ty = 2 * (z * v.x - x * v.z);
  const tz = 2 * (x * v.y - y * v.x);
  return vec(
    v.x + w * tx + (y * tz - z * ty),
    v.y + w * ty + (z * tx - x * tz),
    v.z + w * tz + (x * ty - y * tx)
  );
}

/** `inverse(q) * v`, FQuat::UnrotateVector. */
export const quatUnrotateVector = (q: QuatIn, v: Vec3): Vec3 =>
  quatRotateVector(quatInverse(q), v);

const RAD_TO_DEG = 180 / Math.PI;
const SINGULARITY_THRESHOLD = 0.4999995;

/** FRotator3d::NormalizeAxis: (-180, 180]. */
export function normalizeAxisDeg(angle: number): number {
  let a = angle - 360 * Math.trunc(angle / 360);
  if (a < 0) a += 360;
  if (a > 180) a -= 360;
  return a;
}

/** FQuat4d::Rotator (UnrealMath.cpp, the double specialisation). */
export function quatRotator([x, y, z, w]: QuatIn): Rotator {
  const singularityTest = z * x - w * y;
  const yawY = 2 * (w * z + x * y);
  const yawX = 1 - 2 * (y * y + z * z);
  if (singularityTest < -SINGULARITY_THRESHOLD) {
    const yaw = Math.atan2(yawY, yawX) * RAD_TO_DEG;
    return {
      pitch: -90,
      yaw,
      roll: normalizeAxisDeg(-yaw - 2 * Math.atan2(x, w) * RAD_TO_DEG),
    };
  }
  if (singularityTest > SINGULARITY_THRESHOLD) {
    const yaw = Math.atan2(yawY, yawX) * RAD_TO_DEG;
    return {
      pitch: 90,
      yaw,
      roll: normalizeAxisDeg(yaw - 2 * Math.atan2(x, w) * RAD_TO_DEG),
    };
  }
  return {
    pitch: Math.asin(2 * singularityTest) * RAD_TO_DEG,
    yaw: Math.atan2(yawY, yawX) * RAD_TO_DEG,
    roll:
      Math.atan2(-2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * RAD_TO_DEG,
  };
}

/** FRotator::Quaternion of a rotator object. */
export const rotatorQuat = (r: Rotator): Quat =>
  rotatorQuaternion(r.pitch, r.yaw, r.roll);

/** The quaternion's up axis (`q * (0, 0, 1)`). */
export const quatUp = (q: QuatIn): Vec3 => quatRotateVector(q, vec(0, 0, 1));
