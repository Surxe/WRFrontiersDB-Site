/**
 * The Repulsor gear (`BP_Ability_Repulsor_C`, a `USSpawnProjectileAbility_
 * OnActions`): the values its kickback on the owner runs on. Static read of
 * build 5886399475557598571, findings/repulsor-2026-12-07.md:
 *
 * - `Objects/Ability.json` `BP_Ability_Repulsor.2` `misc`: `ImpulsePower`,
 *   `VerticalImpulsePowerRatio`, `MinVerticalImpulsePower` (Blueprint
 *   doubles) and `bSyncOwnerKickbackFromProjectileAndScaler` (`+0x478`).
 * - With that flag set, the ability's init (vtable slot 98, `0x145326a20`)
 *   multiplies all three by `GetPrimaryParameter() /
 *   GetPrimaryParameter(level 1)` of its `SAbilityScaler` (`0x145522f30`,
 *   `0x145522f40`: `LevelsData[Level - 1].PrimaryParameter`, float), once,
 *   as doubles (`0x145327e20`). The scaler's levels are the module's
 *   `module_scalars.levels` in `Objects/Module.json`.
 * - The Parser publishes `PrimaryParameter` as displayed: the raw value
 *   times the stat's `unit_scaler` (`DA_ModuleStat_Force`, 0.0001). The raw
 *   float is that over `unit_scaler`, rounded to float32 (exact for every
 *   level: 477810 to 650000).
 *
 * Charges (`MaxCharges` 3) and the cooldown are read but not ported:
 * drive mode keeps the gear always ready (Ethan, 2026-12-07).
 */
/** float32 rounding (data/ imports nothing else from movement/). */
const f32 = Math.fround;

type Raw = Record<string, unknown>;

const ABILITY_PREFIX = 'OBJID_Ability::';
const CHARACTER_MODULE_PREFIX = 'OBJID_CharacterModule::';
const MODULE_STAT_PREFIX = 'OBJID_ModuleStat::';

/** The Repulsor's character module (its ability list). */
export const REPULSOR_CHARACTER_MODULE = 'BP_Ability_Repulsor.0';

export interface RepulsorData {
  /** `Ability.json` entry id. */
  id: string;
  /** The module that mounts the gear, e.g. `DA_Module_Ability_Repulsor.1`. */
  moduleId: string;
  level: number;
  maxLevel: number;
  /** The Blueprint's values, before the level scale. */
  base: {
    impulsePower: number;
    verticalImpulsePowerRatio: number;
    minVerticalImpulsePower: number;
  };
  /** `bSyncOwnerKickbackFromProjectileAndScaler`. */
  syncWithScaler: boolean;
  /** The raw `PrimaryParameter` at this level and at level 1 (float). */
  primaryParameter: number;
  primaryParameterLevel1: number;
  /** f32(primary / level-1 primary), or 1 without the flag. */
  scale: number;
  /** The kickback's values after the init's scale (doubles). */
  impulsePower: number;
  verticalImpulsePowerRatio: number;
  minVerticalImpulsePower: number;
  /** s at this level (not applied: always ready). */
  cooldown: number;
  /** `MaxCharges` (not applied). */
  maxCharges: number | null;
}

function num(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new Error(`${label}: missing or not a number`);
  return value;
}

/** The module in `Module.json` that mounts `characterModuleId`. */
function mountingModule(
  modules: Readonly<Record<string, unknown>>,
  characterModuleId: string
): [string, Raw] {
  const ref = `${CHARACTER_MODULE_PREFIX}${characterModuleId}`;
  for (const [id, raw] of Object.entries(modules)) {
    const mounts = (raw as Raw).character_module_mounts;
    if (
      Array.isArray(mounts) &&
      mounts.some((m: Raw) => m.character_module_ref === ref)
    )
      return [id, raw as Raw];
  }
  throw new Error(`Module.json: no module mounts ${characterModuleId}`);
}

/** The parsed stat's displayed value back to the game's raw float: only a
 * plain `unit_scaler` is invertible here; anything else fails loudly. */
function rawPrimary(stat: Raw, statId: string): (shown: number) => number {
  const scaler = stat.unit_scaler ?? 1;
  const baseline = stat.unit_baseline ?? 0;
  const exponent = stat.unit_exponent ?? 1;
  if (typeof scaler !== 'number' || scaler === 0)
    throw new Error(`ModuleStat.json ${statId}: bad unit_scaler`);
  if (baseline !== 0 || exponent !== 1)
    throw new Error(
      `ModuleStat.json ${statId}: baseline ${String(baseline)} / exponent ${String(exponent)} not invertible here`
    );
  return (shown) => f32(shown / scaler);
}

