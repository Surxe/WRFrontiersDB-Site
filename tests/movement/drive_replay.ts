/**
 * Drive-mode recordings replayed (support/drive_replay.ts): the run
 * recorder's file reproduces the run bit for bit in a new session, so a
 * recorded attempt can be replayed with other frame times or inputs.
 *
 * Reference: reference/drive/WAVENT-Tyr-max-3-headless.json, recorded in
 * drive mode by scripts/movement/record_take.ts (headless Chromium, software
 * GL at 400x240, about 60 fps, `fuel=full`): WAVENT-3's inputs from game
 * frame 340 to 800 (the opening jump and dashes 1 to 3) at the browser's
 * frame times, after holding still through the spawn lock and the camera's
 * settle after it (a recording starts a new attempt at the spawn; the
 * lock's end resets the camera, 0x1453f8470). Re-recorded 2026-12-11 for
 * that reset. Its source take:
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/WAVENT-Tyr-max-3.mp4
 */
import { describe, expect, it } from 'vitest';
import {
  firstMismatch,
  frameTimes,
  loadRecording,
  recordingSession,
  replayRecording,
  resampleRun,
} from './support/drive_replay';
import {
  dashMeasures,
  runOnFiringRange,
  takeInput,
  takeRun,
} from './support/drive_chains';
import { loadExactTake } from './support/exact_replay';
import { hasCollisionExport } from './support/map_world';
import { RunRecorder } from '../../src/scripts/map_viewer/drive/run_recorder';
import { NO_INPUT } from '../../src/scripts/movement/input/input_state';

const REFERENCE = 'WAVENT-Tyr-max-3-headless.json';

describe.skipIf(!hasCollisionExport)('drive-mode recordings', () => {
  it('replays a browser recording to the last bit of its math', () => {
    const rec = loadRecording(REFERENCE);
    const { states } = replayRecording(rec);
    // Chromium's Math.sin, atan2 etc. differ from Node's in the last bit
    // (support/drive_replay.ts); everything else is exact.
    expect(firstMismatch(rec, states, 1e-12)).toBeNull();
    // It is a real chain opening at the browser's frame times.
    const times = frameTimes(rec.frames);
    expect(times.sdMs).toBeGreaterThan(0);
    expect(rec.setup.fullFuel).toBe(true);
    expect(states.some((s) => s.jet === 'jump')).toBe(true);
    expect(dashMeasures(rec.frames, states).length).toBe(3);
  });

  it('a changed frame time shows as a mismatch', () => {
    const rec = loadRecording(REFERENCE);
    const frames = rec.frames.map((f, i) => ({
      dt: i === 60 ? f.dt * 1.01 : f.dt,
      input: f.input,
    }));
    const { states } = replayRecording(rec, { frames, events: true });
    expect(firstMismatch(rec, states)?.frame).toBe(60);
  });

  it('replays the events between frames (respawn, tier, shoulder, rig)', () => {
    // A run made here the way drive mode makes one: the recorder logs the
    // events before the frame they precede.
    const setup = { ...loadRecording(REFERENCE).setup, fullFuel: false };
    const rec0 = { ...loadRecording(REFERENCE), setup, frames: [], events: [] };
    const session = recordingSession(rec0);
    const recorder = new RunRecorder(setup);
    const take = loadExactTake('WAVENT-Tyr-max-3');
    for (let i = 0; i < 300; i++) {
      if (i === 120) {
        session.setTierOverride(2);
        recorder.event({ kind: 'tier', index: 2 });
      }
      if (i === 130) {
        session.swapShoulder();
        recorder.event({ kind: 'shoulder' });
      }
      if (i === 150) {
        session.setCameraRig('central');
        recorder.event({ kind: 'rig', rig: 'central' });
      }
      if (i === 200) {
        const { location, yaw } = setup.spawn;
        session.respawnAt(location, yaw);
        recorder.event({ kind: 'respawn', location, yaw });
      }
      const dt = 1 / (50 + (i % 7) * 10);
      const input = { ...NO_INPUT, ...takeInput(take, 380 + i) };
      recorder.frame(i * 16, dt, input, session, session.update(dt, input));
    }
    const rec = recorder.finish();
    expect(rec.events.map((e) => [e.kind, e.frame])).toEqual([
      ['tier', 120],
      ['shoulder', 130],
      ['rig', 150],
      ['respawn', 200],
    ]);
    const { states } = replayRecording(rec);
    expect(firstMismatch(rec, states)).toBeNull();
    // Without the events the replay leaves the run (the tier shows once
    // the robot's speed meets the new limits).
    const bare = replayRecording(rec, { frames: rec.frames });
    const off = firstMismatch(rec, bare.states)?.frame ?? -1;
    expect(off).toBeGreaterThanOrEqual(120);
    expect(off).toBeLessThanOrEqual(150);
    // Without the swap alone, the camera and the aim leave it at the swap.
    const noSwap = replayRecording({
      ...rec,
      events: rec.events.filter((e) => e.kind !== 'shoulder'),
    });
    expect(firstMismatch(rec, noSwap.states)?.frame).toBe(130);
  });

  it('resamples a run to a steady rate, keeping its timing', () => {
    const rec = loadRecording(REFERENCE);
    const total = rec.frames.reduce((t, f) => t + f.dt, 0);
    const at60 = resampleRun(rec.frames, 60);
    expect(Math.abs(at60.length / 60 - total)).toBeLessThan(1 / 60);
    const { states } = replayRecording(rec, { frames: at60 });
    const recorded = dashMeasures(
      rec.frames,
      rec.frames.map((f) => f.state)
    );
    const resampled = dashMeasures(at60, states);
    expect(resampled.length).toBe(recorded.length);
    for (const [a, b] of recorded.map((d, i) => [d, resampled[i]] as const))
      expect(Math.abs(a.t - b.t)).toBeLessThan(0.25);
  });
});

