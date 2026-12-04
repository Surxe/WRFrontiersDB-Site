/**
 * A log's session -> the player's builds.
 *
 *  - `last`: the bot most recently opened in the editor, as last shown there
 *    (edits included, saved or not: the editor's view is the most current).
 *  - `hangar`: the six hangar bots, from the burst of builds the first hangar
 *    load prints, updated by every save made since.
 *  - `edits`: each editor visit, the build before and after, and whether the
 *    change was saved.
 *
 * Rules, from observed logs (none is documented by the game):
 *  - An editor visit opens at `WBP_WorkshopEditCharacterScreen` and closes at
 *    the next navigation screen (Workshop, home, hangar, warehouse...). The
 *    parts and pilot lists, popups, the loader and a firing-range trip stay
 *    inside it.
 *  - The editor prints a snapshot walk each time it is shown. Its module names
 *    are in the game's language, so a walk's ids come from a `LogCharacter`
 *    block with the same structure printed nearby. Blocks printed while the
 *    parts or pilot list is open are previews (hovers), used only when the walk
 *    names match their parts.
 *  - A save attempt is `WBP_Loader` inside the visit. `Error saving robot`
 *    within a few seconds means it failed (the edit is lost if the visit ends
 *    without a later successful attempt). No explicit success line exists.
 */
import type { LogEvent, SnapshotWalk, BlockModule } from './log';
import {
  isReading,
  readBlock,
  socketSignature,
  walkSignature,
  type BlockReading,
  type IdIndex,
  type MountRegistry,
} from './tree';
import type { BuildSelection, SlotKey } from '../robot/build/types';

const EDITOR = 'WBP_WorkshopEditCharacterScreen';
const PREVIEW_SCREENS = new Set([
  'WBP_PartsListScreen',
  'WBP_PilotsListScreen',
]);
const LOADER = 'WBP_Loader';
/** Screens that leave the editor. */
const EXIT_SCREENS = new Set([
  'WBP_WorkshopScreen',
  'WBP_HomeScreen',
  'WBP_HangarOverview',
  'WBP_InventoryScreen',
  'WBP_RobotPresetsScreen',
  'WBP_WorkshopCreateCharacterScreen',
  'WBP_MainMenuBattle',
  'WBP_MatchmakingScreen',
  'WBP_OffersScreen',
  'WBP_BattlePassScreen',
  'WBP_QuestScreen',
]);
const HANGAR_MAP = /\/Hangar\/Hangar$/;

/** The walk printed just before the editor screen belongs to its visit. */
const WALK_LEAD_MS = 1_500;
/** A save error this soon after a loader fails that attempt. */
const SAVE_ERROR_MS = 3_000;
/** How far from a walk a block may be to give its ids. */
const PAIR_WINDOW_MS = 10_000;
/** The hangar burst ends at the first gap between blocks longer than this. */
const HANGAR_BURST_GAP_MS = 1_000;
const HANGAR_SIZE = 6;

export type SaveState =
  /** A save attempt succeeded and nothing changed after it. */
  | 'saved'
  /** Every save attempt failed: the game kept the build from before. */
  | 'save_failed'
  /** Changed, no save attempt (yet). */
  | 'unsaved'
  /** Opened, nothing changed. */
  | 'unchanged';

/** One build the importer found. */
export interface FoundBuild {
  time: number;
  selection: BuildSelection;
  /** Material (skin) id per slot, where the log printed one. */
  materials: Record<SlotKey, string>;
  /** Other slot trees the log allows (see tree.ts); 0 = certain. */
  alternatives: number;
  warnings: string[];
}

export interface EditorVisit {
  opened: number;
  closed: number | null;
  state: SaveState;
  saveAttempts: number;
  saveErrors: number;
  /** As first shown in the editor. */
  before: FoundBuild | null;
  /** As last shown in the editor (what `last` exports). */
  after: FoundBuild | null;
}

export interface SessionResult {
  sessionStart: number | null;
  last: (EditorVisit & { build: FoundBuild | null }) | null;
  hangar: {
    bots: FoundBuild[];
    /** True when the first hangar load printed six distinct builds. */
    complete: boolean;
    /** Saved builds of bots not among the six. */
    otherSeen: FoundBuild[];
  };
  edits: EditorVisit[];
  warnings: string[];
}

export interface SessionOptions {
  registry: MountRegistry;
  ids: IdIndex;
  /**
   * Display names a module can have in the walk (any language), when known.
   * Used to confirm a pairing; without it pairing relies on structure.
   */
  displayNames?: (registryId: string) => readonly string[];
}

