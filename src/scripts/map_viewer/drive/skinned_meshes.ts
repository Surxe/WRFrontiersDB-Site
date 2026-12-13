/**
 * The chassis model drawn with its bones posed: one three.js SkinnedMesh
 * per model mesh, all on one skeleton. The bones' transforms are given in
 * the model's space each frame (movement/rules/mesh_pose/rig/leg_rig.ts),
 * so the bones have no hierarchy of their own here.
 */
import * as THREE from 'three';
import type { Transform } from '../../movement/math/transform';
import type { MeshSkin } from '../../../types/model';

/** The most bones one vertex follows (three.js's limit, and the data's). */
const INFLUENCES = 4;

/** A skin as vertex attributes: four bones and weights per vertex. */
export function skinAttributes(
  skin: MeshSkin,
  vertexCount: number
): { indices: Uint16Array; weights: Float32Array } {
  const indices = new Uint16Array(vertexCount * INFLUENCES);
  const weights = new Float32Array(vertexCount * INFLUENCES);
  let vertex = 0;
  for (let i = 0; i < skin.runs.length; i += 2) {
    const end = vertex + skin.runs[i + 1];
    for (; vertex < end; vertex++) {
      indices[vertex * INFLUENCES] = skin.runs[i];
      weights[vertex * INFLUENCES] = 1;
    }
  }
  if (vertex !== vertexCount)
    throw new Error(`skin: ${vertex} of ${vertexCount} vertices have a bone`);
  for (const [at, ...pairs] of skin.blends) {
    if (pairs.length > INFLUENCES * 2)
      throw new Error(`skin: vertex ${at} follows too many bones`);
    for (let i = 0; i < pairs.length; i += 2) {
      indices[at * INFLUENCES + i / 2] = pairs[i];
      weights[at * INFLUENCES + i / 2] = pairs[i + 1];
    }
  }
  return { indices, weights };
}

export const transformMatrix = (t: Transform): THREE.Matrix4 =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(t.Translation.x, t.Translation.y, t.Translation.z),
    new THREE.Quaternion(...t.Rotation),
    new THREE.Vector3(t.Scale3D.x, t.Scale3D.y, t.Scale3D.z)
  );

export class PosedSkeleton {
  private readonly skeleton: THREE.Skeleton;

  /** `bind`: the bones' transforms the meshes' vertices are given in. */
  constructor(bind: readonly Transform[]) {
    this.skeleton = new THREE.Skeleton(
      bind.map(() => new THREE.Bone()),
      bind.map((t) => transformMatrix(t).invert())
    );
    this.pose(bind);
  }

  /** The bones' transforms in the model's space. */
  pose(transforms: readonly Transform[]): void {
    transforms.forEach((t, i) => {
      this.skeleton.bones[i].matrixWorld.copy(transformMatrix(t));
    });
  }

  /** The mesh's skinned replacement, with its geometry and material. */
  skin(
    mesh: THREE.Mesh<THREE.BufferGeometry>,
    skin: MeshSkin
  ): THREE.SkinnedMesh {
    const { geometry, material } = mesh;
    const { indices, weights } = skinAttributes(
      skin,
      geometry.getAttribute('position').count
    );
    geometry.setAttribute(
      'skinIndex',
      new THREE.BufferAttribute(indices, INFLUENCES)
    );
    geometry.setAttribute(
      'skinWeight',
      new THREE.BufferAttribute(weights, INFLUENCES)
    );
    const skinned = new THREE.SkinnedMesh(geometry, material);
    // The bones are in the mesh's own space, not the world's.
    skinned.bindMode = THREE.DetachedBindMode;
    skinned.bind(this.skeleton, new THREE.Matrix4());
    // Its bounds are the unposed mesh's.
    skinned.frustumCulled = false;
    return skinned;
  }

  dispose(): void {
    this.skeleton.dispose();
  }
}
