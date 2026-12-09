/**
 * Firing-range techs (surf, wave dash takes 1 to 3, surf dash) with the view
 * measured per frame: findings/wave-dash-2026-12-02.md. Nothing is tuned to
 * the speeds. Measured inputs: keys, view, HUD activation frames, fuel
 * gauge, the focused target's distance. The focus trails the view by
 * FOCUS_DELAY frames (the game's tick order,
 * findings/update-order-2026-12-03.md; found first on take 3, takes 1 and 2
 * held out). Inferred: surf's dash before the recording.
 *
 * Recordings (D31; links are comments, the tests never read the videos; on
 * Windows file:///C:/os-shared/... in place of file:///mnt/os-shared/...).
 * Main cases with no test here yet:
 * - fall off a ledge: file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/G1-Loki-max-1.mp4 (to -3),
 *   file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-01/G1-respawn-Loki-max-1.mp4; no end-to-end test;
 * - wave, no surf start (2026-12-04, first choice, no repeated frames, dashes
 *   377 to 1085): file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/WAVENS-Tyr-max-3.mp4 (also -1, -2); no test;
 * - wave, no target (dashes 591 to 1028 unfocused):
 *   file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/WAVENT-Tyr-max-3.mp4 (also -4, -2); no test;
 * - dash while turning (dash 500, view 497 to 503):
 *   file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/SPIN-Tyr-max-7.mp4 (also -8); no test (its heading read is
 *   noisy; the aim frame is settled by the code, techs-linux-2026-12-04.md);
 * - dash cooldown (HUD blanks 141/213/288/361 and 177/249/325/405):
 *   file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/CD-gearhead-Tyr-max-1.mp4,
 *   file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/CD-none-Tyr-max-1.mp4; the sim uses that 1.2 s;
 * - camera sensitivity: file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/SENS-31-Tyr-max-1.mp4 (also 15, 62)
 *   with reads/mouse-2026-12-04.csv; not modelled;
 * - repulsor: tested below ("repulsor off the spawn"), file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/TECH-repulsor-Artemis-13-1.mp4.
 */
import { CAMERA_ROTATION_LAG_SPEED } from '../../src/scripts/movement/camera/rotation_lag';
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import { emptyColliderSet } from '../../src/scripts/movement/collision/exact/colliders';
import { NO_INPUT } from '../../src/scripts/movement/input/input_state';
import { size, vec } from '../../src/scripts/movement/math/vec';
import { driveSession } from './support/drive_session';
import { firingRangeStart } from './support/map_world';
import { box } from './support/rules_fixture';

interface Take {
  keys: Record<string, [number, number][]>;
  view: [number, number][];
  readout: [number, number][];
  gauge?: number[];
  dashes?: number[];
  far?: [number, number][];
}
const TECHS = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, 'reference/techs/techs-2026-11-29.json'),
    'utf-8'
  )
) as Record<'surf' | 'wave1' | 'wave2' | 'wave3' | 'sdash', Take>;

/** The overlay lights about 2 frames before the game reacts. */
const LAG = 2;
/** The lane's floor (SM_GridCube top). The spawn stands on SM_FR_Floor2,
 * 15 cm lower; between them, 8.25 m ahead, is a 1 m lip at 6774.9. */
const FLOOR = 6765;
/*
 * End to end on the map (findings/lane-step-2026-12-07.md). 8.25 m from the
 * spawn the lane starts with a lip 25 cm above the spawn's floor, a visible
 * blocking box. Met in the air just after a jump, it launches the robot:
 * while the Jump Jet holds WalkingModeBlockers it cannot land on the edge,
 * and WRF's falling ComputeSlideVector has no slope-boost guard (both read
 * statically, so the game would launch too). Wave take 3 does not meet it:
 * the robot stood 5.8 m behind the spawn at frame 0 (`start`), and clears
 * the lip. The surf dash starts 19 m left of the spawn (`start`). The other
 * takes do not start at the spawn either: wave 1 near the 200 m mark, wave 2
 * mid-lane, surf on the lane (frame 0 of each video). They run from the
 * spawn here and cross the lip 1.5 to 2.3 m up; the lane is flat after it,
 * so their checks hold, but their starts are not measured.
 */
