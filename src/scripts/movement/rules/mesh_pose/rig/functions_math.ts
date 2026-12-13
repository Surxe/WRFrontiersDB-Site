/**
 * The RigVM's math functions (UE 5.4.4, RigVM/Private/RigVMFunctions/Math,
 * Simulation and Animation), by their names in the rig's function table.
 *
 * A function is built once per instruction from its operands, and returns
 * what the instruction then does each time it runs. Operands are in the
 * order of UE's struct fields.
 */
import { evalCurve, type RichCurve } from '../../../data/rich_curve';
import { fInterpTo } from '../../../math/spring';
import {
  quatInverse,
  quatMul,
  quatRotateVector,
  rotatorQuat,
  type Quat,
} from '../../../math/quat';
import {
  eulerFromQuat,
  quatFromEuler,
  rigQuatBetweenVectors,
  transform,
  transformPosition,
  type EulerOrder,
  type Transform,
} from '../../../math/transform';
import type { Rotator } from '../../../math/ue_rotation';
import {
  add,
  f32,
  isNearlyZero,
  scale,
  size,
  sizeSquared,
  SMALL_NUMBER,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../../math/vec';
import { NO_NAME } from './values';
import type { FunctionTable, Operand } from './operand';

const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v < max ? v : max;

/** FMath::IsNearlyZero and IsNearlyEqual. */
const nearlyZero = (v: number): boolean => Math.abs(v) <= SMALL_NUMBER;

/** Two inputs, one result. */
const binary =
  <A, B, R>(f: (a: A, b: B) => R) =>
  ([a, b, result]: Operand[]) =>
  (): void =>
    result.set(f(a.get() as A, b.get() as B));

/** One input, one result. */
const unary =
  <A, R>(f: (a: A) => R) =>
  ([a, result]: Operand[]) =>
  (): void =>
    result.set(f(a.get() as A));

const nothing = () => (): void => {};

/** MathFloatRemap and MathDoubleRemap; `round` is f32 for the first. */
const remap =
  (round: (v: number) => number) =>
  ([value, ...rest]: Operand[]) => {
    const [sourceMin, sourceMax, targetMin, targetMax, clamped, result] = rest;
    return (): void => {
      const s0 = sourceMin.number();
      const s1 = sourceMax.number();
      let ratio = 0;
      if (!nearlyZero(round(s0 - s1)))
        ratio = round(round(value.number() - s0) / round(s1 - s0));
      if (clamped.get()) ratio = clamp(ratio, 0, 1);
      const t0 = targetMin.number();
      result.set(round(t0 + round(ratio * round(targetMax.number() - t0))));
    };
  };

const divide =
  (round: (v: number) => number) =>
  (a: number, b: number): number =>
    nearlyZero(b) ? 0 : round(a / b);

const clampOp =
  ([value, min, max, result]: Operand[]) =>
  (): void =>
    result.set(clamp(value.number(), min.number(), max.number()));

/** The 0 to 1 position of a value in a range, then a curve, then a range:
 * AnimEvalRichCurve and AnimEasing. */
const curveBetween =
  (evaluate: (shape: unknown, t: number) => number) =>
  ([value, shape, ...rest]: Operand[]) => {
    const [sourceMin, sourceMax, targetMin, targetMax, result] = rest;
    return (): void => {
      const s0 = sourceMin.number();
      const t = clamp(
        f32(f32(value.number() - s0) / f32(sourceMax.number() - s0)),
        0,
        1
      );
      const e = evaluate(shape.get(), t);
      const t0 = targetMin.number();
      result.set(f32(t0 + f32(e * f32(targetMax.number() - t0))));
    };
  };

function quadraticEaseInOut(shape: unknown, t: number): number {
  if (shape !== 'QuadraticEaseInOut')
    throw new Error(`AnimEasing: unsupported type ${String(shape)}`);
  return f32(t < 0.5 ? 2 * t * t : -2 * t * t + 4 * t - 1);
}

interface Range {
  min: number;
  max: number;
}

/** FMath::GetMappedRangeValueUnclamped. */
function mapRange(from: Range, to: Range, value: number): number {
  const divisor = f32(from.max - from.min);
  const t = nearlyZero(divisor)
    ? value >= from.max
      ? 1
      : 0
    : f32(f32(value - from.min) / divisor);
  return f32(to.min + f32(t * f32(to.max - to.min)));
}

interface InterpState {
  result: number;
  initialized: boolean;
}

/** AlphaInterp: FInputScaleBiasClamp::ApplyTo (InputScaleBias.cpp). */
const alphaInterp: FunctionTable[string] = (o, rig) => {
  const [value, scaleBy, bias, mapped, inRange, outRange] = o;
  const [clamped, min, max, interp, up, down, result, state] = o.slice(6);
  const states = rig.state<InterpState>(state, () => ({
    result: 0,
    initialized: false,
  }));
  return () => {
    const s = states();
    let v = value.number();
    if (mapped.get())
      v = mapRange(inRange.get() as Range, outRange.get() as Range, v);
    v = f32(f32(v * scaleBy.number()) + bias.number());
    if (clamped.get()) v = clamp(v, min.number(), max.number());
    if (interp.get()) {
      if (s.initialized) {
        const speed = v >= s.result ? up.number() : down.number();
        v = fInterpTo(s.result, v, rig.deltaTime, speed);
      }
      s.result = v;
    }
    s.initialized = true;
    result.set(v);
  };
};

interface OffsetState {
  buffer: number[];
  deltaTimes: number[];
  lastInsert: number;
  upperBound: number;
}

/** TimeOffsetFloat (RigVMFunction_TimeOffset.cpp): the value some time ago,
 * from a ring buffer of samples. */
const timeOffset: FunctionTable[string] = (o, rig) => {
  const [value, secondsAgo, bufferSize, timeRange, result, buffer] = o;
  const states = rig.state<OffsetState>(buffer, () => ({
    buffer: [],
    deltaTimes: [],
    lastInsert: 0,
    upperBound: 0,
  }));
  return () => {
    const v = value.number();
    const range = timeRange.number();
    if (bufferSize.number() <= 0 || range <= 0) {
      result.set(v);
      return;
    }
    const s = states();
    const { buffer: samples, deltaTimes } = s;
    const size = clamp(Math.trunc(bufferSize.number()), 2, 512);
    if (samples.length !== size) {
      const resize = (a: number[]) => {
        while (a.length < size) a.push(0);
        a.length = size;
      };
      resize(samples);
      resize(deltaTimes);
    }
    const ago = secondsAgo.number();
    if (s.upperBound === 0) {
      result.set(v);
    } else {
      let a = v;
      let b = v;
      let t = 0;
      let index = s.lastInsert;
      if (ago < deltaTimes[index] || s.upperBound === 1) {
        b = samples[index];
        t = f32(ago / deltaTimes[index]);
      } else {
        let accumulated = 0;
        for (let i = 0; i < s.upperBound; i++) {
          b = samples[index];
          if (accumulated >= ago) {
            t = f32(1 - f32(f32(accumulated - ago) / deltaTimes[index]));
            break;
          }
          accumulated = f32(accumulated + deltaTimes[index]);
          a = b;
          index = (index - 1 + s.upperBound) % s.upperBound;
        }
      }
      result.set(f32(a + f32(t * f32(b - a))));
    }
    const dt = rig.deltaTime;
    if (dt <= SMALL_NUMBER) return;
    const insert = (at: number): void => {
      s.lastInsert = at;
      samples[at] = v;
      deltaTimes[at] = dt;
    };
    if (s.upperBound === 0) {
      insert(s.upperBound++);
      return;
    }
    const perEntry = f32(range / (size - 1));
    // UE's context keeps the step as a double, so this is not rounded.
    if (deltaTimes[s.lastInsert] > perEntry - dt * 0.5) {
      if (s.upperBound < size) insert(s.upperBound++);
      else insert((s.lastInsert + 1) % s.upperBound);
    } else {
      deltaTimes[s.lastInsert] = f32(deltaTimes[s.lastInsert] + dt);
    }
  };
};

function clampLength(value: Vec3, min: number, max: number): Vec3 {
  if (isNearlyZero(value)) return ZERO;
  const length = f32(size(value));
  return scale(scale(value, clamp(length, min, max)), 1 / length);
}

export const MATH_FUNCTIONS: FunctionTable = {
  FRigVMFunction_MathBoolOr: binary((a: boolean, b: boolean) => a || b),
  FRigVMFunction_MathIntGreater: binary((a: number, b: number) => a > b),
  FRigVMFunction_MathIntLess: binary((a: number, b: number) => a < b),

  // Operands and results are float32 registers, so one rounding is UE's.
  FRigVMFunction_MathFloatMake: nothing,
  FRigVMFunction_MathFloatAdd: binary((a: number, b: number) => a + b),
  FRigVMFunction_MathFloatSub: binary((a: number, b: number) => a - b),
  FRigVMFunction_MathFloatMul: binary((a: number, b: number) => a * b),
  FRigVMFunction_MathFloatDiv: binary(divide(f32)),
  FRigVMFunction_MathFloatClamp: clampOp,
  FRigVMFunction_MathFloatRemap: remap(f32),
  FRigVMFunction_MathFloatGreater: binary((a: number, b: number) => a > b),
  FRigVMFunction_MathFloatLess: binary((a: number, b: number) => a < b),

  FRigVMFunction_MathDoubleAdd: binary((a: number, b: number) => a + b),
  FRigVMFunction_MathDoubleSub: binary((a: number, b: number) => a - b),
  FRigVMFunction_MathDoubleMul: binary((a: number, b: number) => a * b),
  FRigVMFunction_MathDoubleDiv: binary(divide((v) => v)),
  FRigVMFunction_MathDoubleMax: binary(Math.max),
  FRigVMFunction_MathDoubleSqrt: unary((v: number) =>
    v < 0 ? 0 : Math.sqrt(v)
  ),
  FRigVMFunction_MathDoubleAbs: unary(Math.abs),
  FRigVMFunction_MathDoubleClamp: clampOp,
  FRigVMFunction_MathDoubleRemap: remap((v) => v),
  FRigVMFunction_MathDoubleLess: binary((a: number, b: number) => a < b),
  FRigVMFunction_MathDoubleIsNearlyZero: binary(
    (v: number, tolerance: number) =>
      Math.abs(v) <= Math.max(tolerance, SMALL_NUMBER)
  ),

  FRigVMFunction_MathVectorMake:
    ([x, y, z, result]) =>
    () =>
      result.set(vec(x.number(), y.number(), z.number())),
  FRigVMFunction_MathVectorAdd: binary(add),
  FRigVMFunction_MathVectorSub: binary(sub),
  FRigVMFunction_MathVectorScale: binary(scale),
  FRigVMFunction_MathVectorFloor: unary((v: Vec3) =>
    vec(f32(Math.floor(v.x)), f32(Math.floor(v.y)), f32(Math.floor(v.z)))
  ),
  FRigVMFunction_MathVectorLength: unary(size),
  FRigVMFunction_MathVectorLengthSquared: unary(sizeSquared),
  FRigVMFunction_MathVectorDistance: binary((a: Vec3, b: Vec3) =>
    size(sub(a, b))
  ),
  FRigVMFunction_MathVectorUnit: unary((v: Vec3) =>
    isNearlyZero(v) ? ZERO : scale(v, 1 / size(v))
  ),
  FRigVMFunction_MathVectorClampLength:
    ([value, min, max, result]) =>
    () =>
      result.set(clampLength(value.vector(), min.number(), max.number())),

  FRigVMFunction_MathQuaternionFromEuler: binary(quatFromEuler),
  FRigVMFunction_MathQuaternionToEuler: binary((q: Quat, o: EulerOrder) =>
    eulerFromQuat(q, o)
  ),
  FRigVMFunction_MathQuaternionFromRotator: unary((r: Rotator) =>
    rotatorQuat(r)
  ),
  FRigVMFunction_MathQuaternionFromRotatorV2: unary((r: Rotator) =>
    rotatorQuat(r)
  ),
  FRigVMFunction_MathQuaternionFromTwoVectors: binary((a: Vec3, b: Vec3) =>
    isNearlyZero(a) || isNearlyZero(b)
      ? ([0, 0, 0, 1] as Quat)
      : rigQuatBetweenVectors(a, b)
  ),
  FRigVMFunction_MathQuaternionMul: binary((a: Quat, b: Quat) => quatMul(a, b)),
  FRigVMFunction_MathQuaternionInverse: unary((q: Quat) => quatInverse(q)),
  FRigVMFunction_MathQuaternionRotateVector: binary(quatRotateVector),

  FRigVMFunction_MathTransformMake:
    ([translation, rotation, scaleBy, result]) =>
    () =>
      result.set(
        transform(
          rotation.get() as Quat,
          translation.vector(),
          scaleBy.vector()
        )
      ),
  FRigVMFunction_MathTransformTransformVector: binary((t: Transform, v: Vec3) =>
    transformPosition(t, v)
  ),

  FRigVMFunction_AnimEvalRichCurve: curveBetween((curve, t) => {
    const rich = curve as RichCurve;
    return rich.keys.length > 0 ? evalCurve(rich, t) : t;
  }),
  FRigVMFunction_AnimEasing: curveBetween(quadraticEaseInOut),
  FRigVMFunction_AlphaInterp: alphaInterp,
  FRigVMFunction_TimeOffsetFloat: timeOffset,

  // Control flow: the VM reads the block these name (JUMP_TO_BRANCH).
  FRigVMFunction_Sequence: nothing,
  FRigVMFunction_ControlFlowBranch:
    ([condition, block]) =>
    () => {
      if (block.get() !== NO_NAME) block.set('Completed');
      else block.set(condition.get() ? 'True' : 'False');
    },

  DISPATCH_RigVMDispatch_Constant: nothing,
  DISPATCH_RigVMDispatch_BreakStruct: unary((v: unknown) => v),
  DISPATCH_RigVMDispatch_If: ([condition, yes, no, result]) => {
    return () => result.set((condition.get() ? yes : no).get());
  },
  DISPATCH_RigVMDispatch_CoreEquals: binary((a: unknown, b: unknown) => {
    // Numbers, booleans and names only (the Parser lists every rig's).
    // FName ignores case.
    if (typeof a === 'string')
      return a.toLowerCase() === String(b).toLowerCase();
    if (typeof a === 'object') throw new Error('CoreEquals: unsupported type');
    return a === b;
  }),
  // The Values pins, one operand each, then the Array it makes
  // (CR_Mercury_Chassis: its pistons' bone keys).
  DISPATCH_RigVMDispatch_ArrayMake: (operands) => {
    const values = operands.slice(0, -1);
    const array = operands[operands.length - 1];
    return () => array.set(values.map((v) => v.get()));
  },
  DISPATCH_RigVMDispatch_ArrayGetNum: unary((a: unknown[]) => a.length),
  DISPATCH_RigVMDispatch_ArrayGetAtIndex:
    ([array, index, result]) =>
    () => {
      const items = array.get() as unknown[];
      const i = index.number();
      const at = i < 0 ? i + items.length : i;
      if (at >= 0 && at < items.length) result.set(items[at]);
    },
  DISPATCH_RigVMDispatch_ArrayAppend:
    ([array, other]) =>
    () => {
      const more = other.get() as unknown[];
      if (more.length > 0) array.set([...(array.get() as unknown[]), ...more]);
    },
  DISPATCH_RigVMDispatch_ArrayIterator:
    ([array, element, index, count, ratio, block]) =>
    () => {
      const items = array.get() as unknown[];
      if (block.get() === NO_NAME) {
        block.set('ExecuteContext');
        count.set(items.length);
        index.set(-1);
        ratio.set(0);
      }
      const i = index.number() + 1;
      const n = count.number();
      index.set(i);
      if (n > 0) ratio.set(i / (n - 1));
      if (i >= n) block.set('Completed');
      else element.set(items[i]);
    },

  // Debug drawing.
  FRigVMFunction_DebugLineNoSpace: nothing,
  FRigVMFunction_DebugTransformMutableNoSpace: nothing,
};
