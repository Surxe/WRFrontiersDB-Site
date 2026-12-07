/**
 * Drive mode's HUD: the speed, the fuel gauge and the spawn point, at the
 * bottom of the canvas (the debug readout, overlay.ts, stays top left).
 * English only, like the overlay. Styled from maps.astro
 * (`#map-canvas .drive-hud`).
 *
 * Speed is shown in km/h, a whole number, as the game's chassis readout
 * shows it (firing range K2, findings/firing-range-2026-11-29.md), with
 * cm/s beside it. The game's readout is a 0.1 s sample-and-hold; this one
 * refreshes every frame.
 */

/** cm/s to km/h. */
export const KMH_PER_CMS = 0.036;

export interface HudState {
  /** Speed, cm/s: the full 3D speed, as the game's readout shows it (a
   * standing jump reads 0 to 53 km/h; findings/firing-range-2026-11-29.md),
   * not the horizontal speed alone. */
  speed: number;
  fuel: number;
  fuelMax: number;
  /** The fuel a jump costs and the fuel a dash needs to start (marks). */
  jumpCost: number;
  dashFuel: number;
  /** Fuel is not regenerating (Jump Jet or dash active). */
  noRegen: boolean;
  /** E.g. "spawn 3 of 14 (team 1)". */
  spawn: string;
  /** The run recorder's line while it records (null: not recording). */
  recording: string | null;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  parent: HTMLElement
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  parent.append(node);
  return node;
}

export class DriveHud {
  private readonly node: HTMLDivElement;
  private readonly kmh: HTMLSpanElement;
  private readonly cms: HTMLSpanElement;
  private readonly fill: HTMLDivElement;
  private readonly jumpMark: HTMLDivElement;
  private readonly dashMark: HTMLDivElement;
  private readonly fuelText: HTMLSpanElement;
  private readonly spawnText: HTMLDivElement;
  private readonly recText: HTMLDivElement;

  constructor(container: HTMLElement) {
    this.node = document.createElement('div');
    this.node.className = 'drive-hud';
    this.node.hidden = true;
    const speed = el('div', 'drive-hud-speed', this.node);
    this.kmh = el('span', 'drive-hud-kmh', speed);
    el('span', 'drive-hud-unit', speed).textContent = 'km/h';
    this.cms = el('span', 'drive-hud-cms', speed);
    const fuel = el('div', 'drive-hud-fuel', this.node);
    el('span', 'drive-hud-unit', fuel).textContent = 'Fuel';
    const bar = el('div', 'drive-hud-bar', fuel);
    this.fill = el('div', 'drive-hud-fill', bar);
    this.jumpMark = el('div', 'drive-hud-mark is-jump', bar);
    this.jumpMark.title = 'jump cost';
    this.dashMark = el('div', 'drive-hud-mark is-dash', bar);
    this.dashMark.title = 'fuel a dash needs';
    this.fuelText = el('span', 'drive-hud-fuel-text', fuel);
    this.spawnText = el('div', 'drive-hud-spawn', this.node);
    this.recText = el('div', 'drive-hud-rec', this.node);
    this.recText.hidden = true;
    container.append(this.node);
  }

  update(state: HudState): void {
    this.node.hidden = false;
    this.kmh.textContent = (state.speed * KMH_PER_CMS).toFixed(0);
    this.cms.textContent = `${Math.round(state.speed)} cm/s`;
    const pct = (fuel: number): string =>
      `${state.fuelMax > 0 ? Math.min(100, (fuel / state.fuelMax) * 100) : 0}%`;
    this.fill.style.width = pct(state.fuel);
    this.fill.classList.toggle('is-blocked', state.noRegen);
    this.jumpMark.style.left = pct(state.jumpCost);
    this.dashMark.style.left = pct(state.dashFuel);
    this.fuelText.textContent = `${state.fuel.toFixed(1)} / ${state.fuelMax}`;
    this.spawnText.textContent = state.spawn;
    this.recText.hidden = state.recording === null;
    if (state.recording !== null) this.recText.textContent = state.recording;
  }

  dispose(): void {
    this.node.remove();
  }
}
