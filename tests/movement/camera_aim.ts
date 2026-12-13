/**
 * The torso's camera rig, the crosshair trace and the dash's aim
 * (src/scripts/movement/camera/, findings/aim-point-and-camera.md), and the
 * firing-range D1b air dashes end to end.
 *
 * D1b: Loki legs with the Kernel torso (the game's "Decker", Ethan), right
 * shoulder camera, a standing jump, then Shift with no direction key. The
 * landing frames and peaks are the fixture's
 * (findings/data/d1b-air-dash-2026-12-02.json). The camera pitch is
 * measured from the lane's vanishing point in the frames around Shift
 * at the game's field of view (findings/d1b-lane-floor-2026-12-02.md), not
 * the fixture's range-based spans: they ignore the rig, and the far
 * readouts follow the focused target.
 *
 * Recordings (D31): file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-01/D1b-down20-Loki-max-1.mp4 and the other
 * D1b-down<felt>-Loki-max-1.mp4 in that folder (20 to 80).
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  AIM_TRACE_LENGTH,
  traceAim,
} from '../../src/scripts/movement/camera/aim_trace';
import {
  CameraSpring,
  dampingGain,
  restingArm,
} from '../../src/scripts/movement/camera/camera_spring';
import { parseCameraSpring } from '../../src/scripts/movement/data/camera_spring';
import {
  placeCamera,
  viewForward,
} from '../../src/scripts/movement/camera/spring_arm';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import {
  CHANNEL_PAWN,
  CHANNEL_VISIBILITY,
  emptyColliderSet,
  type HullCollider,
} from '../../src/scripts/movement/collision/exact/colliders';
import { collidersFromFile } from '../../src/scripts/movement/collision/export_loader';
import { parseCollisionFile } from '../../src/scripts/movement/data/collision_file';
import {
  chassisTorso,
  parseTorsoCamera,
  resolveTorso,
  torsosWithCamera,
} from '../../src/scripts/movement/data/torso_camera';
import { NO_INPUT } from '../../src/scripts/movement/input/input_state';
import {
  add,
  addScaled,
  size,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../src/scripts/movement/math/vec';
import { VERTICAL_FOV } from '../../src/scripts/map_viewer/drive/rig_camera';
import { DATA, driveSession } from './support/drive_session';
import { hasCollisionExport, loadMap, MAPS } from './support/map_world';
import { readTable } from './support/rules_fixture';

const LOKI_LEGS = 'BP_Module_Loki_Chassis.0';
const LOKI = 'BP_Module_Loki_Torso.0';
const KERNEL = 'BP_Module_Kernel_Torso.0';
const modules = readTable('CharacterModule') as Record<string, unknown>;

/** An axis-aligned box hull. */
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

function world(...boxes: HullCollider[]): ExactCollisionWorld {
  const set = emptyColliderSet();
  set.hulls.push(...boxes);
  return new ExactCollisionWorld(set);
}
const H = 3e5;
const floor = () => box([-H, -H, -1000], [H, H, 0]);

const pitchOf = (v: Vec3): number =>
  (Math.atan2(v.z, Math.hypot(v.x, v.y)) * 180) / Math.PI;

describe('torso camera data', () => {
  it('parses every torso; Decker is Kernel', () => {
    const torsos = torsosWithCamera(modules);
    expect(torsos.length).toBeGreaterThan(40);
    for (const id of torsos) parseTorsoCamera(modules, id);
    const side = parseTorsoCamera(modules, KERNEL).side;
    expect(side?.targetArmLength).toBe(2000);
    expect(side?.socketOffset).toEqual({ x: 0, y: 880, z: -150 });
    expect(side?.targetOffset).toEqual({ x: 0, y: 0, z: -160 });
  });

  it('resolves names and the chassis own torso', () => {
    expect(resolveTorso(modules, 'kernel')).toBe(KERNEL);
    expect(resolveTorso(modules, KERNEL)).toBe(KERNEL);
    expect(() => resolveTorso(modules, 'nope')).toThrow(/no torso/);
    expect(chassisTorso(modules, LOKI_LEGS)).toBe(LOKI);
    expect(chassisTorso(modules, 'BP_Module_Nope_Chassis.0')).toBeNull();
  });

  it('fails loudly without camera_parameters', () => {
    expect(() => parseTorsoCamera({ [KERNEL]: {} }, KERNEL)).toThrow(
      /no camera_parameters/
    );
  });
});

