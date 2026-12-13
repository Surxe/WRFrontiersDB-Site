/**
 * The jumps in progress, as the animation counts them (the array at
 * `+0x33b8`; added by `OnJumpStarted` `0x1453a3470`, advanced by
 * `0x1453bed60` and dropped by `0x1453bf170`). An earlier reading took
 * them for hits on the robot (findings/leg-live-2026-12-12.md section 1).
 *
 * While the newest grounded jump pushes off, the mode stays what it was and
 * both feet stay where they stood, in the world.
 */
import { f32 } from '../../../math/vec';
import { clamp01, safeDivide } from './leg_math';
import type { LegMode } from '../leg_ratios';

export interface JumpSettings {
  duration: number;
  liftOffRatio: number;
  /** `JetpackFXTurnOffTime`, s: it also ends the jump's entry. */
  turnOffTime: number;
  /** `JumpEngineFXTimeRatio`: the progress at which the jets burst. */
  burstRatio: number;
}

interface Jump {
  settings: JumpSettings;
  age: number;
  /** `+0x13c`: it started with the feet on the floor. */
  grounded: boolean;
  /** `+0x148`: the mode it started in. */
  mode: LegMode;
}

/** `+0x130`: the age over the duration. */
const progress = (j: Jump): number =>
  f32(clamp01(safeDivide(j.age, f32(j.settings.duration))));
/** `+0x134`: the progress over the lift-off ratio. */
const liftOff = (j: Jump): number =>
  f32(clamp01(safeDivide(progress(j), f32(j.settings.liftOffRatio))));

export class LegJumps {
  private list: Jump[] = [];

  clear(): void {
    this.list = [];
  }

  start(settings: JumpSettings, mode: LegMode): void {
    this.list.push({ settings, age: 0, grounded: mode !== 'air', mode });
  }

  update(dt: number): void {
    for (const jump of this.list) jump.age = f32(jump.age + dt);
    this.list = this.list.filter(
      (jump) => jump.age < f32(jump.settings.turnOffTime)
    );
  }

  get active(): boolean {
    return this.list.length > 0;
  }

  private get newest(): Jump | undefined {
    return this.list[this.list.length - 1];
  }

  /** Time since the newest jump's burst, s; null before it. */
  get sinceBurst(): number | null {
    const jump = this.newest;
    if (!jump || progress(jump) <= f32(jump.settings.burstRatio)) return null;
    return jump.age - jump.settings.duration * jump.settings.burstRatio;
  }

  /** The newest jump's progress, its lift-off progress, and its ratio
   * (`0x145395830`: the defaults without a jump). */
  get progress(): number {
    return this.newest ? progress(this.newest) : 0;
  }
  get liftOff(): number {
    return this.newest ? liftOff(this.newest) : 0;
  }
  get liftOffRatio(): number {
    return this.newest?.settings.liftOffRatio ?? 0.5;
  }

  /** The mode to keep while a jump pushes off, or null. */
  get pushOffMode(): LegMode | null {
    const jump = this.list.find((j) => j.grounded);
    if (!jump || !this.newest) return null;
    return liftOff(jump) < f32(jump.settings.liftOffRatio)
      ? this.newest.mode
      : null;
  }
}
