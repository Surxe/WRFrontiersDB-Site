/**
 * The chassis animation Blueprints' pelvis-sway values the mesh pose reads
 * (`USMasterChassisAnimInstance` class defaults: `ABP_Master_Chassis_C` and
 * each `ABP_<Robot>_Chassis_C`).
 *
 * DATA STAND-IN (labelled in the H list): the Exporter skips the chassis
 * `ABP_*` assets, so the published data does not carry these yet
 * (`06-open-items.md`, Chores). The values are the table of
 * findings/mesh-spring-damper.md "Research part 5", "Chassis animation
 * Blueprint values (probe)", read from a throwaway probe export of the
 * 2026-11-05 build; fields no Blueprint sets are the
 * `USMasterChassisAnimInstance` constructor's (`0x145161f80`). Replace this
 * file with a loader once the Parser merges them.
 *
 * Curves are kept in the export's shape and evaluated by rich_curve.ts.
 */
import { parseRichCurve, type RichCurve } from './rich_curve';

type XYZ = readonly [number, number, number];

/** `SPelvisSpringSettings`, per world axis. */
export interface PelvisSpringSettings {
  stiffness: XYZ;
  damping: XYZ;
  mass: XYZ;
  /** `PelvisLeanAngleMultiplier`: X scales roll, Y pitch. */
  lean: XYZ;
}

/** A jump reaction's settings (`GroundJumpSettings`). */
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
  /** `PelvisRollPitchAngleDependingOnSurfaceAngleScaling` X (roll) and Y
   * (pitch). */
  surfaceRollCurve: RichCurve;
  surfacePitchCurve: RichCurve;
  groundJump: JumpReactionSettings;
}

const cubic = (
  time: number,
  value: number,
  arrive: number,
  leave: number
): Record<string, unknown> => ({
  InterpMode: 'RCIM_Cubic',
  TangentWeightMode: 'RCTWM_WeightedNone',
  Time: time,
  Value: value,
  ArriveTangent: arrive,
  LeaveTangent: leave,
});

const curve = (keys: Record<string, unknown>[], where: string): RichCurve =>
  parseRichCurve({ EditorCurveData: { Keys: keys } }, where);

const SOURCE = 'chassis ABP probe (findings/mesh-spring-damper.md part 5)';

const SURFACE_ROLL = curve(
  [
    cubic(-90, -45, 0, 0),
    cubic(0, 0, 0.6022326, 0.6022309),
    cubic(90, 45, 0, 0),
  ],
  `${SOURCE}: PelvisRollPitchAngleDependingOnSurfaceAngleScaling X`
);
const SURFACE_PITCH = curve(
  [
    cubic(-90, -15, 0, 0),
    cubic(0, 0, 0.43213925, 0.4321219),
    cubic(90, 45, 0, 0),
  ],
  `${SOURCE}: PelvisRollPitchAngleDependingOnSurfaceAngleScaling Y`
);
/** `/Game/Sparrow/TechAnim/Curves/Curve_Jump_Animation_Float` (2026-11-05
 * export). */
const JUMP_Z = curve(
  [
    cubic(0, 0, 0, 0),
    cubic(0.20717996, -0.38193074, -2.5484064, -2.548407),
    cubic(0.7, -0.45000002, 2.437186, 2.437191),
    cubic(1, 0, 0, 0),
  ],
  'Curve_Jump_Animation_Float'
);
const EMPTY = curve([], `${SOURCE}: JumpingXPelvisTrajectory`);

const MASTER: ChassisAnimSettings = {
  animClass: 'ABP_Master_Chassis_C',
  minMaxPelvisOffset: 255,
  walking: {
    stiffness: [6, 6, 2],
    damping: [1, 1, 0.75],
    mass: [1, 1, 1],
    lean: [1.25, 1.75, 1.25],
  },
  flying: {
    stiffness: [3.5, 3.5, 1],
    damping: [1, 1, 0.75],
    mass: [1, 1, 1],
    lean: [1.75, 1, 1],
  },
  // C++ constructor 0x145161f80 (0x1451622e4, 0x1451620dd, 0x1451620c2).
  flyStateBlendTime: 1.65,
  dragDownToFootsClamp: 300,
  walkStepLengthMax: 1000,
  surfaceRollCurve: SURFACE_ROLL,
  surfacePitchCurve: SURFACE_PITCH,
  groundJump: { duration: 1.2, scale: 350, zCurve: JUMP_Z, xCurve: EMPTY },
};

interface Override {
  walkStepLengthMax: number;
  flyStateBlendTime?: number;
  dragDownToFootsClamp?: number;
  walkingStiffness?: XYZ;
  walkingDamping?: XYZ;
  flyingDamping?: XYZ;
  /** Another chassis's animation class (the Relic variants share it). */
  animOf?: string;
}

