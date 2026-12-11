/**
 * Exact replays of the 2026-12-08 takes: two standalone ramp jumps on the
 * Firing Range, and the rep-ramp (a dash down into the Repulsor, the ramp,
 * then a jump) on Terminus in a real match. Recorded inputs fed one game
 * frame at a time (support/exact_replay.ts), nothing tuned to these takes;
 * findings/match-maneuvre-windows-2026-12-08.md and
 * findings/ramp-jump-linux-2026-12-08.md (the Linux analysis).
 *
 * Inputs: the session's mouse log, synced by image motion (no sync gesture;
 * fr_flow_sync.py, then fr_mouse_view.py), its yaw re-anchored modulo 90
 * degrees on Terminus (fr_yaw_mod90.py); keys, E included, from the overlay;
 * the Windows OCR's speed and range readouts.
 *
 * Recordings (D31; on Windows file:///C:/os-shared/... in place of
 * file:///mnt/os-shared/...):
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-08/TECH-rampjump-Siren-13-1.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-08/TECH-rampjump-Siren-13-2.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/match/2026-12-08/MATCH-Terminus-repramp-Siren-13-1.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/match/2026-12-08/MATCH-Terminus-repramp-Tyr-13-1.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/match/2026-12-08/MATCH-Fissure-rampbounce-rep-Siren-13-1.mp4
 * MATCH-Terminus-repramp-Siren-13-2 and -Tyr-13-2 are dropped (Ethan,
 * 2026-12-08).
 * Mouse log: recordings/match/2026-12-08/reads/mouse-2026-12-08.csv.
 */
import { describe, expect, it } from 'vitest';
import {
  cleanReadouts,
  loadExactTake,
  readoutError,
  replay,
  type ExactTake,
  type ReplayOptions,
  type ReplayResult,
  type ReplayRobot,
} from './support/exact_replay';
import { matchStart } from './support/map_world';
import { sceneryRangeTests, type SceneryWindow } from './support/scenery_range';
import {
  FRONTLINER,
  GEAR_HACKER,
  GEARHEAD,
} from '../../src/scripts/movement/data/pilot_talent';

/** Siren 13 legs, Wyrm 13 torso (pilot Slack Song: its talents do not
 * touch these takes, Ethan). */
const SIREN: ReplayRobot = {
  chassisId: 'BP_Module_Siren_Chassis.0',
  torsoId: 'BP_Module_Wyrm_Torso.0',
};
/** Tyr 13 legs, Garuda torso, pilot Idy Demerost: Frontliner (the HUD's
 * +20% SPEED), Gear Hacker (+8% GEAR PWR) and Gearhead (7% GEAR CD); only
 * Frontliner moves the robot (findings/talent-buffs-2026-12-08.md,
 * pilot_talents.ts). */
const TYR_GARUDA: ReplayRobot = {
  chassisId: 'BP_Module_Tyr_Chassis.0',
  torsoId: 'BP_Module_Garuda_Torso.0',
  talents: [FRONTLINER, GEAR_HACKER, GEARHEAD],
};

const cache = new Map<string, { take: ExactTake; run: ReplayResult }>();
/** `key` names the cached run; the take is `key` up to " (" (a take can
 * be replayed from more than one start). */
function get(key: string, options: () => ReplayOptions) {
  if (!cache.has(key)) {
    const take = loadExactTake(key.split(' (')[0]);
    cache.set(key, { take, run: replay(take, options()) });
  }
  return cache.get(key)!;
}

function rms(take: ExactTake, run: ReplayResult, from: number, to: number) {
  const e = cleanReadouts(take)
    .filter(([f]) => f >= from && f < to)
    .map(([f, v]) => readoutError(run.kmh, f, v));
  return Math.sqrt(e.reduce((a, x) => a + x * x, 0) / e.length);
}

/** Median relative gap between the range readout and the sim's aim point's
 * distance from the capsule (what the readout measures,
 * findings/techs-linux-2026-12-04.md section 4), over readouts under 1500 m
 * (the far map and misreads left out). */
