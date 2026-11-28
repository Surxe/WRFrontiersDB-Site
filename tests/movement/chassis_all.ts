/**
 * Data layer, every drivable chassis (MVP session 6b): the 38 two-legged
 * chassis come from CharacterModule.json (Kernel excluded by name), the
 * `chassis=` and `level=` values resolve or fail loudly, and each chassis
 * loads everything drive mode needs (movement type, per-level stats, Jump
 * Jet, dash, model with its Pelvis pivot and hitboxes, the chassis
 * animation values) and drives on flat ground with its mesh pose.
 */
import { Matrix4 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  EXCLUDED_CHASSIS,
  resolveChassis,
  twoLeggedChassis,
} from '../../src/scripts/movement/data/chassis_list';
import {
  checkLevel,
  parseChassisLevel,
} from '../../src/scripts/movement/data/chassis_level';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import { emptyColliderSet } from '../../src/scripts/movement/collision/exact/colliders';
import { size2D, vec } from '../../src/scripts/movement/math/vec';
import { hitboxPrimitives } from '../../src/scripts/robot/model/hitbox';
import { FLOOR, readTable, restingZ } from './support/rules_fixture';
import { driveSession, drivingInput, readModel } from './support/drive_session';

const characterModules = readTable('CharacterModule');
const modules = readTable('Module');
const chassis = twoLeggedChassis(characterModules);

describe('the drivable chassis list', () => {
  it('is the 38 two-legged chassis, Kernel excluded', () => {
    expect(chassis).toHaveLength(38);
    expect(chassis).toContain('BP_Module_Loki_Chassis.0');
    expect(chassis).toContain('BP_Module_RelicTyr_Chassis.0');
    expect(chassis).not.toContain('BP_Module_Kernel_Chassis.0');
    expect(Object.keys(EXCLUDED_CHASSIS)).toEqual(['Kernel']);
    // Every one has the two-legged movement type.
    for (const id of chassis)
      expect(
        (characterModules[id] as { movement_type_ref: string })
          .movement_type_ref
      ).toMatch(/::DA_MovementType_TwoLegs/);
  });

  it('resolves chassis= by short name or id, any case', () => {
    expect(resolveChassis(characterModules, 'Loki')).toBe(
      'BP_Module_Loki_Chassis.0'
    );
    expect(resolveChassis(characterModules, 'relicfenrir')).toBe(
      'BP_Module_RelicFenrir_Chassis.0'
    );
    expect(resolveChassis(characterModules, 'BP_Module_Wyrm_Chassis.0')).toBe(
      'BP_Module_Wyrm_Chassis.0'
    );
  });

  it('fails loudly on an unknown or excluded chassis', () => {
    expect(() => resolveChassis(characterModules, 'Kernel')).toThrow(
      /not in the MVP.*four-legged/
    );
    expect(() => resolveChassis(characterModules, 'Nope')).toThrow(
      /no such two-legged chassis \(38: Alpha, Angler/
    );
  });

  it('checks level= against the module table', () => {
    expect(() =>
      checkLevel(modules, 'BP_Module_Loki_Chassis.0', 13)
    ).not.toThrow();
    expect(() => checkLevel(modules, 'BP_Module_Loki_Chassis.0', 14)).toThrow(
      /level=14: DA_Module_ChassisLoki\.\d+ has levels 1 to 13/
    );
    expect(() => checkLevel(modules, 'BP_Module_Loki_Chassis.0', 0)).toThrow(
      /has levels 1 to/
    );
  });
});

describe.each(chassis)('%s', (id) => {
  it('loads every level, its model, pivot and hitboxes', () => {
    const top = parseChassisLevel(modules, id, null);
    expect(top.maxLevel).toBeGreaterThan(0);
    for (let level = 1; level <= top.maxLevel; level++) {
      const at = parseChassisLevel(modules, id, level);
      expect(at.source).toBe('levels');
      expect(at.maxSpeed).toBeGreaterThan(0);
    }
    const model = readModel(id);
    expect(model.meshes.length).toBeGreaterThan(0);
    expect(hitboxPrimitives(model, new Matrix4()).length).toBeGreaterThan(0);
  });

  it('drives on flat ground at its highest and lowest level, model posed', () => {
    const world = new ExactCollisionWorld({
      ...emptyColliderSet(),
      hulls: [FLOOR],
    });
    for (const level of [null, 1]) {
      const session = driveSession({
        world,
        chassisId: id,
        level,
        spawn: vec(0, 0, restingZ(0) + 50),
        spawnYaw: 90,
      });
      expect(session.movement.yaw).toBe(90);
      expect(session.robot.meshPose).not.toBeNull();
      for (let i = 0; i < 120; i++) session.update(1 / 60, drivingInput(90));
      const m = session.movement;
      expect(m.movementMode).toBe('walking');
      // Driving along +Y (yaw 90).
      expect(m.location.y).toBeGreaterThan(500);
      expect(Math.abs(m.location.x)).toBeLessThan(1);
      expect(size2D(m.velocity)).toBeGreaterThan(0);
      expect(size2D(m.velocity)).toBeLessThanOrEqual(
        session.chassisLevel.maxSpeed * 1.001
      );
      const pose = session.robot.meshPose!.pose;
      expect(Number.isFinite(pose.location.z)).toBe(true);
    }
  });
});
