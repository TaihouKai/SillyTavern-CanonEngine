// Someone or something a model that read a text calls new: are they? One check for every step that reads a text.
// Each case was met on live games, where a known person came back as a second, new one.
import type { Id, NameBinding } from './types';
import type { WorldIndex } from './world-query';
import { HOLDER, factAt } from './reducer';
import { normalizeName } from './values';

export type Newcomer =
  | { new: true }
  /** known already. why: 'same' (the reader says so itself: known under another name or only a description, and
   *  now named), 'words' (the words given as their name already mean someone of that kind), 'holds' (a person with
   *  an object in hand that the ledger says one person holds now, and whom the text does not name besides). */
  | { new: false; id: Id; why: 'same' | 'words' | 'holds' };

export interface NewcomerCtx {
  text: string;
  /** Whom words mean besides what the ledger has (found by the steps before this one). */
  names?: NameBinding[];
  at?: number;
  /** Who holds an object now (default: the ledger's holder fact). */
  holder?: (object: Id) => Id | null;
  /** Objects that change hands in this text: someone taking one is not who held it. */
  moving?: ReadonlySet<Id>;
  /** People the 'holds' case never resolves to. */
  never?: (id: Id) => boolean;
}

export function whoIsNew(index: WorldIndex, ne: { name: string; kind: string; description?: string; quote?: string; same_as?: string | null }, c: NewcomerCtx): Newcomer {
  const same = ne.same_as ? String(ne.same_as).trim() : '';
  if (same && index.entityExists(same) && index.entityKind(same) === ne.kind) return { new: false, id: same, why: 'same' };
  // (of the same kind: a newcomer 「扎着双马尾的风纪委员少女」 is not the organization her words have in them)
  const existing = index.whoIs(ne.name, { text: c.text, extra: c.names, at: c.at }).find((id) => index.entityKind(id) === ne.kind || (!index.entityExists(id) && ne.kind === 'person'));
  if (existing) return { new: false, id: existing, why: 'words' };
  if (ne.kind === 'person') {
    const words = `${ne.name} ${ne.quote || ''} ${ne.description || ''}`;
    const holder = c.holder || ((o: Id) => { const v = factAt(index.state, o, HOLDER, { tick: index.state.clock.lo }); return v.known && typeof v.value === 'string' ? v.value : null; });
    const by = [...new Set(index.scanEntities(words).filter((m) => index.entityKind(m.id) === 'object' && !c.moving?.has(m.id)).map((m) => holder(m.id))
      .filter((h): h is Id => !!h && !c.never?.(h) && index.entityKind(h) === 'person'))];
    const plain = normalizeName(c.text);
    if (by.length === 1 && !index.allNames(by[0]).some((n) => normalizeName(n).length >= 2 && plain.includes(normalizeName(n)))) return { new: false, id: by[0], why: 'holds' };
  }
  return { new: true };
}
