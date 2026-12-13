/**
 * A Control Rig's hierarchy of bones, nulls and controls: URigHierarchy
 * (UE 5.4.4, ControlRig/Private/Rigs/RigHierarchy.cpp), for elements with
 * at most one parent at full weight (the Parser refuses any other).
 *
 * Each element keeps its local and its global transform, either of which
 * can be out of date ("dirty") and is then computed from the other on
 * demand. UE's details kept because they change results:
 * - a set within 0.0001 of the present value does nothing;
 * - setting a global transform without its children leaves the children's
 *   global transforms, and recomputes their local ones;
 * - a control set globally goes through its value type, so a float control
 *   keeps only its X, and float32.
 */
import type {
  ControlType,
  RawTransform,
  RigElementData,
} from '../../../data/rig_program';
import { quatRotator, rotatorQuat } from '../../../math/quat';
import {
  IDENTITY_TRANSFORM,
  normalizeRotation,
  transformEquals,
  transformMul,
  transformRelative,
  type Transform,
} from '../../../math/transform';
import { f32, vec, type Vec3 } from '../../../math/vec';

export const transformOf = (t: RawTransform): Transform => ({
  Translation: vec(t[0], t[1], t[2]),
  Rotation: [t[3], t[4], t[5], t[6]],
  Scale3D: vec(t[7], t[8], t[9]),
});

interface Pose {
  local: Transform;
  global: Transform;
  localDirty: boolean;
  globalDirty: boolean;
}

interface Control {
  type: ControlType;
  offset: Transform;
  min: number | undefined;
  max: number | undefined;
}

interface Element {
  type: RigElementData['type'];
  name: string;
  key: string;
  parent: Element | null;
  children: Element[];
  control: Control | null;
  initial: Pose;
  current: Pose;
}

const f32Vec = ({ x, y, z }: Vec3): Vec3 => vec(f32(x), f32(y), f32(z));

const clamp = (v: number, { min, max }: Control): number =>
  Math.min(Math.max(v, min ?? -Infinity), max ?? Infinity);

/** FRigControlSettings::ApplyLimits on a transform: through the control's
 * value (FRigControlValue::SetFromTransform, then GetAsTransform). */
function throughValue(control: Control, t: Transform): Transform {
  switch (control.type) {
    case 'float':
      return {
        ...IDENTITY_TRANSFORM,
        Translation: vec(clamp(f32(t.Translation.x), control), 0, 0),
      };
    case 'position':
      return { ...IDENTITY_TRANSFORM, Translation: f32Vec(t.Translation) };
    case 'rotator':
    case 'euler_transform': {
      const r = quatRotator(t.Rotation);
      const Rotation = rotatorQuat({
        pitch: f32(r.pitch),
        yaw: f32(r.yaw),
        roll: f32(r.roll),
      });
      return control.type === 'rotator'
        ? { ...IDENTITY_TRANSFORM, Rotation }
        : {
            Rotation,
            Translation: f32Vec(t.Translation),
            Scale3D: f32Vec(t.Scale3D),
          };
    }
    case 'transform': {
      const [x, y, z, w] = t.Rotation;
      return normalizeRotation({
        Rotation: [f32(x), f32(y), f32(z), f32(w)],
        Translation: f32Vec(t.Translation),
        Scale3D: f32Vec(t.Scale3D),
      });
    }
  }
}

export class RigHierarchy {
  private readonly elements: Element[];
  /** By key, as spelled or (names ignore case) in lower case. */
  private readonly indexByKey = new Map<string, number>();
  /** Parents before children: FRigHierarchy's traversal. */
  private readonly traversal: Element[] = [];

  constructor(data: readonly RigElementData[]) {
    this.elements = data.map((e): Element => {
      const pose = (): Pose => ({
        local: transformOf(e.pose),
        global: IDENTITY_TRANSFORM,
        localDirty: false,
        globalDirty: true,
      });
      return {
        type: e.type,
        name: e.name,
        key: `${e.type}:${e.name}`,
        parent: null,
        children: [],
        control: e.control
          ? {
              type: e.control.type,
              offset: transformOf(e.control.offset),
              min: e.control.min,
              max: e.control.max,
            }
          : null,
        initial: pose(),
        current: pose(),
      };
    });
    data.forEach((e, i) => {
      const element = this.elements[i];
      this.indexByKey.set(element.key.toLowerCase(), i);
      if (e.parent < 0) return;
      element.parent = this.elements[e.parent];
      element.parent.children.push(element);
    });
    const visit = (e: Element): void => {
      this.traversal.push(e);
      e.children.forEach(visit);
    };
    this.elements.filter((e) => !e.parent).forEach(visit);
    // Every stored pose has both transforms; compute the initial ones now.
    for (const e of this.traversal) {
      this.global(e, true);
      e.current = { ...e.initial };
    }
  }

  /** An element's index by its key ("bone:FootY_L"), or -1. */
  find(key: string): number {
    const known = this.indexByKey.get(key);
    if (known !== undefined) return known;
    const index = this.indexByKey.get(key.toLowerCase()) ?? -1;
    this.indexByKey.set(key, index);
    return index;
  }

  /** The key of an element's parent, or the invalid key. */
  parentKey(index: number): string {
    return this.elements[index].parent?.key ?? 'none:None';
  }

  isControl(index: number): boolean {
    return this.elements[index].type === 'control';
  }

  control(index: number): Readonly<Control> {
    const { control, key } = this.elements[index];
    if (!control) throw new Error(`${key} is not a control`);
    return control;
  }

