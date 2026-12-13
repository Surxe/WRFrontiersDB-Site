/**
 * The mesh spring-damper's tilt target (pitch and roll added to the
 * capsule's rotation), two-legged, from findings/mesh-spring-damper.md:
 *
 * - the master instance's lean from the pelvis-sway offset (`0x145585a30`,
 *   research part 5, "The tilt from the offset");
 * - the air lean and vertical pitch (`0x145584990`, part 4 section 5, air
 *   step 2);
 * - the ground and air limits (`0x145581dfa`..`0x145581e97`, part 4
 *   section 5) from the `SMeshMovementResponseSettings` C++ defaults
 *   (section 7: no chassis Blueprint overrides them, part 5).
 *
 * Angles in degrees; UE's pitch is positive nose up.
 */
import {
  add,
  dot,
  safeNormal,
  scale,
  sub,
  vec,
  type Vec3,
} from '../../math/vec';
import { normalizeAxisDeg } from '../../math/quat';

/** `SMeshMovementResponseSettings` C++ defaults (`0x145576ece`..; part 4
 * section 7) the two-legged tilt reads. */
export const MESH_RESPONSE = {
  /** `MaxTiltDegrees` (pitch, roll). */
  maxTilt: { pitch: 18, roll: 14 },
  /** `TiltDampingStartRatio`: the soft clamp's start. */
  tiltDampingStartRatio: 0.75,
  /** `VerticalPitchDegrees` (rising, falling). */
  verticalPitch: { rising: 5, falling: 7 },
  /** `FullSpeed` (horizontal, vertical), cm/s. */
  fullSpeed: { horizontal: 1600, vertical: 1500 },
  /** `InputAccelerationInfluence` (input, acceleration). */
  inputAccelerationInfluence: { input: 0.25, acceleration: 0.2 },
  /** `LandingBackPitchDegrees` (enters the air pitch limit). */
  landingBackPitch: 10,
} as const;

export interface Tilt {
  pitch: number;
  roll: number;
}

/** Ground limits: `MaxTiltDegrees + max(GroundedVelocityTiltDegrees, 0) +
 * grounded acceleration tilt` (the last two 0). */
export const GROUND_LIMIT: Tilt = {
  pitch: MESH_RESPONSE.maxTilt.pitch,
  roll: MESH_RESPONSE.maxTilt.roll,
};

/** Air limits: pitch `max(LandingBackPitch, max(VerticalPitch) + 1.5
 * MaxTilt.X + 0)` = 34, roll `1.5 MaxTilt.Y + 0` = 21. */
export const AIR_LIMIT: Tilt = {
  pitch: Math.max(
    MESH_RESPONSE.landingBackPitch,
    Math.max(
      MESH_RESPONSE.verticalPitch.rising,
      MESH_RESPONSE.verticalPitch.falling
    ) +
      1.5 * MESH_RESPONSE.maxTilt.pitch
  ),
  roll: 1.5 * MESH_RESPONSE.maxTilt.roll,
};

const RAD_TO_DEG = 180 / Math.PI;
/** Nose up from the sway pivot is a quarter as strong as nose down. */
const NOSE_UP = 45 / Math.PI;

/** `S(x, start, max)` (`0x14557d480`): passes `|x| <= s0` through, then
 * approaches `max` exponentially; `s0 = min(|start|, 0.99 max)`. */
export function softClamp(x: number, start: number, max: number): number {
  const s0 = Math.min(Math.abs(start), 0.99 * max);
  const a = Math.abs(x);
  if (a <= s0) return x;
  return (
    Math.sign(x) * (s0 + (max - s0) * (1 - Math.exp((s0 - a) / (max - s0))))
  );
}

/**
 * `0x145585a30`: the tilt from the sway offset `a` (in the target's frame;
 * the capsule's for two legs) about `pivot`, scaled by the lean
 * multipliers, each angle wrapped to (-180, 180]. Not clamped here.
 */
export function swayTilt(
  a: Vec3,
  pivot: Vec3,
  lean: { x: number; y: number }
): Tilt {
  const d = safeNormal(sub(pivot, a));
  const pitch = Math.atan(d.x) * (d.x > 0 ? NOSE_UP : RAD_TO_DEG) * lean.y;
  const roll = -Math.atan(d.y) * RAD_TO_DEG * lean.x;
  return { pitch: normalizeAxisDeg(pitch), roll: normalizeAxisDeg(roll) };
}

export interface AirLeanInput {
  /** The capsule's forward, flattened (the target's forward). */
  forward: Vec3;
  velocity: Vec3;
  /** The movement input (`+0x11f0`); its horizontal part, length at most 1. */
  input: Vec3;
  /** `Acceleration` (`+0x308`). */
  acceleration: Vec3;
  /** `GetMaxAccelerationWRF` (`0x145592ff0`). */
  maxAcceleration: number;
}

/**
 * `0x145584990` (call `0x145581b29`), falling only: the lean from the
 * horizontal velocity, the input and the acceleration, plus the vertical
 * pitch from the vertical speed; added to the sway tilt.
 */
export function airLean(input: AirLeanInput): Tilt {
  const r = MESH_RESPONSE;
  const up = vec(0, 0, 1);
  const forward = safeNormal(vec(input.forward.x, input.forward.y, 0));
  // R = normalize(up ^ F): the right axis.
  const right = safeNormal(vec(-forward.y, forward.x, 0));
  const v = input.velocity;
  let s = vec(v.x / r.fullSpeed.horizontal, v.y / r.fullSpeed.horizontal, 0);
  let inH = vec(input.input.x, input.input.y, 0);
  const inLen = Math.sqrt(dot(inH, inH));
  if (inLen > 1) inH = scale(inH, 1 / inLen);
  s = add(s, scale(sub(inH, s), r.inputAccelerationInfluence.input));
  if (input.maxAcceleration !== 0) {
    const a = input.acceleration;
    s = add(
      s,
      scale(
        vec(a.x, a.y, 0),
        r.inputAccelerationInfluence.acceleration / input.maxAcceleration
      )
    );
  }
  const length = Math.sqrt(dot(s, s));
  if (length > 0)
    s = scale(s, softClamp(length, r.tiltDampingStartRatio, 1) / length);
  const vz = dot(up, v);
  const verticalPitch =
    vz > 0 ? r.verticalPitch.rising : r.verticalPitch.falling;
  return {
    pitch:
      -dot(forward, s) * r.maxTilt.pitch +
      verticalPitch *
        softClamp(vz / r.fullSpeed.vertical, r.tiltDampingStartRatio, 1),
    roll: dot(right, s) * r.maxTilt.roll,
  };
}

export const clampTilt = (t: Tilt, limit: Tilt): Tilt => ({
  pitch: Math.min(Math.max(t.pitch, -limit.pitch), limit.pitch),
  roll: Math.min(Math.max(t.roll, -limit.roll), limit.roll),
});
