/** What a rig function works with: its operands, and the running rig. */
import type { Transform } from '../../../math/transform';
import type { Vec3 } from '../../../math/vec';
import type { RigHierarchy } from './hierarchy';

/** One operand of an instruction: a register, or a field of one. */
export interface Operand {
  /** Its register, for state that belongs to it. */
  readonly register: string;
  get(): unknown;
  set(value: unknown): void;
  number(): number;
  vector(): Vec3;
  transform(): Transform;
  key(): string;
}

export interface RunningRig {
  readonly hierarchy: RigHierarchy;
  /** The frame's time step, s, as a float. */
  readonly deltaTime: number;
  /**
   * The state a function keeps between frames, held by one of its state
   * registers. Inside a loop each iteration has its own; a new one starts
   * as UE's does, as a copy of the last.
   */
  state<T extends object>(register: Operand, create: () => T): () => T;
}

/** Builds what one instruction does from its operands. */
export type RigFunction = (operands: Operand[], rig: RunningRig) => () => void;
export type FunctionTable = Readonly<Record<string, RigFunction>>;