function rangeGap(
  take: ExactTake,
  run: ReplayResult,
  from: number,
  to: number
) {
  const e = take.range
    .filter(([f, v]) => f >= from && f < to && v < 1500)
    .map(([f, v]) => Math.abs(run.rangeFromCapsule[f] - v) / v)
    .sort((a, b) => a - b);
  return e[e.length >> 1];
}

// ---------------------------------------------------------------- ramp jumps

/**
 * Walk from the "Firing Range" start (a new robot: free jump first), dash
 * up the short-range ramp (35 degrees) and jump on it. The Jump Jet blocks
 * landing and Siren's jump has no start impulse, so the jump frame's
 * falling move runs into the ramp and slides along it: the horizontal dash
 * speed is projected onto the ramp's plane (26 m/s into it lost, 21 m/s
 * up), the lane-lip launch's mechanism on a bigger slope.
 */
const RAMP_JUMPS = [
  { name: 'TECH-rampjump-Siren-13-1', landed: 1080 },
  { name: 'TECH-rampjump-Siren-13-2', landed: 1064 },
];
const rampJump = (name: string) => get(name, () => ({ robot: SIREN }));

describe.each(RAMP_JUMPS)('$name, exact inputs', ({ name, landed }) => {
  it('starts as a new robot and jumps when the keys ask', () => {
    const { take, run } = rampJump(name);
    expect(run.gravityAtStart).toBe(Math.fround(1.2));
    expect(run.jumps.length).toBe(take.keys.Space.length);
  });

  it('dashes within 2 frames of the overlay', () => {
    const { take, run } = rampJump(name);
    expect(run.dashes.length).toBe(1);
    expect(Math.abs(run.dashes[0] - take.dashes[0])).toBeLessThanOrEqual(2);
  });

  it('walks as recorded before the dash (readout rms < 1.5 km/h)', () => {
    const { take, run } = rampJump(name);
    expect(rms(take, run, 0, take.dashes[0])).toBeLessThan(1.5);
  });

  it('launches, climbs and falls as recorded (readout rms < 3 km/h to the landing)', () => {
    const { take, run } = rampJump(name);
    expect(rms(take, run, take.dashes[0], landed - 6)).toBeLessThan(3);
  });

  it('lands within 6 frames of the recorded landing', () => {
    const { run } = rampJump(name);
    expect(
      Math.abs(run.landings[run.landings.length - 1] - landed)
    ).toBeLessThanOrEqual(6);
  });

  it('is where the range readout says through the climb (median gap < 3 %)', () => {
    const { take, run } = rampJump(name);
    const jump = run.jumps[run.jumps.length - 1];
    expect(rangeGap(take, run, jump + 10, landed)).toBeLessThan(0.03);
  });

  // The replay as the game, to timing: 1.7 and 1.3 km/h rms over the whole
  // take. The sim lands 3 and 4 frames early (1077 and 1060), so the
  // readouts just after the landing are 12 to 13 km/h off, and the dash's
  // first frames on the ramp 4 to 5. Accepted 2026-12-10 (about 1 % of a
  // 5.5 s flight; no start within 1 m moves the landing, findings/
  // repulsor-ramp-linux-2026-12-10.md). Both land early: if a later take
  // shows the same sign, look at the climb. (The range readout also differs
  // before the ramp: the crosshair crosses the short-range dummy robot,
  // about 50 m nearer than the scenery behind it, which the sim does not
  // focus; that does not touch the speed.)
  it('matches the game to timing: readout rms < 2 km/h over the whole take', () => {
    const { take, run } = rampJump(name);
    expect(rms(take, run, 0, take.view.length)).toBeLessThan(2);
  });
});

// ------------------------------------------------------------------ rep-ramp

