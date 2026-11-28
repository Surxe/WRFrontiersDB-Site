/**
 * The mesh pose's pivot from the chassis model (findings/mesh-spring-damper.md,
 * research part 6, "The pivot"): the game takes
 * `USkeletalMesh::GetComposedRefPoseMatrix("Pelvis")` (stock, `0x143d00770`)
 * of the chassis module's `Pelvis` component, the reference pose of the
 * mesh's own reference skeleton composed to component space, through the
 * component's transform relative to the robot mesh (identity in every
 * chassis's data). The Parser's model JSON (`Models/<CharacterModule>.json`,
 * `bones`) carries that skeleton, so this composes its first `Pelvis` bone
 * (rotation, translation and scale, parents first), as the finding's
 * `tools/py/mesh_pivots.py` does.
 */

/** A bone as the model JSON carries it (UE cm; quaternion x, y, z, w). */
export interface PivotBone {
  name: string;
  parent: number;
  pos: readonly [number, number, number];
  rot: readonly [number, number, number, number];
  scale?: readonly [number, number, number];
}

type V3 = [number, number, number];
type Q4 = [number, number, number, number];

function qmul(a: Q4, b: Q4): Q4 {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

function qrot([x, y, z, w]: Q4, v: V3): V3 {
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + (y * tz - z * ty),
    v[1] + w * ty + (z * tx - x * tz),
    v[2] + w * tz + (x * ty - y * tx),
  ];
}

export const PIVOT_BONE = 'Pelvis';

/**
 * The `Pelvis` bone's reference-pose location in component space, UE cm,
 * or null when the skeleton has no such bone (the game's pivot lookup then
 * fails, `0x1455a0fd0`'s valid flag false).
 */
export function pelvisPivot(
  bones: readonly PivotBone[]
): { x: number; y: number; z: number } | null {
  const index = bones.findIndex((bone) => bone.name === PIVOT_BONE);
  if (index < 0) return null;
  const worlds: { rot: Q4; pos: V3; scale: V3 }[] = [];
  for (const bone of bones.slice(0, index + 1)) {
    const scale: V3 = bone.scale ? [...bone.scale] : [1, 1, 1];
    const rot: Q4 = [...bone.rot];
    if (bone.parent < 0) {
      worlds.push({ rot, pos: [...bone.pos], scale });
      continue;
    }
    const parent = worlds[bone.parent];
    if (!parent) throw new Error(`bone ${bone.name}: parent after child`);
    const local: V3 = [
      bone.pos[0] * parent.scale[0],
      bone.pos[1] * parent.scale[1],
      bone.pos[2] * parent.scale[2],
    ];
    const moved = qrot(parent.rot, local);
    worlds.push({
      rot: qmul(parent.rot, rot),
      pos: [
        moved[0] + parent.pos[0],
        moved[1] + parent.pos[1],
        moved[2] + parent.pos[2],
      ],
      scale: [
        parent.scale[0] * scale[0],
        parent.scale[1] * scale[1],
        parent.scale[2] * scale[2],
      ],
    });
  }
  const [x, y, z] = worlds[index].pos;
  return { x, y, z };
}
