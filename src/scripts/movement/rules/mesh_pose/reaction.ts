/**
 * The mesh's jump reaction (findings/mesh-spring-damper.md, research part
 * 6, "The jump reaction in full"): the Jump Jet's jump start adds an entry
 * (`0x1455a5050`, key 0: `GroundJumpSettings`); each tick before movement
 * (`0x1455aaaa0`) the entries are composed into this frame's offset, a
 * rotation `Ro` about the pelvis bone and a translation `rt`
 * (`0x145583b40`, `0x1455845a0`). For the 34 chassis whose `Pelvis` bone
 * lies on the mesh's Z axis `Ro` is the identity and the reaction is a
 * pelvis dip of `350 x Curve_Jump_Animation_Float(t)` cm over 1.2 s.
 */
import { evalCurve } from '../../data/rich_curve';
import type { JumpReactionSettings } from '../../data/chassis_anim';
import {
  add,
  f32,
  safeNormal,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../math/vec';
import {
  IDENTITY_QUAT,
  isFiniteQuat,
  quatMul,
  quatNormalize,
  quatRotateVector,
  type Quat,
} from '../../math/quat';
import { rotatorQuaternion } from '../../math/rotator_quat';

const RAD_TO_DEG = 180 / Math.PI;

/** A rotation and a translation (an FTransform with scale 1). */
export interface RigidTransform {
  rotation: Quat;
  translation: Vec3;
}

export const IDENTITY_TRANSFORM: RigidTransform = {
  rotation: IDENTITY_QUAT,
  translation: ZERO,
};

/** UE's `A * B` for FTransforms (A first, then B). */
function compose(a: RigidTransform, b: RigidTransform): RigidTransform {
  return {
    rotation: quatMul(b.rotation, a.rotation),
    translation: add(
      quatRotateVector(b.rotation, a.translation),
      b.translation
    ),
  };
}

/** `0x1455845a0(R, t, pivot)`: rotate by `R` about `pivot`, then move by
 * `t`; the identity if an input is not finite or `R` is zero. */
export function aboutPivot(r: Quat, t: Vec3, pivot: Vec3): RigidTransform {
  const finite =
    isFiniteQuat(r) &&
    [t.x, t.y, t.z, pivot.x, pivot.y, pivot.z].every(Number.isFinite);
  if (!finite || r.every((c) => c === 0)) return IDENTITY_TRANSFORM;
  const rotation = quatNormalize(r);
  return {
    rotation,
    translation: add(t, sub(pivot, quatRotateVector(rotation, pivot))),
  };
}

/** `0x145583b40(z, x, s, dir, bone)`: one entry's transform. */
export function reactionTransform(
  z: number,
  x: number,
  s: number,
  dir: Vec3,
  bone: Vec3
): RigidTransform {
  const dn = safeNormal(dir);
  const o = vec(x * dn.x * s, x * dn.y * s, z * s);
  const d = safeNormal(sub(bone, o));
  const pitch = Math.atan(d.x) * (d.x <= 0 ? RAD_TO_DEG : 45 / Math.PI);
  const roll = -Math.atan(d.y) * RAD_TO_DEG;
  return aboutPivot(rotatorQuaternion(pitch, 0, roll), o, bone);
}

interface Entry {
  settings: JumpReactionSettings;
  bone: Vec3;
  /** `+0x120`, float. */
  elapsed: number;
}

export class JumpReaction {
  private entries: Entry[] = [];
  /** This frame's offset (`+0x13b0`). */
  offset: RigidTransform = IDENTITY_TRANSFORM;

  get playing(): number {
    return this.entries.length;
  }

  /** `0x1455a5050`: needs a non-zero scale, a duration above 1e-4 and the
   * bone. */
  add(settings: JumpReactionSettings, bone: Vec3 | null): void {
    if (!bone || Math.abs(settings.scale) <= 1e-8 || settings.duration <= 1e-4)
      return;
    this.entries.push({ settings, bone, elapsed: 0 });
  }

  /**
   * `0x1455aaaa0`, before movement: `dir` is the velocity in last frame's
   * mesh frame without the reaction. Does nothing when `dt <= 1e-4`.
   */
  tick(dt: number, dir: Vec3): void {
    if (!(dt > 1e-4)) return;
    let offset = IDENTITY_TRANSFORM;
    const kept: Entry[] = [];
    for (const entry of this.entries) {
      const { settings } = entry;
      entry.elapsed = f32(entry.elapsed + dt);
      const t = Math.min(
        Math.max(f32(entry.elapsed / f32(settings.duration)), 0),
        1
      );
      const z = evalCurve(settings.zCurve, t);
      const x = evalCurve(settings.xCurve, t);
      offset = compose(
        offset,
        reactionTransform(z, x, f32(settings.scale), dir, entry.bone)
      );
      if (entry.elapsed < f32(settings.duration)) kept.push(entry);
    }
    this.entries = kept;
    const finite =
      isFiniteQuat(offset.rotation) &&
      [offset.translation.x, offset.translation.y, offset.translation.z].every(
        Number.isFinite
      );
    this.offset = finite ? offset : IDENTITY_TRANSFORM;
  }

  clear(): void {
    this.entries = [];
    this.offset = IDENTITY_TRANSFORM;
  }
}
