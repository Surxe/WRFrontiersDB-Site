/**
 * Replays of drive-mode recordings (src/scripts/movement/sim/drive_recording.ts,
 * written by map_viewer/drive/run_recorder.ts): the session drive mode built
 * for the run, rebuilt from the recording's setup, then fed the recorded
 * frames one by one, with the events (respawn, tier, rig) between them.
 *
 * With the recorded frame times and inputs the replay reproduces the run
 * bit for bit (`firstMismatch` finds where it does not) when it runs on the
 * engine that recorded it. Across engines it is exact to the last bit of
 * the transcendental functions: Chromium 153's V8 and Node 22's differ in
 * the last bit of Math.sin, cos, atan2, exp, pow and the like on 3 to 18 %
 * of arguments (sqrt and hypot agree), so a browser recording replays in
 * Node to float noise, which `firstMismatch`'s tolerance admits. The options swap
 * the frame times or the inputs, to tell "played differently" from "the sim
 * differs": `resampleRun` replays the same inputs at another frame rate.
 */
import fs from 'fs';
import path from 'path';
import { parseSpawnDuration } from '../../../src/scripts/movement/data/character';
import type { ExactCollisionWorld } from '../../../src/scripts/movement/collision/exact/world';
import type { InputState } from '../../../src/scripts/movement/input/input_state';
import type { MovementSession } from '../../../src/scripts/movement/session';
import {
  captureState,
  checkRecording,
  type DriveRecording,
  type RecordedFrame,
  type RecordedState,
} from '../../../src/scripts/movement/sim/drive_recording';
import { driveSession } from './drive_session';
import { loadMap, MAPS } from './map_world';
import { readTable } from './rules_fixture';

/** The recordings checked in for the tests. */
export const DRIVE_REFERENCE = path.join(__dirname, '..', 'reference', 'drive');

export function loadRecording(file: string): DriveRecording {
  const full = path.isAbsolute(file) ? file : path.join(DRIVE_REFERENCE, file);
  return checkRecording(JSON.parse(fs.readFileSync(full, 'utf-8')));
}

const worlds = new Map<string, ExactCollisionWorld>();

/** The map's collision as the recording loaded it (cached per parts). */
export function recordingWorld(rec: DriveRecording): ExactCollisionWorld {
  const { mapId, mode, lighting } = rec.setup;
  const key = `${mapId}|${mode}|${lighting}`;
  let world = worlds.get(key);
  if (!world) {
    const map = MAPS.find((m) => m.id === mapId);
    if (!map) throw new Error(`${mapId}: not in Objects/Map.json`);
    world = loadMap(map, mode, lighting).world;
    worlds.set(key, world);
  }
  return world;
}

/** The session drive mode built when the recording started (with
 * BP_Character's spawn lock, as drive mode passes it: a recording starts a
 * new attempt at the spawn). */
export function recordingSession(rec: DriveRecording): MovementSession {
  const s = rec.setup;
  return driveSession({
    world: recordingWorld(rec),
    chassisId: s.chassisId,
    level: s.level,
    spawn: s.spawn.location,
    spawnYaw: s.spawn.yaw,
    mapId: s.mapId,
    torsoId: s.torsoId ?? undefined,
    cameraRig: s.cameraRig,
    spawnDuration: parseSpawnDuration(readTable('Character')),
    tierOverride: s.tierOverride,
    stepSeconds: s.hz === null ? null : 1 / s.hz,
    capsule: s.capsule,
    meshPose: s.meshPose,
  });
}

/** One frame to replay: its time and input. */
export interface ReplayFrame {
  dt: number;
  input: InputState;
}

export interface DriveReplayOptions {
  /** Replay these frames instead of the recorded ones (the events are then
   * left out unless `events` is true: their frame indexes are the
   * recording's). */
  frames?: ReplayFrame[];
  events?: boolean;
  /** Called after each frame's update. */
  onFrame?(session: MovementSession, index: number): void;
}

export interface DriveReplay {
  session: MovementSession;
  states: RecordedState[];
}

