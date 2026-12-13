/**
 * A torso's third-person camera rig, from `Objects/CharacterModule.json`
 * (`camera_parameters`, the torso Blueprint's `CameraParameters`; Parser
 * branch feat/torso-camera). Two rigs: `side` (Camera3PSide, the shoulder
 * camera) and `central` (Camera3PCentral). Each has the spring arm's
 * offsets (cm), its arm length and two pitch curves (view pitch in degrees
 * to cm added to the arm length, and to the socket's Z), external
 * `SpringArmCurves` assets every torso shares
 * (findings/aim-point-and-camera.md, "The camera rig is per torso").
 *
 * The robot's torso is chosen apart from its chassis; without a choice the
 * chassis's own torso (BP_Module_Loki_Chassis -> BP_Module_Loki_Torso).
 */
import { parseRichCurve, type RichCurve } from './rich_curve';

/** UE cm (data/ imports nothing else from movement/). */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type CameraRigKind = 'side' | 'central';

export interface CameraRig {
  /** Camera3PSocketOffset: in the view's frame (X forward, Y right, Z up). */
  socketOffset: Vec3;
  /** Camera3PTargetOffset: added to the arm's origin, world space. */
  targetOffset: Vec3;
  /** Camera3PTargetArmLength, cm. */
  targetArmLength: number;
  /** cm added to the arm length at a view pitch (degrees). */
  armLengthPitchModifier: RichCurve;
  /** cm added to the socket offset's Z at a view pitch (degrees). */
  socketOffsetZPitchModifier: RichCurve;
  /** The curve assets' ids, for the details list. */
  curveIds: readonly [string, string];
}

export interface TorsoCamera {
  /** The torso module id, e.g. `BP_Module_Kernel_Torso.0`. */
  id: string;
  side: CameraRig | null;
  central: CameraRig | null;
}

const TORSO_ID = /^BP_Module_(.+)_Torso\.\d+$/;

/** `Kernel` for `BP_Module_Kernel_Torso.0`. */
export function torsoName(torsoId: string): string | null {
  return TORSO_ID.exec(torsoId)?.[1] ?? null;
}

interface RawRig {
  override_socket_offset?: unknown;
  socket_offset?: unknown;
  override_target_offset?: unknown;
  target_offset?: unknown;
  target_arm_length?: unknown;
  arm_length_pitch_modifier?: unknown;
  arm_socket_offset_z_pitch_modifier?: unknown;
}

function xyz(raw: unknown, where: string): Vec3 {
  const r = raw as { X?: unknown; Y?: unknown; Z?: unknown } | null;
  if (
    !r ||
    typeof r.X !== 'number' ||
    typeof r.Y !== 'number' ||
    typeof r.Z !== 'number'
  ) {
    throw new Error(`${where}: not an X, Y, Z vector`);
  }
  return { x: r.X, y: r.Y, z: r.Z };
}

function curveId(raw: unknown): string {
  const id = (raw as { curve_ref?: unknown } | null)?.curve_ref;
  return typeof id === 'string' ? id : 'inline curve';
}

function parseRig(raw: RawRig | undefined, where: string): CameraRig | null {
  if (!raw) return null;
  // Without the override the arm keeps BP_Character's CameraArm3P value,
  // which the data does not carry; no torso does that in 2026-11-05.
  if (
    raw.override_socket_offset !== true ||
    raw.override_target_offset !== true
  ) {
    throw new Error(
      `${where}: offsets not overridden (BP_Character's CameraArm3P defaults are not in the data)`
    );
  }
  if (typeof raw.target_arm_length !== 'number') {
    throw new Error(`${where}: no target_arm_length`);
  }
  return {
    socketOffset: xyz(raw.socket_offset, `${where}.socket_offset`),
    targetOffset: xyz(raw.target_offset, `${where}.target_offset`),
    targetArmLength: raw.target_arm_length,
    armLengthPitchModifier: parseRichCurve(
      raw.arm_length_pitch_modifier,
      `${where}.arm_length_pitch_modifier`
    ),
    socketOffsetZPitchModifier: parseRichCurve(
      raw.arm_socket_offset_z_pitch_modifier,
      `${where}.arm_socket_offset_z_pitch_modifier`
    ),
    curveIds: [
      curveId(raw.arm_length_pitch_modifier),
      curveId(raw.arm_socket_offset_z_pitch_modifier),
    ],
  };
}

/** The camera rigs of torso `torsoId`; throws when it has none. */
export function parseTorsoCamera(
  characterModules: Readonly<Record<string, unknown>>,
  torsoId: string
): TorsoCamera {
  const raw = characterModules[torsoId] as
    | { camera_parameters?: { side?: RawRig; central?: RawRig } }
    | undefined;
  if (!raw) throw new Error(`Torso ${torsoId}: not in CharacterModule.json`);
  const params = raw.camera_parameters;
  if (!params) {
    throw new Error(
      `Torso ${torsoId}: no camera_parameters (needs the Parser's torso camera data)`
    );
  }
  return {
    id: torsoId,
    side: parseRig(params.side, `${torsoId}.camera_parameters.side`),
    central: parseRig(params.central, `${torsoId}.camera_parameters.central`),
  };
}

/** The ids of every torso with a camera rig, sorted. */
export function torsosWithCamera(
  characterModules: Readonly<Record<string, unknown>>
): string[] {
  return Object.entries(characterModules)
    .filter(
      ([id, raw]) =>
        TORSO_ID.test(id) &&
        (raw as { camera_parameters?: unknown } | null)?.camera_parameters
    )
    .map(([id]) => id)
    .sort();
}

/** The chassis's own torso (`BP_Module_X_Chassis.N` -> `BP_Module_X_Torso.N`
 * when it exists), or null. */
export function chassisTorso(
  characterModules: Readonly<Record<string, unknown>>,
  chassisId: string
): string | null {
  const match = /^BP_Module_(.+)_Chassis\.(\d+)$/.exec(chassisId);
  if (!match) return null;
  const id = `BP_Module_${match[1]}_Torso.${match[2]}`;
  return id in characterModules ? id : null;
}

/**
 * The torso id a `torso=` value names: a short name (`Kernel`, any case)
 * or a full id. Throws, naming the choices, for anything else.
 */
export function resolveTorso(
  characterModules: Readonly<Record<string, unknown>>,
  value: string
): string {
  const torsos = torsosWithCamera(characterModules);
  const wanted = value.trim().toLowerCase();
  const found = torsos.find(
    (id) =>
      id.toLowerCase() === wanted || torsoName(id)?.toLowerCase() === wanted
  );
  if (found) return found;
  const names = torsos.map((id) => torsoName(id) ?? id).join(', ');
  throw new Error(
    `torso=${value}: no torso with a camera rig (${torsos.length}: ${names})`
  );
}
