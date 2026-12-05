/**
 * Material sharing and disposal for what a viewer adds to its scene.
 */
import * as THREE from 'three';

/** One material per color, shared by the meshes drawn in it. */
export class MaterialCache<M extends THREE.Material> {
  private readonly byColor = new Map<number, M>();
  constructor(private readonly create: (color: number) => M) {}
  get(color: number): M {
    let material = this.byColor.get(color);
    if (!material) {
      material = this.create(color);
      this.byColor.set(color, material);
    }
    return material;
  }
}

/** Set on a mesh whose geometry is cached and shared (`userData`):
 * clearGroup leaves the geometry to its owner. */
export const SHARED_GEOMETRY = 'sharedGeometry';

/** Remove `group`'s children, freeing their GPU geometry (unless shared),
 * materials and textures. */
export function clearGroup(group: THREE.Group): void {
  group.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    if (!node.userData[SHARED_GEOMETRY]) node.geometry.dispose();
    const materials: THREE.Material[] = [node.material].flat();
    for (const material of materials) {
      if (material instanceof THREE.MeshBasicMaterial) material.map?.dispose();
      material.dispose();
    }
  });
  group.clear();
}
