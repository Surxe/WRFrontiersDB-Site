/**
 * The camera arm's rotation lag: stock `USpringArmComponent` rotation lag,
 * which WRF's arm update keeps (`0x1454098a0`, `bDoRotationLag`; findings
 * rotation-lag-2026-12-07.md). Each movement update the arm takes the
 * control rotation (`ASCharacter::CharacterMovementUpdated`, `0x145586940`)
 * and eases its desired rotation toward it:
 *
 *   DesiredRot = FRotator(QInterpTo(FQuat(PreviousDesiredRot),
 *                                   FQuat(GetTargetRotation()),
 *                                   DeltaTime, CameraRotationLagSpeed))
 *
 * and, with bUseCameraLagSubstepping and DeltaTime > CameraLagMaxTimeStep,
 * in pieces of at most CameraLagMaxTimeStep toward a target moving linearly
 * (in rotator space) from PreviousDesiredRot to the target (UE 5.4
 * SpringArmComponent.cpp, the same in the decompile). At 60 fps that is
 * 0.833 of the gap per frame: in a steady turn the camera trails the mouse
 * by about a fifth of a frame's turn.
 *
 * What eases: the camera's direction and the socket offset's rotation, so
 * the camera's location swings too, and the aim trace that starts from that
 * camera. What does not: the spring's yaw frame, the pitch curves (both read
 * the arm's own rotation, the control rotation) and the move input (the
 * control rotation). Plain functions, no state: the session keeps
 * PreviousDesiredRot.
 */
import { rotatorQuat, quatRotator, normalizeAxisDeg } from '../math/quat';
import type { Quat, QuatIn } from '../math/quat';
import type { Rotator } from '../math/ue_rotation';

/** CameraArm3P's CameraRotationLagSpeed in BP_Character (the SCharacter
 * constructor's 15 is overridden). */
export const CAMERA_ROTATION_LAG_SPEED = 50;
/** USpringArmComponent's constructor: bUseCameraLagSubstepping on, and
 * CameraLagMaxTimeStep 1/60 s as a float (`0x14379aa1d`: 0x3c888889); no
 * WRF class or BP_Character changes them. */
export const USE_CAMERA_LAG_SUBSTEPPING = true;
export const CAMERA_LAG_MAX_TIME_STEP = Math.fround(1 / 60);

/** UE_KINDA_SMALL_NUMBER. */
const KINDA_SMALL = 1e-4;
/** Slerp_NotNormalized's threshold, the float 0.9999f. */
const SLERP_LINEAR_COSOM = Math.fround(0.9999);

export interface RotationLagParams {
  speed: number;
  substepping: boolean;
  maxTimeStep: number;
}

export const GAME_ROTATION_LAG: RotationLagParams = {
  speed: CAMERA_ROTATION_LAG_SPEED,
  substepping: USE_CAMERA_LAG_SUBSTEPPING,
  maxTimeStep: CAMERA_LAG_MAX_TIME_STEP,
};

/** FQuat::Equals at UE_KINDA_SMALL_NUMBER (either sign). */
function quatEquals(a: QuatIn, b: QuatIn): boolean {
  const near = (s: number) =>
    a.every((x, i) => Math.abs(x + s * b[i]) <= KINDA_SMALL);
  return near(-1) || near(1);
}

/** FQuat::Slerp: Slerp_NotNormalized, then GetNormalized. */
export function quatSlerp(q1: QuatIn, q2: QuatIn, slerp: number): Quat {
  const raw = q1[0] * q2[0] + q1[1] * q2[1] + q1[2] * q2[2] + q1[3] * q2[3];
  const cosom = raw >= 0 ? raw : -raw;
  let scale0: number;
  let scale1: number;
  if (cosom < SLERP_LINEAR_COSOM) {
    const omega = Math.acos(cosom);
    const invSin = 1 / Math.sin(omega);
    scale0 = Math.sin((1 - slerp) * omega) * invSin;
    scale1 = Math.sin(slerp * omega) * invSin;
  } else {
    scale0 = 1 - slerp;
    scale1 = slerp;
  }
  if (raw < 0) scale1 = -scale1;
  const r: Quat = [
    scale0 * q1[0] + scale1 * q2[0],
    scale0 * q1[1] + scale1 * q2[1],
    scale0 * q1[2] + scale1 * q2[2],
    scale0 * q1[3] + scale1 * q2[3],
  ];
  const sq = r[0] * r[0] + r[1] * r[1] + r[2] * r[2] + r[3] * r[3];
  if (!(sq >= 1e-8)) return [0, 0, 0, 1];
  const inv = 1 / Math.sqrt(sq);
  return [r[0] * inv, r[1] * inv, r[2] * inv, r[3] * inv];
}

/** FMath::QInterpTo (`0x1410ff7b0`): the slerp alpha is the float
 * clamp(speed * dt, 0, 1). */
export function quatInterpTo(
  current: QuatIn,
  target: QuatIn,
  deltaTime: number,
  speed: number
): Quat {
  if (speed <= 0 || quatEquals(current, target)) return [...target] as Quat;
  const alpha = Math.min(
    1,
    Math.max(0, Math.fround(Math.fround(speed) * Math.fround(deltaTime)))
  );
  return quatSlerp(current, target, alpha);
}

const rotatorInterpTo = (
  from: Rotator,
  to: Rotator,
  dt: number,
  speed: number
): Rotator =>
  quatRotator(quatInterpTo(rotatorQuat(from), rotatorQuat(to), dt, speed));

/**
 * One arm update's rotation: the eased DesiredRot, which is also the next
 * update's PreviousDesiredRot. `target` is the control rotation; `dt` the
 * frame's delta (a float in UE).
 */
export function easeArmRotation(
  previous: Rotator,
  target: Rotator,
  dt: number,
  params: RotationLagParams = GAME_ROTATION_LAG
): Rotator {
  const deltaTime = Math.fround(dt);
  const { speed, substepping, maxTimeStep } = params;
  if (!(substepping && deltaTime > maxTimeStep && speed > 0))
    return rotatorInterpTo(previous, target, deltaTime, speed);
  // ArmRotStep = (DesiredRot - PreviousDesiredRot).GetNormalized() * (1 / dt)
  const inv = Math.fround(1 / deltaTime);
  const step = {
    pitch: normalizeAxisDeg(target.pitch - previous.pitch) * inv,
    yaw: normalizeAxisDeg(target.yaw - previous.yaw) * inv,
    roll: normalizeAxisDeg(target.roll - previous.roll) * inv,
  };
  let lerpTarget = previous;
  let desired = previous;
  let remaining = deltaTime;
  while (remaining > KINDA_SMALL) {
    const amount = Math.min(maxTimeStep, remaining);
    lerpTarget = {
      pitch: lerpTarget.pitch + step.pitch * amount,
      yaw: lerpTarget.yaw + step.yaw * amount,
      roll: lerpTarget.roll + step.roll * amount,
    };
    remaining = Math.fround(remaining - amount);
    desired = rotatorInterpTo(desired, lerpTarget, amount, speed);
  }
  return desired;
}