/**
 * MATCH-Terminus-repramp-Siren-13-1: Terminus, Spearhead, a fresh spawn
 * (the take opens in the pre-match countdown). The robot stands at its
 * spawn until frame 690 apart from its first jump (238, gravity scale 1.2),
 * then walks, jumps (723), dashes down in the air (793), fires the Repulsor
 * (E 821-825) and lands on a 30-degree ramp, walks up it at about 105 m/s
 * and jumps (844).
 *
 * Start: Spearhead spawn 10 (team 1, yaw -168.2), the only pin whose
 * replay fits the countdown's range readout (median 5.8 %, the next 9.8 %);
 * moved 4 m along +X and 4 m along -Y within its spawn sphere (median
 * 1.5 %). The yaw's quarter turn (the view track's modulo 90) is 1.
 */
const SIREN_REPRAMP = 'MATCH-Terminus-repramp-Siren-13-1';
const sirenRepRamp = () =>
  get(SIREN_REPRAMP, () => ({
    robot: SIREN,
    yawTurns: 1,
    start: matchStart('Terminus', 'Spearhead', 10, [4, -4]),
  }));

describe(`${SIREN_REPRAMP}, exact inputs`, () => {
  it('stands where the range readout says through the countdown (median gap < 3 %)', () => {
    const { take, run } = sirenRepRamp();
    expect(rangeGap(take, run, 126, 690)).toBeLessThan(0.03);
  });

  it('walks, jumps and dashes as recorded before the Repulsor (readout rms < 4 km/h)', () => {
    const { take, run } = sirenRepRamp();
    expect(rms(take, run, 690, 823)).toBeLessThan(4);
    expect(run.jumps.slice(0, 2)).toEqual([240, 725]);
    expect(run.dashes).toEqual([795]);
  });

  it('lands on the ramp after the Repulsor and jumps off it', () => {
    const { run } = sirenRepRamp();
    expect(run.landings.some((f) => f > 823 && f < 846)).toBe(true);
    expect(run.jumps[2]).toBe(846);
  });

  // The HUD between the Repulsor and the jump, read frame by frame on Linux
  // around the robot (the Windows OCR missed them; ramp-jump-linux-
  // 2026-12-08.md section 7). Each is a sample-and-hold of the speed over
  // the 5 frames before it, like every readout here.
  const AFTER_PUSH: [number, number][] = [
    [830, 421],
    [837, 414],
    [843, 399],
  ];

  // 837 and 843 lie inside their hold windows (the ramp braking, 2.4 km/h a
  // frame from the touchdown at 832, is the game's). Read at a fixed frame
  // they looked like a touchdown 3 to 4 frames later; inside the hold they
  // need none (findings/repulsor-reread-2026-12-08.md).
  it('brakes on the ramp as the readouts show (837 and 843 in their hold windows)', () => {
    const { run } = sirenRepRamp();
    for (const [f, v] of AFTER_PUSH.slice(1))
      expect(readoutError(run.kmh, f, v)).toBe(0);
  });

  // 421 against the sim's 415 to 416 at 830: 1.3 %, accepted as frame
  // timing (Ethan, 2026-12-10). The push's code was re-read end to end and
  // matches the port (findings/repulsor-reread-2026-12-08.md), and the
  // Firing Range takes of 2026-12-10 (repulsor_recordings.ts) rule out its
  // strength and timing with the same robot: what is left is the match (its
  // network path, or the dash over 813-823, unread here).
  it("leaves the Repulsor within 1.5 % of the game's speed (421 at 830, inside the hold)", () => {
    const { run } = sirenRepRamp();
    expect(Math.abs(readoutError(run.kmh, 830, 421))).toBeLessThan(421 * 0.015);
  });

  // From this start the jump frame's falling move meets the ramp's 30-degree
  // plane and leaves at 329 km/h ((-79, +46) m/s); the game leaves at 365 to
  // 376. The calibrated start is the crest start (the describe below): the
  // game jumped with its capsule on the ramp's crest edge, a yes/no event one
  // frame of travel wide, narrower than the range readout fixes the start.
  // A contrast: this start misses the edge.
  it('misses the crest edge from the range-fitted start (launch rms > 20 km/h, 846-930)', () => {
    const { take, run } = sirenRepRamp();
    expect(rms(take, run, 846, 930)).toBeGreaterThan(20);
  });
});

