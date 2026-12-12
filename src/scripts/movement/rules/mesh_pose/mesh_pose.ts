/**
 * The visible mesh's pose: where the robot model (the chassis at the mesh
 * root, everything else mounted on it) is drawn relative to the movement
 * capsule. Display only: nothing in movement reads the mesh back for the
 * local robot (findings/robot-rotation-collision.md section 4), so this
 * never changes the simulation.
 *
 * The full two-legged recipe of findings/mesh-spring-damper.md, "Research
 * part 6", "For the Site", in the game's order within an update:
 *
 * 1. the jump reaction, before movement (`0x1455aaaa0`; reaction.ts);
 * 2. movement and the capsule's rotation (the rules layer);
 * 3. the mesh rotation, from the PhysicsRotation hook (`0x145580570`;
 *    mesh_rotation.ts), with the tilt from last update's sway offset
 *    (tilt.ts);
 * 4. the pelvis sway, after the movement tick (`0x1455ab8b0`;
 *    pelvis_sway.ts): this update's offset;
 * 5. the mesh location (`0x14557c470`, its second call, the one that
 *    survives the frame): the mesh tilts about the `Pelvis` bone and the
 *    pelvis moves by the sway offset, on top of the -700 cm placement.
 */
import type { ChassisAnimSettings } from '../../data/chassis_anim';
import { add, sub, vec, type Vec3 } from '../../math/vec';
import {
  IDENTITY_QUAT,
  quatInverse,
  quatMul,
  quatNormalize,
  quatRotateVector,
  quatRotator,
  quatUnrotateVector,
  rotatorQuat,
  type Quat,
  type QuatIn,
} from '../../math/quat';
import { rotatorQuaternion } from '../../math/rotator_quat';
import type { ValueProvenance } from '../../placeholders';
import type { TunedCharacterMovement } from '../tuned_movement';
import { MeshRotation } from './mesh_rotation';
import { PelvisSway } from './pelvis_sway';
import { LandingSweep } from './landing';
import { JumpReaction, type RigidTransform } from './reaction';
import {
  AIR_LIMIT,
  airLean,
  clampTilt,
  GROUND_LIMIT,
  swayTilt,
  type Tilt,
} from './tilt';

/** The mesh's world transform: the model root's location and rotation. */
export interface MeshTransform {
  location: Vec3;
  rotation: Quat;
}

/** What the H list shows of the pose. */
export interface MeshPoseReadout {
  /** The mesh's rotation relative to the capsule, degrees. */
  relative: { pitch: number; yaw: number; roll: number };
  /** This update's tilt target. */
  tilt: Tilt;
  /** The sway offset (= the pelvis shift), capsule frame, cm. */
  offset: Vec3;
  flyBlend: number;
  reactions: number;
}

const ZERO_TILT: Tilt = { pitch: 0, roll: 0 };

const addTilt = (a: Tilt, b: Tilt): Tilt => ({
  pitch: a.pitch + b.pitch,
  roll: a.roll + b.roll,
});

export interface MeshLocationInput {
  capsuleRotation: QuatIn;
  /** The mesh's world rotation (the spring's output with the reaction). */
  meshRotation: QuatIn;
  /** This frame's reaction offset (`+0x1410` after the copy). */
  reaction: RigidTransform;
  /** The sway offset, capsule frame. */
  offset: Vec3;
  pivot: Vec3;
  /** The placement, (0, 0, -700). */
  base: Vec3;
}

/**
 * `0x14557c470`: the mesh's location relative to the capsule, in the
 * capsule's frame: `base + offset + Yaw(y) (pivot - P pivot) + R rt`, with
 * `R` the mesh's rotation relative to the capsule without the reaction,
 * `P` its pitch and roll and `Yaw(y)` its yaw (scale 1, parent = capsule).
 */
export function meshRelativeLocation(input: MeshLocationInput): Vec3 {
  const Q = input.capsuleRotation;
  const { rotation: O, translation: rt } = input.reaction;
  const B = quatNormalize(
    quatMul(input.meshRotation, quatInverse(quatNormalize(O)))
  );
  const r = quatRotator(quatNormalize(quatMul(quatInverse(Q), B)));
  const P = rotatorQuaternion(r.pitch, 0, r.roll);
  const Y = quatNormalize(quatMul(B, quatInverse(P)));
  const pivot = input.pivot;
  const T = quatRotateVector(Y, sub(pivot, quatRotateVector(P, pivot)));
  const W = add(
    add(quatRotateVector(Q, input.offset), T),
    quatRotateVector(B, rt)
  );
  return add(input.base, quatUnrotateVector(Q, W));
}

