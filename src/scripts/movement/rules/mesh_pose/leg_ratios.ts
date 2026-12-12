/**
 * The leg stepping's speed ratios and fly blend, as
 * `USMasterChassisAnimInstance` computes them each update (`0x14539ed30`;
 * findings/leg-stepping-2026-12-12.md section 3). Display only: movement
 * never reads them. Not drawn yet: the steps that use them are not ported.
 */
import type { ChassisAnimSettings } from '../../data/chassis_anim';
import { fInterpTo } from '../../math/spring';
import {
  dot,
  f32,
  safeNormal,
  scale,
  size,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../math/vec';

/**
 * What the instance is doing, the byte at `+0x2a80` (`0x14538c4d0`).
 * `air` lasts past touchdown, until the landing is finished.
 */
export type LegMode = 'walk' | 'air' | 'stand';

/** `0x1453c5630`'s interpolation speed (`0x147afde28`). */
const RATIO_INTERP_SPEED = 4;
/** `0x1453c54b0`: the overspeed's cap and what makes a ratio of 1, cm/s. */
const RUN_OVERSPEED_MAX = 3000;
const RUN_OVERSPEED_FULL = 1000;

const clamp01 = (x: number): number => Math.min(Math.max(x, 0), 1);

/** `UKismetMathLibrary::SafeDivide` (`0x1438c5030`). */
const safeDivide = (a: number, b: number): number => (b === 0 ? 0 : a / b);

/**
 * `ASCharacter::RealVelocity` (`0x1455a62e0`): the capsule's actual move
 * over the frame, so a robot pushing a wall has none. On a moving base the
 * animation drops its Z (`0x1453cc290`).
 */
export function realVelocity(
  previous: Vec3,
  now: Vec3,
  dt: number,
  onMovingBase = false
): Vec3 {
  if (Math.abs(f32(dt)) <= f32(1e-8)) return ZERO;
  const v = scale(sub(now, previous), 1 / f32(dt));
  return onMovingBase ? vec(v.x, v.y, 0) : v;
}

export interface LegRatiosInput {
  dt: number;
  /** The movement component's velocity. */
  velocity: Vec3;
  /** `realVelocity` of this frame. */
  realVelocity: Vec3;
  /** The mesh's forward axis, world. */
  meshForward: Vec3;
  /** `0x145590360`: the provider's MaxWalkingSpeed, or MaxFallingSpeed
   * while falling or flying. Without effects, unlike GetMaxSpeed. */
  maxSpeed: number;
  /** Last update's mode: the game selects the new one after this. */
  mode: LegMode;
}

type RatioSettings = Pick<
  ChassisAnimSettings,
  'maxWalkingSpeed' | 'runningExtraMaxSpeedMultiplier' | 'flyStateBlendTime'
>;

export class LegRatios {
  /** `+0xe0c`, and smoothed (`+0xe14`, the rigs' `SpeedRatio`): of the
   * animation's own MaxWalkingSpeed. */
  walking = 0;
  walkingSmooth = 0;
  /** `+0xe10`, `+0xe18`: of the chassis's max speed. */
  absolute = 0;
  absoluteSmooth = 0;
  /** `+0x29c4`, the rigs' `RunningRatio`. */
  running = 0;
  /** `+0x29cc`: the overspeed's ratio past 1, up to 2. */
  runningExcess = 0;
  /** `+0x29c8`: the speed past the chassis's max speed, over it. */
  runningExtra = 0;
  /** `+0x2968`, the rigs' `FlyStateBlendAlpha`. */
  flyAlpha = 0;
  /** `+0x2f68`, s. */
  private flyTimer = 0;

  constructor(private readonly settings: RatioSettings) {}

  update(input: LegRatiosInput): void {
    this.updateSpeed(input);
    this.updateFly(input.dt, input.mode);
    // The game updates this one only while walking (mode 0).
    if (input.mode === 'walk') this.updateRunning(input);
  }

  /** `0x1453c5630`. */
  private updateSpeed({ dt, realVelocity: v, maxSpeed }: LegRatiosInput): void {
    const speed = size(v);
    const ratio = (max: number): number =>
      f32(clamp01(safeDivide(speed, f32(max))));
    this.walking = ratio(this.settings.maxWalkingSpeed);
    this.walkingSmooth = fInterpTo(
      this.walkingSmooth,
      this.walking,
      dt,
      RATIO_INTERP_SPEED
    );
    this.absolute = ratio(maxSpeed);
    this.absoluteSmooth = fInterpTo(
      this.absoluteSmooth,
      this.absolute,
      dt,
      RATIO_INTERP_SPEED
    );
  }

  /** `0x1453b2600`, its first part: up in the air, down otherwise, linear. */
  private updateFly(dt: number, mode: LegMode): void {
    const time = f32(this.settings.flyStateBlendTime);
    const step = mode === 'air' ? f32(dt) : -f32(dt);
    this.flyTimer = Math.max(Math.min(f32(this.flyTimer + step), time), 0);
    this.flyAlpha = clamp01(f32(this.flyTimer / time));
  }

  /** `0x1453c54b0` (virtual 167), with virtual 168 for the direction. */
  private updateRunning({
    velocity,
    meshForward,
    maxSpeed,
  }: LegRatiosInput): void {
    const speed = size(velocity);
    const over = Math.max(
      Math.min(
        f32(speed - f32(this.settings.maxWalkingSpeed)),
        RUN_OVERSPEED_MAX
      ),
      0
    );
    const ratio = f32(over / RUN_OVERSPEED_FULL);
    const run = clamp01(ratio);
    this.runningExcess = f32(ratio - run);
    // Sideways movement never runs: |cos| to the mesh's forward axis.
    const along = f32(Math.abs(dot(safeNormal(velocity), meshForward)));
    this.running = f32(run * along);
    const max = f32(maxSpeed);
    this.runningExtra = f32(
      safeDivide(
        f32(Math.max(speed - max, 0)),
        f32(max * f32(this.settings.runningExtraMaxSpeedMultiplier))
      )
    );
  }
}
