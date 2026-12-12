/**
 * Hand-set input for a leg rig, until the game's stepping is ported: a
 * robot standing still, each foot moved from its place in the reference
 * pose by a given offset. What the game would send is
 * `FSChassisAnimProperties` (anim_properties.ts).
 */
import { IDENTITY_TRANSFORM } from '../../../math/transform';
import { ZERO, type Vec3 } from '../../../math/vec';
import type { AnimProperties, AnimTransform } from '../anim_properties';
import type { LegRig } from './leg_rig';

export interface FootOffsets {
  left: Vec3;
  right: Vec3;
}

export function standingProperties(
  rig: LegRig,
  feet: { leftFoot: string; rightFoot: string },
  offsets: FootOffsets = { left: ZERO, right: ZERO }
): AnimProperties {
  const foot = (bone: string, offset: Vec3): AnimTransform => {
    const rest = rig.restBone(bone);
    if (!rest) throw new Error(`the model has no foot bone ${bone}`);
    return {
      Rotation: rest.Rotation,
      Translation: offset,
      Scale3D: rest.Scale3D,
    };
  };
  return {
    bIsInitialized: true,
    bStepRight: false,
    Mass: 500,
    ImpactPhase: 0,
    ImpactPower: 0,
    StepPhase: 0,
    SpeedRatio: 0,
    Spread: 0,
    WalkingSpread: 0,
    FlyStateBlendAlpha: 0,
    RunningRatio: 0,
    ImpactDirection: ZERO,
    AimTarget: ZERO,
    Velocity: ZERO,
    TowerRotation: { pitch: 0, yaw: 0, roll: 0 },
    MeshToFloorAngle: 0,
    PelvisOffset: IDENTITY_TRANSFORM,
    Foot_L: foot(feet.leftFoot, offsets.left),
    ThighYaw_L: 0,
    Foot_R: foot(feet.rightFoot, offsets.right),
    ThighYaw_R: 0,
    Foot_L_Back: IDENTITY_TRANSFORM,
    ThighYaw_L_Back: 0,
    Foot_R_Back: IDENTITY_TRANSFORM,
    ThighYaw_R_Back: 0,
  };
}
