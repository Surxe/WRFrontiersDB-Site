/**
 * The leg stepping's speed ratios and fly blend (leg_ratios.ts), against
 * the formulas read in findings/leg-stepping-2026-12-12.md section 3.
 * Worked by hand from those formulas: no recording shows these values.
 */
import { describe, expect, it } from 'vitest';
import { vec, type Vec3 } from '../../src/scripts/movement/math/vec';
import { twoLeggedChassis } from '../../src/scripts/movement/data/chassis_list';
import {
  LegRatios,
  realVelocity,
  type LegMode,
} from '../../src/scripts/movement/rules/mesh_pose/leg_ratios';
import { chassisAnim, LOKI, readTable } from './support/rules_fixture';

const DT = 1 / 60;
const SETTINGS = {
  maxWalkingSpeed: 1500,
  runningExtraMaxSpeedMultiplier: 1,
  flyStateBlendTime: 1.65,
};
const X = vec(1, 0, 0);

interface RatiosInput {
  dt: number;
  velocity: Vec3;
  realVelocity: Vec3;
  meshForward: Vec3;
  maxSpeed: number;
  mode: LegMode;
}

const input = (v: Vec3, over: Partial<RatiosInput> = {}): RatiosInput => ({
  dt: DT,
  velocity: v,
  realVelocity: v,
  meshForward: X,
  maxSpeed: 2000,
  mode: 'walk' as const,
  ...over,
});

/** One update in the game's order (stepping.ts): the speed ratios, the
 * fly blend by last update's mode, and the running ratio while walking. */
function update(r: LegRatios, i: RatiosInput): void {
  r.updateSpeed(i);
  r.updateFly(i.dt, i.mode);
  if (i.mode === 'walk') r.updateRunning(i);
}

describe('leg ratios', () => {
  it('RealVelocity is the capsule move over the frame', () => {
    const v = realVelocity(vec(0, 0, 0), vec(10, -5, 2), 0.5);
    expect(v).toEqual(vec(20, -10, 4));
    expect(realVelocity(vec(0, 0, 0), vec(10, -5, 2), 0.5, true).z).toBe(0);
    expect(realVelocity(vec(0, 0, 0), vec(10, 0, 0), 0)).toEqual(vec(0, 0, 0));
  });

  it('walking and absolute ratios divide by their own max and clamp', () => {
    const r = new LegRatios(SETTINGS);
    update(r, input(vec(600, 0, 800)));
    expect(r.walking).toBeCloseTo(1000 / 1500, 6);
    expect(r.absolute).toBeCloseTo(0.5, 6);
    // FInterpTo at speed 4 from 0.
    expect(r.walkingSmooth).toBeCloseTo((1000 / 1500) * (4 / 60), 6);
    expect(r.absoluteSmooth).toBeCloseTo(0.5 * (4 / 60), 6);
    update(r, input(vec(9000, 0, 0)));
    expect(r.walking).toBe(1);
    expect(r.absolute).toBe(1);
  });

  it('uses the real velocity: pushing a wall gives no speed ratio', () => {
    const r = new LegRatios(SETTINGS);
    update(r, input(vec(2000, 0, 0), { realVelocity: vec(0, 0, 0) }));
    expect(r.walking).toBe(0);
    // The running ratio reads the movement component's velocity instead.
    expect(r.running).toBeCloseTo(0.5, 6);
  });

  it('a zero max speed gives 0, as SafeDivide does', () => {
    const r = new LegRatios(SETTINGS);
    update(r, input(vec(1000, 0, 0), { maxSpeed: 0 }));
    expect(r.absolute).toBe(0);
    expect(r.runningExtra).toBe(0);
  });

  it('running starts at MaxWalkingSpeed and is full 1000 cm/s above', () => {
    const r = new LegRatios(SETTINGS);
    const at = (v: Vec3) => (update(r, input(v)), r.running);
    expect(at(vec(1500, 0, 0))).toBe(0);
    expect(at(vec(2000, 0, 0))).toBeCloseTo(0.5, 6);
    expect(at(vec(-2000, 0, 0))).toBeCloseTo(0.5, 6);
    expect(at(vec(2500, 0, 0))).toBe(1);
    expect(at(vec(0, 2500, 0))).toBe(0);
    at(vec(4000, 0, 0));
    expect(r.runningExcess).toBeCloseTo(1.5, 6);
    expect(r.runningExtra).toBeCloseTo(1, 6);
    at(vec(9000, 0, 0));
    expect(r.runningExcess).toBe(2);
  });

  it('the running ratio holds outside walking', () => {
    const r = new LegRatios(SETTINGS);
    update(r, input(vec(2500, 0, 0)));
    update(r, input(vec(0, 0, 0), { mode: 'air' }));
    expect(r.running).toBe(1);
  });

  it('the fly blend is linear over FlyStateBlendTime, both ways', () => {
    const r = new LegRatios(SETTINGS);
    const run = (mode: LegRatiosInput['mode'], n: number) => {
      for (let i = 0; i < n; i++) update(r, input(vec(0, 0, 0), { mode }));
      return r.flyAlpha;
    };
    expect(run('air', 33)).toBeCloseTo(0.55 / 1.65, 5);
    expect(run('stand', 33)).toBeCloseTo(0, 5);
    expect(run('air', 200)).toBe(1);
    expect(run('walk', 200)).toBe(0);
  });
});

describe('leg ratio settings', () => {
  it('every two-legged chassis has them', () => {
    const list = twoLeggedChassis(readTable('CharacterModule'));
    expect(list.length).toBeGreaterThan(30);
    for (const id of list) {
      const s = chassisAnim(id);
      expect(s.maxWalkingSpeed, id).toBeGreaterThan(0);
      expect(s.runningExtraMaxSpeedMultiplier, id).toBeGreaterThan(0);
    }
    expect(chassisAnim(LOKI).maxWalkingSpeed).toBeGreaterThan(1000);
  });
});