/**
 * The ramp tops out at x = 1572 m (z 144.7 m; flat beyond). Started 2.5 m
 * further along X than the range fit (1.5 m, not 4: the countdown's range
 * gap grows from 1.5 to 3.2 %, under 2 m of travel, about one frame at
 * 105 m/s), the jump frame's falling move meets the crest's edge, not the
 * plane: (-97.8, +26.5) m/s, 365 km/h, the game's 365 to 376. Ethan's "lip
 * at the top" of a ramp: the same edge launch as the Firing Range lane lip
 * (findings/lane-lip-2026-12-07.md). Like WAVENT-4's lip, a yes/no event
 * narrower than the start fit, so this start is fitted to the launch speed,
 * not to the range readout (findings/ramp-jump-linux-2026-12-08.md).
 */
const SIREN_CREST = `${SIREN_REPRAMP} (crest start)`;
const sirenCrest = () =>
  get(SIREN_CREST, () => ({
    robot: SIREN,
    yawTurns: 1,
    start: matchStart('Terminus', 'Spearhead', 10, [1.5, -4]),
  }));

describe(`${SIREN_REPRAMP}, jumping on the ramp's crest edge`, () => {
  it('walks as recorded before the Repulsor (readout rms < 4 km/h)', () => {
    const { take, run } = sirenCrest();
    expect(rms(take, run, 690, 823)).toBeLessThan(4);
  });

  it("leaves the ramp and climbs at the game's speed to the HUD gap (readout rms < 5 km/h, 846-1080)", () => {
    const { take, run } = sirenCrest();
    expect(rms(take, run, 846, 1080)).toBeLessThan(5);
  });

  // Dropped (Ethan, 2026-12-10): the target after the sky roof (1146-1430).
  // The game's robot reached the roof (its fall from 1131 lands at 1430),
  // keeping its horizontal speed across the contact, with no enemy focused.
  // What decides the fall is how the crest-edge launch splits into vertical
  // and horizontal speed, which no read fixes: every crest start that
  // reaches the roof misses the launch window by 12 to 35 km/h rms
  // (findings/sky-roof-research-2026-12-10.md).
});

/**
 * MATCH-Terminus-repramp-Tyr-13-1: the same rep-ramp on the Tyr robot, a
 * fresh spawn with no free jump (Ethan). W from frame 104, first jump 233,
 * dash 323, E 385-389, jump 413. The HUD's speed is unreadable from about
 * 330 to 690 (the sky roof).
 *
 * Start: Spearhead spawn 4 (team 0, yaw 45.7), the only pin whose replay
 * fits the walk's range readout (median 4.6 %, the next 23 %); moved 2 m
 * along -X and 2 m along +Y (median 1.1 %). Quarter turn 0.
 */
const TYR_REPRAMP = 'MATCH-Terminus-repramp-Tyr-13-1';
// The HUD's speed inside the "gap" (330-690), read by eye beside the robot
// on Linux (fr_hud_speed.py finds 277 at 499 and 257 at 539 too): the
// robot hides it through 505-535 and is off-screen 565-675, where the
// camera is pinned under the roof. findings/sky-roof-research-2026-12-10.md.
const TYR_CLIMB: [number, number][] = [
  [499, 277],
  [541, 257],
  [547, 252],
  [553, 250],
  [559, 248],
];

/** Frontliner in the replay: the frame whose update activated it (the
 * Repulsor ticks after the movement, so that frame's move is unbuffed), and
 * the frame whose timer tick removed it (after its move, so that move is
 * the last buffed one). */
const frontliner = { on: -1, off: -1 };
const tyrRepRamp = () =>
  get(TYR_REPRAMP, () => ({
    robot: TYR_GARUDA,
    yawTurns: 0,
    start: matchStart('Terminus', 'Spearhead', 4, [-2, 2]),
    onFrame: (f, s) => {
      const t = s.robot.talents.get(FRONTLINER)!;
      if (t.active && frontliner.on < 0) frontliner.on = f;
      if (!t.active && frontliner.on >= 0 && frontliner.off < 0)
        frontliner.off = f;
    },
  }));

