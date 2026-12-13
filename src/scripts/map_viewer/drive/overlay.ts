/**
 * Drive mode's debug overlay: plain text over the canvas (English only: a
 * developer readout, not page UI), with the known-gaps list (H) built by
 * movement/known_gaps.ts. The speed and fuel for driving are on the HUD
 * (hud.ts). Styled from maps.astro (`#map-canvas .drive-overlay`).
 */
import { size2D } from '../../movement/math/vec';
import { sourceLabel } from '../../movement/placeholders';
import type { FrameStats, MovementSession } from '../../movement/session';
import { gapCounts, type KnownGapGroup } from '../../movement/known_gaps';
import type { Summary } from './stats';
import type { BuildInfo } from './drive_mode';
import type { RollingStats } from './stats';

const ms = (s: Summary, digits = 2): string =>
  `${s.mean.toFixed(digits)} mean / ${s.p95.toFixed(digits)} p95 / ${s.max.toFixed(digits)} max`;

const v3 = (v: { x: number; y: number; z: number }): string =>
  `(${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)})`;

export class DriveOverlay {
  private readonly node: HTMLPreElement;
  /** Show where every value comes from (H); the console always lists them. */
  private details = false;

  constructor(container: HTMLElement) {
    this.node = document.createElement('pre');
    this.node.className = 'drive-overlay';
    container.append(this.node);
  }

  get detailsShown(): boolean {
    return this.details;
  }

  toggleDetails(): void {
    this.details = !this.details;
  }

  showStatus(text: string): void {
    this.node.classList.remove('is-error');
    this.node.textContent = `DRIVE MODE\n${text}`;
  }

  showError(text: string): void {
    this.node.classList.add('is-error');
    this.node.textContent = `DRIVE MODE\nFailed: ${text}`;
  }

  showStats(
    session: MovementSession,
    summary: ReturnType<RollingStats['summary']>,
    build: BuildInfo | null,
    last: FrameStats | null,
    locked: boolean,
    gaps: readonly KnownGapGroup[]
  ): void {
    const m = session.movement;
    const robot = session.robot;
    const floor = m.currentFloor;
    const fps = summary.frameMs.mean > 0 ? 1000 / summary.frameMs.mean : 0;
    const lines = [
      `DRIVE MODE: UE 5.4 movement + WRF's rules + exported tuning`,
      `${session.chassisId} (${session.chassisLevel.moduleId} level ${session.chassisLevel.level}) -> ${session.movementType.id}`,
      locked
        ? 'WASD move, Space jump (hold to fly), Left Shift dash, E repulsor, mouse look, T respawn, N next spawn, 1-6 one tier / 0 game blend, B hitboxes (damage), Z tap swap shoulder / hold 0.5 s shoulder-centre camera (V at once), H details (+ aim point), Esc release'
        : 'Click "Fly" (or press F) to capture the mouse and drive',
      '',
      `Speed     ${Math.round(size2D(m.velocity))} cm/s ground, ${Math.round(m.velocity.z)} cm/s vertical`,
      `Mode      ${m.movementMode}`,
      `Fuel      ${robot.fuel.value.toFixed(2)} / ${robot.fuel.maxValue}${robot.fuel.regenBlockers.active ? ' (no regen)' : ''}; jump costs ${session.jetpack.jumpFuelCost}, a dash needs ${robot.dash.startFuel}`,
      `Jump Jet  ${robot.jetpack.state}, gravity scale ${m.params.gravityScale}`,
      `Dash      ${robot.dash.state}${robot.dash.isActive ? ` ${robot.dash.elapsed().toFixed(2)} / ${robot.dash.initialDuration} s` : ''}${robot.dash.cooldownRemaining > 0 ? `, cooldown ${robot.dash.cooldownRemaining.toFixed(2)} s` : ''}${robot.dash.canDash ? '' : ', not enough fuel'}`,
      ...(robot.repulsor
        ? [
            `Repulsor  level ${robot.repulsor.data.level}, ${(robot.repulsor.data.impulsePower / m.params.mass).toFixed(0)} cm/s back + ${(robot.repulsor.data.minVerticalImpulsePower / m.params.mass).toFixed(0)} up, fired ${robot.repulsor.fired}`,
          ]
        : []),
      `Floor     ${floor.blockingHit ? `${v3(floor.hitResult.impactNormal)} ${floor.isWalkableFloor() ? 'walkable' : 'unwalkable'}, dist ${floor.getDistanceToFloor().toFixed(2)}` : 'none'}`,
      `Tiers     ${m.properties.describe()} of 0-${session.movementType.tiers.length - 1}`,
      `Camera    ${session.torsoCamera.id} ${session.cameraRigKind === 'side' ? (session.shoulderSide === 1 ? 'right shoulder' : 'left shoulder') : 'centre'}${session.lastCamera ? `, arm ${session.lastCamera.armLength.toFixed(0)} cm${session.lastCamera.probeHit ? ' (probe hit)' : ''}` : ''}`,
      `Aim       ${session.lastAim ? `${session.lastAim.hit ? 'hit' : 'no hit'} at ${(Math.hypot(session.lastAim.point.x - m.location.x, session.lastAim.point.y - m.location.y, session.lastAim.point.z - m.location.z) / 100).toFixed(1)} m from the capsule` : 'not traced yet'}`,
      robot.meshPose
        ? (() => {
            const r = robot.meshPose.readout();
            return `Model     yaw ${r.relative.yaw.toFixed(1)} pitch ${r.relative.pitch.toFixed(1)} roll ${r.relative.roll.toFixed(1)} from the capsule; pelvis shift (${r.offset.x.toFixed(0)}, ${r.offset.y.toFixed(0)}, ${r.offset.z.toFixed(0)}) cm`;
          })()
        : 'Model     not loaded (capsule only)',
      '',
      `Frame     ${ms(summary.frameMs)} ms (${fps.toFixed(0)} fps)`,
      `Sim       ${ms(summary.simMs)} ms/frame, timestep ${session.describeTimestep()} (${last?.steps ?? 0} this frame)`,
      `Collision ${ms(summary.collisionMs, 3)} ms/frame, ${summary.queries.mean.toFixed(1)} queries/frame`,
      `          ${ms(summary.collisionMsPerStep, 3)} ms/step`,
    ];
    if (build) {
      lines.push(
        `Build     ${build.colliders.toLocaleString('en')} colliders, ${build.triangles.toLocaleString('en')} triangles, ${build.seconds.toFixed(2)} s, ${Math.round(build.bytes / 1e6)} MB`,
        `          ${build.parts}`
      );
    }
    const total = gaps.reduce((n, g) => n + g.items.length, 0);
    if (!this.details) {
      lines.push(
        '',
        `${total} known gaps (${gapCounts(gaps)}): H lists them (also in the console)`
      );
      this.node.classList.remove('is-error');
      this.node.textContent = lines.join('\n');
      return;
    }
    lines.push('', "Values (the game's only when DATA or FINDING):");
    for (const value of session.values()) {
      lines.push(
        `  ${sourceLabel(value.source).padEnd(11)} ${value.name}: ${value.value}  (${value.note})`
      );
    }
    lines.push('', `Known gaps (${total}):`);
    for (const group of gaps) {
      lines.push('', `${group.title}:`);
      for (const item of group.items) lines.push(`  ${item}`);
    }
    this.node.classList.remove('is-error');
    this.node.textContent = lines.join('\n');
  }

  dispose(): void {
    this.node.remove();
  }
}
