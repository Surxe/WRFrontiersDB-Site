/**
 * Runs a Control Rig's program: URigVM::ExecuteInstructions (UE 5.4.4,
 * RigVM/Private/RigVMCore/RigVM.cpp) over the rig's registers, variables
 * and hierarchy.
 *
 * Each instruction is compiled once to a closure; an unknown opcode or
 * function therefore fails when the rig is loaded, not mid-frame. What the
 * bytecode leaves implicit:
 * - an argument can be lazy: the instructions that compute it are in a
 *   branch of its instruction and run when the argument is read;
 * - a block (RUN_INSTRUCTIONS) and a lazy argument run at most once per
 *   execution and loop iteration;
 * - inside a loop (BEGIN_BLOCK to END_BLOCK) functions keep their state
 *   per iteration.
 */
import type { RigOperand, RigProgram } from '../../../data/rig_program';
import type { Transform } from '../../../math/transform';
import { f32, type Vec3 } from '../../../math/vec';
import { HIERARCHY_FUNCTIONS } from './functions_hierarchy';
import { MATH_FUNCTIONS } from './functions_math';
import { RigHierarchy } from './hierarchy';
import type { FunctionTable, Operand, RunningRig } from './operand';
import { decodeValue, getPath, NO_NAME, parsePath, setPath } from './values';

/** Every function the interpreter has. */
export const RIG_FUNCTIONS: FunctionTable = {
  ...MATH_FUNCTIONS,
  ...HIERARCHY_FUNCTIONS,
};

const EXECUTE = 101;
const ZERO = 65;
const COPY = 68;
const JUMP_FORWARD = 74;
const JUMP_BACKWARD = 75;
const EXIT = 80;
const BEGIN_BLOCK = 81;
const END_BLOCK = 82;
const JUMP_TO_BRANCH = 100;
const RUN_INSTRUCTIONS = 102;

const WORK = 0;
const LITERALS = 1;

const FLOW_BRANCH = -1;
/** Past any program's end: leaves every running loop. */
const STOP = Number.MAX_SAFE_INTEGER;
/** A rig runs some 4,000 instructions; more is an endless loop. */
const MAX_STEPS = 200_000;

interface Slice {
  index: number;
  count: number;
  /** The BEGIN_BLOCK it came from. */
  instruction: number;
  /** Tells this iteration from every other, for what runs once in it. */
  hash: string;
}

export class RigVM implements RunningRig {
  readonly hierarchy: RigHierarchy;
  deltaTime = 0;
  private readonly variables: unknown[];
  private readonly variableIndex: ReadonlyMap<string, number>;
  private readonly work: unknown[];
  private readonly literals: readonly unknown[];
  /** What each instruction does; returns the next one's index. */
  private readonly steps: (() => number)[];
  private readonly states = new Map<string, object[]>();
  /** When each block last ran, by its state register. */
  private readonly blocks = new Map<string, Map<string, number>>();
  private readonly slices: Slice[] = [];
  /** Iterations a loop's earlier runs used, by its BEGIN_BLOCK. */
  private readonly sliceOffsets = new Map<number, number>();
  private execution = 0;
  private stepCount = 0;

  constructor(readonly program: RigProgram) {
    this.hierarchy = new RigHierarchy(program.elements);
    this.variables = program.variables.map(decodeValue);
    this.variableIndex = new Map(
      program.variables.map(({ name }, i) => [name, i])
    );
    this.work = program.work.map(decodeValue);
    this.literals = program.literals.map(decodeValue);
    this.steps = program.instructions.map((_, i) => this.compile(i));
  }

  setVariable(name: string, value: unknown): void {
    const index = this.variableIndex.get(name);
    if (index === undefined)
      throw new Error(`${this.program.id}: no variable ${name}`);
    this.variables[index] = value;
  }

  /** Run one event of the rig ("Construction", "Forwards Solve"). */
  execute(entry: string, deltaTime: number): void {
    const first = this.program.entries[entry];
    if (first === undefined)
      throw new Error(`${this.program.id}: no entry ${entry}`);
    this.deltaTime = f32(deltaTime);
    this.execution++;
    this.stepCount = 0;
    this.slices.length = 0;
    this.sliceOffsets.clear();
    this.run(first, this.steps.length - 1);
  }

  state<T extends object>(register: Operand, create: () => T): () => T {
    const states: T[] = [];
    this.states.set(register.register, states);
    return () => {
      const index = this.slices.at(-1)?.index ?? 0;
      while (states.length <= index)
        states.push(
          states.length > 0 ? structuredClone(states.at(-1)!) : create()
        );
      return states[index];
    };
  }

  private run(first: number, last: number): void {
    for (let i = first; i <= last; ) {
      if (++this.stepCount > MAX_STEPS)
        throw new Error(`${this.program.id}: endless loop at ${i}`);
      i = this.steps[i]();
    }
  }