/** Frames the focus trails the view (findings/update-order-2026-12-03.md). */
const FOCUS_DELAY = 2;
/** EnemyFocusDropOffAreaRadius, 0.3 of 1920 px, at F = 720 px. */
const RING = (0.3 * 1920) / 720;

interface Setup {
  chassisId: string;
  torsoId: string;
  /** A jump before the take: the robot is used, gravity scale 1.0. */
  priorJump?: boolean;
  priorDash?: boolean;
  /** Default `side`, the right shoulder: both takes' camera. */
  cameraRig?: 'side' | 'central';
  /** A dash cooldown other than the sim's (the HUD's 1.2 s), s. */
  cooldown?: number;
  /** Where the robot stands at frame 0, cm from the spawn (x, y): the
   * player had moved since spawning. Measured from the video's frame 0
   * (the lane lip's projection, findings/lane-step-2026-12-07.md). */
  start?: [number, number];
}

/** The map's collision and its "Firing Range" spawn (drive mode's
 * `spawn=1`), from the data: the takes start there, facing down the lane.
 * Loaded once. */
let range: ReturnType<typeof firingRangeStart> | null = null;

/** The arm's rotation lag per 60 fps frame: clamp(speed x dt, 0, 1). */
const EASE = Math.fround(CAMERA_ROTATION_LAG_SPEED * Math.fround(1 / 60));

/** Where a take runs: `map`, end to end on the Firing Range's collision
 * from its spawn; `flat`, the same start over a flat floor at the lane's
 * height (the movement model alone, without the lane's geometry). */
type Ground = 'map' | 'flat';

function run(take: Take, setup: Setup, ground: Ground = 'map') {
  range ??= firingRangeStart();
  const flat = emptyColliderSet();
  flat.hulls.push(box([-3e5, -3e5, FLOOR - 1000], [3e5, 3e5, FLOOR]));
  const [dx, dy] = setup.start ?? [0, 0];
  const s = driveSession({
    world: ground === 'map' ? range.world : new ExactCollisionWorld(flat),
    chassisId: setup.chassisId,
    torsoId: setup.torsoId,
    spawn: vec(
      range.spawn.x + dx,
      range.spawn.y + dy,
      ground === 'map' ? range.spawn.z : FLOOR + 715.5
    ),
    spawnYaw: range.yaw,
    mapId: 'FiringRange',
    cameraRig: setup.cameraRig ?? 'side',
  });
  // The view was tracked off the video: the rendered camera, which trails
  // the control rotation by the arm's rotation lag. The sim eases the
  // control rotation itself, so feed it the control rotation: each frame's
  // tracked change over the lag's ease (camera/rotation_lag.ts; 0.833 at
  // 60 fps). Takes from a mouse log (exact_recordings.ts) need no undoing.
  const control = take.view.map((v, i): [number, number] => {
    const p = take.view[Math.max(0, i - 1)];
    return [p[0] + (v[0] - p[0]) / EASE, p[1] + (v[1] - p[1]) / EASE];
  });
  const look = (f: number) => ({
    viewPitch: control[f][0],
    viewYaw: 90 - control[f][1],
  });
  const rest = { ...NO_INPUT, ...look(0) };
  const wait = (n: number, input = rest) => {
    for (let i = 0; i < n; i++) s.update(1 / 60, input);
  };
  wait(180);
  if (setup.priorJump) {
    wait(3, { ...rest, jump: true });
    wait(600);
  }
  if (setup.priorDash) {
    wait(3, { ...rest, forward: 1, dash: true });
    wait(597, { ...rest, forward: 1 });
    wait(1500);
  }
  // Nothing writes the gravity scale here: the Jump Jet does.
  const gravityAtStart = s.movement.params.gravityScale;
  const down = (key: string, f: number) =>
    (take.keys[key] ?? []).some(([a, b]) => f - LAG >= a && f - LAG <= b);
  if (setup.cooldown !== undefined)
    (s.robot.dash as { cooldown: number }).cooldown = setup.cooldown;
  const kmh: number[] = [];
  const jumps: number[] = [];
  let jetpack = '';
  const landings: number[] = [];
  let falling = s.movement.isFalling();
  const startY = s.movement.location.y;
  const travel: number[] = [];
  for (let f = 0; f < take.view.length; f++) {
    const target = take.far?.filter(([a]) => a <= f + 8).pop()?.[1];
    s.focus = null;
    if (target !== undefined) {
      // The target stands on the floor, below the camera.
      const below = Math.atan2(
        s.lastCamera!.location.z - FLOOR - 700,
        target * 100
      );
      const seen = take.view[Math.max(0, f - FOCUS_DELAY)][0];
      const start = s.lastAim!.start;
      if (Math.tan(Math.abs((seen * Math.PI) / 180 + below)) < RING)
        s.focus = vec(start.x, start.y + target * 100, start.z);
    }
    if (take.gauge)
      s.robot.fuel.value = Math.fround(
        (take.gauge[f] / 100) * s.robot.fuel.maxValue
      );
    s.update(1 / 60, {
      ...look(f),
      forward: +down('W', f) - +down('S', f),
      right: +down('D', f) - +down('A', f),
      jump: down('Space', f),
      dash: take.dashes
        ? take.dashes.some((a) => f >= a && f < a + 6)
        : down('Shift', f),
    });
    if (s.robot.jetpack.state === 'jump' && jetpack !== 'jump') jumps.push(f);
    jetpack = s.robot.jetpack.state;
    const now = s.movement.isFalling();
    if (falling && !now) landings.push(f);
    falling = now;
    kmh.push(size(s.movement.velocity) * 0.036);
    travel.push((s.movement.location.y - startY) / 100);
  }
  const errors = take.readout.map(([f, v]) => kmh[f] - v);
  return {
    gravityAtStart,
    kmh,
    landings,
    jumps,
    travel,
    rms: Math.sqrt(errors.reduce((a, e) => a + e * e, 0) / errors.length),
    errors,
  };
}

