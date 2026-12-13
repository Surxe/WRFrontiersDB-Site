/**
 * A drivable movement session: the tuned character movement for one
 * chassis on a collision world. Plain data in (parsed data tables, input
 * state, frame time), plain data out (positions, velocity, mode, timings),
 * so the map viewer's adapter only draws.
 *
 * Timestep: like the game (findings step 3), one movement update per frame
 * with that frame's time, clamped by the world to 0.4 s
 * (engine/world_tick.ts), which the engine splits into float substeps of at
 * most MaxSimulationTimeStep. A fixed step (with interpolation) is available for
 * experiments.
 */
import { add, lerp, sub, type Vec3 } from './math/vec';
import { parseChassis } from './data/chassis';
import { parseChassisLevel, type ChassisLevel } from './data/chassis_level';
import { parseMovementType, type MovementType } from './data/movement_type';
import { parseJetpack } from './data/jump_ability';
import { parseDash, type DashData } from './data/dash_ability';
import { parseRepulsor, type RepulsorData } from './data/repulsor_ability';
import { parseTalent, type TalentData } from './data/pilot_talent';
import type { FuelResourceDefaults } from './data/character';
import type { Capsule, CollisionWorld, QueryStats } from './collision/world';
import type { StockParams } from './engine/stock_params';
import { fixupDeltaSeconds } from './engine/world_tick';
import { inputVector, type InputState } from './input/input_state';
import {
  chassisTorso,
  parseTorsoCamera,
  torsoName,
  type CameraRig,
  type CameraRigKind,
  type TorsoCamera,
} from './data/torso_camera';
import {
  DEFAULT_FOV,
  placeCamera,
  type CameraPlacement,
} from './camera/spring_arm';
import { CameraSpring } from './camera/camera_spring';
import { easeArmRotation } from './camera/rotation_lag';
import { CameraShakes, type CameraView } from './camera/camera_shake';
import {
  mirroredRig,
  shoulderSide,
  type ShoulderSign,
} from './camera/shoulder';
import type { Rotator } from './math/ue_rotation';
import type { CameraSpringData } from './data/camera_spring';
import type { LandedCameraShake } from './data/camera_shake';
import { traceAim, type AimTrace } from './camera/aim_trace';
import { FixedStep } from './sim/fixed_step';
import {
  blendForMobility,
  MovementProperties,
} from './rules/movement_properties';
import {
  TunedCharacterMovement,
  UNAPPLIED,
  type TuningInput,
} from './rules/tuned_movement';
import { RobotCharacter, type MeshPoseSetup } from './rules/robot_character';
import type { JetpackData } from './data/jump_ability';
import type { UnappliedField, ValueProvenance } from './placeholders';