describe(`${TYR_REPRAMP}, exact inputs`, () => {
  it('is where the range readout says from the walk to the top of the launch (median gap < 3 %)', () => {
    const { take, run } = tyrRepRamp();
    expect(rangeGap(take, run, 104, 490)).toBeLessThan(0.03);
  });

  it('hits the ramp\'s left lip on the way up (Ethan: "another force")', () => {
    // A side hit right after the jump: the velocity turns about 50 degrees
    // and the speed drops by about 100 km/h within two frames.
    const { run } = tyrRepRamp();
    const j = run.jumps[1];
    const drop = Math.max(
      ...run.kmh.slice(j, j + 8).map((v, i, a) => (i ? a[i - 1] - v : 0))
    );
    expect(drop).toBeGreaterThan(60);
  });

  it("starts Frontliner with the E and ends it 10 s later, where the game's landed walk drops from 125 km/h", () => {
    // The HUD shows the Repulsor's activation at 387 and the chip until 997
    // (its fade); the landed walk holds 125 km/h (104 x 1.2) and falls to
    // 104 by 1011. The sim's timer counts frames 387 to 986 (600 x 1/60 s)
    // and the last buffed move is 986's. Every readout of 124 km/h or more
    // samples a buffed move (its hold covers f-5..f; the 119 at 957-960 is
    // a dip within the walk), and from 12 frames after the end every
    // readout is under 120 (116 at 999, 104 by 1011; the next jump is 1028).
    const { take } = tyrRepRamp();
    expect(frontliner.on).toBe(387);
    expect(frontliner.off - frontliner.on + 1).toBe(600);
    const walk = cleanReadouts(take).filter(([f]) => f >= 927 && f < 1020);
    for (const [f, v] of walk) {
      if (v >= 124) expect(f - 5).toBeLessThanOrEqual(frontliner.off);
      if (f > frontliner.off + 12) expect(v).toBeLessThan(120);
    }
  });

  // An enemy is focused from 500-501 (red name and marker just above the
  // crosshair; the range readout follows it from 804 m at 504) to about 860.
  // The dash took its direction at 498, before it (dash.ts: once, as the
  // active state starts), so the focus cannot steer it: a replay with the
  // read focus from 501 (focusRead) falls as the plain one does.
  it('the focus read from the video (501 on) leaves the fall as it is (rms within 1 km/h)', () => {
    const { take, run } = tyrRepRamp();
    const range = take.range.filter(([f]) => f >= 504 && f <= 860);
    const focused = replay(take, {
      robot: TYR_GARUDA,
      yawTurns: 0,
      start: matchStart('Terminus', 'Spearhead', 4, [-2, 2]),
      focusRead: { from: 501, to: 860, range },
    });
    expect(
      Math.abs(rms(take, focused, 684, 885) - rms(take, run, 684, 885))
    ).toBeLessThan(1);
  });

  // A contrast: from the range-fitted start the dash climbs about 27 km/h
  // faster than the HUD (285 against 257 at 541), meets the roof at 560
  // (the game at about 595-600) with 207 km/h horizontal, then grazes the
  // first diamond rail's side at 660 and lands on a raised structure at 834
  // (the game on the low floor at about 890).
  it('climbs too fast and falls apart from the range-fitted start (contrast)', () => {
    const { take, run } = tyrRepRamp();
    expect(
      Math.min(
        ...TYR_CLIMB.slice(1).map(([f, v]) => -readoutError(run.kmh, f, v))
      )
    ).toBeGreaterThan(20);
    expect(rms(take, run, 684, 885)).toBeGreaterThan(50);
  });
});

