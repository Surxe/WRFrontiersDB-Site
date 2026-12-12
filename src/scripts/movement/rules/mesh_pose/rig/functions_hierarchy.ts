/**
 * The Control Rig units that read and pose the hierarchy (UE 5.4.4,
 * ControlRig/Private/Units), by their names in the rig's function table.
 * See functions_math.ts for how a function is built.
 *
 * The cached indices at the end of UE's structs only save look-ups, so
 * they are not used.
 */
import {
  quatInverse,
  quatMul,
  quatNormalize,
  quatRotateVector,
  quatRotator,
  rotatorQuat,
  type Quat,
} from '../../../math/quat';
import {
  floatSpringInterp,
  newFloatSpringState,
  newQuaternionSpringState,
  newVectorSpringState,
  quaternionSpringInterp,
  vectorSpringInterp,
} from '../../../math/spring';
import {
  axisAngle,
  eulerFromQuat,
  IDENTITY_TRANSFORM,
  inverseTransformPosition,
  lerpTransform,
  normalizeRotation,
  quatFromEuler,
  quatSlerp,
  rigQuatBetweenVectors,
  transformMul,
  transformPosition,
  transformPositionNoScale,
  transformRelative,
  type EulerOrder,
  type Transform,
} from '../../../math/transform';
import type { Rotator } from '../../../math/ue_rotation';
import {
  add,
  addScaled,
  dot,
  f32,
  isNearlyZero,
  KINDA_SMALL_NUMBER,
  lerp,
  mul,
  safeNormal,
  scale,
  size,
  SMALL_NUMBER,
  sub,
  vec,
  ZERO,
  type Vec3,
} from '../../../math/vec';
import type { RigHierarchy } from './hierarchy';
import type { FunctionTable, Operand, RunningRig } from './operand';
import { isLength, solveBasicTwoBoneIk } from './two_bone_ik';
import { NO_KEY } from './values';

const nothing = () => (): void => {};

/** GetTransform's value; null when the rig has no such item (UE then
 * leaves the result as it was). */
function readTransform(
  h: RigHierarchy,
  key: string,
  space: unknown,
  initial: boolean
): Transform | null {
  const index = h.find(key);
  if (index < 0) return null;
  return space === 'GlobalSpace'
    ? h.getGlobal(index, initial)
    : h.getLocal(index, initial);
}

/** SetTransform, of the current pose. */
function writeTransform(
  h: RigHierarchy,
  key: string,
  space: unknown,
  value: Transform,
  weight: number,
  affectChildren: boolean
): void {
  const index = h.find(key);
  if (index < 0 || weight < SMALL_NUMBER) return;
  const global = space === 'GlobalSpace';
  const weighted =
    weight < f32(1 - SMALL_NUMBER)
      ? lerpTransform(
          global ? h.getGlobal(index) : h.getLocal(index),
          value,
          weight
        )
      : value;
  if (global) h.setGlobal(index, weighted, affectChildren);
  else h.setLocal(index, weighted, affectChildren);
}

/** Every rig sets the current pose only. */
function checkCurrent(initial: Operand): void {
  if (initial.get()) throw new Error('rig: setting initial transforms');
}

/** SetTransform and the units that set one part of it. */
const setPart =
  (apply: (old: Transform, value: unknown) => Transform) =>
  (o: Operand[], { hierarchy }: RunningRig) => {
    const [item, space, initial, value, weight, affectChildren] = o;
    return (): void => {
      checkCurrent(initial);
      const key = item.key();
      const old =
        readTransform(hierarchy, key, space.get(), false) ?? IDENTITY_TRANSFORM;
      writeTransform(
        hierarchy,
        key,
        space.get(),
        apply(old, value.get()),
        weight.number(),
        affectChildren.get() as boolean
      );
    };
  };

type VectorKind = 'Direction' | 'Location';

interface AimTarget {
  Weight: number;
  Axis: Vec3;
  Target: Vec3;
  Kind: VectorKind;
  Space: string;
}

/** A direction or a point, given in an item's space. */
function inSpace(
  h: RigHierarchy,
  value: Vec3,
  kind: VectorKind,
  space: string
): Vec3 {
  const index = h.find(space);
  if (index < 0) return value;
  const t = h.getGlobal(index);
  return kind === 'Direction'
    ? quatRotateVector(t.Rotation, value)
    : transformPositionNoScale(t, value);
}

/** FRigUnit_AimBoneMath: turn the primary axis to its target, then the
 * secondary one as far as the first allows. */
