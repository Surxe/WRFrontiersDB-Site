/**
 * In the air and landing (`0x1453b0be0`, `0x1453bb8b0` with the target from
 * `0x145386400`): each foot hangs on a spring in the world, under the
 * pelvis, and reaches for the floor when it comes near
 * (findings/leg-live-2026-12-12.md section 5).
 */
import { fInterpTo, vectorSpringInterp } from '../../../math/spring';
import {
  quatRotateVector,
  quatRotator,
  quatUnrotateVector,
  rotatorQuat,
} from '../../../math/quat';
import { transformPosition } from '../../../math/transform';
import type { Rotator } from '../../../math/ue_rotation';
import {
  add,
  addScaled,
  clampedToMaxSize,
  dot,
  f32,
  lerp,
  neg,
  safeNormal,
  scale,
  size,
  sizeSquared,
  sub,
  UP,
  vec,
  type Vec3,
} from '../../../math/vec';
import type { LegBody } from './body';
import { footSide, type Foot } from './foot';
import {
  clamp,
  clamp01,
  clampToCone,
  interpTo,
  limitToCone,
  mix,
  qInterpConstantTo,
  rotatorDelta,
  safeDivide,
  turned,
} from './leg_math';
import { SPRING_STEP } from './sway';

const DOWN = neg(UP);

/** The cones a hanging foot is drawn into, of the leg's length; a dash
 * shrinks them. */
const OUTER = { nearRadius: 0.25, farRadius: 0.45, near: 0.45, far: 0.95 };
const INNER = { nearRadius: 0.15, farRadius: 0.25, near: 0.5, far: 0.7 };
const DASH_CONE = 0.7;
/** The spring far outside them, the right foot's and the left's
 * (`0x1453bc1a6` to `0x1453bc1d1`). */
const FAR_SPRING = {
  right: { stiffness: 11.5, damping: f32(0.78) },
  left: { stiffness: 15.5, damping: f32(0.96) },
};

export class LegAir {
  constructor(private readonly body: LegBody) {}

  /** `sinceJets`: s since the jets last fired. */
  update(sinceJets: number): void {
    const { body } = this;
    for (const foot of [body.stepping, body.standing]) {
      this.aim(foot);
      this.hang(foot, sinceJets);
    }
    body.setPhase(fInterpTo(body.step.phase, 0, body.input.dt, 6), true);
  }

  /** `0x145386400`: under the hip, or on the floor below it. */
  private aim(foot: Foot): void {
    const { body } = this;
    const { legLength, ratios, mesh, input } = body;
    const { legs } = body.settings;
    const { dt } = input;
    const hip = body.hip(foot);
    const up = quatRotateVector(body.sway.Rotation, UP);
    const right = footSide(foot) > 0;

    // The sole faces the hip, or away from where the jets push.
    const facing = body.jets
      ? quatUnrotateVector(mesh.Rotation, neg(safeNormal(body.deceleration)))
      : safeNormal(sub(hip, foot.now.Translation));
    const yaw = body.limitYaw(f32(body.moveInput.y * 45), right);
    let rotation = body.onSurface(
      quatRotateVector(mesh.Rotation, limitToCone(facing, up, 30)),
      yaw
    );

    const dashing = Math.abs(body.dashProgress) > 1e-8;
    const hang = vec(
      legs.airFootTargetXY * hip.x,
      legs.airFootTargetXY * hip.y,
      hip.z
    );
    let target = addScaled(hang, up, -legLength * f32(dashing ? 0.4 : 0.6));

    const hit =
      body.velocityDirection.z < 1e-8 &&
      (right !== body.step.right || !dashing || body.dashProgress > 0.5)
        ? this.floorAhead(foot, hang, right)
        : null;
    if (hit) {
      const on = body.toMesh(hit.impactPoint);
      const normal = quatUnrotateVector(mesh.Rotation, hit.normal);
      target = add(
        add(hip, clampedToMaxSize(sub(on, hip), f32(legLength * 1.5))),
        scale(normal, foot.ref.Translation.z)
      );
      foot.floorNear =
        1 -
        clamp01(
          f32(
            f32(size(sub(hit.impactPoint, body.toWorld(hang)))) /
              f32(legs.groundTraceLength)
          )
        );
      const flat = body.onSurface(hit.impactNormal, yaw);
      rotation = turned(
        flat,
        rotatorDelta(flat, rotation),
        clamp01(
          f32(
            f32(Math.abs(foot.now.Translation.z - target.z)) *
              f32(2 / legLength)
          )
        )
      );
    } else foot.floorNear = clamp01(f32(foot.floorNear - dt));

    if (ratios.flyAlpha < 1)
      target = lerp(foot.target.Translation, target, ratios.flyAlpha);
    foot.target = {
      ...foot.target,
      Rotation: rotatorQuat(rotation),
      Translation: vec(
        target.x,
        body.limitSide(target.y, foot, 1, 0.5, false),
        target.z
      ),
    };
  }

  /** The floor where the robot is falling to. */
  private floorAhead(foot: Foot, from: Vec3, right: boolean) {
    const { body } = this;
    const length = f32(body.settings.legs.groundTraceLength);
    const onSide = (v: Vec3): Vec3 =>
      vec(v.x, body.limitSide(v.y, foot, 0.25, 0.5), v.z);
    const falling = onSide(
      scale(
        limitToCone(
          body.velocityDirection,
          DOWN,
          right === body.step.right ? 10 : 30
        ),
        body.legLength
      )
    );
    const direction = safeNormal(lerp(DOWN, falling, body.ratios.absolute));
    const ahead = onSide(scale(direction, length));
    const start = body.toWorld(from);
    return body.traceWorld(
      start,
      add(start, quatRotateVector(body.mesh.Rotation, ahead))
    );
  }

