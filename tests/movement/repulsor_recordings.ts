/**
 * Exact replays of the 2026-12-10 Firing Range Repulsor takes (handoff
 * firing-range-repulsor-ramp.md): the Siren robot of
 * MATCH-Terminus-repramp-Siren-13-1 (Siren 13 legs, Wyrm 13 torso,
 * Repulsor 13, pilot Slack Wong; Ethan), from the "Firing Range" start, a
 * new robot (the free jump is in every take). Windows hand-back:
 * findings/repulsor-ramp-windows-2026-12-10.md; Linux analysis:
 * findings/repulsor-ramp-linux-2026-12-10.md.
 *
 * Inputs: the session's mouse log, synced by the key log (input_log.py,
 * the same clock: fr_keylog_sync.py, then fr_mouse_view.py --d0); keys from
 * the overlay, E from the key log (fr_exact_take.py --keylog); speed
 * readouts from the Windows OCR, and around each push from fr_hud_speed.py
 * and the frames by eye (recordings/firing-range/2026-12-10/reads/
 * hud-by-eye-2026-12-10.csv).
 *
 * Recordings (D31; on Windows file:///C:/os-shared/... in place of
 * file:///mnt/os-shared/...):
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-10/TECH-dashrep-Siren-13-1.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-10/TECH-dashrep-Siren-13-2.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-10/TECH-dashrep-Siren-13-3.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-10/TECH-repramp-Siren-13-1.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-10/TECH-repramp-Siren-13-2.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-10/TECH-repramp-Siren-13-3.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-10/TECH-reppush-Siren-13-1.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-10/TECH-reppush-Siren-13-2.mp4
 * Logs: recordings/firing-range/2026-12-10/reads/mouse-2026-12-10.csv and
 * keys-2026-12-10.csv.
 */
import { describe, expect, it } from 'vitest';
import {
  cleanReadouts,
  KEY_LAG,
  loadExactTake,
  readoutError,
  replay,
  type ExactTake,
  type ReplayOptions,
  type ReplayResult,
  type ReplayRobot,
} from './support/exact_replay';
import { firingRangeStart } from './support/map_world';
import {
  rangeRms,
  sceneryRangeTests,
  type SceneryWindow,
} from './support/scenery_range';
import { vec } from '../../src/scripts/movement/math/vec';

const SIREN: ReplayRobot = {
  chassisId: 'BP_Module_Siren_Chassis.0',
  torsoId: 'BP_Module_Wyrm_Torso.0',
};

/** The key log's presses and the overlay's runs the take keeps
 * (fr_exact_take.py --keylog). */
type KeyLogTake = ExactTake & {
  keylog: Record<string, [number, number][]>;
  overlayKeys: Record<string, [number, number][]>;
};

const cache = new Map<string, { take: KeyLogTake; run: ReplayResult }>();
/** `key` names the cached run; the take is `key` up to " (". */
function get(key: string, options: () => ReplayOptions = () => ({})) {
  if (!cache.has(key)) {
    const take = loadExactTake(key.split(' (')[0]) as KeyLogTake;
    cache.set(key, { take, run: replay(take, { robot: SIREN, ...options() }) });
  }
  return cache.get(key)!;
}

/** E's first frame (the key log's, game frames). */
const eFrame = (take: ExactTake) => take.keys.E[0][0];

/** Speed readouts (cleaned) in [from, to) against the sim's hold windows,
 * km/h rms. */
function rms(take: ExactTake, run: ReplayResult, from: number, to: number) {
  const e = cleanReadouts(take)
    .filter(([f]) => f >= from && f < to)
    .map(([f, v]) => readoutError(run.kmh, f, v));
  return Math.sqrt(e.reduce((a, x) => a + x * x, 0) / e.length);
}

const ALL = [
  'TECH-dashrep-Siren-13-1',
  'TECH-dashrep-Siren-13-2',
  'TECH-dashrep-Siren-13-3',
  'TECH-repramp-Siren-13-1',
  'TECH-repramp-Siren-13-2',
  'TECH-repramp-Siren-13-3',
  'TECH-reppush-Siren-13-1',
  'TECH-reppush-Siren-13-2',
];

// ------------------------------------------------------------- the key log

/**
 * The new key log (input_log.py) against the overlay: with the session's
 * key-to-clock offset (fr_keylog_sync.py, one D per take), every logged
 * press of every take lies 0 to 1 frame before the overlay's first lit
 * frame (51 runs: W, A, D, Space, Shift, E). So the overlay lights in the
 * frame of the press itself: `KEY_LAG` is the game's delay from the press,
 * not the overlay's.
 */
