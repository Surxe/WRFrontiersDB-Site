/**
 * The robot around its movement component: WRF's `ASCharacter` parts that
 * movement needs. Its `CharacterMovementUpdated` (`0x145586940`) is bound
 * to the CMC's OnCharacterMovementUpdated, so it runs once per movement
 * update at the end of PerformMovement with the update's whole time
 * (`0x14557a060`, findings step 5):
 *
 * 1. fuel regeneration (`0x14568de30`, called at `0x14557a1d3`);
 * 2. each module's tick (nothing movement-related in the MVP);
 * 3. every ability's tick (`+0x320`) in `ASCharacter::Abilities` order:
 *    the chassis module adds its `Abilities` array in index order
 *    (`0x145527370` -> `0x145578b10`), and every two-legged chassis
 *    Blueprint lists Dash Thrusters before the Jump Jet, so the dash ticks
 *    first and the Jump Jet sees its fuel spend and forces (MVP session 5).
 *    The Repulsor gear (when fitted) ticks after them: a gear module's place
 *    in the module order is unread.
 */
import { ZERO, type Vec3 } from '../math/vec';
import type { JetpackData } from '../data/jump_ability';
import type { DashData } from '../data/dash_ability';
import type { FuelResourceDefaults } from '../data/character';
import type { ChassisLevel } from '../data/chassis_level';
import type { ValueProvenance } from '../placeholders';
import { Jetpack } from './abilities/jetpack';
import { DashAbility } from './abilities/dash';
import { RepulsorAbility } from './abilities/repulsor';
import type { RepulsorData } from '../data/repulsor_ability';
import { GameplayResource } from './fuel';
import { PilotTalents } from './pilot_talents';
import type { TalentData } from '../data/pilot_talent';
import type { TunedCharacterMovement } from './tuned_movement';
import { MeshPose } from './mesh_pose/mesh_pose';
import type { ChassisAnimSettings } from '../data/chassis_anim';

/** What the mesh pose needs (display only): the chassis animation values
 * and the model's `Pelvis` pivot. */
export interface MeshPoseSetup {
  settings: ChassisAnimSettings;
  pivot: Vec3;
}

/** Where the fuel maximum comes from: the chassis's `FuelCapacity` at its
 * level (D29). */
export type ChassisFuel = Pick<
  ChassisLevel,
  'moduleId' | 'level' | 'fuelCapacity'
>;

export interface AbilityInput {
  /** The jump input is held (the Jump Jet's activation-held flag). */
  jump: boolean;
  /** The dash input is held (a press sets the dash's activation flag). */
  dash: boolean;
  /** Aim target minus capsule location: where the dash aims. */
  aim: Vec3;
  /** The Repulsor input is held (a press fires it); absent: not held. */
  repulsor?: boolean;
}

export class RobotCharacter {
  readonly fuel: GameplayResource;
  readonly jetpack: Jetpack;
  readonly dash: DashAbility;
  /** The Repulsor gear (null: not fitted). */
  readonly repulsor: RepulsorAbility | null;
  /** The visible mesh's pose (null: no model to pose). */
  readonly meshPose: MeshPose | null;
  /** The pilot's talents (none: no pilot, the MVP's robot). */
  readonly talents: PilotTalents;
  /** Runs at the start of `characterMovementUpdated`, before the abilities
   * tick: where the game updates the camera arm and traces the aim
   * (`0x145586940`: the arm, then `0x14569fb20`, then `0x14557a060`;
   * findings/techs-linux-2026-12-04.md section 5). The session sets
   * `dash.aim` here. */
  onBeforeAbilities: ((deltaSeconds: number) => void) | null = null;
  /** Time since this robot spawned, s (the spawn lock's timer). */
  sinceSpawn = 0;

