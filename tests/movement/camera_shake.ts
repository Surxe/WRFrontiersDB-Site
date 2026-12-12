/**
 * The camera shake on a landing (camera/camera_shake.ts), and the jump
 * reaction's data (findings/jump-reaction-2026-12-12.md): the patterns
 * against the formulas, WRF's one-at-a-time rule, the landing's trigger in a
 * session, and the shake against ten landings on the Firing Range.
 *
 * The recordings' traces (reference/camera/landing-shake-2026-12-10.json)
 * are the camera's pitch and field of view through each landing, measured
 * from the scenery with no shake in the fit (findings/tools/py/
 * fr_shake_track.py, fr_shake_far.py, fr_shake_compare.py): five standing
 * free jumps (1811 cm/s down, the light shake) and five falls from 2664
 * cm/s up (the full one). Only the frame each shake starts on is taken from
 * the trace.
 *
 * Recordings (D31):
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-10/TECH-dashrep-Siren-13-1.mp4 (to -3)
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-10/TECH-repramp-Siren-13-1.mp4 (to -3)
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/firing-range/2026-12-10/TECH-reppush-Siren-13-1.mp4 (to -2)
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  CameraShakes,
  type CameraView,
} from '../../src/scripts/movement/camera/camera_shake';
import { parseLandedCameraShake } from '../../src/scripts/movement/data/camera_shake';
import { parseJumpReactions } from '../../src/scripts/movement/data/chassis_anim';
import { perlinNoise1D } from '../../src/scripts/movement/math/perlin';
import { ZERO } from '../../src/scripts/movement/math/vec';
import { loadExactTake, replay } from './support/exact_replay';
import { hasCollisionExport } from './support/map_world';
import { readTable } from './support/rules_fixture';

const FRAME = 1 / 60;
const LANDED = parseLandedCameraShake(readTable('Character'));
const LEVEL: CameraView = {
  location: ZERO,
  rotation: { pitch: 0, yaw: 0, roll: 0 },
  fov: 90,
};

/** A repeatable random source (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pitch and field of view offsets per frame after a landing at `vz`, the
 * first shaken frame first. */
function trace(vz: number, frames: number, random: () => number) {
  const shakes = new CameraShakes(random);
  shakes.landed(LANDED, vz);
  return Array.from({ length: frames }, () => {
    shakes.update(FRAME);
    const v = shakes.apply(LEVEL);
    return { pitch: v.rotation.pitch, fov: v.fov - 90 };
  });
}

/** The same over many random starts: the random parts average out. */
function meanTrace(vz: number, frames: number) {
  const runs = Array.from({ length: 400 }, (_, i) =>
    trace(vz, frames, seeded(i))
  );
  return Array.from({ length: frames }, (_, f) => ({
    pitch: runs.reduce((s, r) => s + r[f].pitch, 0) / runs.length,
    fov: runs.reduce((s, r) => s + r[f].fov, 0) / runs.length,
  }));
}

const rms = (v: number[]) =>
  Math.sqrt(v.reduce((s, x) => s + x * x, 0) / v.length);

describe('the landing shake from the data', () => {
  it('has the Blueprint speeds and shakes', () => {
    expect([LANDED.minSpeed, LANDED.minSpeedLight]).toEqual([2400, 600]);
    expect(LANDED.shake.id).toBe('BP_CameraShake_Landing');
    expect(LANDED.lightShake.id).toBe('BP_CameraShake_LandingLight');
    expect(LANDED.shake.patterns.map((p) => p.kind)).toEqual([
      'wave',
      'wave',
      'wave',
      'perlin',
    ]);
  });

  it("takes UE's class defaults for what the Blueprint leaves out", () => {
    const [fov, jitter, dip, noise] = LANDED.shake.patterns;
    // No rotation unless a multiplier is set; no location at multiplier 0.
    expect(fov.axes.pitch.amplitude).toBeCloseTo(0, 12);
    expect(dip.axes.z.amplitude).toBeCloseTo(0, 12);
    // Only the frequency is set: amplitude 1.
    expect(noise.axes.yaw).toMatchObject({ amplitude: 1, frequency: 4 });
    expect(jitter.axes.pitch.fromZero).toBe(false);
    expect(dip.axes.pitch.fromZero).toBe(true);
  });

  it('fails loudly without the data', () => {
    expect(() => parseLandedCameraShake({ 'BP_Character.0': {} })).toThrow(
      /landed_camera_shake/
    );
  });
});

