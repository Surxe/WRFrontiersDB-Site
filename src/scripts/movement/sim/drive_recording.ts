/**
 * A recorded drive-mode run: the session's setup, then per frame the frame
 * time, the input the session got and the state it left. Drive mode writes
 * it (map_viewer/drive/run_recorder.ts); the tests replay it through a new
 * session frame by frame (tests/movement/support/drive_replay.ts) and
 * compare every frame's state with `captureState`, bit for bit.
 *
 * A recording starts a new attempt: drive mode builds a fresh session at
 * the spawn pin in use (a new robot, the view turned to the pin's yaw), so
 * the replay can build the same one from `setup`. What changes the session
 * during the run outside `update` (T, N, the tier keys, V, Z) is in `events`,
 * applied before the frame of that index, as drive mode applies them
 * between frames.
 *
 * Numbers are float64 as the session had them; JSON keeps them exact.
 */
import type { Vec3 } from '../math/vec';
import type { InputState } from '../input/input_state';
import type { Capsule } from '../collision/world';
import type { CameraRigKind } from '../data/torso_camera';
import type { FrameStats, MovementSession } from '../session';

export const RECORDING_FORMAT = 'wrf-drive-recording';
export const RECORDING_VERSION = 1;

export interface RecordedSetup {
  /** Map.json key, the game mode loaded, the collision parts. */
  mapId: string;
  mode: string | null;
  /** The lighting variant part loaded (null: the map has none). */
  lighting: string | null;
  collisionParts: string;
  chassisId: string;
  /** The chassis module's level as asked (null: its highest) and as used. */
  level: number | null;
  chassisLevel: number;
  /** The torso as resolved (null: the chassis's own). */
  torsoId: string | null;
  /** The torso whose camera rig was used. */
  torsoUsed: string;
  cameraRig: CameraRigKind;
  tierOverride: number | null;
  /** The fuel was refilled before every update (`fuel=full`). */
  fullFuel: boolean;
  /** Fixed step rate, Hz (null: one update per frame, the game's way). */
  hz: number | null;
  capsule: Capsule;
  /** The game's sensitivity setting (`sens=`) and the view turn it gives. */
  sensitivity: number;
  degreesPerCount: number;
  /** The visible mesh was posed (it does not move the capsule). */
  meshPose: boolean;
  /** The start: the capsule's centre and yaw (spawn pin, or the stand-in). */
  spawn: {
    /** 1-based pin index; null: the playable-box stand-in. */
    index: number | null;
    label: string | null;
    location: Vec3;
    yaw: number;
  };
  /** The data the page loaded (`current/version.txt`, null if unread). */
  dataRoot: string;
  dataVersion: string | null;
  /** The page URL (every drive option), browser and wall-clock start. */
  url: string;
  userAgent: string;
  recordedAt: string;
}

/** What changed the session between frames; applied before frame `frame`. */
export type RecordedEvent =
  | { frame: number; kind: 'respawn'; location: Vec3; yaw: number }
  | { frame: number; kind: 'tier'; index: number | null }
  | { frame: number; kind: 'rig'; rig: CameraRigKind }
  /** A shoulder swap (a tap of Z; MovementSession.swapShoulder). */
  | { frame: number; kind: 'shoulder' };

/** The session after a frame's update. */
export interface RecordedState {
  /** The capsule's centre, velocity (cm, cm/s) and yaw (degrees). */
  location: Vec3;
  velocity: Vec3;
  yaw: number;
  mode: string;
  gravityScale: number;
  fuel: number;
  jet: string;
  dash: string;
  dashCooldown: number;
  /** The dash's direction (set when it starts) and aim (point - capsule). */
  dashDirection: Vec3;
  dashAim: Vec3;
  /** The camera the aim was traced from, and the traced point. */
  camera: Vec3 | null;
  aimPoint: Vec3 | null;
  aimHit: boolean;
  /** The focused target (drive mode never focuses: always null). */
  focus: Vec3 | null;
  steps: number;
  fellOutOfWorld: boolean;
}

export interface RecordedFrame {
  /** The frame time the session was given, s. */
  dt: number;
  /** The frame's timestamp, ms since the recording started. */
  at: number;
  input: InputState;
  state: RecordedState;
}

export interface DriveRecording {
  format: typeof RECORDING_FORMAT;
  version: typeof RECORDING_VERSION;
  setup: RecordedSetup;
  events: RecordedEvent[];
  frames: RecordedFrame[];
}

const copy = (v: Vec3): Vec3 => ({ x: v.x, y: v.y, z: v.z });

/** The session's state after an update (`stats`, its result). */
export function captureState(
  session: MovementSession,
  stats: Pick<FrameStats, 'steps' | 'fellOutOfWorld'>
): RecordedState {
  const m = session.movement;
  const robot = session.robot;
  return {
    location: copy(m.location),
    velocity: copy(m.velocity),
    yaw: m.yaw,
    mode: m.movementMode,
    gravityScale: m.params.gravityScale,
    fuel: robot.fuel.value,
    jet: robot.jetpack.state,
    dash: robot.dash.state,
    dashCooldown: robot.dash.cooldownRemaining,
    dashDirection: copy(robot.dash.direction),
    dashAim: copy(robot.dash.aim),
    camera: session.lastCamera ? copy(session.lastCamera.location) : null,
    aimPoint: session.lastAim ? copy(session.lastAim.point) : null,
    aimHit: session.lastAim?.hit ?? false,
    focus: session.focus ? copy(session.focus) : null,
    steps: stats.steps,
    fellOutOfWorld: stats.fellOutOfWorld,
  };
}

/** Throws unless `value` looks like a recording this code reads. */
export function checkRecording(value: unknown): DriveRecording {
  const r = value as Partial<DriveRecording> | null;
  if (r?.format !== RECORDING_FORMAT)
    throw new Error(`not a ${RECORDING_FORMAT} file`);
  if (r.version !== RECORDING_VERSION)
    throw new Error(
      `recording version ${String(r.version)}, this code reads ${RECORDING_VERSION}`
    );
  if (!r.setup || !Array.isArray(r.frames) || !Array.isArray(r.events))
    throw new Error('recording without setup, frames or events');
  return r as DriveRecording;
}