function aim(
  h: RigHierarchy,
  input: Transform,
  primary: AimTarget,
  secondary: AimTarget,
  weight: number
): Transform {
  let result = input;
  const axisOf = (axis: Vec3): Vec3 =>
    safeNormal(quatRotateVector(result.Rotation, axis));
  const toward = (axis: Vec3, target: Vec3, w: number): Vec3 =>
    w < f32(1 - SMALL_NUMBER) ? safeNormal(lerp(axis, target, w)) : target;
  const turn = (rotation: Quat): void => {
    result = {
      ...result,
      Rotation: quatNormalize(quatMul(rotation, result.Rotation)),
    };
  };
  const targetOf = (t: AimTarget): Vec3 => {
    const target = inSpace(h, t.Target, t.Kind, t.Space);
    return t.Kind === 'Location' ? sub(target, result.Translation) : target;
  };
  if (
    weight <= SMALL_NUMBER ||
    (primary.Weight <= SMALL_NUMBER && secondary.Weight <= SMALL_NUMBER)
  )
    return input;

  if (primary.Weight > SMALL_NUMBER) {
    const target = targetOf(primary);
    if (!isNearlyZero(target) && !isNearlyZero(primary.Axis)) {
      const axis = axisOf(primary.Axis);
      const w = f32(primary.Weight * weight);
      turn(rigQuatBetweenVectors(axis, toward(axis, safeNormal(target), w)));
    }
  }
  if (secondary.Weight > SMALL_NUMBER) {
    let target = targetOf(secondary);
    let primaryAxis = primary.Axis;
    if (!isNearlyZero(primaryAxis)) {
      primaryAxis = axisOf(primary.Axis);
      target = addScaled(target, primaryAxis, -dot(target, primaryAxis));
    }
    if (!isNearlyZero(target) && !isNearlyZero(secondary.Axis)) {
      const axis = axisOf(secondary.Axis);
      const w = f32(secondary.Weight * weight);
      const to = toward(axis, safeNormal(target), w);
      turn(
        dot(axis, to) + 1 < SMALL_NUMBER && !isNearlyZero(primaryAxis)
          ? axisAngle(primaryAxis, Math.PI)
          : rigQuatBetweenVectors(axis, to)
      );
    }
  }
  return result;
}

const aimItem: FunctionTable[string] = (o, { hierarchy: h }) => {
  const [item, primary, secondary, weight] = o;
  return () => {
    const index = h.find(item.key());
    if (index < 0) return;
    const [p, s] = [primary.get() as AimTarget, secondary.get() as AimTarget];
    const w = weight.number();
    if (
      w <= SMALL_NUMBER ||
      (p.Weight <= SMALL_NUMBER && s.Weight <= SMALL_NUMBER)
    )
      return;
    h.setGlobal(index, aim(h, h.getGlobal(index), p, s, w));
  };
};

interface AxisFilter {
  bX: boolean;
  bY: boolean;
  bZ: boolean;
}

const filtersNothing = (f: AxisFilter): boolean => f.bX && f.bY && f.bZ;

const filtered = (f: AxisFilter, value: Vec3, old: Vec3): Vec3 =>
  vec(f.bX ? value.x : old.x, f.bY ? value.y : old.y, f.bZ ? value.z : old.z);

/** The parents of a constraint that exist and weigh anything, with their
 * share of the whole. */
function weightedParents(
  h: RigHierarchy,
  parents: readonly { Item: string; Weight: number }[]
): { index: number; share: number }[] {
  const used = parents
    .map((p) => ({ index: h.find(p.Item), weight: Math.max(p.Weight, 0) }))
    .filter((p) => p.index >= 0 && p.weight >= KINDA_SMALL_NUMBER);
  const total = used.reduce((sum, p) => f32(sum + p.weight), 0);
  if (total <= KINDA_SMALL_NUMBER) return [];
  const normalizer = f32(1 / total);
  return used.map((p) => ({
    index: p.index,
    share: f32(p.weight * normalizer),
  }));
}

/** A control's local transform includes its offset for a constraint. */
const controlOffset = (h: RigHierarchy, index: number): Transform | null =>
  h.isControl(index) ? h.control(index).offset : null;

interface TransformFilter {
  TranslationFilter: AxisFilter;
  RotationFilter: AxisFilter;
  ScaleFilter: AxisFilter;
}