describe('camera rig', () => {
  // Camera minus arm at yaw 0, computed outside the Site from the exported
  // parameters and curves (Hermite keys, then the stock arm by hand).
  it.each([
    ['side', -75, 220.349, 800, 200.683],
    ['side', -30, -1006.08, 800, 217.418],
    ['side', 0, -1930, 800, -300],
    ['side', 45, -1467.867, 800, -1390.854],
    ['central', -75, 557.139, 0, 274.414],
    ['central', -30, -361.631, 0, 314.87],
    ['central', 0, -1246.435, 0, 0],
    ['central', 45, -1545.195, 0, -1241.1],
  ] as const)('Loki %s at pitch %d', (kind, pitch, x, y, z) => {
    const rig = parseTorsoCamera(modules, LOKI)[kind]!;
    const c = placeCamera(vec(0, 0, 0), { pitch, yaw: 0 }, rig);
    expect(c.location.x).toBeCloseTo(x, 1);
    expect(c.location.y).toBeCloseTo(y, 6);
    expect(c.location.z).toBeCloseTo(z, 1);
  });

  it('turns with the yaw and moves with the arm', () => {
    const rig = parseTorsoCamera(modules, LOKI).side!;
    const c = placeCamera(vec(10, 20, 30), { pitch: 0, yaw: 90 }, rig);
    expect(c.location.x).toBeCloseTo(10 - 800, 6);
    expect(c.location.y).toBeCloseTo(20 - 1930, 6);
    expect(c.location.z).toBeCloseTo(30 - 300, 6);
  });

  it('the probe stops the arm at a wall', () => {
    const rig = parseTorsoCamera(modules, LOKI).side!;
    const pawn = vec(0, 0, 2000);
    const wall = world(box([-2000, -H, -1000], [-1000, H, 1e4]));
    const c = placeCamera(pawn, { pitch: 0, yaw: 0 }, rig, wall);
    expect(c.probeHit).toBe(true);
    // The 100 cm sphere's centre, about its radius from the wall's face.
    expect(c.location.x).toBeGreaterThan(-905);
    expect(c.location.x).toBeLessThan(-890);
  });

  it('is 720 px focal length on a 1080 px high screen', () => {
    const focal = 540 / Math.tan((VERTICAL_FOV * Math.PI) / 360);
    expect(focal).toBeCloseTo(720, 6);
  });
});

