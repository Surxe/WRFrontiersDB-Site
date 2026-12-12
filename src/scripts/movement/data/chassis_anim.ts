/**
 * A chassis's animation settings, from the parsed data: its animation
 * Blueprint's class defaults merged over `ABP_Master_Chassis`
 * (`ChassisAnimation.json`, the Parser's chassis_animation.py), reached by
 * `CharacterModule.json` `chassis_animation_ref`.
 *
 * A property no Blueprint sets is missing from the data and has the native
 * class's constructor value (NATIVE below): the only values written here.
 *
 * Curves are kept in the export's shape and evaluated by rich_curve.ts.
 */
import { parseRichCurve, type RichCurve } from './rich_curve';

type XYZ = readonly [number, number, number];
type Raw = Readonly<Record<string, unknown>>;

/** `SPelvisSpringSettings`, per world axis. */
export interface PelvisSpringSettings {
  stiffness: XYZ;
  damping: XYZ;
  mass: XYZ;
  /** `PelvisLeanAngleMultiplier`: X scales roll, Y pitch. */
  lean: XYZ;
}

/** A jump reaction's settings: `GroundJumpSettings` (the Jump Jet) or
 * `InAirJumpSettings` (a multi-jump in the air). */
export interface JumpReactionSettings {
  duration: number;
  /** `PelvisJumpAddition`, cm. */
  scale: number;
  /** `JumpingZPelvisTrajectory` (`Curve_Jump_Animation_Float`). */
  zCurve: RichCurve;
  /** `JumpingXPelvisTrajectory`: empty for every two-legged chassis. */
  xCurve: RichCurve;
}

export interface ChassisAnimSettings {
  /** The animation class (for the details list). */
  animClass: string;
  /** `MinMaxPelvisMovementCounterOffset`, cm. */
  minMaxPelvisOffset: number;
  walking: PelvisSpringSettings;
  flying: PelvisSpringSettings;
  /** `FlyStateBlendTime`, s. */
  flyStateBlendTime: number;
  /** `DragDownToFootsClamp`, cm. */
  dragDownToFootsClamp: number;
  /** `WalkStepLengthMax`, cm (a double in the class). */
  walkStepLengthMax: number;
  /** `MaxWalkingSpeed`, cm/s: where the legs start to run. The animation's
   * own, not the chassis's max speed. */
  maxWalkingSpeed: number;
  /** `RunningExtraMaxSpeedMultiplier`. */
  runningExtraMaxSpeedMultiplier: number;
  /** `PelvisRollPitchAngleDependingOnSurfaceAngleScaling` X (roll) and Y
   * (pitch). */
  surfaceRollCurve: RichCurve;
  surfacePitchCurve: RichCurve;
  /** The Jump Jet's reaction (key 0). */
  groundJump: JumpReactionSettings;
  /** A mid-air multi-jump's (any other key); no MVP chassis has one. */
  inAirJump: JumpReactionSettings;
}

/** The parsed tables the settings come from. */
export interface ChassisAnimTables {
  /** `Objects/CharacterModule.json`. */
  characterModules: Raw;
  /** `Objects/ChassisAnimation.json`. */
  chassisAnimations: Raw;
}

/** `USMasterChassisAnimInstance`'s constructor (`0x145161f80`), for what
 * no Blueprint of a chassis sets. */
const NATIVE = {
  fly_state_blend_time: 1.65, // 0x1451622e4
  drag_down_to_foots_clamp: 300, // 0x1451620dd
  walk_step_length_max: 1000, // 0x1451620c2
  max_walking_speed: 2300, // 0x14516222d
  running_extra_max_speed_multiplier: 1, // 0x145162313
} as const;

const REF_PREFIX = 'OBJID_ChassisAnimation::';

/** An empty FRichCurve: evaluates to 0. */
const NO_CURVE: RichCurve = {
  keys: [],
  preInfinity: 'constant',
  postInfinity: 'constant',
  defaultValue: null,
};

