/**
 * UE 5.4.4's stock springs and interpolators, as the mesh pose
 * (rules/mesh_pose/, findings/mesh-spring-damper.md) calls them:
 *
 * - `FMath::SpringDamper` (Core/Public/Math/UnrealMathUtility.h) with
 *   `FMath::InvExpApprox` and the float `FMath::SinCos` (the 11/10-degree
 *   minimax polynomials);
 * - `UKismetMathLibrary::QuaternionSpringInterp` and `FloatSpringInterp`
 *   through `GenericSpringInterp` (Engine/Private/KismetMathLibrary.cpp);
 * - `FMath::FInterpTo` (float) and `FMath::VInterpTo` (FVector).
 *
 * Scalars UE declares `float` are rounded to float32 at every step. For
 * the quaternion spring the components stay double (FQuat4d) and only
 * the scalar coefficients are float; the float spring runs entirely in
 * float32. Display only (the mesh pose never feeds back into movement),
 * and not checked bit for bit against UE.
 */
import {
  quatAdd,
  quatDot,
  quatInverse,
  quatMul,
  quatNormalize,
  quatScale,
  quatSub,
  type Quat,
  type QuatIn,
} from './quat';
import { add, f32, scale, sub, vec, ZERO, type Vec3 } from './vec';

const UE_PI = f32(Math.PI);
const UE_TWO_PI = f32(2 * Math.PI);
const UE_HALF_PI = f32(1.57079632679);
const UE_INV_PI = f32(0.31830988618);
const SMALL_NUMBER = f32(1e-8);

/** FMath::SinCos(float*, float*, float): UE's float approximation. */
export function sinCosFloat(value: number): [number, number] {
  const v = f32(value);
  let quotient = f32(f32(UE_INV_PI * f32(0.5)) * v);
  quotient =
    v >= 0
      ? f32(Math.trunc(f32(quotient + 0.5)))
      : f32(Math.trunc(f32(quotient - 0.5)));
  let y = f32(v - f32(UE_TWO_PI * quotient));
  let sign: number;
  if (y > UE_HALF_PI) {
    y = f32(UE_PI - y);
    sign = -1;
  } else if (y < -UE_HALF_PI) {
    y = f32(-UE_PI - y);
    sign = -1;
  } else {
    sign = 1;
  }
  const y2 = f32(y * y);
  const horner = (coefficients: readonly number[]): number => {
    let p = f32(coefficients[0]);
    for (let i = 1; i < coefficients.length; i++)
      p = f32(f32(p * y2) + f32(coefficients[i]));
    return p;
  };
  const sin = f32(
    horner([
      -2.3889859e-8, 2.7525562e-6, -0.00019840874, 0.008333331, -0.16666667,
      1.0,
    ]) * y
  );
  const cos = f32(
    sign *
      horner([
        -2.6051615e-7, 2.4760495e-5, -0.0013888378, 0.041666638, -0.5, 1.0,
      ])
  );
  return [sin, cos];
}

/** FMath::InvExpApprox<float>. */
export function invExpApprox(x: number): number {
  const a = f32(1.00746054);
  const b = f32(0.45053901);
  const c = f32(0.25724632);
  const ax = f32(a * x);
  const bxx = f32(f32(b * x) * x);
  const cxxx = f32(f32(f32(c * x) * x) * x);
  return f32(1 / f32(f32(f32(1 + ax) + bxx) + cxxx));
}

/** The arithmetic SpringDamper needs from its value type `T`. */
interface SpringOps<T> {
  add(a: T, b: T): T;
  sub(a: T, b: T): T;
  /** `a * s` with `s` a float. */
  scale(a: T, s: number): T;
  /** `a / s` with `s` a float. */
  div(a: T, s: number): T;
}

const FLOAT_OPS: SpringOps<number> = {
  add: (a, b) => f32(a + b),
  sub: (a, b) => f32(a - b),
  scale: (a, s) => f32(a * s),
  div: (a, s) => f32(a / s),
};

const QUAT_OPS: SpringOps<Quat> = {
  add: quatAdd,
  sub: quatSub,
  scale: quatScale,
  div: (a, s) => quatScale(a, 1 / s),
};

const VECTOR_OPS: SpringOps<Vec3> = {
  add,
  sub,
  scale,
  div: (a, s) => scale(a, 1 / s),
};

/**
 * FMath::SpringDamper<T>: advances `value` and `rate` toward `target`
 * (moving at `targetRate`) over `dt`; returns the new pair.
 */
