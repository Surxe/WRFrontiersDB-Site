/**
 * Rules-layer tests against the firing-range measurements (MVP session 7):
 * Loki at level 13 driven as drive mode builds it (driveSession) on a flat
 * floor, its numbers compared with what the recordings measured, within
 * the agreed tolerances (findings/firing-range-2026-11-29.json
 * `conventions`, 11-mvp-readiness.md section 3):
 *
 * - the readout is `|V| x 0.036` km/h (3D), a whole number, sampled every
 *   0.1 s, plus or minus 2 km/h;
 * - times plus or minus 1 frame where the recording gives frames, input
 *   2 frames after the key overlay (plus or minus 1);
 * - counts and directions exact.
 *
 * A failure beyond tolerance is a finding, not a value to tune.
 *
 * Measurements: findings/firing-range-2026-11-29.md (session R) and its
 * fixture; findings/gravity-scale-2026-12-01.md (G1, G1b);
 * findings/firing-range-rerecord-2026-12-02.md (S1). Recordings (D31) are
 * linked per describe. The robot of most takes had jumped before (gravity
 * scale 1.0, G2): `used()` sets it; a new robot keeps BP_Character's 1.2.
 *
 * Covered elsewhere: W1 (wall_recordings.ts), F1 powered airtimes per
 * chassis (jump_fuel.ts), G1b first-jump phases (tech_recordings.ts), D1b
 * air dashes (camera_aim.ts), the techs (tech_recordings.ts,
 * exact_recordings.ts).
 */
import { describe, expect, it } from 'vitest';
import { ExactCollisionWorld } from '../../../src/scripts/movement/collision/exact/world';
import { emptyColliderSet } from '../../../src/scripts/movement/collision/exact/colliders';
import {
  NO_INPUT,
  type InputState,
} from '../../../src/scripts/movement/input/input_state';
import { vec } from '../../../src/scripts/movement/math/vec';
import type { MovementSession } from '../../../src/scripts/movement/session';
import { driveSession } from '../support/drive_session';
import { box } from '../support/rules_fixture';

const DT = 1 / 60;
const LOKI = 'BP_Module_Loki_Chassis.0';
const KMH = 0.036;
const READOUT_KMH = 2;

interface Setup {
  chassis?: string;
  /** A block `ledge` cm high under the start, ending at x = 0. */
  ledge?: number;
}

/** A robot settled on the floor (1 s idle), as a new robot. */
function robot(setup: Setup = {}): MovementSession {
  const H = 2e5;
  const set = emptyColliderSet();
  set.hulls.push(box([-H, -H, -1000], [H, H, 0]));
  let x = -90000;
  let z = 700.5;
  if (setup.ledge) {
    set.hulls.push(box([-H, -H, 0], [0, H, setup.ledge]));
    x = -2000;
    z += setup.ledge;
  }
  const s = driveSession({
    world: new ExactCollisionWorld(set),
    chassisId: setup.chassis ?? LOKI,
    spawn: vec(x, 0, z),
    mapId: 'FiringRange',
    repulsorLevel: false,
  });
  for (let i = 0; i < 60; i++) s.update(DT, NO_INPUT);
  return s;
}

/** A robot that has jumped before: gravity scale 1.0 (G2, G1b). */
function used(setup: Setup = {}): MovementSession {
  const s = robot(setup);
  s.movement.params.gravityScale = 1;
  return s;
}

const readout = (s: MovementSession): number => {
  const v = s.movement.velocity;
  return Math.hypot(v.x, v.y, v.z) * KMH;
};

/** Run `frames` updates of `input(f)` (f from 1); one readout per frame. */
function drive(
  s: MovementSession,
  frames: number,
  input: (f: number) => Partial<InputState>
): number[] {
  const out: number[] = [];
  for (let f = 1; f <= frames; f++) {
    s.update(DT, { ...NO_INPUT, ...input(f) });
    out.push(readout(s));
  }
  return out;
}

