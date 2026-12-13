/**
 * The camera shake on a landing (findings/jump-reaction-2026-12-12.md).
 *
 * `ASCharacter::Landed` (`0x145595c00`) reads the CMC's LastUpdateVelocity
 * (the velocity before the landing's update): falling at
 * `MinSpeedToStartShake` (2400 cm/s) or more it plays `CameraShake`, else at
 * `MinSpeedToStartLightShake` (600) or more `CameraLightShake`, for the
 * local player only, through the stock shake source on Camera3P
 * (`0x14559d020` -> `0x14354af20`, scale 1, camera space). The source sits
 * at the camera, so its attenuation is 1.
 *
 * The shakes are stock UE 5.4.4 (CameraShakeBase.cpp and GameplayCameras'
 * wave oscillator, Perlin noise and composite patterns). WRF's modifier
 * (`0x145578e40`) lets one SCameraShakeBase shake play at a time, below.
 *
 * A shake moves the player's view only. The aim trace reads Camera3P, which
 * a shake does not move, so the aim, the dash and the robot are untouched.
 */
import {
  SHAKE_AXES,
  type CameraShakeData,
  type LandedCameraShake,
  type ShakeAxis,
  type ShakePattern,
} from '../data/camera_shake';
import { evalCurve } from '../data/rich_curve';
import { perlinNoise1D } from '../math/perlin';
import { quatMul, quatRotateVector, quatRotator } from '../math/quat';
import { rotatorQuaternion } from '../math/rotator_quat';
import type { Rotator } from '../math/ue_rotation';
import { add, vec, type Vec3 } from '../math/vec';

/** The view a shake moves: what FMinimalViewInfo holds. */
export interface CameraView {
  location: Vec3;
  rotation: Rotator;
  /** FMinimalViewInfo::FOV, degrees: horizontal at 4:3 (stock 90). */
  fov: number;
}

/** One pattern's offsets this frame: cm, degrees, degrees. */
export type ShakeOffset = Readonly<Record<ShakeAxis, number>>;

const MAX_FLT = 3.4028234663852886e38;
/** ApplyLimits: a shake does not tip the view past vertical. */
const MAX_PITCH = 89.9;

class PatternState {
  private readonly phases: Record<ShakeAxis, number>;
  private elapsed = 0;
  private blendInTime = 0;
  private blendingIn = false;
  playing = false;

  constructor(
    private readonly pattern: ShakePattern,
    random: () => number
  ) {
    this.phases = Object.fromEntries(
      SHAKE_AXES.map((axis) => [
        axis,
        pattern.kind === 'perlin'
          ? Math.floor(random() * 255) // RandHelper(255)
          : pattern.axes[axis].fromZero
            ? 0
            : random() * 2 * Math.PI,
      ])
    ) as Record<ShakeAxis, number>;
    this.start();
  }

  /** FCameraShakeState::Start. A restart keeps the oscillators where they
   * are (bIsRestarting) and the weight from dropping. */
  start(): void {
    const { blendIn, blendOut, duration } = this.pattern;
    const was = this.playing;
    const left = duration - this.elapsed;
    this.elapsed = 0;
    this.blendInTime = 0;
    this.blendingIn = blendIn > 0;
    this.playing = true;
    if (!was || !this.blendingIn) return;
    if (blendOut > 0 && duration > 0 && left < blendOut)
      this.blendInTime = blendIn * (left / blendOut);
    else if (!(blendOut > 0)) this.blendingIn = false;
  }

  /** One frame; null once it has ended. */
  update(dt: number): ShakeOffset | null {
    const { kind, axes } = this.pattern;
    const value = (axis: ShakeAxis): number => {
      const { amplitude, frequency } = axes[axis];
      if (amplitude === 0) return 0;
      if (kind === 'perlin') {
        this.phases[axis] += dt * frequency;
        return amplitude * perlinNoise1D(this.phases[axis]);
      }
      this.phases[axis] += dt * frequency * 2 * Math.PI;
      return amplitude * Math.sin(this.phases[axis]);
    };
    const raw = SHAKE_AXES.map((axis) => [axis, value(axis)] as const);
    const weight = this.advance(dt);
    if (!this.playing) return null;
    return Object.fromEntries(
      raw.map(([axis, v]) => [axis, v * weight])
    ) as Record<ShakeAxis, number>;
  }

