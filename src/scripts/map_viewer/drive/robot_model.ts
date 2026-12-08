/**
 * The robot model drawn on the movement capsule: the chassis's untextured
 * meshes and, behind the `hitboxes` toggle, its hitbox primitives (the
 * game's damage surfaces on the `CharacterMesh` profile, not what stops the
 * robot: the capsule alone collides, findings/robot-rotation-collision.md).
 * Both are built once in the model's space and carried by one group whose
 * matrix is the mesh pose (robot_pose.ts), so the hitboxes are always where
 * the model is.
 */
import * as THREE from 'three';
import { toUeSpace } from '../../viewer3d/stage';
import { addModel } from '../../model_viewer/render/scene';
import type { MeshTransform } from '../../movement/rules/mesh_pose/mesh_pose';
import type { Vec3 } from '../../movement/math/vec';
import type { ModuleModel } from '../../../types/model';
import { poseMatrix } from './robot_pose';

/** Scene colors (data colors drawn over the map, like CapsuleMesh's). */
const COLORS = {
  mesh: 0x9aa0a6,
  hitbox: 0xe15759,
} as const;

export class RobotModel {
  /** UE-space root (toUeSpace), added to the scene. */
  readonly group = new THREE.Group();
  private readonly posed = new THREE.Group();
  private readonly hitboxes = new THREE.Group();

  constructor(model: ModuleModel, showHitboxes: boolean) {
    toUeSpace(this.group);
    this.posed.matrixAutoUpdate = false;
    const rest = new THREE.Matrix4();
    addModel(this.posed, model, rest, () => COLORS.mesh, {
      mesh: true,
      hitbox: false,
      meshOpacity: 1,
    });
    addModel(this.hitboxes, model, rest, () => COLORS.hitbox, {
      mesh: false,
      hitbox: true,
      meshOpacity: 1,
    });
    for (const child of this.hitboxes.children) child.renderOrder = 11;
    this.hitboxes.visible = showHitboxes;
    this.posed.add(this.hitboxes);
    this.group.add(this.posed);
  }

  get hitboxesShown(): boolean {
    return this.hitboxes.visible;
  }

  setHitboxes(show: boolean): void {
    this.hitboxes.visible = show;
  }

  /** Place the model; `shift` moves it with the drawn capsule (the fixed
   * step's interpolation). */
  update(pose: MeshTransform, shift?: Vec3): void {
    this.posed.matrix.copy(poseMatrix(pose, shift));
    this.posed.matrixWorldNeedsUpdate = true;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.geometry.dispose();
        const materials = Array.isArray(node.material)
          ? node.material
          : [node.material];
        for (const material of materials) material.dispose();
      }
    });
  }
}