/**
 * The rail graze. Placed 7 m further along +Y (across the view) before the
 * climb, the capsule meets the lower 45-degree face of the first diamond
 * rail under the roof (BlockingVolume_48, z 270.5 to 303.0 m): the slide
 * turns about half the vertical speed into sideways speed, so the robot
 * climbs slower (the HUD's 257 to 248 over 541-559), meets the roof 40
 * frames later (the fall fit's 595) with about 222 km/h horizontal, and
 * drifts away from the rail, so its fall misses the raised structure and
 * lands on the low floor (about 897; the game about 890).
 *
 * Why a nudge, not a start: the place across the view comes from the
 * ramp's left-lip hit at 413 (a yes/no side contact that turns the
 * velocity about 50 degrees), and no readout fixes it (the range readout
 * measures along the view; it matches within 1.1 % either way). Start
 * offsets move it chaotically (y at 470 from 1105 to 1138 m over 1 m of
 * start). It is a plateau, not a fit to one value: any 6.5 to 8.5 m from
 * 430 to 500 gives the climb within 1 km/h, the roof at 600-603 and the
 * fall at 0.8 to 1.3 km/h rms; 5 m does not meet the rail (69), 9 m 2.6.
 * findings/sky-roof-research-2026-12-10.md.
 */
const TYR_RAIL = `${TYR_REPRAMP} (rail graze)`;
const tyrRail = () =>
  get(TYR_RAIL, () => ({
    robot: TYR_GARUDA,
    yawTurns: 0,
    start: matchStart('Terminus', 'Spearhead', 4, [-2, 2]),
    nudge: { frame: 470, by: [0, 7, 0] },
  }));

describe(`${TYR_REPRAMP}, grazing the diamond rail under the roof`, () => {
  it('is where the range readout says to the top of the launch (median gap < 3 %)', () => {
    const { take, run } = tyrRail();
    expect(rangeGap(take, run, 104, 490)).toBeLessThan(0.03);
  });

  it("climbs at the HUD's speed after the dash (499 and 541-559 within 3 km/h)", () => {
    const { run } = tyrRail();
    for (const [f, v] of TYR_CLIMB)
      expect(Math.abs(readoutError(run.kmh, f, v))).toBeLessThan(3);
  });

  it('matches the game falling from the roof: readout rms < 5 km/h', () => {
    const { take, run } = tyrRail();
    expect(rms(take, run, 684, 885)).toBeLessThan(5);
  });

  it('lands on the low floor within 10 frames of the game (about 890)', () => {
    const { run } = tyrRail();
    const land = run.landings.find((f) => f > 700)!;
    expect(Math.abs(land - 890)).toBeLessThanOrEqual(10);
  });
});

// ------------------------------------------------------------------ ramp-rep

/**
 * MATCH-Fissure-rampbounce-rep-Siren-13-1: Fissure (map id Mont), Last
 * Robot Standing+ (mode EliminationPlus), the south-west spawn (Ethan):
 * spawn 5 (team 1, yaw 12.4, the only pin whose replay fits the walk's
 * range readout: median 4.5 %, the next 48 %), moved 2.5 m along +X
 * (median 3.0 % over the spawn and walk). Quarter turn 3. The robot appears
 * at about frame 340 and stands until W at 569, walks to the pipes, then
 * jumps (1932, its first: gravity scale 1.2), dashes (2034), hits the pipe
 * ramp's lip and jumps (2074), fires the Repulsor (E 2141-2146) and dashes
 * twice more. The range readout before 1850 was read on Linux
 * (fr_range_read.py); the Windows OCR covers 1850 on.
 */
const FISSURE = 'MATCH-Fissure-rampbounce-rep-Siren-13-1';
const fissure = () =>
  get(FISSURE, () => ({
    robot: SIREN,
    yawTurns: 3,
    start: matchStart('Mont', 'EliminationPlus', 5, [2.5, 0]),
  }));

