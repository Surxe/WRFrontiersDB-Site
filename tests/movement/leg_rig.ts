/**
 * The leg rigs (rules/mesh_pose/rig/): every two-legged chassis's Control
 * Rig against UE 5.4.4 running the same rig (scripts/movement/rig_oracle.ts),
 * where the feet end up, and the reference pose.
 */
import fs from 'fs';
import { describe, expect, it } from 'vitest';
import type { RigProgram } from '../../src/scripts/movement/data/rig_program';
import {
  IDENTITY_TRANSFORM,
  transformPosition,
  type Transform,
} from '../../src/scripts/movement/math/transform';
import {
  size,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../src/scripts/movement/math/vec';
import { standingProperties } from '../../src/scripts/movement/rules/mesh_pose/rig/standing';
import { RigHierarchy } from '../../src/scripts/movement/rules/mesh_pose/rig/hierarchy';
import { LegRig } from '../../src/scripts/movement/rules/mesh_pose/rig/leg_rig';
import {
  KEPT_FRAMES,
  legRig,
  onePerRig,
  rigFrames,
  riggedChassis,
  rigProgram,
  UE_POSES,
  type RiggedChassis,
  type UePoses,
} from './support/rig_frames';

const uePoses = JSON.parse(fs.readFileSync(UE_POSES, 'utf8')) as UePoses;
const chassis = riggedChassis();
const byRig = onePerRig();

const distance = (a: Vec3, b: Vec3): number => size(sub(a, b));

/** Pose a standing robot until its rig's springs have settled. */
function stand(
  c: RiggedChassis,
  left: Vec3,
  right: Vec3,
  pelvis: Vec3 = ZERO
): LegRig {
  const rig = legRig(c);
  const properties = {
    ...standingProperties(rig, c, { left, right }),
    PelvisOffset: { ...IDENTITY_TRANSFORM, Translation: pelvis },
  };
  for (let i = 0; i < 240; i++) rig.evaluate(properties, 1 / 60);
  return rig;
}

describe('every rig against UE 5.4.4', () => {
  it('covers the 39 two-legged chassis with 33 rigs', () => {
    expect(chassis).toHaveLength(39);
    expect(Object.keys(uePoses).sort()).toEqual(
      byRig.map((c) => c.rigId).sort()
    );
  });

  // The kept poses are rounded to 1e-4 cm and 1e-6.
  it.each(byRig)('$rigId', (c) => {
    const rig = legRig(c);
    const ue = uePoses[c.rigId];
    let worst = 0;
    let worstTurn = 0;
    rigFrames(rig, c).forEach(({ dt, properties }, frame) => {
      rig.evaluate(properties, dt);
      const kept = KEPT_FRAMES.indexOf(frame as (typeof KEPT_FRAMES)[number]);
      if (kept < 0) return;
      ue.bones.forEach((name, i) => {
        const [x, y, z, ...q] = ue.frames[kept].slice(i * 7, i * 7 + 7);
        const { Translation, Rotation } = rig.posedBone(name) as Transform;
        worst = Math.max(worst, distance(Translation, vec(x, y, z)));
        const apart = (sign: number) =>
          Math.hypot(...Rotation.map((v, k) => v - sign * q[k]));
        worstTurn = Math.max(worstTurn, Math.min(apart(1), apart(-1)));
      });
    });
    expect(worst).toBeLessThan(3e-4);
    expect(worstTurn).toBeLessThan(5e-6);
  });
});

/** Each rig's foot controls: a foot goes where its control is. */
const FOOT_CONTROLS = ['control:Foot_L_Trans', 'control:Foot_R_Trans'];

describe('the feet', () => {
  // A control's rest frame is level within a degree or so, so what the rig
  // is asked for is the offset in that frame: on it, the foot is exact.
  const EXACT = 0.01;
  const poses: [string, Vec3, Vec3][] = [
    ['standing', ZERO, ZERO],
    ['apart', vec(120, 0, 0), vec(-120, 0, 0)],
    ['one raised', vec(60, 0, 80), ZERO],
  ];
  // Alpha's rig holds the pelvis 250 cm above the model's, where the legs
  // do not reach the floor; PelvisOffset has to lower it.
  const pelvisOf = (c: RiggedChassis): Vec3 =>
    c.rigId === 'CR_Alpha_Chassis' ? vec(0, 0, -250) : ZERO;
  const controlRest = (c: RiggedChassis): Transform[] => {
    const hierarchy = new RigHierarchy(rigProgram(c.rigId).elements);
    return FOOT_CONTROLS.map((key) => {
      const index = hierarchy.find(key);
      hierarchy.setLocal(index, IDENTITY_TRANSFORM);
      return hierarchy.getGlobal(index);
    });
  };

  it.each(chassis)('$chassisId: land where they are put', (c) => {
    const rest = controlRest(c);
    for (const [name, ...offsets] of poses) {
      const rig = stand(c, offsets[0], offsets[1], pelvisOf(c));
      [c.leftFoot, c.rightFoot].forEach((bone, side) => {
        const foot = rig.posedBone(bone)!.Translation;
        const wanted = transformPosition(rest[side], offsets[side]);
        expect(distance(foot, wanted), `${name}, ${bone}`).toBeLessThan(EXACT);
      });
    }
  });

  /**
   * The rigs whose foot controls do not rest at the model's foot bones, by
   * how far (cm): most were copied from another robot's, and Mercury's own
   * initial control pose sits off its bones. Their feet are that far from
   * where the stepping puts them, in UE too.
   */
  it('rest at the foot bones, but for eight rigs', () => {
    const apart = byRig.flatMap((c) => {
      const foot = legRig(c).restBone(c.leftFoot)!.Translation;
      const gap = distance(controlRest(c)[0].Translation, foot);
      return gap > 1 ? [[c.rigId, Math.round(gap)]] : [];
    });
    expect(Object.fromEntries(apart)).toEqual({
      CR_Angler_Chassis: 32,
      CR_Artemis_Chassis: 9,
      CR_Garuda_Chassis: 41,
      CR_Heike_Chassis: 40,
      CR_Hitcher_Chassis: 20,
      CR_Mercury_Chassis: 41,
      CR_Mesa_Chassis: 34,
      CR_Wyrm_Chassis: 22,
    });
  });
});

describe('the rest pose', () => {
  it('keeps the model in its reference pose before the first frame', () => {
    const rig = legRig(byRig[0]);
    expect(rig.posedBone(byRig[0].leftFoot)).toEqual(
      rig.restBone(byRig[0].leftFoot)
    );
    expect(rig.posedBone('NoSuchBone')).toBeNull();
  });

  it("stands Loki within a few cm of it, the rig's springs at rest", () => {
    const loki = chassis.find((c) => c.rigId === 'CR_Loki_Chassis')!;
    const rig = stand(loki, ZERO, ZERO);
    const pose = rig.evaluate(standingProperties(rig, loki), 1 / 60);
    const worst = Math.max(
      ...pose.map((t, i) =>
        distance(t.Translation, rig.referencePose[i].Translation)
      )
    );
    expect(worst).toBeLessThan(2);
  });
});

describe('what the interpreter does not know', () => {
  const load = (change: Partial<RigProgram>) => () =>
    new LegRig({ ...rigProgram('CR_Loki_Chassis'), ...change }, []);

  it('fails when the rig is loaded', () => {
    const { functions } = rigProgram('CR_Loki_Chassis');
    expect(
      load({ functions: ['FRigUnit_New', ...functions.slice(1)] })
    ).toThrow('FRigUnit_New is not implemented');
    expect(load({ instructions: [[69, 0]] })).toThrow('unknown opcode 69');
  });
});
