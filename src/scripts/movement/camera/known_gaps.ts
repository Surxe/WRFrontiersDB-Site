/**
 * What the camera rig and the aim trace do not establish (the fidelity
 * rule, stages/mvp.md): shown in drive mode's details (H) and the console.
 * Sources: findings/aim-point-and-camera.md ("Still to read").
 */
export const CAMERA_KNOWN_GAPS: readonly string[] = [
  "Aim against the recordings: the spring-carried camera and traced aim do not reproduce firing range D1b's air dashes (Loki legs, Kernel torso, camera pitch measured from the frames); aiming along the view is closer. Something in the trace, the dash or the recorded floor is missing.",
  'Camera spring (findings/camera-spring-2026-12-02.md): the velocity damping limit above a relative acceleration of 15000 cm/s2 (a logistic) is not modelled; the spring frame is taken as the view yaw and its velocity as world space; when it runs against the movement update is unread.',
  'Rotation lag: the game turns it on (CameraRotationLagSpeed 50); the camera here turns with the view at once.',
  "Probe: the arm sweeps BP_Character's ProbeSize sphere (100 cm) against the collision world (what a robot's capsule blocks on); the arm's ProbeChannel is unread, so what stops the camera in game may differ. The sweep's start is taken as the arm's origin.",
  "Aim trace channel: the line trace runs against the collision world as it is (what a robot's capsule blocks on); the trace channel's value and its ignore set beyond the own robot are unread. Robots, drones and destructibles are not in the world.",
  "Aim trace start: BaseEyeHeight is taken as stock ACharacter's 64 cm; WRF's value is unread.",
  "Aim convergence: with a focused enemy under the crosshair the game moves the point along the hit direction to that enemy's distance (bConvergeOnFocusTargetDistance). There are no focus actors in the MVP.",
  "Aim extras: the optional extra rotation from a settings object (flag +0x90, likely aim assist) and the artillery camera's longer trace (ArtilleryCameraHeight) are not ported.",
  "Aim timing: the point is traced once per frame from the location the previous update left; the game traces in the character's Tick before Super::Tick, and its order against the movement update is unread (at most one frame).",
  "Aim on the server: whether the server uses the owning client's replicated point (the four callers of 0x145696440) is unread.",
  'View pitch: the mouse is clamped to +-80 degrees (a Site choice); the game clamp is unread.',
  'Shoulder side: the shoulder camera is on the right (the D1b recordings). Whether the game lets the player switch shoulders (CharacterShoulderCameraOffsetChanged) and how the left one is placed is unread.',
  "Field of view: 90 degrees horizontal (stock APlayerCameraManager::DefaultFOV, never overridden), drawn with UE's default MaintainXFOV; runtime code changing it outside zoom is unread. Zoom (FieldOfView1P 45) is not modelled.",
  "Torso: the robot's torso is the chassis's own unless torso= picks one. Only the camera comes from the torso; its other stats do not reach movement.",
];