export interface SessionOptions {
  collision: CollisionWorld;
  /** Parsed `Objects/MovementType.json`. */
  movementTypes: Readonly<Record<string, unknown>>;
  /** Parsed `Objects/CharacterModule.json`. */
  characterModules: Readonly<Record<string, unknown>>;
  /** Parsed `Objects/Module.json`. */
  modules: Readonly<Record<string, unknown>>;
  /** Parsed `Objects/Ability.json` (the Jump Jet and the dash). */
  abilities: Readonly<Record<string, unknown>>;
  /** BP_Character's fuel resource (`Character.json`). */
  fuel: FuelResourceDefaults;
  chassisId: string;
  /** The chassis module's upgrade level; null for its highest. */
  level: number | null;
  /** Use this one tier instead of the game's Mobility blend (experiments). */
  tierOverride: number | null;
  capsule: Capsule;
  /** Fixed step length, s; null steps once per frame, as the game does. */
  stepSeconds: number | null;
  /** The Repulsor gear, fitted: parsed `Objects/ModuleStat.json` (its
   * level scale) and the gear's level (null: its highest). Absent or null:
   * no Repulsor. */
  repulsor?: {
    moduleStats: Readonly<Record<string, unknown>>;
    level: number | null;
  } | null;
  /** The pilot's talents: parsed `Objects/PilotTalent.json` and the
   * talent ids (data/pilot_talent.ts). Absent or null: no pilot (the MVP's
   * robot; drive mode passes none until Ethan decides the UI). */
  talents?: {
    pilotTalents: Readonly<Record<string, unknown>>;
    ids: readonly string[];
  } | null;
  /** Where the capsule's center starts, UE cm. */
  spawn: Vec3;
  /** `BP_Character`'s `SpawnDuration`, s: the spawn lock after every spawn
   * and respawn (data/character.ts `parseSpawnDuration`). Absent or null:
   * no lock (tests replaying a robot that spawned long before). */
  spawnDuration?: number | null;
  /** The capsule's starting yaw, UE degrees (the spawn pin's); default 0. */
  spawnYaw?: number;
  /** Engine parameters that differ from UE's defaults (world_setup.ts). */
  params: Partial<StockParams>;
  /** AWorldSettings::KillZ, cm (world_setup.ts). */
  killZ: number;
  /** Labelled values the caller chose (overrides, placeholders). */
  values: readonly ValueProvenance[];
  /** The visible mesh's pose inputs; null or absent: no model posed. */
  meshPose?: MeshPoseSetup | null;
  /** The torso whose camera rig places the camera (a CharacterModule
   * id); null or absent: the chassis's own torso. */
  torsoId?: string | null;
  /** BP_Character's camera spring (`Character.json`). */
  cameraSpring: CameraSpringData;
  /** BP_Character's landing camera shake (`Character.json`); null or absent:
   * none (the view only, the movement and the aim do not read it). */
  landedCameraShake?: LandedCameraShake | null;
  /** Which of the torso's rigs: the shoulder camera (`side`, the game's
   * default view) or the centre camera; absent: `side`. */
  cameraRig?: CameraRigKind;
}

/** The control rotation the input carries (roll 0). */
const controlRotation = (input: InputState): Rotator => ({
  pitch: input.viewPitch,
  yaw: input.viewYaw,
  roll: 0,
});

export interface FrameStats {
  /** The capsule was below KillZ at the start of the update: UE's
   * FellOutOfWorld; the session respawned it. */
  fellOutOfWorld: boolean;
  steps: number;
  alpha: number;
  /** Time spent simulating this frame, ms (queries included). */
  simMs: number;
  queries: QueryStats;
}

export class MovementSession {
  readonly movement: TunedCharacterMovement;
  readonly robot: RobotCharacter;
  readonly jetpack: JetpackData;
  readonly dash: DashData;
  readonly repulsor: RepulsorData | null;
  readonly talents: readonly TalentData[];
  readonly chassisId: string;
  readonly movementType: MovementType;
  readonly chassisLevel: ChassisLevel;
  private tierOverride: number | null;
  private readonly loop: FixedStep | null;
  private previous: Vec3;
  /** Where respawns go (the spawn pin chosen last). */
  private spawn: { location: Vec3; yaw: number };
  readonly torsoCamera: TorsoCamera;
  private rigKind: CameraRigKind;
  /** The base socket offset's Y sign (camera/shoulder.ts): -1 after a
   * shoulder swap; every spawn and rig switch puts back the torso's own. */
  private socketSign: ShoulderSign = 1;
  private readonly spring: CameraSpring;
  /** The player camera's shakes: the drawn view only. */
  readonly shakes = new CameraShakes();
  /** The arm's PreviousDesiredRot: its eased rotation after the last
   * movement update (camera/rotation_lag.ts); null until the first, and
   * after a respawn or a rig switch. */
  private armRotation: Rotator | null = null;
  /** The arm's own rotation (GetTargetRotation): the control rotation the
   * last movement update gave it; null when armRotation is. */
  private armTarget: Rotator | null = null;
  /** The camera and aim trace of the last update (null before the first). */
  lastCamera: CameraPlacement | null = null;
  lastAim: AimTrace | null = null;
  /** The focused actor's root location (aim convergence); none in drive
   * mode. */
  focus: Vec3 | null = null;