  /** `0x1453bb8b0`. */
  private hang(foot: Foot, sinceJets: number): void {
    const { body } = this;
    const { legLength, dashProgress } = body;
    const { legs } = body.settings;
    const { dt } = body.input;
    const hip = body.hip(foot);
    const now = foot.now.Translation;
    const target = foot.target.Translation;
    const axis = safeNormal(sub(target, hip));
    const dashing = Math.abs(dashProgress) > 1e-8;

    const ratio = this.stretch(now, target, hip, axis, dashing);
    const far = footSide(foot) > 0 ? FAR_SPRING.right : FAR_SPRING.left;
    let place = this.swingInWorld(foot, sinceJets, {
      stiffness: f32(mix(f32(legs.airFootStiffness), far.stiffness, ratio)),
      damping: f32(mix(f32(legs.airFootDamping), far.damping, ratio)),
    });

    // Not folded into the body.
    const short = f32(legLength * f32(0.4));
    if (sizeSquared(sub(hip, place)) < short * short)
      place = addScaled(place, axis, short - dot(sub(place, hip), axis));

    if (dashing) {
      const d = sub(place, hip);
      const at = addScaled(
        hip,
        safeNormal(d),
        clamp(size(d), legLength * f32(0.45), legLength * f32(0.65))
      );
      place = lerp(
        place,
        vec(at.x, body.limitSide(at.y, foot, 1, 0.5), at.z),
        Math.sin(dashProgress)
      );
    }
    place = add(
      hip,
      clampedToMaxSize(
        sub(place, hip),
        f32(foot.floorNear ** 3 + legLength * 0.75)
      )
    );
    if (foot.floorNear > 1e-4) {
      const landing = f32(
        clamp01(safeDivide(body.landingTime, f32(legs.maxLandingTime)))
      );
      place = lerp(place, target, f32(landing * landing));
    }
    const slow = f32(f32(legs.maxFootSpeed) * 0.25);
    const speed = mix(slow, legs.maxFootSpeed, clamp01(foot.floorNear) ** 3);
    place = add(now, clampedToMaxSize(sub(place, now), f32(speed * dt)));

    const rotation = qInterpConstantTo(
      foot.now.Rotation,
      foot.target.Rotation,
      dt,
      2
    );
    foot.now = { ...foot.now, Rotation: rotation, Translation: place };
    foot.thighYaw = f32(
      interpTo(foot.thighYaw, (quatRotator(rotation) as Rotator).yaw, dt, 2)
    );
  }

  /** How far the foot is out of the inner cone, against the outer: 0 to
   * 1. */
  private stretch(
    now: Vec3,
    target: Vec3,
    hip: Vec3,
    axis: Vec3,
    dashing: boolean
  ): number {
    const of = f32(this.body.legLength * (dashing ? f32(DASH_CONE) : 1));
    const cone = (c: typeof INNER) => ({
      origin: hip,
      axis,
      nearRadius: f32(c.nearRadius * of),
      farRadius: f32(c.farRadius * of),
      near: f32(c.near * of),
      far: f32(c.far * of),
    });
    const beyond = addScaled(
      now,
      safeNormal(sub(now, target)),
      this.body.legLength
    );
    const outer = clampToCone(beyond, cone(OUTER));
    const inner = clampToCone(beyond, cone(INNER));
    if (!(sizeSquared(sub(target, inner)) < sizeSquared(sub(target, now))))
      return 0;
    return f32(
      clamp01(safeDivide(size(sub(inner, now)), size(sub(inner, outer))))
    );
  }

  /** The spring, in the world, so the foot trails the body; the jets shake
   * it and the floor stops it. Returns the place in the mesh's space. */
  private swingInWorld(
    foot: Foot,
    sinceJets: number,
    spring: { stiffness: number; damping: number }
  ): Vec3 {
    const { body } = this;
    const { legs } = body.settings;
    const power = f32(legs.jetPower);
    const goal = body.toWorld(foot.target.Translation);
    const hip = body.toWorld(body.hip(foot));
    let place = transformPosition(body.previousMesh, foot.now.Translation);
    for (
      let left = Math.min(body.input.dt, 1);
      left > 1e-4;
      left -= SPRING_STEP
    ) {
      const dt = Math.min(left, SPRING_STEP);
      place = vectorSpringInterp(
        place,
        goal,
        foot.spring,
        spring.stiffness,
        spring.damping,
        dt,
        1,
        1
      );
      if (sinceJets < legs.jetBurstTime) {
        const fade = 1 - clamp01(safeDivide(sinceJets, legs.jetBurstTime));
        place = addScaled(
          place,
          safeNormal(body.deceleration),
          -power * fade * fade * body.random() * 0.5 * dt
        );
      }
      if (body.jets) place = addScaled(place, UP, body.random() * dt * power);
      const hit = body.traceWorld(hip, place);
      if (hit)
        place = addScaled(hit.impactPoint, hit.impactNormal, body.footHeight);
    }
    return body.toMesh(place);
  }
}