/** Typed reads of one parsed struct; `where` names it in errors. */
class Reader {
  constructor(
    private readonly raw: Raw,
    readonly where: string
  ) {}

  struct(key: string): Reader {
    const value = this.raw[key];
    if (typeof value !== 'object' || value === null)
      throw new Error(`${this.where}.${key}: missing from the data`);
    return new Reader(value as Raw, `${this.where}.${key}`);
  }

  number(key: string, native?: number): number {
    const value = this.raw[key] ?? native;
    if (typeof value !== 'number')
      throw new Error(`${this.where}.${key}: missing from the data`);
    return value;
  }

  xyz(key: string): XYZ {
    const v = this.struct(key);
    return [v.number('X'), v.number('Y'), v.number('Z')];
  }

  /** The Parser leaves out a curve with no keys. */
  curve(key: string): RichCurve {
    return this.raw[key] === undefined
      ? NO_CURVE
      : parseRichCurve(this.raw[key], `${this.where}.${key}`);
  }
}

const pelvisSpring = (r: Reader): PelvisSpringSettings => ({
  stiffness: r.xyz('stiffness'),
  damping: r.xyz('damping'),
  mass: r.xyz('mass'),
  lean: r.xyz('lean_angle_multiplier'),
});

const jumpReaction = (r: Reader): JumpReactionSettings => ({
  duration: r.number('duration'),
  scale: r.number('pelvis_addition'),
  zCurve: r.curve('z_trajectory'),
  xCurve: r.curve('x_trajectory'),
});

/** `BP_Module_Loki_Chassis.0` -> `Loki`. */
export function chassisName(chassisId: string): string | null {
  return /^BP_Module_(.+)_Chassis\.\d+$/.exec(chassisId)?.[1] ?? null;
}

/**
 * The animation settings of a two-legged chassis id. Fails loudly for any
 * other, and for data from before the Parser carried them.
 */
export function chassisAnimSettings(
  chassisId: string,
  { characterModules, chassisAnimations }: ChassisAnimTables
): ChassisAnimSettings {
  const module = characterModules[chassisId] as
    | { chassis_animation_ref?: unknown }
    | undefined;
  const ref = module?.chassis_animation_ref;
  if (typeof ref !== 'string' || !ref.startsWith(REF_PREFIX))
    throw new Error(
      `CharacterModule.json ${chassisId}: no chassis_animation_ref`
    );
  const id = ref.slice(REF_PREFIX.length);
  const raw = chassisAnimations[id] as Raw | undefined;
  if (!raw)
    throw new Error(`ChassisAnimation.json ${id}: missing from the data`);
  const r = new Reader(raw, `ChassisAnimation.json ${id}`);
  // The constructor values below are the two-legged class's.
  const feet = raw.foot_pairs;
  if (!Array.isArray(feet) || feet.length !== 1)
    throw new Error(`${r.where}: not a two-legged chassis (foot_pairs)`);
  const surface = r.struct('pelvis_surface_angle');
  const native = (key: keyof typeof NATIVE) => r.number(key, NATIVE[key]);
  return {
    animClass: id.replace(/\.\d+$/, '_C'),
    minMaxPelvisOffset: r.number('min_max_pelvis_movement_counter_offset'),
    walking: pelvisSpring(r.struct('walking_pelvis_spring')),
    flying: pelvisSpring(r.struct('flying_pelvis_spring')),
    flyStateBlendTime: native('fly_state_blend_time'),
    dragDownToFootsClamp: native('drag_down_to_foots_clamp'),
    walkStepLengthMax: native('walk_step_length_max'),
    maxWalkingSpeed: native('max_walking_speed'),
    runningExtraMaxSpeedMultiplier: native(
      'running_extra_max_speed_multiplier'
    ),
    surfaceRollCurve: surface.curve('x'),
    surfacePitchCurve: surface.curve('y'),
    groundJump: jumpReaction(r.struct('ground_jump')),
    inAirJump: jumpReaction(r.struct('in_air_jump')),
  };
}
