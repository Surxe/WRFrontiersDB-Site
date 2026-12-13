/**
 * The pilot's talents that buff movement (data/pilot_talent.ts), on the
 * movement component's stat channels (rules/stat_channel.ts). Static read
 * of build 5886399475557598571, findings/talent-buffs-2026-12-08.md:
 *
 * - **Trigger** (`SAbilityActivatedTrigger::OnAbilityActivated`
 *   `0x1456ba2a0`, bound to the character's ability-activated delegate):
 *   the ability must have a `PlacementType` other than General, and the
 *   module that owns it must carry one of the trigger's `ModuleTags`
 *   (`0x145527790`, any match). The Repulsor's module is tagged Movement;
 *   the chassis module (the dash and the Jump Jet) has no tags, so only
 *   the Repulsor starts Frontliner here.
 * - **On a trigger** (talent vtable `+0x338`, `0x14555c8e0`): if active,
 *   Ignore returns, Reactivate deactivates (buffs off) and activates again
 *   (`+0x300`, `+0x2f0`). Activation adds the buffs, whose modifiers join
 *   the channels (`0x1453df220`, `0x1453e90e0`: MaxSpeed to `CMC+0x1cb8`,
 *   MaxAcceleration to `CMC+0x1cc0`), and starts a one-shot timer of
 *   `Lifetime` (`+0x140`) that deactivates (`0x1455642c0`).
 * - **The timer** runs on the world's timer manager, which ticks after the
 *   movement in a frame: the activation frame's time counts, and the buffs
 *   are gone for the first update after `Lifetime` has elapsed. Where the
 *   timer manager sits in the world tick is assumed (UE's usual order),
 *   not read.
 */
import type {
  MovementTalentData,
  TalentChannel,
  TalentData,
} from '../data/pilot_talent';
import type { ValueProvenance } from '../placeholders';
import type { TunedCharacterMovement } from './tuned_movement';

export class PilotTalent {
  /** Time left on the timer, s; null: not active. */
  remaining: number | null = null;
  /** Activations since the robot spawned. */
  activations = 0;

  constructor(
    private readonly movement: TunedCharacterMovement,
    readonly data: MovementTalentData
  ) {}

  get active(): boolean {
    return this.remaining !== null;
  }

  private holder(channel: TalentChannel): string {
    return `${this.data.id} ${channel}`;
  }

  private channel(c: TalentChannel) {
    return c === 'MaxSpeed'
      ? this.movement.maxSpeedChannel
      : this.movement.maxAccelerationChannel;
  }

  /** The talent's trigger fired. */
  trigger(): void {
    if (this.active) {
      if (this.data.reactivation === 'Ignore') return;
      this.deactivate();
    }
    this.activate();
  }

  private activate(): void {
    for (const m of this.data.modifiers)
      this.channel(m.channel).set(this.holder(m.channel), m);
    this.remaining = this.data.lifetime;
    this.activations++;
  }

  deactivate(): void {
    for (const m of this.data.modifiers)
      this.channel(m.channel).delete(this.holder(m.channel));
    this.remaining = null;
  }

  /** The timer manager's tick (after the frame's movement). */
  tickTimer(deltaSeconds: number): void {
    if (this.remaining === null) return;
    this.remaining -= deltaSeconds;
    if (this.remaining <= 0) this.deactivate();
  }

  reset(): void {
    this.deactivate();
    this.activations = 0;
  }
}

export class PilotTalents {
  readonly running: PilotTalent[];
  readonly inert: { id: string; name: string; why: string }[];

  constructor(
    movement: TunedCharacterMovement,
    talents: readonly TalentData[]
  ) {
    this.running = [];
    this.inert = [];
    for (const t of talents) {
      if (t.moves) this.running.push(new PilotTalent(movement, t));
      else this.inert.push(t);
    }
  }

  /** A tagged gear was activated (the Repulsor). */
  gearActivated(): void {
    for (const t of this.running)
      if (t.data.trigger === 'gear-activated') t.trigger();
  }

  /** Fire a talent whose event the sim does not have (an assist). */
  trigger(id: string): void {
    const t = this.running.find((x) => x.data.id === id);
    if (!t) throw new Error(`${id}: not among the robot's movement talents`);
    t.trigger();
  }

  get(id: string): PilotTalent | undefined {
    return this.running.find((x) => x.data.id === id);
  }

  tickTimers(deltaSeconds: number): void {
    for (const t of this.running) t.tickTimer(deltaSeconds);
  }

  reset(): void {
    for (const t of this.running) t.reset();
  }

  provenance(): ValueProvenance[] {
    return [
      ...this.running.map((t): ValueProvenance => {
        const d = t.data;
        const mods = d.modifiers
          .map((m) => `${m.channel} ${m.type} ${m.value}`)
          .join(', ');
        return {
          name: `Talent ${d.name}`,
          value: `${t.active ? `on, ${t.remaining!.toFixed(2)} s left` : 'off'}; ${mods} for ${d.lifetime} s, ${d.reactivation}`,
          source: 'finding',
          note: `PilotTalent.json ${d.id} (${d.stat.id} ${d.stat.value}, lifetime from ${d.lifetimeSource}); channels and operators from the Blueprints, findings/talent-buffs-2026-12-08.md. ${d.trigger === 'gear-activated' ? 'Starts on the Repulsor (a Movement-tagged gear); not the dash or the Jump Jet (untagged chassis module)' : 'Starts on an assist, which the sim does not have (a caller triggers it)'}`,
        };
      }),
      ...this.inert.map(
        (t): ValueProvenance => ({
          name: `Talent ${t.name}`,
          value: 'no effect on movement',
          source: 'finding',
          note: `${t.id}: ${t.why} (findings/talent-buffs-2026-12-08.md)`,
        })
      ),
    ];
  }
}
