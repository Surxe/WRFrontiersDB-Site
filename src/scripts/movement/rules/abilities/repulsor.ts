/**
 * The Repulsor gear's kickback on its owner (static read of build
 * 5886399475557598571, findings/repulsor-2026-12-07.md). Only the part that
 * moves the robot is ported: the projectile that pushes and damages
 * enemies has no effect on the owner.
 *
 * `BP_Ability_Repulsor_C::DoActivate` (Blueprint, not calling the native
 * parent) runs `OnActivationKickback`:
 *
 * ```
 * dir     = Vector_Normal2D(GetActorLocation() - GetActorTarget(owner), 0.0001)
 * impulse = USDamageUtils::GetImpulseByVerticalPower(dir, float(ImpulsePower),
 *             float(VerticalImpulsePowerRatio), float(MinVerticalImpulsePower))
 * USDamageUtils::Push(owner, impulse)
 * ```
 *
 * - `GetActorTarget` (`0x145688320` -> `0x14568be80`) is the
 *   `STargetComponent`'s `AimTarget`: the point the dash aims at
 *   (camera/aim_trace.ts). So the push is level, straight away from the
 *   crosshair's point, whatever the view's pitch.
 * - `GetImpulseByVerticalPower` (`0x1455d2e00`): `P = double(power)`,
 *   `v = float(max(min(P * dir.z * ratio, P), min))`, impulse
 *   `(P dir.x, P dir.y, v)`. `dir.z` is 0, so `v` is the minimum.
 * - `Push` (`0x1455dfcc0`): the owner's CharacterMovementComponent,
 *   `SetMovementMode(MOVE_Falling)` (slot `0x658`, WRF's override), then
 *   `AddImpulse(impulse, false)` (slot `0x8c8`, stock): divided by `Mass`
 *   (100), applied by the next update's `ApplyAccumulatedForces`.
 * - The three values are scaled by the gear's level once at init
 *   (data/repulsor_ability.ts). At level 13: 6801.86 cm/s back, 952.26 up.
 *
 * The ability runs on WRF's base state machine (base_ability.ts) with
 * `InitialDuration` 0 (`USAbility`'s constructor, `0x1452cd2f0`; the
 * Blueprint sets none), so one press fires one kickback. Its charges (3)
 * and cooldown are not applied: the gear is always ready (Ethan,
 * 2026-12-07). Where it ticks among the robot's abilities is unread: after
 * the chassis's (robot_character.ts).
 */
import { f32, isZero, sub, vec, type Vec3 } from '../../math/vec';
import type { RepulsorData } from '../../data/repulsor_ability';
import type { TunedCharacterMovement } from '../tuned_movement';
import { BaseAbility } from './base_ability';

/** `Vector_Normal2D`'s tolerance in the Blueprint (float 0.0001). */
const NORMAL_2D_TOLERANCE = f32(0.0001);

/** `FVector::GetSafeNormal2D(Tolerance)` (UE 5.4, doubles). */
export function safeNormal2D(v: Vec3, tolerance: number): Vec3 {
  const square = v.x * v.x + v.y * v.y;
  if (square === 1) return v.z === 0 ? v : vec(v.x, v.y, 0);
  if (square < tolerance) return vec(0, 0, 0);
  const s = 1 / Math.sqrt(square);
  return vec(v.x * s, v.y * s, 0);
}

/** `USDamageUtils::GetImpulseByVerticalPower` (`0x1455d2e00`). */
export function impulseByVerticalPower(
  dir: Vec3,
  impulsePower: number,
  verticalImpulsePowerRatio: number,
  minVerticalImpulsePower: number
): Vec3 {
  const p = f32(impulsePower);
  let v = p * dir.z * f32(verticalImpulsePowerRatio);
  if (p <= v) v = p;
  const min = f32(minVerticalImpulsePower);
  if (v <= min) v = min;
  const vertical = f32(v);
  return vec(vertical * 0 + p * dir.x, p * dir.y + vertical * 0, vertical);
}

export class RepulsorAbility extends BaseAbility {
  /** The aim point minus the capsule's location, set each update before
   * the abilities tick (the same vector the dash reads). */
  aim: Vec3 = vec(1, 0, 0);
  /** The last kickback's impulse (before the mass), for the HUD. */
  lastImpulse: Vec3 | null = null;
  /** Kickbacks fired since the robot spawned. */
  fired = 0;
  /** The character's ability-activated delegate (pilot talents' triggers;
   * rules/pilot_talents.ts). */
  onActivated: (() => void) | null = null;
  private pressed = false;

  constructor(
    private readonly movement: TunedCharacterMovement,
    readonly data: RepulsorData
  ) {
    // InitialDuration 0 (USAbility constructor); cooldown not applied.
    super(0, 0);
  }

  /** A press (not a hold) sets the activation flag, as the dash's input. */
  setInput(held: boolean): void {
    if (held !== this.pressed) this.activationHeld = held;
    this.pressed = held;
  }

  tick(deltaSeconds: number): void {
    this.baseTick(f32(deltaSeconds));
  }

  reset(): void {
    this.resetStates();
    this.pressed = false;
    this.lastImpulse = null;
    this.fired = 0;
  }

  protected customCanActivate(): boolean {
    return true;
  }

  /** `OnActivationKickback`. */
  protected doActivate(): void {
    // GetActorLocation() - AimTarget = -(AimTarget - location).
    const away = sub(vec(0, 0, 0), this.aim);
    const dir = safeNormal2D(away, NORMAL_2D_TOLERANCE);
    const d = this.data;
    const impulse = impulseByVerticalPower(
      dir,
      d.impulsePower,
      d.verticalImpulsePowerRatio,
      d.minVerticalImpulsePower
    );
    this.lastImpulse = impulse;
    this.fired++;
    this.onActivated?.();
    // USDamageUtils::Push.
    this.movement.setMovementMode('falling');
    if (!isZero(impulse)) this.movement.addImpulse(impulse, false);
  }

  protected onActiveStateStarted(): void {}
  protected doDeactivate(): void {}
}
