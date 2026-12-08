/**
 * The spawn lock (findings/static-gaps.md section 8, MVP session 7): for
 * BP_Character's SpawnDuration (3 s) after a spawn, ASCharacter::BeginPlay
 * (0x14557dc60) blocks move input (IsMoveInputIgnored 0x1455956e0, so
 * GetMaxSpeed is 0), rotation and every ability; the capsule still falls.
 * The timer (0x145587b60) lifts it. A static read: no recording measures
 * it (D31). It matters on EM2, whose base spawns drop about 3.5 s.
 */
import { describe, expect, it } from 'vitest';
import { ExactCollisionWorld } from '../../../src/scripts/movement/collision/exact/world';
import { emptyColliderSet } from '../../../src/scripts/movement/collision/exact/colliders';
import { parseSpawnDuration } from '../../../src/scripts/movement/data/character';
import { NO_INPUT } from '../../../src/scripts/movement/input/input_state';
import { vec } from '../../../src/scripts/movement/math/vec';
import type { MovementSession } from '../../../src/scripts/movement/session';
import { knownGaps } from '../../../src/scripts/movement/known_gaps';
import { driveSession } from '../support/drive_session';
import { box, readTable } from '../support/rules_fixture';

const DT = 1 / 60;

function spawned(height = 0): MovementSession {
  const H = 2e5;
  const set = emptyColliderSet();
  set.hulls.push(box([-H, -H, -1000], [H, H, 0]));
  return driveSession({
    world: new ExactCollisionWorld(set),
    chassisId: 'BP_Module_Loki_Chassis.0',
    spawn: vec(0, 0, 700.5 + height),
    mapId: 'FiringRange',
    repulsorLevel: false,
    spawnDuration: parseSpawnDuration(readTable('Character')),
  });
}

describe('spawn lock (SpawnDuration)', () => {
  it("is BP_Character's 3 s, and the loader fails loudly without it", () => {
    expect(parseSpawnDuration(readTable('Character'))).toBe(3);
    expect(() => parseSpawnDuration({ 'BP_Character.0': {} })).toThrow(
      /spawn_duration/
    );
    expect(() => parseSpawnDuration({})).toThrow(/BP_Character/);
  });

  it('drops move input, jump and dash for 3 s while the robot falls; then all work, held keys at once', () => {
    const s = spawned(2000);
    const held = { ...NO_INPUT, forward: 1, jump: true, dash: true };
    // Updates that run locked (the lock is read at an update's start).
    let locked = 0;
    while (s.robot.spawnLocked) {
      s.update(DT, held);
      locked++;
      expect(s.movement.getMaxSpeed()).toBe(0);
      expect(Math.hypot(s.movement.velocity.x, s.movement.velocity.y)).toBe(0);
      expect(s.robot.jetpack.state).toBe('inactive');
      expect(s.robot.dash.state).not.toBe('active');
    }
    // 3 s at 60 fps; the timer's frame within the world tick is a listed
    // gap (one frame).
    expect(Math.abs(locked - 180)).toBeLessThanOrEqual(1);
    // It fell the 20 m and landed while locked.
    expect(s.movement.isMovingOnGround()).toBe(true);
    expect(s.values().find((v) => v.name === 'Spawn lock')?.source).toBe(
      'finding'
    );
    // The first unlocked update: the dash (it ticks first) fires on the
    // flag Shift still holds; Idle reached during the lock, so at once.
    s.update(DT, held);
    expect(s.robot.dash.state).toBe('active');
    for (let f = 0; f < 10; f++) s.update(DT, held);
    expect(
      Math.hypot(s.movement.velocity.x, s.movement.velocity.y)
    ).toBeGreaterThan(0);
  });

  it('a respawn locks again; without a SpawnDuration nothing is locked', () => {
    const s = spawned();
    for (let f = 0; f < 200; f++) s.update(DT, NO_INPUT);
    expect(s.robot.spawnLocked).toBe(false);
    s.respawn();
    expect(s.robot.spawnLocked).toBe(true);
    s.update(DT, { ...NO_INPUT, forward: 1 });
    expect(s.movement.velocity.x).toBe(0);

    const free = driveSession({
      world: new ExactCollisionWorld(emptyColliderSet()),
      chassisId: 'BP_Module_Loki_Chassis.0',
      spawn: vec(0, 0, 0),
      repulsorLevel: false,
    });
    expect(free.robot.spawnLocked).toBe(false);
    expect(free.values().some((v) => v.name === 'Spawn lock')).toBe(false);
  });

  it('closes the spawn gaps it settles in the known-gaps list', () => {
    const s = spawned();
    const text = knownGaps(s.values(), s.unapplied())
      .flatMap((g) => g.items)
      .join('\n');
    expect(text).not.toMatch(/respawn path was not read/);
    expect(text).toMatch(/Robot spawn.*SpawnDuration/);
  });
});
