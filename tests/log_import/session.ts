import { describe, it, expect } from 'vitest';
import { logEvents, readLog } from '../../src/scripts/log_import/log';
import {
  readSession,
  type SessionResult,
} from '../../src/scripts/log_import/session';
import { buildIdIndex } from '../../src/scripts/log_import/tree';
import { LogWriter, NAMES, REGISTRY, bot } from './fixtures/log';

const H = 'DA_Module_Weapon_H';
const L = 'DA_Module_Weapon_L';

function session(log: LogWriter, names = true): SessionResult {
  return readSession(logEvents(readLog(log.text()).records), {
    registry: REGISTRY,
    ids: buildIdIndex(REGISTRY),
    displayNames: names ? (id) => (NAMES[id] ? [NAMES[id]] : []) : undefined,
  });
}

/** Weapons of a found build, left then right then torso. */
const weapons = (s: Record<string, string> | undefined) =>
  s && [
    s['Shoulder_L.Shoulder_Weapon_0'],
    s['Shoulder_R.Shoulder_Weapon_0'],
    s.Torso_Weapon_0 ?? null,
  ];

const HH = bot(H, H);
const HL = bot(H, L);
const LL = bot(L, L, L);

/** Launch: hangar load, then the six-bot burst (here three distinct). */
function launch(): LogWriter {
  return new LogWriter()
    .at(10)
    .loadMap('Hangar/Hangar')
    .at(11)
    .block(...HH.block)
    .block(...LL.block)
    .block(...HH.block)
    .at(13) // after the burst: not part of the seed
    .block(...HL.block);
}

/** Open the editor on `from`, equip into `to` through the parts list. */
function edit(
  log: LogWriter,
  t: number,
  from: ReturnType<typeof bot>,
  to: ReturnType<typeof bot>
): LogWriter {
  return log
    .at(t)
    .block(...from.block)
    .walk(from.walk)
    .screen('WBP_WorkshopEditCharacterScreen')
    .at(t + 2)
    .screen('WBP_PartsListScreen')
    .block(...bot(L, H).block) // a hover preview: never a build
    .block(...to.block)
    .at(t + 4)
    .walk(to.walk)
    .screen('WBP_WorkshopEditCharacterScreen');
}

describe('readSession: hangar', () => {
  it('seeds from the burst after the first hangar load, merging identical bots', () => {
    const s = session(launch());
    expect(s.hangar.bots.map((b) => weapons(b.selection))).toEqual([
      ['DA_Module_Weapon_H.0', 'DA_Module_Weapon_H.0', null],
      ['DA_Module_Weapon_L.0', 'DA_Module_Weapon_L.0', 'DA_Module_Weapon_L.0'],
    ]);
    expect(s.hangar.complete).toBe(false);
    expect(s.warnings.join()).toMatch(/2 distinct builds, not 6/);
  });

  it('warns when the log has no hangar load', () => {
    expect(session(new LogWriter().block(...HH.block)).warnings.join()).toMatch(
      /no hangar load/
    );
  });
});

