/**
 * The visible mesh's pose (MVP session 6a; findings/mesh-spring-damper.md
 * parts 4 to 6): the spring-damper's yaw, the pelvis sway and its tilt,
 * the mesh location, the jump reaction, the pivot from the model JSON, the
 * chassis animation values, and the whole pose on Loki driven by the
 * rules layer.
 *
 * Expected values come from the finding's own scripts
 * (findings/tools/py/mesh_spring_sim.py, mesh_tilt_sim.py), run on the
 * finding's simplified straight-line speed model (Loki level 13), which
 * the tests below reproduce. The scripts use doubles and libm sin/cos; the
 * port uses UE's float types and FMath::SinCos, hence the tolerances.
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  f32,
  size2D,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../src/scripts/movement/math/vec';
import {
  IDENTITY_QUAT,
  quatRotateVector,
  quatRotator,
  rotatorQuat,
} from '../../src/scripts/movement/math/quat';
import { rotatorQuaternion } from '../../src/scripts/movement/math/rotator_quat';
import { twoLeggedChassis } from '../../src/scripts/movement/data/chassis_list';
import {
  pelvisPivot,
  type PivotBone,
} from '../../src/scripts/movement/data/model_pivot';
import { MeshRotation } from '../../src/scripts/movement/rules/mesh_pose/mesh_rotation';
import {
  dragDown,
  limitToCone,
  PelvisSway,
  type SwayInput,
} from '../../src/scripts/movement/rules/mesh_pose/pelvis_sway';
import {
  AIR_LIMIT,
  clampTilt,
  GROUND_LIMIT,
  softClamp,
  swayTilt,
  type Tilt,
} from '../../src/scripts/movement/rules/mesh_pose/tilt';
import {
  aboutPivot,
  IDENTITY_TRANSFORM,
  reactionTransform,
} from '../../src/scripts/movement/rules/mesh_pose/reaction';
import {
  MESH_POSE_KNOWN_GAPS,
  meshRelativeLocation,
} from '../../src/scripts/movement/rules/mesh_pose/mesh_pose';
import {
  LandingSweep,
  smoothStep,
} from '../../src/scripts/movement/rules/mesh_pose/landing';
import type { CollisionWorld } from '../../src/scripts/movement/collision/world';
import { RobotCharacter } from '../../src/scripts/movement/rules/robot_character';
import { parseFuelResource } from '../../src/scripts/movement/data/character';
import { parseJetpack } from '../../src/scripts/movement/data/jump_ability';
import { parseDash } from '../../src/scripts/movement/data/dash_ability';
import {
  FLOOR,
  chassisAnim,
  chassisFuel,
  LOKI,
  chassisOn,
  readTable,
  restingZ,
} from './support/rules_fixture';

const DT = 1 / 60;
const MODELS = path.join(
  process.cwd(),
  'WRFrontiersDB-Data',
  'current',
  'Models'
);

function modelBones(chassisId: string): PivotBone[] {
  const model = JSON.parse(
    fs.readFileSync(path.join(MODELS, `${chassisId}.json`), 'utf-8')
  ) as { bones: PivotBone[] };
  return model.bones;
}

function pivotOf(chassisId: string): Vec3 {
  const pivot = pelvisPivot(modelBones(chassisId));
  if (!pivot) throw new Error(`${chassisId}: no Pelvis`);
  return pivot;
}

// ---- The finding's straight-line speed model (mesh_spring_sim.py) ----

type Keys = readonly (readonly [number, number])[];
function lin(keys: Keys, x: number): number {
  if (x <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [x0, y0] = keys[i - 1];
    const [x1, y1] = keys[i];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return keys[keys.length - 1][1];
}
const T3: Keys = [
  [0, 3000],
  [450, 3000],
  [850, 1100],
  [1500, 400],
  [2400, 220],
];
const T4: Keys = [
  [0, 3000],
  [500, 3000],
  [1100, 1100],
  [1800, 500],
  [3000, 350],
];
const accel = (v: number): number =>
  lin(T3, v) * (1 - 0.4667) + lin(T4, v) * 0.4667;
const brake = (v: number): number =>
  lin(
    [
      [500, 2039.6],
      [1087.9, 1178.3],
      [3324.3, 1339.2],
      [5000, 3500],
    ],
    v
  ) *
    (1 - 0.4667) +
  lin(
    [
      [500, 2539.6],
      [1387.9, 1378.3],
      [3324.3, 1639.2],
      [5000, 3500],
    ],
    v
  ) *
    0.4667;
const VMAX = 3222.2222;

const yawQuat = (yaw: number) => rotatorQuaternion(0, yaw, 0);

describe('mesh spring-damper: yaw (part 4)', () => {
  // mesh_spring_sim.py run(300, 1/60, 90): [update, speed, capsule yaw, mesh yaw]
  const ROWS: readonly [number, number, number, number][] = [
    [1, 50, 60, 0.05],
    [2, 100, 90, 0.15],
    [4, 200, 90, 0.5],
    [10, 500, 90, 2.75],
    [31, 1083.0220752211096, 90, 20.785102661006647],
    [61, 1470.7562721528363, 90, 59.15091547208509],
    [91, 1728.9115118857894, 90, 83.21615067693197],
    [114, 1889.5702001629795, 90, 89.06721273042197],
    [145, 2087.8813212401446, 90, 90.50985296632584],
    [250, 2657.498469225109, 90, 90.00035904960748],
  ];

  function turn90(): Map<number, { speed: number; cap: number; mesh: number }> {
    const r = new MeshRotation();
    let v = 0;
    let cap = 0;
    const out = new Map<number, { speed: number; cap: number; mesh: number }>();
    for (let n = 1; n <= 300; n++) {
      v = Math.min(VMAX, v + accel(v) * DT);
      cap = Math.min(90, cap + (v <= 200 ? 3600 : 180) * DT);
      const result = r.update(
        {
          dt: DT,
          capsuleRotation: yawQuat(cap),
          velocity: vec(v, 0, 0),
          walking: true,
          falling: false,
          stiffness: 8,
          damping: 0.85,
          reaction: IDENTITY_QUAT,
          tilt: { pitch: 0, roll: 0 },
        },
        yawQuat(0)
      );
      out.set(n, { speed: v, cap, mesh: result.yaw });
    }
    return out;
  }

  it('follows the worked example (the yaw limit, then the spring)', () => {
    const run = turn90();
    for (const [n, speed, cap, mesh] of ROWS) {
      const got = run.get(n);
      expect(got?.speed).toBeCloseTo(speed, 6);
      expect(got?.cap).toBeCloseTo(cap, 9);
      // The limit binds early (float32 limit): exact to float rounding;
      // the spring part is within 0.002 degrees of the script.
      expect(Math.abs((got?.mesh ?? NaN) - mesh)).toBeLessThan(2e-3);
    }
  });

  it('cannot turn while standing still, whatever the capsule does', () => {
    const r = new MeshRotation();
    for (let n = 0; n < 120; n++) {
      const out = r.update(
        {
          dt: DT,
          capsuleRotation: yawQuat(n < 2 ? 0 : 170),
          velocity: ZERO,
          walking: true,
          falling: false,
          stiffness: 8,
          damping: 0.85,
          reaction: IDENTITY_QUAT,
          tilt: { pitch: 0, roll: 0 },
        },
        yawQuat(0)
      );
      expect(out.yaw).toBe(0);
    }
  });

  it('turns at most 180 x dt degrees per update at |V_xy| = 3000', () => {
    // A stiff spring wants more than the limit from the second update on.
    const r = new MeshRotation();
    const input = {
      dt: DT,
      capsuleRotation: yawQuat(120),
      velocity: vec(0, 3000, 0),
      walking: true,
      falling: false,
      stiffness: 400,
      damping: 1,
      reaction: IDENTITY_QUAT,
      tilt: { pitch: 0, roll: 0 },
    };
    const limit = f32(f32(f32(3000 / 3000) * 180) * f32(DT));
    let last = 0;
    for (let n = 1; n <= 30; n++) {
      const yaw = r.update(input, yawQuat(0)).yaw;
      expect(yaw - last).toBeLessThanOrEqual(limit + 1e-9);
      if (n >= 3) expect(yaw - last).toBeCloseTo(limit, 9);
      last = yaw;
    }
  });

  it('halves the stiffness while falling (slower once the limit releases)', () => {
    const settle = (falling: boolean): number => {
      const r = new MeshRotation();
      let yaw = 0;
      for (let n = 0; n < 30; n++)
        yaw = r.update(
          {
            dt: DT,
            capsuleRotation: yawQuat(60),
            velocity: vec(6000, 0, 0),
            walking: !falling,
            falling,
            stiffness: 8,
            damping: 0.85,
            reaction: IDENTITY_QUAT,
            tilt: { pitch: 0, roll: 0 },
          },
          yawQuat(0)
        ).yaw;
      return yaw;
    };
    expect(settle(true)).toBeLessThan(settle(false));
    expect(settle(true)).toBeGreaterThan(0);
  });
});

// ---- The pelvis sway and its tilt (part 5) ----

const LOKI_ANIM = chassisAnim(LOKI);
/** The script's Loki pivot (SKEL, same as the mesh skeleton for Loki). */
const LOKI_PIVOT = vec(0, 0, 651.96765);

