/**
 * The map's boundary walls drawn as lines (`boundary=1`): the colliders the
 * collision export flags `boundary` (blocking volumes and the spline walls,
 * 10-collision.md), from the same collider set the movement collides with,
 * so what is drawn is what stops the robot. Boxes and hulls draw their
 * edges, meshes their triangles. Display only.
 */
import * as THREE from 'three';
import { toUeSpace } from '../../viewer3d/stage';
import {
  rotate,
  type ColliderSet,
  type Quat,
  type V3,
} from '../../movement/collision/exact/colliders';

const COLOR = 0xff5ad1;

/** World point of body-space (x, y, z) under t + rotate(q, s * v). */
function place(
  t: V3,
  q: Quat,
  s: V3,
  x: number,
  y: number,
  z: number
): [number, number, number] {
  const [rx, ry, rz] = rotate(q, s[0] * x, s[1] * y, s[2] * z);
  return [t[0] + rx, t[1] + ry, t[2] + rz];
}

/** Line-segment positions (UE cm) of every collider carrying `bit`. */
export function boundarySegments(
  set: ColliderSet,
  bit: number
): { positions: Float32Array; colliders: number } {
  const out: number[] = [];
  let colliders = 0;
  const segment = (a: readonly number[], b: readonly number[]): void => {
    out.push(a[0], a[1], a[2], b[0], b[1], b[2]);
  };
  const triangles = (
    points: (i: number) => [number, number, number],
    indices: ArrayLike<number>
  ): void => {
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const a = points(indices[i]);
      const b = points(indices[i + 1]);
      const c = points(indices[i + 2]);
      segment(a, b);
      segment(b, c);
      segment(c, a);
    }
  };
  for (const box of set.boxes) {
    if (!(box.info.flags & bit)) continue;
    colliders++;
    const [hx, hy, hz] = box.halfExtents;
    const corner = (i: number): [number, number, number] =>
      place(
        box.center,
        box.rotation,
        [1, 1, 1],
        i & 1 ? hx : -hx,
        i & 2 ? hy : -hy,
        i & 4 ? hz : -hz
      );
    for (let i = 0; i < 8; i++)
      for (const axis of [1, 2, 4])
        if (!(i & axis)) segment(corner(i), corner(i | axis));
  }
  for (const hull of set.hulls) {
    if (!(hull.info.flags & bit)) continue;
    colliders++;
    const p = hull.body.points;
    const point = (i: number): [number, number, number] =>
      place(hull.t, hull.q, hull.s, p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
    if (hull.body.faces && hull.body.faces.length > 0)
      triangles(point, hull.body.faces);
  }
  for (const mesh of set.meshes) {
    if (!(mesh.info.flags & bit)) continue;
    colliders++;
    const v = mesh.vertices;
    triangles(
      (i) =>
        place(mesh.t, mesh.q, mesh.s, v[i * 3], v[i * 3 + 1], v[i * 3 + 2]),
      mesh.triangles
    );
  }
  return { positions: new Float32Array(out), colliders };
}

export class BoundaryMesh {
  /** UE-space root (toUeSpace), added to the scene. */
  readonly group = new THREE.Group();
  readonly colliders: number;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material = new THREE.LineBasicMaterial({
    color: COLOR,
    transparent: true,
    opacity: 0.6,
  });

  constructor(set: ColliderSet, bit: number) {
    toUeSpace(this.group);
    const { positions, colliders } = boundarySegments(set, bit);
    this.colliders = colliders;
    this.geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(positions, 3)
    );
    const lines = new THREE.LineSegments(this.geometry, this.material);
    lines.frustumCulled = false;
    this.group.add(lines);
  }

  dispose(): void {
    this.group.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
