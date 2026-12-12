/**
 * Which Control Rig poses a chassis's legs, and its feet, from the parsed
 * data: `CharacterModule.json` `chassis_animation_ref` to
 * `ChassisAnimation.json` (`rig_id`, `foot_pairs`). The rig itself is
 * `Rigs/<rig_id>.json` (rig_program.ts).
 */
type Raw = Readonly<Record<string, unknown>>;

export interface ChassisRigRef {
  rigId: string;
  /** The foot bones the game steps, e.g. `FootY_L`. */
  leftFoot: string;
  rightFoot: string;
}

const REF_PREFIX = 'OBJID_ChassisAnimation::';

interface RawAnimation {
  rig_id?: string;
  foot_pairs?: { left: { foot_bone: string }; right: { foot_bone: string } }[];
}

/** A two-legged chassis's rig; throws for any other chassis. */
export function chassisRig(
  chassisId: string,
  characterModules: Raw,
  chassisAnimations: Raw
): ChassisRigRef {
  const module = characterModules[chassisId] as
    | { chassis_animation_ref?: string }
    | undefined;
  const id = module?.chassis_animation_ref?.slice(REF_PREFIX.length) ?? '';
  const animation = chassisAnimations[id] as RawAnimation | undefined;
  const [feet] = animation?.foot_pairs ?? [];
  if (!animation?.rig_id || !feet)
    throw new Error(`${chassisId}: no Control Rig in the data (rig_id)`);
  return {
    rigId: animation.rig_id,
    leftFoot: feet.left.foot_bone,
    rightFoot: feet.right.foot_bone,
  };
}