function swayInput(over: Partial<SwayInput>): SwayInput {
  return {
    dt: DT,
    capsuleRotation: IDENTITY_QUAT,
    capsuleLocation: ZERO,
    meshBase: vec(0, 0, -700),
    velocity: ZERO,
    acceleration: ZERO,
    onGround: true,
    air: false,
    forcedTurn: false,
    forcedTurnRotationRatio: 0,
    floorWalkable: true,
    floorImpactNormal: vec(0, 0, 1),
    ...over,
  };
}

/** The tilt the spring-damper targets from a sway (ground, walking lean). */
function groundTilt(sway: PelvisSway, pivot: Vec3): Tilt {
  const lean = LOKI_ANIM.walking.lean;
  return clampTilt(
    swayTilt(sway.offset, pivot, { x: lean[0], y: lean[1] }),
    GROUND_LIMIT
  );
}

describe('pelvis sway and tilt: flat ground, W held 3 s then released (part 5)', () => {
  // mesh_tilt_sim.py run(180, 480): [update, speed, offset.x, target pitch, mesh pitch, offset.z]
  const ROWS: readonly number[][] = [
    [3, 150, 3.8226, -0.2428, -0.0117, -1.9113],
    [10, 500, 33.6582, -4.2388, -1.0335, -16.8291],
    [20, 857.7317, 91.9072, -12.3213, -6.0991, -45.9536],
    [30, 1065.916, 133.6002, -17.7542, -13.058, -66.8001],
    [45, 1287.8255, 157.9685, -18.0, -19.4315, -78.9842],
    [62, 1480.6758, 151.7848, -18.0, -20.9505, -75.8924],
    [90, 1721.336, 114.4777, -16.0181, -18.9541, -57.2389],
    [120, 1929.2856, 76.5815, -11.152, -12.5127, -38.2908],
    [180, 2292.3486, 36.8746, -5.5597, -4.9534, -18.4373],
    [195, 1952.6974, -5.243, 0.0467, -2.4185, -2.6215],
    [225, 1297.0463, -122.3992, 4.1068, 4.6422, -61.1996],
    [270, 0, -217.9154, 6.8245, 7.9186, -108.9577],
    [300, 0, -49.9586, 1.9554, 3.8368, -24.9793],
    [360, 0, -0.696, 0.0288, -0.6423, -0.348],
  ];

  function run() {
    const sway = new PelvisSway(LOKI_ANIM, LOKI_PIVOT);
    const mesh = new MeshRotation();
    let x = 0;
    let v = 0;
    const out = new Map<number, number[]>();
    for (let n = 1; n <= 480; n++) {
      const held = n <= 180;
      v = held
        ? Math.min(VMAX, v + accel(v) * DT)
        : Math.max(0, v - brake(v) * DT);
      x += v * DT;
      const tilt = sway.initialised
        ? groundTilt(sway, LOKI_PIVOT)
        : { pitch: 0, roll: 0 };
      const m = mesh.update(
        {
          dt: DT,
          capsuleRotation: IDENTITY_QUAT,
          velocity: vec(v, 0, 0),
          walking: true,
          falling: false,
          stiffness: 8,
          damping: 0.85,
          reaction: IDENTITY_QUAT,
          tilt,
        },
        IDENTITY_QUAT
      );
      sway.update(
        swayInput({
          capsuleLocation: vec(x, 0, 0),
          velocity: vec(v, 0, 0),
          acceleration: held ? vec(accel(v), 0, 0) : ZERO,
        })
      );
      out.set(n, [v, sway.offset.x, tilt.pitch, m.pitch, sway.offset.z]);
    }
    return out;
  }

  it('matches the worked example: offset, target pitch and mesh pitch', () => {
    const got = run();
    for (const [n, speed, ox, tp, mp, oz] of ROWS) {
      const row = got.get(n) ?? [];
      expect(row[0]).toBeCloseTo(speed, 3);
      // float32 springs on world coordinates (x reaches 9000 cm).
      expect(Math.abs(row[1] - ox)).toBeLessThan(0.02);
      expect(Math.abs(row[4] - oz)).toBeLessThan(0.02);
      expect(Math.abs(row[2] - tp)).toBeLessThan(2e-3);
      expect(Math.abs(row[3] - mp)).toBeLessThan(2e-3);
    }
  });

  it('clamps the ground tilt to 18 / 14 degrees', () => {
    const t = clampTilt(
      swayTilt(vec(400, -400, 0), LOKI_PIVOT, { x: 1.25, y: 1.75 }),
      GROUND_LIMIT
    );
    expect(t.pitch).toBe(-18);
    expect(t.roll).toBe(-14);
    expect(AIR_LIMIT).toEqual({ pitch: 34, roll: 21 });
  });
});

