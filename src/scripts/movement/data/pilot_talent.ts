/**
 * Pilot talents that change how a robot moves, read from
 * `Objects/PilotTalent.json`. Static read of build 5886399475557598571
 * (findings/talent-buffs-2026-12-08.md): which channels a talent's buff
 * writes and with which operator are in its Blueprints, not in the data, so
 * they are fixed here per talent; the numbers (the stat, the lifetime, the
 * reactivation policy) come from the data.
 *
 * - **Frontliner** (`DA_Talent_Ult_Idy`, `BP_Talent_Ult_Idy_C`): an
 *   `SAbilityActivatedTrigger` (module tags Attacking, Defensive, Support,
 *   Movement); its buff `BP_Buff_Ult_Idy_C` (`SCharacterModifierBuff`)
 *   puts `Modifiers` {MaxSpeed (6): Grow, MaxAcceleration (7): Grow}, both
 *   with Factor = the talent's `SpeedBoostTalents` stat (the talent's
 *   `OnBuffAttached` calls the buff's `SetModifier(stat)`; the buff's own
 *   `Modifier` 1.1 is only the default it overwrites). Lifetime 10 s,
 *   `Reactivate`.
 * - **It Takes Two** (`DA_Talent_Leader3`): an `SEnemyKilledTrigger`
 *   (assists); its buff `BP_Buff_Leader3_C` puts {MaxSpeed: Multiply,
 *   MaxAcceleration: Multiply}, Factor = 1 + `SpeedBoostTalents` (the data's
 *   1.3 is the Blueprint default it overwrites). Its `BeginPlay` sets the
 *   lifetime to the `Duration` stat (15 s; the data's `Lifetime` 5 is
 *   replaced). Policy absent: `Ignore`.
 *
 * Talents with no effect on movement (accepted, listed, not run):
 * Gear Hacker (`DA_Talent_Freecon1`: Grow on a damage gear's
 * DamageParameter channel), Gearhead (`DA_Talent_General1`: gear cooldowns;
 * the sim's Repulsor has none), Parasite Protocol (`DA_Talent_Sneaky3`: a
 * core gear's parameters). None of them reaches the Repulsor's kickback,
 * which reads its scaler's level table once at init (`0x145326a20`).
 */
type Raw = Record<string, unknown>;

const STAT_PREFIX = 'OBJID_ModuleStat::';

/** `ESCharacterModifierType` channels a talent writes (MaxSpeed 6,
 * MaxAcceleration 7). */
export type TalentChannel = 'MaxSpeed' | 'MaxAcceleration';

export interface TalentModifier {
  channel: TalentChannel;
  type: 'Multiply' | 'Grow';
  value: number;
}

/** What starts the talent: a tagged gear's activation, or an event the sim
 * does not have (an assist), which a caller can trigger. */
export type TalentTriggerKind = 'gear-activated' | 'assist';

export interface MovementTalentData {
  id: string;
  name: string;
  trigger: TalentTriggerKind;
  /** s from the trigger to the end (UE timer). */
  lifetime: number;
  /** Where the lifetime comes from, for labels. */
  lifetimeSource: string;
  /** `ESPilotTalentReactivationPolicy`: on a trigger while active, Ignore
   * keeps the running timer; Reactivate deactivates and activates again. */
  reactivation: 'Ignore' | 'Reactivate';
  modifiers: TalentModifier[];
  /** The stat the factor comes from, and its value. */
  stat: { id: string; value: number };
}

export interface InertTalentData {
  id: string;
  name: string;
  why: string;
}

export type TalentData =
  | ({ moves: true } & MovementTalentData)
  | ({ moves: false } & InertTalentData);

export const FRONTLINER = 'DA_Talent_Ult_Idy.0';
export const IT_TAKES_TWO = 'DA_Talent_Leader3.0';
export const GEAR_HACKER = 'DA_Talent_Freecon1.0';
export const GEARHEAD = 'DA_Talent_General1.0';
export const PARASITE_PROTOCOL = 'DA_Talent_Sneaky3.0';

const INERT: Readonly<Record<string, string>> = {
  [GEAR_HACKER]:
    "Grow on damage gear's DamageParameter channel; the Repulsor's kickback reads its scaler once at init (0x145326a20)",
  [GEARHEAD]: "gear cooldowns; the sim's Repulsor is always ready",
  [PARASITE_PROTOCOL]:
    "a random core-gear parameter per kill; the Repulsor's kickback reads its scaler once at init (0x145326a20)",
};

function entry(table: Readonly<Record<string, unknown>>, id: string): Raw {
  const e = table[id];
  if (!e || typeof e !== 'object')
    throw new Error(`${id}: not in PilotTalent.json`);
  return e as Raw;
}

function name(e: Raw, id: string): string {
  const n = (e.name as Raw | undefined)?.en;
  return typeof n === 'string' ? n : id;
}

function stat(e: Raw, id: string, statId: string): number {
  const stats = e.stats;
  if (!Array.isArray(stats)) throw new Error(`${id}.stats: missing`);
  const s = (stats as Raw[]).find(
    (x) => x.stat_ref === `${STAT_PREFIX}${statId}`
  );
  if (!s || typeof s.value !== 'number' || !Number.isFinite(s.value))
    throw new Error(`${id}: no ${statId} stat`);
  return s.value;
}

function lifetime(e: Raw, id: string): number {
  const v = (e.default_properties as Raw | undefined)?.Lifetime;
  if (typeof v !== 'number' || !Number.isFinite(v))
    throw new Error(`${id}.default_properties.Lifetime: missing`);
  return v;
}

function policy(e: Raw): 'Ignore' | 'Reactivate' {
  return e.reactivation_policy === 'Reactivate' ? 'Reactivate' : 'Ignore';
}

const SPEED = 'DA_ModuleStat_SpeedBoostTalents.0';
const DURATION = 'DA_ModuleStat_Duration.0';

export function parseTalent(
  table: Readonly<Record<string, unknown>>,
  id: string
): TalentData {
  const e = entry(table, id);
  if (id in INERT)
    return { moves: false, id, name: name(e, id), why: INERT[id] };
  if (id === FRONTLINER) {
    const value = stat(e, id, SPEED);
    return {
      moves: true,
      id,
      name: name(e, id),
      trigger: 'gear-activated',
      lifetime: lifetime(e, id),
      lifetimeSource: 'default_properties.Lifetime',
      reactivation: policy(e),
      modifiers: [
        { channel: 'MaxSpeed', type: 'Grow', value },
        { channel: 'MaxAcceleration', type: 'Grow', value },
      ],
      stat: { id: SPEED, value },
    };
  }
  if (id === IT_TAKES_TWO) {
    const value = stat(e, id, SPEED);
    const factor = Math.fround(1 + value);
    return {
      moves: true,
      id,
      name: name(e, id),
      trigger: 'assist',
      lifetime: stat(e, id, DURATION),
      lifetimeSource: 'the Duration stat (BeginPlay SetLifetime)',
      reactivation: policy(e),
      modifiers: [
        { channel: 'MaxSpeed', type: 'Multiply', value: factor },
        { channel: 'MaxAcceleration', type: 'Multiply', value: factor },
      ],
      stat: { id: SPEED, value },
    };
  }
  throw new Error(
    `${id}: talent not read (findings/talent-buffs-2026-12-08.md)`
  );
}