const surf: Setup = {
  chassisId: 'BP_Module_Loki_Chassis.0',
  torsoId: 'BP_Module_Kernel_Torso.0',
  priorJump: true,
};

/** Lone surf: file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/TECH-surf-Loki-max-1.mp4 (no fresh-robot take:
 * block A was dropped, 2026-12-04). */
describe('surf (Loki)', () => {
  it('keeps its speed as recorded after an earlier ground dash', () => {
    const r = run(TECHS.surf, { ...surf, priorDash: true });
    expect(r.gravityAtStart).toBe(1);
    // The air phase, the slow part before; the push (3 km/h per frame) and
    // the landing brake also carry the input timing (1 to 3 frames).
    TECHS.surf.readout.forEach(([f], i) => {
      const limit = f >= 317 && f <= 491 ? 2.1 : f >= 497 && f < 533 ? 6 : 11;
      expect(Math.abs(r.errors[i])).toBeLessThan(limit);
      if (f >= 533) expect(Math.abs(r.errors[i])).toBeLessThan(1);
    });
    expect(Math.abs(r.landings[r.landings.length - 1] - 494)).toBeLessThan(5);
  });

  it('is about 8 km/h slow without one (the wait time is not left over)', () => {
    const r = run(TECHS.surf, surf);
    expect(r.kmh[318]).toBeLessThan(195); // 201 recorded
  });
});

const tyr: Setup = {
  chassisId: 'BP_Module_Tyr_Chassis.0',
  torsoId: 'BP_Module_Pursuer_Torso.0',
};

/** Take 3 starts 5.8 m behind the spawn and 4.6 m left of it (frame 0's
 * lip, +-0.3 m across the view's pitch and yaw, +-1.3 m in depth from the
 * camera's height). From the spawn itself the robot reaches the lip 4
 * frames after its jump, still skimming the floor, and is launched
 * (findings/lane-step-2026-12-07.md); from here it clears the lip at about
 * frame 262, as in the video (264 to 268). */
const wave3: Setup = { ...tyr, start: [460, -580] };

/** [recorded, simulated] peak of each dash (from 10 frames after it). */
const peaks = (take: Take, kmh: number[]): [number, number][] =>
  take.dashes!.map((a, i) => {
    const b = take.dashes![i + 1] ?? Infinity;
    const at = take.readout.filter(([f]) => f >= a + 10 && f < b);
    return [
      Math.max(...at.map(([, v]) => v)),
      Math.max(...at.map(([f]) => kmh[f])),
    ];
  });

