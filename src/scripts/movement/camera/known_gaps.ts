/**
 * What the camera rig and the aim trace do not establish (the fidelity
 * rule, stages/mvp.md): shown in drive mode's details (H) and the console.
 * Sources: findings/aim-point-and-camera.md ("Still to read").
 */
export const CAMERA_KNOWN_GAPS: readonly string[] = [
  "Aim against the recordings: firing range D1b's 14 air dashes land within 5 frames and drift sideways as recorded (findings/d1b-lane-floor-2026-12-02.md), with the focus distance of felt 20 to 50 taken from the recorded readout. The camera sits 1 to 5 m too high in the descent after the dash starts (the aim is already latched).",
  'Camera spring (findings/camera-spring-2026-12-02.md): the velocity damping limit above a relative acceleration of 15000 cm/s2 (a logistic) is not modelled; the spring frame is taken as the view yaw and its velocity as world space; when it runs against the movement update is unread.',
  'Rotation lag: the game turns it on (CameraRotationLagSpeed 50); the camera here turns with the view at once.',
  "Probe: the arm sweeps BP_Character's ProbeSize sphere (100 cm) against the collision world (what a robot's capsule blocks on); the arm's ProbeChannel is unread, so what stops the camera in game may differ. The sweep's start is taken as the arm's origin.",
  "Aim trace channel: the line trace runs against the collision world as it is (what a robot's capsule blocks on); the trace channel's value and its ignore set beyond the own robot are unread. Robots, drones and destructibles are not in the world.",
  "Aim trace start: BaseEyeHeight is taken as stock ACharacter's 64 cm; WRF's value is unread.",
  "Aim convergence: with a focused actor the point moves along the aim to that actor's distance (bConvergeOnFocusTargetDistance, ported); which actor the game focuses, and when, is unread, and drive mode has none.",
  "Aim extras: the optional extra rotation from a settings object (flag +0x90, likely aim assist) and the artillery camera's longer trace (ArtilleryCameraHeight) are not ported.",
  "Aim timing: the point is traced once per frame from the location the previous update left; the game traces in the character's Tick before Super::Tick, and its order against the movement update is unread (at most one frame).",
  "Aim on the server: whether the server uses the owning client's replicated point (the four callers of 0x145696440) is unread.",
  'View pitch: the mouse is clamped to +-80 degrees (a Site choice); the game clamp is unread.',
  'Shoulder side: the shoulder camera is on the right (the D1b recordings). Whether the game lets the player switch shoulders (CharacterShoulderCameraOffsetChanged) and how the left one is placed is unread.',
  "Field of view: 73.74 degrees vertical (stock DefaultFOV 90 at 4:3 with the game's AspectRatio_MaintainYFOV; measured in D1b's frames at 16:9). Other aspects follow from the config; runtime code changing it outside zoom is unread. Zoom (FieldOfView1P 45) is not modelled.",
  "Torso: the robot's torso is the chassis's own unless torso= picks one. Only the camera comes from the torso; its other stats do not reach movement.",
];