describe.each(ALL)('%s: the key log', (name) => {
  it("puts E within a frame of the overlay's", () => {
    const { take } = get(name);
    const logged = take.keylog.E;
    const lit = take.overlayKeys.E;
    expect(logged.length).toBe(1);
    expect(lit.length).toBe(1);
    // The logged press (a fractional game frame) is in the frame before the
    // first lit one, or in it.
    expect(lit[0][0] - logged[0][0]).toBeGreaterThanOrEqual(-0.05);
    expect(lit[0][0] - logged[0][0]).toBeLessThanOrEqual(1.05);
  });

  it('is a tap of 4 to 9 frames', () => {
    const { take } = get(name);
    const [a, b] = take.keylog.E[0];
    expect(b - a).toBeGreaterThan(4);
    expect(b - a).toBeLessThan(9);
  });
});

// ------------------------------------------- B: the air dash into the push

/**
 * Block B: jump, an air dash (forward-down with W held in 1 and 2, neutral
 * in 3), then turn back and tap E; open floor along the lane. The push
 * throws the robot along the dash's heading at about 245 km/h level.
 * The HUD speed is hidden through the push (the robot, the flash) and read
 * after it: 2 from E+24, 3 from E+10 (407; by eye, faint).
 */
const DASHREP = [
  { name: 'TECH-dashrep-Siren-13-1', after: false },
  { name: 'TECH-dashrep-Siren-13-2', after: true },
  { name: 'TECH-dashrep-Siren-13-3', after: true },
];

describe.each(DASHREP)('$name, exact inputs', ({ name, after }) => {
  it('starts as a new robot, jumps and dashes when the keys ask', () => {
    const { take, run } = get(name);
    expect(run.gravityAtStart).toBe(Math.fround(1.2));
    expect(run.jumps.length).toBe(take.keys.Space.length);
    expect(run.dashes.length).toBe(1);
    expect(Math.abs(run.dashes[0] - take.dashes[0])).toBeLessThanOrEqual(2);
  });

  it('dashes into the push at the game speed (readout rms < 1 km/h before E)', () => {
    const { take, run } = get(name);
    const E = eFrame(take);
    expect(rms(take, run, E - 60, E + 1)).toBeLessThan(1);
  });

  // The question of the handoff (explanations 1 and 2 of Siren-13-1's 421
  // against 415): neither a stronger push nor a faster dash. Both reads
  // after the push sit inside the sim's hold windows (0.13 and 0.4 km/h
  // rms), at the push as coded.
  it.runIf(after)(
    'leaves the push at the game speed (readout rms < 1 km/h, E to E+45)',
    () => {
      const { take, run } = get(name);
      const E = eFrame(take);
      expect(rms(take, run, E + 1, E + 45)).toBeLessThan(1);
    }
  );

  // The contrast: the push x1.015 that would close Siren-13-1's gap misses
  // here by 3 to 4.6 km/h, at any E from -2 to +2 frames (the sim's speed
  // after the push is flat in the frame E acts on).
  it.runIf(after)(
    'would not with a push 1.5 % stronger (rms > 2.5 km/h)',
    () => {
      const take = loadExactTake(name);
      const E = eFrame(take);
      const run = replay(take, {
        robot: SIREN,
        frames: E + 50,
        onFrame: (f, s) => {
          if (f === 0) s.robot.repulsor!.data.impulsePower *= 1.015;
        },
      });
      expect(rms(take, run, E + 1, E + 45)).toBeGreaterThan(2.5);
    }
  );
});

// ------------------------------------------------------- A: the push alone

/**
 * Block A: on flat floor, tap Space; near the top aim back at a far point
 * (25 degrees up in 1, 10 to 15 in 2, Ethan) and tap E. The HUD speed never
 * shows (Ethan); the range readout does, every 5 frames in whole metres,
 * as the robot flies away from the point it aims at.
 *
 * The aim point is beyond the map's west boundary (403 and 426 m): the
 * game's range reads through the boundary wall. The aim trace runs on the
 * Visibility channel, which the Firing Range's boundary mesh ignores
 * (findings/aim-trace-boundary-2026-12-10.md); a trace against the
 * movement's colliders stopped on it at 76 and 79 m.
 */
const REPPUSH = ['TECH-reppush-Siren-13-1', 'TECH-reppush-Siren-13-2'];
const pushAlone = (name: string, shift = 0) =>
  get(`${name} (E${shift >= 0 ? '+' : ''}${shift})`, () => ({
    frames: eFrame(loadExactTake(name)) + 230,
    ...(shift ? { keyShift: { E: shift } } : {}),
  }));