/**
 * Surf into a chained wave: wave1 to wave3 are
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/TECH-wavedash-Tyr-max-1.mp4 (to -3).
 * Newer takes (free jump first, infinite fuel in the tests; not yet
 * tested): file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/TECH-wavedash-Tyr-max-6.mp4 (dashes 549 to 1281;
 * also -7; -4 has no free jump).
 */
describe('wave dash (Tyr)', () => {
  // Take, setup, tolerance of a peak (km/h), jumps chained, landings, ground.
  const cases: [keyof typeof TECHS, Setup, number, number, number[], Ground][] =
    [
      // Through dash 4 (dash 5 lands within one frame of view, not asserted).
      ['wave3', wave3, 6, 6, [231, 392, 528], 'flat'],
      // Held out: through dash 4; opening scale 1.0 and 1.2 both fit.
      ['wave1', tyr, 14, 6, [744], 'map'],
      // Held out: all six dashes; the last needs the HUD's 1.2 s cooldown.
      ['wave2', { ...tyr, priorJump: true }, 8, 6, [668, 884], 'map'],
    ];
  const check = (
    name: keyof typeof TECHS,
    setup: Setup,
    tolerance: number,
    n: number,
    lands: number[],
    ground: Ground,
    what: 'all' | 'peaks' | 'chain' = 'all'
  ) => {
    const take = TECHS[name];
    const r = run(take, setup, ground);
    if (what !== 'chain')
      for (const [seen, sim] of peaks(take, r.kmh))
        expect(Math.abs(sim - seen)).toBeLessThanOrEqual(tolerance);
    if (what === 'peaks') return;
    expect(r.jumps.length).toBe(
      Math.min(
        n,
        take.keys.Space.filter(([a]) => a + LAG < take.view.length).length
      )
    );
    for (const f of lands)
      expect(Math.min(...r.landings.map((l) => Math.abs(l - f)))).toBeLessThan(
        5
      );
  };
  it.each(
    cases.map((c) => ({
      name: c[0],
      where: c[5] === 'map' ? 'end to end' : 'flat',
      c,
    }))
  )('$name: peaks, jumps and landings ($where)', ({ c }) => check(...c));
  // End to end from its measured start: no launch at the lip, the chain as
  // recorded. Dash 4's peak was 6.2 km/h over (6 allowed) while the aim was
  // traced before the frame's move; traced after it, as the game does
  // (findings/dash-camera-2026-12-07.md), the peaks are within 6.
  it('wave3: jumps and landings end to end', () =>
    check('wave3', wave3, 6, 6, [231, 392, 528], 'map', 'chain'));
  it('wave3: peaks end to end', () =>
    check('wave3', wave3, 6, 6, [231, 392, 528], 'map', 'peaks'));

  // 100 m at about frame 390, 400 m at about 645 (+-15 frames each).
  const markers = (ground: Ground) => {
    const r = run(TECHS.wave3, wave3, ground);
    expect(Math.abs(r.travel[645] - r.travel[390] - 300)).toBeLessThan(35);
  };
  it('take 3 covers the floor markers as recorded (flat)', () =>
    markers('flat'));
  it('take 3 covers the floor markers as recorded (end to end)', () =>
    markers('map'));

  it('take 3 starts as a new robot', () => {
    expect(run(TECHS.wave3, wave3).gravityAtStart).toBe(Math.fround(1.2));
  });
});

/** file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/TECH-surfdash-Tyr-max-1.mp4 */
describe('surf dash (Tyr), through the fifth dash', () => {
  /** 19 m left of the spawn and 11 m behind it at frame 0, facing the
   * archetype targets (the "0m" text's projection, calibrated on take 3;
   * +-2 m). From the spawn itself the robot clips the corner of the block
   * right of the lane at the 300 m mark (Cube90) at frame 848, 11 m up,
   * and loses 19 km/h (findings/lane-step-2026-12-07.md). */
  const sdash: Setup = { ...tyr, start: [1900, -1090] };
  const check = (ground: Ground) => {
    const r = run(TECHS.sdash, sdash, ground);
    for (const [seen, sim] of peaks(TECHS.sdash, r.kmh))
      expect(Math.abs(sim - seen)).toBeLessThanOrEqual(8);
    expect(r.jumps.length).toBe(5);
  };
  it('peaks and jumps as recorded (flat)', () => check('flat'));
  it('peaks and jumps as recorded (end to end)', () => check('map'));
});

