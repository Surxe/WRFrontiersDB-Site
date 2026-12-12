/**
 * Drive mode's view: the three.js camera where the torso's spring-arm rig
 * puts the game's camera (movement/camera/spring_arm.ts), looking along the
 * view with the landing's shake on it (camera/camera_shake.ts), with the
 * game's field of view: stock DefaultFOV 90 at the stock
 * 4:3 DefaultAspectRatio, held vertically (the game's config sets
 * AspectRatio_MaintainYFOV), so 73.74 degrees vertical at any aspect
 * (measured: findings/d1b-lane-floor-2026-12-02.md). three's `fov` is
 * vertical. The screen's centre (the
 * page's crosshair) is then the ray the aim trace runs along.
 *
 * The aim marker draws the traced point and the line the dash aims along
 * (capsule to point) while the details list (H) is shown.
 */
import * as THREE from 'three';
import { ueDirection } from '../../viewer3d/stage';
import type { CameraView } from '../../movement/camera/camera_shake';
import { rotatorRotateVector } from '../../movement/math/ue_rotation';
import { DEFAULT_FOV } from '../../movement/camera/spring_arm';
import type { AimTrace } from '../../movement/camera/aim_trace';
import { addScaled, vec, type Vec3 } from '../../movement/math/vec';

const RAD = Math.PI / 180;

/** The vertical field of view of the game's (horizontal at 4:3), degrees. */
export const verticalFov = (fov: number): number =>
  (2 * Math.atan(Math.tan((fov * RAD) / 2) / (4 / 3))) / RAD;
export const VERTICAL_FOV = verticalFov(DEFAULT_FOV);

export function placeRigCamera(
  camera: THREE.PerspectiveCamera,
  view: CameraView
): void {
  const fov = verticalFov(view.fov);
  if (Math.abs(camera.fov - fov) > 1e-6) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  const { location, rotation } = view;
  const at = addScaled(
    location,
    rotatorRotateVector(rotation, vec(1, 0, 0)),
    1000
  );
  const up = rotatorRotateVector(rotation, vec(0, 0, 1));
  camera.position.copy(ueDirection([location.x, location.y, location.z]));
  camera.up.copy(ueDirection([up.x, up.y, up.z]));
  camera.lookAt(ueDirection([at.x, at.y, at.z]));
}

const MARKER_RADIUS = 60;
const COLORS = { hit: 0xff4f6d, miss: 0xb0b0b0, line: 0xffe066 } as const;

export class AimMarker {
  readonly group = new THREE.Group();
  private readonly dot: THREE.Mesh;
  private readonly dotMaterial = new THREE.MeshBasicMaterial({
    color: COLORS.hit,
    depthTest: false,
    wireframe: true,
  });
  private readonly line: THREE.Line;
  private readonly lineMaterial = new THREE.LineBasicMaterial({
    color: COLORS.line,
    depthTest: false,
  });

  constructor() {
    this.dot = new THREE.Mesh(
      new THREE.SphereGeometry(MARKER_RADIUS, 8, 6),
      this.dotMaterial
    );
    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(6), 3)
    );
    this.line = new THREE.Line(lineGeometry, this.lineMaterial);
    this.dot.renderOrder = 10;
    this.line.renderOrder = 10;
    this.group.add(this.dot, this.line);
    this.group.visible = false;
  }

  update(aim: AimTrace | null, capsule: Vec3, visible: boolean): void {
    this.group.visible = visible && aim !== null;
    if (!aim || !visible) return;
    const p = ueDirection([aim.point.x, aim.point.y, aim.point.z]);
    const c = ueDirection([capsule.x, capsule.y, capsule.z]);
    this.dot.position.copy(p);
    this.dotMaterial.color.setHex(aim.hit ? COLORS.hit : COLORS.miss);
    const position = this.line.geometry.getAttribute(
      'position'
    ) as THREE.BufferAttribute;
    position.setXYZ(0, c.x, c.y, c.z);
    position.setXYZ(1, p.x, p.y, p.z);
    position.needsUpdate = true;
    this.line.geometry.computeBoundingSphere();
  }

  dispose(): void {
    this.dot.geometry.dispose();
    this.dotMaterial.dispose();
    this.line.geometry.dispose();
    this.lineMaterial.dispose();
  }
}
