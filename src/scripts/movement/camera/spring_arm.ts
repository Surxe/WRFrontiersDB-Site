/**
 * Where the third-person camera sits: the torso's rig
 * (data/torso_camera.ts) on the arm the camera spring carries
 * (camera_spring.ts; findings/camera-spring-2026-12-02.md):
 *
 *   origin  = arm + TargetOffset (world space);
 *   desired = origin - viewForward * armLength
 *             + FRotationMatrix(view).TransformVector(socketOffset);
 *   camera  = the ProbeSize sphere swept from origin to desired: its
 *             location at the first blocking hit, else desired.
 *
 * `view` is the arm's desired rotation: with rotation lag the eased one
 * (rotation_lag.ts), which turns both the arm and the socket offset. The
 * pitch curves add to the arm length and to the socket's Z, each tick, at
 * the target rotation's pitch (`0x14540b6e0` reads `GetTargetRotation`,
 * the arm's own rotation: the control pitch, not the eased one).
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

/** Stock DefaultFOV, horizontal at the stock 4:3 aspect, degrees. */
export const DEFAULT_FOV = 90;

/** The view the camera looks along: UE degrees, pitch positive up. Roll
 * (absent: 0) comes only from the rotation lag's slerp. */
export interface ViewRotation {
  pitch: number;
  yaw: number;
  roll?: number;
}

export interface CameraPlacement {
  /** Where the camera is (after the probe). */
  location: Vec3;
  /** The unit vector it looks along: the view's forward. */
  forward: Vec3;
  /** The arm's origin (arm + TargetOffset). */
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

/** The arm length and socket offset at a view pitch. */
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
 * The camera for an arm at `arm` (CameraSpring) looking along `view`. With a
 * collision world the ProbeSize sphere is swept from the origin to the
 * desired location (UE skips it for a zero arm); without one (tests of the
 * rig alone) the camera is the desired location. `curvePitch` is the pitch
 * the curves read (the control pitch; default the view's).
 */
export function placeCamera(
  arm: Vec3,
  view: ViewRotation,
  rig: CameraRig,
  collision: CollisionWorld | null = null,
  curvePitch: number = view.pitch
): CameraPlacement {
  const forward = viewForward(view);
  const { armLength, socketOffset } = rigAtPitch(rig, curvePitch);
  const origin = add(arm, rig.targetOffset);
  const desired = add(
    sub(origin, scale(forward, armLength)),
    rotatorRotateVector(
      { pitch: view.pitch, yaw: view.yaw, roll: view.roll ?? 0 },
      socketOffset
    )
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