const parentConstraint: FunctionTable[string] = (o, { hierarchy: h }) => {
  const [child, maintainOffset, filter, parents, advanced, weight] = o;
  return () => {
    const w = weight.number();
    const index = h.find(child.key());
    if (w < KINDA_SMALL_NUMBER || index < 0) return;
    const settings = advanced.get() as {
      InterpolationType: string;
      RotationOrderForFilter: EulerOrder;
    };
    if (settings.InterpolationType !== 'Average')
      throw new Error('ParentConstraint: only Average is supported');
    const used = weightedParents(h, parents.get() as never);
    if (used.length === 0) return;

    let rotation: Quat = [0, 0, 0, 0];
    let translation = ZERO;
    let size3 = ZERO;
    for (const { index: parent, share } of used) {
      let t = h.getGlobal(parent);
      if (maintainOffset.get())
        t = normalizeRotation(
          transformMul(
            transformRelative(
              h.getGlobal(index, true),
              h.getGlobal(parent, true)
            ),
            t
          )
        );
      // AccumulateWithShortestRotation.
      const q = t.Rotation;
      const d = rotation.reduce((sum, v, i) => sum + v * q[i], 0);
      const signed = d >= 0 ? share : -share;
      rotation = rotation.map((v, i) => v + q[i] * signed) as Quat;
      translation = addScaled(translation, t.Translation, share);
      size3 = addScaled(size3, t.Scale3D, share);
    }
    const mixed: Transform = {
      Rotation: quatNormalize(rotation),
      Translation: translation,
      Scale3D: size3,
    };
    let local = transformRelative(mixed, h.getParentGlobal(index));
    let old = h.getLocal(index);
    const offset = controlOffset(h, index);
    if (offset) old = transformMul(old, offset);

    const f = filter.get() as TransformFilter;
    if (!filtersNothing(f.TranslationFilter))
      local = {
        ...local,
        Translation: filtered(
          f.TranslationFilter,
          local.Translation,
          old.Translation
        ),
      };
    if (!filtersNothing(f.RotationFilter)) {
      const order = settings.RotationOrderForFilter;
      const euler = filtered(
        f.RotationFilter,
        eulerFromQuat(local.Rotation, order),
        eulerFromQuat(old.Rotation, order)
      );
      local = normalizeRotation({
        ...local,
        Rotation: quatFromEuler(euler, order),
      });
    }
    if (!filtersNothing(f.ScaleFilter))
      local = {
        ...local,
        Scale3D: filtered(f.ScaleFilter, local.Scale3D, old.Scale3D),
      };
    if (w < 1 - KINDA_SMALL_NUMBER) local = lerpTransform(old, local, w);
    if (offset) local = normalizeRotation(transformRelative(local, offset));
    h.setLocal(index, local);
  };
};

const aimConstraint: FunctionTable[string] = (o, { hierarchy: h }) => {
  const [child, maintainOffset, filter, aimAxis, upAxis] = o;
  const [worldUp, parents, , weight] = o.slice(5);
  return () => {
    const w = weight.number();
    const index = h.find(child.key());
    if (w < KINDA_SMALL_NUMBER || index < 0) return;
    if (!filtersNothing(filter.get() as AxisFilter))
      throw new Error('AimConstraintLocalSpaceOffset: filters unsupported');
    const used = weightedParents(h, parents.get() as never);
    if (used.length === 0) return;
    const up = worldUp.get() as {
      Target: Vec3;
      Kind: VectorKind;
      Space: string;
    };
    const offset = controlOffset(h, index);

    /** The child's rotation when it aims at its parents, and its present
     * one, both relative to its parent. */
    const solve = (initial: boolean): [Quat, Transform] => {
      const at = used.reduce(
        (sum, p) =>
          addScaled(sum, h.getGlobal(p.index, initial).Translation, p.share),
        ZERO
      );
      const secondary: AimTarget = {
        Weight: 1,
        Axis: upAxis.vector(),
        Target: up.Target,
        Kind: up.Kind,
        Space: up.Space,
      };
      if (initial) {
        // UE turns the up vector as a direction whatever its kind.
        const space = h.find(up.Space);
        const t = space < 0 ? IDENTITY_TRANSFORM : h.getGlobal(space, true);
        secondary.Target = quatRotateVector(t.Rotation, up.Target);
        secondary.Space = NO_KEY;
      }
      const aimed = aim(
        h,
        h.getGlobal(index, initial),
        {
          Weight: 1,
          Axis: aimAxis.vector(),
          Target: at,
          Kind: 'Location',
          Space: NO_KEY,
        },
        secondary,
        w
      );
      const parent = h.getParentGlobal(index, initial);
      const local = h.getLocal(index, initial);
      return [
        quatMul(quatInverse(parent.Rotation), aimed.Rotation),
        offset ? transformMul(local, offset) : local,
      ];
    };

    let [rotation, old] = solve(false);
    if (maintainOffset.get()) {
      const [aimed, start] = solve(true);
      rotation = quatMul(rotation, quatMul(quatInverse(aimed), start.Rotation));
    }
    let local: Transform = { ...old, Rotation: rotation };
    if (w < 1 - KINDA_SMALL_NUMBER) local = lerpTransform(old, local, w);
    if (offset) local = normalizeRotation(transformRelative(local, offset));
    h.setLocal(index, local);
  };
};

