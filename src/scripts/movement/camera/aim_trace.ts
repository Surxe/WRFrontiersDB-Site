/**
 * The crosshair's aim point, `AimTarget` (`TargetComponentState`,
 * ASCharacter+0x1540), as the player's own robot computes it every frame
 * (`0x145682b70`, `STargetComponent::CalculateTarget` `0x14567c710`;
 * findings/aim-point-and-camera.md, "The player's trace" and "The trace,
 * settled"):
 *
 * 1. The camera's view: its location and forward (spring_arm.ts).
 * 2. The start depth: the view point projected on the view ray,
 *    `t = (point - camera) . forward` (the perpendicular part's factor,
 *    +0x110, is 0). The trace starts where the ray passes the robot, so
 *    geometry between the camera and the robot is skipped.
 * 3. A line trace from there to 200000 cm along the view.
 * 4. A hit gives its ImpactPoint; a miss gives the end point.
 *
 * The dash then aims along `AimTarget - capsule`
 * (rules/abilities/dash_direction.ts).
 *
 * Not ported, known gaps (camera/known_gaps.ts): convergence on a focused
 * enemy (no focus actors in the MVP), the artillery camera's longer trace,
 * the optional extra rotation, the trace channel (the collision world is
 * what a robot's capsule blocks on).
 */
import type { CollisionWorld } from '../collision/world';
import { addScaled, dot, sub, type Vec3 } from '../math/vec';

/** The trace's length from the camera, cm (2 km). */
export const AIM_TRACE_LENGTH = 200000;
/** InitialTargetDistance: before the first trace the point is the capsule
 * plus its forward times this, cm. */
export const INITIAL_TARGET_DISTANCE = 20000;

export interface AimTrace {
  /** AimTarget. */
  point: Vec3;
  /** The trace hit something (else the point is the trace's end). */
  hit: boolean;
  start: Vec3;
  end: Vec3;
}

/**
 * Trace from the depth of `viewPoint` (the robot) along the camera's view.
 * The game's view point comes from the controller (vtable +0x6d8); the
 * simulator uses the capsule's centre (a known gap).
 */
export function traceAim(
  collision: CollisionWorld,
  cameraLocation: Vec3,
  forward: Vec3,
  viewPoint: Vec3
): AimTrace {
  const depth = dot(sub(viewPoint, cameraLocation), forward);
  const start = addScaled(cameraLocation, forward, depth);
  const end = addScaled(cameraLocation, forward, AIM_TRACE_LENGTH);
  const hit = collision.lineTrace(start, end);
  return { point: hit ? hit.impactPoint : end, hit: hit !== null, start, end };
}