/**
 * Acceleration and top speed (D2's top-speed takes, W from standstill;
 * session R): the readout followed the simulator within its rounding in all
 * three takes. K2: 3222.2 cm/s reads 116 km/h.
 * Recordings: file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/D2-topspeed-Loki-max-1.mp4 (to -3).
 */
describe('ACCEL, K2: W from standstill (Loki L13)', () => {
  const kmh = drive(used(), 480, () => ({ forward: 1 }));
  it.each([
    [0.35, 31.8],
    [1.02, 52.9],
    [2.02, 69.7],
    [3.02, 82.7],
    [4.02, 94.0],
    [5.02, 104.6],
    [6.02, 114.8],
  ])('at %f s reads %f km/h (plus or minus 2)', (t, expected) => {
    expect(Math.abs(kmh[Math.round(t / DT) - 1] - expected)).toBeLessThan(
      READOUT_KMH
    );
  });
  it('tops out at 116 km/h by about 6.2 s', () => {
    expect(Math.round(kmh[479])).toBe(116);
    const top = kmh.findIndex((k) => Math.round(k) >= 116);
    expect(Math.abs((top + 1) * DT - 6.2)).toBeLessThan(0.15);
  });
});

/**
 * D2 (session R): Shift 4 to 7 frames after W from standstill peaks at
 * 189 to 196 km/h and lands 72 to 74 frames after the key overlay's Shift
 * (70 to 72 after the game acts on it); from top speed the W dash peaks at
 * 200 to 201 (MaxSpeedModifier is an Add) and decays to 116. Ground dash
 * distance: Ethan's estimate 108 m plus or minus 5; D1's W take shortened
 * the reticle range by 116 m.
 * Recordings: file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/D2-standstill-Loki-max-1.mp4 (to -3),
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/D2-topspeed-Loki-max-1.mp4 (to -3), file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/D1-W-level-Loki-max-1.mp4.
 */
describe('D2: dash speed (Loki L13, used robot)', () => {
  for (const lag of [4, 5, 6, 7]) {
    it(`standstill, Shift ${lag} frames after W: peak 190 and landing 71 frames after Shift (plus or minus 2)`, () => {
      const s = used();
      let air = false;
      let landing = -1;
      let peak = 0;
      for (let f = 1; f <= 400; f++) {
        s.update(DT, {
          ...NO_INPUT,
          forward: 1,
          dash: f >= lag && f < lag + 3,
        });
        peak = Math.max(peak, readout(s));
        if (s.movement.isFalling()) air = true;
        else if (air && landing < 0) landing = f;
      }
      expect(Math.abs(Math.round(peak) - 190)).toBeLessThanOrEqual(READOUT_KMH);
      expect(Math.abs(landing - lag - 71)).toBeLessThanOrEqual(2);
    });
  }

  it('from top speed: peaks at 201 (Add 3000 to MaxSpeedChannel) and decays to 116', () => {
    const s = used();
    drive(s, 480, () => ({ forward: 1 }));
    const kmh = drive(s, 600, (f) => ({ forward: 1, dash: f <= 3 }));
    expect(Math.abs(Math.max(...kmh) - 201)).toBeLessThan(READOUT_KMH);
    expect(Math.round(kmh[599])).toBe(116);
  });

  it('a standstill ground dash covers 108 to 116 m to the stop', () => {
    const s = used();
    const x0 = s.movement.location.x;
    drive(s, 600, (f) => ({ forward: f <= 5 ? 1 : 0, dash: f >= 5 && f < 8 }));
    const v = s.movement.velocity;
    expect(Math.hypot(v.x, v.y)).toBeLessThan(1);
    const m = (s.movement.location.x - x0) / 100;
    expect(m).toBeGreaterThanOrEqual(108 - 5);
    expect(m).toBeLessThanOrEqual(116 + 1);
  });
});

