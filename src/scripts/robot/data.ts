/**
 * Runtime (browser) access to the game data a robot build needs: the parsed
 * object tables, the per-module model files and the build-code registry,
 * fetched from the data repo the site serves at `/WRFrontiersDB-Data/`.
 */
import { fetchJson } from '../data/fetch';
import type { BuildTables } from './build/types';
import { BuildCodec, type BuildCodesDoc } from './build/code';
import type { CharacterModule } from '../../types/character_module';
import type { Module, ModuleType } from '../../types/module';
import type { ModuleSocketType } from '../../types/module_socket_type';
import type { ModuleModel } from '../../types/model';
import type { VirtualBot } from '../../types/virtual_bot';
import type { Material, Skin } from '../../types/model_render';
import type { PaintTables } from './paint/selection';

const DATA_ROOT = '/WRFrontiersDB-Data/current';
/** The public copy (src/pages/build_codes.json.ts) other apps use too. */
const BUILD_CODES_URL = '/build_codes.json';

/** Every table a build is resolved, placed and measured against. */
export interface RobotTables extends BuildTables {
  characterModules: Record<string, CharacterModule>;
}

const objects = <T>(name: string): Promise<Record<string, T>> =>
  fetchJson<Record<string, T>>(`${DATA_ROOT}/Objects/${name}.json`);

export async function loadRobotTables(): Promise<RobotTables> {
  const [modules, moduleTypes, socketTypes, bots, characterModules] =
    await Promise.all([
      objects<Module>('Module'),
      objects<ModuleType>('ModuleType'),
      objects<ModuleSocketType>('ModuleSocketType'),
      objects<VirtualBot>('VirtualBot'),
      objects<CharacterModule>('CharacterModule'),
    ]);
  return { modules, moduleTypes, socketTypes, bots, characterModules };
}

/** The customization Materials and Skins a build can be painted with. */
export async function loadPaintTables(): Promise<PaintTables> {
  const [materials, skins] = await Promise.all([
    objects<Material>('Material'),
    objects<Skin>('Skin'),
  ]);
  return { materials, skins };
}

/** The build-code codec over the data repo's registry (`index/build_codes.json`). */
export async function loadBuildCodec(): Promise<BuildCodec> {
  return new BuildCodec(await fetchJson<BuildCodesDoc>(BUILD_CODES_URL));
}

/** A module's exported model (`Models/<CharacterModule id>.json`). */
export function fetchModuleModel(modelId: string): Promise<ModuleModel> {
  return fetchJson<ModuleModel>(`${DATA_ROOT}/Models/${modelId}.json`);
}
