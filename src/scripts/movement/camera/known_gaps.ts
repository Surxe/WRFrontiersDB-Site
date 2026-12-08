/**
 * What the camera rig and the aim trace do not establish (the fidelity
 * rule, stages/mvp.md): shown in drive mode's details (H) and the console.
 * Sources: findings/aim-point-and-camera.md ("Still to read").
 */
export const CAMERA_KNOWN_GAPS: readonly string[] = [
  "Aim against the recordings: firing range D1b's 14 air dashes land within 5 frames and drift sideways as recorded (findings/d1b-lane-floor-2026-12-02.md), with the focus distance of felt 20 to 50 taken from the recorded readout. The camera's height follows the recordings within 0.2 to 0.8 m rms per dash.",
  'Camera spring (findings/camera-spring-2026-12-02.md): the spring frame is taken as the view yaw and its velocity as world space; when it runs against the movement update is unread.',
  'Rotation lag: the game turns it on (CameraRotationLagSpeed 50); the camera here turns with the view at once.',
  "Probe: the arm sweeps BP_Character's ProbeSize sphere (100 cm) against the collision world (what a robot's capsule blocks on); the arm's ProbeChannel is unread, so what stops the camera in game may differ. The sweep's start is taken as the arm's origin.",
  "Aim trace channel: the line trace runs against the collision world as it is (what a robot's capsule blocks on); the trace channel's value and its ignore set beyond the own robot are unread. Robots, drones and destructibles are not in the world.",
  "Aim trace start: BaseEyeHeight is taken as stock ACharacter's 64 cm; WRF's value is unread.",
  "Aim convergence: with a focused actor the point moves along the aim to that actor's distance (ported). The game focuses the visible enemy (friend) nearest the crosshair within 0.1 (0.05) of the viewport width, kept to 0.3 (findings/focus-target-2026-12-02.md); drive mode has no other robots, so nothing is focused.",
  "Aim extras: the optional extra rotation from a settings object (flag +0x90, likely aim assist) and the artillery camera's longer trace (ArtilleryCameraHeight) are not ported.",
  "Aim timing: the dash uses the aim of its own frame, as in game: the controller's input and control rotation come first (stock AddPawnTickDependency), then the movement update, whose end (ASCharacter::CharacterMovementUpdated, 0x145586940) updates the camera arm, traces the aim (0x14569fb20) and only then ticks the abilities (0x14557a060), where the dash starts and takes its direction (findings/techs-linux-2026-12-04.md section 5). The focus is still 2 frames behind the view.",
  'View pitch: the mouse is clamped to +-80 degrees (a Site choice); the game clamp is unread, and the 2026-12-04 mouse logs reach -81.9 with no clamp seen.',
  'Shoulder side: the shoulder camera is on the right (the D1b recordings). Whether the game lets the player switch shoulders (CharacterShoulderCameraOffsetChanged) and how the left one is placed is unread.',
  "Field of view: 73.74 degrees vertical (stock DefaultFOV 90 at 4:3 with the game's AspectRatio_MaintainYFOV; measured in D1b's frames at 16:9). Other aspects follow from the config; runtime code changing it outside zoom is unread. Zoom (FieldOfView1P 45) is not modelled.",
  "Torso: the robot's torso is the chassis's own unless torso= picks one. Only the camera comes from the torso; its other stats do not reach movement.",
];
