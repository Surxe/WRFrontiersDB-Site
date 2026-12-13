/**
 * FTransform (UE 5.4.4 `TTransform<double>`, TransformVectorized.h) with
 * immutable values, and the quaternion helpers the Control Rigs use with
 * it. `a * b` applies `a` first, as in UE: a child's component transform is
 * `local * parent`.
 *
 * Negative scales, which UE sends through matrices, are not supported:
 * no chassis has one, and transformMul throws on it.
 */
import { sinCos } from './sincos';
import {
  IDENTITY_QUAT,
  quatDot,
  quatInverse,
  quatMul,
  quatNormalize,
  quatRotateVector,
  type Quat,
  type QuatIn,
} from './quat';
import {
  add,
  cross,
  dot,
  isNearlyZero,
  lerp,
  mul,
  safeNormal,
  sub,
  vec,
  ZERO,
  type Vec3,
} from './vec';

export interface Transform {
  readonly Rotation: Quat;
  readonly Translation: Vec3;
  readonly Scale3D: Vec3;
}

const ONE: Vec3 = vec(1, 1, 1);

export const IDENTITY_TRANSFORM: Transform = {
  Rotation: IDENTITY_QUAT,
  Translation: ZERO,
  Scale3D: ONE,
};

export const transform = (
  Rotation: Quat,
  Translation: Vec3,
  Scale3D: Vec3 = ONE
): Transform => ({ Rotation, Translation, Scale3D });

const anyNegative = ({ x, y, z }: Vec3): boolean => x < 0 || y < 0 || z < 0;

/** `a * b`. */
export function transformMul(a: Transform, b: Transform): Transform {
  if (anyNegative(a.Scale3D) || anyNegative(b.Scale3D))
    throw new Error('transformMul: negative scale is not supported');
  return {
    Rotation: quatMul(b.Rotation, a.Rotation),
    Translation: add(
      quatRotateVector(b.Rotation, mul(b.Scale3D, a.Translation)),
      b.Translation
    ),
    Scale3D: mul(a.Scale3D, b.Scale3D),
  };
}

/** FTransform::GetSafeScaleReciprocal (tolerance UE_SMALL_NUMBER). */
const safeReciprocal = ({ x, y, z }: Vec3): Vec3 => {
  const r = (v: number) => (Math.abs(v) <= 1e-8 ? 0 : 1 / v);
  return vec(r(x), r(y), r(z));
};

/** FTransform::GetRelativeTransform: `t * inverse(base)`. */
export function transformRelative(t: Transform, base: Transform): Transform {
  if (anyNegative(t.Scale3D) || anyNegative(base.Scale3D))
    throw new Error('transformRelative: negative scale is not supported');
  const reciprocal = safeReciprocal(base.Scale3D);
  const inverse = quatInverse(base.Rotation);
  return {
    Rotation: quatMul(inverse, t.Rotation),
    Translation: mul(
      quatRotateVector(inverse, sub(t.Translation, base.Translation)),
      reciprocal
    ),
    Scale3D: mul(t.Scale3D, reciprocal),
  };
}

export const normalizeRotation = (t: Transform): Transform => ({
  ...t,
  Rotation: quatNormalize(t.Rotation),
});

/** FTransform::TransformPosition. */
export const transformPosition = (t: Transform, v: Vec3): Vec3 =>
  add(quatRotateVector(t.Rotation, mul(t.Scale3D, v)), t.Translation);

/** FTransform::TransformPositionNoScale. */
export const transformPositionNoScale = (t: Transform, v: Vec3): Vec3 =>
  add(quatRotateVector(t.Rotation, v), t.Translation);

/** FTransform::InverseTransformPosition. */
export const inverseTransformPosition = (t: Transform, v: Vec3): Vec3 =>
  mul(
    quatRotateVector(quatInverse(t.Rotation), sub(v, t.Translation)),
    safeReciprocal(t.Scale3D)
  );

/** FRigComputedTransform::Equals (RigHierarchyElements.h). */
export function transformEquals(
  a: Transform,
  b: Transform,
  tolerance = Math.fround(0.0001)
): boolean {
  const p = a.Rotation;
  const q = b.Rotation;
  return (
    isNearlyZero(sub(a.Translation, b.Translation), tolerance) &&
    (p.every((v, i) => Math.abs(v - q[i]) <= tolerance) ||
      p.every((v, i) => Math.abs(v + q[i]) <= tolerance)) &&
    isNearlyZero(sub(a.Scale3D, b.Scale3D), tolerance)
  );
}

/** FQuat::Slerp. */
export function quatSlerp(a: QuatIn, b: QuatIn, t: number): Quat {
  const raw = quatDot(a, b);
  const sign = raw >= 0 ? 1 : -1;
  const cosom = raw * sign;
  let s0 = 1 - t;
  let s1 = t * sign;
  if (cosom < 0.9999) {
    const omega = Math.acos(cosom);
    const invSin = 1 / Math.sin(omega);
    s0 = Math.sin(s0 * omega) * invSin;
    s1 = Math.sin(s1 * omega) * invSin;
  }
  return quatNormalize([
    s0 * a[0] + s1 * b[0],
    s0 * a[1] + s1 * b[1],
    s0 * a[2] + s1 * b[2],
    s0 * a[3] + s1 * b[3],
  ]);
}

/** FRigVMMathLibrary::LerpTransform. */
export const lerpTransform = (
  a: Transform,
  b: Transform,
  t: number
): Transform => ({
  Rotation: quatSlerp(a.Rotation, b.Rotation, t),
  Translation: lerp(a.Translation, b.Translation, t),
  Scale3D: lerp(a.Scale3D, b.Scale3D, t),
});

