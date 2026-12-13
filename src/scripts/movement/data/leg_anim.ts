/**
 * The leg stepping's settings (rules/mesh_pose/legs/), from the chassis's
 * animation class in `ChassisAnimation.json`. What no Blueprint sets has
 * the native constructor's value (`0x145161f80`), written here with the
 * address that stores it (findings/leg-live-2026-12-12.md section 7).
 */
import type { Reader, VectorCurve } from './anim_reader';
import type { RichCurve } from './rich_curve';

type XY = readonly [number, number];

export interface LegSettings {
  /** `StepHeight`, cm. */
  stepHeight: number;
  /** `MaxFootSpeed`, cm/s. */
  maxFootSpeed: number;
  /** `TraceCapsuleRadius`, cm. */
  traceRadius: number;
  /** `DistanceToGroundTraceLen`, cm. */
  groundTraceLength: number;
  /** `MaxLandingTime`, s. */
  maxLandingTime: number;
  /** `IdleStepTime`, s; `IdleStepLenMultiplier`, of the step length. */
  idleStepTime: number;
  idleStepLength: number;
  /** `RunningDistanceMultiplier`. */
  runningDistanceMultiplier: number;
  /** `WalkingDistanceInterpCurve` over the walking ratio,
   * `RunningDistanceInterpCurve` over the running ratio and excess. */
  walkingDistance: RichCurve;
  runningDistance: RichCurve;
  /** Step length over the slope walked up, degrees. */
  surfaceStepLength: RichCurve;
  /** The stepping foot's extra path over the step, of the step length (x,
   * y) and height (z); the other foot's, running. */
  walkingFoot: VectorCurve;
  runningFoot: VectorCurve;
  runningOtherFoot: VectorCurve;
  /** The pelvis's path over the step, of `pelvisPathScale` (cm), and its
   * turn (x roll, y pitch, z yaw), of `pelvisTurnScale` (degrees). */
  pelvisPathScale: number;
  pelvisTurnScale: number;
  walkingPelvisPath: VectorCurve;
  walkingPelvisTurn: VectorCurve;
  runningPelvisPath: VectorCurve;
  runningPelvisTurn: VectorCurve;
  /** `FromFootsPelvisRotationScale` and `FromFootsPelvisStiffnessDamping`.
   * The translation scale beside them is read by nothing. */
  fromFeetScale: number;
  fromFeetSpring: XY;
  /** `DriftingData`, for a floor without a surface of its own. */
  drift: {
    otherFoot: XY;
    blendExponent: number;
    threshold: number;
    pelvisDown: number;
  };
  /** The foot's spring in the air. */
  airFootStiffness: number;
  airFootDamping: number;
  /** `FlyingFootTargetXYScale`. */
  airFootTargetXY: number;
  /** `JetpackEngineForcesPower`, `JetpackEngineForcesBurstTime` (s): how
   * the jets shake the feet. */
  jetPower: number;
  jetBurstTime: number;
  /** `ImpactStepEndData`: the jolt of a footfall, and its spread;
   * `ImpactDuration`, s. */
  footfall: { scale: number; spread: number; bySpeed: RichCurve };
  impactDuration: number;
  /** `SpreadValueOverStepPhase`: the rigs' `WalkingSpread`. */
  spreadOverStep: RichCurve;
}

export function legSettings(r: Reader): LegSettings {
  const drift = r.struct('drifting');
  const otherFoot: XY = drift.has('default_multipliers')
    ? drift.struct('default_multipliers').xy('other_foot', [0, 0])
    : [0, 0];
  const footfall = r.struct('step_end_impact');
  return {
    stepHeight: r.number('step_height', 120), // +0xe04
    maxFootSpeed: r.number('max_foot_speed', 4000), // +0xe00
    traceRadius: r.number('trace_capsule_radius', 250), // +0xe08
    groundTraceLength: r.number('distance_to_ground_trace_length', 3500), // +0x1df8
    maxLandingTime: r.number('max_landing_time', 0.75), // +0x1dfc
    idleStepTime: r.number('idle_step_time', 1), // +0x2578
    idleStepLength: r.number('idle_step_len_multiplier'),
    runningDistanceMultiplier: r.number('running_distance_multiplier', 1.5), // +0x1690
    walkingDistance: r.curve('walking_distance_curve'),
    runningDistance: r.curve('running_distance_curve'),
    surfaceStepLength: r.curve('step_length_by_surface_angle'),
    walkingFoot: r.vectorCurve('walking_current_foot_trajectory'),
    runningFoot: r.vectorCurve('running_current_foot_trajectory'),
    runningOtherFoot: r.vectorCurve('running_other_foot_trajectory'),
    pelvisPathScale: r.number('pelvis_additional_trajectory_value', 300), // +0x1160
    pelvisTurnScale: r.number('pelvis_additional_rotation_value', 90), // +0x1164
    walkingPelvisPath: r.vectorCurve('walking_pelvis_trajectory'),
    walkingPelvisTurn: r.vectorCurve('walking_pelvis_rotation'),
    runningPelvisPath: r.vectorCurve('running_pelvis_trajectory'),
    runningPelvisTurn: r.vectorCurve('running_pelvis_rotation'),
    fromFeetScale: r.number('from_foots_pelvis_rotation_scale'),
    fromFeetSpring: r.xy('from_foots_pelvis_stiffness_damping', [1, 1]), // +0xce8
    drift: {
      otherFoot,
      blendExponent: drift.number('blend_exponent', 0.5), // 0x145161a58
      threshold: drift.number('ratio_threshold', 0.5), // 0x145161a5f
      pelvisDown: drift.number('pelvis_down_offset', 100), // 0x145161a66
    },
    airFootStiffness: r.number('flying_foot_simulation_stiffness', 6), // +0x1e08
    airFootDamping: r.number('flying_foot_simulation_critical_damping', 0.25), // +0x1e0c
    airFootTargetXY: r.number('flying_foot_target_xy_scale', 1), // +0x1e10
    jetPower: r.number('jetpack_engine_forces_power', 100), // +0x20bc
    jetBurstTime: r.number('jetpack_engine_forces_burst_time', 2), // +0x20b8
    footfall: {
      scale: footfall.number('scale'),
      spread: footfall.number('spread_scale', 0),
      bySpeed: footfall.curve('multiplier_by_speed_ratio'),
    },
    impactDuration: r.number('impact_duration', 0.5), // +0x20c0
    spreadOverStep: r.curve('spread_over_step_phase'),
  };
}
