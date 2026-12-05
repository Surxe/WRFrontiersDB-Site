/**
 * The Jump Jet and fuel (MVP session 4), against findings step 5's
 * per-update pseudocode and 11-mvp-readiness.md section 3's expected values
 * (J1, F1, F2), on Loki from the exported data. Force timing against
 * 09-editor.md 2.3 (UE 5.4.4, measured headless). Each test names its
 * source; the firing range checks the game later (session 7).
 *
 * Recordings (D31): lone jump file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/J1-tap-Loki-max-1.mp4 (to -5)
 * and J1-hold-Loki-max-1.mp4 (to -3), same folder; F1
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-11-29/F1-Siren-max-1.mp4, F1-Artemis-13-1.mp4. The tests here are
 * against the code; the recorded values are in the F1 describe and
 * tech_recordings.ts (G1b).
 */
import { describe, expect, it } from 'vitest';
import { f32, vec, ZERO } from '../../src/scripts/movement/math/vec';
import { evalCurve } from '../../src/scripts/movement/data/rich_curve';
import { parseChassisLevel } from '../../src/scripts/movement/data/chassis_level';
import { parseFuelResource } from '../../src/scripts/movement/data/character';
import {
  JETPACK_CPP_DEFAULTS,
  parseJetpack,
} from '../../src/scripts/movement/data/jump_ability';
import { GameplayResource } from '../../src/scripts/movement/rules/fuel';
import { JETPACK_HOLDER } from '../../src/scripts/movement/rules/abilities/jetpack';
import type { RobotCharacter } from '../../src/scripts/movement/rules/robot_character';
import {
  box,
  chassisRobot,
  FLOOR,
  LOKI,
  lokiOn,
  lokiRobot,
  readTable,
  restingZ,
  type RobotOptions,
} from './support/rules_fixture';

const DT = 1 / 60;
const STILL = vec(0, 0, 0);
const AIM = vec(1, 0, 0);
const TWO_LEGS = 'DA_MovementType_TwoLegs_Agile.6';
const SIREN = 'BP_Module_Siren_Chassis.0';

/** The `Module.json` fields the fuel tests read. */
interface ModuleRow {
  character_module_mounts?: { character_module_ref: string }[];
  module_scalars: {
    levels: { variables: Record<string, unknown>[] };
    default_scalars?: Record<string, unknown>;
  };
}
const moduleRows = (): Record<string, ModuleRow> =>
  readTable('Module') as Record<string, ModuleRow>;
const ARTEMIS = 'BP_Module_Artemis_Chassis.0';

/** A chassis (Loki by default) standing on the flat floor, settled, fuel
 * full. */
function standing(options: RobotOptions = {}, chassis = LOKI) {
  const r = chassisRobot(chassis, [FLOOR], vec(0, 0, restingZ(0)), options);
  idle(r, 40);
  return r;
}

function idle(r: RobotCharacter, ticks: number): void {
  for (let i = 0; i < ticks; i++)
    r.update(DT, STILL, { jump: false, dash: false, aim: AIM });
}

function hold(r: RobotCharacter, ticks: number, jump = true): void {
  for (let i = 0; i < ticks; i++)
    r.update(DT, STILL, { jump, dash: false, aim: AIM });
}

/** The two-legged chassis of the MVP: the movement type's 39 minus
 * Kernel, four-legged in game (stages/mvp.md). */
function twoLeggedChassis(): string[] {
  const table = readTable('CharacterModule') as Record<
    string,
    { movement_type_ref?: string }
  >;
  return Object.entries(table)
    .filter(([, c]) => c.movement_type_ref?.endsWith(TWO_LEGS))
    .map(([id]) => id)
    .filter((id) => !id.includes('Kernel'));
}

/**
 * Hold or tap jump from standing; times from takeoff (the update Jump
 * starts) to the first walking update, and to Fly cutting out.
 */
