/**
 * Player input as plain data, whatever device it came from (keyboard and
 * mouse now; a gamepad in 1.0), and the movement input vector it asks for.
 */
import { clampedToMaxSize, vec, type Vec3 } from '../math/vec';
import { rotatorRotateVector } from '../math/ue_rotation';

export interface InputState {
  /** -1 (back) to 1 (forward). */
  forward: number;
  /** -1 (left) to 1 (right). */
  right: number;
  /** Where the view looks, UE degrees: yaw 0 faces +X, 90 faces +Y. */
  viewYaw: number;
  /** Degrees, positive up. */
  viewPitch: number;
  /** The jump input (Space) is held: the Jump Jet's activation. */
  jump: boolean;
  /** The dash input (Left Shift, the game's default, K1) is held. */
  dash: boolean;
  /** The Repulsor gear's input (E) is held; absent: not held. */
  repulsor?: boolean;
}

export const NO_INPUT: InputState = {
  forward: 0,
  right: 0,
  viewYaw: 0,
  viewPitch: 0,
  jump: false,
  dash: false,
  repulsor: false,
};

/**
 * The movement input vector, length at most 1: WRF's move-input handler
 * (`0x1455968a0`, findings/robot-rotation-collision.md section 4, path 1)
 * rotates `(forward, right, 0)` by the view rotation and hands it to
 * AddMovementInput. On the ground it keeps only the view's yaw (level with
 * the ground); while falling (`airborne`) it uses the whole view rotation,
 * pitch and yaw with roll 0, and WRF's ConstrainInputAcceleration
 * (rules/tuned_movement.ts) then drops Z and keeps the length. So in the
 * air W, A, S or D alone point as on the ground, while a diagonal leans
 * toward the strafe key as the view pitches (W+D looking 45 degrees down:
 * 54.7 degrees off the view's forward).
 */
export function inputVector(
  { forward, right, viewYaw, viewPitch }: InputState,
  airborne = false
): Vec3 {
  if (airborne) {
    return clampedToMaxSize(
      rotatorRotateVector(
        { pitch: viewPitch, yaw: viewYaw, roll: 0 },
        vec(forward, right, 0)
      ),
      1
    );
  }
  const yaw = (viewYaw * Math.PI) / 180;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  // FRotationMatrix(yaw): X axis (cos, sin), Y axis (right) (-sin, cos).
  return clampedToMaxSize(
    vec(cos * forward - sin * right, sin * forward + cos * right, 0),
    1
  );
}

/**
 * The view's forward (FRotator(pitch, yaw, 0).Vector()): the direction the
 * camera looks and the aim trace runs. The dash aims at the traced point
 * (camera/aim_trace.ts), not along this.
 */
export function aimVector({ viewYaw, viewPitch }: InputState): Vec3 {
  const yaw = (viewYaw * Math.PI) / 180;
  const pitch = (viewPitch * Math.PI) / 180;
  const cp = Math.cos(pitch);
  return vec(cp * Math.cos(yaw), cp * Math.sin(yaw), Math.sin(pitch));
}
