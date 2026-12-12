/**
 * The spring that carries the camera arm after the robot: WRF's own, in
 * place of stock camera lag (`0x1454098a0` -> `0x145580120` ->
 * `0x14556e040`; findings/camera-spring-2026-12-02.md). In the arm's yaw
 * frame, with `o = arm - TargetOffset - pawn`, `rel = v - V` (the arm's and
 * the pawn's velocity), per substep of at most CameraVelocityMaxDeltaTime:
 *
 *   v.x += (exp(-Dx dt) - 1) rel.x k - (1 + |sin pitch|) Rx o.x dt
 *          + (4.5e6 / (|V.x| + 2000) - 2250) cos(pitch) dt
 *   v.y += (exp(-Dy dt) - 1) rel.y k - Ry o.y dt
 *   v.z += (exp(-Dz dt) - 1) rel.z k - Rz (o.z - 1050) dt
 *
 * with `k` the damping gain of `|rel| / dt` (dampingGain), then
 * `arm += v dt`. The offset is held through the substeps. At rest the
 * arm is 1050 cm + TargetOffset above the pawn root. What is not read is
 * in known_gaps.ts.
 */
import type { CameraSpringData } from '../data/camera_spring';
import { evalCurve } from '../data/rich_curve';
import { add, size, scale, sub, vec, ZERO, type Vec3 } from '../math/vec';
import { rotatorRotateVector } from '../math/ue_rotation';
import type { ViewRotation } from './spring_arm';

/** The spring's rest height over the pawn root, cm (`0x14556e040`). */
export const SPRING_REST_HEIGHT = 1050;
/** The damping gain at a relative acceleration (|rel| / substep, cm/s2):
 * 1 up to 15000, then a logistic towards 2 (`0x14556e040`). */
export function dampingGain(acceleration: number): number {
  if (acceleration <= 15000) return 1;
  return 2 / (1 + Math.exp(-(acceleration - 15000) * 3.3333333333333335e-5));
}

/** CameraLagMaxDistance (BP_Character), cm. */
const MAX_DISTANCE = 10000;

/** Where the arm rests for a pawn root at `pawn`. */
export const restingArm = (pawn: Vec3, targetOffset: Vec3): Vec3 =>
  add(add(pawn, targetOffset), vec(0, 0, SPRING_REST_HEIGHT));

const turn = (v: Vec3, yaw: number): Vec3 =>
  rotatorRotateVector({ pitch: 0, yaw, roll: 0 }, v);

export class CameraSpring {
  /** The arm's position (its origin adds TargetOffset once more). */
  arm: Vec3;
  private velocity: Vec3 = ZERO;
  private pawn: Vec3;

  constructor(
    private readonly data: CameraSpringData,
    pawn: Vec3,
    targetOffset: Vec3
  ) {
    this.pawn = pawn;
    this.arm = restingArm(pawn, targetOffset);
  }

  /** At rest over `pawn` (a robot that settled long ago). */
  reset(pawn: Vec3, targetOffset: Vec3): void {
    this.resetAt(pawn, restingArm(pawn, targetOffset));
  }

  /** The arm placed at `arm`, still, over `pawn`. The game's reset
   * (`0x1453f8470`: a rig switch, BeginPlay, the spawn lock's end) puts it
   * at the top of the capsule (camera-shoulder-verify-2026-12-11.md); the
   * spring then carries it up to its rest. */
  resetAt(pawn: Vec3, arm: Vec3): void {
    this.pawn = pawn;
    this.arm = arm;
    this.velocity = ZERO;
  }

  /** One frame, after the pawn moved to `pawn`. */
  update(dt: number, pawn: Vec3, view: ViewRotation, targetOffset: Vec3): void {
    if (!(dt > 0)) return;
    const { restitution: R, damping: D, maxDeltaTime } = this.data;
    const V = turn(scale(sub(pawn, this.pawn), 1 / dt), -view.yaw);
    this.pawn = pawn;
    const base = add(pawn, targetOffset);
    const o = turn(sub(this.arm, base), -view.yaw);
    const z = o.z - SPRING_REST_HEIGHT;
    let { x: vx, y: vy, z: vz } = turn(this.velocity, -view.yaw);
    const pitch = (view.pitch * Math.PI) / 180;
    const pull = (4.5e6 / (Math.abs(V.x) + 2000) - 2250) * Math.cos(pitch);
    const rx = (1 + Math.abs(Math.sin(pitch))) * evalCurve(R.x, o.x) * o.x;
    const ry = evalCurve(R.y, o.y) * o.y;
    const rz = evalCurve(R.z, z) * z;
    const drag = (curve: typeof D.x, at: number, rel: number, h: number) =>
      (Math.exp(-evalCurve(curve, at) * h) - 1) * rel;
    for (let left = dt; left > 1e-6; ) {
      const h = Math.min(left, maxDeltaTime);
      left -= h;
      const x = vx - V.x;
      const y = vy - V.y;
      const w = vz - V.z;
      const k = dampingGain(Math.hypot(x, y, w) / h);
      vx += drag(D.x, x, x, h) * k - rx * h + pull * h;
      vy += drag(D.y, y, y, h) * k - ry * h;
      vz += drag(D.z, Math.abs(w) * Math.sign(z), w, h) * k - rz * h;
    }
    this.velocity = turn(vec(vx, vy, vz), view.yaw);
    this.arm = add(this.arm, scale(this.velocity, dt));
    const offset = sub(this.arm, base);
    const distance = size(offset);
    if (distance > MAX_DISTANCE)
      this.arm = add(base, scale(offset, MAX_DISTANCE / distance));
  }
}
