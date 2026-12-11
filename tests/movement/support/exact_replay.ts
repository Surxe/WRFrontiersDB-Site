/**
 * Exact replays of firing-range takes (2026-12-04): the recorded inputs fed
 * to the simulator one game frame at a time, on the real Firing Range, from
 * the real spawn. What is not the recording's is listed in `ASSUMED`.
 *
 * Inputs per game frame (reference/techs/<take>.json, built by
 * findings/tools/py/fr_exact_take.py):
 * - view: the raw mouse log (Windows raw input) integrated at the measured
 *   0.07355 deg per count, synced to the game's on-screen clock and frame
 *   counter (fr_mouse_view.py); it matches the floor-grid view track to
 *   0.1 deg in yaw and 0.6 deg in pitch (rms);
 * - keys: the on-screen key overlay, read per video frame (one video frame
 *   per game frame: the game's frame counter steps by one);
 * - readouts (km/h) and the HUD's dash frames, per game frame, to compare;
 * - cameraGrid: where the camera went, from the floor's 10 m grid in the
 *   video (fr_grid_position.py with the take's view, fr_exact_grid.py), to
 *   compare where the dashes go.
 *
 * Start: drive mode's spawn 1, the player start labelled "Firing Range" in
 * Maps/FiringRange.json (-39200, -33800, 6792, yaw 90 = east on the map, in
 * front of the lane's 0 m mark), a new robot (gravity scale 1.2 until its
 * first Jump ends).
 *
 * Generalised 2026-12-08 for the ramp jumps and the match takes
 * (findings/match-maneuvre-windows-2026-12-08.md): `ReplayOptions.robot`
 * (chassis and torso), `start` (any map's collision, a spawn pin or a fitted
 * start, with a start velocity), `targets` (what may be focused) and the
 * overlay's E key (the Repulsor). The defaults are the 2026-12-04 replays'.
 */
import fs from 'fs';
import path from 'path';
import { NO_INPUT } from '../../../src/scripts/movement/input/input_state';
import {
  viewForward,
  type CameraPlacement,
} from '../../../src/scripts/movement/camera/spring_arm';
import {
  addScaled,
  cross,
  dot,
  safeNormal,
  size,
  sub,
  vec,
  type Vec3,
} from '../../../src/scripts/movement/math/vec';
import type { MovementSession } from '../../../src/scripts/movement/session';
import { driveSession } from './drive_session';
import { aimWorldWithout, firingRangeStart, MAPS } from './map_world';

export interface ExactTake {
  take: string;
  counter0: number;
  sync: { D: number; K: number; rms_yaw: number; rms_pitch: number };
  /** [pitch, yaw] per game frame; yaw in fr_view_track's convention
   * (grows to the left; UE yaw = 90 - yaw). */
  view: [number, number][];
  /** Overlay key runs, game frames (inclusive). */
  keys: Record<string, [number, number][]>;
  /** [game frame, km/h] of the speed readout. */
  readout: [number, number][];
  /** [game frame, m] of the crosshair range readout. */
  range: [number, number][];
  /** The HUD's blank dash icon, game frames. */
  dashes: number[];
  /** [game frame, A, B] m: the camera on the floor grid where it was
   * tracked (both grid directions found). A is forward at the tracker's yaw
   * 0 (UE +Y), B its right (UE -X). The origin is arbitrary: compare
   * displacements. */
  cameraGrid?: [number, number, number][];
}

export const loadExactTake = (name: string): ExactTake =>
  JSON.parse(
    fs.readFileSync(
      path.join(__dirname, '..', 'reference', 'techs', `${name}.json`),
      'utf-8'
    )
  ) as ExactTake;

/** The overlay lights about 2 frames before the game reacts
 * (findings/wave-dash-2026-12-02.md). */
export const KEY_LAG = 2;
/**
 * The HUD's speed readout is a sample-and-hold: it refreshes every 6 game
 * frames (0.1 s) and shows the speed of the refresh frame itself (within a
 * frame, against the simulator with KEY_LAG), so between refreshes it is 0 to
 * 5 frames stale (2.5 on average). Read on every frame of WAVENT-2 to -4's
 * openings (findings/techs-linux-2026-12-04.md section 6). Compare a reading
 * at frame f with the simulated speeds over f-5..f, never with f alone or a
 * fixed lag.
 */
export const READOUT_REFRESH_FRAMES = 6;