describe('pelvis sway on slopes, steady state (part 5)', () => {
  /** Walk at constant speed along a slope until the sway settles. */
  function steadyPitch(
    slopeDeg: number,
    uphill: boolean,
    across = false
  ): Tilt {
    const s = (slopeDeg * Math.PI) / 180;
    const sg = uphill ? 1 : -1;
    // Slowly, so the springs' one-frame lead (below) is negligible: the
    // finding's steady state assumes the lag equals the target.
    const speed = 10;
    const velocity = across
      ? vec(0, speed, 0)
      : vec(speed * Math.cos(s), 0, sg * speed * Math.sin(s));
    const normal = vec(-sg * Math.sin(s), 0, Math.cos(s));
    const sway = new PelvisSway(LOKI_ANIM, LOKI_PIVOT);
    let location = ZERO;
    for (let n = 0; n < 3600; n++) {
      location = vec(
        location.x + velocity.x * DT,
        location.y + velocity.y * DT,
        location.z + velocity.z * DT
      );
      sway.update(
        swayInput({
          capsuleLocation: location,
          velocity,
          acceleration: vec(1, 0, 0),
          floorImpactNormal: normal,
        })
      );
    }
    return groundTilt(sway, LOKI_PIVOT);
  }

  // mesh_tilt_sim.py steady(): [slope, uphill, downhill]
  const STEADY: readonly [number, number, number][] = [
    [10, 1.2975022530607712, -6.486802720983457],
    [20, 2.1280275323016724, -12.528779565934412],
    [30, 2.9729419759573705, -18],
  ];

  it('pitches up a little uphill and strongly downhill', () => {
    for (const [slope, up, down] of STEADY) {
      expect(Math.abs(steadyPitch(slope, true).pitch - up)).toBeLessThan(0.02);
      expect(Math.abs(steadyPitch(slope, false).pitch - down)).toBeLessThan(
        0.02
      );
    }
  });

  it('adds nothing walking across a slope', () => {
    const t = steadyPitch(20, true, true);
    expect(Math.abs(t.pitch)).toBeLessThan(0.01);
    expect(Math.abs(t.roll)).toBeLessThan(0.05);
  });

  it("leads a constant speed by the stock spring's feed-forward (mesh_tilt_sim.py float_spring)", () => {
    // At 1000 cm/s and 60 fps the X spring (K 6, damping 1) settles 14.857
    // cm ahead of its moving target (the target-velocity term overshoots
    // by about one frame of travel), so walking steadily on flat ground
    // shifts the pelvis back and tilts the model about 0.6 degrees nose up;
    // the finding's steady-state slope table (lag = target) leaves this out.
    const sway = new PelvisSway(LOKI_ANIM, LOKI_PIVOT);
    let x = 0;
    for (let n = 0; n < 1800; n++) {
      x += 1000 * DT;
      sway.update(
        swayInput({
          capsuleLocation: vec(x, 0, 0),
          velocity: vec(1000, 0, 0),
          acceleration: vec(1, 0, 0),
        })
      );
    }
    expect(sway.offset.x).toBeCloseTo(-14.857372650083562, 1);
    expect(groundTilt(sway, LOKI_PIVOT).pitch).toBeCloseTo(0.57, 1);
  });

  it('drags the pelvis down along the slope, not across it', () => {
    const n = vec(-Math.sin(Math.PI / 9), 0, Math.cos(Math.PI / 9));
    expect(dragDown(n, vec(1000, 0, 364), 1100, 300)).toBeCloseTo(-248.9, 1);
    expect(dragDown(n, vec(0, 1000, 0), 1100, 300)).toBeCloseTo(0, 12);
    expect(dragDown(vec(0, 0, 1), vec(1000, 0, 0), 1100, 300)).toBeCloseTo(
      0,
      12
    );
  });

  it('keeps the surface direction within 30 degrees of up', () => {
    const steep = vec(Math.sin(0.8), 0, Math.cos(0.8));
    const limited = limitToCone(steep, vec(0, 0, 1), 30);
    expect(Math.acos(limited.z) * (180 / Math.PI)).toBeCloseTo(30, 9);
    const shallow = vec(Math.sin(0.3), 0, Math.cos(0.3));
    expect(limitToCone(shallow, vec(0, 0, 1), 30)).toEqual(shallow);
  });

  it('resets to zero once out of a valid mode and settled', () => {
    const sway = new PelvisSway(LOKI_ANIM, LOKI_PIVOT);
    let x = 0;
    for (let n = 0; n < 60; n++) {
      x += 1000 * DT;
      sway.update(
        swayInput({
          capsuleLocation: vec(x, 0, 0),
          velocity: vec(1000, 0, 0),
          acceleration: vec(1, 0, 0),
        })
      );
    }
    expect(sway.offset.x).toBeGreaterThan(10);
    for (let n = 0; n < 600 && sway.initialised; n++)
      sway.update(
        swayInput({ capsuleLocation: vec(x, 0, 0), onGround: false })
      );
    expect(sway.initialised).toBe(false);
    expect(sway.offset).toEqual(ZERO);
  });
});