function flight(holdTicks: number, options: RobotOptions = {}, chassis = LOKI) {
  const r = standing(options, chassis);
  let takeoff = -1;
  let rises = -1;
  let poweredEnd = -1;
  for (let i = 1; i <= 1500; i++) {
    const before = r.jetpack.state;
    r.update(DT, STILL, { jump: i <= holdTicks, dash: false, aim: AIM });
    if (takeoff < 0 && r.jetpack.state === 'jump') takeoff = i;
    if (rises < 0 && takeoff >= 0 && r.movement.velocity.z > 0) rises = i;
    // The first cut: held on, Fly restarts once regeneration reaches
    // FuelCostToStartAirborne again (2.5 s later).
    if (poweredEnd < 0 && before === 'fly' && r.jetpack.state === 'inactive')
      poweredEnd = i;
    if (takeoff >= 0 && r.movement.isMovingOnGround())
      return {
        airtime: (i - takeoff) * DT,
        powered: poweredEnd < 0 ? null : (poweredEnd - takeoff) * DT,
        /** The firing-range harness's measure (F1): from the first update
         * the robot rises to the first update gravity acts again (the one
         * after Fly's exit, whose 1.0 is written at the end of its update). */
        risingPowered: poweredEnd < 0 ? null : (poweredEnd + 1 - rises) * DT,
        robot: r,
      };
  }
  throw new Error('never landed');
}

describe('Jump Jet data (Ability.json, findings step 5 table)', () => {
  it('every two-legged chassis has the same Jump Jet, Demeter its own Fly curve', () => {
    const chassis = twoLeggedChassis();
    expect(chassis).toHaveLength(38);
    for (const id of chassis) {
      const j = parseJetpack(
        readTable('Ability'),
        readTable('CharacterModule'),
        id
      );
      expect(j.defaulted, id).toEqual([]);
      expect(j.jumpFuelCost).toBe(2);
      expect(j.fuelCostToStartAirborne).toBe(2);
      expect(j.jumpTime).toBe(1.1);
      expect(j.fuelUsagePerSecond).toBe(6);
      expect(j.jetpackJumpAccelerationForce).toBe(280000);
      expect(j.jetpackStartVerticalImpulse).toBe(0);
      expect(j.jetpackMaxVerticalSpeed).toBe(3000000);
      expect(j.jumpMovementMode).toBe('falling');
      expect(j.airControl).toMatchObject({
        airControl: 0.5,
        airControlBoostMultiplier: 0.75,
        airControlBoostVelocityThreshold: 1000,
      });
      const curve = j.verticalAccelerationForceCurve!;
      if (id.includes('Demeter')) {
        expect(evalCurve(curve, 0)).toBe(80000);
        expect(evalCurve(curve, 0.1)).toBe(20000);
      } else {
        expect(evalCurve(curve, -500)).toBe(140000);
        expect(evalCurve(curve, 0.1)).toBe(70000);
        expect(evalCurve(curve, 1200)).toBe(15000);
        expect(evalCurve(curve, 3000)).toBe(0);
        // UE's float32 value at 600 cm/s (09-editor.md 2.5).
        expect(evalCurve(curve, 600)).toBeCloseTo(42502.29, 2);
      }
      // The data's 15 s cooldown is loaded, not applied (D16).
      expect(j.cooldown).toEqual({
        seconds: 15,
        policy: 'StartCooldownAfterEnd',
      });
    }
  });

  it('fills an absent field from the C++ constructor and rejects MOVE_Flying', () => {
    const abilities = {
      X: { misc: { JumpTime: 0.5, JumpMovementMode: 'MOVE_Falling' } },
    };
    const modules = { C: { abilities_refs: ['OBJID_Ability::X'] } };
    const j = parseJetpack(abilities, modules, 'C');
    expect(j.jumpTime).toBe(0.5);
    expect(j.jumpFuelCost).toBe(JETPACK_CPP_DEFAULTS.JumpFuelCost);
    expect(j.verticalAccelerationForceCurve).toBeNull();
    expect(j.defaulted).toContain('VerticalAccelerationForceCurve');
    expect(() =>
      parseJetpack({ X: { misc: { JumpTime: 0.5 } } }, modules, 'C')
    ).toThrow(/MOVE_Flying is not ported/);
  });

  it("fuel: the chassis FuelCapacity at its level is the maximum, BP_Character's 0.8/s the regen (D29)", () => {
    // BP_Character's MaxValue is in the data but replaced (firing range F1).
    expect(parseFuelResource(readTable('Character'))).toMatchObject({
      MaxValue: 16,
      RegenPerSecond: 0.8,
    });
    const modules = readTable('Module');
    // The F1 chassis (findings/firing-range-2026-11-29.md) and Wyrm.
    expect(parseChassisLevel(modules, LOKI, 13).fuelCapacity).toBe(17);
    expect(parseChassisLevel(modules, ARTEMIS, 13).fuelCapacity).toBe(27);
    expect(parseChassisLevel(modules, SIREN, 13).fuelCapacity).toBe(30);
    expect(
      parseChassisLevel(modules, 'BP_Module_Wyrm_Chassis.0', 13).fuelCapacity
    ).toBe(12);
    expect(parseChassisLevel(modules, SIREN, 1).fuelCapacity).toBe(23);
    // Every two-legged chassis has its own at every level (no fallback to
    // the scaler's default).
    const rows = moduleRows();
    for (const id of twoLeggedChassis()) {
      const { moduleId, maxLevel } = parseChassisLevel(modules, id, null);
      expect(maxLevel, id).toBe(13);
      for (const [i, entry] of rows[
        moduleId
      ].module_scalars.levels.variables.entries())
        expect(parseChassisLevel(modules, id, i + 1).fuelCapacity, id).toBe(
          entry.FuelCapacity
        );
    }
  });

  it('the robot starts with its chassis FuelCapacity; a missing one fails loudly', () => {
    expect(standing({}, SIREN).fuel.maxValue).toBe(30);
    expect(standing({ level: 1 }, SIREN).fuel.maxValue).toBe(23);
    expect(standing().fuel.value).toBe(17);
    const modules = moduleRows();
    const [id] = Object.entries(modules).find(([, m]) =>
      (m.character_module_mounts ?? []).some((x) =>
        x.character_module_ref.endsWith(LOKI)
      )
    )!;
    const scalars = modules[id].module_scalars;
    const stripped = {
      ...modules,
      [id]: {
        ...modules[id],
        module_scalars: {
          levels: {
            variables: scalars.levels.variables.map(
              ({ FuelCapacity: _, ...rest }) => rest
            ),
          },
          default_scalars: {},
        },
      },
    };
    expect(() => parseChassisLevel(stripped, LOKI, 13)).toThrow(
      /no FuelCapacity at level 13/
    );
  });
});