type BlockEvent = Extract<LogEvent, { kind: 'block' }>;
type WalkEvent = Extract<LogEvent, { kind: 'walk' }>;

interface ReadBlock {
  event: BlockEvent;
  preview: boolean;
  reading: BlockReading | null;
  failure: string | null;
}

function sameSelection(a: BuildSelection, b: BuildSelection): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

function toFound(block: ReadBlock, warnings: string[] = []): FoundBuild {
  const reading = block.reading as BlockReading;
  const materials: Record<SlotKey, string> = {};
  reading.slots.forEach((key, i) => {
    const m: BlockModule = block.event.modules[i];
    if (m.material) materials[key] = m.material;
  });
  return {
    time: block.event.t,
    selection: reading.selection,
    materials,
    alternatives: reading.alternatives,
    warnings: [
      ...(reading.alternatives > 0
        ? [
            `mount positions inferred: ${reading.alternatives} other layout(s) fit`,
          ]
        : []),
      ...warnings,
    ],
  };
}

export function readSession(
  events: readonly LogEvent[],
  options: SessionOptions
): SessionResult {
  const { registry, ids } = options;
  const warnings: string[] = [];

  // Blocks, each read into a tree, flagged as previews by screen context.
  const blocks: ReadBlock[] = [];
  let screen = '';
  for (const e of events) {
    if (e.kind === 'screen') screen = e.widget;
    if (e.kind !== 'block' || e.modules.length === 0) continue;
    const r = readBlock(
      e.modules.map((m) => m.id),
      registry,
      ids
    );
    blocks.push({
      event: e,
      preview: PREVIEW_SCREENS.has(screen),
      reading: isReading(r) ? r : null,
      failure: isReading(r)
        ? null
        : r.reason === 'unknown-module'
          ? `unknown module(s): ${r.ids.join(', ')}`
          : 'no slot layout fits',
    });
  }

  const namesMatch = (walk: SnapshotWalk, block: ReadBlock): boolean | null => {
    if (!options.displayNames) return null;
    const reading = block.reading as BlockReading;
    const want = [...walk.names];
    for (const key of reading.slots) {
      const names = options.displayNames(reading.selection[key]);
      const i = want.findIndex((w) =>
        names.some((n) => w === n || w.startsWith(`${n} `))
      );
      if (i < 0) return false;
      want.splice(i, 1);
    }
    return want.length === 0;
  };

  /** The block giving a walk's ids, or a reason there is none. */
  const pairWalk = (
    walk: WalkEvent
  ): { build: FoundBuild | null; why?: string } => {
    const sig = walkSignature(walk.walk.sockets).join('|');
    const size = walk.walk.names.length;
    // A block whose names match may be anywhere in the log; one paired by
    // structure alone must be near the walk.
    const candidates = blocks
      .filter(
        (b) =>
          b.reading &&
          b.event.modules.length === size &&
          socketSignature(b.reading, registry).join('|') === sig
      )
      .map((b) => ({ b, names: namesMatch(walk.walk, b) }))
      .filter(
        ({ b, names }) =>
          names === true ||
          (names === null &&
            !b.preview &&
            Math.abs(b.event.t - walk.t) <= PAIR_WINDOW_MS)
      )
      .sort(
        (x, y) =>
          Math.abs(x.b.event.t - walk.t) - Math.abs(y.b.event.t - walk.t)
      );
    const best = candidates[0];
    if (!best) {
      const stub = walk.walk.names.some((n) => /^Stub |^\s/.test(n));
      return {
        build: null,
        why: stub
          ? 'the bot has empty placeholder slots'
          : 'no build block matching the editor was printed nearby',
      };
    }
    // The walk lists parts, not where each one is: a block with the same
    // parts in another layout (a weapon moved to the other shoulder) fits it
    // as well. Say so when one was printed near this one.
    const rival = candidates.some(
      (c) =>
        Math.abs(c.b.event.t - walk.t) <= PAIR_WINDOW_MS &&
        !sameSelection(c.b.reading!.selection, best.b.reading!.selection)
    );
    return {
      build: toFound(best.b, [
        ...(best.names === null
          ? ['ids paired by structure only (names not checked)']
          : []),
        ...(rival
          ? [
              'another layout of the same parts was printed nearby: positions may be swapped',
            ]
          : []),
      ]),
    };
  };

  // Editor visits.
  const edits: EditorVisit[] = [];
  let visit: {
    opened: number;
    walks: WalkEvent[];
    loaders: number[];
    errors: number[];
  } | null = null;
  let pendingWalk: WalkEvent | null = null;

  const closeVisit = (closed: number | null): void => {
    if (!visit) return;
    const v = visit;
    visit = null;
    const first = v.walks[0];
    const last = v.walks[v.walks.length - 1];
    const before = first ? pairWalk(first) : { build: null };
    const after = last ? pairWalk(last) : { build: null };
    const failed = (t: number): boolean =>
      v.errors.some((e) => e >= t && e - t <= SAVE_ERROR_MS);
    const changed =
      first !== undefined &&
      JSON.stringify(first.walk.names) !== JSON.stringify(last.walk.names);
    let state: SaveState;
    const lastLoader = v.loaders[v.loaders.length - 1];
    if (lastLoader !== undefined && !failed(lastLoader)) {
      // A save after the last change? Walks after the loader are a re-entry.
      const changedSince =
        JSON.stringify(
          v.walks.filter((w) => w.t <= lastLoader).at(-1)?.walk.names
        ) !== JSON.stringify(last.walk.names);
      state = changedSince ? 'unsaved' : 'saved';
    } else if (lastLoader !== undefined) {
      state = 'save_failed';
    } else {
      state = changed ? 'unsaved' : 'unchanged';
    }
    const afterBuild = after.build;
    if (!afterBuild && after.why)
      warnings.push(`editor at ${iso(last.t)}: ${after.why}`);
    edits.push({
      opened: v.opened,
      closed,
      state,
      saveAttempts: v.loaders.length,
      saveErrors: v.errors.length,
      before: before.build,
      after: afterBuild,
    });
  };

  for (const e of events) {
    if (e.kind === 'walk') {
      if (visit) visit.walks.push(e);
      else pendingWalk = e;
      continue;
    }
    if (e.kind === 'saveError') {
      visit?.errors.push(e.t);
      continue;
    }
    if (e.kind !== 'screen') continue;
    if (e.widget === EDITOR && !visit) {
      visit = { opened: e.t, walks: [], loaders: [], errors: [] };
      if (pendingWalk && e.t - pendingWalk.t <= WALK_LEAD_MS)
        visit.walks.push(pendingWalk);
      pendingWalk = null;
    } else if (visit && e.widget === LOADER) {
      visit.loaders.push(e.t);
    } else if (visit && EXIT_SCREENS.has(e.widget)) {
      closeVisit(e.t);
    }
  }
  closeVisit(null);

  // Hangar: the burst after the first hangar load.
  const firstHangar = events.find(
    (e): e is Extract<LogEvent, { kind: 'loadMap' }> =>
      e.kind === 'loadMap' && HANGAR_MAP.test(e.map)
  );
  const seed: ReadBlock[] = [];
  if (firstHangar) {
    for (const b of blocks) {
      if (b.event.at < firstHangar.at) continue;
      const prev = seed[seed.length - 1];
      if (prev && b.event.t - prev.event.t > HANGAR_BURST_GAP_MS) break;
      seed.push(b);
    }
  } else {
    warnings.push(
      'no hangar load in this log: it may have started mid-session'
    );
  }
  const hangar: FoundBuild[] = [];
  for (const b of seed) {
    if (!b.reading) {
      warnings.push(`hangar build at ${iso(b.event.t)}: ${b.failure}`);
      continue;
    }
    if (!hangar.some((h) => sameSelection(h.selection, b.reading!.selection))) {
      hangar.push(toFound(b));
    }
  }
  const complete = hangar.length === HANGAR_SIZE;
  if (firstHangar && !complete) {
    warnings.push(
      `the first hangar load gave ${hangar.length} distinct builds, not ${HANGAR_SIZE} (identical bots merge)`
    );
  }
  // Apply saves.
  const otherSeen: FoundBuild[] = [];
  for (const v of edits) {
    if (
      v.state !== 'saved' ||
      !v.after ||
      v.opened < (firstHangar?.t ?? Infinity)
    )
      continue;
    const from = v.before;
    const i = from
      ? hangar.findIndex((h) => sameSelection(h.selection, from.selection))
      : -1;
    if (i >= 0) hangar[i] = v.after;
    else if (
      !hangar.some((h) => sameSelection(h.selection, v.after!.selection))
    ) {
      otherSeen.push(v.after);
    }
  }

  const lastVisit = edits.at(-1) ?? null;
  return {
    sessionStart: events[0]?.t ?? null,
    last: lastVisit ? { ...lastVisit, build: lastVisit.after } : null,
    hangar: { bots: hangar, complete, otherSeen },
    edits,
    warnings,
  };
}

export function iso(t: number): string {
  return new Date(t).toISOString();
}
