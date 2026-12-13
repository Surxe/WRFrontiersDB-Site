/**
 * Firing range W1: Loki at top speed into a wall, W held. The heading from
 * the wall's normal is measured from the frames (fr_w1_heading.py, F = 720
 * px); the readings (km/h, every 6th frame) are
 * findings/w1-heading-2026-12-02.md's.
 *
 * Recordings (D31): file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-01/W1-headon-Loki-max-1.mp4 and the other
 * W1-<angle>-Loki-max-<n>.mp4 in that folder (30, 45, 60, headon; 1 and 2).
 */
import { describe, expect, it } from 'vitest';
import { ExactCollisionWorld } from '../../src/scripts/movement/collision/exact/world';
import { emptyColliderSet } from '../../src/scripts/movement/collision/exact/colliders';
import { NO_INPUT } from '../../src/scripts/movement/input/input_state';
import { vec } from '../../src/scripts/movement/math/vec';
import { driveSession } from './support/drive_session';
import { box } from './support/rules_fixture';

/** Speeds (km/h) per frame from the wall hit on. */
function wallRun(angle: number): number[] {
  const H = 2e5;
  const set = emptyColliderSet();
  set.hulls.push(box([-H, -H, -1000], [H, H, 0]));
  set.hulls.push(box([0, -H, -1000], [1000, H, 1e5]));
  const s = driveSession({
    world: new ExactCollisionWorld(set),
    chassisId: 'BP_Module_Loki_Chassis.0',
    spawn: vec(-12000, -90000, 700.5),
    mapId: 'FiringRange',
  });
  const out: number[] = [];
  let last = 0;
  for (let f = 0; f < 1200 && out.length < 100; f++) {
    s.update(1 / 60, { ...NO_INPUT, forward: 1, viewYaw: angle });
    const v = s.movement.velocity;
    const kmh = Math.hypot(v.x, v.y) * 0.036;
    if (out.length > 0 || (last > 100 && last - kmh > 4)) out.push(kmh);
    last = kmh;
  }
  return out;
}

describe('W1 wall hits', () => {
  // Take, heading from the normal, frames between the last full-speed
  // reading and the first after the hit (the hit lies between), readings.
  it.each<[string, number, number, number[][]]>([
    [
      'headon-Loki-max-1',
      0.45,
      6,
      [
        [0, 41],
        [12, 48],
        [24, 53],
        [36, 57],
        [48, 61],
        [60, 65],
      ],
    ],
    [
      'headon-Loki-max-2',
      1.45,
      18,
      [
        [0, 48],
        [12, 53],
        [24, 58],
        [36, 61],
        [48, 65],
        [60, 68],
      ],
    ],
    [
      '60-Loki-max-1',
      24.15,
      12,
      [
        [0, 65],
        [12, 68],
        [24, 71],
        [36, 74],
        [48, 77],
        [60, 80],
      ],
    ],
    [
      '60-Loki-max-2',
      24.15,
      6,
      [
        [0, 61],
        [24, 68],
        [36, 72],
        [48, 75],
        [60, 78],
      ],
    ],
    [
      '45-Loki-max-1',
      35.5,
      6,
      [
        [0, 71],
        [12, 74],
        [24, 77],
        [36, 80],
        [48, 83],
        [60, 86],
      ],
    ],
    [
      '45-Loki-max-2',
      35.4,
      12,
      [
        [0, 72],
        [12, 75],
        [24, 78],
        [36, 81],
        [48, 84],
        [60, 87],
      ],
    ],
    [
      '30-Loki-max-1',
      55.3,
      12,
      [
        [0, 88],
        [12, 91],
        [24, 94],
        [36, 97],
        [48, 99],
        [60, 102],
      ],
    ],
    [
      '30-Loki-max-2',
      55.3,
      12,
      [
        [0, 89],
        [12, 92],
        [24, 95],
        [36, 98],
        [48, 100],
        [60, 103],
      ],
    ],
  ])('%s: the hit and the recovery', (_, angle, gap, readings) => {
    const run = wallRun(angle);
    // Worst reading error, at the best hit time the readout allows (it
    // refreshes every 6 frames).
    let best = Infinity;
    for (let delay = -6; delay <= gap; delay++) {
      const errors = readings.map(([f, kmh]) =>
        Math.abs(run[Math.max(0, f + delay)] - kmh)
      );
      best = Math.min(best, Math.max(...errors));
    }
    expect(best).toBeLessThan(2);
  });
});
