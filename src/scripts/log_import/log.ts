/**
 * Reading a War Robots: Frontiers client log (`WRFrontiers.log`) into records
 * and the typed events the importer uses. No DOM, no Node: the /log_import page
 * and the CLI (scripts/log-import.ts) both run it.
 *
 * Every line the game prints is undocumented debug text, so each shape below
 * is one observed in real logs; a game update may change any of them.
 *
 * A prefixed line is `[YYYY.MM.DD-HH.MM.SS:mmm][frame]Category: text` (UTC).
 * Unprefixed lines continue the previous record (a build's `ModuleName:`
 * lines) or, before the first record, are startup banners (ignored).
 */

export interface LogRecord {
  /** Epoch milliseconds (UTC). */
  t: number;
  category: string;
  text: string;
  /** Unprefixed lines that followed, without their line endings. */
  continuation: string[];
}

export interface ReadLog {
  records: LogRecord[];
  /** The text ended mid-line: the last record was dropped. */
  truncated: boolean;
}

const HEADER =
  /^\[(\d{4})\.(\d\d)\.(\d\d)-(\d\d)\.(\d\d)\.(\d\d):(\d{3})\]\[\s*\d+\]([\w]+): ?(.*)$/;

/** Split a log's text into records. Tolerates a BOM and CRLF. */
export function readLog(text: string): ReadLog {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = body.split('\n');
  // A complete log ends with a newline, so the last element is ''. Anything
  // else is a line the game was still writing.
  const truncated = lines.length > 0 && lines[lines.length - 1] !== '';
  lines.pop();

  const records: LogRecord[] = [];
  let current: LogRecord | null = null;
  for (const raw of lines) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const m = HEADER.exec(line);
    if (m) {
      current = {
        t: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]),
        category: m[8],
        text: m[9],
        continuation: [],
      };
      records.push(current);
    } else if (current) {
      current.continuation.push(line);
    }
  }
  return { records, truncated };
}

/** One module line of a `LogCharacter` build block. */
export interface BlockModule {
  /** Module id without its `.N` suffix, as the log prints it. */
  id: string;
  /** `ModuleMaterial:` (the skin's material id), when printed. */
  material: string | null;
}

/** Events, in log order. `at` is the record's index (a stable order key). */
export type LogEvent =
  | { kind: 'screen'; t: number; at: number; widget: string }
  | {
      kind: 'block';
      t: number;
      at: number;
      local: boolean;
      modules: BlockModule[];
    }
  | { kind: 'walk'; t: number; at: number; walk: SnapshotWalk }
  | { kind: 'saveError'; t: number; at: number; reason: string }
  | { kind: 'loadMap'; t: number; at: number; map: string };

/**
 * One `LogSnapshot` walk over the editor's robot: the game's module array
 * (index order is the order modules were added to the robot, not slot order)
 * with, per index, the sockets on that module that hold a part.
 */
export interface SnapshotWalk {
  /** Display name per index, in the game's language (`Apollo Light Weapon`). */
  names: string[];
  /** Filled socket names per index, in the module's socket order. */
  sockets: string[][];
  /** `Added module at P socket S` lines: parts appended during this walk. */
  added: { parent: number; socket: string }[];
}

const SCREEN = /Applying input config for leaf-most node \[(\w+?)_C_\d+\]/;
const BLOCK = /^Character \w+ \(IsLocallyPlayerControlled=([01])\) info:$/;
const MODULE_LINE = /^ModuleName:([\w.]+?)(?:, ModuleMaterial:([\w.]+))?\s*$/;
const PROCESSING = /^(?:Display: )?Processing (.*) module at index (\d+)$/;
const SOCKET = /^(?:Display: )?Module at (\d+) socket (\w+) exists$/;
const ADDED = /^(?:Display: )?Added module at (\d+) socket (\w+)$/;
const SAVE_ERROR = /^(?:Error: )?Error saving robot: ?(.*)$/;
const LOAD_MAP = /^LoadMap: (\S+)/;

/** The events in a log's records. */
export function logEvents(records: readonly LogRecord[]): LogEvent[] {
  const events: LogEvent[] = [];
  let walk: SnapshotWalk | null = null;

  records.forEach((r, at) => {
    if (r.category !== 'LogSnapshot') walk = null;
    switch (r.category) {
      case 'LogUIActionRouter': {
        const m = SCREEN.exec(r.text);
        if (m) events.push({ kind: 'screen', t: r.t, at, widget: m[1] });
        return;
      }
      case 'LogCharacter': {
        const m = BLOCK.exec(r.text);
        if (!m) return;
        const modules: BlockModule[] = [];
        for (const line of r.continuation) {
          const mm = MODULE_LINE.exec(line);
          if (mm) modules.push({ id: mm[1], material: mm[2] ?? null });
        }
        events.push({
          kind: 'block',
          t: r.t,
          at,
          local: m[1] === '1',
          modules,
        });
        return;
      }
      case 'LogSnapshot': {
        let m = PROCESSING.exec(r.text);
        if (m) {
          const index = Number(m[2]);
          if (index === 0 || walk === null) {
            walk = { names: [], sockets: [], added: [] };
            events.push({ kind: 'walk', t: r.t, at, walk });
          }
          walk.names[index] = m[1];
          walk.sockets[index] ??= [];
          return;
        }
        if (!walk) return;
        m = SOCKET.exec(r.text);
        if (m) {
          (walk.sockets[Number(m[1])] ??= []).push(m[2]);
          return;
        }
        m = ADDED.exec(r.text);
        if (m) {
          const parent = Number(m[1]);
          (walk.sockets[parent] ??= []).push(m[2]);
          walk.added.push({ parent, socket: m[2] });
        }
        return;
      }
      case 'LogMetaClient': {
        const m = SAVE_ERROR.exec(r.text);
        if (m) events.push({ kind: 'saveError', t: r.t, at, reason: m[1] });
        return;
      }
      case 'LogLoad': {
        const m = LOAD_MAP.exec(r.text);
        if (m) events.push({ kind: 'loadMap', t: r.t, at, map: m[1] });
        return;
      }
    }
  });
  return events;
}