/** How far a readout `v` at frame `f` is outside the simulated speeds the
 * readout could be showing (frames f-5..f, one more for the refresh's own
 * jitter): 0 inside, else the signed distance (km/h). */
export function readoutError(kmh: number[], f: number, v: number): number {
  const w = kmh.slice(Math.max(0, f - READOUT_REFRESH_FRAMES), f + 1);
  const lo = Math.min(...w);
  const hi = Math.max(...w);
  return v < lo ? v - lo : v > hi ? v - hi : 0;
}

/** Readouts without OCR misreads: a value more than 25 km/h off the median
 * of the 9 around it (e.g. "6" or "66" among 90s; the readout holds each
 * value for two reads) is dropped. */
export function cleanReadouts(take: ExactTake): [number, number][] {
  const r = take.readout;
  return r.filter(([, v], i) => {
    const near = r
      .slice(Math.max(0, i - 4), i + 5)
      .map(([, x]) => x)
      .sort((x, y) => x - y);
    return Math.abs(v - near[near.length >> 1]) <= 25;
  });
}

/** Frames the focus trails the view (findings/update-order-2026-12-03.md). */
export const FOCUS_DELAY = 2;
/** The lane's target dummies (SDummySpawner roots): 350 m (302 m along the
 * lane, 37 m left of it) and 500 m. The 1000 m spawner (-39211, 66529) is
 * left out: in every take the range readout follows the 500 m dummy (501 m
 * at the start, falling as the robot advances) where the 1000 m one would be
 * nearer the crosshair, so the game does not focus it (not spawned, or hidden
 * on the game's line-of-sight channel; unread). */
export const LANE_TARGETS: Vec3[] = [
  vec(-42947, -3556, 7450),
  vec(-35791, 16479, 7450),
];
/** Focus radii, fractions of the viewport width (focus-target-2026-12-02.md):
 * acquire an enemy within 0.1, keep it within 0.3. */
const ACQUIRE = 0.1;
const KEEP = 0.3;
/** The view's focal length in pixels at 1920 wide (F = 720). */
const F_PX = 720;
const WIDTH_PX = 1920;

/** What the replays take from elsewhere than the recording. */
export const ASSUMED = [
  'fuel kept full (gear and talents are not modelled; Ethan: tests may assume infinite fuel)',
  `keys ${KEY_LAG} frames after the overlay lights`,
  'focus: the lane dummies only, nearest the crosshair by their root, line of sight to the root through the map collision (the game traces on its own channel)',
  'the robot stands at the player start when the take begins',
];

/** Screen distance of a point from the crosshair, fraction of the width;
 * Infinity behind the camera. */
function screenDistance(cam: CameraPlacement, p: Vec3): number {
  const fwd = cam.forward;
  const right = safeNormal(cross(vec(0, 0, 1), fwd));
  const up = cross(fwd, right);
  const v = sub(p, cam.location);
  const z = dot(v, fwd);
  if (z <= 0) return Infinity;
  return (F_PX * Math.hypot(dot(v, right), dot(v, up))) / z / WIDTH_PX;
}

export interface ReplayResult {
  session: MovementSession;
  /** Speed per game frame, km/h (the readout's quantity). */
  kmh: number[];
  /** Game frames the dash went active. */
  dashes: number[];
  /** Game frames a Jump started. */
  jumps: number[];
  /** Game frames the robot landed. */
  landings: number[];
  /** Distance along the lane from the start, m, per game frame. */
  lane: number[];
  /** The focused target per game frame (index into LANE_TARGETS or -1). */
  focus: number[];
  /** The crosshair range per game frame, m (the aim point's distance from
   * the trace start, as the HUD's range readout). */
  range: number[];
  /** The aim point's distance from the camera and from the capsule, m. */
  rangeFromCamera: number[];
  rangeFromCapsule: number[];
  /** The camera per game frame (the one the aim was traced from, and the
   * one drive mode draws). */
  camera: Vec3[];
  gravityAtStart: number;
}

/** Where a replay starts: a map's collision and a point and yaw on it. */
export interface ReplayStart {
  world: ReturnType<typeof firingRangeStart>['world'];
  spawn: Vec3;
  yaw: number;
  mapId: string;
  /** The capsule's velocity when the take begins (cm/s); default at rest
   * on the floor. Set for takes that are not fresh spawns. */
  velocity?: Vec3;
  /** Gravity scale 1.2 until the first Jump ends (default true): a robot
   * with no jump since it spawned. */
  newRobot?: boolean;
}