  /** FCameraShakeState::Update: the time and the blend weight. */
  private advance(dt: number): number {
    const { duration, blendIn, blendOut } = this.pattern;
    this.elapsed += dt;
    let weight = 1;
    if (this.blendingIn) {
      this.blendInTime += dt;
      if (this.blendInTime < blendIn) weight *= this.blendInTime / blendIn;
      else this.blendingIn = false;
    }
    if (duration > 0) {
      const left = duration - this.elapsed;
      if (left <= 0) {
        this.playing = false;
        return 0;
      }
      if (blendOut > 0 && left < blendOut) weight *= left / blendOut;
    }
    return weight;
  }
}

interface ActiveShake {
  data: CameraShakeData;
  /** Since the shake was created: a restart does not reset it. */
  age: number;
  patterns: PatternState[];
}

const priority = (shake: CameraShakeData, age: number): number =>
  evalCurve(shake.priority, age, MAX_FLT);

/** The player camera's shakes. */
export class CameraShakes {
  private active: ActiveShake | null = null;
  private offsets: readonly ShakeOffset[] = [];

  /** `random` in [0, 1): the game's oscillators start at random phases. */
  constructor(private readonly random: () => number = Math.random) {}

  /** The shake playing (its Blueprint's name), if any. */
  get playing(): string | null {
    return this.active?.data.id ?? null;
  }

  /**
   * WRF's AddCameraShake (`0x145578e40`): the same single-instance shake
   * restarts; another is ignored unless its priority value is lower than
   * the playing one's has become, and then replaces it at once.
   */
  start(data: CameraShakeData): void {
    const now = this.active;
    if (now) {
      if (data.singleInstance && now.data.id === data.id) {
        now.patterns.forEach((p) => p.start());
        return;
      }
      if (priority(now.data, now.age) <= priority(data, 0)) return;
    }
    this.active = {
      data,
      age: 0,
      patterns: data.patterns.map((p) => new PatternState(p, this.random)),
    };
  }

  /** `ASCharacter::Landed`: `velocityZ` is LastUpdateVelocity.Z, cm/s. */
  landed(settings: LandedCameraShake, velocityZ: number): void {
    if (velocityZ <= -settings.minSpeed) this.start(settings.shake);
    else if (velocityZ <= -settings.minSpeedLight)
      this.start(settings.lightShake);
  }

  /** The camera manager's update, after the frame's movement: a shake
   * started this frame already advances by `dt`. */
  update(dt: number): void {
    this.offsets = [];
    const now = this.active;
    if (!now) return;
    now.age += dt;
    this.offsets = now.patterns
      .filter((p) => p.playing)
      .map((p) => p.update(dt))
      .filter((o): o is ShakeOffset => o !== null);
    if (!now.patterns.some((p) => p.playing)) this.active = null;
  }

  /** `view` with this frame's offsets: each pattern in the camera's own
   * space, on top of the one before (FCameraAnimationHelper::ApplyOffset). */
  apply(view: CameraView): CameraView {
    return this.offsets.reduce((v, o): CameraView => {
      const camera = rotatorQuaternion(
        v.rotation.pitch,
        v.rotation.yaw,
        v.rotation.roll
      );
      const pitch =
        Math.min(Math.max(v.rotation.pitch + o.pitch, -MAX_PITCH), MAX_PITCH) -
        v.rotation.pitch;
      return {
        location: add(v.location, quatRotateVector(camera, vec(o.x, o.y, o.z))),
        rotation: quatRotator(
          quatMul(camera, rotatorQuaternion(pitch, o.yaw, o.roll))
        ),
        fov: v.fov + o.fov,
      };
    }, view);
  }

  clear(): void {
    this.active = null;
    this.offsets = [];
  }
}
