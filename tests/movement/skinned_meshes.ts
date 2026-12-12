/** The skin of the drawn chassis model (map_viewer/drive/skinned_meshes.ts). */
import { describe, expect, it } from 'vitest';
import { BufferAttribute, BufferGeometry, Mesh, Vector3 } from 'three';
import {
  PosedSkeleton,
  skinAttributes,
} from '../../src/scripts/map_viewer/drive/skinned_meshes';
import { quatFromEuler } from '../../src/scripts/movement/math/transform';
import { vec } from '../../src/scripts/movement/math/vec';
import { legRig, modelOf, riggedChassis } from './support/rig_frames';

describe('skinAttributes', () => {
  it('spreads runs and blends over the vertices', () => {
    const { indices, weights } = skinAttributes(
      { runs: [5, 2, 7, 1], blends: [[1, 5, 0.75, 7, 0.25]] },
      3
    );
    expect([...indices]).toEqual([5, 0, 0, 0, 5, 7, 0, 0, 7, 0, 0, 0]);
    expect([...weights]).toEqual([1, 0, 0, 0, 0.75, 0.25, 0, 0, 1, 0, 0, 0]);
  });

  it('fails when the runs do not cover the mesh', () => {
    expect(() => skinAttributes({ runs: [5, 2], blends: [] }, 3)).toThrow(
      '2 of 3 vertices'
    );
  });
});

describe('PosedSkeleton', () => {
  const one = vec(1, 1, 1);
  const bind = [
    {
      Rotation: quatFromEuler(vec(0, 0, 90), 'ZYX'),
      Translation: vec(0, 0, 100),
      Scale3D: one,
    },
    {
      Rotation: quatFromEuler(vec(0, 30, 0), 'ZYX'),
      Translation: vec(50, 0, 0),
      Scale3D: one,
    },
  ];
  const drawn = (skeleton: PosedSkeleton) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      'position',
      new BufferAttribute(new Float32Array([1, 2, 3, 60, 0, 0]), 3)
    );
    const mesh = skeleton.skin(new Mesh(geometry), {
      runs: [0, 1, 1, 1],
      blends: [],
    });
    return [0, 1].map((i) => {
      // As the shader does it.
      mesh.skeleton.update();
      const v = new Vector3().fromBufferAttribute(
        geometry.getAttribute('position') as BufferAttribute,
        i
      );
      return mesh.applyBoneTransform(i, v).toArray();
    });
  };
  const close = (a: number[], b: number[]) =>
    a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 4));

  it('draws the mesh as it is in the bind pose, and moves it with a bone', () => {
    const skeleton = new PosedSkeleton(bind);
    const [first, second] = drawn(skeleton);
    close(first, [1, 2, 3]);
    close(second, [60, 0, 0]);
    skeleton.pose([bind[0], { ...bind[1], Translation: vec(50, 0, 40) }]);
    const [still, moved] = drawn(skeleton);
    close(still, [1, 2, 3]);
    close(moved, [60, 0, 40]);
  });
});

describe('the data', () => {
  it('has a skin for every mesh of every rigged chassis', () => {
    for (const chassis of riggedChassis()) {
      const model = modelOf(chassis.chassisId);
      expect(legRig(chassis).referencePose).toHaveLength(model.bones.length);
      for (const { asset, skin, verts } of model.meshes) {
        expect(skin, asset).toBeTruthy();
        const { indices } = skinAttributes(skin!, verts.length / 3);
        expect(Math.max(...new Set(indices))).toBeLessThan(model.bones.length);
      }
    }
  }, 30000);
});