export interface ReplayRobot {
  chassisId: string;
  torsoId: string;
  /** The pilot's talent ids (PilotTalent.json); default none. */
  talents?: readonly string[];
}

/** The 2026-12-04 robot: Tyr legs, Pursuer torso. */
export const TYR_PURSUER: ReplayRobot = {
  chassisId: 'BP_Module_Tyr_Chassis.0',
  torsoId: 'BP_Module_Pursuer_Torso.0',
};

export interface ReplayOptions {
  /** Whole quarter turns added to the take's yaw (default 0): a view track
   * read from a match map's lines knows the yaw modulo 90 degrees only
   * (fr_yaw_mod90.py); the spawn pin or a fit picks the multiple. */
  yawTurns?: number;
  /** Called after each game frame's update (probes and fits). */
  onFrame?: (f: number, session: MovementSession) => void;
  /** Frames to replay (default the whole take). */
  frames?: number;
  /** Default TYR_PURSUER. */
  robot?: ReplayRobot;
  /** Default the Firing Range's "Firing Range" start. */
  start?: ReplayStart;
  /** What the focus may pick (default the lane dummies on the Firing Range,
   * none elsewhere). */
  targets?: Vec3[];
  /** Press the dash on the HUD's dash frames (for 6 frames) in place of the
   * overlay's Shift. */
  dashOnHud?: boolean;
  /** With dashOnHud: frames to move each dash by (default 0). */
  dashShift?: number[];
  /** A contrast, not the game: the aim converges 2 km out along the view
   * every frame, so each dash goes along the crosshair. */
  aimAlongView?: boolean;
  /**
   * The aim trace passes the map's boundary walls (colliders flagged
   * `boundary`), as the game's range readout does on the Firing Range
   * (TECH-reppush-Siren-13-1/-2, 2026-12-10: 403 and 426 m through the west
   * boundary, where the sim's trace stops at 76 to 79 m;
   * findings/repulsor-ramp-linux-2026-12-10.md). The game's trace channel
   * is unread (camera/known_gaps.ts), so this is a test option, not a port.
   * The movement still collides with every collider. The map's default
   * mode.
   */
  aimThroughBoundary?: boolean;
  /** Frames to move a key's runs by (e.g. `{ E: -1 }`): timing fits. */
  keyShift?: Record<string, number>;
  /**
   * An enemy the recording shows focused (its red name and marker by the
   * crosshair, the range readout on it), which the replay has no robot for:
   * on frames `from` to `to` the focus is a point along the view at the
   * range readout's distance (`range`: [frame, m], interpolated, held at the
   * ends). Read from the video, not fitted. The aim then converges to that
   * distance as the port does for any focused actor (camera/aim_trace.ts).
   */
  focusRead?: { from: number; to: number; range: [number, number][] };
  /**
   * A place calibration in mid-take: the capsule moved by `by` (m, world
   * axes) before frame `frame`'s update. For drift no readout fixes, e.g.
   * across the view after a yes/no contact (the range readout fixes only
   * the distance along the view). A test option, not the game.
   */
  nudge?: { frame: number; by: [number, number, number] };
}

/** The range read at frame f: linear between reads, held at the ends. */
function rangeAt(reads: [number, number][], f: number): number {
  if (f <= reads[0][0]) return reads[0][1];
  for (let i = 1; i < reads.length; i++) {
    const [a, ra] = reads[i - 1];
    const [b, rb] = reads[i];
    if (f <= b) return ra + ((rb - ra) * (f - a)) / (b - a);
  }
  return reads[reads.length - 1][1];
}

const aimWorlds = new Map<string, ReturnType<typeof aimWorldWithout>>();