/** The distance between two bones' initial places, scaled as the first is
 * now. */
function boneLength(
  h: RigHierarchy,
  from: number,
  to: number,
  now: Transform
): number {
  const start = h.getGlobal(from, true);
  const s = start.Scale3D;
  const ratio =
    dot(s, s) > SMALL_NUMBER
      ? vec(now.Scale3D.x / s.x, now.Scale3D.y / s.y, now.Scale3D.z / s.z)
      : vec(1, 1, 1);
  const gap = sub(start.Translation, h.getGlobal(to, true).Translation);
  return f32(size(mul(gap, ratio)));
}

const twoBoneIk: FunctionTable[string] = (o, { hierarchy: h }) => {
  const [itemA, itemB, effectorItem, effector, primary, secondary] = o;
  const [secondaryWeight, poleVector, poleKind, poleSpace] = o.slice(6);
  const [stretch, stretchStart, stretchMax, weight] = o.slice(10);
  const [lengthA, lengthB, affectChildren] = o.slice(14);
  return () => {
    const a = h.find(itemA.key());
    const b = h.find(itemB.key());
    const c = h.find(effectorItem.key());
    const w = weight.number();
    if (a < 0 || b < 0 || w <= SMALL_NUMBER) return;
    if (secondaryWeight.number() !== 1)
      throw new Error('TwoBoneIK: a secondary axis weight other than 1');
    const pole = inSpace(
      h,
      poleVector.vector(),
      poleKind.get() as VectorKind,
      poleSpace.key()
    );
    const oldA = h.getGlobal(a);
    const startB = { ...oldA, Translation: h.getGlobal(b).Translation };
    let la = lengthA.number();
    let lb = lengthB.number();
    if (!isLength(la)) la = boneLength(h, a, b, oldA);
    if (!isLength(lb) && c >= 0) lb = boneLength(h, b, c, startB);
    if (!isLength(la) || !isLength(lb)) return;
    let [ta, tb, tc] = solveBasicTwoBoneIk(
      oldA,
      startB,
      effector.transform(),
      pole,
      primary.vector(),
      secondary.vector(),
      la,
      lb,
      {
        enabled: stretch.get() as boolean,
        startRatio: stretchStart.number(),
        maxRatio: stretchMax.number(),
      }
    );
    if (w < f32(1 - SMALL_NUMBER)) {
      const blend = (index: number, t: Transform): Transform => ({
        ...t,
        Rotation: quatSlerp(h.getGlobal(index).Rotation, t.Rotation, w),
      });
      const jointInA = inverseTransformPosition(ta, tb.Translation);
      const endInB = inverseTransformPosition(tb, tc.Translation);
      ta = blend(a, ta);
      tb = blend(b, tb);
      if (c >= 0) tc = blend(c, tc);
      tb = { ...tb, Translation: transformPosition(ta, jointInA) };
      tc = { ...tc, Translation: transformPosition(tb, endInB) };
    }
    const children = affectChildren.get() as boolean;
    h.setGlobal(a, ta, children);
    h.setGlobal(b, tb, children);
    if (c >= 0) h.setGlobal(c, tc, children);
  };
};

/** A spring's strength is a frequency in Hz; UE keeps its stiffness. */
function stiffnessOf(strength: number): number {
  const angular = f32(f32(strength * 2) * f32(Math.PI));
  return f32(angular * angular);
}

