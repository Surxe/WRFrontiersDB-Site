/**
 * The leg stepping: where the game puts the feet and the pelvis each frame
 * (`USMasterChassisAnimInstance`'s update, `0x14539ed30`, in its order;
 * findings/leg-live-2026-12-12.md). The result is what the chassis's
 * Control Rig poses the legs from (rig/leg_rig.ts).
 *
 * Display only: nothing in the movement reads it.
 */
import type { ChassisAnimSettings } from '../../../data/chassis_anim';
import { evalCurve } from '../../../data/rich_curve';
import type { CollisionWorld } from '../../../collision/world';
import { fInterpTo } from '../../../math/spring';
import { quatUnrotateVector } from '../../../math/quat';
import { IDENTITY_TRANSFORM, type Transform } from '../../../math/transform';
import {
  add,
  addScaled,
  f32,
  isNearlyZero,
  safeNormal,
  scale,
  size,
  size2D,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../../math/vec';
import type { AnimProperties } from '../anim_properties';
import { LegRatios, realVelocity, type LegMode } from '../leg_ratios';
import { LegAir } from './air';
import { LegBody, type LegInput } from './body';
import { LegDrift } from './drift';
import { newFoot, toWorld } from './foot';
import { LegJumps } from './jumps';
import { clamp01, safeDivide } from './leg_math';
import { LegOutput, type Jolt } from './output';
import { LegPelvis } from './pelvis';
import { idleStepTime, LegStand } from './stand';
import { LegSway, slopeAngle } from './sway';
import { LegWalk } from './walk';

/** A longer update than this starts the feet anew from the pose, s. */
const GAP = 1;
/** Speed ratio under which a landing is over at once. */
const SLOW_LANDING = 0.75;

const NO_JOLT: Jolt = { spread: 0, direction: ZERO, phase: 1 };

/** The skeleton the stepping reads: its reference pose, and the pose last
 * drawn, which it starts from when the mode changes (LegRig). */
export interface LegSkeleton {
  restBone(name: string): Transform | null;
  posedBone(name: string): Transform | null;
}

export interface LegSteppingSetup {
  settings: ChassisAnimSettings;
  skeleton: LegSkeleton;
  feet: { leftFoot: string; rightFoot: string };
  collision: CollisionWorld;
  /** The pelvis's rest place in the mesh's space (data/model_pivot.ts). */
  pelvisRest: Vec3;
  /** 0 to 1; the stride's length and the jets' shaking vary by it. */
  random?: () => number;
}

export class LegStepping {
  readonly body: LegBody;
  private readonly skeleton: LegSkeleton;
  private readonly sway: LegSway;
  private readonly drift: LegDrift;
  private readonly pelvis: LegPelvis;
  private readonly walk: LegWalk;
  private readonly stand: LegStand;
  private readonly air: LegAir;
  private readonly output: LegOutput;
  private started = false;
  private location: Vec3 = ZERO;
  private jolt: Jolt = NO_JOLT;
  /** `+0x2fb0`. */
  private forcedTurn = 0;
  private sinceJets = Infinity;
  /** `+0xe38`. */
  private walkingSpread = 0;

  constructor(setup: LegSteppingSetup) {
    const { settings, skeleton, feet } = setup;
    const foot = (bone: string) => {
      const ref = skeleton.restBone(bone);
      if (!ref) throw new Error(`the model has no foot bone ${bone}`);
      return newFoot(bone, ref);
    };
    this.skeleton = skeleton;
    this.body = new LegBody(
      settings,
      foot(feet.leftFoot),
      foot(feet.rightFoot),
      setup.pelvisRest,
      new LegRatios(settings),
      new LegJumps(),
      setup.collision,
      setup.random ?? Math.random
    );
    this.sway = new LegSway(this.body);
    this.drift = new LegDrift(this.body);
    this.pelvis = new LegPelvis(this.body);
    this.walk = new LegWalk(this.body, this.drift);
    this.stand = new LegStand(this.body, this.pelvis);
    this.air = new LegAir(this.body);
    this.output = new LegOutput(this.body);
  }

  get mode(): LegMode {
    return this.body.mode;
  }

  /** A jump began (`OnJumpStarted`, `0x1453a3470`): the feet hold where
   * they are until it lifts off. Its settings by the mode the legs are in
   * (`0x1453a3470`): the in-air ones only while they hang. */
  jumpStarted(): void {
    const { body } = this;
    this.anchorFeet();
    const { groundJump, inAirJump } = body.settings;
    body.jumps.start(body.mode === 'air' ? inAirJump : groundJump, body.mode);
    this.sinceJets = Infinity;
  }

  /** A new robot: standing in the reference pose. */
  reset(): void {
    this.started = false;
  }

  /** One frame; the rigs' input. */
  update(input: LegInput): AnimProperties {
    const { body } = this;
    const dt = f32(input.dt);
    body.input = { ...input, dt };
    if (!this.started) this.start(input);
    body.previousMesh = body.mesh;
    body.mesh = input.mesh;
    if (dt > 1e-8) this.advance(dt);
    this.location = input.location;
    return this.output.write(this.jolt, this.walkingSpread);
  }

  private start(input: LegInput): void {
    const { body } = this;
    this.started = true;
    this.location = input.location;
    body.mesh = input.mesh;
    body.mode = input.walking ? 'stand' : 'air';
    body.realVelocity = ZERO;
    body.deceleration = ZERO;
    body.sideways = 0;
    body.slope = 0;
    body.sway = IDENTITY_TRANSFORM;
    body.dashProgress = 0;
    body.ratios.reset();
    body.jumps.clear();
    this.jolt = NO_JOLT;
    this.forcedTurn = 0;
    this.sinceJets = Infinity;
    this.walkingSpread = 0;
    this.sway.reset();
    this.drift.reset();
    this.pelvis.reset();
    this.output.reset();
    for (const foot of [body.left, body.right])
      Object.assign(foot, newFoot(foot.bone, foot.ref));
    this.enter(body.mode, (bone) => this.skeleton.restBone(bone));
    if (body.mode === 'stand') this.stand.enter();
  }

  private advance(dt: number): void {
    const { body, pelvis } = this;
    const { ratios, input } = body;
    if (dt > GAP) this.enter(body.mode);
    this.updateVelocity(dt);
    ratios.updateSpeed({
      dt,
      realVelocity: body.realVelocity,
      maxSpeed: input.maxSpeed,
    });
    this.updateJets(dt);
    ratios.updateFly(dt, body.mode);
    this.updateTimers(dt);
    this.selectMode(dt);
    if (body.mode === 'stand') this.stand.carry();
    this.sway.update(this.drift.ratio, this.forcedTurn);
    pelvis.updatePath();
    pelvis.updateFromFeet();
    this.drift.update();
    if (body.mode !== 'stand') pelvis.updateStance();

    const { step } = body;
    step.travel = add(
      step.travel,
      sub(body.mesh.Translation, body.previousMesh.Translation)
    );
    step.travelled = f32(size(step.travel));
    if (body.mode === 'walk') {
      this.shiftAnchors(dt);
      const ended = this.walk.update();
      this.walkingSpread = evalCurve(
        body.settings.legs.spreadOverStep,
        step.phase
      );
      if (ended) this.footfall();
    } else if (body.mode === 'air') this.air.update(this.sinceJets);
    else this.stand.update();
    pelvis.compose();
  }

  /** `0x1453cc290` and virtual 148. */
  private updateVelocity(dt: number): void {
    const { body } = this;
    const { input } = body;
    const seen = (v: Vec3) => quatUnrotateVector(body.mesh.Rotation, v);
    const real = realVelocity(this.location, input.location, dt);
    body.deceleration = scale(sub(body.realVelocity, real), 1 / dt);
    body.realVelocity = real;
    body.velocity = seen(input.velocity);
    body.velocityDirection = safeNormal(body.velocity);
    body.realDirection = safeNormal(seen(real));
    body.moveInput = seen(input.moveInput);
    body.slope = fInterpTo(
      body.slope,
      f32(slopeAngle(body.realDirection)),
      dt,
      2
    );
    body.sideways = fInterpTo(
      body.sideways,
      isNearlyZero(body.velocityDirection)
        ? 0
        : Math.abs(body.velocityDirection.y),
      dt,
      4
    );
  }

  /** The jets run from a jump's start until its entry ends, and while
   * flying; their burst starts at the jump's effect. */
  private updateJets(dt: number): void {
    const { body } = this;
    body.jumps.update(dt);
    this.sinceJets = body.jumps.sinceBurst ?? this.sinceJets + dt;
    body.jets = body.input.flying || body.jumps.active;
  }

  /** `0x1453b2600`, after the fly blend. */
  private updateTimers(dt: number): void {
    const { body } = this;
    const { input, settings } = body;
    body.dashProgress = f32(input.dashProgress);
    this.forcedTurn = input.forcedTurn
      ? f32(input.forcedTurnRatio)
      : fInterpTo(this.forcedTurn, 0, dt, 3);
    const { jolt } = this;
    if (jolt.phase < 1) {
      const phase = f32(
        clamp01(jolt.phase + dt / settings.legs.impactDuration)
      );
      this.jolt = {
        phase,
        direction: scale(jolt.direction, 1 - phase),
        spread: f32(jolt.spread * (1 - phase ** 0.25)),
      };
    }
  }

  /** `0x14538c4d0`. */
  private selectMode(dt: number): void {
    const { body } = this;
    const { input, left, right, ratios, step } = body;
    const speed = size2D(input.velocity);
    const falling = !input.walking;
    if (!falling && body.mode === 'air')
      body.landingTime = f32(body.landingTime + dt);
    const held = body.jumps.pushOffMode;
    if (held) {
      body.mode = held;
      return;
    }
    const close = f32(body.legLength * f32(0.15));
    const landed =
      body.mode !== 'air' ||
      [left, right].every(
        (foot) =>
          size(sub(foot.now.Translation, foot.target.Translation)) < close
      ) ||
      ratios.absolute < SLOW_LANDING ||
      body.landingTime >= body.settings.legs.maxLandingTime;
    if (
      !falling &&
      speed > 0 &&
      landed &&
      Math.abs(body.dashProgress) <= 1e-8
    ) {
      if (body.mode === 'walk') return;
      this.enter('walk');
      return;
    }
    if (falling || speed > 0 || !landed) {
      if (body.mode === 'air' || (!falling && landed)) return;
      this.enter('air');
      return;
    }
    if (body.mode !== 'stand') this.beginStanding(step.phase);
  }

  /** Standing from walking finishes the step in progress; from the air both
   * feet go to their places. */
  private beginStanding(phase: number): void {
    const { body } = this;
    const wasWalking = body.mode === 'walk';
    const midStep = wasWalking && phase > 0.0001;
    const { step } = body;
    const steppedRight = step.right;
    const foot = body.stepping;
    const other = body.standing;
    const before = { ...foot };
    const otherNow = other.now;
    this.stand.enter();
    const aimed = foot.target;
    this.enter('stand');
    if (!wasWalking) return;
    this.stand.finishStep();
    step.right = steppedRight;
    foot.now = before.now;
    foot.start = midStep ? before.start : before.now;
    foot.target = midStep ? before.target : aimed;
    other.start = otherNow;
    other.now = otherNow;
    other.target = otherNow;
    this.anchorFeet();
    if (!midStep) return;
    const length = size2D(
      sub(before.target.Translation, before.start.Translation)
    );
    const part = f32(
      clamp01(safeDivide(f32(length), body.settings.walkStepLengthMax * 0.5))
    );
    step.time = f32(idleStepTime(body, part) * phase);
    step.phase = phase;
  }

  /** The mode's start (virtual 146 `0x145398f90`, and `0x145398cb0` for
   * the air): on the ground the feet start from the pose last drawn. */
  private enter(
    mode: LegMode,
    bone = (name: string) => this.skeleton.posedBone(name)
  ): void {
    const { body } = this;
    const { step } = body;
    body.mode = mode;
    body.landingTime = 0;
    if (mode === 'air') {
      body.dashProgress = 0;
      this.walkingSpread = 0;
      for (const foot of [body.left, body.right]) {
        foot.floorNear = 0;
        foot.spring = newFoot(foot.bone, foot.ref).spring;
      }
    } else {
      for (const foot of [body.left, body.right]) {
        const posed = bone(foot.bone);
        if (!posed) continue;
        // The game reads the bone from the pose drawn last, with the mesh
        // where it is now.
        foot.planted = toWorld(posed, body.mesh);
        foot.start = { ...foot.start, Translation: posed.Translation };
        foot.floorNear = 0;
      }
      step.phase = 0;
      step.travel = ZERO;
      step.travelled = 0;
      step.time = 0;
    }
    this.anchorFeet();
    body.sway = body.pelvis;
  }

  /** `0x145385200`: hold both feet in the world where they are. */
  private anchorFeet(): void {
    const { body } = this;
    for (const foot of [body.left, body.right])
      foot.anchor = toWorld(foot.now, body.mesh);
  }

  /** In the update itself (`0x14539ed30`): coming out of the air the
   * anchors follow the body a little. */
  private shiftAnchors(dt: number): void {
    const { body } = this;
    const fly = body.ratios.flyAlpha;
    if (Math.abs(fly) <= 1e-8) return;
    const { x, y } = body.realVelocity;
    for (const foot of [body.left, body.right])
      foot.anchor = {
        ...foot.anchor,
        Translation: addScaled(
          foot.anchor.Translation,
          vec(x, y, 0),
          dt * f32(fly ** 3 * 0.35)
        ),
      };
  }

  /** The jolt of a step's end (`0x1453b1e30`): downward, by speed. */
  private footfall(): void {
    const { footfall } = this.body.settings.legs;
    const power =
      footfall.scale * evalCurve(footfall.bySpeed, this.body.ratios.absolute);
    this.jolt = {
      phase: 0,
      spread: f32(this.jolt.spread + footfall.spread),
      direction: addScaled(this.jolt.direction, vec(0, 0, -1), power),
    };
  }
}