export function replay(
  take: ExactTake,
  options: ReplayOptions = {}
): ReplayResult {
  const start: ReplayStart = options.start ?? {
    ...firingRangeStart(),
    mapId: 'FiringRange',
  };
  const { world, spawn, yaw } = start;
  const robot = options.robot ?? TYR_PURSUER;
  const targets =
    options.targets ?? (start.mapId === 'FiringRange' ? LANE_TARGETS : []);
  const s = driveSession({
    world,
    chassisId: robot.chassisId,
    torsoId: robot.torsoId,
    talents: robot.talents,
    spawn,
    spawnYaw: yaw,
    mapId: start.mapId,
    cameraRig: 'side',
  });
  const look = (f: number) => {
    const [p, y] = take.view[Math.max(0, Math.min(f, take.view.length - 1))];
    return { viewPitch: p, viewYaw: 90 - y + 90 * (options.yawTurns ?? 0) };
  };
  if (options.aimThroughBoundary) {
    if (!aimWorlds.has(start.mapId)) {
      const map = MAPS.find((m) => m.id === start.mapId);
      if (!map) throw new Error(`no ${start.mapId} in Objects/Map.json`);
      aimWorlds.set(start.mapId, aimWorldWithout(map, ['boundary']));
    }
    const aimWorld = aimWorlds.get(start.mapId)!;
    // Only the session's aim trace sees the world without the boundary.
    const t = s as unknown as {
      options: { collision: unknown };
      traceAim: (input: unknown) => void;
    };
    const trace = t.traceAim.bind(s);
    t.traceAim = (input) => {
      const all = t.options.collision;
      t.options.collision = aimWorld;
      try {
        trace(input);
      } finally {
        t.options.collision = all;
      }
    };
  }
  // Settle on the floor before the take, looking as at its first frame.
  for (let i = 0; i < 180; i++) {
    s.robot.fuel.value = s.robot.fuel.maxValue;
    s.update(1 / 60, { ...NO_INPUT, ...look(0) });
  }
  if (start.velocity) {
    s.movement.velocity = { ...start.velocity };
    if (start.velocity.z !== 0) s.movement.setMovementMode('falling');
  }
  if (start.newRobot === false) s.movement.params.gravityScale = 1;
  const gravityAtStart = s.movement.params.gravityScale;
  const down = (k: string, f: number) => {
    const g = f - KEY_LAG - (options.keyShift?.[k] ?? 0);
    return (take.keys[k] ?? []).some(([a, b]) => g >= a && g <= b);
  };
  const cams: CameraPlacement[] = [];
  const out: ReplayResult = {
    session: s,
    kmh: [],
    dashes: [],
    jumps: [],
    landings: [],
    lane: [],
    focus: [],
    range: [],
    rangeFromCamera: [],
    rangeFromCapsule: [],
    camera: [],
    gravityAtStart,
  };
  let target = -1;
  let falling = s.movement.isFalling();
  let jet = s.robot.jetpack.state;
  let active = s.robot.dash.isActive;
  const y0 = s.movement.location.y;
  const frames = Math.min(take.view.length, options.frames ?? Infinity);
  for (let f = 0; f < frames; f++) {
    // Focus: chosen with the view FOCUS_DELAY frames back.
    const cam = cams[f - FOCUS_DELAY];
    if (cam) {
      // Line of sight: the camera to the target's root, through the map.
      const d = targets.map((t) =>
        world.lineTrace(cam.location, t) ? Infinity : screenDistance(cam, t)
      );
      if (target >= 0 && d[target] >= KEEP) target = -1;
      if (target < 0) {
        const best = d.indexOf(Math.min(...d));
        if (d[best] < ACQUIRE) target = best;
      }
    }
    if (options.nudge && f === options.nudge.frame) {
      const [x, y, z] = options.nudge.by;
      const l = s.movement.location;
      s.movement.location = {
        x: l.x + x * 100,
        y: l.y + y * 100,
        z: l.z + z * 100,
      };
    }
    s.focus = target >= 0 ? targets[target] : null;
    const read = options.focusRead;
    if (read && f >= read.from && f <= read.to) {
      const v = look(f);
      s.focus = addScaled(
        s.movement.location,
        viewForward({ pitch: v.viewPitch, yaw: v.viewYaw }),
        rangeAt(read.range, f) * 100
      );
    }
    const last = cams[f - 1];
    if (options.aimAlongView && last) {
      const v = look(f);
      s.focus = addScaled(
        last.location,
        viewForward({ pitch: v.viewPitch, yaw: v.viewYaw }),
        200000
      );
    }
    s.robot.fuel.value = s.robot.fuel.maxValue;
    s.update(1 / 60, {
      ...NO_INPUT,
      ...look(f),
      forward: +down('W', f) - +down('S', f),
      right: +down('D', f) - +down('A', f),
      jump: down('Space', f),
      dash: options.dashOnHud
        ? take.dashes.some((a, i) => {
            const b = a + (options.dashShift?.[i] ?? 0);
            return f >= b && f < b + 6;
          })
        : down('Shift', f),
      repulsor: down('E', f),
    });
    options.onFrame?.(f, s);
    cams[f] = s.lastCamera!;
    out.camera.push(s.lastCamera!.location);
    if (s.robot.dash.isActive && !active) out.dashes.push(f);
    active = s.robot.dash.isActive;
    if (s.robot.jetpack.state === 'jump' && jet !== 'jump') out.jumps.push(f);
    jet = s.robot.jetpack.state;
    const now = s.movement.isFalling();
    if (falling && !now) out.landings.push(f);
    falling = now;
    out.kmh.push(size(s.movement.velocity) * 0.036);
    out.lane.push((s.movement.location.y - y0) / 100);
    out.focus.push(target);
    out.range.push(size(sub(s.lastAim!.point, s.lastAim!.start)) / 100);
    out.rangeFromCamera.push(
      size(sub(s.lastAim!.point, s.lastCamera!.location)) / 100
    );
    out.rangeFromCapsule.push(
      size(sub(s.lastAim!.point, s.movement.location)) / 100
    );
  }
  return out;
}