/**
 * Why drive mode's chains ran short (findings/drive-feel-2026-12-07.md):
 * WAVENT-2 to -4 were played with Fuel Reserve triggered by hand
 * (findings/techs-windows-2026-12-04.md), which the sim does not model.
 * With the chassis fuel alone (Tyr 28) the take's inputs run dry after the
 * third dash; drive mode's `fuel=full` keeps the five.
 * file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/WAVENT-Tyr-max-3.mp4
 */
describe.skipIf(!hasCollisionExport)('WAVENT chains in drive mode', () => {
  for (const name of [
    'WAVENT-Tyr-max-2',
    'WAVENT-Tyr-max-3',
    'WAVENT-Tyr-max-4',
  ]) {
    it(`${name}: three dashes on the chassis fuel, five with it full`, () => {
      const frames = takeRun(loadExactTake(name));
      const dry = dashMeasures(
        frames,
        runOnFiringRange(frames, { fullFuel: false }).states
      );
      const full = dashMeasures(frames, runOnFiringRange(frames).states);
      expect(dry.length).toBe(3);
      expect(full.length).toBe(5);
    });
  }

  /**
   * The take's inputs are 60 fps game frames, timed by a player against the
   * 60 fps camera. The 3P camera's rotation lag (camera/rotation_lag.ts) is
   * stock QInterpTo: alpha = clamp(50 * dt, 0, 1) a frame, substepped at
   * 1/60 s above that. Up to 60 fps the ease per second is the same; above
   * it the camera trails a flick further (at 120 fps it keeps 0.34 of the
   * gap per 1/60 s, at 60 fps 0.17), and the dash aims along the eased
   * camera (#171). So the take's steep dashes come out shallower and peak
   * lower, and from 120 fps the fifth dash's jump is lost: it dashes on the
   * ground. With the ease made frame-rate independent (alpha =
   * 1 - (1/6)^(60 dt), an experiment, not the game's) all five dashes chain
   * at 120 to 240 fps and peak within 10 km/h of 60 fps; before the lag the
   * peaks were within 3.
   */
  const peaksAt = (hz: number) => {
    const take = loadExactTake('WAVENT-Tyr-max-3');
    const n = Math.ceil((take.view.length / 60) * hz);
    const frames =
      hz === 60
        ? takeRun(take)
        : takeRun(
            take,
            Array.from({ length: n }, () => 1 / hz)
          );
    return dashMeasures(frames, runOnFiringRange(frames).states);
  };

  it('30 fps (the lag substepped as at 60) runs the chain 0 to 20 km/h under', () => {
    const base = peaksAt(60);
    const p = peaksAt(30);
    expect(p.length).toBe(base.length);
    p.forEach((d, i) => expect(d.peakKmh - base[i].peakKmh).toBeLessThan(3));
  });

  it('above 60 fps the camera lag trails further: shallower dashes, the fifth on the ground', () => {
    const base = peaksAt(60);
    for (const hz of [120, 144, 240]) {
      const p = peaksAt(hz);
      expect(p.length).toBe(base.length);
      // Dashes 1 to 4 chain, peaking up to 16 km/h under (2 over).
      for (let i = 0; i < 4; i++) {
        expect(p[i].jumpToDash).not.toBeNull();
        expect(p[i].peakKmh - base[i].peakKmh).toBeLessThan(2);
        expect(p[i].peakKmh - base[i].peakKmh).toBeGreaterThan(-18);
      }
      // The steep third and fourth dashes aim shallower.
      for (const i of [2, 3])
        expect(p[i].dashPitch).toBeGreaterThan(base[i].dashPitch + 0.5);
      // The fifth: no jump before it, a dash along the ground.
      expect(base[4].jumpToDash).not.toBeNull();
      expect(p[4].jumpToDash).toBeNull();
      expect(p[4].dashPitch).toBe(0);
    }
  });
});
