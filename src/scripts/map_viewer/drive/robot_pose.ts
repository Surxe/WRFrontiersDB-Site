/**
 * The robot model's placement in drive mode, as plain three.js math (no
 * DOM, no WebGL), so tests check exactly what is drawn: the movement
 * session's mesh pose (movement/rules/mesh_pose/, the game's mesh transform
 * relative to the capsule) as a UE-space matrix, and the chassis's hitbox
 * primitives (robot/model/hitbox.ts, the same ones the robot pages draw
 * and measure) placed with it. Hitboxes follow the mesh, not the capsule.
 */
import { Matrix4, Quaternion, Vector3 } from 'three';
import {
  hitboxPrimitives,
  type HitboxPrimitive,
} from '../../robot/model/hitbox';
import type { MeshTransform } from '../../movement/rules/mesh_pose/mesh_pose';
import type { Vec3 } from '../../movement/math/vec';
import type { ModuleModel } from '../../../types/model';

/** The model root's UE-space world matrix. The quaternion is UE's FQuat:
 * three's rotation of a vector by it is FQuat::RotateVector's. */
export function poseMatrix(pose: MeshTransform, shift?: Vec3): Matrix4 {
  const [x, y, z, w] = pose.rotation;
  const { location: l } = pose;
  return new Matrix4().compose(
    new Vector3(
      l.x + (shift?.x ?? 0),
      l.y + (shift?.y ?? 0),
      l.z + (shift?.z ?? 0)
    ),
    new Quaternion(x, y, z, w),
    new Vector3(1, 1, 1)
  );
}

/** The chassis's hitbox primitives in UE world space for a pose. */
export function poseHitboxes(
  model: ModuleModel,
  pose: MeshTransform
): HitboxPrimitive[] {
  return hitboxPrimitives(model, poseMatrix(pose));
}
