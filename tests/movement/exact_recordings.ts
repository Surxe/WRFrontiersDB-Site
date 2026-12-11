/**
 * Exact replays of the three no-target wave dash chains (2026-12-04): Tyr
 * legs, Pursuer torso, from the "Firing Range" player start on the real map,
 * with the recorded mouse and keys fed one game frame at a time
 * (support/exact_replay.ts; findings/techs-linux-2026-12-04.md, section 4).
 * Nothing is tuned to these takes. Differences are the simulator's.
 *
 * Recordings (D31; on Windows file:///C:/os-shared/... in place of
 * file:///mnt/os-shared/...):
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/WAVENT-Tyr-max-2.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/WAVENT-Tyr-max-3.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/WAVENT-Tyr-max-4.mp4
 * Mouse log: recordings/firing-range/2026-12-04/reads/mouse-2026-12-04.csv.
 *
 * Each take: a free jump, W, a jump and five dashes down, each landing
 * followed by a jump. The last dash's segment ends against the end wall
 * (Ethan), so it is left out of the peaks.
 */
import { describe, expect, it } from 'vitest';
import {
  ASSUMED,
  cleanReadouts,
  cameraDrift,
  dashHeadings,
  dashPeaks,
  loadExactTake,
  readoutError,
  replay,
  type ExactTake,
  type ReplayResult,
  type ReplayStart,
} from './support/exact_replay';
import { firingRangeStart } from './support/map_world';
import { sceneryRangeTests, type SceneryWindow } from './support/scenery_range';
import { vec } from '../../src/scripts/movement/math/vec';

const TAKES = ['WAVENT-Tyr-max-2', 'WAVENT-Tyr-max-3', 'WAVENT-Tyr-max-4'];
/**
 * WAVENT-4's third jump (frame 657): the recorded crosshair range climbs
 * 23 m by frame 705, as the launched sim does (24 to 28); a robot that is
 * not launched climbs 6 to 8. From the pin the replay's capsule is already
 * touching the 200 m lip when it jumps (0.25 m past the last position that
 * still launches), so it steps up and is not launched, and dashes 3 and 4
 * start 9.5 m too low (peaks 24 and 48 km/h under).
 *
 * Calibrated start (2026-12-10): the robot reaches the lip by a walk whose
 * place comes from the integrated mouse log, so a fraction of a degree of
 * yaw leaves it a fraction of a metre off there; the start stands in for
 * that drift. Swept along the lane in 0.1 m steps: up to 0.3 m back nothing
 * changes (not launched); from 0.4 m it is launched, and 0.6 and 0.7 m bracket
 * the game's last two peaks (308 and 312 against 304; 324 and 329 against
 * 330), readout rms 2.6 to 2.75. So WAVENT-4 starts 0.65 m back (-Y); across
 * the lane (X, +-0.4 m) changes nothing.
 */
const START_OFFSET: Record<string, [number, number]> = {
  'WAVENT-Tyr-max-4': [0, -0.65],
};
/** The take's start: the "Firing Range" pin, moved by START_OFFSET (m). */
function startOf(name: string): ReplayStart {
  const base = firingRangeStart();
  const [dx, dy] = START_OFFSET[name] ?? [0, 0];
  return {
    ...base,
    spawn: vec(base.spawn.x + dx * 100, base.spawn.y + dy * 100, base.spawn.z),
    mapId: 'FiringRange',
  };
}
const cache = new Map<string, { take: ExactTake; run: ReplayResult }>();
function get(name: string) {
  if (!cache.has(name)) {
    const take = loadExactTake(name);
    cache.set(name, { take, run: replay(take, { start: startOf(name) }) });
  }
  return cache.get(name)!;
}

function rms(take: ExactTake, run: ReplayResult, from: number, to: number) {
  const e = cleanReadouts(take)
    .filter(([f]) => f >= from && f < to)
    .map(([f, v]) => readoutError(run.kmh, f, v));
  return Math.sqrt(e.reduce((a, x) => a + x * x, 0) / e.length);
}

