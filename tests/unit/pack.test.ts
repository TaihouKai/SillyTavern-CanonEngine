// P01-P18: deterministic pack, clock and reducer behaviour.
import { describe, expect, it } from 'vitest';
import { validatePack, validatePackText, WORLD_INFO_ERROR } from '../../src/core/game/pack';
import { valuesEqual, normalizeValue } from '../../src/core/kernel/values';
import { factAt } from '../../src/core/kernel/reducer';
import { reduce, evalCondition, triLabel, applyRecord } from '../../src/core/game/ledger';
import { buildBootstrap, crossedCandidates, adjudicateDefault, occurrenceWindow, hardDeadlinesReached } from '../../src/core/game/schedule';
import { formatTick, toTick, parseDateLabel, parseOriginLabel } from '../../src/core/kernel/time';
import { whenToStoryTime } from '../../src/core/game/when';
import { effectToDelta } from '../../src/core/game/effects';
import { hashObject } from '../../src/core/kernel/util';
import type { LedgerRecord } from '../../src/core/kernel/types';
import { demoRaw, unrelatedRaw, load, T } from './helpers';

const errs = (raw: unknown) => validatePack(raw).errors.map((e) => `${e.path} ${e.message}`).join('\n');
const boot = (L: ReturnType<typeof load>, start: number) => buildBootstrap(L, start).records.map((r, i) => ({ ...r, sequence: i + 1, branchId: 'b', commitId: 'c' }) as LedgerRecord);

