/**
 * Exact replays of the three no-target wave dash chains (2026-12-04): Tyr
 * legs, Pursuer torso, from the "Firing Range" player start on the real map,
 * with the recorded mouse and keys fed one game frame at a time
 * (support/exact_replay.ts; findings/techs-linux-2026-12-04.md, section 4).
 * Nothing is tuned to these takes. Differences are the simulator's.
 *
 * Recordings (D31; on Windows file:///C:/os-shared/... in place of
 * file:///mnt/os-shared/...):
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/WAVENT-Tyr-max-2.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/WAVENT-Tyr-max-3.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-04/WAVENT-Tyr-max-4.mp4
 * Mouse log: recordings/firing-range/2026-12-04/reads/mouse-2026-12-04.csv.
 *
 * Each take: a free jump, W, a jump and five dashes down, each landing
 * followed by a jump. The last dash's segment ends against the end wall
 * (Ethan), so it is left out of the peaks.
 */
import { describe, expect, it } from 'vitest';
import {
  ASSUMED,
  cameraDrift,
  dashHeadings,
  dashPeaks,
  loadExactTake,
  readoutError,
  replay,
  type ExactTake,
  type ReplayResult,
} from './support/exact_replay';

const TAKES = ['WAVENT-Tyr-max-2', 'WAVENT-Tyr-max-3', 'WAVENT-Tyr-max-4'];
/**
 * Takes whose replay misses a lane-lip launch the game's robot had
 * (findings/lane-lip-2026-12-07.md). The lane has a 10 cm lip at every 100 m
 * mark (SM_GridCube24 to 36, the white bar under each marker's text). A
 * robot that jumps just before one meets its edge in the air, cannot land
 * while the Jump Jet holds WalkingModeBlockers, and the plain falling slide
 * launches it (about +10 m/s up), in the game's code as in the sim
 * (findings/lane-step-2026-12-07.md). Tyr's jump has no start impulse
 * (JetpackStartVerticalImpulse 0): it climbs on thrust alone.
 *
 * WAVENT-4's third jump (frame 657): the recorded crosshair range climbs
 * 23 m by frame 705, as the launched sim does (24 to 28); a robot that is
 * not launched climbs 6 to 8. The replay's capsule is already touching the
 * 200 m lip when it jumps (0.25 m past the last position that still
 * launches), so it steps up and is not launched; dashes 3 and 4 then start
 * 9.5 m too low. Its path is 1.24 m further along than without rotation lag
 * from dash 1 on (about +2 km/h after the landing at 510). The aim's camera
 * is not the cause: the trace reads the eased camera of this frame, as
 * ported (stock CalcCamera -> Camera3P's stock GetCameraView,
 * findings/aim-camera-rotation-2026-12-07.md); an aim on the control
 * rotation would launch here but worsens WAVENT-2 and -3. The lip is a
 * yes/no event a quarter metre wide here, so the peak and heading checks are
 * expected to fail until the replay's path is that close: when they pass,
 * make them `it` again.
 */
const LIP_CLIPPED = new Set(['WAVENT-Tyr-max-4']);
const unlessLip = (name: string) => (LIP_CLIPPED.has(name) ? it.fails : it);
const cache = new Map<string, { take: ExactTake; run: ReplayResult }>();
function get(name: string) {
  if (!cache.has(name)) {
    const take = loadExactTake(name);
    cache.set(name, { take, run: replay(take) });
  }
  return cache.get(name)!;
}

/** Readouts without OCR misreads: a value more than 25 km/h off the median
 * of the 9 around it (e.g. "6" or "66" among 90s; the readout holds each
 * value for two reads) is dropped. */
function readouts(take: ExactTake): [number, number][] {
  const r = take.readout;
  return r.filter(([, v], i) => {
    const near = r
      .slice(Math.max(0, i - 4), i + 5)
      .map(([, x]) => x)
      .sort((x, y) => x - y);
    return Math.abs(v - near[near.length >> 1]) <= 25;
  });
}

