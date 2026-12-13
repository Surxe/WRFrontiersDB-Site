/**
 * BP_Character's landing camera shake (`Character.json`
 * `landed_camera_shake`, the game's `LandedCameraShakeSettings`): the fall
 * speeds that start it and the two shake Blueprints as plain patterns.
 *
 * The data holds what the Blueprints set; what they leave out is the class
 * default, from UE 5.4.4's WaveOscillatorCameraShakePattern.h,
 * PerlinNoiseCameraShakePattern.h and SimpleCameraShakePattern.h (and both
 * constructors: no rotation, no field of view unless asked).
 */
import { DEFAULT_PAWN_ID } from './character';
import { parseRichCurve, type RichCurve } from './rich_curve';

/** FWaveOscillator or FPerlinNoiseShaker. */
export interface ShakeOscillator {
  amplitude: number;
  frequency: number;
  /** A wave that starts at phase 0 (`EInitialWaveOscillatorOffsetType::
   * Zero`); else at a random phase. Perlin noise always starts at a random
   * whole offset. */
  fromZero: boolean;
}

export const SHAKE_AXES = [
  'x',
  'y',
  'z',
  'pitch',
  'yaw',
  'roll',
  'fov',
] as const;
export type ShakeAxis = (typeof SHAKE_AXES)[number];

export interface ShakePattern {
  kind: 'wave' | 'perlin';
  /** s; 0 or less: no end. */
  duration: number;
  blendIn: number;
  blendOut: number;
  /** Per axis, the multipliers applied: location in cm, rotation in
   * degrees, field of view in degrees (of `FMinimalViewInfo::FOV`). */
  axes: Readonly<Record<ShakeAxis, ShakeOscillator>>;
}

export interface CameraShakeData {
  id: string;
  singleInstance: boolean;
  /** WRF's `PriorityChangeOverTime` over the time since the shake started:
   * the lower value wins (camera/camera_shake.ts). */
  priority: RichCurve;
  patterns: readonly ShakePattern[];
}

export interface LandedCameraShake {
  /** Fall speeds, cm/s: from `minSpeed` the shake, from `minSpeedLight` the
   * light one. */
  minSpeed: number;
  minSpeedLight: number;
  shake: CameraShakeData;
  lightShake: CameraShakeData;
}

type Raw = Record<string, unknown>;

const AXIS_KEYS: Readonly<Record<ShakeAxis, string>> = {
  x: 'X',
  y: 'Y',
  z: 'Z',
  pitch: 'Pitch',
  yaw: 'Yaw',
  roll: 'Roll',
  fov: 'FOV',
};

const object = (value: unknown, where: string): Raw => {
  if (!value || typeof value !== 'object')
    throw new Error(`${where}: missing from the data`);
  return value as Raw;
};

const number = (value: unknown, fallback: number | null, where: string) => {
  if (value === undefined && fallback !== null) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new Error(`${where}: not a number`);
  return value;
};

function parsePattern(raw: Raw, where: string): ShakePattern {
  const kind = raw.kind;
  if (kind !== 'wave' && kind !== 'perlin')
    throw new Error(`${where}: unknown shake pattern ${String(kind)}`);
  const value = (key: string, fallback: number) =>
    number(raw[key], fallback, `${where}.${key}`);
  const multipliers = {
    location: [
      value('LocationAmplitudeMultiplier', 1),
      value('LocationFrequencyMultiplier', 1),
    ],
    rotation: [
      value('RotationAmplitudeMultiplier', 0),
      value('RotationFrequencyMultiplier', 1),
    ],
    fov: [1, 1],
  };
  const axis = (name: ShakeAxis): ShakeOscillator => {
    const own = (raw[AXIS_KEYS[name]] ?? {}) as Raw;
    const at = `${where}.${AXIS_KEYS[name]}`;
    const group =
      name === 'fov'
        ? multipliers.fov
        : name === 'x' || name === 'y' || name === 'z'
          ? multipliers.location
          : multipliers.rotation;
    return {
      amplitude:
        number(own.Amplitude, name === 'fov' ? 0 : 1, `${at}.Amplitude`) *
        group[0],
      frequency: number(own.Frequency, 1, `${at}.Frequency`) * group[1],
      fromZero: String(own.InitialOffsetType ?? '').endsWith('::Zero'),
    };
  };
  return {
    kind,
    duration: value('Duration', 1),
    blendIn: value('BlendInTime', 0.2),
    blendOut: value('BlendOutTime', 0.2),
    axes: Object.fromEntries(
      SHAKE_AXES.map((name) => [name, axis(name)])
    ) as Record<ShakeAxis, ShakeOscillator>,
  };
}

function parseShake(value: unknown, where: string): CameraShakeData {
  const raw = object(value, where);
  if (!Array.isArray(raw.patterns) || raw.patterns.length === 0)
    throw new Error(`${where}: no shake patterns`);
  return {
    id: String(raw.id),
    singleInstance: raw.single_instance === true,
    priority: parseRichCurve(
      raw.priority_over_time ?? { EditorCurveData: {} },
      `${where}.priority_over_time`
    ),
    patterns: raw.patterns.map((p: unknown, i) =>
      parsePattern(
        object(p, `${where}.patterns[${i}]`),
        `${where}.patterns[${i}]`
      )
    ),
  };
}

export function parseLandedCameraShake(
  characters: Readonly<Record<string, unknown>>,
  id: string = DEFAULT_PAWN_ID
): LandedCameraShake {
  const where = `Character.json ${id}.landed_camera_shake`;
  const pawn = characters[id] as Raw | undefined;
  const raw = object(pawn?.landed_camera_shake, where);
  return {
    minSpeed: number(raw.min_speed, null, `${where}.min_speed`),
    minSpeedLight: number(
      raw.min_speed_light,
      null,
      `${where}.min_speed_light`
    ),
    shake: parseShake(raw.shake, `${where}.shake`),
    lightShake: parseShake(raw.light_shake, `${where}.light_shake`),
  };
}
