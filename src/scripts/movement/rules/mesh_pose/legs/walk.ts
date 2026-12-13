/**
 * Walking: one foot steps while the other stands (`0x1453c5d60`,
 * `0x1453b7fe0`, virtuals 155 `0x1453b8890`, 156 `0x1453bf710` and 159
 * `0x1453b1e30`; findings/leg-live-2026-12-12.md section 3).
 */
import { fInterpTo, vInterpTo } from '../../../math/spring';
import { quatRotateVector, quatRotator, rotatorQuat } from '../../../math/quat';
import { transform } from '../../../math/transform';
import {
  add,
  addScaled,
  f32,
  isNearlyZero,
  lerp,
  safeNormal,
  scale,
  size2D,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../../math/vec';
import type { LegBody } from './body';
import type { LegDrift } from './drift';
import { footSide, toWorld, type Foot } from './foot';
import {
  clamp,
  clamp01,
  directionQuat,
  halfWave,
  interpTo,
  mix,
  RAD_TO_DEG,
  relativeRotation,
  rInterpTo,
  rotatorDelta,
  safeDivide,
  tInterpTo,
  turned,
} from './leg_math';

/** How much of the body's own velocity carries a planted foot with no
 * input. */
const CARRIED = f32(0.85);

export class LegWalk {
  constructor(
    private readonly body: LegBody,
    private readonly drift: LegDrift
  ) {}

  /** Returns true when the step ended. */
  update(): boolean {
    this.updatePhase();
    this.body.ratios.updateRunning({
      velocity: this.body.input.velocity,
      meshForward: quatRotateVector(this.body.mesh.Rotation, vec(1, 0, 0)),
      maxSpeed: this.body.input.maxSpeed,
    });
    this.aimStep();
    this.moveStepping();
    this.movePlanted();
    return endStep(this.body);
  }

  /** `0x1453c5d60`: the distance walked over the step's length. */
  private updatePhase(): void {
    const { body } = this;
    const { step, stepLength, ratios } = body;
    const foot = body.standing;
    const back = body.limitReach(
      addScaled(foot.now.Translation, body.velocityDirection, -stepLength),
      body.alignToFloor(foot.ref.Translation),
      0.5
    );
    const length = clamp(
      f32(size2D(sub(back, foot.start.Translation)) * body.strideScale),
      0,
      f32(stepLength + stepLength)
    );
    let advance = f32(
      Math.abs(f32(clamp01(safeDivide(step.travelled, length))) - step.phase)
    );
    if (!body.input.teleported) {
      // Virtual 153: turning back against the input hurries the step.
      const against = clamp01(
        -(
          body.moveInput.x * body.velocityDirection.x +
          body.moveInput.y * body.velocityDirection.y +
          body.moveInput.z * body.velocityDirection.z
        )
      );
      const rate =
        against + ratios.running * 3 + (1 - safeDivide(length, stepLength)) + 1;
      advance = Math.max(Math.min(advance, f32(rate * body.input.dt)), 0);
    }
    body.setPhase(clamp01(step.phase + advance));
  }

  /** `0x145387aa0`: ahead of the hip by half a step, and by what is left of
   * the stride; stopped by walls. */
  private stridePoint(foot: Foot): Vec3 {
    const { body } = this;
    const { stepLength } = body;
    const half = scale(body.realDirection, stepLength * 0.5);
    const rest = scale(
      safeNormal(half),
      stepLength *
        body.strideScale *
        (1 - body.step.phase) *
        body.strideVariation
    );
    const ahead = scale(add(half, rest), 1 - body.jumps.progress);
    const hip = body.hip(foot);
    const to = add(hip, ahead);
    const hit = body.trace(hip, to);
    return hit ? body.toMesh(hit.location) : to;
  }

  /** `0x1453b7fe0`: the step's target, on the floor. */
  private aimStep(): void {
    const { body } = this;
    const { ratios } = body;
    const foot = body.stepping;
    const hit = body.floor(this.stridePoint(foot), { fromPoint: true });
    if (!hit) return;
    const on = body.toMesh(hit.impactPoint);
    const reach =
      (body.hasInput ? 1 : ratios.walking * ratios.walking) *
      0.5 *
      (1 - body.sideways * body.sideways * ratios.flyAlpha);
    const place = body.limitReach(
      vec(on.x, on.y, on.z + body.footHeight),
      body.alignToFloor(foot.ref.Translation),
      reach
    );
    const target = transform(
      rotatorQuat(body.onSurface(hit.normal, this.stepYaw())),
      vec(place.x, place.y, body.limitHeight(place.z))
    );
    foot.target = body.jumps.active
      ? target
      : tInterpTo(foot.target, target, body.input.dt, 5);
  }

  /** Virtual 163: the stepping foot turns with the input, going forward. */
  private stepYaw(): number {
    const { body } = this;
    if (!(body.moveInput.x > 0)) return 0;
    const yaw = Math.asin(clamp(body.moveInput.y, -1, 1)) * RAD_TO_DEG;
    return body.limitYaw(f32(yaw), body.step.right);
  }

  /** Virtual 155 (`0x1453b8890`). */
  private moveStepping(): void {
    const { body } = this;
    const { ratios, step, settings } = body;
    const { dt } = body.input;
    const foot = body.stepping;
    const fly = ratios.flyAlpha;
    let start = foot.start.Translation;
    if (body.jumps.active)
      start = vec(start.x, start.y, body.toMesh(foot.anchor.Translation).z);
    // Coming down from the air the step starts on the floor, not where the
    // foot hung.
    let floor: number | null = null;
    if (Math.abs(fly) > 1e-8) {
      const hit = body.floor(start);
      if (hit) floor = body.heightOn(hit);
      const z = f32(floor ?? body.standing.now.Translation.z);
      start = vec(start.x, start.y, interpTo(start.z, z, dt, 4));
      foot.start = { ...foot.start, Translation: start };
    }
    let place = body.swing(
      lerp(start, foot.target.Translation, clamp01(step.phase))
    );
    const path = lerp(
      body.footPath(foot, settings.legs.walkingFoot, step.phase),
      body.footPath(foot, settings.legs.runningFoot, step.phase),
      ratios.running
    );
    const ahead = clamp01(body.realDirection.x);
    place = addScaled(
      place,
      path,
      (Math.sqrt(ahead) - Math.sqrt(ahead * fly)) *
        (1 - Math.sqrt(body.jumps.liftOff))
    );
    if (floor !== null && place.z <= floor)
      place = vec(place.x, place.y, floor);

    // Out of the other leg's way, which also hurries the step.
    const aside =
      (body.limitSide(place.y, foot, 0.25, 0.5) - place.y) *
      Math.sqrt(step.phase);
    place = vec(place.x, place.y + aside, place.z);
    body.setPhase(
      step.phase +
        (1 - Math.sqrt(fly)) *
          f32(safeDivide(Math.abs(aside), Math.abs(foot.ref.Translation.y))) *
          dt
    );

    const outward = body.moveInput.y * 45;
    foot.thighYaw = fInterpTo(
      foot.thighYaw,
      footSide(foot) > 0 ? clamp(outward, 0, 50) : clamp(outward, -50, 0),
      dt,
      6
    );

    // From the start's rotation to the target's; mid-step the sole faces
    // the hip, a third as far in pitch.
    const from = quatRotator(foot.start.Rotation);
    const along = turned(
      from,
      rotatorDelta(from, quatRotator(foot.target.Rotation)),
      step.phase
    );
    const toHip = safeNormal(
      quatRotateVector(body.mesh.Rotation, sub(body.hip(foot), place))
    );
    const facing = body.onSurface(toHip, along.yaw);
    const rotation = turned(
      along,
      rotatorDelta(along, { ...facing, pitch: facing.pitch * f32(0.3) }),
      Math.sqrt(halfWave(step.phase))
    );
    foot.now = transform(rotatorQuat(rotation), place);
  }

  /** Virtual 156 (`0x1453bf710`). */
  private movePlanted(): void {
    const { body } = this;
    const foot = body.standing;
    if (body.jumps.active) {
      foot.now = body.relative(foot.anchor);
      return;
    }
    const { ratios, step, stepLength, settings } = body;
    const { dt } = body.input;
    const fly = ratios.flyAlpha;
    const grounded = 1 - Math.sqrt(fly);
    const before = add(body.toMesh(foot.planted.Translation), this.slide(foot));

    // Pulled back when the leg gets too long, the more the farther.
    const origin = body.alignToFloor(foot.ref.Translation);
    const near = body.limitPlace(before, origin, 0.3, true);
    const reach = vec(
      near.x,
      f32(body.limitSide(near.y, foot, 1, f32(0.4))),
      near.z
    );
    const pull = f32(
      safeDivide(size2D(sub(reach, before)), stepLength * f32(0.1))
    );
    let place = body.limitPlace(
      addScaled(before, sub(reach, before), pull * pull * dt * 1.5),
      origin,
      0.5,
      false
    );
    place = vec(
      place.x,
      f32(body.limitSide(place.y, foot, 0.25, 0.5)),
      place.z
    );
    // A foot that has to move hurries the step.
    const moved = f32(
      safeDivide(f32(size2D(sub(before, place))), stepLength * f32(0.1))
    );
    body.setPhase(step.phase + dt * moved * grounded);

    let rotation = quatRotator(
      relativeRotation(foot.planted.Rotation, body.mesh.Rotation)
    );
    const hit = body.floor(place, { withPelvis: false });
    if (hit) {
      place = vec(
        place.x,
        place.y,
        interpTo(place.z, body.heightOn(hit), dt, 5)
      );
      const yaw = body.limitYaw(f32(rotation.yaw), footSide(foot) > 0);
      rotation = rInterpTo(
        { ...rotation, yaw },
        body.onSurface(hit.normal, yaw),
        dt,
        5
      );
    }
    foot.planted = {
      ...foot.planted,
      Translation: body.toWorld(place),
    };

    // Running, the other foot lifts behind; not going downhill.
    const lifted = scale(
      body.footPath(foot, settings.legs.runningOtherFoot, step.phase),
      clamp01((body.slope + 30) / 30) *
        grounded *
        (1 - body.jumps.liftOff) *
        ratios.running
    );
    foot.now = {
      Rotation: rotatorQuat(rotation),
      Translation: add(place, lifted),
      Scale3D: foot.now.Scale3D,
    };
    foot.thighYaw = fInterpTo(foot.thighYaw, 0, dt, 3.5);
  }

  /** What carries a planted foot along this update, mesh's space. */
  private slide(foot: Foot): Vec3 {
    const { body, drift } = this;
    const { ratios } = body;
    const { dt } = body.input;
    const fly = ratios.flyAlpha;
    const surface = body.settings.legs.drift.otherFoot;
    const flying = f32(fly * ratios.runningExtra);
    if (body.hasInput && Math.abs(flying) <= 1e-8)
      return vec(
        surface[0] * drift.velocity.x * dt,
        Math.max(surface[1], fly) * drift.velocity.y * dt,
        0
      );
    // It turns toward the side of the move. The game builds that direction
    // with X and Y swapped.
    const d = body.velocityDirection;
    const toward = quatRotateVector(
      body.mesh.Rotation,
      vec(d.y, Math.abs(d.x), 0)
    );
    const heading = vInterpTo(
      quatRotateVector(foot.planted.Rotation, vec(1, 0, 0)),
      toward,
      dt,
      1
    );
    if (!isNearlyZero(heading, 0))
      foot.planted = { ...foot.planted, Rotation: directionQuat(heading) };
    const airborne =
      Math.abs(fly) > 1e-8
        ? Math.sqrt(flying * body.sideways) + Math.sqrt(flying)
        : 1;
    return scale(
      body.velocity,
      dt * CARRIED * airborne * ratios.walking * ratios.walking
    );
  }
}

/** Virtual 159 (`0x1453b1e30`): a finished step plants both feet where they
 * are and swaps them. */
export function endStep(body: LegBody): boolean {
  const { step } = body;
  if (step.phase < 1) return false;
  for (const foot of [body.left, body.right]) {
    foot.start = foot.now;
    foot.planted = toWorld(foot.now, body.mesh);
    foot.anchor = foot.planted;
  }
  step.right = !step.right;
  step.travel = ZERO;
  step.travelled = 0;
  step.time = 0;
  body.setPhase(0, true);
  body.strideVariation = f32(mix(0.95, 1.05, body.random()));
  return true;
}
