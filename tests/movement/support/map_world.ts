/**
 * A map's collision world and spawn points as drive mode loads them: the
 * collision export's parts for a mode (base, its sublevels, the heaviest
 * lighting variant), the mode's spawn pins in drive mode's order
 * (map_viewer/pins.ts spawnPins), and the start each one gives
 * (movement/start_point.ts; the playable-box stand-in without pins).
 */
import fs from 'fs';
import path from 'path';
import { collidersFromFile } from '../../../src/scripts/movement/collision/export_loader';
import { ExactCollisionWorld } from '../../../src/scripts/movement/collision/exact/world';
import { parseCollisionFile } from '../../../src/scripts/movement/data/collision_file';
import { startPoint } from '../../../src/scripts/movement/start_point';
import { ROBOT_CAPSULE } from '../../../src/scripts/movement/rules/tuned_movement';
import type { Vec3 } from '../../../src/scripts/movement/math/vec';
import { vec } from '../../../src/scripts/movement/math/vec';
import { spawnPins } from '../../../src/scripts/map_viewer/pins';
import type { MapPins, Pin } from '../../../src/types/map';
import { DATA } from './drive_session';

export interface MapEntry {
  id: string;
  modes: { id: string }[];
  files: { collision?: string; pins: string };
}

export const MAPS = Object.entries(
  JSON.parse(
    fs.readFileSync(path.join(DATA, 'Objects', 'Map.json'), 'utf-8')
  ) as Record<string, Omit<MapEntry, 'id'>>
).map(([id, entry]) => ({ id, ...entry }) as MapEntry);

export const hasCollisionExport = MAPS.some((m) => m.files.collision);

export interface MapStart {
  location: Vec3;
  yaw: number;
  standIn: boolean;
}

export interface LoadedMap {
  world: ExactCollisionWorld;
  /** The mode loaded (the viewer's default: the map's first). */
  mode: string | null;
  /** The mode's spawn pins, in drive mode's order (`spawn=1` is the first). */
  spawns: Pin[];
  /** One start per spawn pin; the stand-in alone when there are none. */
  starts: MapStart[];
}

/** `lighting`: the lighting variant part to load (default the heaviest, as
 * drive mode without `lighting=`). */
export function loadMap(
  map: MapEntry,
  mode?: string | null,
  lighting: string | null = null
): LoadedMap {
  const bytes = fs.readFileSync(path.join(DATA, map.files.collision!));
  const file = parseCollisionFile(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  );
  const chosen = mode === undefined ? (map.modes[0]?.id ?? null) : mode;
  const { set } = collidersFromFile(file, { mode: chosen, lighting });
  const world = new ExactCollisionWorld(set);
  const pins = JSON.parse(
    fs.readFileSync(path.join(DATA, map.files.pins), 'utf-8')
  ) as MapPins;
  const spawns = spawnPins(chosen ? (pins.modes[chosen]?.pins ?? []) : []);
  const half = ROBOT_CAPSULE.halfHeight;
  const starts =
    spawns.length > 0
      ? spawns.map((pin) => ({
          ...startPoint(world, pin, pins.playable_box, half),
          yaw: pin.yaw,
        }))
      : [{ ...startPoint(world, null, pins.playable_box, half), yaw: 0 }];
  return { world, mode: chosen, spawns, starts };
}

/**
 * The map's collision without the colliders carrying any of `flags` (names
 * from the file's FLAG table, e.g. 'boundary'), for the replays' aim trace
 * only (exact_replay.ts `aimThroughBoundary`): the 2026-12-10 Firing Range
 * takes read the crosshair range through the map's boundary walls
 * (findings/repulsor-ramp-linux-2026-12-10.md). The movement keeps every
 * collider.
 */
export function aimWorldWithout(
  map: MapEntry,
  flags: string[],
  mode?: string | null,
  lighting: string | null = null
): ExactCollisionWorld {
  const bytes = fs.readFileSync(path.join(DATA, map.files.collision!));
  const file = parseCollisionFile(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  );
  const chosen = mode === undefined ? (map.modes[0]?.id ?? null) : mode;
  const { set } = collidersFromFile(file, { mode: chosen, lighting });
  let mask = 0;
  for (const name of flags) {
    const bit = (file.flags as unknown as Record<string, number>)[name];
    if (bit === undefined) throw new Error(`collision file: no flag ${name}`);
    mask |= bit;
  }
  const keep = <T extends { info: { flags: number } }>(a: T[]) =>
    a.filter((c) => (c.info.flags & mask) === 0);
  return new ExactCollisionWorld({
    boxes: keep(set.boxes),
    spheres: keep(set.spheres),
    capsules: keep(set.capsules),
    hulls: keep(set.hulls),
    meshes: keep(set.meshes),
    heightfields: keep(set.heightfields),
  });
}

/** The spawn the Firing Range recordings start from (2026-11-29 on): the
 * player start labelled "Firing Range", in front of the lane's 0 m mark,
 * facing east on the map. */
export const FIRING_RANGE_LABEL = 'Firing Range';

export interface FiringRangeStart {
  world: ExactCollisionWorld;
  /** The pin's position (UE cm) and yaw (degrees). */
  spawn: Vec3;
  yaw: number;
}

/** The Firing Range's collision and drive mode's `spawn=1`, from the data
 * (Maps/FiringRange.json); throws unless spawn 1 is the "Firing Range"
 * start. */
export function firingRangeStart(): FiringRangeStart {
  const map = MAPS.find((m) => m.id === 'FiringRange');
  if (!map) throw new Error('no FiringRange in Objects/Map.json');
  const { world, spawns } = loadMap(map);
  const start = spawns[0];
  if (start?.label?.en !== FIRING_RANGE_LABEL)
    throw new Error(
      `FiringRange spawn 1 is ${start?.label?.en ?? 'missing'}, not the "${FIRING_RANGE_LABEL}" start the recordings begin at`
    );
  return { world, spawn: vec(...start.position), yaw: start.yaw };
}

/** A start near one of a map mode's spawn pins (match takes,
 * findings/match-maneuvre-windows-2026-12-08.md): the game puts a new robot
 * at a random navigable point within the start's spawn sphere, so the takes
 * fit an offset (m, map X and Y) against the range readout. 1 m above the
 * pin; the replay's settling drops it to the floor. */
export function matchStart(
  mapId: string,
  mode: string,
  pin: number,
  [dx, dy]: [number, number]
) {
  const map = MAPS.find((m) => m.id === mapId);
  if (!map) throw new Error(`no ${mapId} in Objects/Map.json`);
  const { world, spawns } = loadMap(map, mode);
  const p = spawns[pin];
  if (!p) throw new Error(`${mapId} ${mode} has no spawn ${pin}`);
  const [x, y, z] = p.position;
  return {
    world,
    spawn: vec(x + dx * 100, y + dy * 100, z + 100 + ROBOT_CAPSULE.halfHeight),
    yaw: p.yaw,
    mapId,
  };
}
