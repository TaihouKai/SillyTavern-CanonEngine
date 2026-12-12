// The ledger as a game keeps it: the kernel's state (reducer.ts) and, beside it, what the session and its modules
// replay from the same records: the original story's events as they were settled, the player's decisions and the
// contacts that reached them, fights, dangers, the scene's frame.
import { type Id, type LedgerRecord, type Tri, UNKNOWN, type World, valuesEqual, applyKernel, emptyKernelState, settle, factAt, type Checkpoint, type KernelState, type Settled } from '../kernel';
import type { Condition, ContactInfo, EngagementInfo } from './types';
import type { LoadedPack } from './pack';
import { applyCombat, emptyCombatState, type CombatState } from '../combat/state';
import { applyHostility, emptyHostilityState, type HostilityState } from '../hostility/state';

export interface Disposition extends Settled {
  disposition: 'occurred' | 'diverged' | 'omitted';
  recordId: string;
  occurrenceId?: string;
  tick: number;
  reason?: string;
  seq: number;
}

/** A player decision or a contact as replayed (record order = sequence). */
export interface EngagementEntry extends EngagementInfo { recordId: string; seq: number; tick: number }
export interface ContactEntry extends ContactInfo { recordId: string; seq: number; tick: number }
export interface WorldState extends KernelState {
  /** How each original event of the pack was settled in this game (the kernel's table of settled markers, with what
   *  a game keeps about each). */
  settled: Map<Id, Disposition>;
  declines: Map<Id, string>;
  /** Narrative integration: the player's decisions and the contacts that reached them, in record order. */
  engagements: EngagementEntry[];
  contacts: ContactEntry[];
  /** 战斗: this game's combat changes (combat/state.ts). */
  combat: CombatState;
  /** 主动敌对: the dangers that came to the player (hostility/state.ts). */
  hostility: HostilityState;
  enactedSteps: Map<string, string>;
  /** The time frame the scene is in (scene_frame records; null: the main frame, never changed). */
  sceneFrame: { frameId: Id; since: number; recordId: string } | null;
  /** Per entity: a running digest of the messages so far that are about it (their text, in order). Kept by the
   *  replay; a later message about the entity is valid only for the digest it was examined with. */
  told: Map<Id, string>;
}

export function emptyState(pack: World): WorldState {
  return { ...emptyKernelState(pack), settled: new Map(), declines: new Map(), engagements: [], contacts: [], combat: emptyCombatState(), hostility: emptyHostilityState(), enactedSteps: new Map(), sceneFrame: null, told: new Map() };
}

/** Apply one record. Idempotent: re-applying the same recordId is a no-op (P16). */
export function applyRecord(state: WorldState, rec: LedgerRecord): void {
  if (state.recordById.has(rec.recordId)) return;
  applyKernel(state, rec);
  const tick = rec.storyTime.lo;
  if (rec.packEventId && rec.disposition) {
    settle(state, rec.packEventId, {
      disposition: rec.disposition,
      happened: rec.disposition === 'occurred',
      recordId: rec.recordId,
      occurrenceId: rec.eventOccurrenceIds[0],
      tick,
      reason: rec.dispositionReason,
      seq: rec.sequence,
    }, !!rec.override);
  }
  if (rec.kind === 'participation_decline' && rec.declinedEventId) state.declines.set(rec.declinedEventId, rec.recordId);
  if (rec.engagement) state.engagements.push({ ...rec.engagement, recordId: rec.recordId, seq: rec.sequence, tick });
  if (rec.contact) state.contacts.push({ ...rec.contact, recordId: rec.recordId, seq: rec.sequence, tick });
  applyCombat(state.combat, rec, tick);
  applyHostility(state.hostility, rec, tick);
  for (const s of rec.enactedStepIds || []) if (!state.enactedSteps.has(s)) state.enactedSteps.set(s, rec.recordId);
  if (rec.kind === 'scene_frame' && rec.frameId) state.sceneFrame = { frameId: rec.frameId, since: tick, recordId: rec.recordId };
}

export function reduce(pack: World, records: LedgerRecord[]): WorldState {
  const s = emptyState(pack);
  const ordered = [...records].sort((a, b) => a.sequence - b.sequence);
  for (const r of ordered) applyRecord(s, r);
  return s;
}


// ---- Three-valued condition evaluation ---------------------------------------------------------

export function evalCondition(c: Condition, state: WorldState, pack: LoadedPack, cp: Checkpoint): Tri {
  if ('all' in c) {
    let unknown = false;
    for (const x of c.all) {
      const v = evalCondition(x, state, pack, cp);
      if (v === false) return false;
      if (v === UNKNOWN) unknown = true;
    }
    return unknown ? UNKNOWN : true;
  }
  if ('any' in c) {
    let unknown = false;
    for (const x of c.any) {
      const v = evalCondition(x, state, pack, cp);
      if (v === true) return true;
      if (v === UNKNOWN) unknown = true;
    }
    return unknown ? UNKNOWN : false;
  }
  if ('not' in c) {
    const v = evalCondition(c.not, state, pack, cp);
    return v === UNKNOWN ? UNKNOWN : !v;
  }
  if ('fact' in c) {
    const f = factAt(state, c.fact.entity_id, c.fact.predicate, cp);
    if (!f.known) return UNKNOWN;
    return valuesEqual(f.value!, c.fact.value);
  }
  // occurred
  const d = state.settled.get(c.occurred);
  if (d) {
    if (d.tick > cp.tick) return false;
    // happened differently: it did happen, but whether what depends on it still follows is a judgement on
    // the actual state (adjudicated with the model), not a deterministic yes/no from the original route
    return d.disposition === 'occurred' ? true : d.disposition === 'diverged' ? UNKNOWN : false;
  }
  const ev = pack.events.get(c.occurred);
  const idx = pack.timeIndex.find((t) => t.id === c.occurred);
  if (!ev || !idx) return false; // unknown-time canon is never accomplished history
  if (idx.lo > cp.tick) return false; // future
  return UNKNOWN; // window reached/passed but unresolved
}

export function triLabel(v: Tri): 'TRUE' | 'FALSE' | 'UNKNOWN' {
  return v === UNKNOWN ? 'UNKNOWN' : v ? 'TRUE' : 'FALSE';
}