describe('soft clamp (0x14557d480)', () => {
  it('passes small values and approaches the maximum', () => {
    expect(softClamp(0.5, 0.75, 1)).toBe(0.5);
    expect(softClamp(-0.75, 0.75, 1)).toBe(-0.75);
    expect(softClamp(5, 0.75, 1)).toBeLessThan(1);
    expect(softClamp(5, 0.75, 1)).toBeGreaterThan(0.99);
    expect(softClamp(-1, 0.75, 1)).toBeCloseTo(
      -(0.75 + 0.25 * (1 - Math.exp(-1))),
      12
    );
  });
});

describe('mesh location (part 6, 0x14557c470)', () => {
  // Part 6's "Numbers" table: [offset x, offset z, mesh pitch, mesh root x, mesh root z]
  const ROWS: readonly number[][] = [
    [33.7, -16.8, -1.03, 21.9, -716.7],
    [91.9, -46.0, -6.1, 22.6, -742.3],
    [158.0, -79.0, -19.43, -58.9, -741.8],
    [151.8, -75.9, -20.95, -81.3, -732.8],
    [-217.9, -109.0, 7.92, -128.1, -802.7],
  ];

  it('tilts the mesh about the pelvis and shifts the pelvis by the offset', () => {
    for (const [ox, oz, pitch, rx, rz] of ROWS) {
      const rel = meshRelativeLocation({
        capsuleRotation: IDENTITY_QUAT,
        meshRotation: rotatorQuaternion(pitch, 0, 0),
        reaction: IDENTITY_TRANSFORM,
        offset: vec(ox, 0, oz),
        pivot: LOKI_PIVOT,
        base: vec(0, 0, -700),
      });
      expect(rel.x).toBeCloseTo(rx, 0);
      expect(rel.y).toBeCloseTo(0, 9);
      expect(rel.z).toBeCloseTo(rz, 0);
    }
  });

  it('keeps the pelvis at capsule + Q (base + offset + Yaw pivot), whatever the tilt', () => {
    const capsule = rotatorQuaternion(0, 35, 0);
    const offset = vec(40, -12, -30);
    for (const [pitch, roll] of [
      [0, 0],
      [-15, 4],
      [9, -11],
    ]) {
      const mesh = rotatorQuat({ pitch, yaw: 35 + 7, roll });
      const rel = meshRelativeLocation({
        capsuleRotation: capsule,
        meshRotation: mesh,
        reaction: IDENTITY_TRANSFORM,
        offset,
        pivot: LOKI_PIVOT,
        base: vec(0, 0, -700),
      });
      // The pelvis in the capsule frame: rel + R pivot, R = the mesh's
      // rotation relative to the capsule (Yaw(7) P).
      const relMesh = rotatorQuaternion(pitch, 7, roll);
      const pelvis = vec(
        rel.x + quatRotateVector(relMesh, LOKI_PIVOT).x,
        rel.y + quatRotateVector(relMesh, LOKI_PIVOT).y,
        rel.z + quatRotateVector(relMesh, LOKI_PIVOT).z
      );
      const expected = quatRotateVector(rotatorQuaternion(0, 7, 0), LOKI_PIVOT);
      expect(pelvis.x).toBeCloseTo(offset.x + expected.x, 6);
      expect(pelvis.y).toBeCloseTo(offset.y + expected.y, 6);
      expect(pelvis.z).toBeCloseTo(-700 + offset.z + expected.z, 6);
    }
  });
});

