/**
 * The animation's own pelvis sway (`0x1453c37d0`, stepped by `0x14537e4d0`)
 * and the surface the robot moves along. The pelvis offset leaves the sway
 * out (the whole mesh already has it: pelvis_sway.ts), but the feet read
 * it: their reach, the swing's roll, and how the legs hang in the air.
 *
 * Not ported: leaning away from a wall ahead (`0x1453cce30`).
 */
import { evalCurve } from '../../../data/rich_curve';
import {
  quatMul,
  quatNormalize,
  quatRotateVector,
  quatRotator,
  quatUnrotateVector,
  rotatorQuat,
} from '../../../math/quat';
import { quatSlerp, transform } from '../../../math/transform';
import {
  fInterpTo,
  floatSpringInterp,
  newFloatSpringState,
  vInterpTo,
} from '../../../math/spring';
import { rotatorRotateVector } from '../../../math/ue_rotation';
import {
  add,
  addScaled,
  clampedToMaxSize,
  cross,
  f32,
  isNearlyZero,
  lerp,
  neg,
  safeNormal,
  safeNormal2D,
  sub,
  UP,
  vec,
  ZERO,
  type Vec3,
} from '../../../math/vec';
import { SWAY } from '../pelvis_sway';
import { swayTilt } from '../tilt';
import type { LegBody } from './body';
import { clamp, clamp01, limitToCone, mix, RAD_TO_DEG } from './leg_math';

/** Down when coasting; down when moving sideways (`0x1453c37d0`), cm. */
const COASTING_DOWN = 25;
const SIDEWAYS_DOWN = 50;
/** The springs' longest step, s. */
export const SPRING_STEP = f32(1 / 60);

const axes = (v: Vec3): [number, number, number] => [v.x, v.y, v.z];

export class LegSway {
  /** `+0x2fc8`: where the springs have the mesh, world. */
  private place: Vec3 = ZERO;
  private springs = [0, 1, 2].map(newFloatSpringState);
  /** `+0x3010`. */
  private along: Vec3 = UP;
  /** `+0x2f64`. */
  private drag = 0;

  constructor(private readonly body: LegBody) {}

  reset(): void {
    this.place = this.body.mesh.Translation;
    this.springs = [0, 1, 2].map(newFloatSpringState);
    this.along = UP;
    this.drag = 0;
    this.body.surface = UP;
  }

  /** `drift`: how much the feet slide (drift.ts); `forcedTurn`: its
   * smoothed ratio. */
  update(drift: number, forcedTurn: number): void {
    const { body } = this;
    const { settings, ratios, mesh, pelvisRest } = body;
    const { dt } = body.input;
    const fly = ratios.flyAlpha;
    this.updateSurface(dt, fly);

    // The slope tilts the pelvis about the mesh root by the curves; in the
    // air by the surface itself.
    const { pitch, roll } = body.onSurface(body.surface, 0);
    const level = rotatorQuat({ pitch: -pitch, yaw: 0, roll: -roll });
    const seen = quatRotator(
      quatMul(
        [
          -mesh.Rotation[0],
          -mesh.Rotation[1],
          -mesh.Rotation[2],
          mesh.Rotation[3],
        ],
        level
      )
    );
    const curved = rotatorQuat({
      pitch: evalCurve(settings.surfacePitchCurve, f32(seen.pitch)),
      yaw: seen.yaw,
      roll: evalCurve(settings.surfaceRollCurve, f32(seen.roll)),
    });
    const lean = quatRotator(
      quatSlerp(quatMul(mesh.Rotation, curved), level, Math.sqrt(fly))
    );
    let target = add(
      mesh.Translation,
      quatRotateVector(
        mesh.Rotation,
        sub(rotatorRotateVector(lean, pelvisRest), pelvisRest)
      )
    );
    target = addScaled(
      target,
      safeNormal2D(body.realVelocity),
      -SWAY.forcedTurnBack * forcedTurn
    );
    const floorUp = f32(body.input.floorImpactNormal.z);
    this.drag = fInterpTo(
      this.drag,
      f32(floorUp ** 3 * this.dragTarget(drift)),
      dt,
      SWAY.interpSpeed
    );
    target = vec(
      target.x,
      target.y,
      target.z - SWAY.forcedTurnDown * forcedTurn + this.drag
    );
    this.spring(target, Math.min(dt, 1));
    this.offset(forcedTurn);
  }