/**
 * The Repulsor at module `level` (null: its highest).
 * `abilities`, `characterModules`, `modules`, `moduleStats`: the parsed
 * `Objects/` tables.
 */
export function parseRepulsor(
  abilities: Readonly<Record<string, unknown>>,
  characterModules: Readonly<Record<string, unknown>>,
  modules: Readonly<Record<string, unknown>>,
  moduleStats: Readonly<Record<string, unknown>>,
  level: number | null
): RepulsorData {
  const cm = characterModules[REPULSOR_CHARACTER_MODULE] as Raw | undefined;
  const refs = cm?.abilities_refs;
  if (!Array.isArray(refs) || refs.length !== 1)
    throw new Error(
      `CharacterModule.json ${REPULSOR_CHARACTER_MODULE}: expected one ability`
    );
  const id = String(refs[0]).replace(ABILITY_PREFIX, '');
  const entry = abilities[id] as Raw | undefined;
  const misc = entry?.misc as Raw | undefined;
  if (!misc) throw new Error(`Ability.json ${id}: no misc`);
  const label = `Ability.json ${id}.misc`;
  const base = {
    impulsePower: num(misc.ImpulsePower, `${label}.ImpulsePower`),
    verticalImpulsePowerRatio: num(
      misc.VerticalImpulsePowerRatio,
      `${label}.VerticalImpulsePowerRatio`
    ),
    minVerticalImpulsePower: num(
      misc.MinVerticalImpulsePower,
      `${label}.MinVerticalImpulsePower`
    ),
  };
  // USSpawnProjectileAbility_OnActions' constructor (0x145226f90) clears it.
  const syncWithScaler =
    misc.bSyncOwnerKickbackFromProjectileAndScaler === true;

  const [moduleId, raw] = mountingModule(modules, REPULSOR_CHARACTER_MODULE);
  const scalars = raw.module_scalars as Raw | undefined;
  const variables = (scalars?.levels as Raw | undefined)?.variables;
  const constants = (scalars?.levels as Raw | undefined)?.constants as
    | Raw
    | undefined;
  const levels = Array.isArray(variables) ? (variables as Raw[]) : [];
  if (levels.length === 0)
    throw new Error(`Module.json ${moduleId}: no level table`);
  const maxLevel = levels.length;
  const at = level ?? maxLevel;
  if (!Number.isInteger(at) || at < 1 || at > maxLevel)
    throw new Error(`${moduleId}: no level ${at} (1 to ${maxLevel})`);
  const statRef = String(scalars?.primary_stat_ref ?? '');
  const statId = statRef.replace(MODULE_STAT_PREFIX, '');
  const stat = moduleStats[statId] as Raw | undefined;
  if (!stat) throw new Error(`ModuleStat.json: no ${statId || '(none)'}`);
  const toRaw = rawPrimary(stat, statId);
  const shown = (i: number) =>
    num(
      levels[i].PrimaryParameter,
      `Module.json ${moduleId} level ${i + 1} PrimaryParameter`
    );
  const primaryParameter = toRaw(shown(at - 1));
  const primaryParameterLevel1 = toRaw(shown(0));
  // 0x145326a20: both above 1e-4, else no scale.
  const scale =
    syncWithScaler &&
    primaryParameter > 0.0001 &&
    primaryParameterLevel1 > 0.0001
      ? f32(primaryParameter / primaryParameterLevel1)
      : 1;
  const maxCharges = constants?.MaxCharges;
  return {
    id,
    moduleId,
    level: at,
    maxLevel,
    base,
    syncWithScaler,
    primaryParameter,
    primaryParameterLevel1,
    scale,
    // 0x145327e20: a double property times the float scale.
    impulsePower: base.impulsePower * scale,
    verticalImpulsePowerRatio: base.verticalImpulsePowerRatio * scale,
    minVerticalImpulsePower: base.minVerticalImpulsePower * scale,
    cooldown: num(levels[at - 1].Cooldown, `${moduleId} level ${at} Cooldown`),
    maxCharges: typeof maxCharges === 'number' ? maxCharges : null,
  };
}
