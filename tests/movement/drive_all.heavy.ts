/**
 * Every chassis drives on every map (MVP session 6b, `npm run
 * vitest:heavy`): each of the 38 two-legged chassis, with its model's mesh
 * pose, 10 s on each map's default mode from its first spawn (turning,
 * jumping, dashing), without falling out of the world; and every spawn pin
 * of every mode lands walking. drive_maps.ts is the quick per-map version.
 */
import { describe, expect, it } from 'vitest';
import { twoLeggedChassis } from '../../src/scripts/movement/data/chassis_list';
import { driveSession, drivingInput } from './support/drive_session';
import { readTable } from './support/rules_fixture';
import {
  MAPS,
  hasCollisionExport,
  loadMap,
  type LoadedMap,
} from './support/map_world';

const chassis = twoLeggedChassis(readTable('CharacterModule'));
const loaded = new Map<string, LoadedMap>();
const mapFor = (id: string): LoadedMap => {
  let map = loaded.get(id);
  if (!map) {
    map = loadMap(MAPS.find((m) => m.id === id)!);
    loaded.set(id, map);
  }
  return map;
};

describe.skipIf(!hasCollisionExport)('every chassis on every map', () => {
  for (const map of MAPS) {
    describe(map.id, () => {
      it.each(chassis)('%s drives 10 s', (id) => {
        const { world, starts } = mapFor(map.id);
        const [first] = starts;
        const session = driveSession({
          world,
          chassisId: id,
          spawn: first.location,
          spawnYaw: first.yaw,
          mapId: map.id,
        });
        let fell = 0;
        let moved = 0;
        for (let i = 0; i < 600; i++) {
          const t = i / 60;
          const input = {
            ...drivingInput(first.yaw + 30 * Math.sin(t), t > 5 ? 1 : 0),
            jump: t > 3 && t < 3.5,
            dash: t > 7 && t < 7.1,
          };
          const before = session.movement.location;
          if (session.update(1 / 60, input).fellOutOfWorld) fell++;
          const after = session.movement.location;
          moved += Math.hypot(after.x - before.x, after.y - before.y);
          expect(Number.isFinite(after.x + after.y + after.z)).toBe(true);
          expect(Number.isFinite(session.robot.meshPose!.pose.location.z)).toBe(
            true
          );
        }
        expect(fell).toBe(0);
        expect(moved).toBeGreaterThan(1000);
      });
    });
  }

  for (const map of MAPS) {
    const modes = map.modes.length > 0 ? map.modes.map((m) => m.id) : [null];
    it.each(modes)(`${map.id} %s: every spawn pin lands`, (mode) => {
      const { world, starts } = loadMap(map, mode);
      const session = driveSession({
        world,
        chassisId: chassis[0],
        spawn: starts[0].location,
        mapId: map.id,
      });
      for (const start of starts) {
        session.respawnAt(start.location, start.yaw);
        let frames = 0;
        while (session.movement.movementMode !== 'walking' && frames < 360) {
          session.update(1 / 60, { ...drivingInput(start.yaw), forward: 0 });
          frames++;
        }
        expect(session.movement.movementMode).toBe('walking');
      }
    });
  }
});
