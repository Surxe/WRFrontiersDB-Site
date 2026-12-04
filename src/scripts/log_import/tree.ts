/**
 * A `LogCharacter` build block -> the build's slot tree (slot key -> module).
 *
 * The block lists a robot's modules depth-first: each part is followed by the
 * parts mounted on it (a shoulder by its weapons) before its next sibling. A
 * part's children come in the order they were added to the robot, not in
 * socket order, so the block does not say which socket each child is in.
 * Readings resolve that with two rules, both checked against the data repo's
 * presets (every preset's tree, flattened the same way, reads back exactly):
 *
 * 1. A child takes the first free socket of its parent, in the parent's socket
 *    order, that accepts it. Of two shoulders the first is the left one (in all
 *    185 presets the left shoulder was added first).
 * 2. When a part could mount on the part before it or on an ancestor (a light
 *    weapon after a shoulder that still has a free slot, on a torso with a free
 *    weapon slot), the deeper parent wins. The other readings are counted and
 *    reported as alternatives.
 *
 * Socket compatibility comes from the build-code registry
 * (`index/build_codes.json` in WRFrontiersDB-Data): modules keyed by full id
 * (`DA_Module_ChassisTyr.2`) with their `[socket name, socket type]` list, and
 * socket types with `required` and their `candidates`. It holds released
 * modules only, so a block with an unreleased part (a `*Stub` placeholder, a
 * tutorial part) has no reading.
 */
import type { BuildSelection, SlotKey } from '../robot/build/types';

/** The parts of the build-code registry a reading needs. */
export interface MountRegistry {
  root_socket: string;
  sockets: Record<string, { required: boolean; candidates: string[] }>;
  modules: Record<string, { sockets: [string, string][] }>;
}

/** Module ids as the log prints them (no `.N`) -> registry ids. */
export type IdIndex = ReadonlyMap<string, string>;

export function buildIdIndex(registry: MountRegistry): IdIndex {
  const index = new Map<string, string>();
  for (const id of Object.keys(registry.modules)) {
    index.set(id.replace(/\.\d+$/, ''), id);
  }
  return index;
}

export interface BlockReading {
  /** Slot key -> registry module id. */
  selection: BuildSelection;
  /** Slot key per block position (the block's i-th module is in slots[i]). */
  slots: SlotKey[];
  /** Other readings the block allows (0 = the tree is certain). */
  alternatives: number;
}

export type ReadFailure =
  | { reason: 'unknown-module'; ids: string[] }
  | { reason: 'no-reading' };

/** Readings past this many are not counted. */
const MAX_READINGS = 64;

function childKey(parentKey: SlotKey, socket: string): SlotKey {
  if (parentKey === 'chassis') return 'torso';
  if (parentKey === 'torso') return socket;
  return `${parentKey}.${socket}`;
}

interface Frame {
  moduleId: string;
  key: SlotKey;
  used: Set<string>;
}

/** Read a block's module ids (as printed) into a slot tree. */
export function readBlock(
  printedIds: readonly string[],
  registry: MountRegistry,
  ids: IdIndex = buildIdIndex(registry)
): BlockReading | ReadFailure {
  const full = printedIds.map((id) => ids.get(id));
  const unknown = printedIds.filter((_, i) => full[i] === undefined);
  if (unknown.length > 0) return { reason: 'unknown-module', ids: unknown };
  const modules = full as string[];
  const root = registry.sockets[registry.root_socket];
  if (modules.length === 0 || !root?.candidates.includes(modules[0])) {
    return { reason: 'no-reading' };
  }

  const fits = (moduleId: string, socketType: string): boolean =>
    registry.sockets[socketType]?.candidates.includes(moduleId) ?? false;

  const readings: { selection: BuildSelection; slots: SlotKey[] }[] = [];
  const seen = new Set<string>();

  const complete = (selection: BuildSelection): boolean =>
    Object.entries(selection).every(([key, moduleId]) =>
      registry.modules[moduleId].sockets.every(
        ([name, type]) =>
          !registry.sockets[type]?.required ||
          selection[childKey(key, name)] !== undefined
      )
    );

  const visit = (
    pos: number,
    stack: Frame[],
    selection: BuildSelection,
    slots: SlotKey[]
  ): void => {
    if (readings.length >= MAX_READINGS) return;
    if (pos === modules.length) {
      if (!complete(selection)) return;
      const sig = JSON.stringify(selection, Object.keys(selection).sort());
      if (!seen.has(sig)) {
        seen.add(sig);
        readings.push({ selection, slots });
      }
      return;
    }
    const moduleId = modules[pos];
    // Deepest parent first (rule 2); within a parent, the first free socket
    // that accepts the part (rule 1).
    for (let depth = stack.length - 1; depth >= 0; depth--) {
      const parent = stack[depth];
      const socket = registry.modules[parent.moduleId].sockets.find(
        ([name, type]) => !parent.used.has(name) && fits(moduleId, type)
      );
      if (!socket) continue;
      const key = childKey(parent.key, socket[0]);
      const next = stack
        .slice(0, depth + 1)
        .map((f) => ({ ...f, used: new Set(f.used) }));
      next[depth].used.add(socket[0]);
      next.push({ moduleId, key, used: new Set() });
      visit(pos + 1, next, { ...selection, [key]: moduleId }, [...slots, key]);
    }
  };

  visit(
    1,
    [{ moduleId: modules[0], key: 'chassis', used: new Set() }],
    { chassis: modules[0] },
    ['chassis']
  );
  if (readings.length === 0) return { reason: 'no-reading' };
  return { ...readings[0], alternatives: readings.length - 1 };
}

export function isReading(r: BlockReading | ReadFailure): r is BlockReading {
  return 'selection' in r;
}

/**
 * The filled-socket lists of a reading, one per module, sorted: compared with a
 * snapshot walk's to tell whether the two describe the same robot (the walk's
 * names are in the game's language, its socket names are not).
 */
export function socketSignature(
  reading: BlockReading,
  registry: MountRegistry
): string[] {
  const keys = new Set(reading.slots);
  return reading.slots
    .map((key) =>
      registry.modules[reading.selection[key]].sockets
        .map(([name]) => name)
        .filter((name) => keys.has(childKey(key, name)))
        .join(',')
    )
    .sort();
}

/** The same signature for a walk's per-index socket lists. */
export function walkSignature(
  sockets: readonly (string[] | undefined)[]
): string[] {
  return Array.from(sockets, (s) => (s ?? []).join(',')).sort();
}