/**
 * J1 (session R; fixture): a standing 8-frame Space tap by a used robot:
 * the Jump phase climbs 50 km/h per s, apex 2.2 s after the thrust starts,
 * airtime 3.75 s (plus or minus 1 frame), landing readout 78. A new robot's
 * first Jump climbs 40 km/h per s (Siren, Artemis; G1b).
 * Recordings: file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/J1-tap-Loki-max-1.mp4 (to -5); new robot:
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-01/G1b-firstjump-Loki-max-1.mp4.
 */
describe('J1: jump airtime (Loki L13)', () => {
  function tap(s: MovementSession) {
    let takeoff = -1;
    let apex = -1;
    let land = -1;
    let lastAir = 0;
    const kmh: number[] = [];
    for (let f = 1; f <= 400 && land < 0; f++) {
      s.update(DT, { ...NO_INPUT, jump: f <= 8 });
      if (takeoff < 0 && s.robot.jetpack.state === 'jump') takeoff = f;
      if (takeoff < 0) continue;
      kmh.push(readout(s));
      if (apex < 0 && f > takeoff + 5 && s.movement.velocity.z <= 0) apex = f;
      if (s.movement.isMovingOnGround()) land = f;
      else lastAir = readout(s);
    }
    return { takeoff, apex, land, lastAir, kmh };
  }

  it('used robot: 50 km/h per s, apex at 2.2 s, airtime 3.75 s, lands at 78 km/h', () => {
    const j = tap(used());
    // The climb over the Jump's second half second.
    const climb = (j.kmh[60] - j.kmh[30]) / (30 * DT);
    expect(Math.abs(climb - 50)).toBeLessThan(1);
    expect(Math.abs((j.apex - j.takeoff) * DT - 2.2)).toBeLessThanOrEqual(DT);
    expect(Math.abs((j.land - j.takeoff) * DT - 3.75)).toBeLessThanOrEqual(DT);
    expect(Math.abs(j.lastAir - 78)).toBeLessThan(READOUT_KMH);
  });

  it("new robot's first Jump: 40 km/h per s while powered", () => {
    const j = tap(robot());
    const climb = (j.kmh[60] - j.kmh[30]) / (30 * DT);
    expect(Math.abs(climb - 40)).toBeLessThan(1);
  });
});

/**
 * G1, G2 (gravity-scale-2026-12-01.md; session R): falls off a ledge, the
 * gravity fitted from the readout. A new robot (rejoin or menu respawn)
 * falls at 1620 to 1700 cm/s2 (scale 1.2); after a Jump or Fly at 1340 to
 * 1460 (scale 1.0; the fixture: 1400 plus or minus 60). The firing range's
 * ledge: 11065 cm.
 * Recordings: file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/G1-Loki-max-1.mp4 (to -3), file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/G2-tap-Loki-max-1.mp4,
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/G2-fly-Loki-max-1.mp4 (each to -3);
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-01/G1-respawn-Loki-max-1.mp4
 * (and -2, G1-rejoin-Loki-max-1 and -2, G2-tap-Loki-max-1 to -4).
 */
describe('G1, G2: falls off the 11065 cm ledge (Loki L13)', () => {
  function fallGravity(s: MovementSession): number {
    let start = -1;
    let v1 = 0;
    for (let f = 1; f <= 600; f++) {
      s.update(DT, { ...NO_INPUT, forward: start < 0 ? 0.3 : 0 });
      if (start < 0 && s.movement.isFalling()) start = f;
      if (start > 0 && f === start + 30) v1 = s.movement.velocity.z;
      if (start > 0 && f === start + 90)
        return (v1 - s.movement.velocity.z) / (60 * DT);
    }
    throw new Error('never fell');
  }

  it('a new robot falls at 1680 cm/s2 (measured 1620 to 1700)', () => {
    const g = fallGravity(robot({ ledge: 11065 }));
    expect(g).toBeGreaterThanOrEqual(1620 - 60);
    expect(g).toBeLessThanOrEqual(1700 + 60);
    expect(Math.abs(g - 1680)).toBeLessThan(0.01);
  });

  it('after a Jump or Fly it falls at 1400 (measured 1400 plus or minus 60)', () => {
    const g = fallGravity(used({ ledge: 11065 }));
    expect(Math.abs(g - 1400)).toBeLessThan(60);
  });
});