export class MeshPose {
  readonly rotation = new MeshRotation();
  readonly sway: PelvisSway;
  readonly reaction = new JumpReaction();
  /** The `MeshLandingResponse` sweep and the landing back-pitch
   * (landing.ts). */
  readonly landing = new LandingSweep();
  /** The mesh's rotation relative to the capsule (set by step 3). */
  private relativeRotation: Quat = IDENTITY_QUAT;
  private tilt: Tilt = ZERO_TILT;
  private transform: MeshTransform;

  constructor(
    private readonly movement: TunedCharacterMovement,
    readonly settings: ChassisAnimSettings,
    /** The `Pelvis` bone in the mesh's space (data/model_pivot.ts). */
    readonly pivot: Vec3
  ) {
    this.sway = new PelvisSway(settings, pivot);
    this.transform = this.placed();
  }

  /** The mesh root's placement in the capsule's frame: minus the capsule
   * half-height on Z (`0x14559b8d0`, findings step 4). */
  get base(): Vec3 {
    return vec(0, 0, -this.movement.capsule.halfHeight);
  }

  /** The mesh's world rotation now: the capsule's times the relative
   * rotation it carries. */
  private meshWorld(): Quat {
    return quatMul(this.movement.componentRotation, this.relativeRotation);
  }

  /** Step 1, before movement; the landing sweep's result from the last
   * update arrives first (stock UWorld::Tick runs the async-trace
   * delegates at the start of a frame). */
  beforeMovement(dt: number): void {
    this.landing.deliver();
    const unreacted = quatMul(
      this.meshWorld(),
      quatInverse(this.rotation.prevReaction)
    );
    this.reaction.tick(
      dt,
      quatUnrotateVector(unreacted, this.movement.velocity)
    );
  }

  /**
   * A jump started (`0x1455a5050(key)`, two callers): the Jump Jet's
   * (`0x14532c57d`, key 0: `GroundJumpSettings`) or a multi-jump's
   * (`0x1453286a0`, USMultiJumpAbility: its `bLastJumpWasInAir`, so
   * `InAirJumpSettings` when it jumped in the air; four-legged, 1.0). The
   * bone is the pivot (identity attach).
   */
  jumpStarted(inAir = false): void {
    this.reaction.add(
      inAir ? this.settings.inAirJump : this.settings.groundJump,
      this.pivot
    );
  }

  /** Step 3, from the PhysicsRotation hook. */
  afterRotation(dt: number): void {
    const m = this.movement;
    const walking = m.isMovingOnGround();
    const falling = m.isFalling();
    // Air step 1 (0x1455a8d80); on the ground 0x1455a0680 clears it.
    if (falling)
      this.landing.start({
        collision: m.collision,
        capsule: m.capsule,
        location: m.location,
        velocity: m.velocity,
        rotation: m.componentRotation,
        walkableFloorZ: m.params.walkableFloorZ,
      });
    else this.landing.reset();
    this.tilt = this.tiltTarget(walking, falling);
    const { x: stiffness, y: damping } =
      m.properties.meshRotationStiffnessDamping;
    const capsule = m.componentRotation;
    const result = this.rotation.update(
      {
        dt,
        capsuleRotation: capsule,
        velocity: m.velocity,
        walking,
        falling,
        stiffness,
        damping,
        reaction: this.reaction.offset.rotation,
        tilt: this.tilt,
      },
      this.meshWorld()
    );
    this.relativeRotation = quatMul(quatInverse(capsule), rotatorQuat(result));
  }

  /** Steps 4 and 5, after the movement tick. */
  afterMovement(dt: number): void {
    const m = this.movement;
    const floor = m.currentFloor;
    this.sway.update({
      dt,
      capsuleRotation: m.componentRotation,
      capsuleLocation: m.location,
      meshBase: this.base,
      velocity: m.velocity,
      acceleration: m.acceleration,
      onGround: m.isMovingOnGround(),
      air: m.isFalling(),
      forcedTurn: m.forcedTurn,
      forcedTurnRotationRatio: m.forcedTurnRotationRatio,
      floorWalkable: floor.isWalkableFloor(),
      floorImpactNormal: floor.hitResult.impactNormal,
    });
    this.transform = this.placed();
  }

