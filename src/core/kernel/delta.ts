// Fact changes: canonical effects, outcomes and record deltas. add/remove change a fact by what joins or leaves it
// (see Effect); the reducer applies them to the fact as it stands at the record's time.
import type { FactDelta, FactValue, Id } from './types';
import { normalizeValue, valuesEqual } from './values';

const items = (v: FactValue): FactValue[] => (Array.isArray(v) ? v : [v]);

/** A delta applied to the value a fact has (unknown: undefined). Returns the new value, or undefined when the fact
 *  ends up unknown; `same` when it changes nothing. */
export function applyChange(cur: FactValue | undefined, d: FactDelta): { value: FactValue | undefined } | 'same' {
  if (d.op === 'set') return { value: d.value };
  if (d.op === 'unset') return { value: undefined };
  if (d.op === 'remove' && cur === undefined) return 'same';
  if (Array.isArray(cur) || (cur === undefined && Array.isArray(d.value))) {
    const list: string[] = Array.isArray(cur) ? cur : [];
    const moved = items(d.value).map(String);
    const next = d.op === 'add' ? [...list, ...moved.filter((x) => !list.includes(x))] : list.filter((c) => !moved.includes(c));
    return valuesEqual(next, list) && cur !== undefined ? 'same' : { value: normalizeValue(next) };
  }
  // a single value: add fills it when vacant; remove empties it when it holds that value
  if (d.op === 'add') return cur === undefined ? { value: d.value } : 'same';
  return cur !== undefined && valuesEqual(cur, d.value) ? { value: undefined } : 'same';
}

/** A delta as text: X.members +[a, b] / −[c]; X.p=v; X.p unset. */
export function deltaText(d: FactDelta, name: (id: Id) => string = (x) => x): string {
  const who = `${name(d.entity_id)}.${d.predicate}`;
  if (d.op === 'unset') return `${who} unset`;
  const show = (v: FactValue) => (Array.isArray(v) ? `[${v.map((x) => name(String(x))).join(', ')}]` : typeof v === 'string' ? name(v) : JSON.stringify(v));
  if (d.op === 'set') return `${who}=${show(d.value)}`;
  return `${who} ${d.op === 'add' ? '+' : '−'}${show(d.value)}`;
}
