/**
 * The legs of the robot driven: the game's stepping (stepping.ts) fed from
 * the movement each frame, and the chassis's Control Rig posing the bones
 * from it (rig/leg_rig.ts). Display only: the movement reads none of it.
 */
import type { ChassisAnimSettings } from '../../../data/chassis_anim';
import type { ChassisRigRef } from '../../../data/chassis_rig';
import type { RigProgram } from '../../../data/rig_program';
import { quatRotateVector } from '../../../math/quat';
import { transform, type Transform } from '../../../math/transform';
import { vec } from '../../../math/vec';
import type { RobotCharacter } from '../../robot_character';
import type { AnimProperties } from '../anim_properties';
import { LegRig, type ModelBone } from '../rig/leg_rig';
import type { LegInput } from './body';
import { LegStepping } from './stepping';

export interface RobotLegsSetup {
  robot: RobotCharacter;
  settings: ChassisAnimSettings;
  rig: ChassisRigRef;
  program: RigProgram;
  bones: readonly ModelBone[];
  /** 0 to 1, for the stepping's random parts; default Math.random. */
  random?: () => number;
}

export class RobotLegs {
  readonly rig: LegRig;
  readonly stepping: LegStepping;
  /** The rigs' input of the last frame (null before the first). */
  properties: AnimProperties | null = null;

  constructor(private readonly setup: RobotLegsSetup) {
    const { robot, settings, rig } = setup;
    this.rig = new LegRig(setup.program, setup.bones);
    const pelvis = this.rig.restBone('Pelvis');
    if (!pelvis) throw new Error('the model has no Pelvis bone');
    this.stepping = new LegStepping({
      settings,
      skeleton: this.rig,
      feet: rig,
      collision: robot.movement.collision,
      pelvisRest: pelvis.Translation,
      random: setup.random,
    });
    const jetpack = robot.jetpack;
    const before = jetpack.onJumpStarted;
    jetpack.onJumpStarted = () => {
      before?.();
      this.stepping.jumpStarted();
    };
  }

  /** A respawn: the legs start again from the reference pose. */
  reset(): void {
    this.stepping.reset();
  }

  /** One drawn frame: the bones in the mesh's space, in the model's bone
   * order. */
  update(dt: number): readonly Transform[] {
    const properties = this.stepping.update(legInput(this.setup.robot, dt));
    this.properties = properties;
    return this.rig.evaluate(properties, dt);
  }
}

/** What the animation reads of the robot this frame. */
export function legInput(robot: RobotCharacter, dt: number): LegInput {
  const m = robot.movement;
  const pose = robot.meshPose?.pose;
  if (!pose) throw new Error('the legs need the mesh pose');
  const floor = m.currentFloor;
  const falling = m.isFalling();
  const dash = robot.dash;
  const duration = Math.fround(dash.initialDuration);
  return {
    dt,
    mesh: transform([...pose.rotation], pose.location),
    location: m.location,
    right: quatRotateVector(m.componentRotation, vec(0, 1, 0)),
    velocity: m.velocity,
    moveInput: m.consumedInput,
    walking: m.isMovingOnGround(),
    flying: robot.jetpack.state === 'fly',
    floorNormal: floor.hitResult.normal,
    floorImpactNormal: floor.hitResult.impactNormal,
    walkableFloorZ: m.params.walkableFloorZ,
    maxSpeed: falling
      ? m.properties.maxFallingSpeed
      : m.properties.maxWalkingSpeed,
    dashProgress:
      dash.remaining > 0 && duration > 0 ? 1 - dash.remaining / duration : 0,
    forcedTurn: m.forcedTurn,
    forcedTurnRatio: m.forcedTurnRotationRatio,
    teleported: false,
  };
}
