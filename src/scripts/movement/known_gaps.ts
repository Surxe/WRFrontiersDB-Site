/**
 * The known-gaps list (the fidelity rule, stages/mvp.md): everything the
 * running simulation does not establish as the game's, in one list built
 * from the provenance the layers keep, never written out by hand:
 *
 * - every value whose source is not 'data' or 'finding' (the session's
 *   provenance rows: assumed, UE default, placeholder);
 * - each layer's own list of behaviour it does not establish (rules, Jump
 *   Jet / dash / fuel, robot model, engine, collision);
 * - the exported fields that are loaded but drive nothing.
 *
 * Drive mode shows it (H) and logs it; the planning notes
 * (06-open-items.md) carry the same items.
 */
import { COLLISION_KNOWN_GAPS } from './collision/known_gaps';
import { ENGINE_KNOWN_GAPS } from './engine/known_gaps';
import {
  sourceLabel,
  type UnappliedField,
  type ValueProvenance,
} from './placeholders';
import { ABILITY_KNOWN_GAPS } from './rules/abilities/known_gaps';
import { CAMERA_KNOWN_GAPS } from './camera/known_gaps';
import { MESH_POSE_KNOWN_GAPS } from './rules/mesh_pose/mesh_pose';
import { RULES_KNOWN_GAPS } from './rules/tuned_movement';

export interface KnownGapGroup {
  title: string;
  items: readonly string[];
}

/** The values not (yet) the game's. */
export function unestablishedValues(
  values: readonly ValueProvenance[]
): ValueProvenance[] {
  return values.filter(
    ({ source }) => source !== 'data' && source !== 'finding'
  );
}

/** The behaviour lists, per layer. `robotModel` false leaves out the mesh
 * pose's (nothing is drawn). */
export function layerGaps(robotModel = true): KnownGapGroup[] {
  return [
    { title: 'Rules', items: RULES_KNOWN_GAPS },
    { title: 'Jump Jet, dash and fuel', items: ABILITY_KNOWN_GAPS },
    { title: 'Camera and aim', items: CAMERA_KNOWN_GAPS },
    ...(robotModel
      ? [{ title: 'Robot model', items: MESH_POSE_KNOWN_GAPS }]
      : []),
    { title: 'Engine', items: ENGINE_KNOWN_GAPS },
    { title: 'Collision', items: COLLISION_KNOWN_GAPS },
  ];
}

/** The whole list for a running session's provenance. */
export function knownGaps(
  values: readonly ValueProvenance[],
  unapplied: readonly UnappliedField[],
  robotModel = true
): KnownGapGroup[] {
  const groups: KnownGapGroup[] = [
    {
      title: "Values not yet the game's",
      items: unestablishedValues(values).map(
        (v) => `${sourceLabel(v.source)}: ${v.name} = ${v.value} (${v.note})`
      ),
    },
    ...layerGaps(robotModel),
    {
      title: 'Loaded, not applied',
      items: unapplied.map((f) => `${f.name}: ${f.why}`),
    },
  ];
  return groups.filter((g) => g.items.length > 0);
}

/** One line per group with its count, e.g. for a status line. */
export function gapCounts(groups: readonly KnownGapGroup[]): string {
  return groups.map((g) => `${g.items.length} ${g.title}`).join(', ');
}

/** The list as plain text (console, a file). */
export function formatKnownGaps(groups: readonly KnownGapGroup[]): string {
  return groups
    .map((g) => `${g.title}:\n${g.items.map((i) => `  ${i}`).join('\n')}`)
    .join('\n');
}
