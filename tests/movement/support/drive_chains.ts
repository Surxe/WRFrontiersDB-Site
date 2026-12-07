/**
 * Wave chains as runs: a firing-range take's inputs as drive-mode frames
 * (at 60 fps or at any frame times), and the per-dash measures that compare
 * a drive-mode run with the game's chains (WAVENT-2 to -4): the view at the
 * dash, the timing from landing to jump to dash, the dash's pitch, the peak
 * 3D speed after it.
 */
import { size, type Vec3 } from '../../../src/scripts/movement/math/vec';
import {
  NO_INPUT,
  type InputState,
} from '../../../src/scripts/movement/input/input_state';
import type { MovementSession } from '../../../src/scripts/movement/session';
import {
  captureState,
  type DriveRecording,
  type RecordedState,
} from '../../../src/scripts/movement/sim/drive_recording';
import { KEY_LAG, type ExactTake } from './exact_replay';
import type { ReplayFrame } from './drive_replay';
import { driveSession } from './drive_session';
import { firingRangeStart } from './map_world';

/** The take's input at game frame `f` (the keys KEY_LAG frames after the
 * overlay, as the exact replays). */
export function takeInput(take: ExactTake, f: number): InputState {
  const g = Math.max(0, Math.min(f, take.view.length - 1));
  const [p, y] = take.view[g];
  const down = (k: string) =>
    (take.keys[k] ?? []).some(([a, b]) => f - KEY_LAG >= a && f - KEY_LAG <= b);
  return {
    forward: +down('W') - +down('S'),
    right: +down('D') - +down('A'),
    viewYaw: 90 - y,
    viewPitch: p,
    jump: down('Space'),
    dash: down('Shift'),
  };
}

/**
 * The take's inputs as frames of the given lengths (default: one per game
 * frame at 1/60 s). A frame takes the input of the game frame under way at
 * its end (floor(t * 60), t its end time), so the take keeps its timing in
 * seconds whatever the frame rate.
 */
export function takeRun(
  take: ExactTake,
  dts?: readonly number[]
): ReplayFrame[] {
  if (!dts) {
    return take.view.map((_, f) => ({ dt: 1 / 60, input: takeInput(take, f) }));
  }
  const out: ReplayFrame[] = [];
  let t = 0;
  for (const dt of dts) {
    t += dt;
    const f = Math.min(take.view.length - 1, Math.floor(t * 60 + 1e-9) - 1);
    out.push({ dt, input: takeInput(take, Math.max(0, f)) });
    if (f >= take.view.length - 1) break;
  }
  return out;
}

/** A run's frame lengths, repeated to cover `seconds` (zero-length frames
 * left out). */
export function frameTimesFor(rec: DriveRecording, seconds: number): number[] {
  const dts = rec.frames.map((f) => f.dt).filter((d) => d > 0);
  if (dts.length === 0) throw new Error('no frame times');
  const out: number[] = [];
  let t = 0;
  for (let i = 0; t < seconds; i++) {
    const d = dts[i % dts.length];
    out.push(d);
    t += d;
  }
  return out;
}

export interface DashMeasure {
  /** Dash number in the run, 1-based. */
  dash: number;
  /** Frame index and time (s) the dash went active. */
  frame: number;
  t: number;
  /** The view at that frame, degrees. */
  viewPitch: number;
  viewYaw: number;
  /** The dash's direction: pitch, and yaw right of the view (degrees). */
  dashPitch: number;
  dashYawOffView: number;
  /** Landing to jump and jump to dash: frames and seconds (null: no
   * landing or jump since the last dash). */
  landToJump: { frames: number; s: number } | null;
  jumpToDash: { frames: number; s: number } | null;
  /** 3D speed at the dash, and the peak before the next dash, km/h. */
  kmhAtDash: number;
  peakKmh: number;
  /** Seconds from the dash to the peak. */
  peakAfter: number;
}

const deg = (r: number) => (r * 180) / Math.PI;
const kmh = (v: Vec3) => size(v) * 0.036;
const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

/** Per-dash measures of a run (its frames' times and inputs, and the state
 * after each). */
export function dashMeasures(
  frames: readonly ReplayFrame[],
  states: readonly RecordedState[]
): DashMeasure[] {
  const times: number[] = [];
  let t = 0;
  for (const f of frames) times.push((t += f.dt));
  const starts: number[] = [];
  const jumps: number[] = [];
  const landings: number[] = [];
  for (let i = 1; i < states.length; i++) {
    const a = states[i - 1];
    const b = states[i];
    if (b.dash === 'active' && a.dash !== 'active') starts.push(i);
    if (b.jet === 'jump' && a.jet !== 'jump') jumps.push(i);
    if (a.mode === 'falling' && b.mode === 'walking') landings.push(i);
  }
  return starts.map((i, n) => {
    const prev = n > 0 ? starts[n - 1] : -1;
    const next = starts[n + 1] ?? states.length;
    const jump = jumps.filter((j) => j > prev && j <= i).pop();
    const land =
      jump === undefined
        ? undefined
        : landings.filter((l) => l > prev && l <= jump).pop();
    const span = (a: number | undefined, b: number | undefined) =>
      a === undefined || b === undefined
        ? null
        : { frames: b - a, s: times[b] - times[a] };
    const input = frames[i].input;
    const d = states[i].dashDirection;
    let peak = 0;
    let peakAt = i;
    for (let k = i; k < next; k++) {
      const v = kmh(states[k].velocity);
      if (v > peak) {
        peak = v;
        peakAt = k;
      }
    }
    return {
      dash: n + 1,
      frame: i,
      t: times[i],
      viewPitch: input.viewPitch,
      viewYaw: input.viewYaw,
      dashPitch: deg(Math.atan2(d.z, Math.hypot(d.x, d.y))),
      dashYawOffView: wrap(deg(Math.atan2(d.y, d.x)) - input.viewYaw),
      landToJump: span(land, jump),
      jumpToDash: span(jump, i),
      kmhAtDash: kmh(states[i].velocity),
      peakKmh: peak,
      peakAfter: times[peakAt] - times[i],
    };
  });
}

export interface TakeRunOptions {
  /** Keep the fuel full every frame, as the exact replays (default true). */
  fullFuel?: boolean;
}

/**
 * Run frames through the exact replays' session (Tyr, the Pursuer's
 * shoulder camera, the Firing Range's spawn 1, settled 180 frames at 1/60 s
 * looking as the first frame), with nothing focused: drive mode's aim.
 */
export function runOnFiringRange(
  frames: readonly ReplayFrame[],
  options: TakeRunOptions = {}
): { session: MovementSession; states: RecordedState[] } {
  const { world, spawn, yaw } = firingRangeStart();
  const s = driveSession({
    world,
    chassisId: 'BP_Module_Tyr_Chassis.0',
    torsoId: 'BP_Module_Pursuer_Torso.0',
    spawn,
    spawnYaw: yaw,
    mapId: 'FiringRange',
    cameraRig: 'side',
  });
  const full = options.fullFuel ?? true;
  const first = frames[0]?.input ?? NO_INPUT;
  for (let i = 0; i < 180; i++) {
    s.robot.fuel.value = s.robot.fuel.maxValue;
    s.update(1 / 60, {
      ...NO_INPUT,
      viewYaw: first.viewYaw,
      viewPitch: first.viewPitch,
    });
  }
  const states: RecordedState[] = [];
  for (const { dt, input } of frames) {
    if (full) s.robot.fuel.value = s.robot.fuel.maxValue;
    states.push(captureState(s, s.update(dt, input)));
  }
  return { session: s, states };
}