describe.each(REPPUSH)('%s, exact inputs', (name) => {
  it('reads the range through the boundary before E (the game: over 400 m)', () => {
    const { take, run } = pushAlone(name);
    const E = eFrame(take);
    expect(rangeRms(take, run, E - 60, E)).toBeLessThan(0.5);
  });

  // Push from rest against the code's 6801.9 cm/s level and 952.3 up: 260
  // frames of the range readout within 0.06 and 0.12 m rms (x1.015: 0.40
  // and 0.78).
  it('flies off the push as the range readout says (rms < 0.3 m, E to E+200)', () => {
    const { take, run } = pushAlone(name);
    const E = eFrame(take);
    expect(rangeRms(take, run, E + 1, E + 199)).toBeLessThan(0.3);
  });

  // When the push acts: the range grows about 1.1 m a frame after it, so
  // the frame shows. Acting `KEY_LAG` (2) frames after the press fits best
  // in both takes (0.19 and 0.07 m rms over E-30..E+200; one frame earlier
  // 0.63 and 0.18, one later 0.25 and 0.43).
  it(`pushes ${KEY_LAG} frames after the press (better than one frame earlier or later)`, () => {
    const { take } = pushAlone(name);
    const E = eFrame(take);
    const at = (shift: number) => {
      const { run } = pushAlone(name, shift);
      return rangeRms(take, run, E - 30, E + 199);
    };
    expect(at(0)).toBeLessThan(at(-1));
    expect(at(0)).toBeLessThan(at(1));
  });

  // The Visibility channel (findings/aim-trace-boundary-2026-12-10.md):
  // until 2026-12-10 an it.fails, 326 and 346 m rms off with the aim traced
  // against the movement's colliders, passed only with a test option that
  // dropped the boundary from the aim's world.
  it('reads the range through the boundary without the test option', () => {
    const { take, run } = get(`${name} (boundary)`, () => ({
      frames: eFrame(loadExactTake(name)) + 5,
    }));
    const E = eFrame(take);
    expect(rangeRms(take, run, E - 60, E)).toBeLessThan(0.5);
  });
});

// ------------------------------------------- C: the rep-ramp on the Firing Range

/**
 * Block C: walk from the start and curve left to the short-range ramp
 * (35 degrees), jump, dash down at it with W held, turn back and tap E: the
 * push throws the robot onto the slope, and a jump 15 to 20 frames after E
 * launches it (no walk up the slope).
 *
 * Where the robot meets the slope against the push decides what follows,
 * and it moves with the robot's place by more than the reads can fix:
 * - the range readout, where the game's crosshair and the sim's hit the
 *   same surface on the walk (441-521, 761-821 in take 1), puts the replay
 *   within 1 to 2 m of the game; elsewhere the game focuses dummies the sim
 *   does not (the 1000 m one at the start, nearer ones on the curve);
 * - moving the start 1 m along X moves take 3's launch from 335 to 357 to
 *   380 km/h (the game: 353): the jump meets the ramp's top edge, as in
 *   MATCH-Terminus-repramp-Siren-13-1's crest start (findings/ramp-jump-
 *   linux-2026-12-08.md section 7).
 *
 * Calibration (2026-12-10): only X matters (the ramp slopes in X alone;
 * +-2 m in Y changes nothing). Where the outcome is a yes/no edge event
 * the start is calibrated on the readouts after E: take 3, 0.125 m back
 * in X, where the launch crosses the game's (349.4 at -0.25 m, 356.6 at 0;
 * 353.1 against 353) and every readout from E to E+75 is inside the sim's
 * hold window to 0.8 km/h rms. Takes 1 and 2 respond weakly and smoothly
 * (take 1 from 6.9 to 3.2 km/h rms over 6 m, take 2 from 2.7 to 0.9 over
 * 2.5 m), past the 1 to 2 m the walk's range readout allows: they keep the
 * pin and are held to a few percent (Ethan's rule: passing within a few
 * percent, or failing for a known reason).
 */
const RAMP_START_X: Record<string, number> = {
  'TECH-repramp-Siren-13-3': -0.125,
};
/** Readout rms from E to E+75 each take is held to, km/h: 1 where the
 * start is calibrated, else 2 % of the push's speed (about 420 km/h). */
