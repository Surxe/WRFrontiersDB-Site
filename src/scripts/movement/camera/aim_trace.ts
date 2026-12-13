/**
 * The crosshair's aim point, `AimTarget` (`TargetComponentState`,
 * ASCharacter+0x1540), as the player's own robot computes it every frame
 * (`0x145682b70`, `STargetComponent::CalculateTarget` `0x14567c710`;
 * findings/aim-point-and-camera.md, "The player's trace" and "The trace,
 * settled"):
 *
 * 1. The camera's view: its location and forward (spring_arm.ts).
 * 2. The start: with `d = eyes - camera`, `t = d . forward` and `perp` the
 *    rest of `d`, `t + cot(MaxCameraAngleDegrees3P) perp` along the ray
 *    (`0x14568ddf0` sets +0x110; 60 degrees from the SCharacter
 *    constructor). `eyes` is the root plus BaseEyeHeight.
 * 3. A line trace from there to 200000 cm along the view, on the Visibility
 *    channel (`ConvertToCollisionChannel(TraceTypeQuery1)`, simple geometry,
 *    the default response container; findings/aim-trace-boundary-2026-12-10.md):
 *    colliders that ignore Visibility (the Firing Range's boundary, the
 *    InvisibleWall volumes) do not stop it; the export's Visibility-only
 *    colliders do.
 * 4. A hit gives its ImpactPoint; a miss gives the end point.
 * 5. With a focused actor the point moves along start -> point to that
 *    actor's distance from the start (`0x145683be0`,
 *    bConvergeOnFocusTargetDistance).
 *
 * The dash then aims along `AimTarget - capsule`
 * (rules/abilities/dash_direction.ts).
 *
 * Not ported, known gaps (camera/known_gaps.ts): choosing the focused actor
 * (findings/focus-target-2026-12-02.md; none in drive mode), the artillery camera's longer trace,
 * the optional extra rotation, actors in the ignore set beyond the own robot
 * (robots, drones and destructibles are not in the world).
 */
import type { CollisionWorld } from '../collision/world';
import {
  addScaled,
  dot,
  safeNormal,
  size,
  sub,
  vec,
  type Vec3,
} from '../math/vec';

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

/** cot(MaxCameraAngleDegrees3P = 60 degrees). */
const START_FACTOR = 1 / Math.tan(Math.PI / 3);
/** BaseEyeHeight, cm: stock ACharacter's; WRF's value is unread. */
export const BASE_EYE_HEIGHT = 64;

/** Trace along the camera's view for a pawn root at `pawn`. */
export function traceAim(
  collision: CollisionWorld,
  cameraLocation: Vec3,
  forward: Vec3,
  pawn: Vec3,
  /** The focused actor's root location, if any. */
  focus: Vec3 | null = null
): AimTrace {
  const d = sub(vec(pawn.x, pawn.y, pawn.z + BASE_EYE_HEIGHT), cameraLocation);
  const t = dot(d, forward);
  const perp = Math.sqrt(Math.max(0, dot(d, d) - t * t));
  const start = addScaled(cameraLocation, forward, t + START_FACTOR * perp);
  const end = addScaled(cameraLocation, forward, AIM_TRACE_LENGTH);
  const hit = collision.lineTrace(start, end, 'visibility');
  const traced = hit ? hit.impactPoint : end;
  const point = focus
    ? addScaled(start, safeNormal(sub(traced, start)), size(sub(focus, start)))
    : traced;
  return { point, hit: hit !== null, start, end };
}