describe('pack validation', () => {
  it('P01b a name in capitals is a proper name, not the generic word (live: the organization SCHOOL)', () => {
    const p = demoRaw() as any;
    p.entities[0].aliases = ['SCHOOL'];
    expect(validatePack(p).warnings.map((w) => w.message).join(' ')).not.toMatch(/generic or very short alias "SCHOOL"/);
    p.entities[0].aliases = ['school'];
    expect(validatePack(p).warnings.map((w) => w.message).join(' ')).toMatch(/generic or very short alias "school"/);
  });

  it('P01 accepts both complete samples and reports Hard count', () => {
    const r = validatePack(demoRaw());
    expect(r.ok).toBe(true);
    expect(r.loaded!.hardEvents).toEqual(['conflict-begins', 'conflict-ends']);
    expect(validatePack(unrelatedRaw()).ok).toBe(true);
  });

  it('P02 rejects SillyTavern World Info JSON, even renamed, with a specific error and no conversion', () => {
    const wi = { entries: { 0: { uid: 0, key: ['Mira'], content: 'Mira dies on day 1', comment: '' } } };
    const r = validatePackText(JSON.stringify(wi));
    expect(r.ok).toBe(false);
    expect(r.errors[0].message).toBe(WORLD_INFO_ERROR);
    expect(r.loaded).toBeUndefined();
  });

  it('P03 duplicate ids and broken references are blocked with locations', () => {
    const a = demoRaw();
    a.events.push({ ...a.events[0] });
    expect(errs(a)).toMatch(/\/events\/5\/id duplicate events id "medic-ambush"/);
    const b = demoRaw();
    b.events[0].entity_ids.push('nobody');
    expect(errs(b)).toMatch(/\/events\/0\/entity_ids\/2 unknown entity "nobody"/);
    const c = demoRaw();
    c.entities.push({ ...c.entities[0] });
    expect(errs(c)).toMatch(/duplicate entities id "planet"/);
  });

  it('P04 null Hard bounds, minute 1440, reversed interval and wrong precision are blocked', () => {
    const a = demoRaw();
    a.events[2].when = { ...a.events[2].when, earliest: null, latest: null, precision: 'unknown', basis: 'unknown' };
    expect(validatePack(a).ok).toBe(false);
    const b = demoRaw();
    b.events[2].when.earliest = { day: 2, minute: 1440 };
    expect(validatePack(b).ok).toBe(false);
    const c = demoRaw();
    c.events[0].when = { ...c.events[0].when, precision: 'range', earliest: { day: 1, minute: 700 }, latest: { day: 1, minute: 600 } };
    expect(errs(c)).toMatch(/reversed interval/);
    const d = demoRaw();
    d.events[0].when = { ...d.events[0].when, precision: 'day' };
    expect(errs(d)).toMatch(/day precision/);
  });

  it('P05 wrong predicate type or invalid entity reference blocks import', () => {
    const a = demoRaw();
    a.initial_state.facts[1].fact.value = 'yes';
    expect(errs(a)).toMatch(/expects boolean/);
    const b = demoRaw();
    b.events[4].outcomes[1].value = 'nobody';
    b.events[4].canonical_effects[1] = { op: 'set', fact: { entity_id: 'conflict', predicate: 'victor', value: 'nobody' } , until: 'lasting' };
    expect(errs(b)).toMatch(/unknown entity "nobody"/);
  });

  it('P08 related-edge cycle accepted; P09 precedence cycle / impossible ordering blocked', () => {
    const a = demoRaw();
    a.edges.push({ id: 'r1', from: 'conflict-ends', to: 'medic-ambush', relation: 'related', basis: 'editorial', source_refs: ['example-source'], note: 'association' });
    a.edges.push({ id: 'r2', from: 'medic-ambush', to: 'conflict-ends', relation: 'motivates', basis: 'editorial', source_refs: ['example-source'], note: 'association' });
    expect(validatePack(a).ok).toBe(true);
    const b = demoRaw();
    b.edges.push({ id: 'p1', from: 'conflict-ends', to: 'conflict-begins', relation: 'precedes', basis: 'editorial', source_refs: ['example-source'], note: 'bad' });
    expect(errs(b)).toMatch(/precedence cycle|temporally impossible/);
  });

  it('P10 contradictory baseline values block import (no last-entry-wins)', () => {
    const a = demoRaw();
    a.initial_state.facts.push({ fact: { entity_id: 'mira', predicate: 'alive', value: false }, source_refs: ['example-source'], note: '' });
    expect(errs(a)).toMatch(/more than one value for mira\|alive/);
  });

  it('P11 entity-set equality and pack hash ignore array order', () => {
    expect(valuesEqual(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(normalizeValue(['z', 'a'])).toEqual(['a', 'z']);
    const a = demoRaw();
    a.predicates.push({ id: 'members', description: 'm', value_type: 'entity_set' });
    a.initial_state.facts.push({ fact: { entity_id: 'union', predicate: 'members', value: ['mira', 'council'] }, source_refs: ['example-source'], note: '' });
    const b = JSON.parse(JSON.stringify(a));
    b.initial_state.facts[b.initial_state.facts.length - 1].fact.value = ['council', 'mira'];
    expect(load(a).hash).toBe(load(b).hash);
  });

  it('missing Hard effect / incorrect arc membership / event outside coverage are blocked', () => {
    const a = demoRaw();
    a.events[4].canonical_effects = [a.events[4].canonical_effects[0]];
    expect(errs(a)).toMatch(/has no matching canonical effect/);
    const b = demoRaw();
    b.arcs[0].event_ids.pop();
    expect(errs(b)).toMatch(/does not list event "conflict-ends"/);
    const c = demoRaw();
    c.events[3].when = { ...c.events[3].when, earliest: { day: 9, minute: 0 }, latest: { day: 9, minute: 0 } };
    expect(errs(c)).toMatch(/within coverage/);
  });

  it('TC01 every effect says how long it holds; a state of a while is over at its end and the fact is again what lasts; an event marked for review is refused', () => {
    const errsOf = (raw: any) => validatePack(raw).errors.map((e) => `${e.path} ${e.message}`).join('\n');
    const withInjury = (until: unknown) => {
      const a = demoRaw();
      a.predicates.push({ id: 'injury', description: 'current injury', value_type: 'string' });
      const ef: any = { op: 'set', fact: { entity_id: 'council', predicate: 'injury', value: 'wounded' } };
      if (until !== undefined) ef.until = until;
      a.events[1].canonical_effects.push(ef);
      return a;
    };
    expect(errsOf(withInjury(undefined))).toMatch(/\/events\/1\/canonical_effects\/1\/until an effect must say how long it holds/);
    expect(errsOf(withInjury('lasting'))).toBe('');
    expect(errsOf(withInjury({ minutes: 120 }))).toBe('');
    expect(errsOf(withInjury({ minutes: 0 }))).toMatch(/canonical_effects\/1\/until/);
    expect(errsOf(withInjury({ event: 'conflict-ends' }))).toBe('');
    expect(errsOf(withInjury({ event: 'nope' }))).toMatch(/unknown event "nope"/);
    expect(errsOf(withInjury({ event: 'medic-ambush' }))).toMatch(/is over before this event begins/);
    const add = demoRaw();
    add.events[1].canonical_effects.push({ op: 'add', entity_id: 'council', predicate: 'members', value: ['mira'], until: { minutes: 30 } });
    expect(errsOf(add)).toMatch(/a change of who belongs \(add\/remove\) lasts/);
    const rev = demoRaw();
    rev.events[1].review = 'time: only the month is given';
    expect(errsOf(rev)).toMatch(/\/events\/1\/review needs review: time: only the month is given/);
    // in the world: wounded until conflict-ends is over, then what lasted before (healthy) again
    const b = withInjury({ event: 'conflict-ends' });
    b.events[0].canonical_effects.push({ op: 'set', fact: { entity_id: 'council', predicate: 'injury', value: 'healthy' }, until: 'lasting' });
    const L = validatePack(b).loaded!;
    const recs = [b.events[0], b.events[1]].map((ev: any, i: number) => ({ recordId: `r${i}`, commitId: 'c', branchId: 'b', sequence: i + 1, kind: 'canon_occurrence', storyTime: whenToStoryTime(ev.when), sourceRefs: [], factsSetOrUnset: ev.canonical_effects.map(effectToDelta), eventOccurrenceIds: [], visibility: { mode: 'public' }, summary: '', evidenceKind: 'adjudication' }));
    const st = reduce(L, recs as any);
    const end = L.timeIndex.find((t) => t.id === 'conflict-ends')!.hi;
    expect(factAt(st, 'council', 'injury', { tick: end - 1 })).toMatchObject({ known: true, value: 'wounded', endsAt: end });
    expect(factAt(st, 'council', 'injury', { tick: end })).toMatchObject({ known: true, value: 'healthy' });
  });

  it('DP1 an event that depends on another may not overlap it; events without a dependency may', () => {
    const warns = (raw: any) => { const r = validatePack(raw); expect(r.errors).toEqual([]); return r.warnings.map((w) => `${w.path} ${w.message}`).join('\n'); };
    const at = (lo: number, hi: number) => ({ earliest: { day: 1, minute: lo }, latest: { day: 1, minute: hi }, precision: 'range' });
    const pair = (relation: string | null, when: object) => {
      const a = demoRaw(); // medic-ambush day 1 10:00; harbor-festival has no dependency on it
      a.events[3].when = { ...a.events[3].when, ...when };
      if (relation) a.edges.push({ id: 'e-dp1', from: 'medic-ambush', to: 'harbor-festival', relation: relation as any, basis: 'editorial', source_refs: a.edges[0].source_refs, note: 'x' });
      return a;
    };
    expect(warns(pair('enables', at(540, 720)))).toMatch(/"harbor-festival" depends on "medic-ambush" \(enables\) but its window can begin or end before that event's window/);
    expect(warns(pair('precedes', at(600, 720)))).not.toMatch(/depends on/); // starts when it is over
    expect(warns(pair('related', at(540, 720)))).not.toMatch(/depends on/); // parallel events may overlap
    expect(warns(pair(null, at(540, 720)))).not.toMatch(/depends on/);
  });

  it('two HARD events with incompatible outcomes at the same checkpoint are a data error', () => {
    const a = demoRaw();
    const extra = JSON.parse(JSON.stringify(a.events[4]));
    extra.id = 'conflict-ends-council';
    extra.title = 'Council victory';
    extra.outcomes[1].value = 'council';
    extra.canonical_effects[1].fact.value = 'council';
    extra.required_description = 'The conflict ends with the Council victorious.';
    a.events.push(extra);
    a.arcs[0].event_ids.push(extra.id);
    expect(errs(a)).toMatch(/incompatible values for conflict\.victor/);
  });
});

describe('clock, conditions, reducer', () => {
  it('P06 NOT of an absent predicate equality is UNKNOWN', () => {
    const L = load(demoRaw());
    const s = reduce(L, boot(L, T(0, 8)));
    expect(triLabel(evalCondition({ not: { fact: { entity_id: 'mira', predicate: 'victor', value: 'union' } } }, s, L, { tick: T(0, 9) }))).toBe('UNKNOWN');
    expect(triLabel(evalCondition({ all: [] }, s, L, { tick: 0 }))).toBe('TRUE');
  });

  it('P07 reordering event/entity arrays gives identical chronology and reducer results', () => {
    const a = load(demoRaw());
    const raw = demoRaw();
    raw.events.reverse();
    raw.entities.reverse();
    const b = load(raw);
    expect(b.timeIndex.map((t) => t.id)).toEqual(a.timeIndex.map((t) => t.id));
    const sa = reduce(a, boot(a, T(3, 0)));
    const sb = reduce(b, boot(b, T(3, 0)));
    expect([...sa.dispositions.keys()].sort()).toEqual([...sb.dispositions.keys()].sort());
    expect(factAt(sa, 'conflict', 'active').value).toBe(factAt(sb, 'conflict', 'active').value);
  });

  it('P12 a day-only HARD event may occur during its day but not remain pending beyond it', () => {
    const raw = demoRaw();
    raw.events[2].when = { ...raw.events[2].when, precision: 'day', earliest: { day: 2, minute: 0 }, latest: { day: 2, minute: 1439 } };
    const L = load(raw);
    const s = reduce(L, boot(L, T(0, 8)));
    expect(hardDeadlinesReached(L, s, T(2, 12)).map((c) => c.event.id)).not.toContain('conflict-begins');
    expect(hardDeadlinesReached(L, s, T(3, 0)).map((c) => c.event.id)).toContain('conflict-begins');
  });

  it('P13 a long timeskip collects every crossed obligation in chronological order', () => {
    const L = load(demoRaw());
    const s = reduce(L, boot(L, T(0, 8)));
    const c = crossedCandidates(L, s, T(0, 8), T(5, 0)).map((x) => x.event.id);
    expect(c).toEqual(['medic-ambush', 'council-broadcast', 'conflict-begins', 'harbor-festival', 'conflict-ends']);
    expect(hardDeadlinesReached(L, s, T(5, 0)).map((x) => x.event.id)).toEqual(['conflict-begins', 'conflict-ends']);
  });

  it('P14 story time never uses the host clock/timezone', () => {
    const before = formatTick(T(2, 9), { y: 2020, m: 7, d: 1 });
    const realTz = process.env.TZ;
    process.env.TZ = 'Pacific/Kiritimati';
    expect(formatTick(T(2, 9), { y: 2020, m: 7, d: 1 })).toBe(before);
    process.env.TZ = realTz;
    expect(before).toBe('2020-07-03 09:00 (D2)');
    expect(toTick({ day: -1, minute: 30 })).toBe(-1410);
    expect(parseDateLabel('2020-07-20 08:00', { y: 2020, m: 7, d: 19 })).toBe(T(1, 8));
    expect(parseDateLabel('2019-07-19', { y: 2020, m: 7, d: 19 })).toBe(T(-366, 0));
    expect(parseOriginLabel('第0天 = 2020年7月19日（旧约第1卷开始之日）')).toEqual({ y: 2020, m: 7, d: 19 });
    expect(parseOriginLabel('Day 0 is 1999-12-31')).toEqual({ y: 1999, m: 12, d: 31 });
    expect(parseOriginLabel('arrival at the harbor')).toBeNull();
  });

  it('P15 a fluent change after a fulfilled HARD occurrence does not unfulfil it', () => {
    const L = load(demoRaw());
    const s = reduce(L, boot(L, T(2, 10)));
    expect(s.dispositions.get('conflict-begins')?.disposition).toBe('occurred');
    applyRecord(s, { recordId: 'r-x', commitId: 'c', branchId: 'b', sequence: 999, kind: 'world_event', storyTime: { lo: T(2, 11), hi: T(2, 11), precision: 'minute' }, sourceRefs: [], factsSetOrUnset: [{ op: 'set', entity_id: 'conflict', predicate: 'active', value: false , until: 'lasting' }], eventOccurrenceIds: [], visibility: { mode: 'public', knower_ids: [] }, summary: 'ceasefire', evidenceKind: 'direct' });
    expect(s.dispositions.get('conflict-begins')?.disposition).toBe('occurred');
    expect(factAt(s, 'conflict', 'active').value).toBe(false);
    expect(factAt(s, 'conflict', 'active').supportRecordId).toBe('r-x');
  });

  it('P16 re-applying the same record is idempotent', () => {
    const L = load(demoRaw());
    const recs = boot(L, T(1, 11));
    const s = reduce(L, [...recs, ...recs]);
    expect(s.records.length).toBe(recs.length);
    expect([...s.occurrences.values()].filter((o) => o.packEventId === 'medic-ambush').length).toBe(1);
  });

  it('P17 starting outside coverage is refused; P18 unknown-time events are never scheduled', () => {
    const raw = demoRaw();
    raw.events.push({ ...JSON.parse(JSON.stringify(raw.events[3])), id: 'old-legend', title: 'Old legend', classification: 'FREE', arc_id: null, when: { earliest: null, latest: null, precision: 'unknown', label: '?', basis: 'unknown', notes: '' } });
    const L = load(raw);
    expect(L.unknownTimeEvents).toContain('old-legend');
    const s = reduce(L, boot(L, T(0, 8)));
    expect(crossedCandidates(L, s, -1e9, 1e9).map((c) => c.event.id)).not.toContain('old-legend');
    expect(triLabel(evalCondition({ occurred: 'old-legend' }, s, L, { tick: T(5, 0) }))).toBe('FALSE');
  });

  it('C01 untouched history: default adjudication applies original applicable events (FREE included)', () => {
    const L = load(demoRaw());
    const s = reduce(L, boot(L, T(5, 0)));
    for (const id of ['medic-ambush', 'council-broadcast', 'conflict-begins', 'harbor-festival', 'conflict-ends']) expect(s.dispositions.get(id)?.disposition).toBe('occurred');
    expect(factAt(s, 'conflict', 'victor').value).toBe('union');
    expect(factAt(s, 'mira', 'alive').value).toBe(false);
  });

  it('C02 a validated rescue keeps Mira alive and the ambush is not re-run later', () => {
    const L = load(demoRaw());
    const s = reduce(L, boot(L, T(0, 9)));
    applyRecord(s, { recordId: 'resc', commitId: 'c1', branchId: 'b', sequence: 100, kind: 'canon_occurrence', storyTime: { lo: T(1, 10), hi: T(1, 10), precision: 'minute' }, sourceRefs: [], factsSetOrUnset: [{ op: 'set', entity_id: 'mira', predicate: 'alive', value: true , until: 'lasting' }], eventOccurrenceIds: ['o1'], occurrences: [{ occurrenceId: 'o1', title: 'Ambush of Mira', account: 'The player shields Mira; she survives.', actors: ['mira'], affected: ['mira'], locations: ['harbor'], time: { lo: T(1, 10), hi: T(1, 10), precision: 'minute' }, outcome: [], causes: [], refPhrases: ['ambush'], packEventId: 'medic-ambush', origin: 'player', visibility: { mode: 'public', knower_ids: [] } }], visibility: { mode: 'public', knower_ids: [] }, summary: 'rescue', evidenceKind: 'direct', packEventId: 'medic-ambush', disposition: 'diverged' });
    expect(crossedCandidates(L, s, T(1, 10), T(5, 0)).map((c) => c.event.id)).not.toContain('medic-ambush');
    // the ambush happened differently: whether the broadcast that depends on it still follows is judged on
    // the actual state by the model (neither the original route nor an automatic omission)
    const c = crossedCandidates(L, s, T(1, 10), T(5, 0)).find((x) => x.event.id === 'council-broadcast')!;
    const p = adjudicateDefault(L, s, c, occurrenceWindow(c, T(1, 10), T(5, 0)));
    expect(p.mode).toBe('needs_model');
    expect(p.precondition).toBe('UNKNOWN');
    // HARD conflict-begins needs model adjudication too (never omitted)
    const h = crossedCandidates(L, s, T(1, 12), T(5, 0)).find((x) => x.event.id === 'conflict-begins')!;
    expect(adjudicateDefault(L, s, h, occurrenceWindow(h, T(1, 12), T(5, 0))).mode).toBe('needs_model');
    expect(factAt(s, 'mira', 'alive').value).toBe(true);
  });

  it('bootstrap: an event under way at the start point is pending; one whose window is over by then is history', () => {
    const raw = demoRaw() as any;
    const ev = raw.events.find((e: any) => e.id === 'medic-ambush');
    ev.when.latest = { day: 1, minute: 660 }; ev.when.precision = 'range';
    const L = load(raw);
    expect(buildBootstrap(L, T(1, 10)).pending).toContain('medic-ambush');
    expect(buildBootstrap(L, T(1, 10, 59)).pending).toContain('medic-ambush');
    // the window's last minute is the start point: over, as the gate and the offscreen adjudication count it (isDue)
    expect(buildBootstrap(L, T(1, 11)).pending).not.toContain('medic-ambush');
    expect(buildBootstrap(load(demoRaw()), T(1, 10)).pending).not.toContain('medic-ambush');
    expect(hashObject(1)).toHaveLength(64);
  });
});