const RAMP_TOLERANCE: Record<string, number> = {
  'TECH-repramp-Siren-13-1': 8.5,
  'TECH-repramp-Siren-13-2': 8.5,
  'TECH-repramp-Siren-13-3': 1,
};
const REPRAMP = [
  'TECH-repramp-Siren-13-1',
  'TECH-repramp-Siren-13-2',
  'TECH-repramp-Siren-13-3',
];
const repRamp = (name: string) =>
  get(`${name} (ramp)`, () => {
    const base = firingRangeStart();
    const dx = RAMP_START_X[name] ?? 0;
    return {
      start: {
        ...base,
        spawn: vec(base.spawn.x + dx * 100, base.spawn.y, base.spawn.z),
        mapId: 'FiringRange',
      },
    };
  });

describe.each(REPRAMP)('%s, exact inputs', (name) => {
  it('starts as a new robot, jumps and dashes when the keys ask', () => {
    const { take, run } = repRamp(name);
    expect(run.gravityAtStart).toBe(Math.fround(1.2));
    expect(run.jumps.length).toBe(take.keys.Space.length);
    expect(run.dashes.length).toBe(1);
    expect(Math.abs(run.dashes[0] - take.dashes[0])).toBeLessThanOrEqual(2);
  });

  // 0.5, 0.9 and 1.7 km/h rms.
  it('dashes down at the ramp at the game speed (readout rms < 2 km/h before E)', () => {
    const { take, run } = repRamp(name);
    const E = eFrame(take);
    expect(rms(take, run, E - 60, E + 1)).toBeLessThan(2);
  });

  it('meets the slope within 7 frames of E and jumps off it when the keys ask', () => {
    const { take, run } = repRamp(name);
    const E = eFrame(take);
    expect(run.landings.some((f) => f > E - 5 && f <= E + 7)).toBe(true);
    const jump = take.keys.Space[take.keys.Space.length - 1][0] + KEY_LAG;
    expect(run.jumps[run.jumps.length - 1]).toBe(jump);
  });

  // 7.7, 2.8 and 2.5 km/h rms.
  it('leaves the ramp within 10 km/h of the game (readout rms, the jump to E+75)', () => {
    const { take, run } = repRamp(name);
    const E = eFrame(take);
    const jump = run.jumps[run.jumps.length - 1];
    expect(rms(take, run, jump + 1, E + 75)).toBeLessThan(10);
  });

  // Take 3 (calibrated): 0.8 km/h rms. Takes 1 and 2 from the pin: 6.9
  // and 2.7 (1.6 and 0.6 % of the push's speed). Take 1's first read after
  // the push (445 at E+10) is 3 km/h over the sim's air speed and its launch
  // 2.3 % under (331 against 322): within the few percent, same sign as
  // MATCH-Terminus-repramp-Siren-13-1's 421 against 415.
  it("matches every readout from E to E+75 (rms within the take's tolerance)", () => {
    const { take, run } = repRamp(name);
    const E = eFrame(take);
    expect(rms(take, run, E + 1, E + 75)).toBeLessThan(RAMP_TOLERANCE[name]);
  });
});

// -------------------------------------------- the range readout on scenery

/**
 * Where the crosshair rests on scenery with nothing focused
 * (support/scenery_range.ts; findings/aim-trace-boundary-2026-12-10.md).
 * The push-alone takes are held tighter above (through the boundary). Left
 * out: the dash takes' walks (the game focuses the 1000 m dummy, then the
 * dummy near the spawn, 177 m in dashrep 3) and dashrep 1 and 3 have no
 * other window; the rep-ramp walks to 740 (dummies focused on the curve)
 * and take 3's flight after the launch (909-936: the place in the air is
 * not fixed).
 */
const REP_SCENERY: [
  string,
  () => { take: ExactTake; run: ReplayResult },
  SceneryWindow[],
][] = [
  [
    'TECH-dashrep-Siren-13-2',
    () => get('TECH-dashrep-Siren-13-2'),
    [{ from: 642, to: 657 }],
  ],
  [
    'TECH-repramp-Siren-13-1',
    () => repRamp('TECH-repramp-Siren-13-1'),
    [
      { from: 751, to: 825 },
      { from: 902, to: 938 },
    ],
  ],
  [
    'TECH-repramp-Siren-13-2',
    () => repRamp('TECH-repramp-Siren-13-2'),
    [
      { from: 678, to: 794 },
      { from: 820, to: 832 },
      { from: 886, to: 922 },
    ],
  ],
  [
    'TECH-repramp-Siren-13-3',
    () => repRamp('TECH-repramp-Siren-13-3'),
    [
      { from: 718, to: 728 },
      { from: 760, to: 840 },
      { from: 844, to: 867 },
    ],
  ],
];

describe.each(REP_SCENERY)(
  '%s, the range readout on scenery',
  (_name, run, windows) => {
    sceneryRangeTests(run, windows);
  }
);
