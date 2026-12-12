/**
 * A chassis's Control Rig as the Parser writes it (`Rigs/<rig_id>.json`,
 * its src/parse/parsers/rig.py documents the format): the hierarchy of
 * bones and controls, and the bytecode program that poses it each frame.
 * rules/mesh_pose/rig/ runs it.
 */

/** [x, y, z, qx, qy, qz, qw, sx, sy, sz] */
export type RawTransform = readonly number[];

export type ControlType =
  | 'float'
  | 'position'
  | 'rotator'
  | 'transform'
  | 'euler_transform';

export interface RigElementData {
  type: 'bone' | 'null' | 'control';
  name: string;
  /** Index into `elements`, or -1. */
  parent: number;
  /** The initial pose, relative to the parent (to the offset, for a
   * control). */
  pose: RawTransform;
  control?: {
    type: ControlType;
    offset: RawTransform;
    min?: number;
    max?: number;
  };
}

/** A register: its type ("Float", "Vector", "RigElementKey[]", ...) and
 * its starting value; none is zero, or empty. */
export interface RigRegister {
  type: string;
  value?: unknown;
}

/** [memory, register] or [memory, register, path]; memory 0 is work,
 * 1 literals, 2 variables. */
export type RigOperand = readonly number[];

export interface RigProgram {
  version: number;
  id: string;
  /** The variable the animation Blueprint sets each frame. */
  input: string;
  elements: readonly RigElementData[];
  variables: readonly (RigRegister & { name: string })[];
  literals: readonly RigRegister[];
  work: readonly RigRegister[];
  paths: readonly string[];
  literal_paths: readonly string[];
  variable_paths: readonly string[];
  functions: readonly string[];
  instructions: readonly (readonly (number | RigOperand)[])[];
  /** [label, instruction, argument, first, last]; argument -1 is a
   * control-flow branch, any other a lazily computed argument. */
  branches: readonly (readonly [string, number, number, number, number])[];
  entries: Readonly<Record<string, number>>;
}

export const RIG_VERSION = 1;

/** Check what a loaded file claims to be. */
export function parseRigProgram(raw: unknown, where: string): RigProgram {
  const program = raw as RigProgram | null;
  if (program?.version !== RIG_VERSION)
    throw new Error(
      `${where}: rig version ${program?.version}, expected ${RIG_VERSION}`
    );
  if (!('Forwards Solve' in program.entries))
    throw new Error(`${where}: no "Forwards Solve" entry`);
  return program;
}