  constructor(private readonly options: SessionOptions) {
    const chassis = parseChassis(options.characterModules, options.chassisId);
    this.chassisId = chassis.id;
    this.movementType = parseMovementType(
      options.movementTypes,
      chassis.movementTypeId
    );
    this.chassisLevel = parseChassisLevel(
      options.modules,
      options.chassisId,
      options.level
    );
    this.tierOverride = options.tierOverride;
    this.jetpack = parseJetpack(
      options.abilities,
      options.characterModules,
      options.chassisId
    );
    this.dash = parseDash(
      options.abilities,
      options.characterModules,
      options.chassisId
    );
    this.repulsor = options.repulsor
      ? parseRepulsor(
          options.abilities,
          options.characterModules,
          options.modules,
          options.repulsor.moduleStats,
          options.repulsor.level
        )
      : null;
    this.talents = options.talents
      ? options.talents.ids.map((id) =>
          parseTalent(options.talents!.pilotTalents, id)
        )
      : [];
    const torsoId =
      options.torsoId ??
      chassisTorso(options.characterModules, options.chassisId);
    if (!torsoId) {
      throw new Error(`${options.chassisId}: no torso of its own; pick one`);
    }
    this.torsoCamera = parseTorsoCamera(options.characterModules, torsoId);
    this.rigKind = options.cameraRig ?? 'side';
    // rig() fails loudly for a torso without that rig.
    this.spring = new CameraSpring(
      options.cameraSpring,
      options.spawn,
      this.rig().targetOffset
    );
    this.movement = new TunedCharacterMovement(
      options.collision,
      options.capsule,
      options.spawn,
      this.tuning(),
      options.params
    );
    this.robot = new RobotCharacter(
      this.movement,
      options.fuel,
      this.jetpack,
      this.dash,
      this.chassisLevel,
      options.meshPose ?? null,
      this.repulsor,
      options.spawnDuration ?? null,
      this.talents
    );
    const landed = options.landedCameraShake;
    if (landed)
      this.movement.onLanded = () =>
        this.shakes.landed(landed, this.movement.lastUpdateVelocity.z);
    this.spawn = { location: options.spawn, yaw: options.spawnYaw ?? 0 };
    this.robot.respawn(this.spawn.location, this.spawn.yaw);
    this.loop =
      options.stepSeconds === null ? null : new FixedStep(options.stepSeconds);
    this.previous = this.movement.location;
    options.collision.takeStats();
  }

  private tuning(): TuningInput {
    const type = this.movementType;
    const level = this.chassisLevel;
    const override = this.tierOverride;
    if (override !== null && (override < 0 || override >= type.tiers.length)) {
      throw new Error(`${type.id} has no tier ${override}`);
    }
    const blend =
      override === null
        ? blendForMobility(type, level.mobility)
        : { lower: override, upper: override, alpha: 0 };
    const properties = new MovementProperties(type, blend, level.maxSpeed);
    const tierSource: ValueProvenance =
      override === null
        ? {
            name: 'Tiers',
            value: properties.describe(),
            source: 'finding',
            note: `Mobility ${level.mobility} at level ${level.level} of ${level.maxLevel} (${level.moduleId}), blended (step 2)`,
          }
        : {
            name: 'Tiers',
            value: properties.describe(),
            source: 'placeholder',
            note: `override; the game blends by Mobility (${level.mobility} at level ${level.level}); key 0 returns to it`,
          };
    return { properties, tierSource, airControl: this.jetpack.airControl };
  }

  /** The one tier in use (null: the game's Mobility blend). */
  get tier(): number | null {
    return this.tierOverride;
  }

  /** Use one tier (null: back to the game's Mobility blend). */
  setTierOverride(index: number | null): void {
    if (
      index !== null &&
      (index < 0 || index >= this.movementType.tiers.length)
    )
      return;
    this.tierOverride = index;
    this.movement.setTuning(this.tuning());
  }

  /** The camera rig in use, its socket mirrored after a shoulder swap. */
  rig(): CameraRig {
    const rig = this.torsoCamera[this.rigKind];
    if (!rig) {
      throw new Error(`${this.torsoCamera.id}: no ${this.rigKind} camera rig`);
    }
    return mirroredRig(rig, this.socketSign);
  }

  /** GetShoulderCameraPositionSide: +1 right, -1 left (the centre rig's
   * socket Y is 0 in every torso: +1). */
  get shoulderSide(): ShoulderSign {
    return shoulderSide(this.rig());
  }

