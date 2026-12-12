// What a text takes for already true, held against the ledger: is it a contradiction? One check for every step that
// reads a text (the kernel's read, a game's review of a reply). The exceptions were learned on live games: a reader
// files a claim on the wrong thing more often than a text really contradicts the ledger.
import type { FactValue, Id } from './types';
import type { World } from './world';
import type { WorldIndex } from './world-query';
import { HOLDER, factAt, type Checkpoint } from './reducer';
import { claimComparable, claimMatches, coerceClaimValue, valuesEqual } from './values';

/** A state that takes what lies inside it with it. */
const DESTRUCTIVE = /(destroy|ruin|demolish|collaps|dead|dissolv|gone|burn|毁|废|塌|灭|亡|解散)/i;

export type ClaimFinding =
  /** nothing against it: the ledger agrees, has nothing, or the two cannot be compared */
  | { is: 'fine' }
  /** filed on the wrong thing by the reader, not a claim of the text: 'place' (a place the text does not mention: a
   *  door blasted open in a building nobody recorded is not a claim about its district), 'holder' (the sentence does
   *  not speak of that holder: where a thing stands or lies says nothing of who has it) */
  | { is: 'misfiled'; why: 'place' | 'holder' }
  /** the ledger has another value */
  | { is: 'conflict'; value: FactValue; actual: FactValue; validFrom?: number; supportRecordId?: Id }
  /** the ledger has nothing on it, but it lies inside something whose state rules the claim out */
  | { is: 'inside'; value: FactValue; parents: { id: Id; name: string; value: FactValue }[] };

/** Check one claim. text: the whole text the quote is from. at: the time the claim is about (a flashback's own time).
 *  changing: the text itself shows this change happening (then it is no presupposition). freeText: free-text values
 *  that differ are conflicts too (for a caller whose reader judged whether the two can both be true); else only
 *  values that can be compared exactly are. */
export function checkClaim(world: Pick<World, 'predicates'>, index: WorldIndex, c: { entity: Id; predicate: Id; value: FactValue; quote: string }, text: string, at: Checkpoint, changing?: (value: FactValue) => boolean, freeText = false): ClaimFinding {
  const eid = c.entity, pred = c.predicate, quote = c.quote;
  // A name or alias, or one of its words ("the market" for Old Market).
  const mentionsPlace = (eid: Id) => index.allNames(eid).some((n) => !!n && (text.includes(n)
    || n.split(/\s+/).some((w) => w.length >= 4 && new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text))));
  // The sentence of the reply a quote stands in.
  const sentenceOf = (quote: string) => {
    const at = text.indexOf(quote);
    if (at < 0) return quote;
    const stop = /[。！？!?.\n]/;
    let a = at, b = at + quote.length;
    while (a > 0 && !stop.test(text[a - 1])) a--;
    while (b < text.length && !stop.test(text[b])) b++;
    return text.slice(a, b);
  };
  // Does the sentence speak of this person at all: by a name, or of someone by a pronoun (whom, code cannot tell: the
  // claim is then left to the check)?
  const speaksOf = (s: string, who: Id) => index.scanEntities(s).some((m) => m.id === who) || index.allNames(who).some((n) => !!n && s.includes(n))
    || /[你您我他她]|\b(you|your|yours|I|my|me|he|him|his|she|her|hers|they|them|their)\b/i.test(s);
  const value = coerceClaimValue(world, pred, c.value);
  const f = factAt(index.state, eid, pred, at);
  if (f.known && !claimMatches(f.value!, value) && (freeText || claimComparable(world, pred, value))) {
    if (changing?.(value)) return { is: 'fine' };
    if (index.entityKind(eid) === 'place' && !mentionsPlace(eid)) return { is: 'misfiled', why: 'place' };
    if (pred === HOLDER && typeof value === 'string' && !speaksOf(sentenceOf(quote), value)) return { is: 'misfiled', why: 'holder' };
    return { is: 'conflict', value, actual: f.value!, ...(f.validFrom !== undefined ? { validFrom: f.validFrom } : {}), ...(f.supportRecordId ? { supportRecordId: f.supportRecordId } : {}) };
  }
  if (!f.known) {
    const parents: { id: Id; name: string; value: FactValue }[] = [];
    for (const p of index.entityState(eid, at).parents) {
      const pf = factAt(index.state, p.parentId, pred, at);
      if (pf.known && typeof pf.value === 'string' && DESTRUCTIVE.test(pf.value) && !valuesEqual(pf.value, value)) parents.push({ id: p.parentId, name: p.parentName, value: pf.value });
    }
    if (parents.length) return { is: 'inside', value, parents };
  }
  return { is: 'fine' };
}

/** The rule a reader is given for claims (worked out on live games). A caller fills in its own words: what the text
 *  is called (narration, itself), what the claims stand apart from (scene), how a change is reported (change), a
 *  clause on a claim's own time ('' where it has none), where the known entities are listed (known). */
export interface ClaimsRuleWords { narration: string; scene: string; itself: string; change: string; at: string; known: string }
export function claimsRule(o: ClaimsRuleWords): string {
  return `facts ${o.narration} presupposes — what it takes as already true before or apart from ${o.scene}; a change ${o.itself} shows happening (someone is hit and falls, a machine is wrecked, an object is taken) is ${o.change}; ${o.at}who holds an object (holder) is claimed only where the words say who has, carries, keeps or owns it now — where a thing stands, lies or is stored (by the door, on a table, in a room, whoever's room it is) says nothing about its holder: no holder claim from that; put each claim on the entity the quote is actually about — a building, room, door or object that is not in ${o.known} is NOT its district or city: leave such a claim out rather than file it on a containing place`;
}
/** The rule as the kernel's read words it. */
export const READ_CLAIMS_WORDS: ClaimsRuleWords = {"narration": "the text", "scene": "what happens in it", "itself": "the text itself", "change": "a change of its event with the new value, not a claim", "at": "", "known": "entities"};
