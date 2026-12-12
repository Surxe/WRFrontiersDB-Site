/**
 * Drive mode's robot model placement (MVP session 6a): capsule state in,
 * model and hitbox world transforms out (map_viewer/drive/robot_pose.ts),
 * on Loki driven by the rules layer with its mesh pose. Hitboxes are the
 * chassis's own primitives (robot/model/hitbox.ts, as the robot pages draw
 * them) and follow the mesh, not the capsule.
 */
import fs from 'fs';
import path from 'path';
import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  poseHitboxes,
  poseMatrix,
} from '../../src/scripts/map_viewer/drive/robot_pose';
import { hitboxPrimitives } from '../../src/scripts/robot/model/hitbox';
import { meshBounds } from '../../src/scripts/robot/model/mesh';
import {
  quatRotateVector,
  quatRotator,
} from '../../src/scripts/movement/math/quat';
import { rotatorQuaternion } from '../../src/scripts/movement/math/rotator_quat';
import { add, vec, ZERO } from '../../src/scripts/movement/math/vec';
import { chassisAnimSettings } from '../../src/scripts/movement/data/chassis_anim';
import { pelvisPivot } from '../../src/scripts/movement/data/model_pivot';
import { RobotCharacter } from '../../src/scripts/movement/rules/robot_character';
import { parseFuelResource } from '../../src/scripts/movement/data/character';
import { parseJetpack } from '../../src/scripts/movement/data/jump_ability';
import { parseDash } from '../../src/scripts/movement/data/dash_ability';
import type { ModuleModel } from '../../src/types/model';
import {
  FLOOR,
  chassisFuel,
  LOKI,
  chassisOn,
  readTable,
  restingZ,
} from './support/rules_fixture';

const DT = 1 / 60;
const NO_ABILITY = { jump: false, dash: false, aim: vec(1, 0, 0) };
const model = JSON.parse(
  fs.readFileSync(
    path.join(
      process.cwd(),
      'WRFrontiersDB-Data',
      'current',
      'Models',
      `${LOKI}.json`
    ),
    'utf-8'
  )
) as ModuleModel;

function robot(): RobotCharacter {
  const location = vec(0, 0, restingZ(0));
  const pivot = pelvisPivot(model.bones);
  if (!pivot) throw new Error('no Pelvis');
  const r = new RobotCharacter(
    chassisOn(LOKI, [FLOOR], location),
    parseFuelResource(readTable('Character')),
    parseJetpack(readTable('Ability'), readTable('CharacterModule'), LOKI),
    parseDash(readTable('Ability'), readTable('CharacterModule'), LOKI),
    chassisFuel(LOKI),
    { settings: chassisAnimSettings(LOKI, readTable('CharacterModule')), pivot }
  );
  r.respawn(location);
  return r;
}

const centre = (m: Matrix4): Vector3 => new Vector3().setFromMatrixPosition(m);

describe('the model pose as a matrix', () => {
  it('places the model root at the pose and rotates as FQuat::RotateVector', () => {
    const rotation = rotatorQuaternion(-12, 70, 5);
    const pose = { location: vec(100, -50, 300), rotation };
    const m = poseMatrix(pose);
    const p = vec(30, -20, 650);
    const got = new Vector3(p.x, p.y, p.z).applyMatrix4(m);
    const want = add(pose.location, quatRotateVector(rotation, p));
    expect(got.x).toBeCloseTo(want.x, 9);
    expect(got.y).toBeCloseTo(want.y, 9);
    expect(got.z).toBeCloseTo(want.z, 9);
    expect(centre(poseMatrix(pose, vec(1, 2, 3)))).toEqual(
      new Vector3(101, -48, 303)
    );
  });
});

describe('hitboxes on the model (Loki)', () => {
  it('has hitbox primitives (the physics asset capsules)', () => {
    expect(
      model.capsules.length + model.boxes.length + model.spheres.length
    ).toBeGreaterThan(0);
  });

  it('line up with the model at rest, as on the robot pages', () => {
    const r = robot();
    // The spawn drop's sway settles within a few seconds.
    for (let n = 0; n < 600; n++) r.update(DT, ZERO, NO_ABILITY);
    const pose = r.meshPose?.pose;
    expect(pose).toBeDefined();
    if (!pose) return;
    // At rest: the capsule's rotation, 700 cm below its centre.
    const rel = quatRotator(pose.rotation);
    expect(rel.pitch).toBeCloseTo(0, 6);
    expect(rel.yaw).toBeCloseTo(r.movement.yaw, 6);
    // (The sway springs run in float32 on world coordinates.)
    expect(pose.location.z).toBeCloseTo(r.movement.location.z - 700, 4);
    const m = poseMatrix(pose);
    const bounds = meshBounds(model).applyMatrix4(m).expandByScalar(1);
    const placed = poseHitboxes(model, pose);
    const rest = hitboxPrimitives(model, new Matrix4());
    expect(placed.length).toBe(rest.length);
    placed.forEach((prim, i) => {
      // Each primitive is the robot page's, moved by the model's matrix...
      const want = centre(rest[i].m).applyMatrix4(m);
      expect(centre(prim.m).distanceTo(want)).toBeLessThan(1e-6);
      // ...and sits inside the model's mesh.
      expect(bounds.containsPoint(centre(prim.m))).toBe(true);
    });
  });

  it('turn with the model, not the capsule, through a yaw turn', () => {
    const r = robot();
    for (let n = 0; n < 30; n++) r.update(DT, ZERO, NO_ABILITY);
    // Turn right from standstill: the capsule snaps round, the mesh lags.
    for (let n = 0; n < 12; n++) r.update(DT, vec(0, 1, 0), NO_ABILITY);
    const pose = r.meshPose?.pose;
    if (!pose) throw new Error('no pose');
    const meshYaw = quatRotator(pose.rotation).yaw;
    expect(r.movement.yaw).toBeCloseTo(90, 6);
    expect(meshYaw).toBeLessThan(10);
    const placed = poseHitboxes(model, pose);
    const capsuleFrame = poseMatrix({
      location: pose.location,
      rotation: r.movement.componentRotation as [
        number,
        number,
        number,
        number,
      ],
    });
    const rest = hitboxPrimitives(model, new Matrix4());
    // The pelvis hitbox (highest) follows the mesh's yaw.
    const top = rest.reduce((a, b) => (centre(a.m).z > centre(b.m).z ? a : b));
    const i = rest.indexOf(top);
    const viaMesh = centre(rest[i].m).applyMatrix4(poseMatrix(pose));
    expect(centre(placed[i].m).distanceTo(viaMesh)).toBeLessThan(1e-6);
    // Off-centre primitives would differ between the two frames.
    const far = rest.reduce((a, b) =>
      Math.hypot(centre(a.m).x, centre(a.m).y) >
      Math.hypot(centre(b.m).x, centre(b.m).y)
        ? a
        : b
    );
    const j = rest.indexOf(far);
    expect(
      centre(placed[j].m).distanceTo(
        centre(rest[j].m).applyMatrix4(capsuleFrame)
      )
    ).toBeGreaterThan(10);
  });
});
