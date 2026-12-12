/**
 * Drive mode's settings, read from the /maps URL (drive mode is reached
 * only by query param). The map and game mode are the viewer's own `map=`
 * and `mode=` (params.ts); drive mode fails visibly on unknown ones.
 *
 *   drive     1 turns it on.
 *   chassis   the chassis to drive: a short name (Loki) or a chassis id
 *             (BP_Module_Loki_Chassis.0), one of the 38 two-legged chassis
 *             (movement/data/chassis_list.ts). Default: Loki.
 *   torso     the torso whose camera rig places the camera: a short name
 *             (Kernel, which the game calls Decker) or a torso id
 *             (BP_Module_Kernel_Torso.0). Default: the chassis's own torso.
 *   camera    side (the shoulder camera, default) or central; V switches
 *             live.
 *   level     the chassis module's upgrade level, 1 to its highest.
 *             Default: its highest (Ethan's decision; 13 for Loki's legs).
 *   lighting  the lighting variant part whose collision to load (e.g.
 *             CrashSite_Sunset_Light). The game picks one per match; the
 *             default is the heaviest weight.
 *   spawn     which of the mode's spawn pins to start at, 1 to their count
 *             (N steps through them live). Default: 1 (team 0 first).
 *   boundary  1 draws the map's boundary walls (the invisible collision
 *             flagged `boundary`).
 *   hitboxes  1 draws the robot's hitboxes (its damage surfaces, not what
 *             stops it) from the start; key B toggles them live.
 *   tier      use this one speed tier instead of the game's blend by
 *             Mobility (an experiment; keys 1-6 and 0 do the same live).
 *   hz        a fixed simulation rate instead of one update per frame (the
 *             game's way); an experiment.
 *   capsule   radius,halfHeight in cm instead of the game's 600,700.
 *   sens      the game's camera sensitivity setting, percent: the view
 *             turns 0.002368 degrees per mouse count per percent (measured,
 *             findings/techs-windows-2026-12-04.md section 2). Default 31
 *             (Ethan's setting in the 2026-12-04 recordings).
 *   fuel      full keeps the fuel full every frame (an experiment, as the
 *             exact replays: it stands in for the gear and talents that
 *             refill fuel in game, e.g. Fuel Reserve in WAVENT-2 to -4; a
 *             Tyr chain otherwise runs dry after three dashes).
 *   grid      0 hides the world-space floor grid (10 m lines, metre lines
 *             near; default on: the map is untextured, and a plain floor
 *             shows no motion). Key G toggles it live.
 *   legs      poses the legs with the game's Control Rig, the feet set by
 *             hand (an experiment until the game's stepping is ported, so
 *             off by default): rest, or the feet's offsets from the
 *             reference pose in cm, left then right, as x,y,z,x,y,z.
 *   record    1 starts the run recorder once loaded (key C starts and stops
 *             it; run_recorder.ts): each recording begins a new attempt at
 *             the spawn pin in use and is saved as a JSON download.
 *
 * A malformed value throws (readDriveOptions); values the data decides
 * (chassis, level, lighting, spawn) are checked once the data is loaded.
 * Without tier, hz and capsule every value is the game's as far as the
 * reverse-engineering findings and the exported data establish it.
 */
import type { Capsule } from '../../movement/collision/world';
import type { ValueProvenance } from '../../movement/placeholders';
import { ROBOT_CAPSULE } from '../../movement/rules/tuned_movement';
import type { FootOffsets } from '../../movement/rules/mesh_pose/rig/standing';
import { vec, ZERO } from '../../movement/math/vec';
import type { CameraRigKind } from '../../movement/data/torso_camera';

/** The chassis without `chassis=` (the prototype's). */
export const DEFAULT_CHASSIS = 'BP_Module_Loki_Chassis.0';

export interface DriveOptions {
  /** As given (resolved against the data by drive mode); null: Loki. */
  chassis: string | null;
  /** As given (resolved against the data); null: the chassis's own. */
  torso: string | null;
  /** The torso's camera rig to start with. */
  camera: CameraRigKind;
  level: number | null;
  tierOverride: number | null;
  /** Fixed rate, Hz; null for one update per frame. */
  hz: number | null;
  capsule: Capsule;
  /** Lighting variant part id; null for the heaviest weight. */
  lighting: string | null;
  /** Spawn pin, 1-based; null for the first. */
  spawn: number | null;
  /** Draw the robot's hitboxes from the start. */
  hitboxes: boolean;
  /** Draw the boundary walls. */
  boundary: boolean;
  /** The game's camera sensitivity setting, percent. */
  sensitivity: number;
  /** Keep the fuel full every frame (`fuel=full`). */
  fullFuel: boolean;
  /** Draw the floor grid (`grid=0` hides it). */
  grid: boolean;
  /** Pose the legs, with these foot offsets; null draws the reference
   * pose. */
  legs: FootOffsets | null;
  /** Start the run recorder once loaded. */
  record: boolean;
}

/** Degrees of view turn per mouse count per percent of the game's camera
 * sensitivity setting (SENS-15, -31 and -62, 2026-12-04). */
export const DEGREES_PER_COUNT_PER_PERCENT = 0.002368;
/** The sensitivity without `sens=`: Ethan's in the 2026-12-04 recordings. */
export const DEFAULT_SENSITIVITY = 31;

export function isDriveRequested(params: URLSearchParams): boolean {
  return params.get('drive') === '1';
}

/** A param's value, or null when absent or empty. */
function raw(params: URLSearchParams, name: string): string | null {
  const value = params.get(name);
  return value === null || value.trim() === '' ? null : value.trim();
}

