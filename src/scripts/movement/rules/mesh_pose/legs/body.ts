/**
 * What the leg stepping's parts share: the robot's frame, both feet, and
 * the helpers of `USMasterChassisAnimInstance` that read them (virtual
 * functions 142 to 166; findings/leg-live-2026-12-12.md section 8).
 *
 * Display only: nothing in the movement reads it.
 */
import type { ChassisAnimSettings } from '../../../data/chassis_anim';
import type { VectorCurve } from '../../../data/anim_reader';
import type { CollisionWorld, QueryHit } from '../../../collision/world';
import { evalCurve } from '../../../data/rich_curve';
import {
  quatRotateVector,
  quatRotator,
  quatScale,
  quatUnrotateVector,
  rotatorQuat,
  type Quat,
  type QuatIn,
} from '../../../math/quat';
import {
  IDENTITY_TRANSFORM,
  inverseTransformPosition,
  transformPosition,
  transformRelative,
  normalizeRotation,
  type Transform,
} from '../../../math/transform';
import { rotatorRotateVector, type Rotator } from '../../../math/ue_rotation';
import {
  add,
  clampedToMaxSize,
  f32,
  isNearlyZero,
  lerp,
  mul,
  scale,
  sub,
  UP,
  vec,
  ZERO,
  type Vec3,
} from '../../../math/vec';
import type { LegMode, LegRatios } from '../leg_ratios';
import { footSide, type Foot } from './foot';
import {
  clamp,
  clamp01,
  evalVectorCurve,
  halfWave,
  quatBetween,
  RAD_TO_DEG,
} from './leg_math';
import type { LegJumps } from './jumps';

/** The robot this update, as the animation reads it. */
export interface LegInput {
  dt: number;
  /** The mesh component in the world. */
  mesh: Transform;
  /** The capsule's centre, and its right axis. */
  location: Vec3;
  right: Vec3;
  /** The movement component's velocity, and the input it consumed
   * (`+0x11f0`, world). */
  velocity: Vec3;
  moveInput: Vec3;
  /** Walking (else falling). */
  walking: boolean;
  /** The Jump Jet flies (`OnFlyStarted` to `OnFlyEnded`). */
  flying: boolean;
  /** `CurrentFloor`'s Normal and ImpactNormal. */
  floorNormal: Vec3;
  floorImpactNormal: Vec3;
  walkableFloorZ: number;
  /** `0x145590360`: the provider's max walking or falling speed. */
  maxSpeed: number;
  /** The dash's progress, 0 to 1; 0 without one (`+0x2fa8`). */
  dashProgress: number;
  forcedTurn: boolean;
  forcedTurnRatio: number;
  /** `bJustTeleported`. */
  teleported: boolean;
}

/** The pair's step (`+0xaa0` to `+0xacf`). */
export interface Step {
  /** `bStepRight`: the right foot steps, the left stands. */
  right: boolean;
  phase: number;
  /** The mesh's move since the step began, and its length. */
  travel: Vec3;
  travelled: number;
  /** An idle step's time, s. */
  time: number;
}

const D2 = (v: Vec3): Vec3 => vec(v.x, v.y, 0);

export class LegBody {
  mode: LegMode = 'stand';
  mesh: Transform = IDENTITY_TRANSFORM;
  previousMesh: Transform = IDENTITY_TRANSFORM;
  readonly step: Step = {
    right: false,
    phase: 0,
    travel: ZERO,
    travelled: 0,
    time: 0,
  };
  /** Directions in the mesh's space: the capsule's real move, the movement
   * component's velocity, and the input (not normalized). */
  realDirection: Vec3 = ZERO;
  velocityDirection: Vec3 = ZERO;
  moveInput: Vec3 = ZERO;
  /** World: the real velocity, and its change (minus the acceleration). */
  realVelocity: Vec3 = ZERO;
  deceleration: Vec3 = ZERO;
  /** The component's velocity in the mesh's space. */
  velocity: Vec3 = ZERO;
  /** `+0x2f8c`: how sideways the robot moves, 0 to 1, smoothed. */
  sideways = 0;
  /** `+0x33a0`: the slope moved along, degrees, smoothed. */
  slope = 0;
  /** `+0x2ff8`: the surface moved along (sway.ts), world. */
  surface: Vec3 = UP;
  /** The pelvis offset of the last update, and the instance's sway. */
  pelvis: Transform = IDENTITY_TRANSFORM;
  sway: Transform = IDENTITY_TRANSFORM;
  /** `+0x2fa8`: the dash's progress; `+0x2f6c`. */
  dashProgress = 0;
  landingTime = 0;
  /** `+0x2588`: the jets run. */
  jets = false;
  /** `+0x33ac`: this step's length, 0.95 to 1.05 at random. */
  strideVariation = 1;
  input!: LegInput;