describe('CameraShakes', () => {
  it.each([
    [-599, null],
    [-600, 'BP_CameraShake_LandingLight'],
    [-2399, 'BP_CameraShake_LandingLight'],
    [-2400, 'BP_CameraShake_Landing'],
    [500, null],
  ])('a landing at %i cm/s plays %s', (vz, id) => {
    const shakes = new CameraShakes(seeded(1));
    shakes.landed(LANDED, vz);
    expect(shakes.playing).toBe(id);
  });

  it('follows the wave and its blend out, then ends', () => {
    const full = meanTrace(-3000, 40);
    const w = (t: number, d: number, out: number) =>
      t >= d ? 0 : Math.min(1, (d - t) / out);
    full.forEach(({ pitch, fov }, i) => {
      const t = (i + 1) * FRAME;
      const dip = -1.8 * Math.sin(2 * Math.PI * 1.5 * t) * w(t, 0.6, 0.3);
      const zoom = -5 * Math.sin(2 * Math.PI * 3 * t) * w(t, 0.25, 0.1);
      expect(pitch).toBeCloseTo(dip, 1);
      expect(fov).toBeCloseTo(zoom, 6);
    });
    const shakes = new CameraShakes(seeded(2));
    shakes.landed(LANDED, -3000);
    for (let i = 0; i < 37; i++) shakes.update(FRAME);
    expect(shakes.playing).toBeNull();
    expect(shakes.apply(LEVEL)).toEqual(LEVEL);
  });

  it('restarts the same shake, and keeps it over another for 0.5 s', () => {
    const shakes = new CameraShakes(seeded(3));
    shakes.landed(LANDED, -3000);
    for (let i = 0; i < 20; i++) shakes.update(FRAME);
    // Equal priority (0 against 0): the light one is ignored.
    shakes.landed(LANDED, -1000);
    expect(shakes.playing).toBe('BP_CameraShake_Landing');
    shakes.landed(LANDED, -3000);
    // 0.6 s from the restart, not from the first landing.
    for (let i = 0; i < 25; i++) shakes.update(FRAME);
    expect(shakes.playing).toBe('BP_CameraShake_Landing');
    // Its priority counts from the first start: past 0.5 s it gives way.
    shakes.landed(LANDED, -1000);
    expect(shakes.playing).toBe('BP_CameraShake_LandingLight');
  });

  it('turns the view in the camera’s own frame and keeps it off vertical', () => {
    const shakes = new CameraShakes(seeded(4));
    shakes.landed(LANDED, -3000);
    for (let i = 0; i < 9; i++) shakes.update(FRAME);
    const down = shakes.apply({
      ...LEVEL,
      rotation: { pitch: -89.5, yaw: 40, roll: 0 },
    });
    expect(down.rotation.pitch).toBeGreaterThanOrEqual(-89.9001);
    const turned = shakes.apply({
      ...LEVEL,
      rotation: { pitch: 0, yaw: 120, roll: 0 },
    });
    const level = shakes.apply(LEVEL);
    expect(turned.rotation.pitch).toBeCloseTo(level.rotation.pitch, 9);
    expect(turned.rotation.yaw - 120).toBeCloseTo(level.rotation.yaw, 9);
  });

  it("has UE's one-dimensional Perlin noise", () => {
    // Whole numbers are 0; between them the two gradients blend.
    expect(Math.abs(perlinNoise1D(17))).toBe(0);
    // Permutation[0] = 63 (gradient 1), [1] = 9 (2/8): 0.5 -> 2 x lerp(0.5, -0.125).
    expect(perlinNoise1D(0.5)).toBeCloseTo(0.375, 12);
    for (let x = 0; x < 256; x += 0.37)
      expect(Math.abs(perlinNoise1D(x))).toBeLessThanOrEqual(1);
  });
});