/** W2, not recorded: Ethan sees the legs turn to point along the wall
 * (findings/firing-range-rerecord-2026-12-02.md). */
describe('reversing into a wall (Loki)', () => {
  it.each([30, 45, 60])('turns along the wall from %d degrees', (angle) => {
    const set = emptyColliderSet();
    set.hulls.push(box([-3e5, -3e5, -1000], [3e5, 3e5, 0]));
    set.hulls.push(box([0, -3e5, -1000], [1000, 3e5, 1e5]));
    const s = driveSession({
      world: new ExactCollisionWorld(set),
      chassisId: 'BP_Module_Loki_Chassis.0',
      spawn: vec(-9000, -60000, 715.5),
      mapId: 'FiringRange',
      spawnYaw: angle + 180,
    });
    for (let f = 0; f < 660; f++)
      s.update(1 / 60, { ...NO_INPUT, forward: -1, viewYaw: angle + 180 });
    const v = s.movement.velocity;
    const fw = s.movement.forwardVector();
    expect(Math.abs(v.x)).toBeLessThan(0.02 * v.y);
    // The body, within 5 degrees of the wall (+Y).
    expect((Math.atan2(fw.y, fw.x) * 180) / Math.PI).toBeGreaterThan(85);
    expect((Math.atan2(fw.y, fw.x) * 180) / Math.PI).toBeLessThan(95);
  });
});

/**
 * G1b-firstjump-Loki-max-1 and G1b-bastion-firstjump-Loki-max-1 (readout
 * every 0.1 s): findings/gravity-scale-2026-12-01.md.
 * The Bastion take is Siren legs (Ethan; filed as Loki); its Jump Jet data
 * equals Loki's.
 */
/** Lone jump on a new robot: file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-01/G1b-firstjump-Loki-max-1.mp4,
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-01/G1b-bastion-firstjump-Loki-max-1.mp4. */
describe('gravity scale of a new robot (Loki)', () => {
  it('is 1.2 while the first Jump is powered, 1.0 after and later', () => {
    const set = emptyColliderSet();
    set.hulls.push(box([-3e5, -3e5, -1000], [3e5, 3e5, 0]));
    const s = driveSession({
      world: new ExactCollisionWorld(set),
      chassisId: 'BP_Module_Loki_Chassis.0',
      spawn: vec(0, 0, 715.5),
      mapId: 'FiringRange',
    });
    for (let i = 0; i < 120; i++) s.update(1 / 60, NO_INPUT);
    // Measured, range and Bastion: peak and landing (km/h), airtime and
    // takeoff to apex (s). The landing readout lags by up to 0.1 s.
    const measured = [
      {
        scale: Math.fround(1.2),
        peak: [42, 43],
        air: [3.23, 3.23],
        apex: [1.92, 1.94],
        land: [61, 63],
      },
      {
        scale: 1,
        peak: [53, 54],
        air: [3.68, 3.73],
        apex: [2.16, 2.17],
        land: [73, 77],
      },
    ];
    for (const m of measured) {
      let peak = 0;
      let off = -1;
      let land = -1;
      let apex = -1;
      let down = 0;
      for (let f = 0; f < 400; f++) {
        s.update(1 / 60, { ...NO_INPUT, jump: f < 3 });
        const vz = s.movement.velocity.z;
        if (s.robot.jetpack.state === 'jump')
          expect(s.movement.params.gravityScale).toBe(m.scale);
        else if (off >= 0) expect(s.movement.params.gravityScale).toBe(1);
        peak = Math.max(peak, vz * 0.036);
        if (off < 0 && vz > 1) off = f;
        if (off >= 0 && apex < 0 && vz <= 0) apex = (f - off) / 60;
        down = Math.max(down, -vz * 0.036);
        if (off >= 0 && land < 0 && f > off + 60 && !s.movement.isFalling())
          land = f;
      }
      const air = (land - off) / 60;
      expect(peak).toBeGreaterThan(m.peak[0] - 2);
      expect(peak).toBeLessThan(m.peak[1] + 2);
      expect(air).toBeGreaterThan(m.air[0] - 0.05);
      expect(air).toBeLessThan(m.air[1] + 0.05);
      expect(apex).toBeGreaterThan(m.apex[0] - 0.07);
      expect(apex).toBeLessThan(m.apex[1] + 0.07);
      expect(down).toBeGreaterThan(m.land[0]);
      expect(down).toBeLessThan(m.land[1] + 6);
    }
  });
});

