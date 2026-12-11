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
 *
 * Closed by research part 7 (findings/static-gaps.md, 2026-12-07), as the
 * Site already modelled them: the ability inputs (section 6: Enhanced
 * Input's Started sets the activation flag +0x290 through 0x1455786e0 and
 * 0x1452cea20, Completed clears it through 0x145589ea0 and 0x1452dc2a0; the
 * dash's Inactive entry 0x1452f3a70 clears it, the Jump Jet's 0x14532c3c0
 * does not, so held Space re-arms the jet and a held Shift dashes once, a
 * press during the cooldown dashing when it ends if Shift is still held)
 * and the dash's alive check (section 7: 0x145595380 asks the
 * HealthComponent whether a health pool is depleted, 0x145613720; a living
 * robot passes, and the MVP models no damage).
 */
export const ABILITY_KNOWN_GAPS: readonly string[] = [
  "Gravity scale: a new robot starts at BP_Character's 1.2 and keeps it while its first Jump is powered; the Jump or Fly exit writes 1.0, which stays (measured, firing range G1 and G1b and Bastion, findings/gravity-scale-2026-12-01.md: first tap jump 3.23 s, later ones 3.68 to 3.73 s). The exit comes one update after the thrust ends (code), too short for the recordings to show.",
  "Fuel maximum: the chassis FuelCapacity at its level is measured (firing range F1, D29: Loki 17, Artemis 27, Siren 30 at level 13), but the native code that writes it into the fuel resource's MaxValue (from SModuleChassis::GetFuelCapacity) is unread; step 5's static search missed it. Whether anything else feeds that writer (gear, talents) is unknown.",
  'Fuel regeneration 0.8/s is the Blueprint default; the refill time (F2) confirms it. Power-ups, fuel module stats and fuel talents (RegenPerSecondChannel, Overfill, the UsageFuelCost stat channel at ASCharacter+0xa58) are not modelled: those channels pass values through. Pilot talents that buff MaxSpeed and MaxAcceleration are (rules/pilot_talents.ts).',
  "Thrust arithmetic: float fields are rounded to float32, the products and the vertical speed are in doubles; the binary's precision there was not read (sub-0.01 cm/s effects).",
  "WRF's ApplyAccumulatedForces override (0x14557ae90) caps horizontal speed when its TOptional<float> (+0x1f18/+0x1f1c) is set: only the Pneumatic Vault's active state sets it (0x14532c5a0; four-legged chassis, not modelled), so it is unset here (findings/static-gaps.md section 4).",
  "Robot spawn (findings/static-gaps.md section 8): a respawn is a new robot (full fuel, BP_Character's gravity scale, abilities inactive), facing the start's yaw, then locked for SpawnDuration (3 s: no move input, no abilities, the capsule falls), as ported. Not modelled: the game spawns at a random navigable point within the start's spawn sphere (SSpawnComponent SphereRadius, not exported; which navigation query, unread), then moves it through SafeTeleportTrace (unread); a 100 m-high start like EM2's most likely fails the navmesh projection and stays at the pin (hypothesis), as the simulator does. Unread: what CharacterBlockers and RotationBlockers stop (the camera keeps turning here), the +0xbd8 byte that skips the lock, the SSpawnPointBase branch, a level's DirectionOfTeamSpawns (not exported: the pin's yaw is used), and the timer's frame within the world tick (the lock ends with the first update 3 s after the spawn).",
  "Dash top speed: the first action's MaxSpeedModifier (Add 3000 for most chassis, 2500 for Alpha and Matriarch) adds to MaxSpeedChannel's value, after any Multiply and Grow (the operators are read: findings/talent-buffs-2026-12-08.md, rules/stat_channel.ts); measured for Loki (firing range D2: from top speed the W dash peaks at 200 to 201 km/h, 116 + 3000 cm/s plus the push; tests/movement/rules/firing_range.ts); other chassis are unmeasured.",
  "Dash direction: ported from the decompile (player path: aim flattened on the ground, pitched in the air, turned by the input's yaw in the aim's frame, z clamped to [-|aim2D . base2D|, 0]). Measured: on the ground W forward, D sideways, S backward, the camera's pitch without effect; in the air never upward (firing range D1); downward air dashes land within 5 frames (D1b, tests/movement/camera_aim.ts). Not recorded: A, and the 45-degree-down ground case.",
  "Dash aim: the dash aims at AimTarget, the crosshair's traced hit point (camera/aim_trace.ts); what the trace and the camera do not establish is in the Camera group.",
  "Dash wait time: an action's wait for MinSpeedToStartAction survives the dash when the action never starts (code, findings/step-6-dash.md), so a ground dash lengthens the next air dash's push. The surf recording fits only with such an earlier dash, which is before the recording (findings/wave-dash-2026-12-02.md): inferred, not seen.",
  "Wave dash and surf dash (Tyr, findings/wave-dash-2026-12-02.md): most peaks of the first five dashes are within 9 km/h of four recordings (wave 1's second 13), when the dash aims at a focused enemy's distance and the focus trails the view by 2 frames. That delay is the game's tick order (findings/update-order-2026-12-03.md); landings of two late dashes lie within one frame of view.",
  "Dash cooldown: the simulator uses the HUD's 1.2 s (72 frames on Loki and Tyr, the same with the pilot talent Gearhead on and off), not the data's 1.5 s. What makes it 1.2 s in game is unknown (perhaps server code); the client code read uses the data value.",
  "Dash rotation arithmetic: sin and cos are correctly rounded and the 4x4 inverse is UE's FMath::MatrixInverse; the game's Windows CRT sincos may differ in the last bit (sub-1e-12 effects on the direction).",
  'Networking: the dash runs as on the owning client and the server alike (both take the authority/autonomous paths); server corrections are not modelled.',
  "Repulsor push: MATCH-Terminus-repramp-Siren-13-1's HUD reads 421 km/h at frame 830 where the sim gives 415 (the dash's speed and the push, already in line: no aim or direction makes more). The push's code was re-read end to end on 2026-12-08 (findings/repulsor-reread-2026-12-08.md: the arithmetic, the level scale, Mass, stock AddImpulse, WRF's ApplyAccumulatedForces, the Repulsor's own state machine, the walking blockers) and matches the port; no cause found, none tuned. Not separable statically: the match's network timing (client prediction and server correction of the push). The Firing Range takes of 2026-12-10 (the same Siren robot; findings/repulsor-ramp-linux-2026-12-10.md) leave none of the code's side open: after an air dash the push matches to 0.1 to 0.4 km/h (x1.015 misses by 3 to 4.6), from rest the range readout follows it to 0.1 m for 3 s, the dash before it is the game's, and it acts KEY_LAG (2) frames after the press (the key log). What is left is the match: its network path, or a dash speed over 813-823 the take does not show. At 1.3 % it is accepted as frame timing (Ethan, 2026-12-10); the test holds it within 1.5 %.",
];
