/**
 * The camera arm's rotation lag (camera/rotation_lag.ts;
 * findings/rotation-lag-2026-12-07.md): stock QInterpTo at
 * CameraRotationLagSpeed 50, 0.833 of the gap per 60 fps frame.
 *
 * Recordings (D31): the three no-target chains whose flick frames show the
 * ease. Fitting the raw mouse log to the floor-grid view track per frame,
 * an ease of 0.75 to 0.83 a frame fits best, 5 to 23 % under none
 * (findings/tools/py/fr_lag_fit.py; on Windows file:///C:/os-shared/... in
 * place of file:///mnt/os-shared/...):
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/WAVENT-Tyr-max-2.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/WAVENT-Tyr-max-3.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/WAVENT-Tyr-max-4.mp4
 */
import { describe, expect, it } from 'vitest';
import {
  CAMERA_LAG_MAX_TIME_STEP,
  easeArmRotation,
  quatInterpTo,
} from '../../src/scripts/movement/camera/rotation_lag';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import {
  emptyColliderSet,
  type HullCollider,
} from '../../src/scripts/movement/collision/exact/colliders';
import { NO_INPUT } from '../../src/scripts/movement/input/input_state';
import { rotatorQuat } from '../../src/scripts/movement/math/quat';
import { inputVector } from '../../src/scripts/movement/input/input_state';
import { driveSession } from './support/drive_session';

const rot = (pitch: number, yaw: number) => ({ pitch, yaw, roll: 0 });
const FRAME = 1 / 60;

describe('rotation lag (stock QInterpTo, speed 50)', () => {
  it('eases 0.833 of a yaw step per 60 fps frame', () => {
    const r = easeArmRotation(rot(0, 0), rot(0, 10), FRAME);
    expect(r.yaw).toBeCloseTo(10 * Math.fround(50 * Math.fround(FRAME)), 3);
    expect(r.pitch).toBeCloseTo(0, 9);
  });

  it('jumps to the target when speed x dt reaches 1, and when equal', () => {
    const q = quatInterpTo(
      rotatorQuat(rot(0, 0)),
      rotatorQuat(rot(0, 90)),
      0.1,
      50
    );
    expect(q).toEqual(rotatorQuat(rot(0, 90)));
    const t = rotatorQuat(rot(-30, 45));
    expect(quatInterpTo(t, t, FRAME, 50)).toEqual(t);
  });

  it('substeps a long frame toward a moving target (CameraLagMaxTimeStep 1/60)', () => {
    // Over a 1/30 s frame: two pieces, each easing toward a target that has
    // moved half the way, so it ends nearer than one 1/30 s ease (alpha 1).
    const r = easeArmRotation(
      rot(0, 0),
      rot(0, 20),
      2 * CAMERA_LAG_MAX_TIME_STEP
    );
    expect(r.yaw).toBeGreaterThan(15);
    expect(r.yaw).toBeLessThan(20);
    // 0.833 of 10, then 0.833 of the way from there to 20.
    const a = Math.fround(50 * CAMERA_LAG_MAX_TIME_STEP);
    expect(r.yaw).toBeCloseTo(10 * a + (20 - 10 * a) * a, 2);
  });

  it('takes the short way across +-180', () => {
    const r = easeArmRotation(rot(0, 175), rot(0, -175), FRAME);
    expect(Math.abs(Math.abs(r.yaw) - 180)).toBeLessThan(5);
  });
});

function box(min: number[], max: number[]): HullCollider {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const points = [
    [x0, y0, z0],
    [x1, y0, z0],
    [x1, y1, z0],
    [x0, y1, z0],
    [x0, y0, z1],
    [x1, y0, z1],
    [x1, y1, z1],
    [x0, y1, z1],
  ];
  const faces = [
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2,
    3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
  ];
  return {
    body: { points: new Float64Array(points.flat()), faces },
    t: [0, 0, 0],
    q: [0, 0, 0, 1],
    s: [1, 1, 1],
    info: { source: 'fixture', flags: 0 },
  };
}

describe('rotation lag in the session', () => {
  const session = () => {
    const set = emptyColliderSet();
    set.hulls.push(box([-3e5, -3e5, -1000], [3e5, 3e5, 0]));
    const s = driveSession({
      world: new ExactCollisionWorld(set),
      chassisId: 'BP_Module_Tyr_Chassis.0',
      torsoId: 'BP_Module_Pursuer_Torso.0',
      spawn: { x: 0, y: 0, z: 700.5 },
      mapId: 'FiringRange',
    });
    for (let i = 0; i < 30; i++)
      s.update(FRAME, { ...NO_INPUT, viewPitch: -40 });
    return s;
  };

  it('a 10 degree a frame yaw flick leaves the camera 1.7 to 2.0 degrees behind, then settles', () => {
    const s = session();
    const behind: number[] = [];
    let yaw = 0;
    for (let f = 0; f < 20; f++) {
      if (f < 8) yaw += 10;
      const input = { ...NO_INPUT, viewPitch: -40, viewYaw: yaw };
      s.update(FRAME, input);
      behind.push(yaw - s.cameraRotation(input).yaw);
      // The drawn camera and the aim are the eased ones.
      const fwd = s.lastCamera!.forward;
      expect((Math.atan2(fwd.y, fwd.x) * 180) / Math.PI).toBeCloseTo(
        s.cameraRotation(input).yaw,
        6
      );
    }
    expect(behind[0]).toBeGreaterThan(1.6);
    expect(behind[0]).toBeLessThan(1.7);
    for (let f = 2; f < 8; f++) {
      expect(behind[f]).toBeGreaterThan(1.95);
      expect(behind[f]).toBeLessThan(2.01);
    }
    expect(Math.abs(behind[19])).toBeLessThan(1e-3);
  });

  it('moves the robot by the control rotation, not the camera', () => {
    const s = session();
    const input = { ...NO_INPUT, forward: 1, viewPitch: -40, viewYaw: 30 };
    s.update(FRAME, input);
    expect(s.cameraRotation(input).yaw).toBeLessThan(26);
    const d = inputVector(input, s.movement.isFalling());
    expect((Math.atan2(d.y, d.x) * 180) / Math.PI).toBeCloseTo(30, 9);
  });

  it('starts on the control rotation after a respawn', () => {
    const s = session();
    s.update(FRAME, { ...NO_INPUT, viewPitch: -40, viewYaw: 90 });
    s.respawn();
    const input = { ...NO_INPUT, viewPitch: -40, viewYaw: 90 };
    expect(s.cameraRotation(input).yaw).toBe(90);
    s.update(FRAME, input);
    expect(s.cameraRotation(input).yaw).toBeCloseTo(90, 9);
  });
});