describe('fuel resource (findings step 5, 0x14567cd90 and 0x14568de30)', () => {
  it('starts full, clamps at 0 and the maximum, regenerates unless blocked', () => {
    const fuel = new GameplayResource(16, 0.8);
    expect(fuel.value).toBe(16);
    fuel.add(-20);
    expect(fuel.value).toBe(0);
    fuel.add(40);
    expect(fuel.value).toBe(16);
    expect(fuel.maxValue).toBe(16);
    fuel.add(-10);
    fuel.regenerate(1);
    expect(fuel.value).toBe(f32(6.8));
    fuel.regenBlockers.add('dash');
    fuel.regenerate(1);
    expect(fuel.value).toBe(f32(6.8));
    fuel.regenBlockers.remove('dash');
    fuel.regenerate(100);
    expect(fuel.value).toBe(16);
    // bAdjustMax (only a pilot talent passes it).
    fuel.add(2, true);
    expect([fuel.maxValue, fuel.value]).toEqual([18, 18]);
  });

  it('F2: refills from empty in FuelCapacity / 0.8 s', () => {
    for (const [chassis, capacity] of [
      [LOKI, 17],
      [ARTEMIS, 27],
      [SIREN, 30],
    ] as const) {
      const r = standing({}, chassis);
      expect(r.fuel.maxValue).toBe(capacity);
      r.fuel.add(-capacity);
      let ticks = 0;
      while (r.fuel.value < r.fuel.maxValue) {
        idle(r, 1);
        ticks++;
      }
      // C / 0.8 s of 1/60 s updates, give or take float32 rounding.
      expect(
        Math.abs(ticks - (capacity / 0.8) * 60),
        chassis
      ).toBeLessThanOrEqual(1);
    }
  });
});

