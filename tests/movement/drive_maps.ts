/**
 * A headless smoke run per map (MVP session 6b): drive mode's session on
 * the map's collision for its default mode, Loki from the first spawn pin
 * (or the playable-area stand-in), 10 s of driving with turns, a jump and
 * a dash; then every spawn pin of the mode: the robot lands there walking
 * within 6 s, facing the pin's yaw. Spawns that fall longer than 2 s are
 * reported (EM2's base spawns sit about 100 m above the ground: robots
 * drop in from the sky there, as in game, Ethan 2026-11-28). Every chassis on every map, and every mode's
 * spawns, are in drive_all.heavy.ts (`npm run vitest:heavy`).
 *
 * Needs the collision export in the data checkout; skipped without it.
 */
import { describe, expect, it } from 'vitest';
import { normalizeAxis } from '../../src/scripts/movement/rules/rotator';
import { driveSession, drivingInput } from './support/drive_session';
import { MAPS, hasCollisionExport, loadMap } from './support/map_world';

const LOKI = 'BP_Module_Loki_Chassis.0';

describe.skipIf(!hasCollisionExport)('drive smoke run per map', () => {
  for (const map of MAPS) {
    it(`${map.id}: load, spawn, drive 10 s; every spawn pin lands`, () => {
      const { world, starts } = loadMap(map);
      const [first] = starts;
      const session = driveSession({
        world,
        chassisId: LOKI,
        spawn: first.location,
        spawnYaw: first.yaw,
        mapId: map.id,
      });
      expect(session.movement.yaw).toBeCloseTo(normalizeAxis(first.yaw), 9);
      let fell = 0;
      for (let i = 0; i < 600; i++) {
        const t = i / 60;
        const input = {
          ...drivingInput(first.yaw + 30 * Math.sin(t), t > 5 ? 1 : 0),
          jump: t > 3 && t < 3.5,
          dash: t > 7 && t < 7.1,
        };
        if (session.update(1 / 60, input).fellOutOfWorld) fell++;
        const { x, y, z } = session.movement.location;
        expect(Number.isFinite(x + y + z)).toBe(true);
      }
      expect(fell).toBe(0);

      const long: string[] = [];
      starts.forEach((start, n) => {
        session.respawnAt(start.location, start.yaw);
        expect(session.robot.fuel.value).toBe(session.robot.fuel.maxValue);
        let frames = 0;
        while (session.movement.movementMode !== 'walking' && frames < 360) {
          session.update(1 / 60, { ...drivingInput(start.yaw), forward: 0 });
          frames++;
        }
        expect(session.movement.movementMode).toBe('walking');
        if (frames > 120)
          long.push(
            `spawn ${n + 1}: ${(frames / 60).toFixed(2)} s, ${Math.round(start.location.z - session.movement.location.z)} cm`
          );
        expect(session.movement.yaw).toBeCloseTo(normalizeAxis(start.yaw), 6);
      });
      if (long.length > 0)
        process.stdout.write(
          `[drive_maps] ${map.id}: falls longer than 2 s from ${long.join('; ')}\n`
        );
    }, 60_000);
  }
});
