import { describe, it, expect } from 'vitest';
import {
  formatPaint,
  paintChoices,
  parsePaint,
  slotMaterials,
  validPaint,
  type PaintTables,
} from '../../src/scripts/robot/paint/selection';
import type { Material, Skin } from '../../src/types/model_render';

const sub = (color: string) => ({
  color,
  metalness: 0,
  roughness: 0.5,
  emissive: 0,
});
const material = (id: string, painted = true, pickable = true): Material => ({
  parseObjectClass: 'Material',
  id,
  sub_materials: painted ? [sub('111111')] : [],
  ...(pickable
    ? { customization_type_ref: 'OBJID_CustomizationType::DA_Type.0' }
    : {}),
});
const skin: Skin = {
  parseObjectClass: 'Skin',
  id: 'DA_Skin.0',
  module_skins: [
    { slot_path: [], material_ref: 'OBJID_Material::DA_Chassis.0' },
    { slot_path: ['Root'], material_ref: 'OBJID_Material::DA_Torso.0' },
    {
      slot_path: ['Root', 'Shoulder_L'],
      material_ref: 'OBJID_Material::DA_Shoulder.0',
    },
  ],
};
const tables: PaintTables = {
  materials: Object.fromEntries(
    [
      material('DA_Chassis.0', true, false),
      material('DA_Torso.0', true, false),
      material('DA_Shoulder.0', true, false),
      material('DA_Blue.0'),
      material('DA_Default.0', false),
    ].map((m) => [m.id, m])
  ),
  skins: { [skin.id]: skin },
};
const slots = ['chassis', 'torso', 'Shoulder_L', 'Shoulder_R'];

describe('parsePaint / formatPaint', () => {
  it('round-trips a base and per-slot entries', () => {
    const paint = parsePaint(
      'DA_Skin, torso:DA_Blue ,Shoulder_L.Shoulder_Weapon_0:DA_X.2'
    );
    expect(paint).toEqual({
      base: 'DA_Skin.0',
      slots: { torso: 'DA_Blue.0', 'Shoulder_L.Shoulder_Weapon_0': 'DA_X.2' },
    });
    expect(formatPaint(paint)).toBe(
      'DA_Skin,Shoulder_L.Shoulder_Weapon_0:DA_X.2,torso:DA_Blue'
    );
  });

  it('ignores empty and malformed entries', () => {
    expect(parsePaint(',:DA_X,torso:,')).toEqual({ base: null, slots: {} });
    expect(parsePaint(null)).toEqual({ base: null, slots: {} });
  });
});

describe('validPaint', () => {
  it('drops unknown ids and materials that paint nothing', () => {
    const { paint, dropped } = validPaint(
      parsePaint('DA_Nope,torso:DA_Blue,chassis:DA_Default'),
      tables
    );
    expect(paint).toEqual({ base: null, slots: { torso: 'DA_Blue.0' } });
    expect(dropped).toEqual(['DA_Nope.0', 'DA_Default.0']);
  });
});

describe('slotMaterials', () => {
  it('spreads a skin over its slots; other slots keep their own paint', () => {
    const result = slotMaterials(parsePaint('DA_Skin'), slots, tables);
    expect(
      Object.fromEntries(Object.entries(result).map(([key, m]) => [key, m.id]))
    ).toEqual({
      chassis: 'DA_Chassis.0',
      torso: 'DA_Torso.0',
      Shoulder_L: 'DA_Shoulder.0',
    });
  });

  it('paints every slot with a base material, under per-slot entries', () => {
    const result = slotMaterials(
      parsePaint('DA_Blue,torso:DA_Torso'),
      slots,
      tables
    );
    expect(result.chassis.id).toBe('DA_Blue.0');
    expect(result.torso.id).toBe('DA_Torso.0');
    expect(result.Shoulder_R.id).toBe('DA_Blue.0');
  });
});

describe('paintChoices', () => {
  it('lists robot skins and pickable materials', () => {
    const { skins, materials } = paintChoices(tables);
    expect(skins.map((s) => s.id)).toEqual(['DA_Skin.0']);
    expect(materials.map((m) => m.id)).toEqual(['DA_Blue.0']);
  });
});
