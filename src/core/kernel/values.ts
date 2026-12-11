// Values and names as the ledger compares them: no knowledge of where a world comes from.
import type { FactValue, Id } from './types';
import type { World } from './world';
import { stableStringify } from './util';

/** One key for a pair of people, whichever comes first. */
export const pairKey = (a: Id, b: Id) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function normalizeName(s: string): string {
  return String(s).normalize('NFKC').toLowerCase().replace(/[\s·・._\-'"“”‘’「」『』]+/g, '');
}

/** Entity sets compare and hash order-independently. */
export function normalizeValue(v: FactValue): FactValue {
  return Array.isArray(v) ? [...v].sort() : v;
}

export function valuesEqual(a: FactValue, b: FactValue): boolean {
  return stableStringify(normalizeValue(a)) === stableStringify(normalizeValue(b));
}

/**
 * Whether a model-reported value for a typed predicate can be compared deterministically with the
 * stored fact. Booleans, numbers and entity references can; strings only when the predicate has a
 * closed vocabulary that contains the claimed value. Free-text values ("正常运转" vs "active") are
 * paraphrases, not contradictions, and are left to the semantic reviewer.
 */
/** A claimed value in the predicate's own type: models sometimes write a boolean or number as text
 *  (live finding: "true" compared with true was reported as a contradiction). */
export function coerceClaimValue(world: Pick<World, 'predicates'>, predicate: Id, value: FactValue): FactValue {
  const p = world.predicates.get(predicate);
  if (!p || typeof value !== 'string') return value;
  const t = value.trim().toLowerCase();
  if (p.value_type === 'boolean' && (t === 'true' || t === 'false')) return t === 'true';
  if (p.value_type === 'number' && t !== '' && Number.isFinite(Number(t))) return Number(t);
  return value;
}

/** A claimed value agrees with the actual one: equal, the same free-text value with a detail added
 *  (claim "受损", actual "受损（公园被火雨砸出坑）"), or for a set, everyone the claim names is in it (narration that
 *  names some members does not say there are no others). */
export function claimMatches(actual: FactValue, claimed: FactValue): boolean {
  if (valuesEqual(actual, claimed)) return true;
  if (Array.isArray(actual) && Array.isArray(claimed)) return claimed.every((x) => actual.some((y) => valuesEqual(y as FactValue, x as FactValue)));
  if (typeof actual !== 'string' || typeof claimed !== 'string') return false;
  const base = (s: string) => s.replace(/[（(][^）)]*[）)]/g, '').split(/[，,；;：:]/)[0].trim();
  return base(actual) !== '' && base(actual) === base(claimed);
}

export function claimComparable(world: Pick<World, 'predicates'>, predicate: Id, value: unknown): boolean {
  const p = world.predicates.get(predicate);
  if (!p) return false;
  if (p.value_type !== 'string') return true;
  return Array.isArray(p.allowed_values) && p.allowed_values.length > 0 && (p.allowed_values as unknown[]).includes(value);
}
