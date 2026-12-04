import { describe, it, expect } from 'vitest';
import { logEvents, readLog } from '../../src/scripts/log_import/log';
import { LogWriter } from './fixtures/log';

describe('readLog', () => {
  it('reads prefixed records with their continuation lines, past a BOM and CRLF', () => {
    const text = new LogWriter()
      .at(1.5)
      .block('DA_Module_ChassisC@DA_Mat_1', 'DA_Module_TorsoT')
      .text();
    const { records, truncated } = readLog(text);
    expect(truncated).toBe(false);
    expect(records).toHaveLength(1);
    expect(records[0].category).toBe('LogCharacter');
    expect(records[0].t).toBe(Date.UTC(2026, 11, 3, 12, 0, 1, 500));
    expect(records[0].continuation.slice(0, 2)).toEqual([
      'ModuleName:DA_Module_ChassisC, ModuleMaterial:DA_Mat_1',
      'ModuleName:DA_Module_TorsoT',
    ]);
  });

  it('drops a last line the game was still writing', () => {
    const text =
      new LogWriter().screen('WBP_HomeScreen').text() + '[2026.12.03-12.00.0';
    const { records, truncated } = readLog(text);
    expect(truncated).toBe(true);
    expect(records).toHaveLength(1);
  });

  it('reads an empty text as no records', () => {
    expect(readLog('')).toEqual({ records: [], truncated: false });
  });
});

describe('logEvents', () => {
  it('extracts screens, blocks with materials, walks, save errors and maps', () => {
    const text = new LogWriter()
      .loadMap('Hangar/Hangar')
      .screen('WBP_WorkshopEditCharacterScreen')
      .block('DA_Module_ChassisC@DA_Mat_1', 'DA_Module_TorsoT')
      .walk([
        ['Cee Chassis', ['Root']],
        ['Tee Torso', ['Shoulder_L']],
      ])
      .line('LogSnapshot', 'Display: Added module at 1 socket Shoulder_R')
      .saveError()
      .text();
    const events = logEvents(readLog(text).records);
    expect(events.map((e) => e.kind)).toEqual([
      'loadMap',
      'screen',
      'block',
      'walk',
      'saveError',
    ]);
    const [map, screen, block, walk] = events;
    expect(map).toMatchObject({ map: '/Game/Sparrow/Maps/Hangar/Hangar' });
    expect(screen).toMatchObject({ widget: 'WBP_WorkshopEditCharacterScreen' });
    expect(block).toMatchObject({
      local: false,
      modules: [
        { id: 'DA_Module_ChassisC', material: 'DA_Mat_1' },
        { id: 'DA_Module_TorsoT', material: null },
      ],
    });
    expect(walk).toMatchObject({
      walk: {
        names: ['Cee Chassis', 'Tee Torso'],
        sockets: [['Root'], ['Shoulder_L', 'Shoulder_R']],
        added: [{ parent: 1, socket: 'Shoulder_R' }],
      },
    });
  });

  it('starts a new walk at index 0 and ends one at another category', () => {
    const text = new LogWriter()
      .walk([['Cee Chassis', ['Root']]])
      .walk([['Cee Chassis', ['Root']]])
      .screen('WBP_PartsListScreen')
      .line('LogSnapshot', 'Display: Module at 0 socket Root exists')
      .text();
    const walks = logEvents(readLog(text).records).filter(
      (e) => e.kind === 'walk'
    );
    expect(walks).toHaveLength(2);
    expect(walks[1]).toMatchObject({ walk: { sockets: [['Root']] } });
  });
});
