/**
 * What the Jump Jet, dash and fuel port does not establish (the fidelity
 * rule, stages/mvp.md): shown in drive mode's details (H) and the console,
 * never filled in by estimate.
 *
 * Closed by MVP session 5's static reads (findings/jump-fuel.md, 2026-11-22
 * note): the state-machine dispatch (a transition runs at once, the new
 * state ticks from the next update), the second condition for leaving
 * Inactive (`0x1452d9a80` = the current state's entry condition and not
 * blocked), the initial state set without its entry (`0x1452fe4e0`), the
 * ability order (the dash before the Jump Jet) and regeneration before the
 * ability ticks.
 */
export const ABILITY_KNOWN_GAPS: readonly string[] = [
  "Gravity scale: a new robot starts at BP_Character's 1.2 and keeps it while its first Jump is powered; the Jump or Fly exit writes 1.0, which stays (measured, firing range G1 and G1b and Bastion, findings/gravity-scale-2026-12-01.md: first tap jump 3.23 s, later ones 3.68 to 3.73 s). The exit comes one update after the thrust ends (code), too short for the recordings to show.",
  "Fuel maximum: the chassis FuelCapacity at its level is measured (firing range F1, D29: Loki 17, Artemis 27, Siren 30 at level 13), but the native code that writes it into the fuel resource's MaxValue (from SModuleChassis::GetFuelCapacity) is unread; step 5's static search missed it. Whether anything else feeds that writer (gear, talents) is unknown.",
  'Fuel regeneration 0.8/s is the Blueprint default; the refill time (F2) confirms it. Talents, power-ups and fuel module stats (RegenPerSecondChannel, Overfill, the UsageFuelCost stat channel at ASCharacter+0xa58) are not modelled: the channels pass values through.',
  "The jump input: held Space sets the ability's activation-held flag (+0x290) while down; the ability input binding that sets and clears it in game was not traced.",
  "Thrust arithmetic: float fields are rounded to float32, the products and the vertical speed are in doubles; the binary's precision there was not read (sub-0.01 cm/s effects).",
  "WRF's ApplyAccumulatedForces override (0x14557ae90): it reports the pending force to another component (no movement effect) and, when a flag (+0x1f1c) is set, caps horizontal speed at +0x1f18. Who sets the flag is unread; taken as unset.",
  "Robot spawn: a respawn is a new robot (full fuel, BP_Character's gravity scale, Jump Jet and dash inactive with no cooldown); the game's own respawn path was not read. Robots spawn at the pin and fall once the player takes control, from about 100 m on EM2's base spawns (Ethan, 2026-11-28); the simulator drops them with ordinary falling movement, and whether the game's drop adds anything (an input lock, another gravity scale, a landing effect) is unread.",
  "Dash top speed: the first action's MaxSpeedModifier (Add 3000 for most chassis, 2500 for Alpha and Matriarch) is taken to add to MaxSpeedChannel's value, on the ground and in the air; the channel's operators are unread (firing range D2: HUD speed through a W dash from standstill and from top speed).",
  "Dash direction: ported from the decompile (player path: aim flattened on the ground, pitched in the air, turned by the input's yaw in the aim's frame, z clamped to [-|aim2D . base2D|, 0]); the end-to-end result is unmeasured (firing range D1: W, A, S, D and none, looking level, up and down, on the ground and in the air).",
  "Dash aim: the dash aims at AimTarget, the crosshair's traced hit point (camera/aim_trace.ts); what the trace and the camera do not establish is in the Camera group.",
  "Dash input: a Left Shift press sets the ability's activation flag (+0x290) and a release clears it; Inactive's entry clears it too (code), so holding Shift dashes once, and a press during the cooldown dashes when it ends. The game's input binding that sets the flag was not traced (firing range: hold Shift through the cooldown).",
  "Dash wait time: an action's wait for MinSpeedToStartAction survives the dash when the action never starts (code, findings/step-6-dash.md), so a ground dash lengthens the next air dash's push. The surf recording fits only with such an earlier dash, which is before the recording (findings/wave-dash-2026-12-02.md): inferred, not seen.",
  "Wave dash and surf dash (Tyr, findings/wave-dash-2026-12-02.md): most peaks of the first five dashes are within 9 km/h of four recordings (wave 1's second 13), when the dash aims at a focused enemy's distance and the focus trails the view by 2 frames. That delay is measured on the crosshair readout, not read from the code; landings of two late dashes lie within one frame of view.",
  'Dash cooldown: the HUD shows 72 frames (1.2 s) on Loki and Tyr and a recording dashes again after 76 frames; the data says 1.5 s, which the simulator uses. Not gear or a talent (Ethan); the cooldown code adds nothing, so a newer game build than the data (2026-11-05) or an unseen modifier.',
  "Dash activation's alive check (ASCharacter+0x690, 0x145595380) is taken as passing; when it fails the game skips DoActivate, the duration and the cooldown.",
  "Dash rotation arithmetic: sin and cos are correctly rounded and the 4x4 inverse is UE's FMath::MatrixInverse; the game's Windows CRT sincos may differ in the last bit (sub-1e-12 effects on the direction).",
  'Networking: the dash runs as on the owning client and the server alike (both take the authority/autonomous paths); server corrections are not modelled.',
];