describe('forces (stock AddForce / ApplyAccumulatedForces, 09-editor.md 2.3)', () => {
  it('a force requested at the end of PerformMovement lands next update, with its dt', () => {
    const c = lokiOn([], vec(0, 0, 100000));
    c.params.gravityScale = 0;
    let once = true;
    c.onMovementUpdated = () => {
      if (!once) return;
      once = false;
      c.addForce(vec(0, 0, 10000));
      c.addImpulse(vec(0, 5000, 0), false);
      c.addImpulse(vec(300, 0, 0), true);
    };
    c.performMovement(1 / 60, ZERO);
    expect(c.velocity).toEqual(ZERO);
    expect(c.pendingForceToApply).toEqual(vec(0, 0, 100));
    expect(c.pendingImpulseToApply).toEqual(vec(300, 50, 0));
    c.performMovement(1 / 30, ZERO);
    expect(c.velocity.x).toBe(300);
    expect(c.velocity.y).toBe(50);
    expect(c.velocity.z).toBeCloseTo(100 * f32(1 / 30), 9);
    expect(c.pendingForceToApply).toEqual(ZERO);
  });

  it('walking turns to falling only when the push beats gravity (scale 1.2: 1680)', () => {
    for (const [up, falls] of [
      [1600, false],
      [1700, true],
    ] as const) {
      const r = standing();
      const c = r.movement;
      c.addForce(vec(0, 0, up * c.params.mass));
      idle(r, 1);
      expect(c.isFalling(), `${up} cm/s2`).toBe(falls);
    }
  });
});

