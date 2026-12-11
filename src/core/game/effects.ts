// An original event's effects and outcomes as changes of facts (the kernel's FactDelta).
import { type FactDelta, type FactValue, type Id, valuesEqual } from '../kernel';
import type { Effect, Outcome } from './types';

const items = (v: FactValue): FactValue[] => (Array.isArray(v) ? v : [v]);

/** The fact an effect writes. */
export const effectTarget = (ef: Effect): { entity_id: Id; predicate: Id } =>
  ef.op === 'set' ? { entity_id: ef.fact.entity_id, predicate: ef.fact.predicate } : { entity_id: ef.entity_id, predicate: ef.predicate };

export function effectToDelta(e: Effect): FactDelta {
  const until = e.op !== 'unset' && e.until && e.until !== 'lasting' ? { until: e.until } : {};
  if (e.op === 'set') return { op: 'set', entity_id: e.fact.entity_id, predicate: e.fact.predicate, value: e.fact.value, ...until };
  if (e.op === 'unset') return { op: 'unset', entity_id: e.entity_id, predicate: e.predicate };
  return { op: e.op, entity_id: e.entity_id, predicate: e.predicate, value: e.value, ...until };
}

export const outcomeDelta = (o: Outcome): FactDelta => ({ op: o.op || 'set', entity_id: o.entity_id, predicate: o.predicate, value: o.value });

/** Whether a delta brings about an outcome: the same value set, or (add/remove) at least the outcome's ids moved. */
export function deltaMeets(d: FactDelta, o: Outcome): boolean {
  if (d.entity_id !== o.entity_id || d.predicate !== o.predicate || d.op !== (o.op || 'set')) return false;
  if (d.op === 'set') return valuesEqual(d.value, o.value);
  const got = items(d.value);
  return items(o.value).every((w) => got.some((g) => valuesEqual(g, w)));
}

/** The deltas with every outcome they do not bring about yet added. */
/** A change that is one of an event's own effects (the same fact, the same value) holds as long as that effect: what
 *  the pack decided for it, not what a model guessed. Anything else is returned as it is. */
export function withPackEnd(ev: { canonical_effects: Effect[] }, d: FactDelta): FactDelta {
  if (d.op !== 'set') return d;
  const e = ev.canonical_effects.find((x) => x.op === 'set' && x.fact.entity_id === d.entity_id && x.fact.predicate === d.predicate && valuesEqual(x.fact.value, d.value));
  if (!e || e.op !== 'set') return d;
  const { until: _given, ...rest } = d;
  return e.until && e.until !== 'lasting' ? { ...rest, until: e.until } : rest;
}

export function withOutcomes(deltas: FactDelta[], outcomes: Outcome[]): FactDelta[] {
  for (const o of outcomes) if (!deltas.some((d) => deltaMeets(d, o))) deltas.push(outcomeDelta(o));
  return deltas;
}
