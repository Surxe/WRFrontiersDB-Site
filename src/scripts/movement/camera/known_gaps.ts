/**
 * What the camera rig and the aim trace do not establish (the fidelity
 * rule, stages/mvp.md): shown in drive mode's details (H) and the console.
 * Sources: findings/aim-point-and-camera.md ("Still to read").
 */
export const CAMERA_KNOWN_GAPS: readonly string[] = [
  "Aim against the recordings (firing range D1b, Loki legs, Kernel torso, camera pitch measured from the frames at FOV 90): dashes at -10 and -19 degrees land within 5 frames of the recordings; at -22 the port lands about 9 frames early, at -32 3 to 9 early, at -48 about 22 early. View-forward fits -22 and -32 and misses -10 and -19. Something in the rig, the trace or the dash at steeper pitches is not the game's yet.",
  "Pitch curves: the arm length is taken as Camera3PTargetArmLength + ArmLengthPitchModifier(pitch) and the socket's Z as Camera3PSocketOffset.Z + ArmSocketOffsetZPitchModifier(pitch), at the view's pitch. That composition is inferred from the curve names; the code that evaluates the curves (SetBaseArmLength / SetBaseSocketOffset's caller) and the pitch it uses are unread.",
  "Camera lag: off. No asset sets bEnableCameraLag (BP_Character's CameraLagSpeed 2.0 does nothing without it), but code turning it on was not ruled out; with lag the camera would trail a fast robot and the aim point with it.",
  "Probe: the arm sweeps BP_Character's ProbeSize sphere (100 cm) against the collision world (what a robot's capsule blocks on); the arm's ProbeChannel is unread, so what stops the camera in game may differ. MaxAllowdArmDisplacementPerFrame and the arm's displacement limit (10000) are not modelled.",
  "Aim trace channel: the line trace runs against the collision world as it is (what a robot's capsule blocks on); the trace channel's value and its ignore set beyond the own robot are unread. Robots, drones and destructibles are not in the world.",
  "Aim trace start: the trace starts where the view ray passes the capsule's centre. The game projects the controller's view point (vtable +0x6d8) on the ray; which point that slot returns (the pawn's eyes, its location) is unread.",
  "Aim convergence: with a focused enemy under the crosshair the game moves the point along the hit direction to that enemy's distance (bConvergeOnFocusTargetDistance). There are no focus actors in the MVP.",
  "Aim extras: the optional extra rotation from a settings object (flag +0x90, likely aim assist) and the artillery camera's longer trace (ArtilleryCameraHeight) are not ported.",
  "Aim timing: the point is traced once per frame from the location the previous update left; the game traces in the character's Tick before Super::Tick, and its order against the movement update is unread (at most one frame).",
  "Aim on the server: whether the server uses the owning client's replicated point (the four callers of 0x145696440) is unread.",
  "View pitch: the mouse is clamped to +-80 degrees (a Site choice); the game's limit (SCharacter.MaxCameraAngleDegrees3P) is unread.",
  'Shoulder side: the shoulder camera is on the right (the D1b recordings). Whether the game lets the player switch shoulders (CharacterShoulderCameraOffsetChanged) and how the left one is placed is unread.',
  "Field of view: 90 degrees horizontal (stock APlayerCameraManager::DefaultFOV, never overridden), drawn with UE's default MaintainXFOV; runtime code changing it outside zoom is unread. Zoom (FieldOfView1P 45) is not modelled.",
  "Torso: the robot's torso is the chassis's own unless torso= picks one. Only the camera comes from the torso; its other stats do not reach movement.",
];