export function replayRecording(
  rec: DriveRecording,
  options: DriveReplayOptions = {}
): DriveReplay {
  const session = recordingSession(rec);
  const frames: readonly ReplayFrame[] = options.frames ?? rec.frames;
  const events =
    options.frames === undefined || options.events ? rec.events : [];
  const states: RecordedState[] = [];
  let e = 0;
  for (let i = 0; i < frames.length; i++) {
    for (; e < events.length && events[e].frame <= i; e++) {
      const ev = events[e];
      if (ev.kind === 'respawn') session.respawnAt(ev.location, ev.yaw);
      else if (ev.kind === 'tier') session.setTierOverride(ev.index);
      else if (ev.kind === 'shoulder') session.swapShoulder();
      else session.setCameraRig(ev.rig);
    }
    const { dt, input } = frames[i];
    if (rec.setup.fullFuel)
      session.robot.fuel.value = session.robot.fuel.maxValue;
    const stats = session.update(dt, input);
    states.push(captureState(session, stats));
    options.onFrame?.(session, i);
  }
  return { session, states };
}

/** Where two values first differ, as a path (`location.x`), or null.
 * Numbers within `tol` of each other, relative (to at least 1), agree. */
function differs(a: unknown, b: unknown, tol: number, at = ''): string | null {
  if (Object.is(a, b)) return null;
  if (typeof a === 'number' && typeof b === 'number')
    return Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b))
      ? null
      : at || '(value)';
  if (
    a === null ||
    b === null ||
    typeof a !== 'object' ||
    typeof b !== 'object'
  )
    return at || '(value)';
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const d = differs(
      (a as Record<string, unknown>)[k],
      (b as Record<string, unknown>)[k],
      tol,
      at ? `${at}.${k}` : k
    );
    if (d) return d;
  }
  return null;
}

export interface Mismatch {
  frame: number;
  field: string;
  recorded: RecordedState;
  replayed: RecordedState;
}

/** The first frame whose replayed state is not the recorded one, or null
 * when every frame matches: exact (float64) by default, else numbers within
 * `tol`, relative. */
export function firstMismatch(
  rec: DriveRecording,
  states: readonly RecordedState[],
  tol = 0
): Mismatch | null {
  if (states.length !== rec.frames.length)
    throw new Error(
      `${states.length} replayed frames for ${rec.frames.length} recorded`
    );
  for (let i = 0; i < states.length; i++) {
    const field = differs(rec.frames[i].state, states[i], tol);
    if (field)
      return {
        frame: i,
        field,
        recorded: rec.frames[i].state,
        replayed: states[i],
      };
  }
  return null;
}

/**
 * The run's inputs at a steady `hz`: each new frame takes the input of the
 * recorded frame under way at its end time (a key held then is held; the
 * view is the one the recorded frame got). Recorded frames of zero length
 * (a resume from rest) are skipped. Events are left out.
 */
export function resampleRun(
  frames: readonly RecordedFrame[],
  hz: number
): ReplayFrame[] {
  const ends: number[] = [];
  let t = 0;
  for (const f of frames) ends.push((t += f.dt));
  const out: ReplayFrame[] = [];
  let i = 0;
  for (let k = 1; k / hz <= t + 1e-9; k++) {
    const end = k / hz;
    while (i < frames.length - 1 && ends[i] < end - 1e-9) i++;
    out.push({ dt: 1 / hz, input: { ...frames[i].input } });
  }
  return out;
}

/** Frame-time statistics of a run, ms (zero-length frames left out). */
export function frameTimes(frames: readonly { dt: number }[]) {
  const ms = frames
    .map((f) => f.dt * 1000)
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  const q = (p: number) =>
    ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
  const mean = ms.reduce((a, b) => a + b, 0) / Math.max(1, ms.length);
  const sd = Math.sqrt(
    ms.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, ms.length)
  );
  return {
    frames: ms.length,
    fps: 1000 / mean,
    meanMs: mean,
    sdMs: sd,
    p5Ms: q(0.05),
    medianMs: q(0.5),
    p95Ms: q(0.95),
    maxMs: ms[ms.length - 1] ?? 0,
  };
}
