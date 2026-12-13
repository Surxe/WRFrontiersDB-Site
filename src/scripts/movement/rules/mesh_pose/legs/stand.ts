/**
 * Standing (`0x1453b0e30`): the feet stay where they are in the world while
 * the body settles and turns, then step back under it one at a time, which
 * is also how the robot turns in place (findings/leg-live-2026-12-12.md
 * section 4).
 */
import { fInterpTo } from '../../../math/spring';
import { quatRotator, rotatorQuat } from '../../../math/quat';
import {
  IDENTITY_TRANSFORM,
  transform,
  type Transform,
} from '../../../math/transform';
import {
  add,
  f32,
  isNearlyZero,
  neg,
  scale,
  size2D,
  sub,
  vec,
} from '../../../math/vec';
import type { LegBody } from './body';
import { toWorld, type Foot } from './foot';
import {
  blendTransform,
  clamp,
  clamp01,
  halfWave,
  safeDivide,
} from './leg_math';
import type { LegPelvis } from './pelvis';
import { endStep } from './walk';

/** Updates the mesh must be still before the feet may step. */
const STILL_UPDATES = 2;

export class LegStand {
  /** `+0x2f60`: waiting for the mesh to come to rest; `+0x2f62` counts. */
  private settling = false;
  private still = 0;
  /** `+0x2f61`: finishing the step that walking had begun. */
  private finishing = false;

  constructor(
    private readonly body: LegBody,
    private readonly pelvis: LegPelvis
  ) {}

  /** `0x145399180`: standing begins. */
  enter(): void {
    this.settling = true;
    this.still = 0;
    this.finishing = false;
    const { left, right, step } = this.body;
    this.aim(left, right);
    this.aim(right, left);
    step.time = 0;
  }

  finishStep(): void {
    this.finishing = true;
  }

  /** `0x145377150`: a foot out of place goes back under the body, mirrored
   * from the other; one in place stays. */
  private aim(foot: Foot, other: Foot): void {
    const { body } = this;
    const reach = body.settings.legs.idleStepLength;
    const ref = foot.ref.Translation;
    const away = size2D(sub(foot.now.Translation, ref));
    if (!(away > f32(f32(reach) * body.stepLength))) {
      foot.target = foot.now;
      return;
    }
    const at = body.limitReach(neg(other.now.Translation), ref, reach);
    const hit = body.floor(at);
    if (hit) {
      const on = body.toMesh(add(hit.impactPoint, vec(0, 0, ref.z)));
      foot.target = transform(
        rotatorQuat(body.onSurface(hit.impactNormal, 0)),
        on,
        foot.now.Scale3D
      );
    } else foot.target = { ...IDENTITY_TRANSFORM, Translation: ref };
    foot.start = foot.now;
  }

  /** `0x1453a89f0`: the mesh moved, the feet did not. */
  carry(): void {
    const { body } = this;
    const moved = !sameTransform(body.previousMesh, body.mesh);
    const withTarget = this.settling || this.finishing;
    if (this.settling) {
      this.still = moved ? 0 : this.still + 1;
      this.settling = this.still < STILL_UPDATES;
    }
    if (!moved) return;
    for (const foot of [body.left, body.right]) {
      const held = (t: Transform): Transform =>
        body.relative(toWorld(t, body.previousMesh));
      foot.start = held(foot.start);
      foot.now = held(foot.now);
      if (withTarget) foot.target = held(foot.target);
      this.dropTarget(foot);
    }
  }

  /** `0x14537f5e0`: the target back onto the floor. */
  private dropTarget(foot: Foot): void {
    const { body } = this;
    const { x, y } = foot.target.Translation;
    const hit = body.floor(foot.target.Translation);
    if (!hit) return;
    const on = body.toMesh(
      add(hit.impactPoint, vec(0, 0, foot.ref.Translation.z))
    );
    const { yaw } = quatRotator(foot.target.Rotation);
    foot.target = {
      ...foot.target,
      Rotation: rotatorQuat(body.onSurface(hit.impactNormal, yaw)),
      Translation: vec(x, y, on.z),
    };
  }

  update(): void {
    const { body, pelvis } = this;
    const { dt } = body.input;
    const { legs } = body.settings;
    for (const foot of [body.left, body.right]) {
      // `0x14537b7f0`.
      if (body.jumps.active) foot.now = body.relative(foot.anchor);
      foot.floorNear = 0;
      foot.thighYaw = fInterpTo(foot.thighYaw, 0, dt, 2);
    }
    if (body.jumps.active) return;
    if (this.settling && !this.finishing) {
      pelvis.updateStance();
      return;
    }
    const { step } = body;
    step.time = f32(step.time + dt);
    const foot = body.stepping;
    const other = body.standing;
    const inPlace = f32(
      f32(legs.idleStepLength) * body.settings.walkStepLengthMax
    );
    const length = f32(
      size2D(sub(foot.target.Translation, foot.start.Translation))
    );
    if (length <= inPlace) {
      const otherAway = size2D(
        sub(other.target.Translation, other.now.Translation)
      );
      if (otherAway > inPlace) {
        step.right = !step.right;
        return;
      }
      if (this.finishing) {
        this.settle();
        body.setPhase(0, true);
        step.time = 0;
      }
      this.finishing = false;
      pelvis.updateStance();
      return;
    }
    const part = f32(
      clamp01(safeDivide(length, body.settings.walkStepLengthMax * 0.5))
    );
    body.setPhase(
      f32(clamp01(safeDivide(step.time, idleStepTime(body, part)))),
      true
    );
    const at = blendTransform(foot.start, foot.target, step.phase);
    const raised = f32(halfWave(step.phase));
    const place = body.swing(at.Translation);
    foot.now = {
      ...at,
      Translation: add(
        place,
        vec(0, 0, f32(f32(raised * f32(legs.stepHeight)) * part))
      ),
    };
    foot.anchor = toWorld(foot.now, body.mesh);
    const { x, y } = other.now.Translation;
    pelvis.updateStance(scale(vec(x, y, 0), raised * part * 0.25));
    if (endStep(body)) {
      if (this.finishing) this.settle();
      this.finishing = false;
    }
  }

  /** `0x14537f810`: both feet are where they were going. */
  private settle(): void {
    const { body } = this;
    for (const foot of [body.left, body.right]) {
      foot.now = foot.target;
      foot.start = foot.target;
      foot.anchor = toWorld(foot.now, body.mesh);
    }
  }
}

/** A step of `part` of half a step length takes that part of
 * `IdleStepTime`, and half a second at least. */
export function idleStepTime(body: LegBody, part: number): number {
  const time = f32(body.settings.legs.idleStepTime);
  return Math.max(clamp(f32(time * part), 0, time), 0.5);
}

/** FTransform::Equals at 1e-4. */
function sameTransform(a: Transform, b: Transform): boolean {
  const p = a.Rotation;
  const q = b.Rotation;
  return (
    isNearlyZero(sub(a.Translation, b.Translation)) &&
    (p.every((v, i) => Math.abs(v - q[i]) <= 1e-4) ||
      p.every((v, i) => Math.abs(v + q[i]) <= 1e-4))
  );
}
