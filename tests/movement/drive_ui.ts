/**
 * Drive mode's URL options, spawn list, boundary drawing and the generated
 * known-gaps list (MVP session 6b).
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { readDriveOptions } from '../../src/scripts/map_viewer/drive/options';
import { boundarySegments } from '../../src/scripts/map_viewer/drive/boundary_mesh';
import { spawnPins } from '../../src/scripts/map_viewer/pins';
import { KMH_PER_CMS } from '../../src/scripts/map_viewer/drive/hud';
import { parseCollisionFile } from '../../src/scripts/movement/data/collision_file';
import { collidersFromFile } from '../../src/scripts/movement/collision/export_loader';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import { emptyColliderSet } from '../../src/scripts/movement/collision/exact/colliders';
import {
  formatKnownGaps,
  knownGaps,
  layerGaps,
} from '../../src/scripts/movement/known_gaps';
import { RULES_KNOWN_GAPS } from '../../src/scripts/movement/rules/tuned_movement';
import { vec } from '../../src/scripts/movement/math/vec';
import type { Pin } from '../../src/types/map';
import { FLOOR, box, restingZ } from './support/rules_fixture';
import { DATA, driveSession } from './support/drive_session';

const q = (query: string) => readDriveOptions(new URLSearchParams(query));

describe('drive mode URL options', () => {
  it('defaults to the game', () => {
    const o = q('drive=1');
    expect(o).toMatchObject({
      chassis: null,
      level: null,
      tierOverride: null,
      hz: null,
      lighting: null,
      spawn: null,
      hitboxes: false,
      boundary: false,
      capsule: { radius: 600, halfHeight: 700 },
      sensitivity: 31,
      fullFuel: false,
      grid: true,
      record: false,
    });
  });

  it('reads every option', () => {
    const o = q(
      'chassis=Wyrm&level=3&lighting=CrashSite_Sunset_Light&spawn=4&boundary=1&hitboxes=1&tier=2&hz=120&capsule=500,800&sens=62&fuel=full&grid=0&record=1'
    );
    expect(o).toMatchObject({
      chassis: 'Wyrm',
      level: 3,
      lighting: 'CrashSite_Sunset_Light',
      spawn: 4,
      boundary: true,
      hitboxes: true,
      tierOverride: 2,
      hz: 120,
      capsule: { radius: 500, halfHeight: 800 },
      sensitivity: 62,
      fullFuel: true,
      grid: false,
      record: true,
    });
  });

  it('fails visibly on a malformed value', () => {
    expect(() => q('level=abc')).toThrow(/level=abc: expected a whole number/);
    expect(() => q('level=0')).toThrow(/level=0/);
    expect(() => q('spawn=0')).toThrow(/spawn=0/);
    expect(() => q('boundary=yes')).toThrow(/boundary=yes: expected 0 or 1/);
    expect(() => q('hz=-5')).toThrow(/hz=-5/);
    expect(() => q('sens=0')).toThrow(/sens=0/);
    expect(() => q('fuel=1')).toThrow(/fuel=1: expected full/);
    expect(() => q('grid=yes')).toThrow(/grid=yes/);
    expect(() => q('capsule=700,600')).toThrow(/capsule=700,600/);
    expect(() => q('capsule=1,2,3')).toThrow(/capsule/);
  });
});

describe('spawn pins', () => {
  it('lists the first team first, in data order', () => {
    const pin = (team: number, x: number): Pin => ({
      type: 'spawn',
      team,
      position: [x, 0, 0],
      yaw: 0,
    });
    const pins: Pin[] = [
      pin(1, 1),
      { type: 'beacon', position: [9, 9, 9], yaw: 0 },
      pin(0, 2),
      pin(1, 3),
      pin(0, 4),
    ];
    expect(spawnPins(pins).map((p) => p.position[0])).toEqual([2, 4, 1, 3]);
  });

  it('a respawn faces the spawn yaw with full fuel', () => {
    const world = new ExactCollisionWorld({
      ...emptyColliderSet(),
      hulls: [FLOOR, box([5000, -100, 0], [5100, 100, 100])],
    });
    const session = driveSession({
      world,
      chassisId: 'BP_Module_Loki_Chassis.0',
      spawn: vec(0, 0, restingZ(0)),
      spawnYaw: -105,
    });
    expect(session.movement.yaw).toBe(-105);
    session.robot.fuel.add(-10);
    session.respawnAt(vec(1000, 2000, restingZ(0) + 100), 45);
    expect(session.movement.yaw).toBe(45);
    expect(session.robot.fuel.value).toBe(session.robot.fuel.maxValue);
    expect(session.movement.location.x).toBe(1000);
    // T respawns at the spawn chosen last.
    session.respawn();
    expect(session.movement.location.y).toBe(2000);
    expect(session.movement.yaw).toBe(45);
  });
});

describe('HUD', () => {
  it('converts cm/s to km/h', () => {
    // Loki's 3222.2 cm/s is 116 km/h (11-mvp-readiness.md K2).
    expect((3222.2 * KMH_PER_CMS).toFixed(0)).toBe('116');
  });
});

const collision = path.join(DATA, 'Maps', 'CrashSite.collision.bin');
describe.skipIf(!fs.existsSync(collision))('boundary drawing', () => {
  it('draws only the colliders flagged boundary', () => {
    const b = fs.readFileSync(collision);
    const file = parseCollisionFile(
      b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
    );
    const { set, flagged } = collidersFromFile(file, {
      mode: null,
      lighting: null,
    });
    const { positions, colliders } = boundarySegments(set, file.flags.boundary);
    expect(colliders).toBe(flagged.boundary);
    expect(positions.length).toBeGreaterThan(0);
    expect(positions.length % 6).toBe(0);
    expect(boundarySegments(set, 0).colliders).toBe(0);
  });
});

describe('known-gaps list', () => {
  const world = new ExactCollisionWorld({
    ...emptyColliderSet(),
    hulls: [FLOOR],
  });
  const session = driveSession({
    world,
    chassisId: 'BP_Module_Loki_Chassis.0',
    spawn: vec(0, 0, restingZ(0)),
  });

  it("is built from the session's provenance and the layers' lists", () => {
    const groups = knownGaps(session.values(), session.unapplied());
    const values = groups.find((g) => g.title === "Values not yet the game's");
    // Every non-data, non-finding value is listed, none of the others.
    const shaky = session
      .values()
      .filter((v) => v.source !== 'data' && v.source !== 'finding');
    expect(values?.items).toHaveLength(shaky.length);
    // Measured (firing range G1, G1b), so no longer listed.
    expect(values?.items.some((i) => /Gravity ?scale/i.test(i))).toBe(false);
    for (const layer of layerGaps())
      expect(groups.find((g) => g.title === layer.title)?.items).toBe(
        layer.items
      );
    expect(formatKnownGaps(groups)).toMatch(/^Values not yet the game's:/);
  });

  it('leaves out the robot model gaps when no model is drawn', () => {
    const titles = knownGaps(session.values(), [], false).map((g) => g.title);
    expect(titles).not.toContain('Robot model');
  });

  it('no longer lists the spawn facing (the pin yaw is applied)', () => {
    expect(RULES_KNOWN_GAPS.join('\n')).not.toMatch(/Spawn facing/);
  });
});
