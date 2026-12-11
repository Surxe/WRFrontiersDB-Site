/**
 * Keyboard and mouse to the movement's plain input state, while the pointer
 * is locked on the viewer's canvas (the same lock fly mode uses):
 * WASD / arrows move, the mouse looks, Space (held) is the Jump Jet, Left
 * Shift is Dash Thrusters, E the Repulsor gear (the game's default
 * bindings, BINDINGS). Number
 * keys pick a speed tier (0: the game's blend), T respawns, N moves to the
 * next spawn pin, H shows the details, B the hitboxes, V switches the camera
 * rig, C starts or stops the run recorder, G shows the floor grid; these are reported through
 * callbacks, as is a change of
 * the pointer lock. Z (the game's Switch Camera Angle) is only reported as
 * held (`shoulderKey`): drive mode runs the game's hold trigger on it each
 * frame (camera/shoulder.ts: a tap swaps the shoulder, holding it 0.5 s
 * switches shoulder/centre). The view turns by the game's sensitivity scale per
 * mouse count (options.ts `sens`); pitch is clamped to +-80 degrees (a
 * Site choice: the game's limit is unread, and the 2026-12-04 mouse logs
 * reach -81.9).
 *
 * Space is claimed (preventDefault on down and up) and focus is taken off
 * the page's buttons when the pointer is captured: otherwise Space
 * activates the focused button, which after going fullscreen is the
 * viewer's fullscreen toggle (08-prototype.md, "Known issues").
 */
import type { InputState } from '../../movement/input/input_state';

const MAX_PITCH = 80;

/**
 * The game's default bindings for the movement inputs, in one table.
 * Dash: Left Shift (firing-range item K1, recorded by Ethan 2026-11-22).
 */
export const BINDINGS = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  right: ['KeyD', 'ArrowRight'],
  left: ['KeyA', 'ArrowLeft'],
  jump: ['Space'],
  dash: ['ShiftLeft'],
  /** The gear's ability key (the game's default gear binding, Ethan
   * 2026-12-07); the Repulsor is always fitted in drive mode. */
  repulsor: ['KeyE'],
  /** IA_SwitchViewShoulder's default: Z on QWERTY, and Y / W / ; on the
   * game's QWERTZ / AZERTY / Dvorak maps, all this physical key
   * (IMC_CharacterMovementControls). */
  shoulder: ['KeyZ'],
} as const;

const FORWARD = new Set<string>(BINDINGS.forward);
const BACK = new Set<string>(BINDINGS.back);
const RIGHT = new Set<string>(BINDINGS.right);
const LEFT = new Set<string>(BINDINGS.left);
const JUMP = new Set<string>(BINDINGS.jump);
const DASH = new Set<string>(BINDINGS.dash);
const REPULSOR = new Set<string>(BINDINGS.repulsor);
const SHOULDER = new Set<string>(BINDINGS.shoulder);

export interface InputCallbacks {
  /** A digit key: 1-9 use tier 0-8 alone, 0 returns to the game's blend. */
  onTier(index: number | null): void;
  onRespawn(): void;
  /** N: respawn at the map mode's next spawn pin. */
  onNextSpawn(): void;
  /** The pointer lock was taken or released. */
  onLockChange(locked: boolean): void;
  /** H: show or hide the overlay's details. */
  onToggleDetails(): void;
  /** B: draw or hide the robot's hitboxes (damage surfaces). */
  onToggleHitboxes(): void;
  /** V: switch between the torso's shoulder and centre cameras. */
  onToggleCameraRig(): void;
  /** C: start or stop the run recorder (run_recorder.ts). */
  onToggleRecording(): void;
  /** G: draw or hide the floor grid (render/world_grid.ts). */
  onToggleGrid(): void;
}