describe('jump reaction (part 6)', () => {
  it('turns off-axis pivots a little (Alpha) and on-axis ones not at all (Loki)', () => {
    const alpha = vec(-17.92, 0, 800);
    for (const [z, pitch] of [
      [0, -1.2828891652240018],
      [-254, -0.9739024028014309],
    ]) {
      const r = quatRotator(
        reactionTransform(z / 350, 0, 350, vec(1, 0, 0), alpha).rotation
      );
      expect(r.pitch).toBeCloseTo(pitch, 9);
      expect(r.roll).toBeCloseTo(0, 9);
    }
    const loki = reactionTransform(-0.6, 0, 350, vec(1, 0, 0), LOKI_PIVOT);
    loki.rotation.forEach((c, i) => expect(c).toBeCloseTo([0, 0, 0, 1][i], 12));
    expect(loki.translation.z).toBeCloseTo(-210, 9);
  });

  it('0x1455845a0 keeps the pivot where the translation puts it', () => {
    const t = aboutPivot(
      rotatorQuaternion(-12, 5, 3),
      vec(4, 5, -6),
      LOKI_PIVOT
    );
    const moved = quatRotateVector(t.rotation, LOKI_PIVOT);
    expect(moved.x + t.translation.x).toBeCloseTo(LOKI_PIVOT.x + 4, 9);
    expect(moved.y + t.translation.y).toBeCloseTo(LOKI_PIVOT.y + 5, 9);
    expect(moved.z + t.translation.z).toBeCloseTo(LOKI_PIVOT.z - 6, 9);
  });
});

