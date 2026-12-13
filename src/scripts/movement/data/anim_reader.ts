/**
 * Typed reads of the parsed animation settings (`ChassisAnimation.json`),
 * for chassis_anim.ts and leg_anim.ts. A value that is missing and has no
 * native default fails loudly.
 */
import { parseRichCurve, type RichCurve } from './rich_curve';

export type XYZ = readonly [number, number, number];
export type Raw = Readonly<Record<string, unknown>>;

/** An FRuntimeVectorCurve. */
export interface VectorCurve {
  x: RichCurve;
  y: RichCurve;
  z: RichCurve;
}

/** An empty FRichCurve: evaluates to 0. */
export const NO_CURVE: RichCurve = {
  keys: [],
  preInfinity: 'constant',
  postInfinity: 'constant',
  defaultValue: null,
};

/** Typed reads of one parsed struct; `where` names it in errors. */
export class Reader {
  constructor(
    private readonly raw: Raw,
    readonly where: string
  ) {}

  struct(key: string): Reader {
    const value = this.raw[key];
    if (typeof value !== 'object' || value === null)
      throw new Error(`${this.where}.${key}: missing from the data`);
    return new Reader(value as Raw, `${this.where}.${key}`);
  }

  number(key: string, native?: number): number {
    const value = this.raw[key] ?? native;
    if (typeof value !== 'number')
      throw new Error(`${this.where}.${key}: missing from the data`);
    return value;
  }

  xyz(key: string): XYZ {
    const v = this.struct(key);
    return [v.number('X'), v.number('Y'), v.number('Z')];
  }

  has(key: string): boolean {
    return this.raw[key] !== undefined;
  }

  xy(key: string, native: readonly [number, number]): [number, number] {
    if (!this.has(key)) return [...native];
    const v = this.struct(key);
    return [v.number('X', native[0]), v.number('Y', native[1])];
  }

  vectorCurve(key: string): VectorCurve {
    if (!this.has(key)) return { x: NO_CURVE, y: NO_CURVE, z: NO_CURVE };
    const v = this.struct(key);
    return { x: v.curve('x'), y: v.curve('y'), z: v.curve('z') };
  }

  /** The Parser leaves out a curve with no keys. */
  curve(key: string): RichCurve {
    return this.raw[key] === undefined
      ? NO_CURVE
      : parseRichCurve(this.raw[key], `${this.where}.${key}`);
  }
}
