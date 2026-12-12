/**
 * FControlRigMathLibrary::SolveBasicTwoBoneIK (UE 5.4.4,
 * ControlRig/Private/Math/ControlRigMathLibrary.cpp) over
 * AnimationCore::SolveTwoBoneIK (AnimationCore/Private/TwoBoneIK.cpp):
 * places and turns a thigh, a shin and a foot so that the foot reaches a
 * target, the knee bending toward a pole.
 */
import { quatMul, quatNormalize, quatRotateVector } from '../../../math/quat';
import { quatBetweenNormals, type Transform } from '../../../math/transform';
import {
  add,
  addScaled,
  cross,
  dot,
  isNearlyZero,
  KINDA_SMALL_NUMBER,
  safeNormal,
  scale,
  size,
  sizeSquared,
  SMALL_NUMBER,
  sub,
  vec,
  type Vec3,
} from '../../../math/vec';

const TOLERANCE = 1e-4; // DOUBLE_KINDA_SMALL_NUMBER

export interface Stretch {
  enabled: boolean;
  startRatio: number;
  maxRatio: number;
}

/** FVector::FindBestAxisVectors: two axes perpendicular to `v`. */
function bestAxes(v: Vec3): [Vec3, Vec3] {
  const [x, y, z] = [Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)];
  const start = z > x && z > y ? vec(1, 0, 0) : vec(0, 0, 1);
  const first = safeNormal(sub(start, scale(v, dot(start, v))));
  return [first, cross(first, v)];
}

/** Where the knee and the foot end up. */
export function solveTwoBonePositions(
  root: Vec3,
  pole: Vec3,
  target: Vec3,
  upperIn: number,
  lowerIn: number,
  stretch: Stretch
): { joint: Vec3; end: Vec3 } {
  let upper = upperIn;
  let lower = lowerIn;
  const delta = sub(target, root);
  let reach = size(delta);
  let max = lower + upper;
  let direction: Vec3;
  if (reach < TOLERANCE) {
    reach = TOLERANCE;
    direction = vec(1, 0, 0);
  } else {
    direction = safeNormal(delta);
  }

  const toPole = sub(pole, root);
  let bend: Vec3;
  if (sizeSquared(toPole) < TOLERANCE * TOLERANCE) {
    bend = vec(0, 1, 0);
  } else if (sizeSquared(cross(direction, toPole)) < TOLERANCE * TOLERANCE) {
    [, bend] = bestAxes(direction);
  } else {
    bend = safeNormal(addScaled(toPole, direction, -dot(toPole, direction)));
  }

  if (stretch.enabled) {
    const range = stretch.maxRatio - stretch.startRatio;
    if (range > TOLERANCE && max > TOLERANCE) {
      const t = (reach / max - stretch.startRatio) / range;
      const factor = (stretch.maxRatio - 1) * Math.min(Math.max(t, 0), 1);
      if (factor > TOLERANCE) {
        lower *= 1 + factor;
        upper *= 1 + factor;
        max *= 1 + factor;
      }
    }
  }

  if (reach >= max)
    return {
      end: addScaled(root, direction, max),
      joint: addScaled(root, direction, upper),
    };
  const twoAB = 2 * upper * reach;
  const cos =
    twoAB !== 0 ? (upper * upper + reach * reach - lower * lower) / twoAB : 0;
  const aside = upper * Math.sin(Math.acos(Math.min(Math.max(cos, -1), 1)));
  const along = Math.sqrt(Math.max(upper * upper - aside * aside, 0));
  return {
    end: target,
    joint: addScaled(
      addScaled(root, direction, cos < 0 ? -along : along),
      bend,
      aside
    ),
  };
}

const turned = (t: Transform, from: Vec3, to: Vec3): Transform => ({
  ...t,
  Rotation: quatNormalize(quatMul(quatBetweenNormals(from, to), t.Rotation)),
});

/** The solved thigh, shin and foot. The secondary axis has full weight,
 * as in every rig. */
export function solveBasicTwoBoneIk(
  aIn: Transform,
  bIn: Transform,
  effector: Transform,
  pole: Vec3,
  primaryAxis: Vec3,
  secondaryAxis: Vec3,
  lengthA: number,
  lengthB: number,
  stretch: Stretch
): [Transform, Transform, Transform] {
  const root = aIn.Translation;
  const { joint, end } = solveTwoBonePositions(
    root,
    pole,
    effector.Translation,
    lengthA,
    lengthB,
    stretch
  );
  let a = aIn;
  let b: Transform = { ...bIn, Translation: joint };
  const c: Transform = { ...effector, Translation: end };
  // Where the knee is, for the rotations.
  let knee = joint;

  /** Turn a bone's secondary axis toward the knee's side of the leg. */
  const roll = (bone: Transform, along: Vec3): Transform => {
    const axis = quatRotateVector(bone.Rotation, secondaryAxis);
    let side = sub(knee, scale(add(end, root), 0.5));
    if (isNearlyZero(side) || isNearlyZero(axis)) return bone;
    side = safeNormal(addScaled(side, along, -dot(side, along)));
    return turned(bone, axis, side);
  };

  let axis = quatRotateVector(a.Rotation, primaryAxis);
  let along = sub(joint, root);
  if (!isNearlyZero(along) && !isNearlyZero(axis)) {
    along = safeNormal(along);
    // A straight leg: lean the knee a hair toward the pole.
    const straight = dot(safeNormal(sub(end, root)), along);
    if (Math.abs(straight - 1) < KINDA_SMALL_NUMBER) {
      knee = addScaled(
        knee,
        safeNormal(sub(pole, knee)),
        KINDA_SMALL_NUMBER * 2
      );
      along = safeNormal(sub(knee, root));
    }
    a = roll(turned(a, axis, along), along);
  }

  axis = quatRotateVector(b.Rotation, primaryAxis);
  along = sub(end, knee);
  if (!isNearlyZero(along) && !isNearlyZero(axis)) {
    along = safeNormal(along);
    b = roll(turned(b, axis, along), along);
  }
  return [a, b, c];
}

/** Bone lengths below this are measured instead (SMALL_NUMBER). */
export const isLength = (length: number): boolean => length >= SMALL_NUMBER;
