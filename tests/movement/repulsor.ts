/**
 * The Repulsor gear's kickback, against the static read of build
 * 5886399475557598571 (findings/repulsor-2026-12-07.md): the level scale
 * from the scaler (`0x145326a20`), GetImpulseByVerticalPower
 * (`0x1455d2e00`), and Push (`0x1455dfcc0`: SetMovementMode(Falling), then
 * stock AddImpulse / Mass). The firing-range take
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/TECH-repulsor-Artemis-13-1.mp4
 * is checked end to end in tech_recordings.ts.
 */
import { describe, expect, it } from 'vitest';
import { f32, vec, type Vec3 } from '../../src/scripts/movement/math/vec';
import { parseRepulsor } from '../../src/scripts/movement/data/repulsor_ability';
import {
  impulseByVerticalPower,
  safeNormal2D,
} from '../../src/scripts/movement/rules/abilities/repulsor';
import type { RobotCharacter } from '../../src/scripts/movement/rules/robot_character';
import {
  chassisRobot,
  FLOOR,
  LOKI,
  readTable,
  restingZ,
} from './support/rules_fixture';

const DT = 1 / 60;
const STILL = vec(0, 0, 0);

const tables = () =>
  [
    readTable('Ability'),
    readTable('CharacterModule'),
    readTable('Module'),
    readTable('ModuleStat'),
  ] as const;

function step(r: RobotCharacter, repulsor = false, aim: Vec3 = vec(1, 0, 0)) {
  r.update(DT, STILL, { jump: false, dash: false, repulsor, aim });
}

/** Loki with the Repulsor at `level`, settled on the floor. */
function standing(level: number | null = null): RobotCharacter {
  const r = chassisRobot(LOKI, [FLOOR], vec(0, 0, restingZ(0)), {
    repulsor: level,
  });
  for (let i = 0; i < 40; i++) step(r);
  return r;
}

describe('Repulsor data (Ability.json, Module.json levels)', () => {
  it('raw PrimaryParameter back from the displayed value: 477810 at level 1, 650000 at 13', () => {
    const d = parseRepulsor(...tables(), 13);
    expect(d.id).toBe('BP_Ability_Repulsor.2');
    expect(d.moduleId).toBe('DA_Module_Ability_Repulsor.1');
    expect(d.syncWithScaler).toBe(true);
    expect(d.primaryParameterLevel1).toBe(477810);
    expect(d.primaryParameter).toBe(650000);
    expect(d.maxLevel).toBe(13);
    expect(d.maxCharges).toBe(3);
  });

  it('the init scales all three values by f32(primary / level 1 primary), once', () => {
    const d = parseRepulsor(...tables(), null);
    const scale = f32(650000 / 477810);
    expect(d.scale).toBe(scale);
    expect(d.impulsePower).toBe(500000 * scale);
    expect(d.minVerticalImpulsePower).toBe(70000 * scale);
    expect(d.verticalImpulsePowerRatio).toBe(0.4 * scale);
    // Level 13: 6801.87 cm/s level, 952.26 cm/s up, through Mass 100.
    expect(d.impulsePower / 100).toBeCloseTo(6801.87, 2);
    expect(d.minVerticalImpulsePower / 100).toBeCloseTo(952.26, 2);
  });

  it('level 1 is the Blueprint values: 5000 cm/s level, 700 up', () => {
    const d = parseRepulsor(...tables(), 1);
    expect(d.scale).toBe(1);
    expect(d.impulsePower).toBe(500000);
    expect(d.minVerticalImpulsePower).toBe(70000);
  });

  it('an unknown level fails loudly', () => {
    expect(() => parseRepulsor(...tables(), 14)).toThrow(/no level 14/);
  });
});

describe('GetImpulseByVerticalPower and Vector_Normal2D', () => {
  it('a level direction gets the minimum vertical power', () => {
    expect(impulseByVerticalPower(vec(0, 1, 0), 500000, 0.4, 70000)).toEqual(
      vec(0, 500000, 70000)
    );
  });

  it('the vertical part is min(P z ratio, P), at least the minimum', () => {
    const up = impulseByVerticalPower(vec(0, 0, 1), 500000, 0.4, 70000);
    expect(up.z).toBe(200000);
    const steep = impulseByVerticalPower(vec(0, 0, 1), 500000, 4, 70000);
    expect(steep.z).toBe(500000);
  });

  it('Normal2D drops Z; a near-vertical vector gives zero (tolerance 1e-4)', () => {
    const n = safeNormal2D(vec(3, 4, 7), f32(0.0001));
    expect(n.x).toBeCloseTo(0.6, 15);
    expect(n.y).toBeCloseTo(0.8, 15);
    expect(n.z).toBe(0);
    expect(safeNormal2D(vec(0.001, 0.001, -5), f32(0.0001))).toEqual(
      vec(0, 0, 0)
    );
  });
});

describe('Repulsor kickback on the robot', () => {
  it('a press pushes level away from the aim point: falling, impulse / Mass pending', () => {
    const r = standing();
    const d = r.repulsor!.data;
    expect(r.movement.isFalling()).toBe(false);
    // Aim 30 m ahead and 10 m below: the push is straight back, level.
    step(r, true, vec(3000, 0, -1000));
    expect(r.movement.isFalling()).toBe(true);
    const p = r.movement.pendingImpulseToApply;
    expect(p.x).toBe((-f32(d.impulsePower) * 1) / 100);
    expect(p.y).toBeCloseTo(0, 12);
    expect(p.z).toBe(f32(d.minVerticalImpulsePower) / 100);
    // The next update applies it.
    step(r, true, vec(3000, 0, -1000));
    // Less the falling braking over that update.
    expect(r.movement.velocity.x).toBeLessThan(-6700);
    expect(r.movement.velocity.x).toBeGreaterThan(-6802);
    expect(r.movement.velocity.z).toBeGreaterThan(900);
  });

  it('one press, one kickback: holding E does not fire again', () => {
    const r = standing();
    for (let i = 0; i < 30; i++) step(r, true);
    expect(r.repulsor!.fired).toBe(1);
    step(r, false);
    step(r, true);
    expect(r.repulsor!.fired).toBe(2);
  });

  it('aiming straight down (no level direction) pushes only up', () => {
    const r = standing();
    step(r, true, vec(0, 0, -2000));
    const p = r.movement.pendingImpulseToApply;
    expect(p.x).toBe(0);
    expect(p.y).toBe(0);
    expect(p.z).toBeCloseTo(952.26, 2);
  });

  it('no gear fitted: E does nothing', () => {
    const r = chassisRobot(LOKI, [FLOOR], vec(0, 0, restingZ(0)));
    expect(r.repulsor).toBeNull();
    for (let i = 0; i < 40; i++) step(r);
    step(r, true);
    expect(r.movement.isFalling()).toBe(false);
  });
});