  /** FRigElementKeyCollection::MakeFromName: elements of a type whose name
   * contains a text (any case), in traversal order. */
  searchByName(text: string, type: string): string[] {
    const wanted = text.toLowerCase();
    return this.traversal
      .filter((e) => e.type === type && e.name.toLowerCase().includes(wanted))
      .map((e) => e.key);
  }

  getLocal(index: number, initial = false): Transform {
    return this.local(this.elements[index], initial);
  }

  getGlobal(index: number, initial = false): Transform {
    return this.global(this.elements[index], initial);
  }

  getParentGlobal(index: number, initial = false): Transform {
    return this.parentGlobal(this.elements[index], initial);
  }

  /** SetLocalTransform, of the current pose. */
  setLocal(index: number, value: Transform, affectChildren = true): void {
    this.setElementLocal(this.elements[index], value, affectChildren);
  }

  /** SetGlobalTransform, of the current pose. */
  setGlobal(index: number, value: Transform, affectChildren = true): void {
    const e = this.elements[index];
    if (e.control) {
      const local = transformRelative(value, this.controlBase(e, false));
      this.setElementLocal(e, throughValue(e.control, local), affectChildren);
      return;
    }
    const pose = e.current;
    if (!pose.globalDirty && transformEquals(pose.global, value)) return;
    this.global(e, false);
    this.beforeChange(e, affectChildren);
    pose.global = value;
    pose.globalDirty = false;
    pose.localDirty = true;
  }

  /** SetControlValue of a float control (limits applied). */
  setControlFloat(index: number, value: number): void {
    this.setLocal(
      index,
      throughValue(this.control(index), {
        ...IDENTITY_TRANSFORM,
        Translation: vec(value, 0, 0),
      })
    );
  }

  /** ResetPoseToInitial(All). */
  resetAll(): void {
    for (const e of this.elements) e.current = { ...e.initial };
  }

  /**
   * ResetPoseToInitial(Bone): the bones go back to their initial pose. A
   * control or null under a bone keeps its local transform; any other
   * keeps its whole pose.
   */
  resetBones(): void {
    const retained = this.elements.filter(
      (e) => e.type !== 'bone' && e.parent?.type === 'bone'
    );
    for (const e of retained) {
      this.local(e, false);
      this.computeChildren(e, true);
    }
    for (const e of retained) {
      if (e.current.globalDirty) continue;
      e.current.globalDirty = true;
      this.markChildren(e, true);
    }
    for (const e of this.elements)
      if (e.type === 'bone') e.current = { ...e.initial };
  }

  /** GetPose and SetPose(CurrentLocal), around the construction event. */
  saveLocals(): Transform[] {
    return this.elements.map((e) => this.local(e, false));
  }

  restoreLocals(locals: readonly Transform[]): void {
    this.elements.forEach((e, i) => this.setElementLocal(e, locals[i], true));
  }

  private setElementLocal(
    e: Element,
    value: Transform,
    affectChildren: boolean
  ): void {
    const pose = e.current;
    if (!pose.localDirty && transformEquals(pose.local, value)) return;
    this.local(e, false);
    this.beforeChange(e, affectChildren);
    pose.local = value;
    pose.localDirty = false;
    pose.globalDirty = true;
  }

  /** What a control's local transform is relative to. */
  private controlBase(e: Element, initial: boolean): Transform {
    const parent = e.parent ? this.global(e.parent, initial) : null;
    const offset = e.control?.offset ?? IDENTITY_TRANSFORM;
    return normalizeRotation(parent ? transformMul(offset, parent) : offset);
  }

  private parentGlobal(e: Element, initial: boolean): Transform {
    if (!e.parent) return IDENTITY_TRANSFORM;
    const parent = this.global(e.parent, initial);
    return e.type === 'bone' ? parent : normalizeRotation(parent);
  }

  private local(e: Element, initial: boolean): Transform {
    const pose = initial ? e.initial : e.current;
    if (pose.localDirty) {
      const base = e.control
        ? this.controlBase(e, initial)
        : this.parentGlobal(e, initial);
      pose.local = normalizeRotation(transformRelative(pose.global, base));
      pose.localDirty = false;
    }
    return pose.local;
  }

  private global(e: Element, initial: boolean): Transform {
    const pose = initial ? e.initial : e.current;
    if (pose.globalDirty) {
      let base = e.parent ? this.global(e.parent, initial) : IDENTITY_TRANSFORM;
      if (e.control) base = transformMul(e.control.offset, base);
      pose.global = normalizeRotation(transformMul(pose.local, base));
      pose.globalDirty = false;
    }
    return pose.global;
  }

  /** PropagateDirtyFlags: before an element moves, bring up to date what
   * its children keep (their local transforms if they follow it, else
   * their global ones), then mark the other dirty. */
  private beforeChange(e: Element, affectChildren: boolean): void {
    this.computeChildren(e, affectChildren);
    this.markChildren(e, affectChildren);
  }

  private computeChildren(e: Element, affectChildren: boolean): void {
    for (const child of e.children) {
      const pose = child.current;
      if (affectChildren ? pose.globalDirty : pose.localDirty) continue;
      if (affectChildren) this.local(child, false);
      else this.global(child, false);
      this.computeChildren(child, affectChildren);
    }
  }

  private markChildren(e: Element, affectChildren: boolean): void {
    for (const child of e.children) {
      const pose = child.current;
      if (affectChildren) {
        if (pose.globalDirty) continue;
        pose.globalDirty = true;
        this.markChildren(child, true);
      } else {
        pose.localDirty = true;
      }
    }
  }
}
