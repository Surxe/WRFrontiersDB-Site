/**
 * A chassis's per-level movement stats, `Mobility`, `MaxSpeed` and
 * `FuelCapacity`, from
 * `Objects/Module.json`: the module that mounts the chassis
 * (`character_module_mounts`), `module_scalars.levels.variables[Level - 1]`.
 * Outside the level table the scaler's `default_scalars` apply, where no
 * chassis has a `Mobility` (so 0). The game's lookup order is in the
 * reverse-engineering findings, step 2.
 */

export interface ChassisLevel {
  /** The module that mounts the chassis, e.g. `DA_Module_ChassisLoki.2`. */
  moduleId: string;
  level: number;
  /** The highest level in the module's table. */
  maxLevel: number;
  mobility: number;
  /** cm/s. */
  maxSpeed: number;
  /** The chassis's `FuelCapacity` at this level (`SModuleChassis::
   * GetFuelCapacity` `0x14551d5c0`: the level, else the scaler's default):
   * the fuel resource's maximum (D29, firing range F1 2026-11-29). Every
   * two-legged chassis has one at every level. */
  fuelCapacity: number;
  /** Where the numbers came from. */
  source: 'levels' | 'default_scalars';
}

type Raw = Record<string, unknown>;

const CHARACTER_MODULE_PREFIX = 'OBJID_CharacterModule::';

/** The module in the parsed `Module.json` table that mounts `chassisId`. */
function findMountingModule(
  table: Readonly<Record<string, unknown>>,
  chassisId: string
): [string, Raw] {
  const ref = `${CHARACTER_MODULE_PREFIX}${chassisId}`;
  for (const [id, raw] of Object.entries(table)) {
    const mounts = (raw as Raw).character_module_mounts;
    if (
      Array.isArray(mounts) &&
      mounts.some((m: Raw) => m.character_module_ref === ref)
    ) {
      return [id, raw as Raw];
    }
  }
  throw new Error(`Module.json: no module mounts ${chassisId}`);
}

/** `chassisId`'s stats at `level` (null: its highest level). */
export function parseChassisLevel(
  table: Readonly<Record<string, unknown>>,
  chassisId: string,
  level: number | null
): ChassisLevel {
  const [moduleId, raw] = findMountingModule(table, chassisId);
  const scalars = raw.module_scalars as Raw | undefined;
  const levels = (scalars?.levels as Raw | undefined)?.variables;
  const levelTable = Array.isArray(levels) ? (levels as Raw[]) : [];
  const maxLevel = levelTable.length;
  const at = level ?? maxLevel;
  const entry = levelTable[at - 1];
  const defaults = (scalars?.default_scalars ?? {}) as Raw;
  const source = entry ? 'levels' : 'default_scalars';
  const from = entry ?? defaults;
  const maxSpeed = from.MaxSpeed;
  if (typeof maxSpeed !== 'number') {
    throw new Error(`${moduleId}: no MaxSpeed at level ${at} (${source})`);
  }
  const mobility = typeof from.Mobility === 'number' ? from.Mobility : 0;
  const fuelCapacity = from.FuelCapacity ?? defaults.FuelCapacity;
  if (typeof fuelCapacity !== 'number') {
    throw new Error(`${moduleId}: no FuelCapacity at level ${at} (${source})`);
  }
  return {
    moduleId,
    level: at,
    maxLevel,
    mobility,
    maxSpeed,
    fuelCapacity,
    source,
  };
}

/** A requested level (`level=`) checked against the module's table: 1 to
 * its highest. Throws, naming the range, outside it (the game's lookup
 * would fall back to the scaler's defaults there, which no player's module
 * reaches). */
export function checkLevel(
  table: Readonly<Record<string, unknown>>,
  chassisId: string,
  level: number
): void {
  const { moduleId, maxLevel } = parseChassisLevel(table, chassisId, null);
  if (!Number.isInteger(level) || level < 1 || level > maxLevel)
    throw new Error(`level=${level}: ${moduleId} has levels 1 to ${maxLevel}`);
}