describe('aim trace', () => {
  const rig = parseTorsoCamera(modules, KERNEL).side!;
  const pawn = vec(0, 0, 1700);
  const aim = (w: ExactCollisionWorld, pitch: number) => {
    const arm = restingArm(pawn, rig.targetOffset);
    const c = placeCamera(arm, { pitch, yaw: 0 }, rig, w);
    const a = traceAim(w, c.location, c.forward, pawn);
    return { c, a, dir: sub(a.point, pawn) };
  };

  it('a miss gives the end point, 2 km from the camera', () => {
    const { c, a } = aim(world(floor()), 10);
    expect(a.hit).toBe(false);
    expect(size(sub(a.point, c.location))).toBeCloseTo(AIM_TRACE_LENGTH, 4);
  });

  it('follows the view when the hit is far away', () => {
    const { a, dir } = aim(world(box([180000, -H, -H], [190000, H, H])), 5);
    expect(a.hit).toBe(true);
    const f = viewForward({ pitch: 5, yaw: 0 });
    const cos = (dir.x * f.x + dir.y * f.y + dir.z * f.z) / size(dir);
    expect((Math.acos(cos) * 180) / Math.PI).toBeLessThan(1);
  });

  it('skips what is between the camera and the robot', () => {
    const { c } = aim(world(floor()), 0);
    const mid = c.location.x / 2;
    const y = c.location.y;
    const pillar = box([mid - 50, y - 50, 1000], [mid + 50, y + 50, 3000]);
    const a = traceAim(world(pillar), c.location, c.forward, pawn);
    expect(a.hit).toBe(false);
  });

  // The Visibility channel (findings/aim-trace-boundary-2026-12-10.md): a
  // collider that ignores it (the export's visibility_ignore, e.g. the
  // Firing Range's boundary mesh) does not stop the aim; an ordinary one
  // does; a Visibility-only one stops the aim but not the robot.
  describe('the Visibility channel', () => {
    const wallAt = (x0: number, x1: number, channels?: number) => {
      const b = box([x0, -H, -H], [x1, H, H]);
      return { ...b, info: { ...b.info, channels } };
    };
    const behind = () => wallAt(180000, 190000);

    it('passes through a wall that ignores Visibility to what is behind', () => {
      const w = world(wallAt(20000, 21000, CHANNEL_PAWN), behind());
      const { a } = aim(w, 0);
      expect(a.hit).toBe(true);
      expect(a.point.x).toBeCloseTo(180000, 3);
    });

    it('stops on an ordinary wall', () => {
      const w = world(wallAt(20000, 21000), behind());
      const { a } = aim(w, 0);
      expect(a.hit).toBe(true);
      expect(a.point.x).toBeCloseTo(20000, 3);
    });

    it('stops on a Visibility-only wall, which the robot passes', () => {
      const w = world(wallAt(20000, 21000, CHANNEL_VISIBILITY), behind());
      const { a } = aim(w, 0);
      expect(a.point.x).toBeCloseTo(20000, 3);
      const capsule = { radius: 300, halfHeight: 600 };
      expect(
        w.sweepCapsule(vec(0, 0, 1700), vec(30000, 0, 1700), capsule)
      ).toBeNull();
      expect(w.overlapCapsule(vec(20500, 0, 1700), capsule)).toBe(false);
      // The movement's line traces are the robot's channel.
      expect(w.lineTrace(vec(0, 0, 1700), vec(30000, 0, 1700))).toBeNull();
      expect(
        w.lineTrace(vec(0, 0, 1700), vec(30000, 0, 1700), 'visibility')
      ).not.toBeNull();
    });

    it('a Visibility-ignoring wall still blocks the robot', () => {
      const w = world(wallAt(20000, 21000, CHANNEL_PAWN));
      const capsule = { radius: 300, halfHeight: 600 };
      const hit = w.sweepCapsule(vec(0, 0, 1700), vec(30000, 0, 1700), capsule);
      expect(hit?.location.x).toBeCloseTo(19700, 0);
    });
  });

  // The spring holds the camera high over the robot, so the floor hit seen
  // from the capsule is shallower than the view.
  it.each([-20, -30, -60])('looking down %d: shallower than the view', (p) => {
    const { a, dir } = aim(world(floor()), p);
    expect(a.hit).toBe(true);
    expect(pitchOf(dir)).toBeGreaterThan(p);
  });
});

describe.skipIf(!hasCollisionExport)("the export's Visibility channel", () => {
  // findings/aim-trace-boundary-2026-12-10.md: the Firing Range's boundary
  // mesh (SM_FiringRangeBoundaries, 14 boxes) and its InvisibleWall volumes
  // ignore Visibility; three QueryOnly PhysicsBody volumes high over the
  // range block only Visibility.
  it('Firing Range: the boundary ignores Visibility, three volumes block only it', () => {
    const map = MAPS.find((m) => m.id === 'FiringRange')!;
    const bytes = fs.readFileSync(path.join(DATA, map.files.collision!));
    const file = parseCollisionFile(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    );
    const { set } = collidersFromFile(file, {
      mode: map.modes[0]?.id ?? null,
      lighting: null,
    });
    const all = [
      ...set.boxes,
      ...set.hulls,
      ...set.meshes,
      ...set.heightfields,
    ];
    const boundary = all.filter((c) => c.info.flags & file.flags.boundary);
    expect(boundary.length).toBeGreaterThan(0);
    for (const c of boundary) expect(c.info.channels).toBe(CHANNEL_PAWN);
    const only = all.filter((c) => c.info.channels === CHANNEL_VISIBILITY);
    expect(only.map((c) => c.info.source)).toEqual([
      'BlockingVolume/BrushComponent0',
      'BlockingVolume/BrushComponent0',
      'BlockingVolume/BrushComponent0',
    ]);
    // Everything else blocks both.
    expect(all.filter((c) => c.info.channels === CHANNEL_PAWN).length).toBe(18);
  });
});