const D085: XYZ = [0.85, 0.85, 0.85];

/** Per two-legged chassis (`BP_Module_<name>_Chassis`): the part 5 table. */
const CHASSIS: Readonly<Record<string, Override>> = {
  Alpha: { walkStepLengthMax: 1000, flyStateBlendTime: 1.75 },
  Angler: { walkStepLengthMax: 750 },
  Ares: { walkStepLengthMax: 950, walkingDamping: D085 },
  Artemis: { walkStepLengthMax: 950 },
  Bulgasari: {
    walkStepLengthMax: 1100,
    walkingDamping: D085,
    flyingDamping: D085,
  },
  RelicBulgasari: {
    walkStepLengthMax: 1100,
    walkingDamping: D085,
    flyingDamping: D085,
    animOf: 'Bulgasari',
  },
  Bulwark: { walkStepLengthMax: 1100, walkingStiffness: [5, 5, 5] },
  Cerberus: { walkStepLengthMax: 1100 },
  Cyclops: { walkStepLengthMax: 1100 },
  Demeter: { walkStepLengthMax: 1000 },
  Fenrir: { walkStepLengthMax: 1100 },
  RelicFenrir: { walkStepLengthMax: 1100, animOf: 'Fenrir' },
  Fury: { walkStepLengthMax: 1050 },
  Garuda: { walkStepLengthMax: 900 },
  Griffin: { walkStepLengthMax: 1150 },
  Grim: {
    walkStepLengthMax: 1350,
    flyStateBlendTime: 1.8,
    walkingStiffness: [4.5, 4.5, 2],
  },
  Harpy: { walkStepLengthMax: 750 },
  Heike: { walkStepLengthMax: 900 },
  Hitcher: { walkStepLengthMax: 925 },
  Inquisitor: { walkStepLengthMax: 1050 },
  Lancelot: { walkStepLengthMax: 1000 },
  RelicLancelot: { walkStepLengthMax: 1000, animOf: 'Lancelot' },
  Loki: { walkStepLengthMax: 1100 },
  Matriarch: { walkStepLengthMax: 1250 },
  Mesa: { walkStepLengthMax: 1000 },
  Orochi: { walkStepLengthMax: 1050 },
  Phantom: { walkStepLengthMax: 1050 },
  Pursuer: { walkStepLengthMax: 850 },
  Ravana: { walkStepLengthMax: 1050 },
  Raven: { walkStepLengthMax: 1000 },
  Scorpion: { walkStepLengthMax: 1000 },
  RelicScorpion: { walkStepLengthMax: 1000, animOf: 'Scorpion' },
  Siren: { walkStepLengthMax: 850, dragDownToFootsClamp: 100 },
  SkelConstruct: { walkStepLengthMax: 1000 },
  Typhon: { walkStepLengthMax: 1050 },
  Tyr: { walkStepLengthMax: 900 },
  RelicTyr: { walkStepLengthMax: 900, animOf: 'Tyr' },
  Vityaz: { walkStepLengthMax: 1100 },
  Wyrm: { walkStepLengthMax: 900 },
};

/** Where these values come from, for the details list. */
export const CHASSIS_ANIM_SOURCE = SOURCE;

/** `BP_Module_Loki_Chassis.0` -> `Loki`. */
export function chassisName(chassisId: string): string | null {
  return /^BP_Module_(.+)_Chassis\.\d+$/.exec(chassisId)?.[1] ?? null;
}

/**
 * The chassis animation values for a chassis id. Fails loudly for a
 * chassis the probe did not cover (four-legged, monowheel, a new one).
 */
export function chassisAnimSettings(chassisId: string): ChassisAnimSettings {
  const name = chassisName(chassisId);
  const o = name ? CHASSIS[name] : undefined;
  if (!name || !o) {
    throw new Error(
      `${chassisId}: no chassis animation values (${SOURCE} covers the two-legged chassis only)`
    );
  }
  return {
    ...MASTER,
    animClass: `ABP_${o.animOf ?? name}_Chassis_C`,
    walking: {
      ...MASTER.walking,
      stiffness: o.walkingStiffness ?? MASTER.walking.stiffness,
      damping: o.walkingDamping ?? MASTER.walking.damping,
    },
    flying: {
      ...MASTER.flying,
      damping: o.flyingDamping ?? MASTER.flying.damping,
    },
    flyStateBlendTime: o.flyStateBlendTime ?? MASTER.flyStateBlendTime,
    dragDownToFootsClamp: o.dragDownToFootsClamp ?? MASTER.dragDownToFootsClamp,
    walkStepLengthMax: o.walkStepLengthMax,
  };
}