  readonly stepLength: number;
  /** `+0x29fc`, 1.3 x the pelvis's height: the length of a leg. */
  readonly legLength: number;
  /** `+0x29f8`: the foot bone's height over the floor. */
  readonly footHeight: number;

  constructor(
    readonly settings: ChassisAnimSettings,
    readonly left: Foot,
    readonly right: Foot,
    /** The pelvis's rest place in the mesh's space. */
    readonly pelvisRest: Vec3,
    readonly ratios: LegRatios,
    readonly jumps: LegJumps,
    readonly collision: CollisionWorld,
    readonly random: () => number
  ) {
    this.stepLength = f32(settings.walkStepLengthMax);
    this.legLength = f32(pelvisRest.z * f32(1.3));
    this.footHeight = f32(left.ref.Translation.z);
  }

  /** Virtual 143 and 144: the foot that steps, and the one that stands. */
  get stepping(): Foot {
    return this.step.right ? this.right : this.left;
  }
  get standing(): Foot {
    return this.step.right ? this.left : this.right;
  }

  get hasInput(): boolean {
    return !isNearlyZero(this.moveInput);
  }

  toMesh(p: Vec3): Vec3 {
    return inverseTransformPosition(this.mesh, p);
  }
  toWorld(p: Vec3): Vec3 {
    return transformPosition(this.mesh, p);
  }
  /** A world transform in the mesh's space. */
  relative(t: Transform): Transform {
    return normalizeRotation(transformRelative(t, this.mesh));
  }
  private toMeshDirection(v: Vec3): Vec3 {
    return quatUnrotateVector(this.mesh.Rotation, v);
  }

  /** `0x1453ac690`: the phase only grows, unless forced. Without input a
   * slow robot begins no step. */
  setPhase(phase: number, force = false): void {
    const { step } = this;
    if (
      this.mode === 'walk' &&
      !this.hasInput &&
      step.phase === 0 &&
      this.ratios.walking < 0.5
    )
      return;
    if (phase > step.phase || force) step.phase = f32(phase);
  }

  /** `0x1453aa600`: `v` turned as the floor moved along is turned from the
   * mesh. The game compares the mesh's up axis in the world with the floor
   * in the mesh's space. */
  alignToFloor(v: Vec3): Vec3 {
    const up = quatRotateVector(this.mesh.Rotation, UP);
    return quatRotateVector(
      quatBetween(up, this.toMeshDirection(this.surface)),
      v
    );
  }

  /** `0x14539b500`: a foot flat on a surface with this normal (world). */
  onSurface(normal: Vec3, yaw: number): Rotator {
    const n = this.toMeshDirection(normal);
    return {
      pitch: -f32(Math.atan2(n.x, n.z) * RAD_TO_DEG),
      yaw: f32(yaw),
      roll: f32(Math.atan2(n.y, n.z) * RAD_TO_DEG),
    };
  }

  /** Virtual 147 (`0x145394510`): where the leg hangs from: the foot's
   * reference place at the height of the pelvis, moved with it. */
  hip(foot: Foot): Vec3 {
    const { Rotation, Translation } = this.pelvis;
    const turnedRef = rotatorRotateVector(
      quatRotator(Rotation),
      D2(foot.ref.Translation)
    );
    return add(add(this.pelvisRest, Translation), turnedRef);
  }

  /** Virtual 157 (`0x14538e060`): a foot's height, limited by the
   * pelvis's. */
  limitHeight(z: number): number {
    const rest = this.pelvisRest.z;
    const offset = this.pelvis.Translation.z;
    return Math.max(Math.min(f32(z), (rest + offset) * 0.45), offset - rest);
  }

  /** Virtual 166 (`0x14538e440`): within `reach` step lengths of `origin`,
   * on the level. */
  limitReach(p: Vec3, origin: Vec3, reach: number, withSway = false): Vec3 {
    const sway = withSway
      ? scale(D2(this.sway.Translation), this.ratios.absolute)
      : ZERO;
    const centre = add(D2(origin), sway);
    const d = clampedToMaxSize(
      sub(D2(p), centre),
      f32(f32(reach) * this.stepLength)
    );
    return vec(centre.x + d.x, centre.y + d.y, p.z);
  }

  /** Virtual 158: both limits. */
  limitPlace(p: Vec3, origin: Vec3, reach: number, withSway: boolean): Vec3 {
    const held = vec(p.x, p.y, this.limitHeight(p.z));
    return this.limitReach(held, origin, reach, withSway);
  }

