/**
 * The leg stepping fed from a driven robot (rules/mesh_pose/legs/, with
 * the chassis's Control Rig): where the drawn feet are against the floor
 * while it walks, stops, turns in place, climbs a slope and jumps, and that
 * the movement never reads them. Worked from the code
 * (findings/leg-live-2026-12-12.md); the footfall timing against the
 * recordings is in leg_recordings.ts.
 */
import { describe, expect, it } from 'vitest';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import {
  emptyColliderSet,
  type HullCollider,
} from '../../src/scripts/movement/collision/exact/colliders';
import { chassisRig } from '../../src/scripts/movement/data/chassis_rig';
import {
  transform,
  transformPosition,
} from '../../src/scripts/movement/math/transform';
import { sub, vec, type Vec3 } from '../../src/scripts/movement/math/vec';
import type { InputState } from '../../src/scripts/movement/input/input_state';
import { RobotLegs } from '../../src/scripts/movement/rules/mesh_pose/legs/robot_legs';
import type { MovementSession } from '../../src/scripts/movement/session';
import { driveSession, readModel } from './support/drive_session';
import {
  chassisAnim,
  FLOOR,
  LOKI,
  ramp,
  readTable,
  restingZ,
} from './support/rules_fixture';
import { rigProgram } from './support/rig_frames';

const DT = 1 / 60;

/** A seeded random, so a run repeats. */
function seeded(seed = 1): () => number {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

export function legsOn(session: MovementSession, chassisId = LOKI): RobotLegs {
  const rig = chassisRig(
    chassisId,
    readTable('CharacterModule'),
    readTable('ChassisAnimation')
  );
  return new RobotLegs({
    robot: session.robot,
    settings: chassisAnim(chassisId),
    rig,
    program: rigProgram(rig.rigId),
    bones: readModel(chassisId).bones.map((b) => ({
      ...b,
      scale: b.scale ?? [1, 1, 1],
    })),
    random: seeded(),
  });
}

const still = (yaw = 0): InputState => ({
  forward: 0,
  right: 0,
  viewYaw: yaw,
  viewPitch: -15,
  jump: false,
  dash: false,
});

interface Frame {
  t: number;
  mode: string;
  phase: number;
  /** Which foot steps (true: the right one). */
  right: boolean;
  /** The drawn foot bones' height over the floor below them, less their
   * height in the reference pose, cm: left, right. */
  lift: [number, number];
  speed: number;
}

/** Drive `seconds` with the input of each time; the floor's height under a
 * point is `floorZ`. */
function drive(
  session: MovementSession,
  legs: RobotLegs,
  seconds: number,
  inputAt: (t: number) => InputState,
  floorZ: (p: Vec3) => number = () => 0
): Frame[] {
  const names = [legs.stepping.body.left.bone, legs.stepping.body.right.bone];
  const ref = names.map((n) => legs.rig.restBone(n)!.Translation.z);
  const frames: Frame[] = [];
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    const t = i * DT;
    session.update(DT, inputAt(t));
    legs.update(DT);
    const pose = session.robot.meshPose!.pose;
    const mesh = transform([...pose.rotation], pose.location);
    const lift = names.map((n, k) => {
      const p = transformPosition(mesh, legs.rig.posedBone(n)!.Translation);
      return p.z - floorZ(p) - ref[k];
    }) as [number, number];
    const { body } = legs.stepping;
    frames.push({
      t,
      mode: body.mode,
      phase: body.step.phase,
      right: body.step.right,
      lift,
      speed: Math.hypot(
        session.movement.velocity.x,
        session.movement.velocity.y
      ),
    });
  }
  return frames;
}

const flat = () => {
  const world = new ExactCollisionWorld({
    ...emptyColliderSet(),
    hulls: [FLOOR],
  });
  const session = driveSession({
    world,
    chassisId: LOKI,
    spawn: vec(0, 0, restingZ(0)),
  });
  return { session, legs: legsOn(session) };
};

/** The standing foot's lift while walking slower than a run. */
const standingLift = (frames: Frame[]) =>
  frames
    .filter((f) => f.mode === 'walk' && f.speed < 1500 && f.t > 0.3)
    .map((f) => f.lift[f.right ? 0 : 1]);

const worst = (xs: number[]) => Math.max(...xs.map(Math.abs));

