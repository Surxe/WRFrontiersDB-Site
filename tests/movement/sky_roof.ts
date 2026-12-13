/**
 * Terminus's sky roof against the 2026-12-08 match takes
 * (findings/sky-roof-2026-12-08.md in the planning folder).
 *
 * - The roof is `BlockingVolume_0` in the always-loaded
 *   `Terminus_LD_CollisionHelpers`: a plain `ABlockingVolume` (profile
 *   `InvisibleWall`, blocks `Pawn`) whose underside is at 303.8 m. No game
 *   code acts on a robot at the map's top (static read, build
 *   5886399475557598571). The collision export's ceiling slab is that volume.
 * - Under it a robot's capsule centre stops at 296.8 m (half height 7 m);
 *   stock PhysFalling's slide along the slab zeroes the vertical speed and
 *   keeps the horizontal.
 * - The game's HUD after the roof is a free fall at the world gravity
 *   (-1400 cm/s^2, scale 1) from vertical speed 0, with the falling braking
 *   (350 cm/s^2) on the horizontal. Started at the slab height, it lands on
 *   the low floor (capsule centre 127.6 m) at the take's landing frame. So the
 *   roof acts in game as it does in the sim; what departs is how and when the
 *   robot reaches it and where it lands (see the comments in
 *   match_recordings.ts).
 *
 * Recordings (D31; on Windows file:///C:/os-shared/...):
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/match/2026-12-08/MATCH-Terminus-repramp-Tyr-13-1.mp4
 * - file:///mnt/os-shared/dev/wrf-movement-sim/recordings/match/2026-12-08/MATCH-Terminus-repramp-Siren-13-1.mp4
 */
import { describe, expect, it } from 'vitest';
import {
  cleanReadouts,
  loadExactTake,
  readoutError,
  replay,
  type ExactTake,
} from './support/exact_replay';
import { matchStart } from './support/map_world';
import {
  FRONTLINER,
  GEAR_HACKER,
  GEARHEAD,
} from '../../src/scripts/movement/data/pilot_talent';

/** World gravity, cm/s^2 (Map.json physics; gravity scale 1 after a jump). */
const G = 1400;
/** FallingBrakingDeceleration, cm/s^2 (BP_Character). */
const FALL_BRAKING = 350;
/** The ceiling slab's underside and the capsule centre under it, cm. */
const ROOF = 30380;
const ROOF_CENTRE = ROOF - 700;
/** The low floor both game falls end on: a capsule centre, cm (where the
 * sim's Siren-13-1 lands at 1495). */
const LOW_FLOOR_CENTRE = 12757;
const KMH = 0.036;

/** The HUD a ballistic arc shows: vertical speed 0 at frame `t0` (rising
 * before it, falling after), horizontal `h0` km/h then, braked at
 * FALL_BRAKING throughout. */
function freeFall(t0: number, h0: number, to: number): number[] {
  const kmh: number[] = [];
  for (let f = 0; f <= to; f++) {
    const t = (f - t0) / 60;
    kmh[f] = Math.hypot(h0 - FALL_BRAKING * KMH * t, G * KMH * Math.abs(t));
  }
  return kmh;
}

function rmsAgainst(take: ExactTake, kmh: number[], from: number, to: number) {
  const e = cleanReadouts(take)
    .filter(([f]) => f >= from && f < to)
    .map(([f, v]) => readoutError(kmh, f, v));
  return Math.sqrt(e.reduce((a, x) => a + x * x, 0) / e.length);
}

/** Frames to fall from the roof to the low floor from vertical speed 0. */
const ROOF_TO_LOW_FLOOR = Math.round(
  Math.sqrt((2 * (ROOF_CENTRE - LOW_FLOOR_CENTRE)) / G) * 60
);

describe('the sky roof in the sim (Tyr-13-1 replay)', () => {
  const rows: { z: number; vz: number; h: number }[] = [];
  const run = () => {
    if (rows.length) return;
    replay(loadExactTake('MATCH-Terminus-repramp-Tyr-13-1'), {
      robot: {
        chassisId: 'BP_Module_Tyr_Chassis.0',
        torsoId: 'BP_Module_Garuda_Torso.0',
        talents: [FRONTLINER, GEAR_HACKER, GEARHEAD],
      },
      yawTurns: 0,
      start: matchStart('Terminus', 'Spearhead', 4, [-2, 2]),
      onFrame: (f, s) => {
        const v = s.movement.velocity;
        rows[f] = {
          z: s.movement.location.z,
          vz: v.z,
          h: Math.hypot(v.x, v.y),
        };
      },
    });
  };

  it('stops the capsule centre 7 m under the slab, zeroing the vertical speed and keeping the horizontal', () => {
    run();
    const top = Math.max(...rows.map((r) => r.z));
    expect(top).toBeGreaterThan(ROOF_CENTRE - 2);
    expect(top).toBeLessThanOrEqual(ROOF_CENTRE + 0.5);
    const hit = rows.findIndex((r) => r.z === top);
    expect(rows[hit - 1].vz).toBeGreaterThan(4000); // 180 km/h up
    expect(Math.abs(rows[hit].vz)).toBeLessThan(1);
    expect(Math.abs(rows[hit].h - rows[hit - 1].h)).toBeLessThan(10);
  });
});

describe("the game's fall from the roof (HUD readouts)", () => {
  it('Tyr-13-1: a free fall from vertical 0 at 595 with 222 km/h horizontal (rms < 1 km/h, 684-890)', () => {
    // The sim's robot leaves the roof at 560 with 207 km/h (199.5 by 596).
    const take = loadExactTake('MATCH-Terminus-repramp-Tyr-13-1');
    expect(rmsAgainst(take, freeFall(595, 222, 900), 684, 890)).toBeLessThan(1);
  });

  it('Tyr-13-1: started at the roof, that fall reaches the low floor at the landing (about 890)', () => {
    expect(Math.abs(595 + ROOF_TO_LOW_FLOOR - 890)).toBeLessThanOrEqual(5);
  });

  it('Siren-13-1: a free fall from vertical 0 at 1131 with 282 km/h horizontal (rms < 1.5 km/h, 1040-1425)', () => {
    // Fits the climb before the HUD's gap too (312 at 1041, 296 at 1083).
    const take = loadExactTake('MATCH-Terminus-repramp-Siren-13-1');
    expect(
      rmsAgainst(take, freeFall(1131, 282, 1430), 1040, 1425)
    ).toBeLessThan(1.5);
  });

  it('Siren-13-1: an apex under the roof cannot reach the landing (about 1430), so the game hit the roof', () => {
    // From the roof the fall ends at 1131 + 295 = 1426. An apex at 1131 that
    // lands at 1430 would need a centre above the roof's limit.
    expect(Math.abs(1131 + ROOF_TO_LOW_FLOOR - 1430)).toBeLessThanOrEqual(5);
    const apex = LOW_FLOOR_CENTRE + (G * ((1430 - 1131) / 60) ** 2) / 2;
    expect(apex).toBeGreaterThan(ROOF_CENTRE);
  });
});