  /** A new robot (respawn): the constructor's state, mesh aligned with the
   * capsule. */
  reset(): void {
    this.rotation.clear();
    this.sway.reset();
    this.reaction.clear();
    this.landing.reset();
    this.relativeRotation = IDENTITY_QUAT;
    this.tilt = ZERO_TILT;
    this.transform = this.placed();
  }

  /** The mesh's world transform after the last update. */
  get pose(): MeshTransform {
    return this.transform;
  }

  /**
   * The spring target's tilt. While the sway has not initialised (the
   * first update) the game uses `0x1455842c0` with the zero offset, which
   * is exactly 0 for every pivot (part 6, item 4).
   */
  private tiltTarget(walking: boolean, falling: boolean): Tilt {
    if (!(walking || falling)) return ZERO_TILT;
    const s = this.settings;
    const sway = this.sway;
    let tilt = ZERO_TILT;
    if (sway.initialised) {
      const fb2 = sway.flyBlend * sway.flyBlend;
      const extra = Math.sqrt(Math.max(sway.forcedLean, 0));
      const lean = {
        x:
          s.walking.lean[0] +
          (s.flying.lean[0] - s.walking.lean[0]) * fb2 +
          extra,
        y:
          s.walking.lean[1] +
          (s.flying.lean[1] - s.walking.lean[1]) * fb2 +
          extra,
      };
      tilt = swayTilt(sway.offset, this.pivot, lean);
    }
    if (!falling) return clampTilt(tilt, GROUND_LIMIT);
    const m = this.movement;
    tilt = addTilt(
      tilt,
      airLean({
        forward: m.forwardVector(),
        velocity: m.velocity,
        input: m.consumedInput,
        acceleration: m.acceleration,
        maxAcceleration: m.getMaxAcceleration(),
      })
    );
    // Air step 3: the landing back-pitch (0x145583ed0), then the limits.
    tilt = this.landing.backPitch(tilt, m.velocity);
    return clampTilt(tilt, AIR_LIMIT);
  }

  /** Step 5 (`0x14557c470`): the mesh's world transform. */
  private placed(): MeshTransform {
    const m = this.movement;
    const Q = m.componentRotation;
    const M = this.meshWorld();
    const relative = meshRelativeLocation({
      capsuleRotation: Q,
      meshRotation: M,
      reaction: this.reaction.offset,
      offset: this.sway.offset,
      pivot: this.pivot,
      base: this.base,
    });
    return {
      location: add(m.location, quatRotateVector(Q, relative)),
      rotation: M,
    };
  }

  readout(): MeshPoseReadout {
    const rel = quatRotator(this.relativeRotation);
    return {
      relative: rel,
      tilt: this.tilt,
      offset: this.sway.offset,
      flyBlend: this.sway.flyBlend,
      reactions: this.reaction.playing,
    };
  }