  constructor(
    readonly movement: TunedCharacterMovement,
    private readonly fuelDefaults: FuelResourceDefaults,
    jetpack: JetpackData,
    dash: DashData,
    /** The fuel maximum: the chassis's FuelCapacity at its level, in place
     * of BP_Character's MaxValue (D29, firing range F1). */
    private readonly chassisFuel: ChassisFuel,
    meshPose: MeshPoseSetup | null = null,
    /** The Repulsor gear's values (null: not fitted). */
    repulsor: RepulsorData | null = null,
    /** `SpawnDuration` (`BP_Character` 3.0 s): the spawn lock after each
     * spawn (findings/static-gaps.md section 8). Null: no lock (a robot
     * that spawned long before, as in the firing-range takes). */
    readonly spawnDuration: number | null = null,
    /** The pilot's talents (data/pilot_talent.ts); empty: no pilot. */
    talents: readonly TalentData[] = []
  ) {
    this.fuel = new GameplayResource(
      chassisFuel.fuelCapacity,
      fuelDefaults.RegenPerSecond
    );
    this.jetpack = new Jetpack(movement, this.fuel, jetpack);
    this.dash = new DashAbility(movement, this.fuel, dash);
    this.repulsor = repulsor ? new RepulsorAbility(movement, repulsor) : null;
    this.talents = new PilotTalents(movement, talents);
    if (this.repulsor)
      this.repulsor.onActivated = () => this.talents.gearActivated();
    movement.onMovementUpdated = (dt) => this.characterMovementUpdated(dt);
    this.meshPose = meshPose
      ? new MeshPose(movement, meshPose.settings, meshPose.pivot)
      : null;
    const pose = this.meshPose;
    if (pose) {
      movement.onPhysicsRotation = (dt) => pose.afterRotation(dt);
      this.jetpack.onJumpStarted = () => pose.jumpStarted();
    }
  }

  /** One movement update: the abilities read the input first (the
   * activation request), then the CMC moves and, at its end, calls
   * `characterMovementUpdated`. The mesh pose's reaction runs before the
   * movement tick and its sway and location after it (the movement tick
   * `0x1455a69b0`); its rotation runs inside, from the PhysicsRotation
   * hook. */
  update(deltaSeconds: number, inputVector: Vec3, input: AbilityInput): void {
    const locked = this.spawnLocked;
    this.setSpawnBlockers(locked);
    this.jetpack.activationHeld = input.jump;
    this.dash.setInput(input.dash);
    this.dash.aim = input.aim;
    this.repulsor?.setInput(input.repulsor ?? false);
    const dt = Math.fround(deltaSeconds);
    this.meshPose?.beforeMovement(dt);
    // IsMoveInputIgnored: AddMovementInput is dropped (Pawn.cpp:817).
    this.movement.performMovement(deltaSeconds, locked ? ZERO : inputVector);
    this.meshPose?.afterMovement(dt);
    // The world's timer manager, after the frame's movement (talents'
    // lifetimes; rules/pilot_talents.ts).
    this.talents.tickTimers(deltaSeconds);
    this.sinceSpawn += deltaSeconds;
  }

  /**
   * The spawn lock (`ASCharacter::BeginPlay` `0x14557dc60` until the
   * one-shot `SpawnDuration` timer runs `0x145587b60`): the character
   * holds its InputBlockers, RotationBlockers and CharacterBlockers and
   * blocks every ability. Move input is ignored (`IsMoveInputIgnored`
   * `0x1455956e0`), so WRF's GetMaxSpeed is 0; the abilities cannot leave
   * Inactive (`0x1452d9a80`: "and not blocked"); the capsule still falls.
   * Ends with the first update that starts `SpawnDuration` after the spawn
   * (the timer's frame within the world tick is not modelled).
   */
  get spawnLocked(): boolean {
    return this.spawnDuration !== null && this.sinceSpawn < this.spawnDuration;
  }

  private setSpawnBlockers(locked: boolean): void {
    this.movement.moveInputIgnored = locked;
    this.jetpack.blocked = locked;
    this.dash.blocked = locked;
    if (this.repulsor) this.repulsor.blocked = locked;
  }

  /** `ASCharacter::CharacterMovementUpdated` (`0x14557a060`). */
  characterMovementUpdated(deltaSeconds: number): void {
    this.onBeforeAbilities?.(deltaSeconds);
    this.fuel.regenerate(deltaSeconds);
    this.dash.tick(deltaSeconds);
    this.jetpack.tick(deltaSeconds);
    if (this.repulsor) {
      // GetActorTarget: the same aim point the dash reads, traced this
      // update (onBeforeAbilities).
      this.repulsor.aim = this.dash.aim;
      this.repulsor.tick(deltaSeconds);
    }
  }

