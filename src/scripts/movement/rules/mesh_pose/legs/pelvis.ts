/**
 * The pelvis offset (`0x145390390`): its path over the step, the standing
 * spring, and the lean from the standing foot. The other four factors of
 * the product are none here: the sway (the whole mesh has it), one that
 * nothing writes, and two that only hits on the robot move.
 */
import { newVectorSpringState, vectorSpringInterp } from '../../../math/spring';
import { quatNormalize, quatScale, rotatorQuat } from '../../../math/quat';
import {
  IDENTITY_TRANSFORM,
  normalizeRotation,
  quatSlerp,
  transform,
  transformMul,
  type Transform,
} from '../../../math/transform';
import { lerp, mul, scale, vec, ZERO, type Vec3 } from '../../../math/vec';
import type { VectorCurve } from '../../../data/anim_reader';
import { swayTilt } from '../tilt';
import type { LegBody } from './body';
import { footSide } from './foot';
import {
  blendTransform,
  evalVectorCurve,
  halfWave,
  tInterpTo,
} from './leg_math';
import { SPRING_STEP } from './sway';

/** Back to none outside walking, speed. */
const SETTLE_SPEED = 4;

/** A spring on the pelvis that leans it as far as it moves it
 * (`0x14538f1f0`, `0x1453878b0`). */
class PelvisSpring {
  offset: Transform = IDENTITY_TRANSFORM;
  private state = newVectorSpringState();

  reset(): void {
    this.offset = IDENTITY_TRANSFORM;
    this.state = newVectorSpringState();
  }

  update(
    target: Vec3,
    stiffness: number,
    damping: number,
    total: number,
    pelvisRest: Vec3,
    turn: number
  ): void {
    let at = this.offset.Translation;
    for (let left = Math.min(total, 1); left > 1e-4; left -= SPRING_STEP)
      at = vectorSpringInterp(
        at,
        target,
        this.state,
        stiffness,
        damping,
        Math.min(left, SPRING_STEP),
        1,
        1
      );
    const { pitch, roll } = swayTilt(at, pelvisRest, { x: 1, y: 1 });
    this.offset = transform(
      rotatorQuat({ pitch: pitch * turn, yaw: 0, roll: roll * turn }),
      at
    );
  }
}

export class LegPelvis {
  private path: Transform = IDENTITY_TRANSFORM;
  private readonly fromStance = new PelvisSpring();
  private readonly fromFeet = new PelvisSpring();

  constructor(private readonly body: LegBody) {}

  reset(): void {
    this.path = IDENTITY_TRANSFORM;
    this.fromStance.reset();
    this.fromFeet.reset();
    this.body.pelvis = IDENTITY_TRANSFORM;
  }

  /** `0x1453c5010`: the path over the step; gone outside walking. */
  updatePath(): void {
    const { body } = this;
    if (body.mode !== 'walk') {
      this.path = tInterpTo(
        this.path,
        IDENTITY_TRANSFORM,
        body.input.dt,
        SETTLE_SPEED
      );
      return;
    }
    const s = body.settings.legs;
    const { phase } = body.step;
    const { running, walkingSmooth, flyAlpha } = body.ratios;
    // The curves are the right foot's step; the left mirrors them.
    const side = footSide(body.stepping);
    const at = (curve: VectorCurve, by: number): Vec3 =>
      scale(evalVectorCurve(curve, phase), by);
    const turn = (curve: VectorCurve, by: number) => {
      const c = at(curve, by);
      return rotatorQuat({ pitch: c.y, yaw: c.z * side, roll: c.x * side });
    };
    const straight = 1 - body.sideways * body.sideways * 0.5;
    const place = lerp(
      at(s.walkingPelvisPath, s.pelvisPathScale * walkingSmooth),
      at(s.runningPelvisPath, s.pelvisPathScale),
      running
    );
    const rotation = quatSlerp(
      turn(s.walkingPelvisTurn, s.pelvisTurnScale * walkingSmooth),
      turn(s.runningPelvisTurn, s.pelvisTurnScale),
      running
    );
    this.path = blendTransform(
      transform(
        quatScale(rotation, straight),
        mul(scale(place, straight), vec(1, side, 1))
      ),
      IDENTITY_TRANSFORM,
      flyAlpha
    );
  }

  /** Virtual 154 (`0x1453c2080`): toward the standing foot at mid-step. */
  updateFromFeet(): void {
    const { body } = this;
    const { absolute, running, flyAlpha } = body.ratios;
    const s = body.settings.legs;
    const floorUp = Math.abs(body.input.floorNormal.z);
    const weight =
      halfWave(body.step.phase) *
      absolute *
      0.25 *
      (1 - running) *
      floorUp *
      floorUp *
      s.fromFeetScale *
      (1 - flyAlpha);
    this.fromFeet.update(
      scale(body.standing.now.Translation, weight),
      s.fromFeetSpring[0],
      s.fromFeetSpring[1],
      body.input.dt,
      body.pelvisRest,
      s.fromFeetScale
    );
  }

  /** `0x1453bec40`: the standing spring, toward `target`. */
  updateStance(target: Vec3 = ZERO): void {
    const { stiffness, damping } = this.body.settings.walking;
    this.fromStance.update(
      target,
      stiffness[2],
      damping[2],
      this.body.input.dt,
      this.body.pelvisRest,
      1
    );
  }

  compose(): void {
    const t = transformMul(
      transformMul(normalize(this.path), this.fromStance.offset),
      this.fromFeet.offset
    );
    this.body.pelvis = normalizeRotation(t);
  }
}

const normalize = (t: Transform): Transform => ({
  ...t,
  Rotation: quatNormalize(t.Rotation),
});
