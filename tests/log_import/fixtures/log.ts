/**
 * Synthetic fixtures for the log importer: a small mount registry and helpers
 * that write log lines in the shapes the game prints (hand-written, never
 * copied from a real log: real logs hold account ids and player names).
 */
import type { MountRegistry } from '../../../src/scripts/log_import/tree';

/** Chassis C, torso T (5 sockets), shoulder S (one heavy mount) and S2 (two
 * light mounts), light weapon L, heavy weapon H, gear A and U. */
export const REGISTRY: MountRegistry = {
  root_socket: 'chassis',
  sockets: {
    chassis: { required: true, candidates: ['DA_Module_ChassisC.2'] },
    Torso: { required: true, candidates: ['DA_Module_TorsoT.1'] },
    ShoulderL: {
      required: true,
      candidates: ['DA_Module_ShoulderS.0', 'DA_Module_ShoulderS2.0'],
    },
    ShoulderR: {
      required: true,
      candidates: ['DA_Module_ShoulderS.0', 'DA_Module_ShoulderS2.0'],
    },
    Weapon: { required: false, candidates: ['DA_Module_Weapon_L.0'] },
    WeaponHeavy: {
      required: false,
      candidates: ['DA_Module_Weapon_L.0', 'DA_Module_Weapon_H.0'],
    },
    Ability3: { required: false, candidates: ['DA_Module_Ability_A.1'] },
    Ability4: { required: false, candidates: ['DA_Module_Ability_U.1'] },
  },
  modules: {
    'DA_Module_ChassisC.2': { sockets: [['Root', 'Torso']] },
    'DA_Module_TorsoT.1': {
      sockets: [
        ['Shoulder_L', 'ShoulderL'],
        ['Shoulder_R', 'ShoulderR'],
        ['Ability', 'Ability3'],
        ['UltAbility', 'Ability4'],
        ['Torso_Weapon_0', 'Weapon'],
      ],
    },
    'DA_Module_ShoulderS.0': {
      sockets: [['Shoulder_Weapon_0', 'WeaponHeavy']],
    },
    'DA_Module_ShoulderS2.0': {
      sockets: [
        ['Shoulder_Weapon_0', 'Weapon'],
        ['Shoulder_Weapon_1', 'Weapon'],
      ],
    },
    'DA_Module_Weapon_L.0': { sockets: [] },
    'DA_Module_Weapon_H.0': { sockets: [] },
    'DA_Module_Ability_A.1': { sockets: [] },
    'DA_Module_Ability_U.1': { sockets: [] },
  },
};

export const NAMES: Record<string, string> = {
  'DA_Module_ChassisC.2': 'Cee',
  'DA_Module_TorsoT.1': 'Tee',
  'DA_Module_ShoulderS.0': 'Ess',
  'DA_Module_ShoulderS2.0': 'Esstwo',
  'DA_Module_Weapon_L.0': 'Ell',
  'DA_Module_Weapon_H.0': 'Aitch',
  'DA_Module_Ability_A.1': 'Ay',
  'DA_Module_Ability_U.1': 'You',
};

/** A log being written; `at(sec)` sets the clock (seconds after 12:00:00). */
export class LogWriter {
  private lines: string[] = ['Log file open, 12/03/26 12:00:00'];
  private ms = 0;
  at(seconds: number): this {
    this.ms = Math.round(seconds * 1000);
    return this;
  }
  line(category: string, text: string, ...continuation: string[]): this {
    const s = Math.floor(this.ms / 1000);
    const stamp = `2026.12.03-12.${String(Math.floor(s / 60)).padStart(2, '0')}.${String(s % 60).padStart(2, '0')}:${String(this.ms % 1000).padStart(3, '0')}`;
    this.lines.push(`[${stamp}][  1]${category}: ${text}`, ...continuation);
    this.ms += 1;
    return this;
  }
  screen(widget: string): this {
    return this.line(
      'LogUIActionRouter',
      `Display: Applying input config for leaf-most node [${widget}_C_2147000000]`
    );
  }
  /** A build block; modules as printed ids, `id@material` for a skin. */
  block(...modules: string[]): this {
    return this.line(
      'LogCharacter',
      'Character BP_Character_C_2147000001 (IsLocallyPlayerControlled=0) info:',
      ...modules.map((m) => {
        const [id, mat] = m.split('@');
        return mat
          ? `ModuleName:${id}, ModuleMaterial:${mat}`
          : `ModuleName:${id}`;
      }),
      ''
    );
  }
  /** A snapshot walk: names per index and filled sockets per index. */
  walk(entries: [name: string, sockets: string[]][]): this {
    entries.forEach(([name, sockets], i) => {
      this.line(
        'LogSnapshot',
        `Display: Processing ${name} module at index ${i}`
      );
      for (const s of sockets)
        this.line('LogSnapshot', `Display: Module at ${i} socket ${s} exists`);
    });
    return this;
  }
  loadMap(map: string): this {
    return this.line('LogLoad', `LoadMap: /Game/Sparrow/Maps/${map}`);
  }
  saveError(): this {
    return this.line(
      'LogMetaClient',
      'Error: Error saving robot: InvalidRequest'
    );
  }
  text(): string {
    return `\ufeff${this.lines.join('\r\n')}\r\n`;
  }
}

/** The printed ids and walk of a standard bot: chassis C, torso T, two S
 * shoulders with the given weapons, gear A and U, optional torso weapon. */
export function bot(
  left: string,
  right: string,
  torsoWeapon: string | null = null
): { block: string[]; walk: [string, string[]][] } {
  const block = [
    'DA_Module_ChassisC',
    'DA_Module_TorsoT',
    'DA_Module_ShoulderS',
    left,
    'DA_Module_ShoulderS',
    right,
    'DA_Module_Ability_A',
    'DA_Module_Ability_U',
    ...(torsoWeapon ? [torsoWeapon] : []),
  ];
  const name = (id: string) =>
    `${NAMES[id.endsWith('H') ? 'DA_Module_Weapon_H.0' : 'DA_Module_Weapon_L.0']} ${id.endsWith('H') ? 'Heavy' : 'Light'} Weapon`;
  const torso = [
    'Shoulder_L',
    'Shoulder_R',
    'Ability',
    'UltAbility',
    ...(torsoWeapon ? ['Torso_Weapon_0'] : []),
  ];
  // The game's array is in the order parts were added: shoulders, gear, then
  // the weapons.
  const walk: [string, string[]][] = [
    ['Cee Chassis', ['Root']],
    ['Tee Torso', torso],
    ['Ess Shoulder', ['Shoulder_Weapon_0']],
    ['Ess Shoulder', ['Shoulder_Weapon_0']],
    ['Ay Supply Gear', []],
    ['You Cycle Gear', []],
    [name(left), []],
    [name(right), []],
    ...(torsoWeapon ? [[name(torsoWeapon), []] as [string, string[]]] : []),
  ];
  return { block, walk };
}
