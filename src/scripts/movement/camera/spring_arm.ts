/**
 * Where the third-person camera sits: the torso's spring-arm rig
 * (data/torso_camera.ts) placed the way stock
 * `USpringArmComponent::UpdateDesiredArmLocation` places it, which WRF's
 * override (`0x1454098a0`) keeps (findings/aim-point-and-camera.md, "The
 * spring arm"):
 *
 *   origin  = the pawn root (the capsule's centre; WRF's +0x39c option,
 *             set by default) + TargetOffset (world space);
 *   desired = origin - viewForward * armLength
 *             + FRotationMatrix(view).TransformVector(socketOffset);
 *   camera  = the ProbeSize sphere swept from origin to desired: its
 *             location at the first blocking hit, else desired.
 *
 * The pitch curves enter as `armLength = TargetArmLength +
 * ArmLengthPitchModifier(pitch)` and `socketOffset.Z +=
 * ArmSocketOffsetZPitchModifier(pitch)`, at the view's pitch. That
 * composition is inferred from the names: the curves' caller is unread
 * (a known gap, camera/known_gaps.ts). No camera lag: no asset turns it
 * on and the code was not read.
 *
 * Plain functions, no three.js: drive mode draws what this returns, and
 * the aim trace (aim_trace.ts) starts from it.
 */
import type { Capsule, CollisionWorld } from '../collision/world';
import { evalCurve } from '../data/rich_curve';
import type { CameraRig } from '../data/torso_camera';
import { add, scale, sub, vec, type Vec3 } from '../math/vec';
import { rotatorRotateVector } from '../math/ue_rotation';

/** CameraArm3P's ProbeSize in BP_Character (cm), the sphere the arm sweeps. */
export const PROBE_SIZE = 100;

/** The view the camera looks along: UE degrees, pitch positive up. */
export interface ViewRotation {
  pitch: number;
  yaw: number;
}

export interface CameraPlacement {
  /** Where the camera is (after the probe). */
  location: Vec3;
  /** The unit vector it looks along: the view's forward. */
  forward: Vec3;
  /** The arm's origin (pawn root + TargetOffset). */
  origin: Vec3;
  /** Where the arm puts it without collision. */
  desired: Vec3;
  /** The arm length used (TargetArmLength + the pitch curve). */
  armLength: number;
  /** The socket offset used (its Z plus the pitch curve). */
  socketOffset: Vec3;
  /** The probe stopped the arm short. */
  probeHit: boolean;
}

/** FRotator(pitch, yaw, 0).Vector(). */
export function viewForward({ pitch, yaw }: ViewRotation): Vec3 {
  return rotatorRotateVector({ pitch, yaw, roll: 0 }, vec(1, 0, 0));
}

/** The arm length and socket offset at a view pitch (the inferred
 * composition, see above). */
export function rigAtPitch(
  rig: CameraRig,
  pitch: number
): { armLength: number; socketOffset: Vec3 } {
  const armLength =
    rig.targetArmLength + evalCurve(rig.armLengthPitchModifier, pitch);
  const s = rig.socketOffset;
  return {
    armLength,
    socketOffset: vec(
      s.x,
      s.y,
      s.z + evalCurve(rig.socketOffsetZPitchModifier, pitch)
    ),
  };
}

/**
 * The camera for a pawn root at `pawn` looking along `view`. With a
 * collision world the ProbeSize sphere is swept from the origin to the
 * desired location (UE skips it for a zero arm); without one (tests of the
 * rig alone) the camera is the desired location.
 */
export function placeCamera(
  pawn: Vec3,
  view: ViewRotation,
  rig: CameraRig,
  collision: CollisionWorld | null = null
): CameraPlacement {
  const forward = viewForward(view);
  const { armLength, socketOffset } = rigAtPitch(rig, view.pitch);
  const origin = add(pawn, rig.targetOffset);
  const desired = add(
    sub(origin, scale(forward, armLength)),
    rotatorRotateVector({ ...view, roll: 0 }, socketOffset)
  );
  let location = desired;
  let probeHit = false;
  if (collision && armLength !== 0) {
    // A sphere: a capsule whose half height is its radius.
    const probe: Capsule = { radius: PROBE_SIZE, halfHeight: PROBE_SIZE };
    const hit = collision.sweepCapsule(origin, desired, probe);
    if (hit) {
      location = hit.location;
      probeHit = true;
    }
  }
  return {
    location,
    forward,
    origin,
    desired,
    armLength,
    socketOffset,
    probeHit,
  };
}