  /** The surface moved along: perpendicular to the real velocity, level
   * across; in the air the mesh's own up axis. */
  private updateSurface(dt: number, fly: number): void {
    const { body } = this;
    const up = quatRotateVector(body.mesh.Rotation, UP);
    const forward = isNearlyZero(body.realVelocity)
      ? quatRotateVector(body.mesh.Rotation, vec(1, 0, 0))
      : body.realVelocity;
    const f = safeNormal(forward);
    const across = safeNormal(cross(f, up));
    const normal = neg(safeNormal(cross(f, across)));
    this.along = safeNormal(
      add(this.along, clampedToMaxSize(sub(normal, this.along), dt))
    );
    body.surface = vInterpTo(
      body.surface,
      limitToCone(lerp(this.along, up, fly), up, SWAY.surfaceLimitDeg),
      dt,
      SWAY.upInterpSpeed
    );
  }

  /** The lower foot pulls the pelvis down, walking. */
  private dragTarget(drift: number): number {
    const { body } = this;
    if (!body.input.walking) return 0;
    const limit = f32(body.settings.dragDownToFootsClamp);
    const below = (['stepping', 'standing'] as const).map(
      (which) => body[which].now.Translation.z - body[which].ref.Translation.z
    );
    let drag = clamp(Math.min(below[0], below[1], 0), -limit, limit);
    if (!body.hasInput && body.mode === 'walk' && body.ratios.absolute >= 0.25)
      drag -= COASTING_DOWN;
    return (
      drag -
      Math.max(
        drift * body.settings.legs.drift.pelvisDown,
        body.sideways * SIDEWAYS_DOWN
      )
    );
  }

  private spring(target: Vec3, total: number): void {
    const { settings, ratios, mesh } = this.body;
    const { walking, flying } = settings;
    const fly = ratios.flyAlpha;
    const range = f32(settings.minMaxPelvisOffset);
    const blend = (a: readonly number[], b: readonly number[]) =>
      a.map((v, i) => mix(v, b[i], fly));
    const stiffness = blend(walking.stiffness, flying.stiffness);
    const damping = blend(walking.damping, flying.damping);
    const mass = blend(walking.mass, flying.mass);
    const here = axes(mesh.Translation);
    const goal = axes(target);
    const place = axes(this.place);
    // `StepSwaySpring` (`0x14537e4d0`): sub-steps of at most 1/60 s over
    // the update, then once more over the whole update (`0x1453c4afe`).
    const step = (dt: number): void => {
      const apart = place.map((p, i) => Math.abs(p - here[i]));
      for (let i = 0; i < 3; i++) {
        const start = f32(range * f32(SWAY.clampStart));
        if (apart[i] >= start) {
          const near =
            clamp01((apart[i] - start) / f32(range * f32(SWAY.clampWidth))) **
            2;
          stiffness[i] = mix(stiffness[i], SWAY.idleStiffness[i], near);
          damping[i] = mix(damping[i], 1, near);
        }
        place[i] = floatSpringInterp(
          place[i],
          goal[i],
          this.springs[i],
          stiffness[i],
          damping[i],
          dt,
          mass[i],
          1
        );
      }
    };
    for (let left = total; left > 1e-4; left -= SPRING_STEP)
      step(Math.min(left, SPRING_STEP));
    step(total);
    this.place = vec(place[0], place[1], place[2]);
  }

  private offset(forcedTurn: number): void {
    const { body } = this;
    const { settings, ratios } = body;
    const lag = quatUnrotateVector(
      body.mesh.Rotation,
      sub(this.place, body.mesh.Translation)
    );
    const at = vec(
      -lag.x,
      -lag.y,
      lag.z - (Math.abs(lag.x) + Math.abs(lag.y)) * SWAY.zCorrection
    );
    const fly2 = ratios.flyAlpha ** 2;
    const lean = (i: 0 | 1) =>
      mix(settings.walking.lean[i], settings.flying.lean[i], fly2) +
      Math.sqrt(forcedTurn);
    const tilt = swayTilt(at, body.pelvisRest, { x: lean(0), y: lean(1) });
    body.sway = transform(
      quatNormalize(rotatorQuat({ ...tilt, yaw: 0 })),
      clampedToMaxSize(at, SWAY.maxOffset * settings.minMaxPelvisOffset)
    );
  }
}

/** The slope moved along, degrees (`+0x33a0`). */
export const slopeAngle = (direction: Vec3): number =>
  Math.asin(clamp(direction.z, -1, 1)) * RAD_TO_DEG;
