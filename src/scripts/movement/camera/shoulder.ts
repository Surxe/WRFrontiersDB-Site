/**
 * The shoulder swap and the camera switch, as the game binds them
 * (findings/camera-shoulder-swap-2026-12-10.md; static read, build
 * 5886399475557598571):
 *
 * - One input action, `IA_SwitchViewShoulder` (Content/Sparrow/Core/
 *   InputMappings), with a Hold trigger: `HoldTimeThreshold` 0.5 s,
 *   `bIsOneShot`. Its default key is Z ("Switch Camera Angle"; Y on QWERTZ,
 *   W on AZERTY, ; on Dvorak: the same physical key, so the browser's
 *   `KeyZ` code on every layout), `Gamepad_DPad_Right` on a gamepad.
 * - `ASCharacter::SetupPlayerInputComponent` (0x1455a40f0) binds it twice:
 *   - **Canceled** (the key released before 0.5 s, a tap):
 *     `SwitchViewShoulderCanceled` (0x1455a5bb0) negates the arm's base
 *     socket offset's Y (`SCharacterSpringArmComponent` +0x350, X and Z
 *     kept), sets it with `SetBaseSocketOffset` (vtable +0x610 ->
 *     0x1453fcb90) and broadcasts `CharacterShoulderCameraOffsetChanged`
 *     (+0x1450). The left shoulder is the right one mirrored.
 *   - **Triggered** (held 0.5 s, once): `SwitchViewShoulderTriggered`
 *     (0x1455a5c10) flips `SGameUserSettings.GameplaySettings
 *     .bUseCentralCamera` (a saved setting) and re-applies the torso's rig
 *     (0x1455a9310: the central rig when set, else the side rig, whose
 *     socket Y is the torso's own: the right shoulder), then resets WRF's
 *     camera spring (0x1453f8470).
 * - The swap is a cut. The setter re-runs the pitch curves (0x14540b6e0)
 *   and then `UpdateDesiredArmLocation(false, false, false, 0)` (vtable
 *   +0x5f8; WRF's override 0x1454098a0 hands a call without location lag
 *   to stock USpringArmComponent's): no trace, no lag, and, as stock
 *   always does at its end, `PreviousDesiredRot = GetTargetRotation()`,
 *   the arm's own rotation, which is the control rotation the last
 *   movement update gave it (ASCharacter::CharacterMovementUpdated,
 *   0x145586940). The rotation lag restarts from there. WRF's spring is
 *   untouched.
 * - `ASCharacter::GetShoulderCameraPositionSide` (0x145593160): -1 when the
 *   base socket Y is negative, else +1 (the HUD's damage-direction widget
 *   mirrors by it).
 * - Nothing saves the side: each robot's BeginPlay (0x14557dc60) applies
 *   the torso's rig through 0x1455a9310, so every spawn starts on the
 *   right shoulder.
 */
import type { CameraRig } from '../data/torso_camera';

/** IA_SwitchViewShoulder's InputTriggerHold HoldTimeThreshold, s. */
export const SWITCH_HOLD_SECONDS = 0.5;

/** The base socket offset's Y sign: +1 the torso's own (right), -1 the
 * mirror. */
export type ShoulderSign = 1 | -1;

/** The rig with its socket offset's Y times `sign` (the swap's mirror). */
export function mirroredRig(rig: CameraRig, sign: ShoulderSign): CameraRig {
  if (sign === 1) return rig;
  const s = rig.socketOffset;
  return { ...rig, socketOffset: { x: s.x, y: -s.y, z: s.z } };
}

/** GetShoulderCameraPositionSide: -1 when the socket's Y is negative. */
export function shoulderSide(rig: CameraRig): ShoulderSign {
  return rig.socketOffset.y < 0 ? -1 : 1;
}

export type ShoulderAction = 'swap' | 'switchRig';

/**
 * Enhanced Input's UInputTriggerHold for IA_SwitchViewShoulder, evaluated
 * once a frame as the game's player input does: while the key is down its
 * held time grows by the frame's time; the frame it reaches 0.5 s the
 * action triggers once (`switchRig`, bIsOneShot); a release while still
 * under it cancels (`swap`). A release after it fired completes, with no
 * swap. Not affected by time dilation (the trigger's default). UE 5.4
 * UInputTriggerTimedBase / UInputTriggerHold::UpdateState_Implementation.
 */
export class ShoulderSwitchTrigger {
  private held = 0;
  private down = false;
  private fired = false;

  /** This frame: is the key actuated, and the frame's time (s). */
  tick(actuated: boolean, dt: number): ShoulderAction | null {
    if (actuated) {
      // UInputTriggerTimedBase::CalculateHeldDuration, in float.
      this.held = Math.fround((this.down ? this.held : 0) + Math.fround(dt));
      this.down = true;
      if (!this.fired && this.held >= SWITCH_HOLD_SECONDS) {
        this.fired = true;
        return 'switchRig';
      }
      return null;
    }
    const wasOngoing = this.down && !this.fired;
    this.down = false;
    this.fired = false;
    this.held = 0;
    return wasOngoing ? 'swap' : null;
  }

  reset(): void {
    this.down = false;
    this.fired = false;
    this.held = 0;
  }
}
