import { describe, it, expect } from 'vitest';
import {
  isReading,
  readBlock,
  socketSignature,
  walkSignature,
  type BlockReading,
} from '../../src/scripts/log_import/tree';
import { REGISTRY, bot } from './fixtures/log';

const read = (ids: string[]): BlockReading => {
  const r = readBlock(ids, REGISTRY);
  if (!isReading(r)) throw new Error(JSON.stringify(r));
  return r;
};

describe('readBlock', () => {
  it('reads a depth-first block into slot keys, the first shoulder on the left', () => {
    const r = read([
      'DA_Module_ChassisC',
      'DA_Module_TorsoT',
      'DA_Module_ShoulderS2',
      'DA_Module_Weapon_L',
      'DA_Module_Weapon_L',
      'DA_Module_ShoulderS',
      'DA_Module_Weapon_H',
      'DA_Module_Ability_A',
      'DA_Module_Weapon_L',
    ]);
    expect(r.selection).toEqual({
      chassis: 'DA_Module_ChassisC.2',
      torso: 'DA_Module_TorsoT.1',
      Shoulder_L: 'DA_Module_ShoulderS2.0',
      'Shoulder_L.Shoulder_Weapon_0': 'DA_Module_Weapon_L.0',
      'Shoulder_L.Shoulder_Weapon_1': 'DA_Module_Weapon_L.0',
      Shoulder_R: 'DA_Module_ShoulderS.0',
      'Shoulder_R.Shoulder_Weapon_0': 'DA_Module_Weapon_H.0',
      Ability: 'DA_Module_Ability_A.1',
      Torso_Weapon_0: 'DA_Module_Weapon_L.0',
    });
    expect(r.slots).toEqual([
      'chassis',
      'torso',
      'Shoulder_L',
      'Shoulder_L.Shoulder_Weapon_0',
      'Shoulder_L.Shoulder_Weapon_1',
      'Shoulder_R',
      'Shoulder_R.Shoulder_Weapon_0',
      'Ability',
      'Torso_Weapon_0',
    ]);
    // Printed after the gear, the last weapon can only be the torso's, so
    // the earlier ones are the shoulder's.
    expect(r.alternatives).toBe(0);
  });

  it('places a torso weapon printed after the gear', () => {
    const r = read(
      bot('DA_Module_Weapon_H', 'DA_Module_Weapon_H', 'DA_Module_Weapon_L')
        .block
    );
    expect(r.selection.Torso_Weapon_0).toBe('DA_Module_Weapon_L.0');
    expect(r.alternatives).toBe(0);
  });

  it('prefers the deeper parent and counts the other layouts', () => {
    // The light weapon after shoulder S2's first weapon may be its second
    // weapon or the torso weapon.
    const r = read([
      'DA_Module_ChassisC',
      'DA_Module_TorsoT',
      'DA_Module_ShoulderS',
      'DA_Module_ShoulderS2',
      'DA_Module_Weapon_L',
      'DA_Module_Weapon_L',
    ]);
    expect(r.selection['Shoulder_R.Shoulder_Weapon_1']).toBe(
      'DA_Module_Weapon_L.0'
    );
    expect(r.selection.Torso_Weapon_0).toBeUndefined();
    expect(r.alternatives).toBe(1);
  });

  it('fails on a module the registry lacks, naming it', () => {
    expect(
      readBlock(['DA_Module_ChassisC', 'DA_Module_TorsoStub'], REGISTRY)
    ).toEqual({
      reason: 'unknown-module',
      ids: ['DA_Module_TorsoStub'],
    });
  });

  it('fails when a required slot stays empty', () => {
    expect(
      readBlock(['DA_Module_ChassisC', 'DA_Module_TorsoT'], REGISTRY)
    ).toEqual({
      reason: 'no-reading',
    });
  });
});

describe('socketSignature / walkSignature', () => {
  it('agree for a block and the walk of the same robot', () => {
    const b = bot(
      'DA_Module_Weapon_H',
      'DA_Module_Weapon_L',
      'DA_Module_Weapon_L'
    );
    expect(socketSignature(read(b.block), REGISTRY)).toEqual(
      walkSignature(b.walk.map(([, s]) => s))
    );
  });
});
