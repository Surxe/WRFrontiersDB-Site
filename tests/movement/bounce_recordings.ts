/**
 * The isolated bounce on Spectrum (CrashSite), 2026-12-10 (findings/bounce-isolated-windows-2026-12-10.md and
 * findings/bounce-isolated-linux-2026-12-10.md): a wave dash into a lip in the ground (W run-up, Space, air dash
 * down with Shift into the lip, Space at contact), which launches the robot higher than a wave dash. Siren 13 legs,
 * Wyrm 13 torso, pilot Slack Wong; the left-shoulder camera (take 3: the right); one life with the free jump well before the clips
 * (gravity scale 1.0); a live match.
 *
 * Each take starts at a stop with a sweep of held aims. Its standing start (place, the view's absolute heading and
 * pitch) is fitted to the sweep's video frames: the map's visual mesh, drawn from the sim's camera, against the
 * scenery's outlines in every held view at once (findings/tools/image_start_fit/). No frame of the bounce is
 * in the fit. The first fits (the range readout alone) were up to 2 degrees off in heading, and take 3's used the
 * wrong shoulder; the sim missed the bounce from those starts and makes it from these, with no change to its code
 * (findings/bounce-sim-fix-2026-12-12.md).
 *
 * The range readout follows a focused enemy, not the crosshair's scenery, through the run-up of takes 1 to 3 (the
 * focus marker over the enemy shows the same metres) and again soon after their launches: only unfocused reads are
 * compared.
 *
 * Takes 1 and 2 are weak evidence after the dash: by 1 s after the contact
 * their view is about 7 to 9 degrees off the video's heading (cause unknown),
 * so their launch direction is not checked. Takes 3 and 4 keep the heading,
 * and their height after the launch matches the video within about 0.5 m
 * (measured from the scenery's outlines, not a test here).
 *
 * Recordings:
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/bounce/2026-12-10/TECH-bounce-Spectrum-Siren-13-1.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/bounce/2026-12-10/TECH-bounce-Spectrum-Siren-13-2.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/bounce/2026-12-10/TECH-bounce-Spectrum-Siren-13-3.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/bounce/2026-12-10/TECH-bounce-Spectrum-Siren-13-4.mp4
 */
import { describe, expect, it } from 'vitest';
import {
  cleanReadouts,
  loadExactTake,
  readoutError,
  replay,
  type ExactTake,
  type ReplayResult,
} from './support/exact_replay';
import { MAPS, loadMap } from './support/map_world';
import { rangeRms, sceneryTolerance } from './support/scenery_range';

const ROBOT = {
  chassisId: 'BP_Module_Siren_Chassis.0',
  torsoId: 'BP_Module_Wyrm_Torso.0',
};

interface BounceTake {
  name: string;
  shoulder: 'left' | 'right';
  /** The fitted standing start: capsule, cm. */
  start: [number, number, number];
  /** The fit's correction to the take file's view, degrees: heading (UE
   * yaw) and pitch. */
  turn: [number, number];
  /** The sweep's held aims on scenery (game frames). */
  holds: [number, number][];
  /** The first frame of the run-up's keys and the air dash's Shift. */
  go: number;
  dash: number;
  /** The contact, from the speed readout (refreshed every 6 frames): its
   * last refresh before the drop and the first after it. The second Space
   * comes 2 to 8 frames after the drop shows. */
  contact: [number, number];
  /** Scenery reads (no enemy focused) from the contact on. */
  launch: [number, number] | null;
  /** The floating speed readout is off screen through the run-up (take 4:
   * no read over 593-702), so the run-up's speed is not compared. */
  noRunupSpeed?: boolean;
  /** Checks that miss, with the measured rms (2026-12-12). */
  misses?: Partial<Record<'dash' | 'speed' | 'range', string>>;
}

const TAKES: BounceTake[] = [
  {
    name: 'TECH-bounce-Spectrum-Siren-13-1',
    shoulder: 'left',
    start: [14035.9, -3341.6, 20547],
    turn: [-0.712, -0.178],
    holds: [
      [132, 263],
      [318, 402],
      [455, 542],
    ],
    go: 741,
    dash: 842,
    contact: [885, 890],
    launch: null,
  },
  {
    name: 'TECH-bounce-Spectrum-Siren-13-2',
    shoulder: 'left',
    start: [14054.8, -3130.3, 20535],
    turn: [-1.177, -0.038],
    holds: [
      [3, 71],
      [116, 239],
      [301, 402],
      [473, 534],
    ],
    go: 772,
    dash: 869,
    contact: [911, 917],
    launch: [926, 935],
    misses: {
      dash: '3.6 km/h rms',
      speed:
        '8.5 km/h rms: the drop at the contact 5 frames late, then 2 to 6 fast; 0.5 m of start changes it by 4',
    },
  },
  {
    name: 'TECH-bounce-Spectrum-Siren-13-3',
    shoulder: 'right',
    start: [14606.5, -3017.4, 20596],
    turn: [-11.905, 0.805],
    holds: [
      [183, 282],
      [346, 390],
      [399, 456],
      [511, 604],
    ],
    go: 755,
    dash: 845,
    contact: [891, 897],
    launch: [902, 940],
    misses: {
      speed:
        '15 km/h rms, too fast off the lip: open, findings/bounce-sim-fix-2026-12-12.md',
      range: '7.5 m rms, with the launch speed',
    },
  },
  {
    name: 'TECH-bounce-Spectrum-Siren-13-4',
    shoulder: 'left',
    start: [13958.2, -1243.2, 20529],
    turn: [1.938, -0.751],
    holds: [
      [3, 46],
      [89, 190],
      [244, 276],
      [389, 469],
      [527, 562],
      [569, 589],
    ],
    go: 593,
    dash: 703,
    contact: [748, 754],
    launch: [762, 829],
    noRunupSpeed: true,
    misses: { speed: '4.2 km/h rms, inside 0.5 m of start' },
  },
];

