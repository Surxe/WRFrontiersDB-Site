/**
 * A movement session built the way drive mode builds one
 * (map_viewer/drive/drive_mode.ts `load`): the exported tables, BP_Character's
 * movement and fuel, the map's physics, and the chassis model's mesh pose
 * (its Pelvis pivot and the chassis animation values), on any collision
 * world. For the all-chassis and all-maps tests.
 */
import fs from 'fs';
import path from 'path';
import type {
  Capsule,
  CollisionWorld,
} from '../../../src/scripts/movement/collision/world';
import {
  parseCharacterMovement,
  parseFuelResource,
} from '../../../src/scripts/movement/data/character';
import { chassisAnimSettings } from '../../../src/scripts/movement/data/chassis_anim';
import { parseCameraSpring } from '../../../src/scripts/movement/data/camera_spring';
import { parseLandedCameraShake } from '../../../src/scripts/movement/data/camera_shake';
import { parseMapPhysics } from '../../../src/scripts/movement/data/map_physics';
import { pelvisPivot } from '../../../src/scripts/movement/data/model_pivot';
import type { Vec3 } from '../../../src/scripts/movement/math/vec';
import { MovementSession } from '../../../src/scripts/movement/session';
import { ROBOT_CAPSULE } from '../../../src/scripts/movement/rules/tuned_movement';
import { worldSetup } from '../../../src/scripts/movement/world_setup';
import type { ModuleModel } from '../../../src/types/model';
import { readTable } from './rules_fixture';

export const DATA = path.join(process.cwd(), 'WRFrontiersDB-Data', 'current');

export function readModel(chassisId: string): ModuleModel {
  return JSON.parse(
    fs.readFileSync(path.join(DATA, 'Models', `${chassisId}.json`), 'utf-8')
  ) as ModuleModel;
}

export interface DriveSessionOptions {
  world: CollisionWorld;
  chassisId: string;
  level?: number | null;
  spawn: Vec3;
  spawnYaw?: number;
  mapId?: string;
  /** The torso whose camera rig is used; default the chassis's own. */
  torsoId?: string;
  cameraRig?: 'side' | 'central';
  /** The Repulsor's level; default its highest, false: not fitted. */
  repulsorLevel?: number | false;
  /** The spawn lock, s (drive mode passes BP_Character's SpawnDuration);
   * default none: the replays model robots that spawned long before. */
  spawnDuration?: number | null;
  /** Drive mode's experiments (default off: the game's). */
  tierOverride?: number | null;
  stepSeconds?: number | null;
  capsule?: Capsule;
  /** Pose the visible mesh (default true; it does not move the capsule). */
  meshPose?: boolean;
  /** The pilot's talent ids (PilotTalent.json); default none. */
  talents?: readonly string[];
}

export function driveSession(options: DriveSessionOptions): MovementSession {
  const mapId = options.mapId ?? 'CrashSite';
  const maps = readTable('Map') as Record<string, { physics?: unknown }>;
  const characters = readTable('Character');
  const engine = worldSetup(
    parseCharacterMovement(characters),
    parseMapPhysics(maps[mapId]?.physics, mapId),
    mapId
  );
  let meshPose = null;
  if (options.meshPose ?? true) {
    const model = readModel(options.chassisId);
    const pivot = pelvisPivot(model.bones);
    if (!pivot) throw new Error(`${options.chassisId}: no Pelvis bone`);
    meshPose = {
      settings: chassisAnimSettings(
        options.chassisId,
        readTable('CharacterModule')
      ),
      pivot,
    };
  }
  return new MovementSession({
    collision: options.world,
    movementTypes: readTable('MovementType'),
    characterModules: readTable('CharacterModule'),
    modules: readTable('Module'),
    abilities: readTable('Ability'),
    repulsor:
      options.repulsorLevel === undefined
        ? { moduleStats: readTable('ModuleStat'), level: null }
        : options.repulsorLevel === false
          ? null
          : {
              moduleStats: readTable('ModuleStat'),
              level: options.repulsorLevel,
            },
    talents: options.talents?.length
      ? { pilotTalents: readTable('PilotTalent'), ids: options.talents }
      : null,
    fuel: parseFuelResource(characters),
    cameraSpring: parseCameraSpring(characters),
    landedCameraShake: parseLandedCameraShake(characters),
    chassisId: options.chassisId,
    level: options.level ?? null,
    spawnDuration: options.spawnDuration ?? null,
    tierOverride: options.tierOverride ?? null,
    capsule: { ...(options.capsule ?? ROBOT_CAPSULE) },
    stepSeconds: options.stepSeconds ?? null,
    spawn: options.spawn,
    spawnYaw: options.spawnYaw,
    params: engine.params,
    killZ: engine.killZ,
    values: engine.values,
    meshPose,
    torsoId: options.torsoId ?? null,
    cameraRig: options.cameraRig,
  });
}

/** Input holding W (and optionally D), looking along `yaw`. */
export const drivingInput = (yaw: number, right = 0) => ({
  forward: 1,
  right,
  viewYaw: yaw,
  viewPitch: -15,
  jump: false,
  dash: false,
});