  /**
   * Swap the shoulder, as a tap of the game's Z does
   * (SwitchViewShoulderCanceled, 0x1455a5bb0; camera/shoulder.ts): the
   * socket offset's Y is negated, a cut. Stock UpdateDesiredArmLocation,
   * run by the setter without lag, leaves PreviousDesiredRot at the arm's
   * own rotation, the control rotation of the last movement update, so the
   * lag restarts from there; the camera spring is untouched. In the centre
   * rig (socket Y 0) nothing visible changes. Call it between updates (the
   * game handles input before the movement tick).
   */
  swapShoulder(): void {
    this.socketSign = this.socketSign === 1 ? -1 : 1;
    this.armRotation = this.armTarget;
  }

  get cameraRigKind(): CameraRigKind {
    return this.rigKind;
  }

  /** Switch between the shoulder and the centre camera (ignored when the
   * torso lacks that rig). */
  setCameraRig(kind: CameraRigKind): void {
    if (!this.torsoCamera[kind] || kind === this.rigKind) return;
    this.rigKind = kind;
    // The game's switch (holding Z, SwitchViewShoulderTriggered 0x1455a5c10)
    // re-applies the torso's rig (0x1455a9310), so the side rig is back on
    // the right shoulder, then resets the camera (0x1453f8470): the lag
    // starts afresh and the spring starts at the capsule's top.
    this.socketSign = 1;
    this.resetCamera(this.movement.location);
  }

  /**
   * The game's camera reset, `0x1453f8470` (a rig switch, BeginPlay, the
   * spawn lock's end; camera-shoulder-verify-2026-12-11.md): the arm is set
   * to the capsule's top (root + GetScaledCapsuleHalfHeight) with no
   * velocity, so the spring carries it up to its rest over about a second
   * (the pull-back the 2026-12-10 takes show), and to the control rotation
   * before a lag-free update (the lag starts afresh).
   */
  private resetCamera(root: Vec3): void {
    const top = add(root, { x: 0, y: 0, z: this.movement.capsule.halfHeight });
    this.spring.resetAt(root, top);
    this.armRotation = null;
    this.armTarget = null;
  }

  /** The rotation the camera looks along: the arm's eased rotation
   * (rotation lag), or the view itself before the first update. */
  cameraRotation(input: InputState): Rotator {
    return this.armRotation ?? controlRotation(input);
  }

  /** The camera with the pawn root drawn at `location` (the spring's arm
   * moves along), probe included: along the eased rotation, with the
   * pitch curves at the control pitch. */
  camera(location: Vec3, input: InputState): CameraPlacement {
    return placeCamera(
      add(this.spring.arm, sub(location, this.movement.location)),
      this.cameraRotation(input),
      this.rig(),
      this.options.collision,
      input.viewPitch
    );
  }

  /** The view to draw with the pawn root at `location`: the camera with
   * the landing's shake on it, as the player's camera manager makes it. The
   * rotation lag's small roll is left out (camera/known_gaps.ts). */
  view(location: Vec3, input: InputState): CameraView {
    const { pitch, yaw } = this.cameraRotation(input);
    return this.shakes.apply({
      location: this.camera(location, input).location,
      rotation: { pitch, yaw, roll: 0 },
      fov: DEFAULT_FOV,
    });
  }

