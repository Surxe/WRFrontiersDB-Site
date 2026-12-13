/**
 * The chassis the MVP drives, from `Objects/CharacterModule.json`: every
 * chassis module whose movement type is the two-legged one, minus the ones
 * the game moves differently from their data (stages/mvp.md "Scope"). The
 * list follows the data each patch; only the exclusions are written here.
 */

import { chassisName } from './chassis_anim';

const MOVEMENT_TYPE_PREFIX = 'OBJID_MovementType::';
/** The two-legged movement types (`DA_MovementType_TwoLegs_Agile.6`). */
const TWO_LEGGED_TYPE = /^DA_MovementType_TwoLegs/;

/**
 * Two-legged in the data, not in game. Kernel is four-legged in game (Ethan,
 * 2026-11-21) despite its movement type, and belongs to 1.0.
 */
export const EXCLUDED_CHASSIS: Readonly<Record<string, string>> = {
  Kernel:
    'four-legged in game despite its two-legged movement type (Ethan, 2026-11-21); 1.0',
};

function movementTypeOf(raw: unknown): string | null {
  const ref = (raw as { movement_type_ref?: unknown } | null)
    ?.movement_type_ref;
  return typeof ref === 'string' && ref.startsWith(MOVEMENT_TYPE_PREFIX)
    ? ref.slice(MOVEMENT_TYPE_PREFIX.length)
    : null;
}

/** The ids of the drivable two-legged chassis, sorted. */
export function twoLeggedChassis(
  characterModules: Readonly<Record<string, unknown>>
): string[] {
  return Object.entries(characterModules)
    .filter(([id, raw]) => {
      const type = movementTypeOf(raw);
      const name = chassisName(id);
      return (
        type !== null &&
        TWO_LEGGED_TYPE.test(type) &&
        name !== null &&
        !(name in EXCLUDED_CHASSIS)
      );
    })
    .map(([id]) => id)
    .sort();
}

/**
 * The chassis id a `chassis=` value names: a short name (`Loki`, any case)
 * or a full id (`BP_Module_Loki_Chassis.0`). Throws, naming the choices,
 * for anything else.
 */
export function resolveChassis(
  characterModules: Readonly<Record<string, unknown>>,
  value: string
): string {
  const drivable = twoLeggedChassis(characterModules);
  const wanted = value.trim().toLowerCase();
  const found = drivable.find(
    (id) =>
      id.toLowerCase() === wanted || chassisName(id)?.toLowerCase() === wanted
  );
  if (found) return found;
  const excluded = Object.entries(EXCLUDED_CHASSIS).find(
    ([name]) =>
      name.toLowerCase() === wanted ||
      `bp_module_${name.toLowerCase()}_chassis.0` === wanted
  );
  if (excluded)
    throw new Error(`chassis=${value}: not in the MVP (${excluded[1]})`);
  const names = drivable.map((id) => chassisName(id) ?? id).join(', ');
  throw new Error(
    `chassis=${value}: no such two-legged chassis (${drivable.length}: ${names})`
  );
}
