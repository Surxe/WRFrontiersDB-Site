/**
 * The move-input handler (`0x1455968a0`, findings/robot-rotation-collision.md
 * section 4, path 1; MVP session 6a): yaw only on the ground, the view's
 * pitch and yaw while falling, then WRF's ConstrainInputAcceleration drops
 * Z and keeps the length.
 */
import { describe, expect, it } from 'vitest';
import {
  inputVector,
  NO_INPUT,
  type InputState,
} from '../../src/scripts/movement/input/input_state';
import { safeNormal2D, size, vec } from '../../src/scripts/movement/math/vec';
import { RULES_KNOWN_GAPS } from '../../src/scripts/movement/rules/tuned_movement';
import { FLOOR, lokiOn, restingZ } from './support/rules_fixture';

const view = (over: Partial<InputState>): InputState => ({
  ...NO_INPUT,
  ...over,
});

/** Degrees between the view's forward (yaw) and a horizontal direction. */
function offForward(viewYaw: number, d: { x: number; y: number }): number {
  const angle = (Math.atan2(d.y, d.x) * 180) / Math.PI - viewYaw;
  return ((angle + 540) % 360) - 180;
}

describe('air input with the camera pitch', () => {
  const falling = lokiOn([FLOOR], vec(0, 0, restingZ(0) + 5000));
  falling.performMovement(1 / 60, vec(0, 0, 0));
  const constrain = (v: ReturnType<typeof inputVector>) =>
    falling.constrainInputAcceleration(v);

  it('is falling in the fixture', () => {
    expect(falling.isFalling()).toBe(true);
  });

  it('leaves W, A, S and D alone unchanged in the air', () => {
    for (const [forward, right] of [
      [1, 0],
      [0, -1],
      [-1, 0],
      [0, 1],
    ]) {
      for (const viewPitch of [-45, -10, 30]) {
        const input = view({ forward, right, viewYaw: 25, viewPitch });
        const ground = inputVector(input);
        const air = constrain(inputVector(input, true));
        const g = safeNormal2D(ground);
        const a = safeNormal2D(air);
        expect(a.x).toBeCloseTo(g.x, 12);
        expect(a.y).toBeCloseTo(g.y, 12);
        expect(size(air)).toBeCloseTo(1, 12);
        expect(air.z).toBe(0);
      }
    }
  });

  it('turns W+D looking 45 degrees down 54.7 degrees off the view (45 on the ground)', () => {
    const input = view({ forward: 1, right: 1, viewYaw: 10, viewPitch: -45 });
    const ground = inputVector(input);
    const air = constrain(inputVector(input, true));
    expect(offForward(10, ground)).toBeCloseTo(45, 9);
    const expected = (Math.atan(1 / Math.cos(Math.PI / 4)) * 180) / Math.PI;
    expect(expected).toBeCloseTo(54.7, 1);
    expect(offForward(10, air)).toBeCloseTo(expected, 9);
  });

  it('keeps the length clamped to 1', () => {
    const input = view({ forward: 1, right: 1, viewYaw: -60, viewPitch: 70 });
    expect(size(inputVector(input, true))).toBeCloseTo(1, 12);
    expect(size(constrain(inputVector(input, true)))).toBeCloseTo(1, 12);
    expect(size(inputVector(input))).toBeCloseTo(1, 12);
  });

  it('ignores the pitch on the ground', () => {
    const input = view({ forward: 1, right: 1, viewYaw: 10, viewPitch: -45 });
    expect(inputVector(input)).toEqual(inputVector({ ...input, viewPitch: 0 }));
  });
});

describe('rules gaps research part 3 closed', () => {
  it('no longer lists bForwardDirectionFromInput, the DesiredYaw re-run or the spring-damper', () => {
    const all = RULES_KNOWN_GAPS.join('\n');
    expect(all).not.toMatch(/bForwardDirectionFromInput/);
    expect(all).not.toMatch(/re-runs? DesiredYaw/);
    expect(all).not.toMatch(/spring-damper/);
  });
});