/** [recorded, simulated] peak readout after each dash (from 10 frames on,
 * to the next dash). */
export const dashPeaks = (take: ExactTake, kmh: number[]): [number, number][] =>
  take.dashes.map((a, i) => {
    const b = take.dashes[i + 1] ?? take.view.length;
    const at = take.readout.filter(([f]) => f >= a + 10 && f < b);
    return [
      Math.max(...at.map(([, v]) => v)),
      Math.max(...at.map(([f]) => kmh[f])),
    ];
  });

/** Where the sim's camera went against the recorded camera (cameraGrid),
 * from the first dash on: steps between tracked frames at most 3 apart
 * (a step over 4 m a frame is a grid unwrap slip and is left out), summed.
 * `lateral` is the sideways (B, right +) gap after each step, m; `game` and
 * `sim` the summed (A, B) displacements. */
export function cameraDrift(take: ExactTake, run: ReplayResult) {
  const grid = take.cameraGrid ?? [];
  const from = take.dashes[0] - 30;
  const game = [0, 0];
  const sim = [0, 0];
  const lateral: number[] = [];
  for (let i = 1; i < grid.length; i++) {
    const [a, ga, gb] = grid[i - 1];
    const [b, ha, hb] = grid[i];
    if (a < from || b - a > 3) continue;
    const dA = ha - ga;
    const dB = hb - gb;
    if (Math.hypot(dA, dB) > 4 * (b - a)) continue;
    game[0] += dA;
    game[1] += dB;
    const p = run.camera[a];
    const q = run.camera[b];
    sim[0] += (q.y - p.y) / 100;
    sim[1] += -(q.x - p.x) / 100;
    lateral.push(sim[1] - game[1]);
  }
  const rms = Math.sqrt(
    lateral.reduce((x, e) => x + e * e, 0) / Math.max(1, lateral.length)
  );
  return { game, sim, lateral, rms };
}

/** After each dash whose start and end the grid tracked: the camera's
 * heading over the 90 frames from the frame before it (to the next dash,
 * if sooner), recorded and simulated, degrees right of the lane (UE +Y). */
export function dashHeadings(
  take: ExactTake,
  run: ReplayResult
): { dash: number; game: number; sim: number }[] {
  const grid = new Map((take.cameraGrid ?? []).map((r) => [r[0], r]));
  const deg = (a: number, b: number) => (Math.atan2(b, a) * 180) / Math.PI;
  const out: { dash: number; game: number; sim: number }[] = [];
  take.dashes.forEach((d, i) => {
    const end = Math.min((take.dashes[i + 1] ?? Infinity) - 1, d + 90);
    const a = [1, 2, 3, 4, 5].map((k) => d - k).find((f) => grid.has(f));
    const b = Array.from({ length: 30 }, (_, k) => end - k).find((f) =>
      grid.has(f)
    );
    if (a === undefined || b === undefined) return;
    const [, ga, gb] = grid.get(a)!;
    const [, ha, hb] = grid.get(b)!;
    const p = run.camera[a];
    const q = run.camera[b];
    out.push({
      dash: i + 1,
      game: deg(ha - ga, hb - gb),
      sim: deg((q.y - p.y) / 100, -(q.x - p.x) / 100),
    });
  });
  return out;
}