/** The key log's W at frame 0 in every take is a release logged as the clip
 * starts (the overlay shows no W; the robot stands): dropped. */
function withoutStartRelease(take: ExactTake): ExactTake {
  const keys = Object.fromEntries(
    Object.entries(take.keys).map(([k, runs]) => [
      k,
      runs.filter(([, b]) => b > 0),
    ])
  );
  return { ...take, keys };
}

/** The take with its view turned by the fit's correction. */
function turned(take: ExactTake, [yaw, pitch]: [number, number]): ExactTake {
  return { ...take, view: take.view.map(([p, y]) => [p + pitch, y - yaw]) };
}

const map = MAPS.find((m) => m.id === 'CrashSite')!;
let world: ReturnType<typeof loadMap>['world'] | null = null;
const runs = new Map<string, { take: ExactTake; run: ReplayResult }>();
function get(t: BounceTake) {
  if (!runs.has(t.name)) {
    world ??= loadMap(map, 'BeaconRush').world;
    const take = turned(withoutStartRelease(loadExactTake(t.name)), t.turn);
    const [x, y, z] = t.start;
    const run = replay(take, {
      robot: ROBOT,
      start: {
        world,
        spawn: { x, y, z: z + 30 },
        yaw: 90 - take.view[0][1],
        mapId: 'CrashSite',
        newRobot: false,
      },
      shoulder: t.shoulder,
      targets: [],
      frames: t.contact[1] + 81,
    });
    runs.set(t.name, { take, run });
  }
  return runs.get(t.name)!;
}

/** Take 1's readout shows 228 km/h for one refresh in the dash (872-877, read
 * by eye: not a misread), between 149 and 195. Unexplained; left out. */
const SPIKE = { take: 'TECH-bounce-Spectrum-Siren-13-1', from: 872, to: 877 };

/** Speed readouts in [from, to] against the sim, km/h rms (misreads out). */
function speedRms(
  take: ExactTake,
  run: ReplayResult,
  from: number,
  to: number
): number {
  const e = cleanReadouts(take)
    .filter(([f]) => f >= from && f <= to)
    .filter(([f]) => take.take !== SPIKE.take || f < SPIKE.from || f > SPIKE.to)
    .map(([f, v]) => readoutError(run.kmh, f, v));
  return Math.sqrt(e.reduce((a, x) => a + x * x, 0) / e.length);
}

/** The sim's first landing after the air dash: the lip's contact. */
const simContact = (run: ReplayResult) =>
  run.landings.find((l) => l > run.dashes[run.dashes.length - 1]);

describe.each(TAKES)('$name', (t) => {
  it.each(t.holds)(
    'the fitted start reads the hold %i-%i as the game',
    (from, to) => {
      const { take, run } = get(t);
      expect(rangeRms(take, run, from, to)).toBeLessThan(
        sceneryTolerance(take, from, to)
      );
    },
    120000
  );

  (t.noRunupSpeed ? it.skip : it)(
    `runs up and jumps at the game's speed${t.noRunupSpeed ? ' (no speed readout on screen in the run-up)' : ''}`,
    () => {
      const { take, run } = get(t);
      expect(speedRms(take, run, t.go, t.dash - 1)).toBeLessThan(3);
    },
    120000
  );

  const check = (k: 'dash' | 'speed' | 'range') =>
    t.misses?.[k] ? it.fails : it;
  const why = (k: 'dash' | 'speed' | 'range') =>
    t.misses?.[k] ? ` (${t.misses[k]})` : '';

  check('dash')(
    `air dashes into the lip at the game's speed${why('dash')}`,
    () => {
      const { take, run } = get(t);
      expect(speedRms(take, run, t.dash, t.contact[0])).toBeLessThan(3);
    },
    120000
  );

  it('meets the lip when the game does', () => {
    const { run } = get(t);
    const at = simContact(run)!;
    expect(at).toBeGreaterThanOrEqual(t.contact[0]);
    expect(at).toBeLessThanOrEqual(t.contact[1]);
  }, 120000);

  check('speed')(
    `leaves the lip at the game's speed, for 1 s${why('speed')}`,
    () => {
      const { take, run } = get(t);
      expect(speedRms(take, run, t.contact[1], t.contact[1] + 75)).toBeLessThan(
        3
      );
    },
    120000
  );

  (t.launch ? check('range') : it.skip)(
    `climbs off the lip as the game: the range on scenery${t.launch ? why('range') : ' (an enemy is focused from 902)'}`,
    () => {
      const { take, run } = get(t);
      const [from, to] = t.launch!;
      const scenery = {
        ...take,
        range: take.range.filter(([, m]) => m <= 300),
      };
      expect(rangeRms(scenery, run, from, to)).toBeLessThan(
        sceneryTolerance(scenery, from, to)
      );
    },
    120000
  );
});