/**
 * F1, F2 (session R): the gauge (whole percent) after the first Jump of a
 * full tank: Loki 88 %, Siren 93 %, Artemis 93 %; Fly drains 6.0 fuel/s;
 * refill at 0.8 fuel/s, i.e. 4.71, 2.96 and 2.67 % per second, resuming as
 * soon as Fly ends, also while falling.
 * Recordings: file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/J1-hold-Loki-max-1.mp4, file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/F1-Siren-max-1.mp4,
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/F1-Artemis-13-1.mp4.
 */
describe('F1, F2: fuel counts and refill', () => {
  it.each([
    [LOKI, 88, 4.71],
    ['BP_Module_Siren_Chassis.0', 93, 2.67],
    ['BP_Module_Artemis_Chassis.0', 93, 2.96],
  ])(
    '%s: the first Jump leaves %i percent; refills %f percent per second',
    (chassis, afterJump, regenPct) => {
      const s = robot({ chassis });
      const fuel = s.robot.fuel;
      const pct = () => (100 * fuel.value) / fuel.maxValue;
      s.update(DT, { ...NO_INPUT, jump: true });
      expect(Math.round(pct())).toBe(afterJump);
      // Held on into Fly: 6.0 per second, over a second of steady Fly.
      let fly = -1;
      let atFly = 0;
      for (let f = 1; f < 1200 && fuel.value > 0; f++) {
        s.update(DT, { ...NO_INPUT, jump: true });
        if (fly < 0 && s.robot.jetpack.state === 'fly') fly = f;
        if (fly > 0 && f === fly + 10) atFly = fuel.value;
        if (fly > 0 && f === fly + 70)
          expect((atFly - fuel.value) / (60 * DT)).toBeCloseTo(6, 3);
      }
      expect(fuel.value).toBe(0);
      // Released at the cutout: refills while still falling.
      s.update(DT, NO_INPUT);
      expect(s.movement.isFalling()).toBe(true);
      const p0 = pct();
      drive(s, 60, () => ({}));
      expect(s.movement.isFalling()).toBe(true);
      expect(Math.abs(pct() - p0 - regenPct)).toBeLessThan(0.01);
    }
  );
});

/**
 * Y1 (session R): S held from standstill follows the W curve (rms 0.58
 * km/h) until the readout passes 61 km/h (1700 cm/s), where the body turns
 * to face the motion (the forced turn, about 0.5 s).
 * Recordings: file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/Y1-S-Loki-max-1.mp4 (and -2).
 */
describe('Y1: backpedal and the forced turn (Loki L13)', () => {
  it('S follows the W curve; the forced turn starts at 61 km/h and takes about 0.5 s', () => {
    const w = drive(used(), 90, () => ({ forward: 1 }));
    const s = used();
    const yaw0 = s.movement.yaw;
    let turnStart = -1;
    let turned = -1;
    for (let f = 1; f <= 240; f++) {
      s.update(DT, { ...NO_INPUT, forward: -1 });
      const k = readout(s);
      if (f <= 90) expect(Math.abs(k - w[f - 1])).toBeLessThan(READOUT_KMH);
      if (turnStart < 0 && s.movement.forcedTurn) {
        turnStart = f;
        expect(k).toBeGreaterThan(61);
        expect(k).toBeLessThan(61 + READOUT_KMH);
      }
      // Degrees short of facing the motion (yaw0 + 180).
      const away = 180 - Math.abs(((s.movement.yaw - yaw0 + 540) % 360) - 180);
      if (turnStart > 0 && turned < 0 && away < 1) turned = f;
    }
    expect(turnStart).toBeGreaterThan(0);
    expect(Math.abs((turned - turnStart) * DT - 0.5)).toBeLessThan(0.1);
  });
});