export class KeyboardMouseInput {
  private readonly held = new Set<string>();
  /** Z went down since the last `shoulderKey()`: a tap shorter than a
   * frame still counts for one frame. */
  private shoulderPressed = false;
  private yaw = 0;
  private pitch = -15;
  private readonly abort = new AbortController();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly callbacks: InputCallbacks,
    /** Degrees of view turn per mouse count (options.ts `sens`). */
    private readonly degreesPerCount: number
  ) {
    const signal = this.abort.signal;
    document.addEventListener('keydown', (event) => this.onKey(event, true), {
      signal,
    });
    document.addEventListener('keyup', (event) => this.onKey(event, false), {
      signal,
    });
    document.addEventListener('mousemove', (event) => this.onMouse(event), {
      signal,
    });
    // A key released while the window is away never sends its keyup.
    window.addEventListener('blur', () => this.release(), { signal });
    document.addEventListener(
      'pointerlockchange',
      () => {
        if (!this.locked) this.release();
        else if (document.activeElement instanceof HTMLElement)
          document.activeElement.blur();
        this.callbacks.onLockChange(this.locked);
      },
      { signal }
    );
  }

  get locked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  /** Face `yaw` (UE degrees), e.g. the spawn's direction. */
  lookAt(yaw: number): void {
    this.yaw = yaw;
  }

  state(): InputState {
    const axis = (plus: Set<string>, minus: Set<string>): number =>
      Number([...plus].some((k) => this.held.has(k))) -
      Number([...minus].some((k) => this.held.has(k)));
    return {
      forward: axis(FORWARD, BACK),
      right: axis(RIGHT, LEFT),
      viewYaw: this.yaw,
      viewPitch: this.pitch,
      jump: [...JUMP].some((k) => this.held.has(k)),
      dash: [...DASH].some((k) => this.held.has(k)),
      repulsor: [...REPULSOR].some((k) => this.held.has(k)),
    };
  }

  /** Is Z actuated this frame (held, or tapped since the last call)? */
  shoulderKey(): boolean {
    const down =
      this.shoulderPressed || [...SHOULDER].some((k) => this.held.has(k));
    this.shoulderPressed = false;
    return down;
  }

  /** Every key up (focus or the pointer lock lost). */
  private release(): void {
    this.held.clear();
    this.shoulderPressed = false;
  }

  dispose(): void {
    this.abort.abort();
  }

  private onKey(event: KeyboardEvent, down: boolean): void {
    if (!this.locked) return;
    const code = event.code;
    if (
      FORWARD.has(code) ||
      BACK.has(code) ||
      RIGHT.has(code) ||
      LEFT.has(code) ||
      JUMP.has(code) ||
      DASH.has(code) ||
      REPULSOR.has(code) ||
      SHOULDER.has(code)
    ) {
      event.preventDefault();
      if (down) {
        this.held.add(code);
        if (SHOULDER.has(code)) this.shoulderPressed = true;
      } else this.held.delete(code);
      return;
    }
    if (!down || event.repeat) return;
    const digit = /^Digit([0-9])$/.exec(code);
    if (digit) {
      event.preventDefault();
      const n = Number(digit[1]);
      this.callbacks.onTier(n === 0 ? null : n - 1);
    } else if (code === 'KeyT') {
      event.preventDefault();
      this.callbacks.onRespawn();
    } else if (code === 'KeyN') {
      event.preventDefault();
      this.callbacks.onNextSpawn();
    } else if (code === 'KeyH') {
      event.preventDefault();
      this.callbacks.onToggleDetails();
    } else if (code === 'KeyB') {
      event.preventDefault();
      this.callbacks.onToggleHitboxes();
    } else if (code === 'KeyV') {
      event.preventDefault();
      this.callbacks.onToggleCameraRig();
    } else if (code === 'KeyC') {
      event.preventDefault();
      this.callbacks.onToggleRecording();
    } else if (code === 'KeyG') {
      event.preventDefault();
      this.callbacks.onToggleGrid();
    }
  }

  private onMouse(event: MouseEvent): void {
    if (!this.locked) return;
    // UE yaw grows turning right; pitch grows looking up.
    this.yaw = (this.yaw + event.movementX * this.degreesPerCount) % 360;
    this.pitch = Math.max(
      -MAX_PITCH,
      Math.min(MAX_PITCH, this.pitch - event.movementY * this.degreesPerCount)
    );
  }
}
