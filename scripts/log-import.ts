#!/usr/bin/env node

/**
 * Read a WRFrontiers.log and print the builds it holds, each with a /models
 * link (the CLI twin of the /log_import page).
 *
 *   npm run log-import -- <path/to/WRFrontiers.log> [--json] [--origin URL]
 *
 * The log is only read. It holds account ids and player names: the output
 * holds only game data (module and material ids, times, links).
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { BuildCodec } from '../src/scripts/robot/build/code';
import {
  buildCode,
  compareLink,
  importLog,
  modelsLink,
  type ImportOptions,
} from '../src/scripts/log_import/export';
import { iso, type FoundBuild } from '../src/scripts/log_import/session';
import type { MountRegistry } from '../src/scripts/log_import/tree';

/** Write a line to stdout (the output; console is for diagnostics here). */
const out = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const data = path.join(root, 'WRFrontiersDB-Data');

function usage(message?: string): never {
  if (message) console.error(message);
  console.error(
    'usage: npm run log-import -- <WRFrontiers.log> [--json] [--origin URL]'
  );
  process.exit(2);
}

const args = process.argv.slice(2);
const json = args.includes('--json');
const originAt = args.indexOf('--origin');
const origin = originAt >= 0 ? args[originAt + 1] : 'https://wrf-db.info';
const logPath = args.find(
  (a, i) => !a.startsWith('--') && (originAt < 0 || i !== originAt + 1)
);
if (!logPath) usage();
if (!fs.existsSync(logPath)) usage(`not found: ${logPath}`);

const registry = JSON.parse(
  fs.readFileSync(path.join(data, 'index', 'build_codes.json'), 'utf8')
) as MountRegistry & ConstructorParameters<typeof BuildCodec>[0];
const modules = JSON.parse(
  fs.readFileSync(path.join(data, 'current', 'Objects', 'Module.json'), 'utf8')
) as Record<string, { name?: { en?: string } }>;

const options: ImportOptions = {
  registry,
  codec: new BuildCodec(registry),
  displayNames: (id) => (modules[id]?.name?.en ? [modules[id].name!.en!] : []),
  origin: origin.replace(/\/$/, ''),
};
const result = importLog(fs.readFileSync(logPath, 'utf8'), options);

const withLinks = (b: FoundBuild | null) =>
  b && {
    ...b,
    time: iso(b.time),
    code: buildCode(options.codec, b),
    link: modelsLink(options, b),
  };

if (json) {
  out(
    JSON.stringify(
      {
        schema: 1,
        sessionStart:
          result.sessionStart === null ? null : iso(result.sessionStart),
        truncated: result.truncated,
        last: result.last && {
          state: result.last.state,
          open: result.last.closed === null,
          build: withLinks(result.last.build),
        },
        hangar: {
          complete: result.hangar.complete,
          bots: result.hangar.bots.map(withLinks),
          otherSeen: result.hangar.otherSeen.map(withLinks),
        },
        edits: result.edits.map((v) => ({
          opened: iso(v.opened),
          closed: v.closed === null ? null : iso(v.closed),
          state: v.state,
          saveAttempts: v.saveAttempts,
          saveErrors: v.saveErrors,
          before: withLinks(v.before),
          after: withLinks(v.after),
          compare:
            v.before && v.after
              ? compareLink(options, v.before, v.after)
              : null,
        })),
        warnings: result.warnings,
      },
      null,
      2
    )
  );
  process.exit(0);
}

const short = (id: string) => modules[id]?.name?.en ?? id;
const line = (b: FoundBuild) =>
  `${b.selection.chassis ? short(b.selection.chassis) : '?'} / ${b.selection.torso ? short(b.selection.torso) : '?'}  ${modelsLink(options, b)}${b.alternatives ? `  (${b.alternatives} other layout(s))` : ''}`;

if (result.last) {
  const l = result.last;
  out(
    `Last opened  [${l.state}${l.closed === null ? ', editor still open' : ''}]  ${iso(l.opened)}`
  );
  out(`  ${l.build ? line(l.build) : '(no build: see warnings)'}`);
} else out('Last opened: no editor visit in this log');
out(
  `Hangar  ${result.hangar.bots.length} bot(s)${result.hangar.complete ? '' : ' (incomplete)'}`
);
for (const b of result.hangar.bots) out(`  ${line(b)}`);
for (const b of result.hangar.otherSeen) out(`  other: ${line(b)}`);
out(`Edits  ${result.edits.length} visit(s)`);
for (const v of result.edits) {
  const cmp =
    v.before && v.after ? compareLink(options, v.before, v.after) : null;
  const changed = v.state !== 'unchanged';
  out(
    `  ${iso(v.opened)} ${v.state}${v.saveErrors ? ` (${v.saveErrors} save errors)` : ''}  ${v.after ? line(v.after) : '-'}${changed && cmp ? `\n      compare: ${cmp}` : ''}`
  );
}
for (const w of result.warnings) out(`! ${w}`);