/** FQuat(Axis, AngleRad); the axis is used as it is. */
export function axisAngle(axis: Vec3, angle: number): Quat {
  const [s, c] = sinCos(0.5 * angle);
  return [s * axis.x, s * axis.y, s * axis.z, c];
}

/** FQuat::FindBetweenNormals (UnrealMath.cpp, FindBetween_Helper). */
export function quatBetweenNormals(a: Vec3, b: Vec3): Quat {
  const w = 1 + dot(a, b);
  if (w >= 1e-6) {
    const c = cross(a, b);
    return quatNormalize([c.x, c.y, c.z, w]);
  }
  // Opposite vectors: any perpendicular axis.
  return quatNormalize(
    Math.abs(a.x) > Math.abs(a.y) ? [-a.z, 0, a.x, 0] : [0, -a.z, a.y, 0]
  );
}

/** FRigVMMathLibrary::FindQuatBetweenVectors, which treats opposite
 * vectors otherwise than FQuat does. */
export function rigQuatBetweenVectors(aIn: Vec3, bIn: Vec3): Quat {
  const a = safeNormal(aIn);
  const b = safeNormal(bIn);
  const w = 1 + dot(a, b);
  const c = cross(a, b);
  if (w >= Math.fround(1e-8)) return quatNormalize([c.x, c.y, c.z, w]);
  const near = quatNormalize([-c.x, -c.y, -c.z, 2 - w]);
  const normal = Math.abs(a.x) > Math.abs(a.y) ? vec(0, 1, 0) : vec(1, 0, 0);
  const tau = cross(a, cross(a, normal));
  return quatNormalize(quatMul(near, axisAngle(tau, Math.PI)));
}

/** EEulerRotationOrder, the orders the rigs use. */
export type EulerOrder = 'XYZ' | 'XZY' | 'YZX' | 'ZYX';

const HALF_DEG_TO_RAD = (Math.PI / 180) * 0.5;

/** AnimationCore::QuatFromEuler (AnimationCoreLibrary.cpp), degrees. */
export function quatFromEuler(euler: Vec3, order: EulerOrder): Quat {
  const [sx, cx] = sinCos(euler.x * HALF_DEG_TO_RAD);
  const [sy, cy] = sinCos(euler.y * HALF_DEG_TO_RAD);
  const [sz, cz] = sinCos(euler.z * HALF_DEG_TO_RAD);
  // Per order, the signs of the second product of each component.
  const signs = {
    XYZ: [-1, 1, -1, 1],
    XZY: [1, 1, -1, -1],
    YZX: [-1, -1, 1, 1],
    ZYX: [1, -1, 1, -1],
  }[order];
  if (!signs) throw new Error(`quatFromEuler: unsupported order ${order}`);
  return [
    sx * cy * cz + signs[0] * (cx * sy * sz),
    cx * sy * cz + signs[1] * (sx * cy * sz),
    cx * cy * sz + signs[2] * (sx * sy * cz),
    cx * cy * cz + signs[3] * (sx * sy * sz),
  ];
}

const clampUnit = (v: number): number => Math.min(Math.max(v, -1), 1);
const RAD_TO_DEG = 180 / Math.PI;
const NOT_SINGULAR = 1 - 1e-4;

/** AnimationCore::EulerFromQuat (AnimationCoreLibrary.cpp), degrees. */
export function eulerFromQuat([x, y, z, w]: QuatIn, order: EulerOrder): Vec3 {
  const xx = 1 - 2 * (y * y + z * z); // AxisX.X
  const yx = 2 * (x * y + w * z); // AxisY.X
  const zx = 2 * (x * z - w * y); // AxisZ.X
  const xy = 2 * (x * y - w * z); // AxisX.Y
  const yy = 1 - 2 * (x * x + z * z); // AxisY.Y
  const zy = 2 * (y * z + w * x); // AxisZ.Y
  const xz = 2 * (x * z + w * y); // AxisX.Z
  const yz = 2 * (y * z - w * x); // AxisY.Z
  const zz = 1 - 2 * (x * x + y * y); // AxisZ.Z
  const { atan2 } = Math;
  let rx: number;
  let ry: number;
  let rz: number;
  switch (order) {
    case 'XYZ':
      ry = Math.asin(-clampUnit(zx));
      [rx, rz] =
        Math.abs(zx) < NOT_SINGULAR
          ? [atan2(zy, zz), atan2(yx, xx)]
          : [0, atan2(-xy, yy)];
      break;
    case 'XZY':
      rz = Math.asin(clampUnit(yx));
      [rx, ry] =
        Math.abs(yx) < NOT_SINGULAR
          ? [atan2(-yz, yy), atan2(-zx, xx)]
          : [0, atan2(xz, zz)];
      break;
    case 'YZX':
      rz = Math.asin(-clampUnit(xy));
      [rx, ry] =
        Math.abs(xy) < NOT_SINGULAR
          ? [atan2(zy, yy), atan2(xz, xx)]
          : [atan2(-yz, zz), 0];
      break;
    case 'ZYX':
      ry = Math.asin(clampUnit(xz));
      [rx, rz] =
        Math.abs(xz) < NOT_SINGULAR
          ? [atan2(-yz, zz), atan2(-xy, xx)]
          : [atan2(zy, yy), 0];
      break;
    default:
      throw new Error(`eulerFromQuat: unsupported order ${String(order)}`);
  }
  return vec(rx * RAD_TO_DEG, ry * RAD_TO_DEG, rz * RAD_TO_DEG);
}
