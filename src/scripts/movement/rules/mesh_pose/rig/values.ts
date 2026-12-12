/**
 * The values in a Control Rig's registers: decoding them from the rig file,
 * and reading or writing a field of one ("Translation.Z").
 *
 * Values are immutable, so copying a register copies a reference and
 * writing a field makes a new value. A `float` register rounds to float32.
 * Vectors, quaternions, rotators and transforms are math/'s types; an
 * element key is a string, "bone:FootY_L".
 */
import type { RigRegister } from '../../../data/rig_program';
import { parseRichCurve } from '../../../data/rich_curve';
import { f32, vec, ZERO } from '../../../math/vec';
import { transformOf } from './hierarchy';

export const NO_KEY = 'none:None';
export const NO_NAME = 'None';

/** A struct with named fields, as the file stores it. */
type Struct = Readonly<Record<string, unknown>>;

const vector = (v: readonly number[]) => vec(v[0], v[1], v[2]);

// The file has the shortest decimals of a float: rounding restores it.
const DECODE: Readonly<Record<string, (raw: never) => unknown>> = {
  Float: f32,
  InputRange: ({ min, max }: { min: number; max: number }) => ({
    min: f32(min),
    max: f32(max),
  }),
  Vector: vector,
  Transform: transformOf,
  Rotator: ([pitch, yaw, roll]: readonly number[]) => ({ pitch, yaw, roll }),
  RuntimeFloatCurve: (raw: Struct) => parseRichCurve(raw, 'rig curve'),
  RigUnit_AimItem_Target: (raw: Struct) => ({
    ...raw,
    Axis: vector(raw.Axis as number[]),
    Target: vector(raw.Target as number[]),
  }),
  RigUnit_AimConstraint_WorldUp: (raw: Struct) => ({
    ...raw,
    Target: vector(raw.Target as number[]),
  }),
};

const ZEROS: Readonly<Record<string, unknown>> = {
  Float: 0,
  Double: 0,
  Int: 0,
  Int32: 0,
  Bool: false,
  Name: NO_NAME,
  Vector: ZERO,
  Quat: [0, 0, 0, 0],
  Rotator: { pitch: 0, yaw: 0, roll: 0 },
  Transform: { Rotation: [0, 0, 0, 0], Translation: ZERO, Scale3D: ZERO },
  RigElementKey: NO_KEY,
};

export function decodeValue({ type, value }: RigRegister): unknown {
  if (type.endsWith('[]')) {
    const element = type.slice(0, -2);
    return ((value as unknown[] | undefined) ?? []).map((item) =>
      decodeValue({ type: element, value: item })
    );
  }
  if (value === undefined) return ZEROS[type];
  const decode = DECODE[type] as ((raw: unknown) => unknown) | undefined;
  return decode ? decode(value) : value;
}

/** A field path, as the steps to take. Vectors and rotators have lower-case
 * fields here; every other struct has UE's names. */
export const parsePath = (path: string): string[] =>
  path
    .split('.')
    .map((step) =>
      /^([XYZ]|Pitch|Yaw|Roll)$/.test(step) ? step.toLowerCase() : step
    );

export function getPath(value: unknown, path: readonly string[]): unknown {
  let at = value;
  for (const step of path)
    at =
      typeof at === 'string'
        ? at.slice(at.indexOf(':') + 1) // an element key's Name
        : (at as Struct)[step];
  return at;
}

export function setPath(
  value: unknown,
  path: readonly string[],
  field: unknown,
  depth = 0
): unknown {
  if (depth === path.length) return field;
  if (typeof value === 'string')
    return `${value.slice(0, value.indexOf(':'))}:${String(field)}`;
  const step = path[depth];
  const next = setPath((value as Struct)[step], path, field, depth + 1);
  if (Array.isArray(value)) return value.with(Number(step), next);
  return { ...(value as Struct), [step]: next };
}
