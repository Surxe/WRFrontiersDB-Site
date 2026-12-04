/**
 * Log text -> the importer's result, with a build code and a /models link per
 * build. Shared by the /log_import page and the CLI (scripts/log-import.ts).
 */
import { logEvents, readLog } from './log';
import { readSession, type FoundBuild, type SessionResult } from './session';
import { buildIdIndex, type MountRegistry } from './tree';
import { tryEncode, type BuildCodec } from '../robot/build/code';
import { selectionQuery } from '../robot/build/params';
import type { BuildSelection } from '../robot/build/types';

export interface ImportOptions {
  registry: MountRegistry;
  codec: BuildCodec;
  displayNames?: (registryId: string) => readonly string[];
  /** Origin the links point at, e.g. `https://wrf-db.info` (no trailing /). */
  origin: string;
}

export interface ImportResult extends SessionResult {
  truncated: boolean;
}

export function importLog(text: string, options: ImportOptions): ImportResult {
  const { records, truncated } = readLog(text);
  const result = readSession(logEvents(records), {
    registry: options.registry,
    ids: buildIdIndex(options.registry),
    displayNames: options.displayNames,
  });
  if (truncated) {
    result.warnings.push(
      'the log ends mid-line (the game was writing it): its last line was skipped'
    );
  }
  if (records.length === 0)
    result.warnings.push('no log lines found: is this a WRFrontiers.log?');
  return { ...result, truncated };
}

/** `a=<code>` when the build has a code, else readable slot params (an
 * unreleased part has no code). */
function buildQuery(codec: BuildCodec, selection: BuildSelection): string {
  const code = tryEncode(codec, selection);
  return code ? `a=${code}` : selectionQuery(selection);
}

export function buildCode(codec: BuildCodec, build: FoundBuild): string | null {
  return tryEncode(codec, build.selection);
}

export function modelsLink(
  options: Pick<ImportOptions, 'codec' | 'origin'>,
  build: FoundBuild
): string {
  return `${options.origin}/models?${buildQuery(options.codec, build.selection)}`;
}

/** Compare link: before as A, after as B. Null when either has no code. */
export function compareLink(
  options: Pick<ImportOptions, 'codec' | 'origin'>,
  before: FoundBuild,
  after: FoundBuild
): string | null {
  const a = tryEncode(options.codec, before.selection);
  const b = tryEncode(options.codec, after.selection);
  if (!a || !b) return null;
  return `${options.origin}/models?a=${a}&b=${b}`;
}