  /** Virtual 160 (`0x14538df50`): a foot's Y, kept on its own side.
   * `inner` scales the reference Y, `outer` the step length. */
  limitSide(
    y: number,
    foot: Foot,
    inner: number,
    outer: number,
    withPelvis = true
  ): number {
    const pelvis = withPelvis ? this.pelvis.Translation.y : 0;
    const ref = this.alignToFloor(foot.ref.Translation).y * inner;
    const near = ref - pelvis;
    const far = this.stepLength * outer;
    if (footSide(foot) > 0)
      return Math.max(Math.max(near, ref), Math.min(y, far));
    return Math.max(Math.min(y, near), Math.min(ref, -far));
  }

  /** Virtual 162: a foot turns outward up to 150 degrees, inward up to
   * 10. */
  limitYaw(yaw: number, right: boolean): number {
    return right ? clamp(yaw, -10, 150) : clamp(yaw, -150, 10);
  }

  /** `0x1453941f0`: a foot's extra path over the step. */
  footPath(foot: Foot, curve: VectorCurve, phase: number): Vec3 {
    const c = evalVectorCurve(curve, phase);
    const path = this.alignToFloor(
      mul(
        c,
        vec(
          this.stepLength,
          this.stepLength * footSide(foot),
          this.settings.legs.stepHeight
        )
      )
    );
    return scale(path, this.ratios.walking);
  }

  /** `0x1453aa470`: the path of a swinging foot turned with the sway's
   * roll about the pelvis, most at mid-step. */
  swing(p: Vec3): Vec3 {
    const centre = add(this.pelvisRest, this.pelvis.Translation);
    const roll = quatRotator(this.sway.Rotation).roll;
    const q = add(
      centre,
      rotatorRotateVector({ pitch: 0, yaw: 0, roll }, sub(p, centre))
    );
    const z =
      Math.abs(this.ratios.flyAlpha) > 1e-8
        ? Math.max(Math.min(q.z, this.pelvisRest.z), p.z)
        : q.z;
    const weight =
      (1 - halfWave(this.input.forcedTurnRatio)) * halfWave(this.step.phase);
    return lerp(p, vec(q.x, q.y, z), f32(weight));
  }

  /** A sphere on the `Walking` profile, between two points of the mesh's
   * space. */
  trace(from: Vec3, to: Vec3): QueryHit | null {
    return this.traceWorld(this.toWorld(from), this.toWorld(to));
  }
  traceWorld(from: Vec3, to: Vec3): QueryHit | null {
    const radius = f32(this.settings.legs.traceRadius);
    return this.collision.sweepCapsule(
      from,
      to,
      { radius, halfHeight: radius },
      { channel: 'walking' }
    );
  }

  /** `0x1453b29d0`: the floor under `p` (mesh's space), from the pelvis's
   * height down; from `p` itself with `fromPoint`. Null when there is none
   * or it is too steep. The axis leans by the pelvis's turn: the game halves
   * the quaternion and does not normalize it. */
  floor(
    p: Vec3,
    { fromPoint = false, withPelvis = true } = {}
  ): QueryHit | null {
    const height = vec(0, 0, f32(this.footHeight + this.pelvisRest.z));
    const axis = withPelvis
      ? quatRotateVector(quatScale(this.pelvis.Rotation, 0.5), height)
      : height;
    const hit = this.trace(
      fromPoint ? p : add(p, axis),
      sub(p, scale(axis, 2))
    );
    const walkable =
      hit !== null &&
      !hit.startPenetrating &&
      hit.impactNormal.z >= 1e-4 &&
      hit.impactNormal.z >= this.input.walkableFloorZ;
    return walkable ? hit : null;
  }

  /** The foot bone's height (mesh's space) on a floor hit. */
  heightOn(hit: QueryHit): number {
    return (
      this.toMesh(hit.impactPoint).z + this.footHeight * hit.impactNormal.z
    );
  }

  /** Virtual 152 (`0x145395ad0`): the step's length, of the step length. */
  get strideScale(): number {
    const s = this.settings.legs;
    const r = this.ratios;
    const running = evalCurve(
      s.runningDistance,
      f32(r.runningExcess + r.running)
    );
    const walking = evalCurve(s.walkingDistance, r.walking);
    const slope = evalCurve(s.surfaceStepLength, this.slope);
    const jump = clamp01(this.jumps.progress - 2 * this.jumps.liftOffRatio);
    return f32(
      (1 - jump) *
        slope *
        ((s.runningDistanceMultiplier * 2.4 - 1) * running + 1) *
        walking *
        (this.sideways * this.sideways * 0.5 + 1)
    );
  }

  /** The foot's rotation as a rotator, and back. */
  static rotator = (q: QuatIn): Rotator => quatRotator(q);
  static quat = (r: Rotator): Quat => rotatorQuat(r);
}