/**
 * Y2, Y3 (session R; minima from the finding, recovery read from session
 * R's per-frame readout, `frames/*.csv`, the same way as here: from the last
 * 0.1 s reading of 115 or more before the dip to the first reading of 116
 * after it, W held). A 90-degree camera snap at top speed along a world
 * axis: minima 66 to 71 km/h; back to 116 after 4.62 to 4.92 s. A
 * 60-degree snap on a diagonal (Y2-top-left-3): minimum 108.
 * Recordings: file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/Y2-top-left-Loki-max-1.mp4 (to -3),
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/Y2-top-right-Loki-max-1.mp4 (and -2), file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/Y3-along-left-Loki-max-1.mp4,
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/Y3-along-right-Loki-max-1.mp4.
 */
describe('Y2, Y3: turning at top speed (Loki L13)', () => {
  /** Readouts every 0.1 s after a snap of `turn` degrees from `heading`. */
  function snap(heading: number, turn: number) {
    const s = used();
    drive(s, 480, () => ({ forward: 1, viewYaw: heading }));
    const samples: [number, number][] = [];
    for (let f = 1; f <= 600; f++) {
      s.update(DT, { ...NO_INPUT, forward: 1, viewYaw: heading + turn });
      if (f % 6 === 0) samples.push([f * DT, Math.round(readout(s))]);
    }
    const dip = samples.findIndex(([, k]) => k < 115);
    const t0 = dip > 0 ? samples[dip - 1][0] : 0;
    let m = dip;
    while (m + 1 < samples.length && samples[m + 1][1] <= samples[m][1]) m++;
    const back = samples.findIndex(([, k], i) => i > m && k >= 116);
    return {
      min: samples[m][1],
      backAfter: back < 0 ? null : samples[back][0] - t0,
    };
  }

  it('90 degrees along a world axis: bottoms at 66 to 71, back to 116 after 4.62 to 4.92 s', () => {
    const r = snap(0, 90);
    for (const measured of [68, 66, 68, 71, 68, 69])
      expect(Math.abs(r.min - measured)).toBeLessThanOrEqual(3);
    expect(r.backAfter).not.toBeNull();
    for (const measured of [4.9, 4.92, 4.82, 4.62])
      expect(Math.abs(r.backAfter! - measured)).toBeLessThanOrEqual(0.3);
  });

  it('60 degrees on a diagonal: bottoms at 108 (the per-world-axis weight)', () => {
    expect(Math.abs(snap(45, 60).min - 108)).toBeLessThanOrEqual(READOUT_KMH);
  });
});

/**
 * S1, the step down: MaxStepHeight 500 (BP_Character) from the code; the
 * firing range had no drop under 8 m (Ethan), and every recorded drop
 * (about 8, 12 and 18 m from the readout) was a fall, as here.
 * Recordings: file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/S1-Loki-max-1.mp4 (and -2);
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-01/S1-rampA-Loki-max-1.mp4
 * (and rampB, rampC).
 */
describe('S1: walking off a drop (Loki L13)', () => {
  it.each([
    [400, false],
    [490, false],
    [510, true],
    [830, true],
    [1200, true],
    [1760, true],
  ])('a %i cm drop: falls %s', (drop, falls) => {
    const s = used({ ledge: drop });
    let fell = false;
    for (let f = 1; f <= 240; f++) {
      s.update(DT, { ...NO_INPUT, forward: 1 });
      if (s.movement.isFalling()) fell = true;
    }
    expect(s.movement.location.x).toBeGreaterThan(0);
    expect(fell).toBe(falls);
  });
});