describe.skipIf(!hasCollisionExport)('long line traces', () => {
  // Walking a long ray in segments must not change its result.
  it.each(['CrashSite', 'EM3', 'Terminus'])(
    '%s: as the one-box trace',
    (id) => {
      const { world: w, starts } = loadMap(MAPS.find((m) => m.id === id)!);
      type Trace = (a: Vec3, b: Vec3, segment?: number) => unknown;
      const trace = (w as unknown as { trace: Trace }).trace.bind(w);
      const p = starts[0].location;
      for (let yaw = 7; yaw < 360; yaw += 90)
        for (const pitch of [-60, -15, -3, 10]) {
          const f = viewForward({ pitch, yaw });
          const end = vec(p.x + f.x * 2e5, p.y + f.y * 2e5, p.z + f.z * 2e5);
          expect(trace(p, end)).toEqual(trace(p, end, Infinity));
        }
    },
    60000
  );
});

/** Jump, dash `wait` frames after the jump input, and fly to the landing. */
function airDash(pitch: number, wait: number, focusM: number | null = null) {
  const s = driveSession({
    world: world(floor()),
    chassisId: LOKI_LEGS,
    torsoId: KERNEL,
    spawn: vec(0, 0, 700.5),
    mapId: 'FiringRange',
  });
  const view = { ...NO_INPUT, viewPitch: pitch };
  for (let i = 0; i < 30; i++) s.update(1 / 60, view);
  s.movement.params.gravityScale = 1; // a later jump (G1, G2)
  let peak = 0;
  let frames = -1;
  const cameraHeights: number[] = [];
  for (let f = 0; f < wait + 200; f++) {
    if (focusM !== null)
      s.focus = addScaled(
        s.movement.location,
        viewForward({ pitch: 0, yaw: 0 }),
        focusM * 100
      );
    s.update(1 / 60, {
      ...view,
      jump: f < 3,
      dash: f >= wait && f < wait + 3,
    });
    cameraHeights.push(s.lastCamera!.location.z);
    if (f <= wait || frames >= 0) continue;
    peak = Math.max(peak, size(s.movement.velocity) * 0.036);
    if (!s.movement.isFalling()) frames = f - wait;
  }
  if (frames >= 0) return { frames, peak, cameraHeights };
  throw new Error('did not land');
}

describe('camera spring', () => {
  const data = parseCameraSpring(readTable('Character'));
  const rig = parseTorsoCamera(modules, KERNEL).side!;
  const view = { pitch: -5.9, yaw: 30 };

  it('rests 1050 cm over the target offset, at any yaw', () => {
    const s = new CameraSpring(data, ZERO, rig.targetOffset);
    for (let i = 0; i < 60; i++) s.update(1 / 60, ZERO, view, rig.targetOffset);
    expect(s.arm.x).toBeCloseTo(0, 6);
    expect(s.arm.y).toBeCloseTo(0, 6);
    expect(s.arm.z).toBeCloseTo(1050 - 160, 6);
  });

  // D1b-down20's first frames: the robot's feet on screen put the camera
  // about 11 to 14.5 m above the floor.
  it('puts the resting camera at the recorded height', () => {
    const pawn = vec(0, 0, 700);
    const c = placeCamera(restingArm(pawn, rig.targetOffset), view, rig);
    expect(c.location.z).toBeGreaterThan(1100);
    expect(c.location.z).toBeLessThan(1500);
  });

  it('trails a rising pawn and settles again', () => {
    const s = new CameraSpring(data, ZERO, rig.targetOffset);
    let pawn = ZERO;
    for (let i = 0; i < 30; i++) {
      pawn = add(pawn, vec(0, 0, 20));
      s.update(1 / 60, pawn, view, rig.targetOffset);
    }
    expect(s.arm.z - pawn.z).toBeLessThan(1050 - 160);
    for (let i = 0; i < 600; i++)
      s.update(1 / 60, pawn, view, rig.targetOffset);
    expect(s.arm.z - pawn.z).toBeCloseTo(1050 - 160, 0);
  });
});