describe(`${FISSURE}, exact inputs`, () => {
  it('is where the range readout says from the spawn to the pipes (median gap < 5 %)', () => {
    const { take, run } = fissure();
    expect(rangeGap(take, run, 345, 1610)).toBeLessThan(0.05);
  });

  it("leaves the Repulsor at the game's speed (within 10 km/h at 2146)", () => {
    // 351 on the HUD at 2154 (its hold covers 2149-2154); the sim's push
    // starts from its own speed, so this holds while the paths differ.
    const { run } = fissure();
    expect(Math.abs(Math.max(...run.kmh.slice(2146, 2155)) - 351)).toBeLessThan(
      10
    );
  });

  // No maneuvre target (dropped 2026-12-10, Ethan; findings/repulsor-ramp-
  // linux-2026-12-10.md). In the game the dash (2034) runs into the pipe
  // ramp's lip and the robot bounces (sparks at 2080; the jump at 2074);
  // the replay's robot passes over it. A start sweep (+-4 m) gets the bounce
  // only from starts the walk's range readout rules out (13 to 15 % against
  // 3.5 %), and every start is 33 to 163 km/h rms off after it: from 2100
  // an enemy is focused at the crosshair through the dashes and the
  // Repulsor, which the replay cannot model without its positions. Too
  // many variables: an isolated take of the pipe bounce replaces it.
});

// -------------------------------------------- the range readout on scenery

/**
 * Where the crosshair rests on scenery with nothing focused
 * (support/scenery_range.ts; findings/aim-trace-boundary-2026-12-10.md).
 * Left out, by take:
 * - ramp jumps: the start (the 1000 m and short-range dummies, focused);
 *   take 1's 837-858 and 921-948, the crosshair on a block's top edge (the
 *   game reads the block at 60 and 30 m, the sim what is behind it at 470
 *   and 440 m: a fraction of a degree apart);
 * - Terminus: the first 130 frames (the countdown: the game reads 200 m,
 *   InitialTargetDistance, before its first trace; the sim traces from the
 *   first frame); Siren's 345-399, a teammate in line with the crosshair
 *   (191 m against the sim's 181); Siren after the ramp's launch (880 on:
 *   the flight to the sky roof, its target dropped above); Tyr from 500, an
 *   enemy focused to about 860 (above), then the fight after the landing
 *   (enemy markers by the crosshair; the readout switches between an
 *   enemy's distance, 479 m at 990, and the scenery). Under the roof the
 *   old sim read 0 m with its camera inside the ceiling slab; the trace now
 *   passes the slab (InvisibleWall ignores Visibility);
 * - Fissure: 562-673 and 887-902, a teammate under the crosshair; from
 *   1100 the replay leaves the game's path (the pipe bounce, above).
 */
const MATCH_SCENERY: [
  string,
  () => { take: ExactTake; run: ReplayResult },
  SceneryWindow[],
][] = [
  [
    'TECH-rampjump-Siren-13-1',
    () => rampJump('TECH-rampjump-Siren-13-1'),
    [
      { from: 420, to: 540 },
      { from: 606, to: 666 },
      { from: 675, to: 825 },
      { from: 960, to: 1149 },
    ],
  ],
  [
    'TECH-rampjump-Siren-13-2',
    () => rampJump('TECH-rampjump-Siren-13-2'),
    [
      { from: 387, to: 639 },
      { from: 657, to: 825 },
      { from: 843, to: 900 },
      { from: 924, to: 1155 },
    ],
  ],
  [
    SIREN_REPRAMP,
    sirenRepRamp,
    [
      { from: 150, to: 219 },
      { from: 237, to: 336 },
      { from: 408, to: 786 },
    ],
  ],
  [
    TYR_REPRAMP,
    tyrRepRamp,
    [
      { from: 162, to: 264 },
      { from: 288, to: 318 },
      { from: 378, to: 390 },
      { from: 432, to: 450 },
      { from: 477, to: 498 },
    ],
  ],
  // The rail graze (above): nudged 7 m across the view at 470, so its aim
  // from there to the dash is checked on its own (3.5 m at 447 m, 0.8 %).
  [TYR_RAIL, tyrRail, [{ from: 477, to: 498 }]],
  [
    FISSURE,
    fissure,
    [
      { from: 686, to: 767 },
      { from: 776, to: 863 },
      { from: 992, to: 1013 },
    ],
  ],
];

describe.each(MATCH_SCENERY)(
  '%s, the range readout on scenery',
  (_name, run, windows) => {
    sceneryRangeTests(run, windows);
  }
);