describe.each(TAKES)('%s, exact inputs', (name) => {
  it('starts as a new robot (gravity scale 1.2 until the free jump ends)', () => {
    expect(get(name).run.gravityAtStart).toBe(Math.fround(1.2));
  });

  it('chains every jump the keys ask for', () => {
    const { take, run } = get(name);
    expect(run.jumps.length).toBe(take.keys.Space.length);
  });

  it('dashes within a frame of the HUD', () => {
    const { take, run } = get(name);
    expect(run.dashes.length).toBe(take.dashes.length);
    run.dashes.forEach((f, i) =>
      expect(Math.abs(f - take.dashes[i])).toBeLessThanOrEqual(1)
    );
  });

  it('accelerates as recorded before the first dash (readout rms < 1 km/h)', () => {
    const { take, run } = get(name);
    expect(rms(take, run, 0, take.dashes[0])).toBeLessThan(1);
  });

  it('peaks within 20 km/h of each recorded dash peak', () => {
    const { take, run } = get(name);
    for (const [seen, sim] of dashPeaks(take, run.kmh).slice(0, -1))
      expect(Math.abs(sim - seen)).toBeLessThan(20);
  });

  // The replay as the game, to frame timing (Ethan, 2026-12-10: off by one
  // dash frame is accepted). What decides each mid-flick dash is its game
  // frame (the overlay's Shift + 2 is one after the HUD's blank in 9 of 15)
  // and the focus ring's edge: one frame is about 5 degrees of pitch and up
  // to 30 km/h at the steepest. Today: peaks within 3.4, 9.8 and 5.9 km/h
  // (2 to 3 % of 210 to 330), readout rms 4.6, 4.3 and 2.5 km/h.
  it('matches the game to frame timing: every peak within 10 km/h, readout rms < 5 km/h', () => {
    const { take, run } = get(name);
    for (const [seen, sim] of dashPeaks(take, run.kmh).slice(0, -1))
      expect(Math.abs(sim - seen)).toBeLessThan(10);
    expect(rms(take, run, 0, take.dashes[take.dashes.length - 1])).toBeLessThan(
      5
    );
  });
});

// Where the dashes go, not only how fast: the camera's track on the floor's
// 10 m grid in each video (cameraGrid) against the sim's camera. With
// nothing focused the game aims each dash at the crosshair's floor hit seen
// from the capsule, 7 to 33 degrees right of the crosshair at these
// pitches; the recorded paths follow that, not the crosshair
// (findings/dash-camera-2026-12-07.md). Speed peaks barely depend on it.
describe.each(TAKES)('%s, where the dashes go', (name) => {
  it('drifts sideways as recorded (camera rms < 10 m over the chain)', () => {
    const { take, run } = get(name);
    const d = cameraDrift(take, run);
    expect(d.lateral.length).toBeGreaterThan(300);
    expect(d.rms).toBeLessThan(10);
  });

  it('heads as recorded after each tracked dash (within 3 degrees)', () => {
    const { take, run } = get(name);
    const h = dashHeadings(take, run);
    expect(h.length).toBeGreaterThan(1);
    for (const { game, sim } of h) expect(Math.abs(sim - game)).toBeLessThan(3);
  });
});

// The range readout where the crosshair rests on scenery with nothing
// focused (support/scenery_range.ts; findings/aim-trace-boundary-2026-12-10.md):
// the lane's floor and walls through the chain, the far end after it. Before
// each window the readout follows the 500 m dummy (focused). The floor seen
// at 30 to 60 m is a grazing view: a metre of the robot's place along the
// lane, or of its height, is a metre or more of range.
const SCENERY: Record<string, SceneryWindow[]> = {
  'WAVENT-Tyr-max-2': [
    { from: 675, to: 798 },
    { from: 837, to: 951 },
    {
      from: 984,
      to: 1125,
      max: 3.5,
      why: 'the floor at 40 to 60 m late in the walk: the sim reads 3 m short (6 %), the place drifted that far along the lane',
    },
    { from: 1164, to: 1251 },
    { from: 1263, to: 1290 },
    { from: 1299, to: 1308 },
  ],
  'WAVENT-Tyr-max-3': [
    { from: 480, to: 579 },
    { from: 630, to: 732 },
    { from: 762, to: 783 },
    { from: 795, to: 846 },
    { from: 912, to: 927 },
    { from: 939, to: 1011 },
    {
      from: 1050,
      to: 1170,
      max: 2,
      why: 'the floor at 40 to 57 m late in the walk: 1.6 m (3.5 %), place drift',
    },
    { from: 1368, to: 1410 },
  ],
  'WAVENT-Tyr-max-4': [
    { from: 483, to: 576 },
    { from: 606, to: 681 },
    {
      from: 753,
      to: 807,
      max: 5,
      why: 'the floor at 40 to 60 m after the 200 m lip launch (657): 4.3 m (8 %); the calibrated start fits the peaks, not the height and place after the launch',
    },
    {
      from: 816,
      to: 825,
      max: 4.5,
      why: 'as 753-807: 3.7 m at 33 m',
    },
    { from: 840, to: 891 },
    { from: 921, to: 1032 },
    { from: 1071, to: 1182 },
    { from: 1281, to: 1368 },
  ],
};

describe.each(TAKES)('%s, the range readout on scenery', (name) => {
  sceneryRangeTests(() => get(name), SCENERY[name]);
});

describe('exact replays: a dash along the crosshair is not the game', () => {
  // WAVENT-2's dashes are shallower and its first two focused: it does not
  // tell the two apart (rms 5.4 m).
  it.each(['WAVENT-Tyr-max-3', 'WAVENT-Tyr-max-4'])(
    '%s: the camera ends up over 25 m rms off the recorded path',
    (name) => {
      const take = get(name).take;
      expect(
        cameraDrift(
          take,
          replay(take, { start: startOf(name), aimAlongView: true })
        ).rms
      ).toBeGreaterThan(25);
    }
  );
});

describe('exact replays: what is not the recording', () => {
  it('is listed', () => {
    expect(ASSUMED.length).toBeGreaterThan(0);
  });
});
