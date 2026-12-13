/**
 * How far the feet slide (`DriftingData`, `0x1453b9eb0`): the robot's
 * sideways velocity, and all of it without input. On a surface with no
 * multiplier of its own the planted foot does not slide; the collision
 * export has no surfaces, so every floor is such a one.
 */
import { vInterpTo } from '../../../math/spring';
import { quatUnrotateVector } from '../../../math/quat';
import {
  add,
  dot,
  f32,
  isNearlyZero,
  scale,
  size2D,
  ZERO,
  type Vec3,
} from '../../../math/vec';
import type { LegBody } from './body';
import { clamp01, safeDivide } from './leg_math';
import { fInterpTo } from '../../../math/spring';

const FOLLOW_SPEED = 3;
const SETTLE_SPEED = 5;

export class LegDrift {
  /** `+0x10d0`, mesh's space, cm/s. */
  velocity: Vec3 = ZERO;
  /** `+0x10ec`. */
  ratio = 0;

  constructor(private readonly body: LegBody) {}

  reset(): void {
    this.velocity = ZERO;
    this.ratio = 0;
  }

  update(): void {
    const { body } = this;
    const { dt, velocity, right, forcedTurn } = body.input;
    const s = body.settings.legs.drift;
    if (forcedTurn || body.mode === 'air') {
      this.velocity = vInterpTo(this.velocity, ZERO, dt, SETTLE_SPEED);
      this.ratio = fInterpTo(this.ratio, 0, dt, SETTLE_SPEED);
      return;
    }
    let target = quatUnrotateVector(
      body.mesh.Rotation,
      scale(right, dot(velocity, right))
    );
    // The game adds the world velocity to the mesh-space one here.
    if (isNearlyZero(body.input.moveInput)) target = add(target, velocity);
    this.velocity = vInterpTo(this.velocity, target, dt, FOLLOW_SPEED);
    const ratio = f32(safeDivide(size2D(this.velocity), size2D(velocity)));
    if (ratio < s.threshold)
      this.velocity = vInterpTo(this.velocity, ZERO, dt, SETTLE_SPEED);
    this.ratio = clamp01(
      f32(ratio ** f32(s.blendExponent) + body.ratios.flyAlpha)
    );
  }
}
