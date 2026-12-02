/**
 * Firing-range techs (TECH-surf-Loki-max-1, TECH-wavedash-Tyr-max-3) with
 * the view measured per frame: findings/wave-dash-2026-12-02.md. Nothing is
 * tuned. Inferred, not read from the frames: surf's dash before the
 * recording, and that the wave dash's dashes 3 and 4 were still focused at
 * activation (their readouts were far at the last refresh before it).
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import { emptyColliderSet } from '../../src/scripts/movement/collision/exact/colliders';
import { NO_INPUT } from '../../src/scripts/movement/input/input_state';
import { size, vec } from '../../src/scripts/movement/math/vec';
import { driveSession } from './support/drive_session';
import { box } from './support/rules_fixture';

interface Take {
  keys: Record<string, [number, number][]>;
  view: [number, number][];
  readout: [number, number][];
  gauge?: number[];
}
const TECHS = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, 'reference/techs/techs-2026-11-29.json'),
    'utf-8'
  )
) as { surf: Take; wave: Take };

/** The overlay lights about 2 frames before the game reacts. */
const LAG = 2;
const FLOOR = 6765;

interface Setup {
  chassisId: string;
  torsoId: string;
  /** A jump before the take: the robot is used, gravity scale 1.0. */
  priorJump?: boolean;
  priorDash?: boolean;
  /** Default `side`, the right shoulder: both takes' camera. */
  cameraRig?: 'side' | 'central';
  /** Dash activation frames (the HUD icon); else the Shift keys plus LAG. */
  dashes?: number[];
  /** [first frame, last frame, focused distance in m]. */
  focus?: [number, number, number][];
}

function run(take: Take, setup: Setup) {
  const set = emptyColliderSet();
  set.hulls.push(box([-3e5, -3e5, FLOOR - 1000], [3e5, 3e5, FLOOR]));
  const s = driveSession({
    world: new ExactCollisionWorld(set),
    chassisId: setup.chassisId,
    torsoId: setup.torsoId,
    spawn: vec(0, 0, FLOOR + 715.5),
    spawnYaw: 90,
    mapId: 'FiringRange',
    cameraRig: setup.cameraRig ?? 'side',
  });
  const look = (f: number) => ({
    viewPitch: take.view[f][0],
    viewYaw: 90 - take.view[f][1],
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
  const kmh: number[] = [];
  const landings: number[] = [];
  let falling = s.movement.isFalling();
  const startY = s.movement.location.y;
  const travel: number[] = [];
  for (let f = 0; f < take.view.length; f++) {
    const focused = setup.focus?.find(([a, b]) => f >= a && f <= b);
    const start = s.lastAim!.start;
    s.focus = focused
      ? vec(start.x, start.y + focused[2] * 100, start.z)
      : null;
    if (take.gauge)
      s.robot.fuel.value = Math.fround(
        (take.gauge[f] / 100) * s.robot.fuel.maxValue
      );
    s.update(1 / 60, {
      ...look(f),
      forward: +down('W', f) - +down('S', f),
      right: +down('D', f) - +down('A', f),
      jump: down('Space', f),
      dash: setup.dashes
        ? setup.dashes.some((a) => f >= a && f < a + 6)
        : down('Shift', f),
    });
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

describe('wave dash (Tyr), through the fourth dash', () => {
  const r = run(TECHS.wave, {
    chassisId: 'BP_Module_Tyr_Chassis.0',
    torsoId: 'BP_Module_Pursuer_Torso.0',
    // A new robot (1.2 until its first Jump's power ends): the first
    // landing, 227 to 231, fits only that.
    dashes: [219, 321, 473, 609],
    focus: [
      [0, 230, 1009],
      [318, 321, 450],
      [468, 473, 312],
      [604, 609, 166],
    ],
  });

  it('starts as a new robot', () => {
    expect(r.gravityAtStart).toBe(Math.fround(1.2));
  });

  it('ratchets up as recorded', () => {
    expect(r.rms).toBeLessThan(10);
    for (const [f, v] of [
      [283, 167],
      [381, 230],
      [529, 282],
      [669, 301],
    ])
      expect(Math.abs(r.kmh[f] - v)).toBeLessThanOrEqual(7);
  });

  it('lands as recorded', () => {
    for (const f of [231, 392, 528])
      expect(Math.min(...r.landings.map((l) => Math.abs(l - f)))).toBeLessThan(
        4
      );
  });

  it('covers the floor markers as recorded', () => {
    // 100 m at about frame 390, 400 m at about 645 (+-15 frames each).
    expect(Math.abs(r.travel[645] - r.travel[390] - 300)).toBeLessThan(35);
  });
});

/**
 * G1b-firstjump-Loki-max-1 and G1b-bastion-firstjump-Loki-max-1 (readout
 * every 0.1 s): findings/gravity-scale-2026-12-01.md.
 * The Bastion take is probably Siren legs (unconfirmed); its Jump Jet data
 * equals Loki's.
 */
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
    // [measured peak km/h, airtime s], range and Bastion.
    const measured = [
      { scale: Math.fround(1.2), peak: [42, 43], air: [3.23, 3.23] },
      { scale: 1, peak: [53, 54], air: [3.68, 3.73] },
    ];
    for (const m of measured) {
      let peak = 0;
      let off = -1;
      let land = -1;
      for (let f = 0; f < 400; f++) {
        s.update(1 / 60, { ...NO_INPUT, jump: f < 3 });
        const vz = s.movement.velocity.z;
        if (s.robot.jetpack.state === 'jump')
          expect(s.movement.params.gravityScale).toBe(m.scale);
        else if (off >= 0) expect(s.movement.params.gravityScale).toBe(1);
        peak = Math.max(peak, vz * 0.036);
        if (off < 0 && vz > 1) off = f;
        if (off >= 0 && land < 0 && f > off + 60 && !s.movement.isFalling())
          land = f;
      }
      const air = (land - off) / 60;
      expect(peak).toBeGreaterThan(m.peak[0] - 2);
      expect(peak).toBeLessThan(m.peak[1] + 2);
      expect(air).toBeGreaterThan(m.air[0] - 0.05);
      expect(air).toBeLessThan(m.air[1] + 0.05);
    }
  });
});
