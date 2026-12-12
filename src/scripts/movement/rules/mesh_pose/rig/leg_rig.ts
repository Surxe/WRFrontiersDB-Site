/**
 * A chassis's legs, posed by its Control Rig: FAnimNode_ControlRigBase
 * (UE 5.4.4, ControlRig/Private/AnimNode_ControlRigBase.cpp) with the
 * settings every chassis's animation Blueprint has (bResetInputPoseToInitial,
 * bTransferPoseInGlobalSpace, the reference pose as input).
 *
 * Display only: nothing in the movement reads it.
 */
import type { RigProgram } from '../../../data/rig_program';
import {
  normalizeRotation,
  transform,
  transformMul,
  type Transform,
} from '../../../math/transform';
import { vec } from '../../../math/vec';
import type { AnimProperties } from '../anim_properties';
import { RigVM } from './vm';

/** A model's bone (`Models/<id>.json` `bones`): its reference pose,
 * relative to its parent. Parents come first. */
export interface ModelBone {
  name: string;
  parent: number;
  pos: readonly number[];
  rot: readonly number[];
  scale: readonly number[];
}

const CONSTRUCTION = 'Construction';
const SOLVE = 'Forwards Solve';

export class LegRig {
  /** The bones' reference pose, in the mesh component's space. */
  readonly referencePose: readonly Transform[];
  private readonly vm: RigVM;
  private readonly locals: readonly Transform[];
  /** Each bone's element in the rig, or -1. */
  private readonly inRig: readonly number[];
  private readonly boneByName: ReadonlyMap<string, number>;
  private pose: readonly Transform[];

  constructor(
    program: RigProgram,
    private readonly bones: readonly ModelBone[]
  ) {
    this.vm = new RigVM(program);
    const { hierarchy } = this.vm;
    this.locals = bones.map(({ pos, rot, scale }) =>
      normalizeRotation(
        transform(
          [rot[0], rot[1], rot[2], rot[3]],
          vec(pos[0], pos[1], pos[2]),
          vec(scale[0], scale[1], scale[2])
        )
      )
    );
    this.inRig = bones.map(({ name }) => hierarchy.find(`bone:${name}`));
    this.boneByName = new Map(bones.map(({ name }, i) => [name, i]));
    this.referencePose = this.compose(() => null);
    this.pose = this.referencePose;
    this.construct();
  }

  /**
   * Pose the bones for this frame. `dt` is the frame's time, s: the rig's
   * springs move by it. Returns each bone's transform in the mesh
   * component's space (cm), in the model's bone order.
   */
  evaluate(properties: AnimProperties, dt: number): readonly Transform[] {
    const { vm } = this;
    const { hierarchy } = vm;
    hierarchy.resetBones();
    this.inRig.forEach((element, i) => {
      if (element >= 0) hierarchy.setGlobal(element, this.referencePose[i]);
    });
    vm.setVariable(vm.program.input, properties);
    vm.execute(SOLVE, dt);
    this.pose = this.compose((i) =>
      this.inRig[i] < 0 ? null : hierarchy.getGlobal(this.inRig[i])
    );
    return this.pose;
  }

  /** A bone's transform in the mesh component's space as last posed (the
   * reference pose before the first frame), or null without such a bone. */
  posedBone(name: string): Transform | null {
    const index = this.boneByName.get(name);
    return index === undefined ? null : this.pose[index];
  }

  /** A bone's transform in the reference pose, in the mesh component's
   * space, or null without such a bone. */
  restBone(name: string): Transform | null {
    const index = this.boneByName.get(name);
    return index === undefined ? null : this.referencePose[index];
  }

  /** The rig's construction event, which runs once: it measures the bones
   * and leaves the present pose as it was. */
  private construct(): void {
    const { vm } = this;
    if (!(CONSTRUCTION in vm.program.entries)) return;
    const locals = vm.hierarchy.saveLocals();
    vm.hierarchy.resetAll();
    vm.execute(CONSTRUCTION, 0);
    vm.hierarchy.restoreLocals(locals);
  }

  /** Component-space transforms: the rig's where it has the bone, else
   * the bone's reference pose on its parent. */
  private compose(rigged: (bone: number) => Transform | null): Transform[] {
    const pose: Transform[] = [];
    this.bones.forEach(({ parent }, i) => {
      const local = this.locals[i];
      pose.push(
        rigged(i) ??
          (parent < 0
            ? local
            : normalizeRotation(transformMul(local, pose[parent])))
      );
    });
    return pose;
  }
}