/** The three SpringInterp units (RigUnit_SpringInterp.cpp). */
const spring =
  <T, S extends { prevTargetValid: boolean }>(kind: {
    newState: () => S;
    zero: T;
    /** The target and the state after the unit's force. */
    force(target: T, force: never, stiffness: number, dt: number, state: S): T;
    step(
      current: T,
      target: T,
      state: S,
      stiffness: number,
      damping: number,
      dt: number,
      mass: number,
      targetVelocity: number
    ): T;
    /** The Velocity output; null where UE leaves it unset. */
    velocity: ((state: S) => unknown) | null;
  }): FunctionTable[string] =>
  (o, rig) => {
    const [target, strength, damping, force, useCurrent, current] = o;
    const [targetVelocity, fromTarget, result, velocity, simulated] =
      o.slice(6);
    const states = rig.state(simulated, () => ({
      value: kind.zero,
      spring: kind.newState(),
    }));
    return () => {
      const s = states();
      const stiffness = stiffnessOf(strength.number());
      const dt = rig.deltaTime;
      const to = kind.force(
        target.get() as T,
        force.get() as never,
        stiffness,
        dt,
        s.spring
      );
      const own = !useCurrent.get();
      let from = own ? s.value : (current.get() as T);
      if ((own || fromTarget.get()) && !s.spring.prevTargetValid) from = to;
      s.value = kind.step(
        from,
        to,
        s.spring,
        stiffness,
        damping.number(),
        dt,
        1,
        targetVelocity.number()
      );
      result.set(s.value);
      if (kind.velocity) velocity.set(kind.velocity(s.spring));
    };
  };