describe('the pivot and the chassis animation values (data)', () => {
  it("takes the Pelvis bone from the model's own skeleton (part 6's corrected pivots)", () => {
    const cases: [string, Vec3][] = [
      ['BP_Module_Loki_Chassis.0', vec(0, 0, 651.97)],
      ['BP_Module_Alpha_Chassis.0', vec(-17.92, 0, 800.0)],
      ['BP_Module_Angler_Chassis.0', vec(0, 0, 660.26)],
      ['BP_Module_Grim_Chassis.0', vec(0, 0, 1099.65)],
      ['BP_Module_Hitcher_Chassis.0', vec(0, 0, 647.16)],
      ['BP_Module_Vityaz_Chassis.0', vec(-10.11, 0, 641.8)],
      ['BP_Module_Raven_Chassis.0', vec(0.47, 0.43, 686.53)],
    ];
    for (const [id, expected] of cases) {
      const p = pivotOf(id);
      expect(p.x).toBeCloseTo(expected.x, 1);
      expect(p.y).toBeCloseTo(expected.y, 1);
      expect(p.z).toBeCloseTo(expected.z, 1);
    }
  });

  it('has values for every two-legged chassis and fails loudly for others', () => {
    const twoLegged = twoLeggedChassis(readTable('CharacterModule'));
    expect(twoLegged.length).toBe(38);
    for (const id of twoLegged) expect(() => chassisAnim(id)).not.toThrow();
    expect(() => chassisAnim('BP_Module_Kernel_Chassis.0')).toThrow(
      /two-legged/
    );
    expect(() => chassisAnim('BP_Module_Helios_Chassis.0')).toThrow(
      /chassis_animation_ref/
    );
  });

  it("has the master's values on Loki, and the constructor's where no Blueprint sets one", () => {
    expect(LOKI_ANIM.animClass).toBe('ABP_Loki_Chassis_C');
    expect(LOKI_ANIM.minMaxPelvisOffset).toBe(255);
    expect(LOKI_ANIM.walking).toEqual({
      stiffness: [6, 6, 2],
      damping: [1, 1, 0.75],
      mass: [1, 1, 1],
      lean: [1.25, 1.75, 1.25],
    });
    expect(LOKI_ANIM.flying).toEqual({
      stiffness: [3.5, 3.5, 1],
      damping: [1, 1, 0.75],
      mass: [1, 1, 1],
      lean: [1.75, 1, 1],
    });
    expect(LOKI_ANIM.walkStepLengthMax).toBe(1100);
    expect(LOKI_ANIM.flyStateBlendTime).toBe(1.65);
    expect(LOKI_ANIM.dragDownToFootsClamp).toBe(300);
  });

  it("has each chassis's own values over the master's", () => {
    const grim = chassisAnim('BP_Module_Grim_Chassis.0');
    expect(grim.walking.stiffness).toEqual([4.5, 4.5, 2]);
    expect(grim.flyStateBlendTime).toBe(1.8);
    expect(grim.walkStepLengthMax).toBe(1350);
    const bulgasari = chassisAnim('BP_Module_RelicBulgasari_Chassis.0');
    expect(bulgasari.animClass).toBe('ABP_Bulgasari_Chassis_C');
    expect(bulgasari.flying.damping).toEqual([0.85, 0.85, 0.85]);
  });

  it("has Siren's own pitch on slopes (the probe's table missed it)", () => {
    const siren = chassisAnim('BP_Module_Siren_Chassis.0');
    expect(siren.dragDownToFootsClamp).toBe(100);
    const ends = (c: typeof siren.surfacePitchCurve) =>
      [c.keys[0], c.keys[c.keys.length - 1]].map((k) => k.value);
    expect(ends(LOKI_ANIM.surfacePitchCurve)).toEqual([-15, 45]);
    expect(ends(siren.surfacePitchCurve)).toEqual([-10, 25]);
    expect(siren.surfaceRollCurve).toEqual(LOKI_ANIM.surfaceRollCurve);
  });
});

// ---- The whole pose on the rules layer ----

/** A chassis as a robot with its mesh pose, standing on the flat floor. */
export function posedRobot(chassisId = LOKI): RobotCharacter {
  const location = vec(0, 0, restingZ(0));
  const c = chassisOn(chassisId, [FLOOR], location);
  const robot = new RobotCharacter(
    c,
    parseFuelResource(readTable('Character')),
    parseJetpack(readTable('Ability'), readTable('CharacterModule'), chassisId),
    parseDash(readTable('Ability'), readTable('CharacterModule'), chassisId),
    chassisFuel(chassisId),
    {
      settings: chassisAnim(chassisId),
      pivot: pivotOf(chassisId),
    }
  );
  robot.respawn(location);
  return robot;
}