function springDamper<T>(
  ops: SpringOps<T>,
  value: T,
  rate: T,
  target: T,
  targetRate: T,
  dtIn: number,
  undampedFrequency: number,
  dampingRatio: number
): [T, T] {
  const dt = f32(dtIn);
  const zeta = f32(dampingRatio);
  if (dt <= 0) return [value, rate];
  const W = f32(f32(undampedFrequency) * UE_TWO_PI);
  if (W < SMALL_NUMBER) return [ops.add(value, ops.scale(rate, dt)), rate];
  if (zeta < SMALL_NUMBER) {
    const err = ops.sub(value, target);
    const B = ops.div(rate, W);
    const [S, C] = sinCosFloat(f32(W * dt));
    return [
      ops.add(ops.add(target, ops.scale(err, C)), ops.scale(B, S)),
      ops.sub(ops.scale(rate, C), ops.scale(err, f32(W * S))),
    ];
  }
  const smoothingTime = f32(2 / W);
  const adjustedTarget = ops.add(
    target,
    ops.scale(targetRate, f32(zeta * smoothingTime))
  );
  const err = ops.sub(value, adjustedTarget);
  if (zeta > 1) {
    const WD = f32(W * f32(Math.sqrt(f32(f32(zeta * zeta) - 1))));
    const C2 = ops.div(
      ops.scale(ops.add(rate, ops.scale(err, f32(f32(W * zeta) - WD))), -1),
      f32(2 * WD)
    );
    const C1 = ops.sub(err, C2);
    const A1 = f32(WD - f32(zeta * W));
    const A2 = f32(-f32(WD + f32(zeta * W)));
    const E1 = invExpApprox(f32(-A1 * dt));
    const E2 = invExpApprox(f32(-A2 * dt));
    return [
      ops.add(ops.add(adjustedTarget, ops.scale(C1, E1)), ops.scale(C2, E2)),
      ops.add(
        ops.scale(ops.scale(C1, E1), A1),
        ops.scale(ops.scale(C2, E2), A2)
      ),
    ];
  }
  if (zeta < 1) {
    const WD = f32(W * f32(Math.sqrt(f32(1 - f32(zeta * zeta)))));
    const A = err;
    const B = ops.div(ops.add(rate, ops.scale(err, f32(zeta * W))), WD);
    const [S, C] = sinCosFloat(f32(WD * dt));
    const E = invExpApprox(f32(f32(zeta * W) * dt));
    let next = ops.scale(ops.add(ops.scale(A, C), ops.scale(B, S)), E);
    let nextRate = ops.scale(ops.scale(ops.scale(next, -1), zeta), W);
    nextRate = ops.add(
      nextRate,
      ops.scale(
        ops.sub(ops.scale(B, f32(WD * C)), ops.scale(A, f32(WD * S))),
        E
      )
    );
    next = ops.add(next, adjustedTarget);
    return [next, nextRate];
  }
  // Critical damping.
  const C1 = err;
  const C2 = ops.add(rate, ops.scale(err, W));
  const E = invExpApprox(f32(W * dt));
  return [
    ops.add(adjustedTarget, ops.scale(ops.add(C1, ops.scale(C2, dt)), E)),
    ops.scale(
      ops.sub(ops.sub(C2, ops.scale(C1, W)), ops.scale(C2, f32(W * dt))),
      E
    ),
  ];
}

/** FQuaternionSpringState. */
export interface QuaternionSpringState {
  prevTarget: Quat;
  angularVelocity: Vec3;
  prevTargetValid: boolean;
}

/** The C++ constructor's state (zero quaternion, not yet valid). */
export const newQuaternionSpringState = (): QuaternionSpringState => ({
  prevTarget: [0, 0, 0, 0],
  angularVelocity: vec(0, 0, 0),
  prevTargetValid: false,
});

/** The state after a reset (`0x1455a07b0`): identity, zero, not valid. */
export const resetQuaternionSpringState = (): QuaternionSpringState => ({
  prevTarget: [0, 0, 0, 1],
  angularVelocity: vec(0, 0, 0),
  prevTargetValid: false,
});

/**
 * UKismetMathLibrary::QuaternionSpringInterp (bInitializeFromTarget
 * false, as the mesh spring-damper calls it). Mutates `state`.
 */
export function quaternionSpringInterp(
  currentIn: QuatIn,
  targetIn: QuatIn,
  state: QuaternionSpringState,
  stiffness: number,
  criticalDamping: number,
  deltaTime: number,
  mass: number,
  targetVelocityAmount: number
): Quat {
  let current: Quat = [...currentIn];
  let target: Quat = [...targetIn];
  if (quatDot(target, current) < 0) target = quatScale(target, -1);
  const w = state.angularVelocity;
  let velocity = quatMul(quatScale(current, 0.5), [w.x, w.y, w.z, 0]);
  const dt = f32(deltaTime);
  if (dt > SMALL_NUMBER && Math.abs(f32(mass)) > SMALL_NUMBER) {
    const targetVel: Quat = state.prevTargetValid
      ? quatScale(
          quatSub(target, state.prevTarget),
          f32(f32(targetVelocityAmount) / dt)
        )
      : [0, 0, 0, 0];
    const omega = f32(Math.sqrt(f32(f32(stiffness) / f32(mass))));
    const frequency = f32(omega / f32(2 * UE_PI));
    [current, velocity] = springDamper(
      QUAT_OPS,
      current,
      velocity,
      target,
      targetVel,
      dt,
      frequency,
      criticalDamping
    );
    state.prevTarget = target;
    state.prevTargetValid = true;
  }
  current = quatNormalize(current);
  const v = quatMul(quatScale(quatInverse(current), 2), velocity);
  state.angularVelocity = vec(v[0], v[1], v[2]);
  return current;
}

