/**
 * Which material paints each part of a build: the `as` / `bs` URL params of
 * /models (docs/models-deep-links.md) and their resolution against the
 * Material and Skin tables. Headless: no DOM or WebGL.
 *
 * A param is a comma-separated list of entries:
 *
 *   <id>                  a Skin (its material per slot) or a Material (every
 *                         slot), the base of the build's paint
 *   <slot key>:<id>       a Material on one slot (robot/build/types.ts SlotKey),
 *                         over the base
 *
 *   as=DA_SkinUnCom_S0_14_BlackGreen_01
 *   as=DA_MatCom_S0_14_Blue_01,torso:DA_RobotMat_Epic_S3_Gemwrath_02
 *
 * Ids are object ids; a `.0` index may be left out (and is, when written). A
 * slot with no material keeps its part's own paint, as in game.
 */
import { slotKeyForPath } from '../build/graph';
import { refToId } from '../../../utils/object_reference';
import { CHASSIS_SOCKET } from '../../../utils/constants';
import type { SlotKey } from '../build/types';
import type { Material, Skin } from '../../../types/model_render';

export interface PaintTables {
  materials: Record<string, Material>;
  skins: Record<string, Skin>;
}

/** A build's paint as the URL spells it. */
export interface PaintSelection {
  /** A Skin or Material id for the whole build, or null. */
  base: string | null;
  /** Per-slot Material ids, over the base. */
  slots: Record<SlotKey, string>;
}

export const NO_PAINT: PaintSelection = { base: null, slots: {} };

const ENTRY_SEPARATOR = ',';
const SLOT_SEPARATOR = ':';
const DEFAULT_INDEX = '.0';

/** An object id with its index (`DA_X` -> `DA_X.0`). */
function withIndex(id: string): string {
  return /\.\d+$/.test(id) ? id : id + DEFAULT_INDEX;
}

/** An object id as written: without a `.0` index. */
function withoutDefaultIndex(id: string): string {
  return id.endsWith(DEFAULT_INDEX) ? id.slice(0, -DEFAULT_INDEX.length) : id;
}

export function isEmptyPaint(paint: PaintSelection): boolean {
  return paint.base === null && Object.keys(paint.slots).length === 0;
}

/** Parse an `as` / `bs` value. Only the syntax is checked here; unknown ids
 * are dropped by {@link validPaint}. */
export function parsePaint(value: string | null): PaintSelection {
  const paint: PaintSelection = { base: null, slots: {} };
  for (const raw of (value ?? '').split(ENTRY_SEPARATOR)) {
    const entry = raw.trim();
    if (!entry) continue;
    const at = entry.lastIndexOf(SLOT_SEPARATOR);
    if (at < 0) {
      paint.base = withIndex(entry);
    } else if (at > 0 && at < entry.length - 1) {
      paint.slots[entry.slice(0, at)] = withIndex(entry.slice(at + 1));
    }
  }
  return paint;
}

/** The `as` / `bs` value for a paint; empty when there is none. */
export function formatPaint(paint: PaintSelection): string {
  const entries = paint.base ? [withoutDefaultIndex(paint.base)] : [];
  for (const key of Object.keys(paint.slots).sort()) {
    entries.push(
      `${key}${SLOT_SEPARATOR}${withoutDefaultIndex(paint.slots[key])}`
    );
  }
  return entries.join(ENTRY_SEPARATOR);
}

/** Whether a Material repaints anything (DA_ModuleSkin_Default does not). */
function paints(material: Material | undefined): boolean {
  return (material?.sub_materials?.length ?? 0) > 0;
}

/** The paint with only the ids the tables know: the base a Skin or a
 * Material that paints, per-slot entries Materials that paint. Returns the
 * kept paint and the dropped ids. */
export function validPaint(
  paint: PaintSelection,
  tables: PaintTables
): { paint: PaintSelection; dropped: string[] } {
  const dropped: string[] = [];
  const base =
    paint.base === null ||
    tables.skins[paint.base] ||
    paints(tables.materials[paint.base])
      ? paint.base
      : null;
  if (paint.base !== null && base === null) dropped.push(paint.base);
  const slots: Record<SlotKey, string> = {};
  for (const [key, id] of Object.entries(paint.slots)) {
    if (paints(tables.materials[id])) slots[key] = id;
    else dropped.push(id);
  }
  return { paint: { base, slots }, dropped };
}

/** A Skin's Material per slot key. */
export function skinMaterials(skin: Skin): Record<SlotKey, string> {
  const bySlot: Record<SlotKey, string> = {};
  for (const { slot_path, material_ref } of skin.module_skins ?? []) {
    const path =
      slot_path[0] === CHASSIS_SOCKET ? slot_path.slice(1) : slot_path;
    bySlot[slotKeyForPath(path)] = refToId(material_ref);
  }
  return bySlot;
}

/** The Material painting each of `slotKeys`; a slot left out keeps its own
 * paint. */
export function slotMaterials(
  paint: PaintSelection,
  slotKeys: readonly SlotKey[],
  tables: PaintTables
): Record<SlotKey, Material> {
  const skin = paint.base ? tables.skins[paint.base] : undefined;
  const fromSkin = skin ? skinMaterials(skin) : {};
  const result: Record<SlotKey, Material> = {};
  for (const key of slotKeys) {
    const id =
      paint.slots[key] ??
      (skin ? fromSkin[key] : (paint.base ?? undefined)) ??
      null;
    const material = id ? tables.materials[id] : undefined;
    if (material && paints(material)) result[key] = material;
  }
  return result;
}

/** Skins a robot build can wear (those with a torso material), and
 * player-pickable Materials (those with a customization type and a paint):
 * the picker's choices. */
export function paintChoices(tables: PaintTables): {
  skins: Skin[];
  materials: Material[];
} {
  return {
    skins: Object.values(tables.skins).filter((skin) =>
      (skin.module_skins ?? []).some(
        ({ slot_path }) => slotKeyForPath(slot_path) === 'torso'
      )
    ),
    materials: Object.values(tables.materials).filter(
      (material) => paints(material) && Boolean(material.customization_type_ref)
    ),
  };
}