  /** A block of instructions that runs at most once per execution and
   * loop iteration; `ran` is when it last did, by iteration. */
  private once(
    first: number,
    last: number,
    ran = new Map<string, number>()
  ): () => void {
    return () => {
      const hash = this.slices.at(-1)?.hash ?? '';
      if (ran.get(hash) === this.execution) return;
      this.run(first, last);
      ran.set(hash, this.execution);
    };
  }

  private operand(o: RigOperand): Operand {
    const [memory, register, pathIndex] = o;
    const { program } = this;
    const [values, registers, paths] =
      memory === WORK
        ? [this.work, program.work, program.paths]
        : memory === LITERALS
          ? [
              this.literals as unknown[],
              program.literals,
              program.literal_paths,
            ]
          : [this.variables, program.variables, program.variable_paths];
    const path = pathIndex === undefined ? null : parsePath(paths[pathIndex]);
    const get = path
      ? () => getPath(values[register], path)
      : () => values[register];
    const round = !path && registers[register].type === 'Float';
    const set = path
      ? (v: unknown) => {
          values[register] = setPath(values[register], path, v);
        }
      : (v: unknown) => {
          values[register] = round ? f32(v as number) : v;
        };
    return {
      register: `${memory}:${register}`,
      get,
      set,
      number: get as () => number,
      vector: get as () => Vec3,
      transform: get as () => Transform,
      key: get as () => string,
    };
  }

  /** An argument whose value its own instructions compute when read. */
  private lazy(operand: Operand, first: number, last: number): Operand {
    const compute = this.once(first, last);
    return {
      ...operand,
      get: () => {
        compute();
        return operand.get();
      },
    };
  }

  private compile(index: number): () => number {
    const { program } = this;
    const [op, ...args] = program.instructions[index];
    const next = index + 1;
    const at = (i: number): Operand => this.operand(args[i] as RigOperand);
    const number = (i: number): number => args[i] as number;
    switch (op) {
      case EXECUTE: {
        const name = program.functions[number(0)];
        const build = RIG_FUNCTIONS[name];
        if (!build)
          throw new Error(
            `${program.id}: the rig function ${name} is not implemented`
          );
        const operands = args
          .slice(1)
          .map((o) => this.operand(o as RigOperand));
        for (const [, instruction, argument, first, last] of program.branches)
          if (instruction === index && argument !== FLOW_BRANCH) {
            if (name !== 'DISPATCH_RigVMDispatch_If')
              throw new Error(`${program.id}: lazy argument of ${name}`);
            operands[argument] = this.lazy(operands[argument], first, last);
          }
        const run = build(operands, this);
        return () => {
          run();
          return next;
        };
      }
      case ZERO: {
        const target = at(0);
        const type = program.work[(args[0] as RigOperand)[1]].type;
        const zero = type === 'Name' ? NO_NAME : 0;
        return () => {
          target.set(zero);
          return next;
        };
      }
      case COPY: {
        const source = at(0);
        const target = at(1);
        return () => {
          target.set(source.get());
          return next;
        };
      }
      case JUMP_FORWARD:
        return () => index + number(0);
      case JUMP_BACKWARD:
        return () => index - number(0);
      case JUMP_TO_BRANCH: {
        const label = at(0);
        const targets = new Map(
          program.branches
            .filter(
              ([, i, argument]) => i === index && argument === FLOW_BRANCH
            )
            .map(([name, , , first]) => [name, first])
        );
        return () => {
          const target =
            targets.get(label.get() as string) ?? targets.get('Completed');
          if (target === undefined)
            throw new Error(`${program.id}: no branch at ${index}`);
          return target;
        };
      }
      case RUN_INSTRUCTIONS: {
        // Every instruction that runs the block shares its register.
        const { register } = at(0);
        const ran = this.blocks.get(register) ?? new Map<string, number>();
        this.blocks.set(register, ran);
        const run = this.once(number(1), number(2), ran);
        return () => {
          run();
          return next;
        };
      }
      case BEGIN_BLOCK: {
        const count = at(0);
        const iteration = at(1);
        return () => {
          const offset = this.sliceOffsets.get(index) ?? 0;
          const i = iteration.number();
          this.slices.push({
            index: i + offset,
            count: count.number(),
            instruction: index,
            hash: `${this.slices.at(-1)?.hash ?? ''}/${i + offset}`,
          });
          return next;
        };
      }
      case END_BLOCK:
        return () => {
          const slice = this.slices.pop();
          if (!slice) throw new Error(`${program.id}: no block to end`);
          // A finished loop's iterations are not reused if it runs again.
          const offset = this.sliceOffsets.get(slice.instruction) ?? 0;
          if (slice.index - offset === slice.count - 1)
            this.sliceOffsets.set(slice.instruction, offset + slice.count);
          return next;
        };
      case EXIT:
        return () => STOP;
      default:
        throw new Error(`${program.id}: unknown opcode ${String(op)}`);
    }
  }
}
