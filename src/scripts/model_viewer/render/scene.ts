/**
 * three.js geometry for placed modules: untextured or painted meshes and
 * hitbox primitives.
 */
import * as THREE from 'three';
import {
  paintedMaterial,
  type LoadedRender,
  type PaintOptions,
} from './painted';
import { MaterialCache, SHARED_GEOMETRY } from '../../viewer3d/materials';
import { isFxMesh } from '../../robot/model/mesh';
import {
  hitboxPrimitives,
  type HitboxPrimitive,
} from '../../robot/model/hitbox';
import type { ArmorZoneId, ModuleModel } from '../../../types/model';

/** The color of a module's part in an armor zone (null: none). */
export type ZoneColorFn = (zone: ArmorZoneId | null) => number;

const HITBOX_OPACITY = 0.45;

function capsuleGeometry(radius: number, length: number): THREE.BufferGeometry {
  // UE capsules run along local Z; three's CapsuleGeometry runs along Y.
  return new THREE.CapsuleGeometry(radius, length, 6, 24).rotateX(Math.PI / 2);
}

/** three.js geometry for one hitbox primitive, placed in UE world space. */
export function primitiveGeometry(p: HitboxPrimitive): THREE.BufferGeometry {
  const geometry =
    p.kind === 'capsule'
      ? capsuleGeometry(p.radius, p.length)
      : p.kind === 'box'
        ? // FKBoxElem X/Y/Z are full dimensions, as BoxGeometry expects.
          new THREE.BoxGeometry(...p.extent)
        : new THREE.SphereGeometry(p.radius, 24, 16);
  return geometry.applyMatrix4(p.m);
}

function addMeshes(
  group: THREE.Group,
  model: ModuleModel,
  world: THREE.Matrix4,
  colorOf: ZoneColorFn,
  opacity: number
): void {
  const materials = new MaterialCache(
    (color) =>
      new THREE.MeshStandardMaterial({
        color,
        roughness: 0.85,
        metalness: 0.1,
        side: THREE.DoubleSide,
        // Translucent meshes (compare mode's changed parts) let overlapping
        // A and B parts show through each other.
        transparent: opacity < 1,
        opacity,
        depthWrite: opacity >= 1,
      })
  );
  for (const mesh of model.meshes) {
    if (isFxMesh(mesh)) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(mesh.verts, 3)
    );
    geometry.setIndex(mesh.indices);
    geometry.computeVertexNormals();
    geometry.applyMatrix4(world);
    group.add(
      new THREE.Mesh(geometry, materials.get(colorOf(mesh.armor_zone ?? null)))
    );
  }
}

function addHitboxes(
  group: THREE.Group,
  model: ModuleModel,
  world: THREE.Matrix4,
  colorOf: ZoneColorFn
): void {
  const materials = new MaterialCache(
    (color) =>
      new THREE.MeshStandardMaterial({
        color,
        roughness: 0.6,
        transparent: true,
        opacity: HITBOX_OPACITY,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
  );
  for (const prim of hitboxPrimitives(model, world)) {
    group.add(
      new THREE.Mesh(primitiveGeometry(prim), materials.get(colorOf(prim.zone)))
    );
  }
}

/** Add a module's painted meshes: the render model's sections, placed by
 * `world`. FX meshes are skipped, as for the untextured mesh. */
function addPainted(
  group: THREE.Group,
  render: LoadedRender,
  world: THREE.Matrix4,
  options: PaintOptions
): void {
  for (const part of render.parts) {
    if (isFxMesh({ asset: part.asset })) continue;
    const material = paintedMaterial(part, render, options);
    if (!material) continue;
    const mesh = new THREE.Mesh(part.geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(world);
    // The render cache owns the geometry; every placement of the module shares it.
    mesh.userData[SHARED_GEOMETRY] = true;
    group.add(mesh);
  }
}

export interface ModelLayers {
  mesh: boolean;
  hitbox: boolean;
  /** Mesh opacity (hitboxes are always translucent). */
  meshOpacity: number;
  /** Draw the mesh painted from this render model (else untextured). */
  paint?: {
    render: LoadedRender;
    subMaterials: PaintOptions['subMaterials'];
    environment: PaintOptions['environment'];
  };
}

/** Add a placed module's mesh and/or hitboxes to `group`. */
export function addModel(
  group: THREE.Group,
  model: ModuleModel,
  world: THREE.Matrix4,
  colorOf: ZoneColorFn,
  layers: ModelLayers
): void {
  if (layers.mesh && layers.paint) {
    addPainted(group, layers.paint.render, world, {
      subMaterials: layers.paint.subMaterials,
      environment: layers.paint.environment,
      opacity: layers.meshOpacity,
    });
  } else if (layers.mesh) {
    addMeshes(group, model, world, colorOf, layers.meshOpacity);
  }
  if (layers.hitbox) addHitboxes(group, model, world, colorOf);
}