describe('D1b air dashes', () => {
  it('lands sooner the steeper the aim (felt 20 to 50)', () => {
    const frames = [-5.9, -13.5, -25.1].map((p) => airDash(p, 78).frames);
    expect(frames[0]).toBeGreaterThan(frames[1]);
    expect(frames[1]).toBeGreaterThan(frames[2]);
  });

  // Felt pitch and dash, measured pitch, jump to Shift, focus distance (the
  // recorded readout, m; felt 60 to 80 had none: the readout was the
  // floor's), Shift to landing. The readout refreshes every 6 frames. Felt
  // 80's landings are re-read (the first read took the ground dash's end).
  it.each([
    ['20 1', -5.9, 85, 445, 118],
    ['20 2', -5.8, 82, 302, 123],
    ['30 1', -7.0, 76, 382, 116],
    ['30 2', -7.0, 73, 732, 121],
    ['40 1', -13.5, 83, 583, 88],
    ['40 2', -13.5, 82, 456, 86],
    ['50 1', -25.1, 73, 327, 69],
    ['50 2', -25.1, 72, 222, 66],
    ['60 1', -28.0, 71, null, 71],
    ['60 2', -28.0, 78, null, 72],
    ['70 1', -40.4, 84, null, 62],
    ['70 2', -40.4, 88, null, 56],
    ['80 1', -56.2, 88, null, 51],
    ['80 2', -56.2, 81, null, 51],
  ] as const)('%s lands as recorded', (_, p, wait, focus, land) => {
    expect(Math.abs(airDash(p, wait, focus).frames - land)).toBeLessThanOrEqual(
      5
    );
  });

  // Camera height over the floor, m, at frames after Shift, from the lane's
  // 10 m grid (findings/data/d1b-camera-track-2026-12-02.json).
  it.each<[string, number, number, number | null, number[][]]>([
    [
      '20.1',
      -5.9,
      85,
      445,
      [
        [30, 31.6],
        [45, 32.3],
        [60, 32.0],
        [75, 29.9],
        [90, 26.3],
        [120, 17.6],
      ],
    ],
    [
      '40.1',
      -13.5,
      83,
      583,
      [
        [30, 32.5],
        [45, 32.1],
        [60, 29.9],
        [75, 26.2],
        [90, 20.8],
        [120, 16.5],
      ],
    ],
    [
      '70.1',
      -40.4,
      84,
      null,
      [
        [30, 34.0],
        [45, 31.3],
        [60, 24.8],
        [75, 21.1],
        [90, 20.4],
        [120, 18.6],
      ],
    ],
    [
      '80.2',
      -56.2,
      81,
      null,
      [
        [30, 33.2],
        [45, 28.6],
        [60, 23.2],
        [75, 21.7],
        [90, 20.0],
        [120, 18.9],
      ],
    ],
  ])(
    '%s: the camera height follows the recording',
    (_, p, wait, focus, pts) => {
      const heights = airDash(p, wait, focus).cameraHeights;
      for (const [f, h] of pts)
        expect(Math.abs(heights[wait + f] / 100 - h)).toBeLessThan(1.5);
    }
  );

  it('damping gain: 1 to 15000 cm/s2, then towards 2', () => {
    expect(dampingGain(15000)).toBe(1);
    expect(dampingGain(15001)).toBeCloseTo(1, 4);
    expect(dampingGain(45000)).toBeCloseTo(2 / (1 + Math.exp(-1)), 6);
    expect(dampingGain(1e7)).toBeCloseTo(2, 6);
  });

  it('a focused actor far away makes the aim follow the view', () => {
    const rig = parseTorsoCamera(modules, KERNEL).side!;
    const pawn = vec(0, 0, 1700);
    const c = placeCamera(
      restingArm(pawn, rig.targetOffset),
      { pitch: -25, yaw: 0 },
      rig
    );
    const w = world(floor());
    const far = vec(33000, 0, 700);
    const yaw = (focus: Vec3 | null) => {
      const a = traceAim(w, c.location, c.forward, pawn, focus);
      return Math.atan2(a.point.y - pawn.y, a.point.x - pawn.x);
    };
    const a = traceAim(w, c.location, c.forward, pawn, far);
    expect(size(sub(a.point, a.start))).toBeCloseTo(size(sub(far, a.start)), 3);
    expect(Math.abs(yaw(far))).toBeLessThan(Math.abs(yaw(null)) / 3);
  });
});
