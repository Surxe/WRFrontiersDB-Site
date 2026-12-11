/**
 * The shoulder swap and the camera switch on Z (camera/shoulder.ts;
 * findings/camera-shoulder-swap-2026-12-10.md, a static read): a tap
 * mirrors the socket offset's Y (a cut, the rotation lag restarting from
 * the arm's own rotation), holding Z 0.5 s switches shoulder/centre.
 *
 * Recordings (D31): none yet. Every recording so far is on the right
 * shoulder; the left one and the cut are read, not recorded.
 */
import { describe, expect, it } from 'vitest';
import {
  mirroredRig,
  ShoulderSwitchTrigger,
  shoulderSide,
  SWITCH_HOLD_SECONDS,
} from '../../src/scripts/movement/camera/shoulder';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import {
  emptyColliderSet,
  type HullCollider,
} from '../../src/scripts/movement/collision/exact/colliders';
import {
  parseTorsoCamera,
  torsosWithCamera,
} from '../../src/scripts/movement/data/torso_camera';
import { NO_INPUT } from '../../src/scripts/movement/input/input_state';
import type { MovementSession } from '../../src/scripts/movement/session';
import { sub, type Vec3 } from '../../src/scripts/movement/math/vec';
import { readTable } from './support/rules_fixture';
import { driveSession } from './support/drive_session';

const FRAME = 1 / 60;
const deg = (v: Vec3) => (Math.atan2(v.y, v.x) * 180) / Math.PI;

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

/** A Tyr with the Pursuer torso (the WAVENT takes' build) standing on a
 * flat floor, settled for half a second looking along +X, down 40. */
function standing(): MovementSession {
  const set = emptyColliderSet();
  set.hulls.push(box([-3e5, -3e5, -1000], [3e5, 3e5, 0]));
  const s = driveSession({
    world: new ExactCollisionWorld(set),
    chassisId: 'BP_Module_Tyr_Chassis.0',
    torsoId: 'BP_Module_Pursuer_Torso.0',
    spawn: { x: 0, y: 0, z: 700.5 },
    mapId: 'FiringRange',
  });
  for (let i = 0; i < 30; i++) s.update(FRAME, { ...NO_INPUT, viewPitch: -40 });
  return s;
}

describe('the left shoulder (SwitchViewShoulderCanceled, 0x1455a5bb0)', () => {
  const modules = readTable('CharacterModule');
  const torsos = torsosWithCamera(modules).map((id) =>
    parseTorsoCamera(modules, id)
  );

  it('mirrors every torso side rig: socket (X, -Y, Z), all else kept', () => {
    expect(torsos.length).toBeGreaterThan(40);
    for (const t of torsos) {
      const right = t.side!;
      const left = mirroredRig(right, -1);
      expect(left.socketOffset).toEqual({
        x: right.socketOffset.x,
        y: -right.socketOffset.y,
        z: right.socketOffset.z,
      });
      expect(left.targetOffset).toEqual(right.targetOffset);
      expect(left.targetArmLength).toBe(right.targetArmLength);
      expect(left.armLengthPitchModifier).toBe(right.armLengthPitchModifier);
      expect(shoulderSide(right)).toBe(1);
      expect(shoulderSide(left)).toBe(-1);
      expect(mirroredRig(right, 1)).toBe(right);
    }
  });

  it('changes nothing in the centre rigs (socket Y 0 in every torso)', () => {
    for (const t of torsos) {
      if (!t.central) continue;
      expect(t.central.socketOffset.y).toBe(0);
      expect(shoulderSide(mirroredRig(t.central, -1))).toBe(1);
    }
  });
});

describe("Z's hold trigger (IA_SwitchViewShoulder: Hold 0.5 s, one shot)", () => {
  const run = (frames: boolean[], dt = FRAME) => {
    const t = new ShoulderSwitchTrigger();
    return frames.map((down) => t.tick(down, dt));
  };

  it('a tap swaps on the frame it is released', () => {
    const out = run([...Array(10).fill(true), false, false]);
    expect(out.slice(0, 10).every((a) => a === null)).toBe(true);
    expect(out[10]).toBe('swap');
    expect(out[11]).toBeNull();
  });

  it('a press seen for a single frame still swaps', () => {
    expect(run([true, false])).toEqual([null, 'swap']);
  });

  it('held 0.5 s switches the rig once, on the frame the float held time reaches it, and its release does not swap', () => {
    const out = run([...Array(60).fill(true), false]);
    const fired = out.flatMap((a, i) => (a ? [[a, i]] : []));
    // The frame where the summed float frame times first reach 0.5 s.
    let held = 0;
    let frame = -1;
    for (let i = 0; i < 60 && frame < 0; i++) {
      held = Math.fround(held + Math.fround(FRAME));
      if (held >= SWITCH_HOLD_SECONDS) frame = i;
    }
    expect(frame).toBeGreaterThanOrEqual(29);
    expect(frame).toBeLessThanOrEqual(30);
    expect(fired).toEqual([['switchRig', frame]]);
  });

  it('counts the frame time, not frames (30 fps: 15 frames)', () => {
    const out = run([...Array(16).fill(true)], 1 / 30);
    expect(out.indexOf('switchRig')).toBe(out.length - 2);
  });
});

