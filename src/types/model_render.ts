// Schema of the parser's painted models: `Models/Render/<CharacterModuleId>.json`
// (+ its `.glb`) and the customization Material / Skin objects that repaint them
// (`Objects/Material.json`, `Objects/Skin.json`). The parser's
// `parsers/paint.py` and `parsers/model_render.py` describe the source data.
//
// The GLB's geometry is in the same space as the module's `Models/<id>.json`
// meshes: UE centimeters, module space (not glTF axes).
import type { ParseObject } from './parse_object';
import type { LocalizationKey } from './localization';
import type { ArmorZoneId } from './model';

/** One of a material's 8 sub-materials: what paints one ID mask region. */
export interface SubMaterial {
  /** sRGB hex, no `#`. */
  color: string;
  metalness: number;
  roughness: number;
  /** Emissive strength (0 = none). */
  emissive: number;
}

/** M_Robot: the part's masks and its default paint. */
export interface PaintRenderMaterial {
  kind: 'paint';
  /** Texture path under `Models/Textures/`, without `.webp`. */
  id_mask: string;
  wear_mask: string | null;
  sub_materials: SubMaterial[];
  ao_strength: number;
  dirt: { color: string; amount: number };
  scratch: { color: string; amount: number };
}

export interface LampRenderMaterial {
  kind: 'lamp';
  color: string;
}

export interface FlatRenderMaterial extends SubMaterial {
  kind: 'flat';
}

export type RenderMaterial =
  | PaintRenderMaterial
  | LampRenderMaterial
  | FlatRenderMaterial
  | { kind: 'hidden' }
  | { kind: 'unknown' };

export interface RenderModel {
  version: number;
  id: string;
  /** File name of the geometry, next to this file. */
  glb: string;
  coordinate_system: string;
  /** The mesh components, in order; a GLB node is named after its `asset`. */
  meshes: { asset: string; armor_zone?: ArmorZoneId }[];
  /** By GLB material name. */
  materials: Record<string, RenderMaterial>;
}

/** A customization material ("Material" in game): repaints a part. */
export interface Material extends ParseObject {
  parseObjectClass: 'Material';
  name?: LocalizationKey;
  icon_path?: string;
  /** Replaces the part's 8 sub-materials, in order; empty: the part keeps
   * its own paint. */
  sub_materials?: SubMaterial[];
}

/** A robot (or pilot) skin: a material per module slot. */
export interface Skin extends ParseObject {
  parseObjectClass: 'Skin';
  name?: LocalizationKey;
  icon_path?: string;
  /** Socket path from the chassis: [] chassis, ['Root'] torso,
   * ['Root', 'Shoulder_L', 'Shoulder_Weapon_0'] a shoulder's weapon. */
  module_skins?: { slot_path: string[]; material_ref: string }[];
}