  /** Simulate `frameSeconds` with this frame's input. */
  update(frameSeconds: number, input: InputState): FrameStats {
    const began = performance.now();
    // The input handler runs before the movement tick: the mode it sees is
    // the one the last update left (falling: the view's pitch counts).
    const direction = inputVector(input, this.movement.isFalling());
    const view = { pitch: input.viewPitch, yaw: input.viewYaw };
    // As the game, at the end of each movement update
    // (ASCharacter::CharacterMovementUpdated, 0x145586940): the camera arm
    // takes this frame's view and is updated, the aim is traced from it,
    // and only then do the abilities tick, so a dash starting now aims from
    // where the robot and the camera are after this frame's move
    // (findings/techs-linux-2026-12-04.md section 5). Drive mode then draws
    // the same camera the aim was traced from. The arm's update
    // (0x1454098a0) moves the spring in the control rotation's yaw frame,
    // then eases its rotation toward the control rotation (rotation lag);
    // the camera and the aim use the eased rotation, the move input the
    // control rotation (findings/rotation-lag-2026-12-07.md).
    let traced = false;
    this.robot.onBeforeAbilities = (dt) => {
      this.spring.update(
        dt,
        this.movement.location,
        view,
        this.rig().targetOffset
      );
      const target = controlRotation(input);
      this.armTarget = target;
      this.armRotation = easeArmRotation(
        this.armRotation ?? target,
        target,
        dt
      );
      this.traceAim(input);
      traced = true;
    };
    const abilities = {
      jump: input.jump,
      dash: input.dash,
      repulsor: input.repulsor ?? false,
      aim: this.robot.dash.aim,
    };
    // UCharacterMovementComponent::TickComponent checks CheckStillInWorld
    // before moving: below KillZ the pawn falls out of the world. The game
    // then destroys the robot; respawning stands in for what follows.
    const fellOutOfWorld = this.movement.location.z < this.options.killZ;
    if (fellOutOfWorld) this.respawn();
    let steps = 0;
    let alpha = 1;
    const wasLocked = this.robot.spawnLocked;
    try {
      if (this.loop) {
        // (The experiment's own clamp, sim/fixed_step.ts, not the game's.)
        ({ steps, alpha } = this.loop.advance(frameSeconds, (step) => {
          this.previous = this.movement.location;
          this.robot.update(step, direction, abilities);
        }));
      } else if (frameSeconds > 0) {
        // As the game: the world clamps the frame (0.4 s), then movement
        // splits it into float sub-steps.
        this.previous = this.movement.location;
        this.robot.update(
          fixupDeltaSeconds(frameSeconds),
          direction,
          abilities
        );
        steps = 1;
      }
    } finally {
      this.robot.onBeforeAbilities = null;
    }
    // The spawn lock's timer (0x145587b60) ends in the camera reset; timers
    // run after the frame's movement, so the next update starts from it.
    if (wasLocked && !this.robot.spawnLocked)
      this.resetCamera(this.movement.location);
    // No movement update this frame (a zero-length frame, or the fixed
    // step's accumulator not full): the camera and the aim still follow
    // the view.
    if (!traced) this.traceAim(input);
    // The camera manager runs last in the frame, with the frame's time.
    if (frameSeconds > 0) this.shakes.update(fixupDeltaSeconds(frameSeconds));
    return {
      fellOutOfWorld,
      steps,
      alpha,
      simMs: performance.now() - began,
      queries: this.options.collision.takeStats(),
    };
  }

  /** Place the camera on the arm as it is and trace the aim from it
   * (`0x14569fb20`); the dash aims at the point from the capsule. */
  private traceAim(input: InputState): void {
    const here = this.movement.location;
    const camera = this.camera(here, input);
    const aim = traceAim(
      this.options.collision,
      camera.location,
      camera.forward,
      here,
      this.focus
    );
    this.lastCamera = camera;
    this.lastAim = aim;
    this.robot.dash.aim = sub(aim.point, here);
  }

  /** The capsule's center to draw (between the last two fixed steps). */
  renderLocation(alpha: number): Vec3 {
    return lerp(this.previous, this.movement.location, alpha);
  }

  /** A new robot at the current spawn point (T, and below KillZ). */
  respawn(): void {
    const { location, yaw } = this.spawn;
    this.robot.respawn(location, yaw);
    // A new robot: BeginPlay (0x14557dc60) applies the torso's rig, so it
    // starts on the right shoulder (camera/shoulder.ts), and resets the
    // camera (0x1453f8470).
    this.socketSign = 1;
    this.resetCamera(location);
    this.shakes.clear();
    this.previous = location;
    this.loop?.reset();
  }

  /** Make `location` (the capsule's centre) facing `yaw` the spawn point,
   * and respawn there. */
  respawnAt(location: Vec3, yaw: number): void {
    this.spawn = { location, yaw };
    this.respawn();
  }

  /** "per frame" or the fixed step's length. */
  describeTimestep(): string {
    return this.loop
      ? `fixed ${(this.loop.stepSeconds * 1000).toFixed(1)} ms`
      : 'per frame';
  }

  values(): ValueProvenance[] {
    return [
      ...this.movement.provenance(),
      ...this.robot.provenance(),
      ...this.cameraValues(),
      ...this.options.values,
      ...this.spawnLockValues(),
      {
        name: 'Below KillZ',
        value: 'respawn',
        source: 'assumed',
        note: "UE's FellOutOfWorld destroys the robot; what WRF does next (death, respawn timer) is not modelled",
      },
    ];
  }