  /** A new robot at `location` facing `yaw` (UE degrees): full fuel, Jump
   * Jet and dash inactive, the Blueprint's gravity scale. The mesh pose
   * starts aligned with the capsule. */
  respawn(location: Vec3, yaw = 0): void {
    this.dash.reset();
    this.repulsor?.reset();
    this.talents.reset();
    this.jetpack.reset();
    this.fuel.reset();
    this.movement.teleport(location);
    this.movement.setYaw(yaw);
    this.meshPose?.reset();
    this.sinceSpawn = 0;
    this.setSpawnBlockers(this.spawnLocked);
  }

  provenance(): ValueProvenance[] {
    const d = this.jetpack.data;
    const f = this.fuelDefaults;
    const j = this.jetpack;
    const s = this.movement.params;
    const defaulted =
      d.defaulted.length > 0
        ? `; absent, C++ defaults (0x14530da60): ${d.defaulted.join(', ')}`
        : '';
    const cf = this.chassisFuel;
    return [
      ...(this.meshPose?.provenance() ?? []),
      {
        name: 'Jump Jet',
        value: `${j.state}${j.state === 'jump' ? ` (${j.jumpTimeRemaining.toFixed(2)} s left)` : ''}; Jump ${d.jumpTime} s at ${d.jetpackJumpAccelerationForce / s.mass} cm/s2, cost ${d.jumpFuelCost}; Fly from fuel ${d.fuelCostToStartAirborne}, ${d.fuelUsagePerSecond}/s`,
        source: 'data',
        note: `Ability.json ${d.id} (findings step 5 states and thrust)${defaulted}`,
      },
      {
        name: 'Jump cooldown',
        value: 'none',
        source: 'finding',
        note: `in game jumping has no cooldown (Ethan, D16); the data's ${d.cooldown ? `${d.cooldown.seconds} s ${d.cooldown.policy}` : 'none'} is not applied`,
      },
      ...this.dashProvenance(),
      ...this.repulsorProvenance(),
      ...this.talents.provenance(),
      {
        name: 'Mass',
        value: `${s.mass} kg`,
        source: 'finding',
        note: 'stock CMC constructor; neither WRF nor BP_Character writes it (step 5); forces and impulses divide by it',
      },
      {
        name: 'Gravity scale now',
        value: `${s.gravityScale} (last write: ${j.gravityWriter})`,
        source: 'finding',
        note:
          j.gravityWriter === 'BP_Character'
            ? "BP_Character's 1.2 until the first Jump's power ends: measured (firing range G1, G1b)"
            : 'the native jetpack writes 0 on Fly entry and 1.0 on the Jump and Fly exits, and nothing resets it: falls after a Jump or Fly fit 1400 cm/s2 (firing range G2, J1)',
      },
      {
        name: 'Fuel',
        value: `${this.fuel.value.toFixed(2)} / ${this.fuel.maxValue}, +${f.RegenPerSecond}/s${this.fuel.regenBlockers.active ? ` (blocked: ${this.fuel.regenBlockers.list().join(', ')})` : ''}`,
        source: 'data',
        note: `Character.json ${f.id}.gameplay_resources[Fuel]; starts full, regenerates unless a blocker holds (step 5)`,
      },
      {
        name: 'Fuel maximum',
        value: `${cf.fuelCapacity} (chassis FuelCapacity at level ${cf.level})`,
        source: 'finding',
        note: `Module.json ${cf.moduleId} module_scalars FuelCapacity at level ${cf.level}, replacing BP_Character's MaxValue ${f.MaxValue}: measured, firing range F1 2026-11-29 (D29); the native writer is unread`,
      },
    ];
  }