function bad(name: string, value: string, want: string): Error {
  return new Error(`${name}=${value}: ${want}`);
}

function positiveNumber(params: URLSearchParams, name: string): number | null {
  const value = raw(params, name);
  if (value === null) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0)
    throw bad(name, value, 'expected a positive number');
  return n;
}

function wholeNumber(
  params: URLSearchParams,
  name: string,
  min: number
): number | null {
  const value = raw(params, name);
  if (value === null) return null;
  if (!/^\d+$/.test(value) || Number(value) < min)
    throw bad(name, value, `expected a whole number from ${min}`);
  return Number(value);
}

function flag(params: URLSearchParams, name: string): boolean {
  const value = raw(params, name);
  if (value === null || value === '0') return false;
  if (value === '1') return true;
  throw bad(name, value, 'expected 0 or 1');
}

function cameraOption(params: URLSearchParams): CameraRigKind {
  const value = raw(params, 'camera');
  if (value === null || value === 'side') return 'side';
  if (value === 'central') return 'central';
  throw bad('camera', value, 'expected side or central');
}

function capsuleOption(params: URLSearchParams): Capsule {
  const value = raw(params, 'capsule');
  if (value === null) return { ...ROBOT_CAPSULE };
  const parts = value.split(',').map(Number);
  const [radius, halfHeight] = parts;
  if (
    parts.length !== 2 ||
    !(radius > 0) ||
    !(halfHeight > 0) ||
    halfHeight < radius
  )
    throw bad(
      'capsule',
      value,
      'expected radius,halfHeight with halfHeight >= radius'
    );
  return { radius, halfHeight };
}

function fuelOption(params: URLSearchParams): boolean {
  const value = raw(params, 'fuel');
  if (value === null) return false;
  if (value === 'full') return true;
  throw bad('fuel', value, 'expected full');
}

function legsOption(params: URLSearchParams): FootOffsets | null {
  const value = raw(params, 'legs');
  if (value === null) return null;
  if (value === 'rest') return { left: ZERO, right: ZERO };
  const n = value.split(',').map(Number);
  if (n.length !== 6 || !n.every(Number.isFinite))
    throw bad('legs', value, 'expected rest, or six numbers');
  return { left: vec(n[0], n[1], n[2]), right: vec(n[3], n[4], n[5]) };
}

/** The options a /maps query asks for; throws on a malformed value. */
export function readDriveOptions(params: URLSearchParams): DriveOptions {
  return {
    chassis: raw(params, 'chassis'),
    torso: raw(params, 'torso'),
    camera: cameraOption(params),
    level: wholeNumber(params, 'level', 1),
    tierOverride: wholeNumber(params, 'tier', 0),
    hz: positiveNumber(params, 'hz'),
    capsule: capsuleOption(params),
    lighting: raw(params, 'lighting'),
    spawn: wholeNumber(params, 'spawn', 1),
    hitboxes: flag(params, 'hitboxes'),
    boundary: flag(params, 'boundary'),
    sensitivity: positiveNumber(params, 'sens') ?? DEFAULT_SENSITIVITY,
    fullFuel: fuelOption(params),
    grid: raw(params, 'grid') === null ? true : flag(params, 'grid'),
    legs: legsOption(params),
    record: flag(params, 'record'),
  };
}

/** The labelled values these options bring (the rest the session and
 * movement/world_setup.ts label). */
export function optionValues(options: DriveOptions): ValueProvenance[] {
  return [
    ...(options.fullFuel
      ? [
          {
            name: 'Fuel kept full',
            value: 'fuel=full',
            source: 'placeholder' as const,
            note: 'an experiment: the fuel is refilled every frame, standing in for gear and talents (Fuel Reserve, Fuel Thief), which are not modelled',
          },
        ]
      : []),
    ...(options.legs
      ? [
          {
            name: 'Legs posed, feet set by hand',
            value: 'legs=',
            source: 'placeholder' as const,
            note: "an experiment: the game's own Control Rig poses the legs, but the feet stay at fixed offsets from the body, because the game's stepping is not ported. The hoses are rigid (the game swings them; accepted, Ethan 2026-12-12), and the hitboxes stay in the reference pose. Angler, Artemis, Garuda, Heike, Hitcher, Mesa and Wyrm have their feet 9 to 41 cm off and Alpha its pelvis 250 cm high: their own rigs do that, in UE too, not checked against the game (findings/leg-rigs-2026-12-12.md)",
          },
        ]
      : []),
    {
      name: 'Timestep',
      value:
        options.hz === null ? 'one update per frame' : `fixed ${options.hz} Hz`,
      source: options.hz === null ? 'finding' : 'placeholder',
      note:
        options.hz === null
          ? 'stock variable timestep (step 3); the world clamps a frame to 0.4 s, sub-steps split in float (09-editor.md 2.6)'
          : 'URL hz= experiment; the game updates once per frame',
    },
    {
      name: 'Mouse',
      value: `sensitivity ${options.sensitivity} %: ${(DEGREES_PER_COUNT_PER_PERCENT * options.sensitivity).toFixed(4)} degrees per count`,
      source:
        options.sensitivity === DEFAULT_SENSITIVITY ? 'assumed' : 'placeholder',
      note: "the game's scale, 0.002368 degrees per count per % (measured, findings/techs-windows-2026-12-04.md section 2); a count is the browser's raw movement where the pointer lock grants it (unadjustedMovement), else a CSS pixel with the system's acceleration; default 31 % (Ethan's setting), sens= sets it",
    },
  ];
}
