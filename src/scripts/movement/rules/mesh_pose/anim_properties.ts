/**
 * `FSChassisAnimProperties` (0x2b0 bytes, at `+0xa00` of
 * `USMasterChassisAnimInstance`): what the game's native stepping hands to
 * a chassis's Control Rig each frame. The stepping writes it; the rig only
 * reads it. Field names are the game's, since the rigs name them.
 *
 * Transforms are in the mesh component's axes, cm
 * (findings/leg-stepping-2026-12-12.md section 2):
 * - a foot's rotation and scale are the foot bone's own in component
 *   space; its translation is the offset from the bone's reference pose;
 * - `PelvisOffset` is an offset from the pelvis's rest (identity: none).
 */
import type { Quat } from '../../math/quat';
import type { Vec3 } from '../../math/vec';
import type { Rotator } from '../../math/ue_rotation';

/** An FTransform, with the rigs' sub-field names. */
export interface AnimTransform {
  Rotation: Quat;
  Translation: Vec3;
  Scale3D: Vec3;
}

export interface AnimProperties {
  bIsInitialized: boolean;
  bStepRight: boolean;
  /** Always 500 (`0x1453a6de0`). */
  Mass: number;
  ImpactPhase: number;
  /** Always 0 (`0x1453a6de0`). */
  ImpactPower: number;
  StepPhase: number;
  SpeedRatio: number;
  Spread: number;
  WalkingSpread: number;
  FlyStateBlendAlpha: number;
  RunningRatio: number;
  ImpactDirection: Vec3;
  AimTarget: Vec3;
  /** The movement component's, world axes, cm/s. */
  Velocity: Vec3;
  TowerRotation: Rotator;
  MeshToFloorAngle: number;
  PelvisOffset: AnimTransform;
  Foot_L: AnimTransform;
  ThighYaw_L: number;
  Foot_R: AnimTransform;
  ThighYaw_R: number;
  Foot_L_Back: AnimTransform;
  ThighYaw_L_Back: number;
  Foot_R_Back: AnimTransform;
  ThighYaw_R_Back: number;
}