  private repulsorProvenance(): ValueProvenance[] {
    const r = this.repulsor;
    if (!r) return [];
    const d = r.data;
    const per = (v: number) => (v / this.movement.params.mass).toFixed(1);
    const last = r.lastImpulse;
    return [
      {
        name: 'Repulsor',
        value: `level ${d.level}: ${per(d.impulsePower)} cm/s away from the aim point, level, + ${per(d.minVerticalImpulsePower)} cm/s up${last ? `; last (${per(last.x)}, ${per(last.y)}, ${per(last.z)}) cm/s, ${r.fired} fired` : ''}`,
        source: 'data',
        note: `Ability.json ${d.id} ImpulsePower ${d.base.impulsePower}, MinVerticalImpulsePower ${d.base.minVerticalImpulsePower}, x ${d.scale.toFixed(6)} (Module.json ${d.moduleId} PrimaryParameter ${d.primaryParameter} / ${d.primaryParameterLevel1} at level 1, bSyncOwnerKickbackFromProjectileAndScaler); SetMovementMode(Falling) + AddImpulse / Mass (findings/repulsor-2026-12-07.md)`,
      },
      {
        name: 'Repulsor charges',
        value: 'always ready (E)',
        source: 'placeholder',
        note: `the game has ${d.maxCharges ?? '?'} charges and a ${d.cooldown} s cooldown at level ${d.level}; not applied (Ethan, 2026-12-07)`,
      },
    ];
  }

  private dashProvenance(): ValueProvenance[] {
    const dash = this.dash;
    const d = dash.data;
    const m = this.movement;
    const defaulted =
      d.defaulted.length > 0
        ? `; absent, C++ defaults (0x1452cdc80): ${d.defaulted.join(', ')}`
        : '';
    const running = dash.actions
      .filter((a) => a.started && !a.finished)
      .map((a) => a.data.index);
    const modifiers = m.maxSpeedChannel.modifiers();
    const dir = dash.direction;
    return [
      {
        name: 'Dash Thrusters',
        value: `${dash.state}${dash.isActive ? ` (${dash.elapsed().toFixed(2)} of ${d.initialDuration} s, actions ${running.join(', ') || 'none'} running)` : ''}; cost ${d.usageFuelCost} over ${d.fuelConsumptionDuration} s, needs ${dash.startFuel} to start; ${d.actions.length} actions`,
        source: 'data',
        note: `Ability.json ${d.id} (actions merged over BP_Ability_DashDefault; findings step 6, session 5's state machine)${defaulted}`,
      },
      {
        name: 'Dash cooldown',
        value: `${dash.cooldown} s from activation${dash.cooldownRemaining > 0 ? ` (${dash.cooldownRemaining.toFixed(2)} s left)` : ''}`,
        source: 'finding',
        note: `the HUD's 1.2 s (72 frames, Loki and Tyr, Gearhead on or off); Ability.json says ${d.cooldown} s, cause unknown (known gap). USAbility's CooldownPolicy default 0 starts it when the active state starts (0x1452cefe0)`,
      },
      {
        name: 'Dash direction',
        value: dash.isActive
          ? `(${dir.x.toFixed(3)}, ${dir.y.toFixed(3)}, ${dir.z.toFixed(3)})`
          : 'set when a dash starts',
        source: 'finding',
        note: "0x1452d7e30's player path from AimTarget - capsule (the traced crosshair point, camera/aim_trace.ts); firing range D1 (ground W, D, S and none along the camera yaw, never upward in the air) and D1b (downward air dashes land within 5 frames)",
      },
      {
        name: 'Dash top speed',
        value:
          modifiers.length > 0
            ? `MaxSpeedChannel: ${m.maxSpeedChannel.describe()} now`
            : 'MaxSpeedChannel unmodified now',
        source: 'finding',
        note: "the first action's MaxSpeedModifier (Add) adds to the channel after any Multiply and Grow (stat_channel.ts, findings/talent-buffs-2026-12-08.md); measured (firing range D2, Loki: 116 km/h to a 200-201 km/h peak)",
      },
      {
        name: 'Dash key',
        value: 'Left Shift',
        source: 'finding',
        note: "the game's default binding (firing-range item K1, Ethan 2026-11-22); Enhanced Input's Started sets the activation flag, Completed clears it (0x1455786e0, 0x145589ea0; findings/static-gaps.md section 6)",
      },
    ];
  }
}