describe('readSession: editor visits', () => {
  it('exports the edited build of an open editor as unsaved', () => {
    const s = session(edit(launch(), 20, HH, HL));
    expect(s.last?.state).toBe('unsaved');
    expect(s.last?.closed).toBeNull();
    expect(weapons(s.last?.build?.selection)).toEqual([
      'DA_Module_Weapon_H.0',
      'DA_Module_Weapon_L.0',
      null,
    ]);
  });

  it('marks a visit saved after a loader with no error, and updates the hangar', () => {
    const log = edit(launch(), 20, HH, HL)
      .at(30)
      .screen('WBP_Loader')
      .at(31)
      .block(...HL.block)
      .screen('WBP_WorkshopScreen');
    const s = session(log);
    expect(s.edits).toHaveLength(1);
    expect(s.edits[0]).toMatchObject({
      state: 'saved',
      saveAttempts: 1,
      saveErrors: 0,
    });
    expect(weapons(s.edits[0].before?.selection)).toEqual([
      'DA_Module_Weapon_H.0',
      'DA_Module_Weapon_H.0',
      null,
    ]);
    expect(s.hangar.bots.map((b) => weapons(b.selection))[0]).toEqual([
      'DA_Module_Weapon_H.0',
      'DA_Module_Weapon_L.0',
      null,
    ]);
    expect(s.hangar.otherSeen).toEqual([]);
  });

  it('marks a visit save_failed when every loader is followed by an error', () => {
    const log = edit(launch(), 20, HH, HL)
      .at(30)
      .screen('WBP_Loader')
      .saveError()
      .screen('WBP_GeneralUniversalPopup')
      .at(33)
      .screen('WBP_Loader')
      .saveError()
      .at(35)
      .block(...HH.block)
      .screen('WBP_WorkshopScreen');
    const s = session(log);
    expect(s.edits[0]).toMatchObject({
      state: 'save_failed',
      saveAttempts: 2,
      saveErrors: 2,
    });
    // The hangar keeps the old build.
    expect(weapons(s.hangar.bots[0].selection)).toEqual([
      'DA_Module_Weapon_H.0',
      'DA_Module_Weapon_H.0',
      null,
    ]);
  });

  it('marks a visit with no change unchanged, through a firing-range trip', () => {
    const log = launch()
      .at(20)
      .block(...HH.block)
      .walk(HH.walk)
      .screen('WBP_WorkshopEditCharacterScreen')
      .at(22)
      .loadMap('FiringRange/FiringRange')
      .screen('WBP_FiringRangeRobotSpawn')
      .at(40)
      .loadMap('TitleScreen?closed')
      .loadMap('Hangar/Hangar')
      .at(41)
      .walk(HH.walk)
      .screen('WBP_WorkshopEditCharacterScreen')
      .at(45)
      .screen('WBP_HangarOverview');
    const s = session(log);
    expect(s.edits).toHaveLength(1);
    expect(s.edits[0].state).toBe('unchanged');
  });

  it('does not count a factory build loader before the editor as a save', () => {
    const log = launch()
      .at(20)
      .screen('WBP_RobotPresetsScreen')
      .at(21)
      .screen('WBP_Loader')
      .block(...HL.block)
      .walk(HL.walk)
      .screen('WBP_WorkshopEditCharacterScreen');
    const s = session(log);
    expect(s.last).toMatchObject({ state: 'unchanged', saveAttempts: 0 });
  });

  it('lists a saved bot that is not in the hangar under otherSeen', () => {
    const other = bot(L, L);
    const log = edit(launch(), 20, other, bot(L, H))
      .at(30)
      .screen('WBP_Loader')
      .at(31)
      .screen('WBP_WorkshopScreen');
    const s = session(log);
    expect(s.edits[0].state).toBe('saved');
    expect(s.hangar.otherSeen.map((b) => weapons(b.selection))).toEqual([
      ['DA_Module_Weapon_L.0', 'DA_Module_Weapon_H.0', null],
    ]);
  });

  it('never pairs a walk with a block whose names differ', () => {
    // Same structure, different weapon: only the hover preview matches by
    // structure, and its names do not match the walk.
    const log = launch()
      .at(20)
      .walk(HH.walk)
      .screen('WBP_WorkshopEditCharacterScreen')
      .block(...HL.block);
    const s = session(log);
    expect(weapons(s.last?.build?.selection)).toEqual([
      'DA_Module_Weapon_H.0',
      'DA_Module_Weapon_H.0',
      null,
    ]);
  });

  it('pairs by structure alone, near the walk, when names are unknown', () => {
    const log = launch()
      .at(20)
      .block(...HL.block)
      .walk(HL.walk)
      .screen('WBP_WorkshopEditCharacterScreen');
    const s = session(log, false);
    expect(weapons(s.last?.build?.selection)).toEqual([
      'DA_Module_Weapon_H.0',
      'DA_Module_Weapon_L.0',
      null,
    ]);
    expect(s.last?.build?.warnings.join()).toMatch(/structure only/);
  });

  it('keeps materials per slot', () => {
    const log = new LogWriter()
      .at(20)
      .block(
        'DA_Module_ChassisC@DA_Mat_C',
        'DA_Module_TorsoT',
        'DA_Module_ShoulderS@DA_Mat_S',
        H,
        'DA_Module_ShoulderS',
        H,
        'DA_Module_Ability_A',
        'DA_Module_Ability_U'
      )
      .walk(HH.walk)
      .screen('WBP_WorkshopEditCharacterScreen');
    expect(session(log).last?.build?.materials).toEqual({
      chassis: 'DA_Mat_C',
      Shoulder_L: 'DA_Mat_S',
    });
  });
});
