/**
 * WRF's float stat channels (`MaxSpeedChannel` `CMC+0x1cb8`,
 * `MaxAccelerationChannel` `CMC+0x1cc0`, ...): a value run through every
 * modifier a holder (a dash action, a buff) has added. Static read of build
 * 5886399475557598571 (findings/talent-buffs-2026-12-08.md section 2):
 *
 * - The channel keeps one list per priority (`+0x28`, 16-byte `{data,
 *   count}` entries). A modifier joins the list at its priority (interface
 *   slot 0), which for `USSimpleFloatChannelModifier` is its `Type`
 *   (`0x141847a30`); the add (`0x1453dcd20`, `0x1453df220`) appends and
 *   skips a modifier already in the list. So the lists run Multiply,
 *   Grow, Add, Set, in that order.
 * - `Channel::Apply` (`0x1453ede60`): for each list in turn, `base` is the
 *   value entering that list; each modifier maps `(base, current)` to the
 *   new current (`0x1450edc50`: a Blueprint override if one exists, else
 *   the native interface slot 1).
 * - `USSimpleFloatChannelModifier`'s slot 1 (`0x1453ee060`), in floats:
 *   Multiply `current x v`, Grow `base x v + current`, Add `current + v`,
 *   Set `v`.
 *
 * So two Grows in one channel add their factors on the same base, while a
 * Multiply scales what the Grows then grow (x1.15 then +20 %: x1.38).
 */
import { f32 } from '../math/vec';

/** `ESFloatChannelModifierType` (usmap: Multiply 0, Grow 1, Add 2, Set 3). */
export type FloatChannelModifierType = 'Multiply' | 'Grow' | 'Add' | 'Set';

const PRIORITY: Record<FloatChannelModifierType, number> = {
  Multiply: 0,
  Grow: 1,
  Add: 2,
  Set: 3,
};

export interface ChannelModifier {
  type: FloatChannelModifierType;
  value: number;
}

/** `USSimpleFloatChannelModifier`'s slot 1 (`0x1453ee060`). */
export function modify(m: ChannelModifier, base: number, current: number) {
  const v = f32(m.value);
  switch (m.type) {
    case 'Multiply':
      return f32(current * v);
    case 'Grow':
      return f32(f32(base * v) + current);
    case 'Add':
      return f32(current + v);
    case 'Set':
      return v;
  }
}

export class FloatChannel {
  private readonly lists: Map<string, ChannelModifier>[] = [
    new Map(),
    new Map(),
    new Map(),
    new Map(),
  ];

  /** Add `holder`'s modifier (replacing one it already has). */
  set(holder: string, modifier: ChannelModifier): void {
    this.delete(holder);
    this.lists[PRIORITY[modifier.type]].set(holder, { ...modifier });
  }

  delete(holder: string): void {
    for (const list of this.lists) list.delete(holder);
  }

  has(holder: string): boolean {
    return this.lists.some((list) => list.has(holder));
  }

  get size(): number {
    return this.lists.reduce((n, list) => n + list.size, 0);
  }

  /** The modifiers in the order Apply runs them. */
  modifiers(): ChannelModifier[] {
    return this.lists.flatMap((list) => [...list.values()]);
  }

  /** `Channel::Apply` (`0x1453ede60`). */
  apply(value: number): number {
    let current = f32(value);
    for (const list of this.lists) {
      const base = current;
      for (const m of list.values()) current = modify(m, base, current);
    }
    return current;
  }

  /** For the HUD: "Grow 0.2, Add 3000", or "none". */
  describe(): string {
    const all = this.modifiers();
    return all.length === 0
      ? 'none'
      : all.map((m) => `${m.type} ${m.value}`).join(', ');
  }
}