const REF = JSON.parse(
  fs.readFileSync(
    path.join(
      process.cwd(),
      'tests/movement/reference/camera/landing-shake-2026-12-10.json'
    ),
    'utf-8'
  )
) as Record<
  'light' | 'heavy',
  { take: string; from: number; pitch: number[]; fov: number[] }[]
>;

describe('against the recorded landings', () => {
  it.each([
    ['light', -1811, 0.075],
    ['heavy', -3000, 0.35],
  ] as const)(
    'the %s shake pitches the view as the game does',
    (kind, vz, bound) => {
      const sim = meanTrace(vz, 45);
      expect(REF[kind]).toHaveLength(5);
      for (const t of REF[kind]) {
        // Frame 1 is the first shaken one.
        const error = t.pitch.map(
          (p, i) => p - (sim[t.from + i - 1]?.pitch ?? 0)
        );
        expect(rms(error), t.take).toBeLessThan(bound);
        // Without the shake the view is this far off.
        expect(rms(t.pitch), t.take).toBeGreaterThan(3 * rms(error));
      }
    }
  );

  it('the full shake zooms as the game does (its zoom has no random part)', () => {
    const sim = meanTrace(-3000, 45);
    for (const t of REF.heavy) {
      const error = t.fov.map((v, i) => v - (sim[t.from + i - 1]?.fov ?? 0));
      expect(rms(error), t.take).toBeLessThan(0.6);
      expect(rms(t.fov), t.take).toBeGreaterThan(3 * rms(error));
    }
  });
});

describe.skipIf(!hasCollisionExport)('in a session', () => {
  const robot = {
    chassisId: 'BP_Module_Siren_Chassis.0',
    torsoId: 'BP_Module_Wyrm_Torso.0',
  };

  it('starts on the landing, by the fall speed, and turns the drawn view only', () => {
    const played: [number, string][] = [];
    let moved = 0;
    const run = replay(loadExactTake('TECH-reppush-Siren-13-2'), {
      robot,
      onFrame: (f, s) => {
        const id = s.shakes.playing;
        if (id && played[played.length - 1]?.[1] !== id) played.push([f, id]);
        const input = { viewPitch: 0, viewYaw: 0 } as Parameters<
          typeof s.view
        >[1];
        const base = s.cameraRotation(input);
        const view = s.view(s.movement.location, input);
        if (id)
          moved = Math.max(moved, Math.abs(view.rotation.pitch - base.pitch));
        // This shake turns and zooms only; the camera itself stays put.
        expect(view.location).toEqual(
          s.camera(s.movement.location, input).location
        );
      },
    });
    // The free jump lands at 1811 cm/s, the jump into the push at 2758.
    expect(played).toEqual([
      [run.landings[0], 'BP_CameraShake_LandingLight'],
      [run.landings[1], 'BP_CameraShake_Landing'],
    ]);
    expect(moved).toBeGreaterThan(1.5);
  }, 120000);
});

describe('the jump reaction from the data', () => {
  const modules = readTable('CharacterModule');

  it('is 350 cm over 1.2 s on the export’s curve, on the ground and in the air', () => {
    const { ground, inAir } = parseJumpReactions(
      modules,
      'BP_Module_Siren_Chassis.0'
    );
    expect(inAir).toEqual(ground);
    expect([ground.duration, ground.scale]).toEqual([1.2, 350]);
    expect(ground.zCurve.keys.map((k) => k.value)).toEqual(
      [0, -0.38193074, -0.45000002, 0].map(Math.fround)
    );
    expect(ground.xCurve.keys).toHaveLength(0);
  });

  it('covers the four-legged chassis, and fails loudly where there is none', () => {
    const kernel = parseJumpReactions(modules, 'BP_Module_Kernel_Chassis.0');
    expect(kernel.ground.scale).toBe(650);
    expect(() =>
      parseJumpReactions(modules, 'BP_Module_Spider_Chassis.0')
    ).toThrow(/jump_reaction/);
  });
});