describe('Jump Jet states (findings step 5 pseudocode)', () => {
  it('a ground press starts Jump: cost 2, falling, no landing, no regen, gravity untouched', () => {
    const r = standing();
    const c = r.movement;
    hold(r, 1);
    expect(r.jetpack.state).toBe('jump');
    expect(r.fuel.value).toBe(r.fuel.maxValue - 2);
    expect(c.movementMode).toBe('falling');
    expect(c.walkingModeBlockers.list()).toEqual([JETPACK_HOLDER]);
    expect(r.fuel.regenBlockers.list()).toEqual([JETPACK_HOLDER]);
    expect(c.params.gravityScale).toBe(f32(1.2));
    expect(r.jetpack.jumpTimeRemaining).toBe(f32(1.1));
    // The Jump's own tick (first thrust) runs from the next update.
    expect(c.pendingForceToApply).toEqual(ZERO);
    hold(r, 1, false);
    // 280000 / Mass 100 = 2800 cm/s^2, queued for the next update.
    expect(c.pendingForceToApply.z).toBeCloseTo(2800, 6);
    expect(c.isValidLandingSpot(c.location, c.currentFloor.hitResult)).toBe(
      false
    );
  });

  it('releasing does not stop Jump; it lasts JumpTime and its exit writes gravity scale 1.0', () => {
    const r = standing();
    hold(r, 1);
    let thrustTicks = 0;
    while (r.jetpack.state === 'jump') {
      hold(r, 1, false);
      if (r.jetpack.lastThrust > 0) {
        thrustTicks++;
        expect(r.jetpack.lastThrust).toBeCloseTo(2800, 6);
      }
    }
    // 1.1 s of thrust at 1/60 s; the float32 remainder then costs one
    // update without thrust before the exit.
    expect(thrustTicks).toBe(66);
    expect(r.jetpack.state).toBe('inactive');
    expect(r.jetpack.gravityWriter).toBe('Jump exit');
    expect(r.movement.params.gravityScale).toBe(1);
    expect(r.movement.walkingModeBlockers.active).toBe(false);
    expect(r.fuel.regenBlockers.active).toBe(false);
  });

  it('holding on continues as Fly: gravity scale 0, the curve over vz, 6 fuel/s', () => {
    const r = standing();
    hold(r, 1);
    while (r.jetpack.state !== 'fly') hold(r, 1);
    expect(r.movement.params.gravityScale).toBe(0);
    expect(r.jetpack.gravityWriter).toBe('Fly enter');
    const curve = r.jetpack.data.verticalAccelerationForceCurve!;
    const before = r.fuel.value;
    hold(r, 1);
    const c = r.movement;
    expect(r.fuel.value).toBe(f32(before - f32(6 * f32(DT))));
    // The request is the curve at the vertical speed (nothing queued).
    expect(r.jetpack.lastThrust).toBeCloseTo(
      evalCurve(curve, c.velocity.z) / 100,
      6
    );
    expect(c.pendingForceToApply.z).toBeCloseTo(r.jetpack.lastThrust, 6);
    // Releasing ends Fly at once; the exit writes 1.0.
    hold(r, 1, false);
    expect(r.jetpack.state).toBe('inactive');
    expect(c.params.gravityScale).toBe(1);
    expect(r.jetpack.gravityWriter).toBe('Fly exit');
  });

  it('Fly ends at fuel 0, its last update thrusting with the fraction left', () => {
    const r = standing();
    hold(r, 1);
    while (r.jetpack.state !== 'fly') hold(r, 1);
    r.fuel.add(-(r.fuel.value - 0.05));
    hold(r, 1);
    expect(r.fuel.value).toBe(0);
    expect(r.jetpack.state).toBe('inactive');
    const vz = r.movement.velocity.z;
    const full =
      evalCurve(r.jetpack.data.verticalAccelerationForceCurve!, vz) / 100;
    // frac = 0.05 / 0.1.
    expect(r.jetpack.lastThrust / full).toBeCloseTo(0.5, 5);
  });

  it('falling without a jump, held input starts Fly from FuelCostToStartAirborne, not deducted', () => {
    const r = lokiRobot([FLOOR], vec(0, 0, 5000));
    idle(r, 2);
    expect(r.movement.isFalling()).toBe(true);
    hold(r, 1);
    expect(r.jetpack.state).toBe('fly');
    expect(r.fuel.value).toBe(r.fuel.maxValue);
    // Below the threshold nothing starts.
    const low = lokiRobot([FLOOR], vec(0, 0, 5000));
    low.fuel.add(1.5 - low.fuel.maxValue);
    hold(low, 1);
    expect(low.jetpack.state).toBe('inactive');
  });

  it('a ground jump needs JumpFuelCost; the check reads the previous update', () => {
    const r = standing();
    r.fuel.add(1.9 - r.fuel.maxValue); // 1.9 left
    idle(r, 1);
    hold(r, 1);
    expect(r.jetpack.state).toBe('inactive');
    r.fuel.add(0.2);
    // "Enough fuel" is refreshed after the state tick: one update late.
    hold(r, 1);
    expect(r.jetpack.state).toBe('inactive');
    hold(r, 1);
    expect(r.jetpack.state).toBe('jump');
  });

  it('held through a long fall, Fly restarts whenever fuel regenerates to 2', () => {
    const r = lokiRobot([FLOOR], vec(0, 0, 2000000));
    idle(r, 2);
    const states: string[] = [];
    for (let i = 0; i < 60 * 6; i++) {
      hold(r, 1);
      if (states[states.length - 1] !== r.jetpack.state)
        states.push(r.jetpack.state);
    }
    // Loki's 17 fuel lasts 17 / 6 s; 2 / 0.8 = 2.5 s of regeneration; 2
    // more lasts 1 / 3 s (5.67 s in all).
    expect(states).toEqual(['fly', 'inactive', 'fly', 'inactive']);
  });

  it('no cooldown: a second jump right after landing (D16)', () => {
    const { robot: r } = flight(1);
    expect(r.jetpack.state).toBe('inactive');
    hold(r, 2);
    expect(r.jetpack.state).toBe('jump');
  });

  it('no landing while active: a held Jump lifts off a ledge and over a block', () => {
    // Jump straight into a 300 cm block's top edge region: the capsule
    // passes floors it would land on while Inactive.
    const r = lokiRobot(
      [FLOOR, box([-5000, 700, 0], [5000, 5000, 300])],
      vec(0, 0, restingZ(0))
    );
    idle(r, 40);
    hold(r, 30);
    expect(r.movement.isFalling()).toBe(true);
    expect(r.movement.walkingModeBlockers.active).toBe(true);
  });

  it('respawn is a new robot: full fuel, Inactive, BP_Character gravity scale', () => {
    const r = standing();
    hold(r, 100);
    expect(r.movement.params.gravityScale).not.toBe(f32(1.2));
    r.respawn(vec(0, 0, restingZ(0)));
    expect(r.jetpack.state).toBe('inactive');
    // Full at Loki's FuelCapacity (D29).
    expect(r.fuel.value).toBe(17);
    expect(r.movement.params.gravityScale).toBe(f32(1.2));
    expect(r.movement.walkingModeBlockers.active).toBe(false);
    expect(r.movement.pendingForceToApply).toEqual(ZERO);
  });
});

