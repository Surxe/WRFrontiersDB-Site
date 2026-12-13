/**
 * What the rigs are given (`0x1453a6de0`, per foot `0x145379a70`;
 * findings/leg-stepping-2026-12-12.md section 2).
 */
import { fInterpTo } from '../../../math/spring';
import { quatRotateVector } from '../../../math/quat';
import { IDENTITY_TRANSFORM } from '../../../math/transform';
import {
  add,
  clampedToMaxSize,
  dot,
  f32,
  isNearlyZero,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../../math/vec';
import type { AnimProperties, AnimTransform } from '../anim_properties';
import type { LegBody } from './body';
import { footSide, type Foot } from './foot';
import { clamp, mix, qInterpConstantTo, RAD_TO_DEG } from './leg_math';

/** The rigs' spread is the native one times this. */
const SPREAD_SCALE = 500;

/** The jolt of the last footfall (`+0x2970`, `+0x2978`). */
export interface Jolt {
  spread: number;
  direction: Vec3;
  phase: number;
}

export class LegOutput {
  private left: AnimTransform = IDENTITY_TRANSFORM;
  private right: AnimTransform = IDENTITY_TRANSFORM;
  private stepPhase = 0;

  constructor(private readonly body: LegBody) {}

  reset(): void {
    this.left = IDENTITY_TRANSFORM;
    this.right = IDENTITY_TRANSFORM;
    this.stepPhase = 0;
  }

  write(jolt: Jolt, walkingSpread: number): AnimProperties {
    const { body } = this;
    const { ratios, step } = body;
    const { dt, velocity } = body.input;
    this.left = this.foot(body.left, this.left);
    this.right = this.foot(body.right, this.right);
    this.stepPhase =
      body.mode === 'stand'
        ? fInterpTo(this.stepPhase, step.phase, dt, 3)
        : step.phase;
    const forward = quatRotateVector(body.mesh.Rotation, vec(1, 0, 0));
    return {
      bIsInitialized: true,
      bStepRight: step.right,
      Mass: 500,
      ImpactPhase: jolt.phase,
      ImpactPower: 0,
      StepPhase: this.stepPhase,
      SpeedRatio: ratios.walkingSmooth,
      Spread: f32((jolt.spread + (body.jets ? 1 : 0)) * SPREAD_SCALE),
      WalkingSpread: f32((jolt.spread + walkingSpread) * SPREAD_SCALE),
      FlyStateBlendAlpha: ratios.flyAlpha,
      RunningRatio: ratios.running,
      ImpactDirection: jolt.direction,
      // The torso's turn against the legs and the aim are not simulated
      // here: known gap.
      AimTarget: ZERO,
      TowerRotation: { pitch: 0, yaw: 0, roll: 0 },
      Velocity: velocity,
      MeshToFloorAngle:
        body.mode === 'air'
          ? 0
          : f32(
              Math.acos(
                clamp(dot(body.input.floorImpactNormal, forward), -1, 1)
              ) *
                RAD_TO_DEG -
                90
            ),
      PelvisOffset: body.pelvis,
      Foot_L: this.left,
      ThighYaw_L: body.left.thighYaw,
      Foot_R: this.right,
      ThighYaw_R: body.right.thighYaw,
      Foot_L_Back: IDENTITY_TRANSFORM,
      ThighYaw_L_Back: 0,
      Foot_R_Back: IDENTITY_TRANSFORM,
      ThighYaw_R_Back: 0,
    };
  }

  /** The offset from the reference pose, no faster than a foot moves. */
  private foot(foot: Foot, last: AnimTransform): AnimTransform {
    const { body } = this;
    const { dt } = body.input;
    const ref = foot.ref.Translation;
    // Both feet are measured from the same Y, the left foot's.
    const restY = f32(Math.abs(body.left.ref.Translation.y));
    const offset = sub(
      foot.now.Translation,
      vec(ref.x, restY * footSide(foot), ref.z)
    );
    const next: AnimTransform = {
      Rotation: foot.now.Rotation,
      Translation: offset,
      Scale3D: foot.now.Scale3D,
    };
    if (isNearlyZero(last.Translation)) return next;
    const fastest = f32(body.settings.legs.maxFootSpeed);
    const speed = mix(f32(fastest * 0.25), fastest, body.ratios.absolute);
    return {
      ...next,
      Rotation: qInterpConstantTo(last.Rotation, next.Rotation, dt, 10),
      Translation: add(
        last.Translation,
        clampedToMaxSize(sub(offset, last.Translation), f32(speed * dt))
      ),
    };
  }
}
