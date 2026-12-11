/**
 * The camera's place on each shoulder and in the centre against the game
 * (findings/camera-shoulder-verify-2026-12-11.md). Tyr 13 legs with the
 * Pursuer torso stood still at the Firing Range's spawn 1 and held the view
 * at a series of pitches on the right shoulder, the left and the centre;
 * the camera's sideways place and height are fitted to the lane's two edges
 * in each hold (findings/tools/py/fr_cam_lane_fit.py), and the pull-back
 * after a centre switch is timed from the video
 * (reference/camera/CAM-shoulder-2026-12-10.json).
 *
 * Tolerances are the method's own scatter on the right shoulder's holds:
 * about 0.2 to 0.5 m sideways and in height, worse where one edge is short
 * (a near-level view), so each check names the holds it uses.
 *
 * Recordings (D31; on Windows file:///C:/os-shared/... in place of
 * file:///mnt/os-shared/...):
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-10/CAM-shoulder-Tyr-13-1.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-10/CAM-shoulder-Tyr-13-2.mp4
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { NO_INPUT } from '../../src/scripts/movement/input/input_state';
import { sub } from '../../src/scripts/movement/math/vec';
import type { MovementSession } from '../../src/scripts/movement/session';
import { driveSession } from './support/drive_session';
import { firingRangeStart, hasCollisionExport } from './support/map_world';

interface Hold {
  take: number;
  side: 'R' | 'L' | 'C';
  frames: [number, number];
  pitch: number;
  yaw: number;
  sideways: { x: number; frameSd: number; spread: number };
  free: {
    x: number;
    z: number;
    frameSd: [number, number];
    spread: number;
    edges: [number, number];
  };
}

const REF = JSON.parse(
  fs.readFileSync(
    path.join(
      process.cwd(),
      'tests/movement/reference/camera/CAM-shoulder-2026-12-10.json'
    ),
    'utf-8'
  )
) as {
  holds: Hold[];
  pullBack: { intoCentre: number[]; outOfCentre: number[] };
};

const FRAME = 1 / 60;
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length % 2
    ? s[s.length >> 1]
    : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

describe.skipIf(!hasCollisionExport)(
  'the camera against CAM-shoulder (2026-12-10)',
  () => {
    const start = hasCollisionExport ? firingRangeStart() : null;
    const session = (side: Hold['side']): MovementSession => {
      const { world, spawn, yaw } = start!;
      const s = driveSession({
        world,
        chassisId: 'BP_Module_Tyr_Chassis.0',
        torsoId: 'BP_Module_Pursuer_Torso.0',
        spawn,
        spawnYaw: yaw,
        mapId: 'FiringRange',
      });
      if (side === 'L') s.swapShoulder();
      if (side === 'C') s.setCameraRig('central');
      return s;
    };
    /** The sim's settled camera for a hold. */
    const camera = (h: Hold) => {
      const s = session(h.side);
      const input = { ...NO_INPUT, viewPitch: h.pitch, viewYaw: 90 - h.yaw };
      for (let i = 0; i < 300; i++) s.update(FRAME, input);
      return { cam: s.lastCamera!.location, robot: s.movement.location };
    };
    const sims = new Map<Hold, ReturnType<typeof camera>>();
    const sim = (h: Hold) => {
      if (!sims.has(h)) sims.set(h, camera(h));
      return sims.get(h)!;
    };

    // Well conditioned sideways (height held at the sim's): a tight fit.
    const sideways = REF.holds.filter(
      (h) => h.sideways.spread <= 40 && h.sideways.frameSd <= 25
    );
    // Both x and z: both lane edges well matched.
    const free = REF.holds.filter(
      (h) =>
        h.free.edges[0] >= 150 &&
        h.free.edges[1] >= 150 &&
        h.free.spread <= 40 &&
        h.free.frameSd[0] <= 25 &&
        h.free.frameSd[1] <= 25
    );

    it('places the camera sideways as the game on every side (height held)', () => {
      expect(sideways.length).toBeGreaterThanOrEqual(20);
      for (const side of ['R', 'L', 'C'] as const)
        expect(
          sideways.filter((h) => h.side === side).length
        ).toBeGreaterThanOrEqual(5);
      for (const h of sideways) {
        const err = h.sideways.x - sim(h).cam.x;
        expect(
          Math.abs(err),
          `${h.side} take ${h.take} ${h.frames}`
        ).toBeLessThan(100);
      }
    }, 120000);

    it('places the camera sideways and in height as the game where both lane edges show', () => {
      expect(free.length).toBeGreaterThanOrEqual(5);
      for (const h of free) {
        const { cam } = sim(h);
        expect(
          Math.abs(h.free.x - cam.x),
          `${h.side} ${h.frames} x`
        ).toBeLessThan(60);
        expect(
          Math.abs(h.free.z - cam.z),
          `${h.side} ${h.frames} z`
        ).toBeLessThan(60);
      }
    }, 120000);

    it("the game's left camera is its right one mirrored", () => {
      // Facing +y, the right is -x. The robot stands at the spawn's x.
      const x0 = start!.spawn.x;
      const right = median(
        sideways.filter((h) => h.side === 'R').map((h) => x0 - h.sideways.x)
      );
      const left = median(
        sideways.filter((h) => h.side === 'L').map((h) => h.sideways.x - x0)
      );
      const centre = median(
        sideways.filter((h) => h.side === 'C').map((h) => h.sideways.x - x0)
      );
      expect(right).toBeGreaterThan(700);
      expect(Math.abs(right - left)).toBeLessThan(50);
      // The centre is over the robot.
      expect(Math.abs(centre)).toBeLessThan(50);
    });

    it('pulls back after a centre switch over as many frames as the game', () => {
      // Frames from the switch until the camera moves under 1 cm a frame.
      const still = (to: 'central' | 'side') => {
        const s = session('R');
        const input = { ...NO_INPUT, viewPitch: -5, viewYaw: 90 };
        if (to === 'side') s.setCameraRig('central');
        for (let i = 0; i < 300; i++) s.update(FRAME, input);
        s.setCameraRig(to);
        let last = null as null | { x: number; y: number; z: number };
        const moves: number[] = [];
        for (let f = 0; f < 150; f++) {
          s.update(FRAME, input);
          const c = sub(s.lastCamera!.location, s.movement.location);
          if (last)
            moves.push(Math.hypot(c.x - last.x, c.y - last.y, c.z - last.z));
          last = c;
        }
        return (
          moves.findIndex((_, i) =>
            moves.slice(i, i + 10).every((m) => m < 1)
          ) + 1
        );
      };
      const into = still('central');
      const out = still('side');
      for (const g of REF.pullBack.intoCentre)
        expect(Math.abs(into - g)).toBeLessThanOrEqual(8);
      for (const g of REF.pullBack.outOfCentre)
        expect(Math.abs(out - g)).toBeLessThanOrEqual(8);
    }, 60000);
  }
);