/**
 * 11-mvp-readiness.md section 3. Its expected values are continuous-time
 * sums; the update loop adds whole frames:
 * - J1 (tap): within one 1/60 s frame of 3.30 s (scale 1.2 before the
 *   jump) and 3.76 s (1.0 throughout);
 * - F1 (hold until empty): 1.1 + (C - 2) / 6 s plus 4 updates at 60 fps:
 *   the Jump's entry (its tick starts next update), the float32 remainder
 *   of JumpTime, the Jump exit to Inactive, and Fly's entry. Session R
 *   compares recordings with these frame-exact values, not the sum.
 */
describe('airtime and fuel tables (11-mvp-readiness.md section 3)', () => {
  it('J1: tap airtime 3.30 s at scale 1.2 before the jump, 3.76 s at 1.0', () => {
    expect(flight(1).airtime).toBeCloseTo(3.3, 1);
    expect(Math.abs(flight(1).airtime - 3.3)).toBeLessThanOrEqual(DT + 1e-9);
    const scale1 = flight(1, { gravityScale: 1 }).airtime;
    expect(Math.abs(scale1 - 3.756)).toBeLessThanOrEqual(DT + 1e-9);
  });

  it('F1: powered airtime 1.1 + (C - 2) / 6 s, plus 4 frames', () => {
    for (const [capacity, expected] of [
      [16, 3.433],
      [12, 2.767],
      [30, 5.767],
    ] as const) {
      const { powered } = flight(100000, { fuelMax: capacity });
      expect(powered, `C = ${capacity}`).not.toBeNull();
      expect(
        Math.abs(powered! - (1.1 + (capacity - 2) / 6 + 4 * DT)),
        `C = ${capacity}`
      ).toBeLessThan(DT / 2);
      expect(Math.abs(powered! - expected)).toBeLessThan(5 * DT);
    }
  });
});

/**
 * findings/firing-range-2026-11-29.md, F1 (fixture firing-range-2026-11-29.json):
 * Space held from full on flat ground, each chassis at level 13 on its own
 * FuelCapacity. The powered airtime runs from the first update the robot
 * rises (the third after takeoff) to the first update gravity acts again
 * (the one after Fly's exit): the harness's measure, one update shorter
 * than takeoff to cutout. The recordings matched the simulated trace
 * within a frame. The tank, not gravity, sets it: Loki's take was at scale 1.0.
 */
describe('firing range F1: each chassis flies on its own capacity (D29)', () => {
  for (const [chassis, capacity, expected, gravityScale] of [
    [SIREN, 30, 5.8, undefined],
    [ARTEMIS, 27, 5.3, undefined],
    [LOKI, 17, 3.633, 1],
  ] as const) {
    it(`${chassis} L13: FuelCapacity ${capacity}, powered ${expected} s`, () => {
      const { risingPowered, robot } = flight(
        100000,
        { gravityScale },
        chassis
      );
      expect(robot.fuel.maxValue).toBe(capacity);
      expect(risingPowered).not.toBeNull();
      expect(Math.abs(risingPowered! - expected)).toBeLessThan(DT / 2);
    });
  }
});
