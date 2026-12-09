/**
 * Pilot talents that buff movement, against the static read of build
 * 5886399475557598571 (findings/talent-buffs-2026-12-08.md): the stat
 * channels' operators (`0x1453ede60`, `0x1453ee060`), the talents'
 * Blueprints (which channels, which operator), the trigger
 * (`0x1456ba2a0`) and the lifetime timer (`0x1455642c0`).
 *
 * The measured side (Frontliner: x1.20 on the top speed, 10 s from the
 * gear's activation) is from the 2026-12-08 match takes; the replay check
 * is in match_recordings.ts. Recordings (D31; on Windows
 * file:///C:/os-shared/... in place of file:///mnt/os-shared/...):
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/match/2026-12-08/MATCH-Terminus-repramp-Tyr-13-1.mp4
 *   (Frontliner from the E at 385; the HUD's activation 387, chip's last
 *   frame 997; landed walk 125 then 104 km/h)
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/match/2026-12-08/MATCH-Terminus-repramp-Tyr-13-2.mp4
 *   (activation 592, chip's last frame 1204; It Takes Two 134 to 1036)
 */
import { describe, expect, it } from 'vitest';
import { f32, vec } from '../../src/scripts/movement/math/vec';
import {
  FloatChannel,
  modify,
} from '../../src/scripts/movement/rules/stat_channel';
import {
  FRONTLINER,
  GEAR_HACKER,
  GEARHEAD,
  IT_TAKES_TWO,
  PARASITE_PROTOCOL,
  parseTalent,
} from '../../src/scripts/movement/data/pilot_talent';
import type { RobotCharacter } from '../../src/scripts/movement/rules/robot_character';
import {
  chassisRobot,
  FLOOR,
  readTable,
  restingZ,
} from './support/rules_fixture';

const DT = 1 / 60;
const TYR = 'BP_Module_Tyr_Chassis.0';
const KMH = 0.036;

describe('stat channels (Channel::Apply 0x1453ede60, modifier 0x1453ee060)', () => {
  it('each operator maps (base, current)', () => {
    expect(modify({ type: 'Multiply', value: 2 }, 10, 30)).toBe(60);
    expect(modify({ type: 'Grow', value: 0.5 }, 10, 30)).toBe(35);
    expect(modify({ type: 'Add', value: 3 }, 10, 30)).toBe(33);
    expect(modify({ type: 'Set', value: 7 }, 10, 30)).toBe(7);
  });

  it('runs Multiply, then Grow, then Add, then Set, whatever the order added', () => {
    const c = new FloatChannel();
    c.set('dash', { type: 'Add', value: 3000 });
    c.set('frontliner', { type: 'Grow', value: 0.2 });
    c.set('it takes two', { type: 'Multiply', value: f32(1.15) });
    expect(c.modifiers().map((m) => m.type)).toEqual([
      'Multiply',
      'Grow',
      'Add',
    ]);
    // 2000 x 1.15 = 2300; Grow on the value entering its list: + 460;
    // then + 3000.
    expect(c.apply(2000)).toBeCloseTo(2000 * 1.15 * 1.2 + 3000, 2);
  });

  it('two Grows share one base (add their factors)', () => {
    const c = new FloatChannel();
    c.set('a', { type: 'Grow', value: 0.2 });
    c.set('b', { type: 'Grow', value: 0.15 });
    expect(c.apply(1000)).toBeCloseTo(1350, 3);
  });

  it('a holder replaces its own modifier; deleting it restores the value', () => {
    const c = new FloatChannel();
    c.set('a', { type: 'Grow', value: 0.2 });
    c.set('a', { type: 'Add', value: 5 });
    expect(c.size).toBe(1);
    expect(c.apply(100)).toBe(105);
    c.delete('a');
    expect(c.apply(100)).toBe(100);
  });
});

describe('talent data (PilotTalent.json, the Blueprints)', () => {
  const table = () => readTable('PilotTalent');

  it("Frontliner: Grow by SpeedBoostTalents (0.2) on MaxSpeed and MaxAcceleration, 10 s, Reactivate", () => {
    const t = parseTalent(table(), FRONTLINER);
    if (!t.moves) throw new Error('Frontliner moves');
    expect(t.name).toBe('Frontliner');
    expect(t.trigger).toBe('gear-activated');
    expect(t.lifetime).toBe(10);
    expect(t.reactivation).toBe('Reactivate');
    expect(t.modifiers).toEqual([
      { channel: 'MaxSpeed', type: 'Grow', value: 0.2 },
      { channel: 'MaxAcceleration', type: 'Grow', value: 0.2 },
    ]);
  });

  it('It Takes Two: Multiply by 1 + 0.15 on both, for the Duration stat (15 s), Ignore', () => {
    const t = parseTalent(table(), IT_TAKES_TWO);
    if (!t.moves) throw new Error('It Takes Two moves');
    expect(t.trigger).toBe('assist');
    expect(t.lifetime).toBe(15);
    expect(t.reactivation).toBe('Ignore');
    expect(t.modifiers.map((m) => [m.channel, m.type, m.value])).toEqual([
      ['MaxSpeed', 'Multiply', f32(1.15)],
      ['MaxAcceleration', 'Multiply', f32(1.15)],
    ]);
  });

  it('Gear Hacker, Gearhead and Parasite Protocol do not move the robot', () => {
    for (const id of [GEAR_HACKER, GEARHEAD, PARASITE_PROTOCOL])
      expect(parseTalent(table(), id).moves).toBe(false);
  });
});