describe('the swap in the session', () => {
  it('places the camera mirrored about the view through the arm origin', () => {
    const r = standing();
    const l = standing();
    l.swapShoulder();
    const input = { ...NO_INPUT, viewPitch: -40 };
    r.update(FRAME, input);
    l.update(FRAME, input);
    expect(r.shoulderSide).toBe(1);
    expect(l.shoulderSide).toBe(-1);
    const rc = r.lastCamera!;
    const lc = l.lastCamera!;
    expect(lc.socketOffset.y).toBe(-rc.socketOffset.y);
    expect(lc.socketOffset.z).toBe(rc.socketOffset.z);
    expect(lc.origin).toEqual(rc.origin);
    // Looking along +X: the view's right is +Y.
    const dr = sub(rc.location, rc.origin);
    const dl = sub(lc.location, lc.origin);
    expect(dr.y).toBeGreaterThan(500);
    expect(dl.y).toBeCloseTo(-dr.y, 6);
    expect(dl.x).toBeCloseTo(dr.x, 6);
    expect(dl.z).toBeCloseTo(dr.z, 6);
  });

  it('aims as far left of the crosshair on the left shoulder as right on the right', () => {
    const r = standing();
    const l = standing();
    l.swapShoulder();
    const input = { ...NO_INPUT, viewPitch: -40 };
    r.update(FRAME, input);
    l.update(FRAME, input);
    const here = r.movement.location;
    const yr = deg(sub(r.lastAim!.point, here));
    const yl = deg(sub(l.lastAim!.point, l.movement.location));
    expect(r.lastAim!.hit && l.lastAim!.hit).toBe(true);
    // findings/dash-camera-2026-12-07.md: 7 to 33 degrees at -35 to -80.
    expect(yr).toBeGreaterThan(5);
    expect(yr).toBeLessThan(40);
    expect(yl).toBeCloseTo(-yr, 6);
  });

  it('swaps back to the right on a second tap', () => {
    const s = standing();
    s.swapShoulder();
    s.swapShoulder();
    s.update(FRAME, { ...NO_INPUT, viewPitch: -40 });
    expect(s.shoulderSide).toBe(1);
    expect(s.lastCamera!.socketOffset.y).toBe(
      s.torsoCamera.side!.socketOffset.y
    );
  });

  it('starts the rotation lag from the arm rotation of the last update', () => {
    // A steady 10 degree a frame turn: 2.0 degrees behind; after a swap
    // the ease starts from the last control rotation, so 10 x (1 - 0.833).
    const turn = (swapAt: number | null) => {
      const s = standing();
      let yaw = 0;
      const behind: number[] = [];
      for (let f = 0; f < 10; f++) {
        if (f === swapAt) s.swapShoulder();
        yaw += 10;
        const input = { ...NO_INPUT, viewPitch: -40, viewYaw: yaw };
        s.update(FRAME, input);
        behind.push(yaw - s.cameraRotation(input).yaw);
      }
      return behind;
    };
    const plain = turn(null);
    const swapped = turn(6);
    expect(plain[6]).toBeGreaterThan(1.95);
    expect(swapped.slice(0, 6)).toEqual(plain.slice(0, 6));
    const alpha = Math.fround(50 * Math.fround(FRAME));
    expect(swapped[6]).toBeCloseTo(10 * (1 - alpha), 3);
    // Then it builds back to the steady lag.
    expect(swapped[9]).toBeGreaterThan(1.9);
  });

  it('leaves the camera spring alone', () => {
    const r = standing();
    const l = standing();
    l.swapShoulder();
    expect(l.lastCamera!.origin).toEqual(r.lastCamera!.origin);
    const input = { ...NO_INPUT, forward: 1, viewPitch: -40 };
    for (let i = 0; i < 20; i++) {
      r.update(FRAME, input);
      l.update(FRAME, input);
    }
    expect(l.lastCamera!.origin).toEqual(r.lastCamera!.origin);
  });

  it('a rig switch and a respawn put the right shoulder back', () => {
    const s = standing();
    s.swapShoulder();
    expect(s.shoulderSide).toBe(-1);
    s.setCameraRig('central');
    expect(s.shoulderSide).toBe(1);
    s.setCameraRig('side');
    expect(s.shoulderSide).toBe(1);
    s.swapShoulder();
    s.respawn();
    expect(s.shoulderSide).toBe(1);
  });
});

