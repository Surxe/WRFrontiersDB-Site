/**
 * Play a firing-range take's recorded inputs (tests/movement/reference/
 * techs/<take>.json: the mouse view and the overlay's keys per game frame)
 * through drive mode in headless Chromium, in real time, with drive mode's
 * run recorder on, and save the recording (movement/sim/drive_recording.ts).
 * Each browser frame gets the take's input at its time (game frame
 * floor(t * 60) from `--from`, the keys 2 frames after the overlay, as
 * tests/movement/support/exact_replay.ts), so the run has the browser's
 * frame times. It makes the drive recordings the replay tests check in.
 *
 *   npx tsx scripts/movement/record_take.ts --take WAVENT-Tyr-max-3 \
 *     --from 340 --to 640 --out tests/movement/reference/drive/x.json \
 *     [--url http://localhost:4321/] [--query fuel=full]
 *
 * It waits 5 s after drive mode loads before playing, so the first draws
 * (shader compiles, a multi-second stall in software GL) are over. The
 * recording starts a new attempt at the spawn, so it then holds the take's
 * first view with no keys through BP_Character's spawn lock (SpawnDuration,
 * movement/data/character.ts) and then SETTLE_MS more, before the take's
 * clock starts: the take's robot had spawned long before `--from`, and the
 * lock's end resets the camera (0x1453f8470: the spring starts at the
 * capsule's top and rises to its rest over about a second).
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  launchBrowser,
  startDevServer,
  type DevServer,
} from '../screenshots/harness';
import { parseSpawnDuration } from '../../src/scripts/movement/data/character';
import type { DriveHooks } from '../../src/scripts/map_viewer/drive/drive_mode';
import type { InputState } from '../../src/scripts/movement/input/input_state';

/** After the spawn lock: its camera reset's spring rise (about 1 s), with
 * margin, so the take starts on a settled camera. */
const SETTLE_MS = 2500;

declare global {
  interface Window {
    __wrfDrive?: DriveHooks;
    __takeDone?: boolean;
  }
}

const ROOT = path.resolve(import.meta.dirname, '../..');
const KEY_LAG = 2;

const { values } = parseArgs({
  options: {
    url: { type: 'string' },
    take: { type: 'string', default: 'WAVENT-Tyr-max-3' },
    from: { type: 'string', default: '0' },
    to: { type: 'string' },
    out: { type: 'string' },
    query: { type: 'string', default: '' },
  },
});

interface Take {
  view: [number, number][];
  keys: Record<string, [number, number][]>;
}

async function main(): Promise<void> {
  const take = JSON.parse(
    fs.readFileSync(
      path.join(ROOT, 'tests/movement/reference/techs', `${values.take}.json`),
      'utf-8'
    )
  ) as Take;
  const from = Number(values.from);
  const to = Number(values.to ?? take.view.length);
  const down = (k: string, f: number) =>
    (take.keys[k] ?? []).some(([a, b]) => f - KEY_LAG >= a && f - KEY_LAG <= b);
  const inputs: InputState[] = [];
  for (let f = from; f < to; f++) {
    const [p, y] = take.view[f];
    inputs.push({
      forward: +down('W', f) - +down('S', f),
      right: +down('D', f) - +down('A', f),
      viewYaw: 90 - y,
      viewPitch: p,
      jump: down('Space', f),
      dash: down('Shift', f),
    });
  }

  const lockSeconds = parseSpawnDuration(
    JSON.parse(
      fs.readFileSync(
        path.join(ROOT, 'WRFrontiersDB-Data/current/Objects/Character.json'),
        'utf-8'
      )
    ) as Record<string, unknown>
  );

  let server: DevServer | null = null;
  const base = values.url ?? (server = await startDevServer(ROOT)).url;
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({
      // Small: software GL draws it faster, so the run has more frames.
      viewport: { width: 400, height: 240 },
    });
    // tsx keeps function names with a __name helper the page lacks.
    await page.addInitScript('window.__name = (f) => f');
    page.on('pageerror', (err) => process.stderr.write(`${err.message}\n`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') process.stderr.write(`${msg.text()}\n`);
    });
    const url = new URL(
      `maps?map=FiringRange&foliage=0&drive=1&chassis=Tyr&torso=Pursuer&spawn=1${values.query ? `&${values.query}` : ''}`,
      base
    ).href;
    process.stdout.write(`Opening ${url}\n`);
    await page.goto(url);
    await page.waitForFunction(
      () => {
        const r = window.__wrfDrive?.report();
        return r != null && (r.build != null || r.error != null);
      },
      null,
      { timeout: 15 * 60_000, polling: 500 }
    );
    process.stdout.write('Drive mode loaded; playing the take\n');
    await page.waitForTimeout(5000);
    await page.evaluate(
      ({ inputs, lockMs }) => {
        const drive = window.__wrfDrive!;
        const idle = {
          ...inputs[0],
          forward: 0,
          right: 0,
          jump: false,
          dash: false,
        };
        drive.script(idle);
        drive.record(true, false);
        let t0: number | null = null;
        const step = (now: number): void => {
          // The spawn lock first (no keys), then the take from its frame 0.
          t0 ??= now + lockMs;
          if (now < t0) {
            drive.script(idle);
            requestAnimationFrame(step);
            return;
          }
          const f = Math.floor(((now - t0) * 60) / 1000);
          if (f >= inputs.length) {
            window.__takeDone = true;
            return;
          }
          drive.script(inputs[f]);
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      },
      // Past the lock and the camera's settle after it.
      { inputs, lockMs: lockSeconds * 1000 + SETTLE_MS }
    );
    await page.waitForFunction(() => window.__takeDone === true, null, {
      timeout: 10 * 60_000,
      polling: 200,
    });
    const run = await page.evaluate(() => {
      const drive = window.__wrfDrive!;
      const rec = drive.record(false, false);
      drive.script(null);
      return rec;
    });
    if (!run) throw new Error('no recording');
    const out =
      values.out ?? path.join(ROOT, `drive-${values.take}-${from}-${to}.json`);
    fs.writeFileSync(out, JSON.stringify(run));
    process.stdout.write(
      `${run.frames.length} frames, ${run.events.length} events -> ${out}\n`
    );
  } finally {
    await browser.close();
    server?.stop();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