export const HIERARCHY_FUNCTIONS: FunctionTable = {
  // The events an entry starts with.
  FRigUnit_PrepareForExecution: nothing,
  FRigUnit_BeginExecution: nothing,
  FRigUnit_InverseExecution: nothing,

  FRigUnit_GetTransform:
    ([item, space, initial, result], { hierarchy }) =>
    () => {
      const t = readTransform(
        hierarchy,
        item.key(),
        space.get(),
        initial.get() as boolean
      );
      if (t) result.set(t);
    },
  FRigUnit_SetTransform: setPart((_, value) => value as Transform),
  FRigUnit_SetRotation: setPart((old, value) => ({
    ...old,
    Rotation: value as Quat,
  })),
  FRigUnit_SetTranslation: setPart((old, value) => ({
    ...old,
    Translation: value as Vec3,
  })),
  FRigUnit_SetScale: setPart((old, value) => ({
    ...old,
    Scale3D: value as Vec3,
  })),
  FRigUnit_SetTransformItemArray: (o, { hierarchy }) => {
    const [items, space, initial, values, weight, affectChildren] = o;
    return () => {
      checkCurrent(initial);
      const keys = items.get() as string[];
      const transforms = values.get() as Transform[];
      if (keys.length !== transforms.length) return;
      keys.forEach((key, i) =>
        writeTransform(
          hierarchy,
          key,
          space.get(),
          transforms[i],
          weight.number(),
          affectChildren.get() as boolean
        )
      );
    };
  },
  FRigUnit_OffsetTransformForItem: (o, { hierarchy }) => {
    const [item, offset, weight, affectChildren] = o;
    return () => {
      const key = item.key();
      const old = readTransform(hierarchy, key, 'GlobalSpace', false);
      if (!old) return;
      writeTransform(
        hierarchy,
        key,
        'GlobalSpace',
        normalizeRotation(transformMul(offset.transform(), old)),
        weight.number(),
        affectChildren.get() as boolean
      );
    };
  },
  FRigUnit_GetRelativeTransformForItem: (o, { hierarchy }) => {
    const [child, childInitial, parent, parentInitial, result] = o;
    const read = (key: Operand, initial: Operand): Transform =>
      readTransform(
        hierarchy,
        key.key(),
        'GlobalSpace',
        initial.get() as boolean
      ) ?? IDENTITY_TRANSFORM;
    return () =>
      result.set(
        normalizeRotation(
          transformRelative(
            read(child, childInitial),
            read(parent, parentInitial)
          )
        )
      );
  },
  FRigUnit_ProjectTransformToNewParent: (o, { hierarchy }) => {
    const read = (at: number): Transform =>
      readTransform(
        hierarchy,
        o[at].key(),
        'GlobalSpace',
        o[at + 1].get() as boolean
      ) ?? IDENTITY_TRANSFORM;
    return () => {
      const relative = normalizeRotation(transformRelative(read(0), read(2)));
      o[6].set(normalizeRotation(transformMul(relative, read(4))));
    };
  },
  FRigUnit_HierarchyGetParent:
    ([child, parent], { hierarchy }) =>
    () => {
      const index = hierarchy.find(child.key());
      parent.set(index < 0 ? NO_KEY : hierarchy.parentKey(index));
    },
  FRigUnit_CollectionNameSearchArray:
    ([name, type, items], { hierarchy }) =>
    () => {
      // ERigElementType::First is an alias of Bone.
      if (type.get() !== 'First')
        throw new Error('CollectionNameSearchArray: only bones');
      items.set(hierarchy.searchByName(name.get() as string, 'bone'));
    },

  FRigUnit_GetControlFloat:
    ([name, value, min, max], { hierarchy }) =>
    () => {
      const index = hierarchy.find(`control:${name.get() as string}`);
      if (index < 0) return;
      const control = hierarchy.control(index);
      value.set(hierarchy.getLocal(index).Translation.x);
      min.set(control.min ?? 0);
      max.set(control.max ?? 0);
    },
  FRigUnit_GetControlRotator:
    ([name, space, value], { hierarchy }) =>
    () => {
      const key = `control:${name.get() as string}`;
      const t = readTransform(hierarchy, key, space.get(), false);
      if (t) value.set(quatRotator(t.Rotation));
    },
  FRigUnit_SetControlFloat:
    ([name, weight, value], { hierarchy }) =>
    () => {
      const index = hierarchy.find(`control:${name.get() as string}`);
      if (index < 0) return;
      const w = weight.number();
      const to = value.number();
      const old = hierarchy.getLocal(index).Translation.x;
      hierarchy.setControlFloat(
        index,
        Math.abs(w - 1) <= SMALL_NUMBER
          ? to
          : f32(old + f32(Math.min(Math.max(w, 0), 1) * f32(to - old)))
      );
    },
  // These two start from the identity in local space, not the old value.
  FRigUnit_SetControlVector:
    ([name, weight, value, space], { hierarchy }) =>
    () => {
      const index = hierarchy.find(`control:${name.get() as string}`);
      if (index < 0) return;
      if (
        space.get() !== 'LocalSpace' ||
        hierarchy.control(index).type !== 'position'
      )
        throw new Error('SetControlVector: only a local position');
      hierarchy.setLocal(index, {
        ...IDENTITY_TRANSFORM,
        Translation: scale(
          value.vector(),
          Math.min(Math.max(weight.number(), 0), 1)
        ),
      });
    },
  FRigUnit_SetControlRotator:
    ([name, weight, value, space], { hierarchy }) =>
    () => {
      const index = hierarchy.find(`control:${name.get() as string}`);
      if (index < 0) return;
      const global = space.get() === 'GlobalSpace';
      const old = global ? hierarchy.getGlobal(index) : IDENTITY_TRANSFORM;
      const to = rotatorQuat(value.get() as Rotator);
      const w = weight.number();
      const t = normalizeRotation({
        ...old,
        Rotation:
          Math.abs(w - 1) <= SMALL_NUMBER
            ? to
            : quatSlerp(old.Rotation, to, Math.min(Math.max(w, 0), 1)),
      });
      if (global) hierarchy.setGlobal(index, t);
      else hierarchy.setLocal(index, t);
    },

  FRigUnit_AimItem: aimItem,
  FRigUnit_AimConstraintLocalSpaceOffset: aimConstraint,
  FRigUnit_ParentConstraint: parentConstraint,
  FRigUnit_TwoBoneIKSimplePerItem: twoBoneIk,

  FRigUnit_SpringInterpV2: spring({
    newState: newFloatSpringState,
    zero: 0,
    force(target: number, force: number, stiffness, dt, state) {
      if (stiffness > SMALL_NUMBER) return f32(target + f32(force / stiffness));
      state.velocity = f32(state.velocity + f32(force * dt));
      return target;
    },
    step: floatSpringInterp,
    velocity: (state) => state.velocity,
  }),
  FRigUnit_SpringInterpVectorV2: spring({
    newState: newVectorSpringState,
    zero: ZERO,
    force(target: Vec3, force: Vec3, stiffness, dt, state) {
      if (stiffness > SMALL_NUMBER)
        return add(target, scale(force, 1 / stiffness));
      state.velocity = addScaled(state.velocity, force, dt);
      return target;
    },
    step: vectorSpringInterp,
    velocity: null,
  }),
  FRigUnit_SpringInterpQuaternionV2: spring({
    newState: newQuaternionSpringState,
    zero: [0, 0, 0, 1] as Quat,
    force(target: Quat, torque: Vec3, _stiffness, dt, state) {
      state.angularVelocity = addScaled(state.angularVelocity, torque, dt);
      return target;
    },
    step: quaternionSpringInterp,
    velocity: (state) => state.angularVelocity,
  }),
};
