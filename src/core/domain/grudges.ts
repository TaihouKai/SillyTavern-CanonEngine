// Grudges: someone holds something against someone and means to act on it (the records carry the changes; the
// reducer keeps them in record order). General: anyone against anyone. What comes of one in a game (a fight, a scene)
// is the hostility module's.
import type { GrudgeChange, Id } from './types';
import { factAt, type WorldState } from './reducer';

type Replayed<T> = T & { recordId: string; seq: number; tick: number };

/** A grudge in force: the latest change of its holder, not ended. since: when it began (the first change of this
 *  run of it); comes: the earliest story time they come. */
export interface Grudge { holder: Id; target: Id | null; why: string; quote: string; comes: number; since: number; source: GrudgeChange['source']; recordId: string; key?: string; because?: string[] }

/** The grudges in force at `tick` (latest change per holder and target; ended ones and the dead are out). target:
 *  only those held against that one (a grudge recorded without a target counts for whoever is asked about). */
export function grudgesNow(state: WorldState, tick: number = state.clock.lo, target?: Id): Grudge[] {
  const last = new Map<string, { g: Replayed<GrudgeChange>; since: number }>();
  for (const g of state.hostility.grudges) {
    if (g.tick > tick) continue;
    if (target !== undefined && g.target !== undefined && g.target !== target) continue;
    const key = `${g.holder}|${g.target ?? ''}${g.key === undefined ? '' : `|${g.key}`}`;
    const prev = last.get(key);
    last.set(key, { g, since: prev && !prev.g.ended ? prev.since : g.tick });
  }
  const out: Grudge[] = [];
  for (const { g, since } of last.values()) {
    if (g.ended) continue;
    const alive = factAt(state, g.holder, 'alive', { tick });
    if (alive.known && alive.value === false) continue;
    out.push({ holder: g.holder, target: g.target ?? null, why: g.why, quote: g.quote, comes: g.comes, since, source: g.source, recordId: g.recordId, ...(g.key !== undefined ? { key: g.key } : {}), ...(g.because ? { because: g.because } : {}) });
  }
  return out.sort((a, b) => a.comes - b.comes);
}