describe('drive mode: Z on the session, and the dash', () => {
  /** Drive mode's frame: Z's trigger, then the update (drive_mode.ts). */
  const frame = (
    s: MovementSession,
    t: ShoulderSwitchTrigger,
    z: boolean,
    input = { ...NO_INPUT, viewPitch: -40 }
  ) => {
    const a = t.tick(z, FRAME);
    if (a === 'swap') s.swapShoulder();
    else if (a === 'switchRig')
      s.setCameraRig(s.cameraRigKind === 'side' ? 'central' : 'side');
    s.update(FRAME, input);
  };

  it('a tap flips the side and a second tap flips it back; a hold switches to the centre', () => {
    const s = standing();
    const t = new ShoulderSwitchTrigger();
    const tap = () => {
      for (let i = 0; i < 6; i++) frame(s, t, true);
      frame(s, t, false);
    };
    tap();
    expect(s.shoulderSide).toBe(-1);
    expect(s.cameraRigKind).toBe('side');
    tap();
    expect(s.shoulderSide).toBe(1);
    tap();
    for (let i = 0; i < 40; i++) frame(s, t, true);
    frame(s, t, false);
    expect(s.cameraRigKind).toBe('central');
    expect(s.shoulderSide).toBe(1);
  });

  it('a standing dash goes right of the view on the right shoulder and as far left on the left', () => {
    const dashYaw = (swap: boolean) => {
      const s = standing();
      const t = new ShoulderSwitchTrigger();
      if (swap) {
        frame(s, t, true);
        frame(s, t, false);
      } else {
        frame(s, t, false);
        frame(s, t, false);
      }
      frame(s, t, false, { ...NO_INPUT, viewPitch: -40, dash: true });
      const d = s.robot.dash.direction;
      expect(Math.hypot(d.x, d.y)).toBeGreaterThan(0.99);
      return deg(d);
    };
    const right = dashYaw(false);
    const left = dashYaw(true);
    expect(right).toBeGreaterThan(5);
    expect(left).toBeCloseTo(-right, 6);
  });
});

describe('the camera reset (0x1453f8470): rig switch, respawn, spawn lock end', () => {
  // The 2026-12-10 takes (findings/camera-shoulder-windows-2026-12-10.md):
  // into and out of the centre the view cuts close behind the robot, then
  // pulls back to full distance over 62 to 74 frames; a shoulder tap does
  // not. The game's reset puts the arm at the capsule's top, still.
  const settledDistance = (s: MovementSession) =>
    Math.hypot(
      ...Object.values(sub(s.lastCamera!.location, s.movement.location))
    );
  const input = { ...NO_INPUT, viewPitch: -20 };

  it('starts the spring at the capsule top after a rig switch, then pulls back over about a second', () => {
    const s = standing();
    for (let i = 0; i < 120; i++) s.update(FRAME, input);
    s.setCameraRig('central');
    s.update(FRAME, input);
    const first = settledDistance(s);
    // The arm origin: the capsule top plus TargetOffset, plus one frame.
    const top = s.movement.location.z + s.movement.capsule.halfHeight;
    expect(
      s.lastCamera!.origin.z - (top + s.rig().targetOffset.z)
    ).toBeLessThan(30);
    const dist: number[] = [first];
    for (let f = 1; f < 180; f++) {
      s.update(FRAME, input);
      dist.push(settledDistance(s));
    }
    const end = dist[dist.length - 1];
    expect(end - first).toBeGreaterThan(150);
    // Most of the way back within 70 frames, as the takes.
    expect(dist[70]).toBeGreaterThan(first + 0.85 * (end - first));
    expect(dist[20]).toBeLessThan(first + 0.6 * (end - first));
  });

  it('a shoulder tap leaves the spring where it was (no pull-back)', () => {
    const s = standing();
    for (let i = 0; i < 120; i++) s.update(FRAME, input);
    const before = settledDistance(s);
    s.swapShoulder();
    s.update(FRAME, input);
    expect(Math.abs(settledDistance(s) - before)).toBeLessThan(1);
  });

  it('a respawn and the spawn lock end reset it too', () => {
    const set = emptyColliderSet();
    set.hulls.push(box([-3e5, -3e5, -1000], [3e5, 3e5, 0]));
    const s = driveSession({
      world: new ExactCollisionWorld(set),
      chassisId: 'BP_Module_Tyr_Chassis.0',
      torsoId: 'BP_Module_Pursuer_Torso.0',
      spawn: { x: 0, y: 0, z: 700.5 },
      mapId: 'FiringRange',
      spawnDuration: 0.5,
    });
    const originZ = () => s.lastCamera!.origin.z - s.movement.location.z;
    for (let i = 0; i < 29; i++) s.update(FRAME, input);
    expect(s.robot.spawnLocked).toBe(true);
    const risen = originZ();
    for (let i = 0; i < 3; i++) s.update(FRAME, input);
    expect(s.robot.spawnLocked).toBe(false);
    // Back near the capsule top, below where it had risen to.
    expect(originZ()).toBeLessThan(risen - 50);
    for (let i = 0; i < 120; i++) s.update(FRAME, input);
    const settled = originZ();
    s.respawn();
    s.update(FRAME, input);
    expect(originZ()).toBeLessThan(settled - 50);
  });
});