const NO_ABILITY = { jump: false, dash: false, aim: vec(1, 0, 0) };

/** Standing on the floor (a respawn drops briefly, which the air lean
 * shows), then the mesh pose's fresh state, as a robot spawned there. */
function settledRobot(chassisId = LOKI): RobotCharacter {
  const robot = posedRobot(chassisId);
  for (let n = 0; n < 30; n++) robot.update(DT, ZERO, NO_ABILITY);
  expect(robot.movement.isMovingOnGround()).toBe(true);
  robot.meshPose?.reset();
  return robot;
}

describe('the mesh pose on the rules layer (Loki)', () => {
  it('starts aligned with the capsule, -700 cm below its centre, no tilt on the first update (Alpha too)', () => {
    for (const id of [LOKI, 'BP_Module_Alpha_Chassis.0']) {
      const robot = settledRobot(id);
      robot.update(DT, ZERO, NO_ABILITY);
      const pose = robot.meshPose;
      expect(pose).not.toBeNull();
      if (!pose) return;
      expect(pose.readout().tilt).toEqual({ pitch: 0, roll: 0 });
      const m = robot.movement;
      const rel = sub(pose.pose.location, m.location);
      expect(rel.x).toBeCloseTo(0, 6);
      expect(rel.z).toBeCloseTo(-700, 6);
    }
  });

  it('gives Alpha its resting nose-down tilt from the second update (-2.25 degrees)', () => {
    const robot = settledRobot('BP_Module_Alpha_Chassis.0');
    robot.update(DT, ZERO, NO_ABILITY);
    robot.update(DT, ZERO, NO_ABILITY);
    expect(robot.meshPose?.readout().tilt.pitch).toBeCloseTo(-2.245, 2);
  });

  it('pitches nose down accelerating and back up braking, and never moves the capsule', () => {
    const plain = chassisOn(LOKI, [FLOOR], vec(0, 0, restingZ(0)));
    const robot = posedRobot();
    let minPitch = 0;
    let maxPitch = 0;
    for (let n = 0; n < 420; n++) {
      const input = n < 180 ? vec(1, 0, 0) : ZERO;
      robot.update(DT, input, NO_ABILITY);
      plain.performMovement(DT, input);
      const pitch = robot.meshPose?.readout().relative.pitch ?? 0;
      minPitch = Math.min(minPitch, pitch);
      maxPitch = Math.max(maxPitch, pitch);
      // Display only: the same movement as without a mesh pose.
      expect(robot.movement.location).toEqual(plain.location);
      expect(robot.movement.velocity).toEqual(plain.velocity);
    }
    // The worked example's shape (peak about -21 nose down, +8 back).
    expect(minPitch).toBeLessThan(-15);
    expect(minPitch).toBeGreaterThanOrEqual(-22);
    expect(maxPitch).toBeGreaterThan(4);
    expect(maxPitch).toBeLessThan(10);
  });

  it('lags a 90-degree turn from standstill, then catches up', () => {
    const robot = posedRobot();
    robot.update(DT, ZERO, NO_ABILITY);
    const yaws: number[] = [];
    for (let n = 0; n < 300; n++) {
      robot.update(DT, vec(0, 1, 0), NO_ABILITY);
      yaws.push(
        robot.meshPose ? quatRotator(robot.meshPose.pose.rotation).yaw : NaN
      );
    }
    expect(robot.movement.yaw).toBeCloseTo(90, 6);
    // The capsule is round in 2 updates; the mesh only a little.
    expect(yaws[1]).toBeLessThan(1);
    expect(yaws[9]).toBeLessThan(5);
    expect(Math.abs(yaws[299] - 90)).toBeLessThan(1);
  });

  it('plays the jump dip on the pelvis (no tilt for Loki) and clears it on respawn', () => {
    const robot = posedRobot();
    for (let n = 0; n < 10; n++) robot.update(DT, ZERO, NO_ABILITY);
    robot.update(DT, ZERO, { ...NO_ABILITY, jump: true });
    expect(robot.jetpack.state).toBe('jump');
    let lowest = 0;
    for (let n = 0; n < 40; n++) {
      robot.update(DT, ZERO, NO_ABILITY);
      const pose = robot.meshPose;
      if (!pose) break;
      expect(pose.readout().reactions).toBe(1);
      pose.reaction.offset.rotation.forEach((c, i) =>
        expect(c).toBeCloseTo([0, 0, 0, 1][i], 12)
      );
      lowest = Math.min(lowest, pose.reaction.offset.translation.z);
    }
    expect(lowest).toBeLessThan(-200);
    robot.respawn(vec(0, 0, restingZ(0)));
    expect(robot.meshPose?.readout().reactions).toBe(0);
  });

  it('lists its known gaps, the unplanted feet first', () => {
    expect(MESH_POSE_KNOWN_GAPS[0]).toMatch(/feet are not planted/);
    // Closed 2026-12-07 (findings/static-gaps.md sections 10 and 11).
    expect(
      MESH_POSE_KNOWN_GAPS.some((g) => /back-pitch.*not ported/.test(g))
    ).toBe(false);
    expect(MESH_POSE_KNOWN_GAPS.some((g) => /Sway springs lead/.test(g))).toBe(
      false
    );
  });

  it('pitches back toward 10 degrees falling onto a floor (landing back-pitch), its sweep a frame late', () => {
    const start = vec(0, 0, restingZ(0) + 2500);
    const robot = posedRobot();
    robot.respawn(start);
    const pose = robot.meshPose!;
    // Update 1 starts falling and the sweep; its hit arrives in update 2.
    robot.update(DT, ZERO, NO_ABILITY);
    expect(robot.movement.isFalling()).toBe(true);
    expect(pose.landing.hit).toBe(false);
    robot.update(DT, ZERO, NO_ABILITY);
    expect(pose.landing.hit).toBe(true);
    // The capsule's bottom was 2502.15 cm over the floor when it swept.
    expect(pose.landing.distance).toBeGreaterThan(2490);
    expect(pose.landing.distance).toBeLessThan(2502.15);
    let last = { pitch: 0, roll: 0 };
    let vz = 0;
    let d = 0;
    while (robot.movement.isFalling()) {
      last = pose.readout().tilt;
      vz = robot.movement.velocity.z;
      d = pose.landing.distance;
      robot.update(DT, ZERO, NO_ABILITY);
    }
    // The last airborne update: within 500 cm of the floor and falling
    // faster than 1500 cm/s, so k = 1 and the pitch is the full 10.
    expect(d).toBeLessThan(500);
    expect(-vz).toBeGreaterThan(1500);
    expect(last.pitch).toBeCloseTo(10, 9);
    expect(last.roll).toBeCloseTo(0, 9);
    // On the ground the sweep state clears (0x1455a0680).
    expect(pose.landing.hit).toBe(false);
  });

  it('holds a landing hit for two misses; the third clears it', () => {
    let answer: boolean = true;
    const world = {
      sweepCapsule: () =>
        answer
          ? {
              time: 0.5,
              location: vec(0, 0, 0),
              impactPoint: vec(0, 0, -600),
              normal: vec(0, 0, 1),
              impactNormal: vec(0, 0, 1),
              startPenetrating: false,
              penetrationDepth: 0,
            }
          : null,
      lineTrace: () => null,
      overlapCapsule: () => false,
      takeStats: () => ({ sweeps: 0, lineTraces: 0, overlaps: 0, ms: 0 }),
    } as unknown as CollisionWorld;
    const sweep = new LandingSweep();
    const input = {
      collision: world,
      capsule: { radius: 600, halfHeight: 700 },
      location: vec(0, 0, 0),
      velocity: vec(0, 0, -2000),
      rotation: [0, 0, 0, 1] as const,
      walkableFloorZ: 0.71,
    };
    const step = () => {
      sweep.deliver();
      sweep.start(input);
    };
    step();
    expect(sweep.hit).toBe(false);
    step();
    expect(sweep.hit).toBe(true);
    // L = 3500 + 10, shrink 10: 0.5 x 3510 - 10.
    expect(sweep.distance).toBeCloseTo(1745, 9);
    answer = false;
    step(); // the last hit arrives
    step(); // miss 1
    step(); // miss 2
    expect(sweep.hit).toBe(true);
    expect(sweep.distance).toBeCloseTo(1745, 9);
    step(); // miss 3
    expect(sweep.hit).toBe(false);
    expect(sweep.distance).toBe(0);
    // Rising resets it at once.
    answer = true;
    step();
    step();
    expect(sweep.hit).toBe(true);
    sweep.start({ ...input, velocity: vec(0, 0, 100) });
    expect(sweep.hit).toBe(false);
  });

  it('SmoothStep is stock FMath::SmoothStep', () => {
    expect(smoothStep(500, 3500, 400)).toBe(0);
    expect(smoothStep(500, 3500, 3500)).toBe(1);
    expect(smoothStep(500, 3500, 2000)).toBeCloseTo(0.5, 12);
    expect(smoothStep(0, 1500, 375)).toBeCloseTo(0.15625, 12);
  });

  it('keeps speeds sane for the readout', () => {
    const robot = posedRobot();
    robot.update(DT, vec(1, 0, 0), NO_ABILITY);
    expect(size2D(robot.movement.velocity)).toBeGreaterThan(0);
  });
});