describe('legs on a flat floor (Loki)', () => {
  it('stand still: both feet on the floor in the reference pose', () => {
    const { session, legs } = flat();
    const frames = drive(session, legs, 2, () => still());
    // The spawn starts in the air: it drops onto the floor.
    expect(
      frames.filter((f) => f.t > 0.2).every((f) => f.mode === 'stand')
    ).toBe(true);
    const last = frames[frames.length - 1];
    expect(worst(last.lift)).toBeLessThan(1);
  });

  it('walk: the feet take turns, the standing one stays down', () => {
    const { session, legs } = flat();
    // A short walk: Loki starts to run (MaxWalkingSpeed 1600) after 1.2 s.
    const frames = drive(session, legs, 3, (t) =>
      t > 0.3 && t < 1.1 ? { ...still(), forward: 1 } : still()
    );
    const swaps = frames.filter(
      (f, i) => i > 0 && f.right !== frames[i - 1].right
    );
    expect(swaps.length).toBeGreaterThanOrEqual(2);
    // Measured 2026-12-12: up to 61 cm while the mesh pitches forward,
    // accelerating (open: findings/leg-live-2026-12-12.md section 9).
    expect(worst(standingLift(frames))).toBeLessThan(70);
    const last = frames[frames.length - 1];
    expect(last.mode).toBe('stand');
    expect(worst(last.lift)).toBeLessThan(3);
  });

  it('turn on the spot: the feet stay where they stood', () => {
    // The movement never turns a robot that stands still; the capsule is
    // turned by hand. The feet are carried in the world while the mesh
    // moves (0x1453a89f0).
    const { session, legs } = flat();
    drive(session, legs, 1, () => still());
    for (let i = 1; i <= 30; i++) {
      session.movement.setYaw(i);
      drive(session, legs, DT, () => still(i));
    }
    const frames = drive(session, legs, 3, () => still(30));
    expect(worst(frames[frames.length - 1].lift)).toBeLessThan(3);
  });

  it('jump: the feet push off, hang in the air, then stand', () => {
    const { session, legs } = flat();
    const frames = drive(session, legs, 6, (t) => ({
      ...still(),
      jump: t > 0.5 && t < 0.6,
    }));
    const modes = frames
      .filter((f) => f.t > 0.2)
      .map((f) => f.mode)
      .filter((m, i, a) => i === 0 || m !== a[i - 1]);
    expect(modes).toEqual(['stand', 'air', 'stand']);
    // The jump pushes off before the legs leave the floor.
    const jumped = frames.findIndex((f) => f.speed === 0 && f.t > 0.5);
    const air = frames.findIndex((f) => f.mode === 'air' && f.t > 0.1);
    expect(air).toBeGreaterThan(jumped);
    // Open: landed from a jump in place, the feet stay where they hung
    // until the robot walks (findings/leg-live-2026-12-12.md section 9).
  });

  it('jump and strafe: the hanging feet trail, but stay under the hips', () => {
    // Strafing turns the robot; the feet hang on springs in the world and
    // trail it. Worst angle from straight down, measured 2026-12-12: 51
    // degrees (right foot, D, 60 fps), 65 without the sway's last step over the
    // whole update (sway.ts, `0x1453c4afe`).
    for (const key of [1, -1]) {
      const { session, legs } = flat();
      let worstAngle = 0;
      for (let i = 0; i < Math.round(4 / DT); i++) {
        const t = i * DT;
        session.update(DT, {
          ...still(),
          right: t > 0.9 && t < 2.5 ? key : 0,
          jump: t > 0.5 && t < 0.6,
        });
        legs.update(DT);
        const { body } = legs.stepping;
        if (body.mode !== 'air') continue;
        for (const foot of [body.left, body.right]) {
          const d = sub(foot.now.Translation, body.hip(foot));
          worstAngle = Math.max(
            worstAngle,
            (Math.atan2(Math.hypot(d.x, d.y), -d.z) * 180) / Math.PI
          );
        }
      }
      expect(worstAngle).toBeLessThan(55);
    }
  });
});

describe('legs on a 20-degree slope (Loki)', () => {
  it('walk up it and stop: the standing foot stays on the slope', () => {
    const tan = Math.tan((20 * Math.PI) / 180);
    const slope: HullCollider = ramp(
      500,
      20000,
      -5000,
      5000,
      0,
      19500 * tan,
      -100
    );
    const world = new ExactCollisionWorld({
      ...emptyColliderSet(),
      hulls: [FLOOR, slope],
    });
    const session = driveSession({
      world,
      chassisId: LOKI,
      spawn: vec(0, 0, restingZ(0)),
    });
    const legs = legsOn(session);
    const floorZ = (p: Vec3) =>
      p.x <= 500 ? 0 : Math.min(p.x - 500, 19500) * tan;
    const frames = drive(
      session,
      legs,
      4,
      (t) => (t > 0.3 && t < 2.2 ? { ...still(), forward: 1 } : still()),
      floorZ
    );
    // Open: walking up it the movement's sway drags the whole mesh down by
    // up to DragDownToFootsClamp (300 cm), and the feet leave the slope
    // (findings/leg-live-2026-12-12.md section 9). Stopped, they stand on it.
    const last = frames[frames.length - 1];
    expect(last.mode).toBe('stand');
    expect(worst(last.lift)).toBeLessThan(20);
  });
});

describe('the movement never reads the legs', () => {
  it('a walk and a jump move the robot the same with and without them', () => {
    const run = (withLegs: boolean) => {
      const { session, legs } = flat();
      const out: number[] = [];
      for (let i = 0; i < 180; i++) {
        const t = i * DT;
        session.update(DT, {
          ...still(t * 20),
          forward: t < 2 ? 1 : 0,
          jump: t > 1 && t < 1.1,
        });
        if (withLegs) legs.update(DT);
        const { x, y, z } = session.movement.location;
        const pose = session.robot.meshPose!.pose;
        out.push(x, y, z, ...pose.rotation, pose.location.z);
      }
      return out;
    };
    expect(run(true)).toEqual(run(false));
  });
});