  private spawnLockValues(): ValueProvenance[] {
    const d = this.robot.spawnDuration;
    if (d === null) return [];
    return [
      {
        name: 'Spawn lock',
        value: `${d} s after each spawn${this.robot.spawnLocked ? ` (${(d - this.robot.sinceSpawn).toFixed(1)} s left)` : ''}: no move input, no abilities; the capsule falls`,
        source: 'finding',
        note: 'Character.json BP_Character.0 spawn_duration; ASCharacter::BeginPlay (0x14557dc60) blocks input, rotation and abilities until its timer (0x145587b60); IsMoveInputIgnored (0x1455956e0) makes GetMaxSpeed 0 (findings/static-gaps.md section 8)',
      },
    ];
  }

  private cameraValues(): ValueProvenance[] {
    const torso = this.torsoCamera;
    const rig = this.rig();
    const own = this.options.torsoId == null;
    const cam = this.lastCamera;
    const aim = this.lastAim;
    const o = rig.socketOffset;
    const t = rig.targetOffset;
    return [
      {
        name: 'Torso',
        value: `${torsoName(torso.id) ?? torso.id}${own ? " (the chassis's own)" : ''}`,
        source: own ? 'placeholder' : 'data',
        note: own
          ? "no torso chosen: the chassis's own torso stands in for the build (torso= picks one)"
          : `torso= choice, CharacterModule.json ${torso.id}`,
      },
      {
        name: 'Camera rig',
        value: `${this.rigKind === 'side' ? `${this.shoulderSide === 1 ? 'right' : 'left'} shoulder (Camera3PSide)` : 'centre (Camera3PCentral)'}: arm ${rig.targetArmLength}, socket (${o.x}, ${o.y}, ${o.z}), target offset (${t.x}, ${t.y}, ${t.z})${cam ? `; now arm ${cam.armLength.toFixed(0)}, socket Z ${cam.socketOffset.z.toFixed(0)}${cam.probeHit ? ', probe hit' : ''}` : ''}`,
        source: 'assumed',
        note: `CharacterModule.json ${torso.id}.camera_parameters, curves ${rig.curveIds.join(', ')}; on WRF's camera spring (0x14556e040). Z as the game: a tap swaps the shoulder (the socket's Y mirrored, a cut), held 0.5 s switches shoulder/centre (V switches at once); findings/camera-shoulder-swap-2026-12-10.md`,
      },
      {
        name: 'Field of view',
        value: '73.74 degrees vertical (106.26 horizontal at 16:9)',
        source: 'finding',
        note: 'stock DefaultFOV 90 at 4:3, AspectRatio_MaintainYFOV in DefaultEngine.ini; measured in D1b (findings/d1b-lane-floor-2026-12-02.md)',
      },
      ...this.shakeValues(),
      {
        name: 'Aim point',
        value: aim
          ? `${aim.hit ? 'hit' : 'no hit, trace end'} at ${(Math.hypot(...Object.values(sub(aim.point, this.movement.location))) / 100).toFixed(1)} m from the capsule`
          : 'traced every update',
        source: 'assumed',
        note: "STargetComponent::CalculateTarget (0x14567c710): a line trace along the camera view from the robot's depth to 2 km; the dash aims at it (findings/aim-point-and-camera.md)",
      },
    ];
  }

  private shakeValues(): ValueProvenance[] {
    const s = this.options.landedCameraShake;
    if (!s) return [];
    return [
      {
        name: 'Landing camera shake',
        value: `${s.shake.id} from ${s.minSpeed} cm/s down, ${s.lightShake.id} from ${s.minSpeedLight}${this.shakes.playing ? ` (${this.shakes.playing} playing)` : ''}`,
        source: 'data',
        note: 'Character.json BP_Character.0 landed_camera_shake; ASCharacter::Landed (0x145595c00), the stock shake patterns; the view only, not the aim (findings/jump-reaction-2026-12-12.md)',
      },
    ];
  }

  unapplied(): readonly UnappliedField[] {
    return UNAPPLIED;
  }
}
