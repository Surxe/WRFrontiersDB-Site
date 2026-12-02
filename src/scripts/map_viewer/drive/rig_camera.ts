/**
 * Drive mode's view: the three.js camera where the torso's spring-arm rig
 * puts the game's camera (movement/camera/spring_arm.ts), looking along the
 * view, with the game's field of view, 90 degrees horizontal (stock
 * APlayerCameraManager::DefaultFOV; findings/aim-point-and-camera.md). UE
 * keeps the horizontal angle at any aspect (MaintainXFOV); three's `fov` is
 * vertical, so it follows the canvas's aspect. The screen's centre (the
 * page's crosshair) is then the ray the aim trace runs along.
 *
 * The aim marker draws the traced point and the line the dash aims along
 * (capsule to point) while the details list (H) is shown.
 */
import * as THREE from 'three';
import { ueDirection } from '../../viewer3d/stage';
import type { CameraPlacement } from '../../movement/camera/spring_arm';
import type { AimTrace } from '../../movement/camera/aim_trace';
import { addScaled, type Vec3 } from '../../movement/math/vec';

/** The game's horizontal field of view, degrees. */
export const HORIZONTAL_FOV = 90;

const RAD = Math.PI / 180;

/** three's vertical fov for a horizontal one at `aspect` (width / height). */
export function verticalFov(horizontalDegrees: number, aspect: number): number {
  return (
    (2 * Math.atan(Math.tan((horizontalDegrees * RAD) / 2) / aspect)) / RAD
  );
}

export function placeRigCamera(
  camera: THREE.PerspectiveCamera,
  placement: CameraPlacement
): void {
  const fov = verticalFov(HORIZONTAL_FOV, camera.aspect);
  if (Math.abs(camera.fov - fov) > 1e-6) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  const { location, forward } = placement;
  const at = addScaled(location, forward, 1000);
  camera.position.copy(ueDirection([location.x, location.y, location.z]));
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