/** FFloatSpringState. */
export interface FloatSpringState {
  prevTarget: number;
  velocity: number;
  prevTargetValid: boolean;
}

export const newFloatSpringState = (): FloatSpringState => ({
  prevTarget: 0,
  velocity: 0,
  prevTargetValid: false,
});

/**
 * UKismetMathLibrary::FloatSpringInterp (bClamp and bInitializeFromTarget
 * false, as the pelvis sway calls it), in float32. Mutates `state`.
 */
export function floatSpringInterp(
  currentIn: number,
  targetIn: number,
  state: FloatSpringState,
  stiffness: number,
  criticalDamping: number,
  deltaTime: number,
  mass: number,
  targetVelocityAmount: number
): number {
  let current = f32(currentIn);
  const target = f32(targetIn);
  const dt = f32(deltaTime);
  if (dt > SMALL_NUMBER && Math.abs(f32(mass)) > SMALL_NUMBER) {
    const targetVel = state.prevTargetValid
      ? f32(
          f32(target - state.prevTarget) * f32(f32(targetVelocityAmount) / dt)
        )
      : 0;
    const omega = f32(Math.sqrt(f32(f32(stiffness) / f32(mass))));
    const frequency = f32(omega / f32(2 * UE_PI));
    [current, state.velocity] = springDamper(
      FLOAT_OPS,
      current,
      state.velocity,
      target,
      targetVel,
      dt,
      frequency,
      criticalDamping
    );
    state.prevTarget = target;
    state.prevTargetValid = true;
  }
  return current;
}

/** FVectorSpringState. */
export interface VectorSpringState {
  prevTarget: Vec3;
  velocity: Vec3;
  prevTargetValid: boolean;
}

export const newVectorSpringState = (): VectorSpringState => ({
  prevTarget: ZERO,
  velocity: ZERO,
  prevTargetValid: false,
});

/** UKismetMathLibrary::VectorSpringInterp (bClamp and
 * bInitializeFromTarget false). Mutates `state`. */
export function vectorSpringInterp(
  current: Vec3,
  target: Vec3,
  state: VectorSpringState,
  stiffness: number,
  criticalDamping: number,
  deltaTime: number,
  mass: number,
  targetVelocityAmount: number
): Vec3 {
  const dt = f32(deltaTime);
  if (dt <= SMALL_NUMBER || Math.abs(f32(mass)) <= SMALL_NUMBER) return current;
  const targetVel = state.prevTargetValid
    ? scale(sub(target, state.prevTarget), f32(f32(targetVelocityAmount) / dt))
    : ZERO;
  const omega = f32(Math.sqrt(f32(f32(stiffness) / f32(mass))));
  const [next, velocity] = springDamper(
    VECTOR_OPS,
    current,
    state.velocity,
    target,
    targetVel,
    dt,
    f32(omega / f32(2 * UE_PI)),
    criticalDamping
  );
  state.velocity = velocity;
  state.prevTarget = target;
  state.prevTargetValid = true;
  return next;
}

/** FMath::FInterpTo for floats. */
export function fInterpTo(
  current: number,
  target: number,
  deltaTime: number,
  speed: number
): number {
  if (speed <= 0) return f32(target);
  const dist = f32(target - current);
  if (f32(dist * dist) < SMALL_NUMBER) return f32(target);
  const t = Math.min(Math.max(f32(deltaTime * speed), 0), 1);
  return f32(current + f32(dist * t));
}

/** FMath::VInterpTo (FVector, float time and speed). */
export function vInterpTo(
  current: Vec3,
  target: Vec3,
  deltaTime: number,
  speed: number
): Vec3 {
  if (speed <= 0) return target;
  const d = vec(
    target.x - current.x,
    target.y - current.y,
    target.z - current.z
  );
  if (d.x * d.x + d.y * d.y + d.z * d.z < f32(1e-4)) return target;
  const t = Math.min(Math.max(f32(deltaTime * speed), 0), 1);
  return vec(current.x + d.x * t, current.y + d.y * t, current.z + d.z * t);
}