function rms(take: ExactTake, run: ReplayResult, from: number, to: number) {
  const e = readouts(take)
    .filter(([f]) => f >= from && f < to)
    .map(([f, v]) => readoutError(run.kmh, f, v));
  return Math.sqrt(e.reduce((a, x) => a + x * x, 0) / e.length);
}

describe.each(TAKES)('%s, exact inputs', (name) => {
  it('starts as a new robot (gravity scale 1.2 until the free jump ends)', () => {
    expect(get(name).run.gravityAtStart).toBe(Math.fround(1.2));
  });

  it('chains every jump the keys ask for', () => {
    const { take, run } = get(name);
    expect(run.jumps.length).toBe(take.keys.Space.length);
  });

  it('dashes within a frame of the HUD', () => {
    const { take, run } = get(name);
    expect(run.dashes.length).toBe(take.dashes.length);
    run.dashes.forEach((f, i) =>
      expect(Math.abs(f - take.dashes[i])).toBeLessThanOrEqual(1)
    );
  });

  it('accelerates as recorded before the first dash (readout rms < 1 km/h)', () => {
    const { take, run } = get(name);
    expect(rms(take, run, 0, take.dashes[0])).toBeLessThan(1);
  });

  unlessLip(name)('peaks within 20 km/h of each recorded dash peak', () => {
    const { take, run } = get(name);
    for (const [seen, sim] of dashPeaks(take, run.kmh).slice(0, -1))
      expect(Math.abs(sim - seen)).toBeLessThan(20);
  });

  // The target: the replay as the game. Fails today (peaks off by up to 18
  // km/h, readout rms 4 to 6 over the chain). The aim is the dash frame's own
  // (settled, findings/techs-linux-2026-12-04.md section 5), so what decides
  // each mid-flick dash is its game frame (the overlay's Shift + 2 is one
  // after the HUD's blank in 9 of 15) and the focus ring's edge: one frame is
  // about 5 degrees of pitch and up to 30 km/h. When this passes, make it an
  // `it`.
  it.fails(
    'matches the game: every peak within 3 km/h, readout rms < 3 km/h',
    () => {
      const { take, run } = get(name);
      for (const [seen, sim] of dashPeaks(take, run.kmh).slice(0, -1))
        expect(Math.abs(sim - seen)).toBeLessThan(3);
      expect(
        rms(take, run, 0, take.dashes[take.dashes.length - 1])
      ).toBeLessThan(3);
    }
  );
});

// Where the dashes go, not only how fast: the camera's track on the floor's
// 10 m grid in each video (cameraGrid) against the sim's camera. With
// nothing focused the game aims each dash at the crosshair's floor hit seen
// from the capsule, 7 to 33 degrees right of the crosshair at these
// pitches; the recorded paths follow that, not the crosshair
// (findings/dash-camera-2026-12-07.md). Speed peaks barely depend on it.
describe.each(TAKES)('%s, where the dashes go', (name) => {
  it('drifts sideways as recorded (camera rms < 10 m over the chain)', () => {
    const { take, run } = get(name);
    const d = cameraDrift(take, run);
    expect(d.lateral.length).toBeGreaterThan(300);
    expect(d.rms).toBeLessThan(10);
  });

  unlessLip(name)(
    'heads as recorded after each tracked dash (within 3 degrees)',
    () => {
      const { take, run } = get(name);
      const h = dashHeadings(take, run);
      expect(h.length).toBeGreaterThan(1);
      for (const { game, sim } of h)
        expect(Math.abs(sim - game)).toBeLessThan(3);
    }
  );
});

describe('exact replays: a dash along the crosshair is not the game', () => {
  // WAVENT-2's dashes are shallower and its first two focused: it does not
  // tell the two apart (rms 5.4 m).
  it.each(['WAVENT-Tyr-max-3', 'WAVENT-Tyr-max-4'])(
    '%s: the camera ends up over 25 m rms off the recorded path',
    (name) => {
      const take = get(name).take;
      expect(
        cameraDrift(take, replay(take, { aimAlongView: true })).rms
      ).toBeGreaterThan(25);
    }
  );
});

describe('exact replays: what is not the recording', () => {
  it('is listed', () => {
    expect(ASSUMED.length).toBeGreaterThan(0);
  });
});
