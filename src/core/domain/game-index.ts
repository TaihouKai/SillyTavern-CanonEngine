// The index of a game on an original story's timeline: the kernel's index (world-query.ts) with what reads the history
// pack beside the world (its events and their windows, the stages of relations at events) and who the player
// characters are (the Persona reads among the records).
import type { Id, LedgerRecord, Occurrence } from './types';
import type { LoadedPack } from './pack';
import type { WorldState } from './ledger';
import { normalizeName } from './values';
import { PLAYER_PREFIX, WorldIndex, addressDelta, type CanonStatusView, type RelationDue } from './world-query';

/** The player characters of the records so far, the lead first (the latest Persona read's; the others: the latest
 *  seed of each key). */
function played(state: WorldState): Id[] {
  const seeds = [...state.records].reverse().filter((r) => r.kind === 'persona_seed' && (r.runtimeEntities || []).some((e) => e.id.startsWith(PLAYER_PREFIX)));
  const pc = (r: LedgerRecord) => r.runtimeEntities!.find((e) => e.id.startsWith(PLAYER_PREFIX))!.id;
  const seed = seeds.find((r) => !r.protagonist);
  const lead = seed ? pc(seed) : null;
  // the other player characters: the latest seed of each key
  const others = new Map<string, Id>();
  for (const r of seeds) if (r.protagonist && !others.has(r.protagonist)) others.set(r.protagonist, pc(r));
  return [...(lead ? [lead] : []), ...[...others.values()].reverse().filter((id) => id !== lead)];
}

export class GameIndex extends WorldIndex {
  declare readonly state: WorldState;
  /** The world as a history pack with its timeline. */
  readonly pack: LoadedPack;

  constructor(pack: LoadedPack, state: WorldState) {
    super(pack, state, played(state));
    this.pack = pack;
  }

  /** The pairs whose relation these settled events of the pack change in a way this game has to work out: an event
   *  where a pair's original stage starts went differently, or it happened but the pair no longer follows the original
   *  stages (this game changed them, or an earlier stage's event went otherwise). Where the pair still follows them,
   *  the stage simply holds (relationNow); an event that did not happen changes nothing. */
  relationsDue(eventIds: Iterable<Id>): RelationDue[] {
    const out: RelationDue[] = [];
    for (const e of new Set(eventIds)) {
      const d = this.state.dispositions.get(e);
      if (!d || d.disposition === 'omitted') continue;
      for (const k of this.pack.relationsAt.get(e) || []) {
        const r = this.world.relations.get(k)!;
        const i = r.stages.findIndex((s) => s.from_event === e);
        const changes = this.relationChanges(k);
        if (changes.some((c) => c.event === e)) continue;
        if (d.disposition === 'occurred' && !changes.length && !this.canonLine(k).broken) continue;
        const now = this.relationNow(r.people[0], r.people[1]);
        const s = r.stages[i];
        out.push({ people: r.people, eventId: e, eventRecordId: d.recordId, change: s.why?.trim() || `they come to know each other: ${s.bond}`, address: addressDelta(i > 0 ? r.stages[i - 1] : null, s), now: now ? { bond: now.bond, views: now.views, ...(now.together ? { together: now.together } : {}), ...(now.ended ? { ended: true } : {}) } : null });
      }
    }
    return out;
  }

  resolveEventPhrase(phrase: string): { occurrenceIds: string[]; packEventIds: Id[] } {
    const k = normalizeName(phrase);
    const occ = new Set(this.phraseIndex.get(k) || []);
    const packEventIds = [...(this.pack.eventTitleIndex.get(k) || [])];
    if (!occ.size) for (const h of this.semanticSearch(phrase, 3, 2.0)) occ.add(h.occurrenceId);
    for (const pe of packEventIds) for (const o of this.state.occurrences.values()) if (o.packEventId === pe) occ.add(o.occurrenceId);
    return { occurrenceIds: [...occ], packEventIds };
  }

  /** Beats that show a canonical event under way without settling its result. */
  inProgressBeats(eventId: Id): Occurrence[] {
    if (this.state.dispositions.has(eventId)) return [];
    return [...this.state.occurrences.values()].filter((o) => o.inProgressOf === eventId).sort((a, b) => a.time.lo - b.time.lo);
  }

  /** After story: later developments of a settled event that its result does not include yet (重新分析 merges them). */
  afterStory(eventId: Id): Occurrence[] {
    const d = this.state.dispositions.get(eventId);
    if (!d) return [];
    const merged = new Set((d.occurrenceId && this.state.occurrences.get(d.occurrenceId)?.linkedFrom) || []);
    return [...this.state.occurrences.values()].filter((o) => o.afterOf === eventId && !merged.has(o.occurrenceId)).sort((a, b) => a.time.lo - b.time.lo);
  }

  canonStatus(eventId: Id, nowTick: number): CanonStatusView | null {
    const ev = this.pack.events.get(eventId);
    if (!ev) return null;
    const d = this.state.dispositions.get(eventId);
    const t = this.pack.timeIndex.find((x) => x.id === eventId);
    let status: CanonStatusView['status'];
    let note = '';
    if (d) {
      status = d.disposition;
      note = d.reason || '';
      const after = this.afterStory(eventId);
      if (after.length) note = `${note}${note ? '; ' : ''}after story (later developments): ${after.map((o) => o.title).join('; ')}`.slice(0, 600);
    } else if (!t) {
      status = 'unscheduled';
      note = 'unknown-time background reference; never automatically scheduled or treated as accomplished';
    } else if (t.lo > nowTick) {
      status = 'future';
      note = 'not yet due; NOT accomplished history';
    } else if (t.hi >= nowTick) {
      status = 'pending';
      const beats = this.inProgressBeats(eventId);
      note = beats.length ? `UNDER WAY in this branch (${beats.map((o) => o.title).join('; ')}); its result is not settled yet` : 'window open; not yet occurred in this branch';
    } else {
      status = 'unresolved';
      note = 'window passed without a recorded disposition; it is closed from actual play at the next story-time advance';
    }
    return { packEventId: eventId, title: ev.title, classification: ev.classification, status, note };
  }
}