/** Tyr 13 (Idy Demerost's robot in the takes) with the Repulsor, at rest. */
function tyr(talents: string[]): RobotCharacter {
  const r = chassisRobot(TYR, [FLOOR], vec(0, 0, restingZ(0)), {
    repulsor: null,
    talents,
  });
  for (let i = 0; i < 40; i++) step(r);
  return r;
}

function step(
  r: RobotCharacter,
  s: { walk?: boolean; repulsor?: boolean; dash?: boolean; jump?: boolean } = {}
): void {
  r.update(DT, s.walk ? vec(1, 0, 0) : vec(0, 0, 0), {
    jump: s.jump ?? false,
    dash: s.dash ?? false,
    repulsor: s.repulsor ?? false,
    aim: vec(-1, 0, 0),
  });
}

describe('Frontliner on a robot', () => {
  it('starts with the Repulsor, not with the dash or a jump', () => {
    const r = tyr([FRONTLINER]);
    const t = r.talents.get(FRONTLINER)!;
    step(r, { dash: true });
    for (let i = 0; i < 90; i++) step(r);
    step(r, { jump: true });
    for (let i = 0; i < 90; i++) step(r);
    expect(t.active).toBe(false);
    step(r, { repulsor: true });
    expect(t.active).toBe(true);
    expect(r.movement.maxSpeedChannel.describe()).toBe('Grow 0.2');
    expect(r.movement.maxAccelerationChannel.describe()).toBe('Grow 0.2');
  });

  it('lasts 600 updates at 60 fps counting the activation frame (10 s; HUD activation 387 -> off 986, chip last seen 997)', () => {
    const r = tyr([FRONTLINER]);
    const t = r.talents.get(FRONTLINER)!;
    step(r, { repulsor: true });
    let on = 1;
    while (t.active) {
      step(r);
      on++;
    }
    // The timer counts the activation frame (the Repulsor ticks after that
    // frame's move) through the frame whose move is the last buffed one.
    expect(on).toBe(600);
    expect(r.movement.maxSpeedChannel.size).toBe(0);
  });

  it('a second gear use while it runs restarts the 10 s (Reactivate)', () => {
    const r = tyr([FRONTLINER]);
    const t = r.talents.get(FRONTLINER)!;
    step(r, { repulsor: true });
    for (let i = 0; i < 300; i++) step(r);
    step(r, { repulsor: true });
    expect(t.activations).toBe(2);
    expect(t.remaining).toBeCloseTo(10 - DT, 6);
    expect(r.movement.maxSpeedChannel.size).toBe(1);
  });

  it('walks at x1.20 of the top speed while on: 125 then 104 km/h on the HUD (Tyr-13-1)', () => {
    const r = tyr([FRONTLINER]);
    const t = r.talents.get(FRONTLINER)!;
    step(r, { repulsor: true });
    // Land from the push, then walk until the buff is nearly out.
    for (let i = 0; i < 590; i++) step(r, { walk: true });
    expect(t.active).toBe(true);
    expect(r.movement.isMovingOnGround()).toBe(true);
    const buffed = Math.hypot(r.movement.velocity.x, r.movement.velocity.y);
    for (let i = 0; i < 180; i++) step(r, { walk: true });
    expect(t.active).toBe(false);
    const plain = Math.hypot(r.movement.velocity.x, r.movement.velocity.y);
    expect(Math.round(plain * KMH)).toBe(104);
    expect(Math.round(buffed * KMH)).toBe(125);
    expect(buffed / plain).toBeCloseTo(1.2, 4);
  });

  it('with It Takes Two (an assist) the two compound: x1.38', () => {
    const r = tyr([FRONTLINER, IT_TAKES_TWO]);
    r.talents.trigger(IT_TAKES_TWO);
    step(r, { repulsor: true });
    const base = r.movement.properties.maxWalkingSpeed;
    expect(r.movement.maxSpeedChannel.apply(base)).toBeCloseTo(
      base * 1.15 * 1.2,
      1
    );
  });
});
