/**
 * The crosshair range readout where it is aimed at scenery: the recorded
 * takes' windows where no enemy is focused and the aim rests on a surface,
 * compared with the sim's aim point (findings/aim-trace-boundary-2026-12-10.md,
 * "Range readout on scenery").
 *
 * How the windows were chosen, per take:
 * - No enemy focused in the game: the focus marker (the enemy icon and its
 *   distance over a red-outlined robot) is absent. Read from the video: its
 *   purple pixels on the Firing Range (0 unfocused, 140 to 430 focused),
 *   by eye on the match maps (Terminus is lit purple). With an enemy
 *   focused the readout is that enemy's distance, and the sim models only
 *   the lane's two dummies.
 * - The aim rests on a surface: consecutive reads never jump more than
 *   max(3 m, 8 %), at least 6 reads; the first and last read are left out
 *   (where the crosshair crosses a depth edge the two land a frame apart).
 * - Left out, each for its reason (listed where the windows are): the
 *   crosshair on an edge (a fraction of a degree flips it between the edge
 *   and what is behind), on a teammate (the sim has no robots), flights
 *   after a launch (the place is not fixed; the sky roof's open gaps), the
 *   readout's 200 m before the first trace, and a replay past where it
 *   leaves the game's path.
 *
 * Tolerance: the hold-window rms within max(1.5 m, 3 % of the window's mean
 * read), "within a few percent" (the test rule, 2026-12-10); a window held
 * to more says why.
 */
import { expect, it } from 'vitest';
import type { ExactTake, ReplayResult } from './exact_replay';

/**
 * Range readouts in [from, to] against the sim's aim point's distance from
 * the capsule, m rms. The readout refreshes every 5 frames (README), so a
 * reading at f is the range at one of f-4..f; whole metres, so 0.5 m either
 * side is inside.
 */
export function rangeRms(
  take: ExactTake,
  run: ReplayResult,
  from: number,
  to: number
): number {
  const e = take.range
    .filter(([f]) => f >= from && f <= to)
    .map(([f, v]) => {
      const w = run.rangeFromCapsule.slice(Math.max(0, f - 4), f + 1);
      const lo = Math.min(...w) - 0.5;
      const hi = Math.max(...w) + 0.5;
      return v < lo ? v - lo : v > hi ? v - hi : 0;
    });
  if (e.length === 0) throw new Error(`no range reads in ${from}-${to}`);
  return Math.sqrt(e.reduce((a, x) => a + x * x, 0) / e.length);
}

/** A window of scenery reads, game frames (inclusive). */
export interface SceneryWindow {
  from: number;
  to: number;
  /** A bound other than the rule's, m, and why. */
  max?: number;
  why?: string;
}

/** The rule's bound for a window: max(1.5 m, 3 % of its mean read). */
export function sceneryTolerance(
  take: ExactTake,
  from: number,
  to: number
): number {
  const reads = take.range.filter(([f]) => f >= from && f <= to);
  const mean = reads.reduce((a, [, v]) => a + v, 0) / reads.length;
  return Math.max(1.5, 0.03 * mean);
}

/** One `it` per window: the readout follows the sim's aim point. */
export function sceneryRangeTests(
  get: () => { take: ExactTake; run: ReplayResult },
  windows: SceneryWindow[]
): void {
  it.each(windows)(
    'reads the range on scenery as the game does, $from-$to',
    ({ from, to, max }) => {
      const { take, run } = get();
      const bound = max ?? sceneryTolerance(take, from, to);
      expect(rangeRms(take, run, from, to)).toBeLessThan(bound);
    }
  );
}