/**
 * Repulsor off the spawn (Artemis L13, gear level unknown: its highest):
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/TECH-repulsor-Artemis-13-1.mp4
 * Start at the 0 m marker (8.25 m ahead of the spawn), look back at a
 * target 413 m away, tap Space (overlay 39 to 47), fire the Repulsor near
 * the apex. E is not on the key overlay: the range readout (a 5-frame
 * sample-and-hold) holds 416 m to frame 155 and reads 418 at 156, so the
 * push starts between 151 and 156; the press is taken at 152. The range's
 * growth is the speed away from the target (findings/repulsor-2026-12-07.md).
 * The take followed the Artemis fuel take, so the robot had jumped before
 * (gravity scale 1.0): the used robot matches the landing, a fresh one lands
 * 30 frames early.
 */
describe('repulsor off the spawn (Artemis)', () => {
  /** Range growth, m/s, between game frames: the readout held at each
   * frame (it refreshes every 5 frames, in whole metres), from
   * findings/data/repulsor-2026-11-29-range.csv. Corrected 2026-12-08: the
   * finding had 63.6 and 39.0 for the middle two (findings/repulsor-reread-
   * 2026-12-08.md). The sim's 66.0 and 62.0 sit either side of them, within
   * the readout's precision (+-1 m over 39 m is 2.6 %). */
  const RECORDED: [number, number, number][] = [
    [165, 200, 66.9],
    [200, 300, 60.6],
    [300, 400, 42.0],
    [400, 475, 17.6],
  ];
  const FIRE = 152;

  function take(usedRobot: boolean) {
    range ??= firingRangeStart();
    const s = driveSession({
      world: range.world,
      chassisId: 'BP_Module_Artemis_Chassis.0',
      level: 13,
      spawn: vec(range.spawn.x, range.spawn.y + 825, range.spawn.z),
      spawnYaw: range.yaw,
      mapId: 'FiringRange',
      cameraRig: 'side',
    });
    const ahead = { ...NO_INPUT, viewYaw: range.yaw, viewPitch: -5 };
    const back = { ...NO_INPUT, viewYaw: range.yaw + 180, viewPitch: -2 };
    for (let i = 0; i < 180; i++) s.update(1 / 60, ahead);
    if (usedRobot) {
      for (let i = 0; i < 3; i++) s.update(1 / 60, { ...ahead, jump: true });
      for (let i = 0; i < 600; i++) s.update(1 / 60, ahead);
    }
    const y0 = s.movement.location.y;
    const ys: number[] = [];
    for (let f = 0; f < 480; f++) {
      s.update(1 / 60, {
        ...back,
        jump: f - LAG >= 39 && f - LAG <= 47,
        repulsor: f === FIRE,
      });
      ys.push((s.movement.location.y - y0) / 100);
    }
    return ys;
  }

  it('flies back at the recorded speed (within 3 %)', () => {
    const ys = take(true);
    for (const [a, b, mps] of RECORDED.slice(0, 2))
      expect(
        Math.abs((ys[b] - ys[a]) / ((b - a) / 60) - mps) / mps
      ).toBeLessThan(0.03);
  });

  it('lands and stops about 240 m back, as recorded (used robot)', () => {
    const ys = take(true);
    expect(Math.abs(ys[475] - 240)).toBeLessThan(15);
    const [, , last] = RECORDED[3];
    expect(Math.abs((ys[475] - ys[400]) / (75 / 60) - last)).toBeLessThan(2);
  });
});