  provenance(): ValueProvenance[] {
    const m = this.movement;
    const { x: K, y: zeta } = m.properties.meshRotationStiffnessDamping;
    const r = this.readout();
    const s = this.settings;
    const p = this.pivot;
    const o = r.offset;
    return [
      {
        name: 'Model rotation',
        value: `yaw ${r.relative.yaw.toFixed(1)}, pitch ${r.relative.pitch.toFixed(1)}, roll ${r.relative.roll.toFixed(1)} from the capsule; spring K ${K}, zeta ${zeta}`,
        source: 'finding',
        note: 'mesh spring-damper 0x145580570: stock QuaternionSpringInterp to the capsule x tilt (MeshRotationStiffnessDamping, x 0.5 falling, 1/60 s sub-steps), yaw at most |V_xy| / 3000 x 180 deg/s',
      },
      {
        name: 'Model tilt target',
        value: `pitch ${r.tilt.pitch.toFixed(1)}, roll ${r.tilt.roll.toFixed(1)} (limits ${m.isFalling() ? `${AIR_LIMIT.pitch} / ${AIR_LIMIT.roll} air` : `${GROUND_LIMIT.pitch} / ${GROUND_LIMIT.roll} ground`})`,
        source: 'finding',
        note: 'lean from the pelvis-sway offset about the Pelvis bone (0x145585a30); in the air plus the air lean and vertical pitch (0x145584990) and the landing back-pitch toward 10 degrees near a walkable landing (0x145583ed0, the MeshLandingResponse sweep 0x1455a8d80); SMeshMovementResponseSettings C++ defaults',
      },
      {
        name: 'Pelvis sway',
        value: `offset (${o.x.toFixed(0)}, ${o.y.toFixed(0)}, ${o.z.toFixed(0)}) cm, fly blend ${r.flyBlend.toFixed(2)}`,
        source: 'finding',
        note: 'master pelvis sway 0x1455ab8b0: float springs per world axis, slope lean, floor drag-down, forced-turn pull; the model location 0x14557c470 moves the pelvis by it',
      },
      {
        name: 'Chassis animation values',
        value: `${s.animClass}: R ${s.minMaxPelvisOffset}, walk K (${s.walking.stiffness.join(', ')}) D (${s.walking.damping.join(', ')}), step ${s.walkStepLengthMax}, drag clamp ${s.dragDownToFootsClamp}, fly blend ${s.flyStateBlendTime} s`,
        source: 'assumed',
        note: 'data stand-in: the probe of the chassis ABP_* class defaults (findings/mesh-spring-damper.md part 5), embedded until the Exporter and Parser carry them',
      },
      {
        name: 'Model pivot',
        value: `Pelvis bone (${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)}) cm`,
        source: 'data',
        note: "the chassis model JSON's reference skeleton (GetComposedRefPoseMatrix, part 6), module attach taken as identity (the data's)",
      },
      {
        name: 'Jump reaction',
        value: `${s.groundJump.duration} s, ${s.groundJump.scale} cm x Curve_Jump_Animation_Float${r.reactions > 0 ? ` (${r.reactions} playing)` : ''}`,
        source: 'data',
        note: `CharacterModule.json jump_reaction.ground (${s.animClass}'s GroundJumpSettings); added at the Jump Jet jump start (0x14532c57d), evaluated as read (0x1455aaaa0, 0x145583b40)`,
      },
      {
        name: 'Model placement',
        value: `${this.base.z} cm on Z from the capsule centre`,
        source: 'finding',
        note: 'minus the capsule half-height (0x14559b8d0, step 4)',
      },
    ];
  }
}

/** The mesh pose's known gaps, for the H list. */
export const MESH_POSE_KNOWN_GAPS: readonly string[] = [
  'No leg animation: the model is the reference pose, so with the pelvis sway (ported exactly) the feet are not planted: up to about 0.5 m below the floor accelerating, 1 m stopping, 2 to 3 m walking up or down a 20-degree slope (findings/mesh-spring-damper.md part 6). The pelvis and everything on it are where the game puts them.',
  "Jump dip: the mesh dips by the jump reaction as the game moves it (read, findings/mesh-spring-damper.md part 6), but the game draws the body less low: on a settled standing jump (TECH-reppush-Siren-13-1, the second jump) the torso goes down 89 px on screen where the sim goes 125, with the start and the end of the dip within about a pixel (findings/jump-reaction-2026-12-12.md). The likely cause is the chassis animation instance's own pelvis spring (0x1453c37d0), which moves the Pelvis bone inside the mesh and is not ported (the leg animation).",
  "Landing sweep (0x1455a8d80): run at once on the static world and applied at the next update, as the game's async trace is; the reset 0x1455a924e is taken to clear the hit, the misses and the distance, and the ground's clear (0x1455a0680) to run every update on the ground (findings/static-gaps.md section 10).",
  'Chassis animation values (pelvis springs, step length, drag clamp, fly blend time, surface curves, jump settings) are a data stand-in from a probe export of the chassis ABP_* Blueprints until the Exporter and Parser carry them (06-open-items.md, Chores).',
  "Module attach: the chassis Pelvis component is taken to sit at the robot mesh's origin (every chassis's data says so); the runtime attach call is unread (part 6 Unknowns).",
  'Only the chassis is drawn: the torso aims at the camera on its own (unread), so torso, shoulders and weapons are not shown.',
  'Firing range Y4, by eye: after a 180-degree camera flick with W held the legs come round 2.5 to 3.0 s in; the simulated mesh is within 20 degrees of the capsule at 2.9 s and within 3 at 3.4 s (no frame-exact reading of the legs). The accelerating and stopping pitch, the pelvis offset and the 20-degree slope walk are unmeasured (findings/firing-range-2026-11-29.md, Y4).',
  "Mesh arithmetic: the quaternion and float springs follow UE's declared float and double types but are not checked bit for bit against UE (display only).",
];
