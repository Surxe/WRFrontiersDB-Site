/**
 * The mesh spring-damper (`0x145580570`, called from the `PhysicsRotation`
 * hook `0x1455ae080`), two-legged, from findings/mesh-spring-damper.md
 * (research part 4, "Per update, two-legged"): the visible mesh's world
 * rotation follows the capsule's rotation times a tilt through the stock
 * `QuaternionSpringInterp` (stiffness and damping from the movement type's
 * `MeshRotationStiffnessDamping`, stiffness halved while falling, sub-steps
 * of at most 1/60 s), then WRF limits how fast its yaw may change:
 * `|V_xy| / 3000 x 180` degrees per second. Standing still the mesh cannot
 * turn at all.
 */
import { f32, size2D, sizeSquared, type Vec3 } from '../../math/vec';
import {
  IDENTITY_QUAT,
  normalizeAxisDeg,
  quatInverse,
  quatMul,
  quatRotator,
  quatUp,
  rotatorQuat,
  type Quat,
  type QuatIn,
} from '../../math/quat';
import type { Rotator } from '../../math/ue_rotation';
import { rotatorQuaternion } from '../../math/rotator_quat';
import {
  newQuaternionSpringState,
  quaternionSpringInterp,
  resetQuaternionSpringState,
  type QuaternionSpringState,
} from '../../math/spring';
import type { Tilt } from './tilt';

/** Constants of `0x145580570` (part 4, "Constants"). */
export const MESH_ROTATION = {
  /** Sub-step cap, s (`0.016666668f`). */
  subStep: f32(1 / 60),
  /** Cap on the time integrated per update, s. */
  maxTime: 1,
  /** Speed for a yaw limit of 180 deg/s, cm/s. */
  yawLimitSpeed: 3000,
  yawLimitDegrees: 180,
  /** Stiffness factor while `MOVE_Falling`. */
  fallingStiffness: 0.5,
  /** Up-axis match that ends the inactive-mode settling. */
  upAxisMatch: 0.99999046,
  /** Only gates the inactive early exit, cm/s. */
  inactiveSpeed: 200,
} as const;

export interface MeshRotationInput {
  dt: number;
  /** The capsule's world rotation after this update's PhysicsRotation. */
  capsuleRotation: QuatIn;
  velocity: Vec3;
  walking: boolean;
  falling: boolean;
  /** `MeshRotationStiffnessDamping` (stiffness, damping ratio). */
  stiffness: number;
  damping: number;
  /** This frame's reaction rotation (`+0x13b0`); identity without a jump. */
  reaction: Quat;
  /** The tilt added to the target (pitch, roll), when in a valid mode. */
  tilt: Tilt;
}

export class MeshRotation {
  /** The last output (prediction data `+0x188`); null until the first
   * update creates it from the mesh's world rotation. */
  stored: Rotator | null = null;
  /** Last frame's reaction rotation (`+0x1410`). */
  prevReaction: Quat = IDENTITY_QUAT;
  /** `+0x1210`..`+0x1248`. */
  spring: QuaternionSpringState = newQuaternionSpringState();
  /** `+0x1258`. */
  active = false;
  /** The last target (debug readout and tests). */
  target: QuatIn = IDENTITY_QUAT;

  /** A new robot: the constructor's state. */
  clear(): void {
    this.stored = null;
    this.prevReaction = IDENTITY_QUAT;
    this.spring = newQuaternionSpringState();
    this.active = false;
  }

  /** `0x1455a07b0`'s spring part: identity, zero, not valid. */
  resetSpring(): void {
    this.spring = resetQuaternionSpringState();
  }

  /**
   * One update; returns the mesh's world rotation (`result`), which is
   * also next update's `stored`. `meshWorld` is the mesh's world rotation
   * now (the capsule's times the relative rotation it carries), read only
   * on the first update.
   */
  update(input: MeshRotationInput, meshWorld: Quat): Rotator {
    const validMode = input.walking || input.falling;
    this.active ||= validMode;
    const stored = this.stored ?? quatRotator(meshWorld);
    const base = quatMul(rotatorQuat(stored), quatInverse(this.prevReaction));
    const baseRot = quatRotator(base);
    const reaction = input.reaction;
    this.prevReaction = reaction;

    if (
      !this.active &&
      sizeSquared(input.velocity) < MESH_ROTATION.inactiveSpeed ** 2
    ) {
      return this.finish(quatRotator(quatMul(rotatorQuat(baseRot), reaction)));
    }

    let K = Math.max(f32(input.stiffness), 0);
    const zeta = Math.max(f32(input.damping), 0);
    if (input.falling) K = f32(K * MESH_ROTATION.fallingStiffness);
    if (Math.abs(K) <= 1e-4 && Math.abs(zeta) <= 1e-4) {
      this.active = false;
      return this.finish(quatRotator(quatMul(input.capsuleRotation, reaction)));
    }

    let target: QuatIn = input.capsuleRotation;
    if (validMode)
      target = quatMul(
        target,
        rotatorQuaternion(input.tilt.pitch, 0, input.tilt.roll)
      );
    this.target = target;

    let cur = rotatorQuat(baseRot);
    let t = f32(Math.min(f32(input.dt), MESH_ROTATION.maxTime));
    while (t > 1e-4) {
      const h = f32(Math.min(t, MESH_ROTATION.subStep));
      cur = quaternionSpringInterp(cur, target, this.spring, K, zeta, h, 1, 1);
      t = f32(t - h);
    }
    const out = quatRotator(cur);
    const d = normalizeAxisDeg(out.yaw - baseRot.yaw);
    const limit = f32(
      f32(
        f32(f32(size2D(input.velocity) / MESH_ROTATION.yawLimitSpeed)) *
          MESH_ROTATION.yawLimitDegrees
      ) * f32(input.dt)
    );
    const limited: Rotator = {
      ...out,
      yaw: baseRot.yaw + Math.min(Math.max(d, -limit), limit),
    };
    const result = quatRotator(quatMul(rotatorQuat(limited), reaction));
    if (!validMode && this.active)
      this.active =
        quatDotUp(target, rotatorQuat(result)) < MESH_ROTATION.upAxisMatch;
    return this.finish(result);
  }

  private finish(result: Rotator): Rotator {
    this.stored = result;
    return result;
  }
}

/** The dot product of two rotations' up axes. */
function quatDotUp(a: QuatIn, b: QuatIn): number {
  const ua = quatUp(a);
  const ub = quatUp(b);
  return ua.x * ub.x + ua.y * ub.y + ua.z * ub.z;
}
