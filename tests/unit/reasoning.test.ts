// RD1–RD6: reading a text into ledger entries (src/core/reasoning.ts): the request and the answer are handled by
// pure functions; the model call is the caller's (here: a written answer).
import { describe, expect, it } from 'vitest';
import { createWorld, reduce, query, type Entry } from '../../src/core/kernel';
import { read, foresee } from '../../src/core/reasoning';

const world = () => createWorld({
  predicates: [{ id: 'condition', value_type: 'string' }, { id: 'holder', value_type: 'entity_ref' }, { id: 'alive', value_type: 'boolean' }],
  entities: [{ id: 'anna', name: 'Anna', kind: 'person' }, { id: 'kol', name: 'Kol', kind: 'person' }, { id: 'ledger', name: 'the ledger', kind: 'object' }, { id: 'market', name: 'the market', kind: 'place' }],
});
const base: Entry[] = [{ type: 'event', at: 10, id: 'loan', title: 'Kol lends Anna the ledger', actors: ['kol'], affected: ['anna'], changes: [{ entity: 'ledger', predicate: 'holder', set: 'anna' }] }];
const TEXT = 'Two days later Anna burned the ledger behind the market. A stranger called Ives watched from the wall. "You will pay for this," Kol said when he heard.';
const answer = (o: object) => JSON.stringify(o);

describe('reasoning: read', () => {
  it('RD1 the request carries the text, the world and the state; nothing is sent by the engine', () => {
    const s = reduce(world(), base);
    const step = read.prepare(s, { text: TEXT, idPrefix: 'm1' });
    expect(step.task).toBe('read');
    expect(step.messages.map((m) => m.role)).toEqual(['system', 'user']);
    const body = JSON.parse(step.messages[1].content.slice(step.messages[1].content.indexOf('{')));
    expect(body.entities).toContain('anna | Anna |  | person');
    expect(body.state).toContain('ledger: holder="anna"');
    expect(body.recent_events).toEqual(['loan | 10 | Kol lends Anna the ledger']);
    expect(body.now).toBe(10);
    expect(JSON.stringify(read.prepare(s, { text: TEXT, idPrefix: 'm1' }))).toBe(JSON.stringify(step));
  });

  it('RD2 an answer becomes entries: time, a newcomer, an event with its changes and cause, a grudge', () => {
    const s = reduce(world(), base);
    const step = read.prepare(s, { text: TEXT, idPrefix: 'm1' });
    const r = read.accept(s, step, '```json\n' + answer({
      now: 10 + 2880,
      new_entities: [{ ref: 'n1', name: 'Ives', kind: 'person', description: 'A stranger who watched.', quote: 'A stranger called Ives' }],
      events: [{ ref: 'v1', title: 'Anna burns the ledger', account: 'Anna burns the ledger behind the market.', actors: ['anna'], affected: ['the ledger'], places: ['market'], caused_by: ['loan'],
        quote: 'Anna burned the ledger', known_to: ['n1'], changes: [{ entity: 'ledger', predicate: 'condition', op: 'set', value: 'burnt', lasts: 'lasting' }, { entity: 'ledger', predicate: 'holder', op: 'clear' }] }],
      grudges: [{ holder: 'Kol', target: 'anna', why: 'she burned his ledger', comes_in: 1440, quote: 'You will pay for this' }],
      learned: [{ who: ['kol'], event: 'v1', quote: 'when he heard' }],
    }) + '\n```');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entries.map((e) => e.type)).toEqual(['time', 'entity', 'event', 'grudge', 'learn']);
    const after = reduce(world(), [...base, ...r.entries]);
    expect(query.now(after)).toBe(2890);
    expect(query.fact(after, 'ledger', 'condition')).toMatchObject({ value: 'burnt', event: 'm1.1' });
    expect(query.fact(after, 'ledger', 'holder').known).toBe(false);
    expect(query.event(after, 'm1.1')).toMatchObject({ causes: ['loan'], actors: ['anna'], affected: ['ledger'] });
    expect(query.due(after, { to: 'anna', at: 2890 + 1440 }).map((g) => g.by)).toEqual([['kol']]);
    const ives = query.who(after, 'Ives')[0];
    // the stranger and Kol know of it; a bystander with no reason to does not
    expect(query.recall(after, { about: ['ledger'], viewer: ives }).map((x) => x.id)).toContain('m1.1');
    expect(query.recall(after, { about: ['ledger'], viewer: 'kol' }).map((x) => x.id)).toContain('m1.1');
    expect(query.recall(after, { about: ['ledger'], viewer: 'market' }).map((x) => x.id)).not.toContain('m1.1');
  });

  it('RD3 what the answer cannot show in the text, or names nobody known, is left out and said', () => {
    const s = reduce(world(), base);
    const step = read.prepare(s, { text: TEXT, idPrefix: 'm1' });
    const r = read.accept(s, step, answer({ events: [
      { title: 'Anna flees the city', actors: ['anna'], quote: 'Anna fled at dawn' },
      { title: 'Anna burns the ledger', actors: ['anna', 'the mayor'], quote: 'Anna burned the ledger', changes: [{ entity: 'ledger', predicate: 'holder', op: 'set', value: 'nobody at all' }, { entity: 'anna', predicate: 'alive', value: 'maybe' }] },
    ] }));
    expect(r.ok && r.entries.map((e) => e.type)).toEqual(['event']);
    expect(r.ok && r.entries[0]).toMatchObject({ title: 'Anna burns the ledger', actors: ['anna'] });
    expect(r.ok && (r.entries[0] as any).changes).toBeUndefined();
    const notes = r.ok ? r.notes.join(' | ') : '';
    for (const re of [/quote is not in the text/, /"the mayor" is nobody known/, /"nobody at all" is nobody known/, /not true or false/]) expect(notes).toMatch(re);
  });

  it('RD4 a claim against the ledger is reported with what the ledger has and why', () => {
    const s = reduce(world(), base);
    const step = read.prepare(s, { text: 'Kol patted the ledger in his coat pocket.', idPrefix: 'm2' });
    const r = read.accept(s, step, answer({ events: [], claims: [{ entity: 'ledger', predicate: 'holder', value: 'kol', quote: 'the ledger in his coat pocket' }] }));
    expect(r.ok && r.contradictions).toEqual([{ quote: 'the ledger in his coat pocket', entity: 'ledger', predicate: 'holder', claimed: 'kol', actual: 'anna', exact: true, since: 10, entry: 1, event: 'loan' }]);
    // a claim that agrees, or about what the same text changes, is none
    const ok = read.accept(s, step, answer({ events: [{ title: 'Kol takes the ledger back', quote: 'Kol patted the ledger', changes: [{ entity: 'ledger', predicate: 'holder', value: 'kol' }] }],
      claims: [{ entity: 'ledger', predicate: 'holder', value: 'kol', quote: 'the ledger in his coat pocket' }] }));
    expect(ok.ok && ok.contradictions).toEqual([]);
  });

  it('RD5 an answer that is not of the shape asked gives the messages for another try', () => {
    const s = reduce(world(), base);
    const step = read.prepare(s, { text: TEXT });
    const a = read.accept(s, step, 'I cannot do that.');
    expect(a.ok).toBe(false);
    expect(!a.ok && a.retry.length).toBe(4);
    const b = read.accept(s, step, answer({ events: 'none' }));
    expect(!b.ok && b.problems.join(' ')).toMatch(/events/);
  });

  it('RD6 the same name read in two texts is the same newcomer', () => {
    const s = reduce(world(), base);
    const one = read.accept(s, read.prepare(s, { text: TEXT, idPrefix: 'a' }), answer({ events: [], new_entities: [{ ref: 'n1', name: 'Ives' }] }));
    const s2 = reduce(world(), [...base, ...(one.ok ? one.entries : [])]);
    const two = read.accept(s2, read.prepare(s2, { text: 'Ives came back.', idPrefix: 'b' }), answer({ new_entities: [{ ref: 'n9', name: 'Ives' }], events: [{ title: 'Ives returns', actors: ['n9'], quote: 'Ives came back' }] }));
    expect(two.ok && two.entries.map((e) => e.type)).toEqual(['event']);
    expect(two.ok && (two.entries[0] as any).actors).toEqual(query.who(s2, 'Ives'));
  });
});

// RD7–RD8: free text against the ledger, and nothing dropped without a note (2026-12-10)
describe('reasoning: read, what a stranger host ran into', () => {
  it('RD7 free text is a contradiction when its reader says the two cannot both be true', () => {
    const s = reduce(world(), [...base, { type: 'facts', at: 11, changes: [{ entity: 'market', predicate: 'condition', set: 'the well is poisoned' }] }]);
    const step = read.prepare(s, { text: 'Anna drank the clean water of the market well.', idPrefix: 'm3' });
    expect(step.messages[0].content).toMatch(/conflicts/);
    const claim = (o: object) => read.accept(s, step, answer({ events: [], claims: [{ entity: 'market', predicate: 'condition', quote: 'clean water', ...o }] }));
    const r = claim({ value: 'the well is clean', conflicts: true });
    expect(r.ok && r.contradictions).toEqual([{ quote: 'clean water', entity: 'market', predicate: 'condition', claimed: 'the well is clean', actual: 'the well is poisoned', exact: false, since: 11, entry: 2 }]);
    // other words for the same thing, or no word of the reader: none
    const same = claim({ value: 'there is poison in the well', conflicts: false }), silent = claim({ value: 'the well is clean' }), equal = claim({ value: 'The well is poisoned', conflicts: true });
    expect([same, silent, equal].map((x) => x.ok && x.contradictions.length)).toEqual([0, 0, 0]);
  });

  it('RD8 whatever of an answer is left out is said in the notes', () => {
    const s = reduce(world(), base);
    const step = read.prepare(s, { text: 'Kol struck Anna in the market. The tall one laughed.', idPrefix: 'm4' });
    const r = read.accept(s, step, answer({ events: [{ title: 'Kol strikes Anna', quote: 'Kol struck Anna', actors: ['kol'], affected: ['anna'], caused_by: ['loan', 'e99'] }],
      names: [{ words: 'The tall one', entity: 'ghost' }, { words: 'the fat one', entity: 'kol' }], learned: [{ who: ['anna'], event: 'e98', quote: 'Kol struck Anna' }],
      claims: [{ entity: 'ghost', predicate: 'alive', value: true, quote: 'Kol struck Anna' }, { entity: 'kol', predicate: 'alive', value: true, quote: 'not in the text' }] }));
    if (!r.ok) throw new Error('not ok');
    expect(r.entries.find((e) => e.type === 'event')).toMatchObject({ causes: ['loan'] });
    expect(r.notes).toEqual(['event "Kol strikes Anna": cause "e99" is no known event, left out', 'name "The tall one": "ghost" is nobody known, left out', 'name "the fat one" left out: the words are not in the text',
      'learned: "e98" is no known event, left out', 'claim ghost.alive: no such entity, left out', 'claim kol.alive left out: its quote is not in the text']);
    expect(() => read.prepare(s, { text: 'x', by: 'ghost' })).toThrow(/unknown entity "ghost" in "by"/);
  });
});

// RD9, FS1–FS3: what was expected and a text settles; thinking ahead from events
describe('reasoning: what comes of what happened', () => {
  const w = () => createWorld({ predicates: [{ id: 'alive', value_type: 'boolean' }],
    entities: [{ id: 'kol', name: 'Kol', kind: 'person' }, { id: 'bell', name: 'Bell', kind: 'person' }, { id: 'reeve', name: 'the reeve', kind: 'person' }, { id: 'ida', name: 'Ida', kind: 'person' },
      { id: 'well', name: 'the well', kind: 'place' }, { id: 'village', name: 'the village', kind: 'organization' }] });
  const led: Entry[] = [
    { type: 'event', at: 10, id: 'poison', title: 'Kol poisons the well', actors: ['kol'], places: ['well'], knownTo: ['ida'] },
    { type: 'event', at: 20, id: 'drink', title: 'Bell drinks from the well', actors: ['bell'], places: ['well'], causes: ['poison'] },
  ];

  it('RD9 a text in which an expected thing happens settles it; the event comes of what it came of', () => {
    const s = reduce(w(), [...led, { type: 'consequence', at: 20, id: 'sick', what: 'the poison takes hold of Bell', because: ['drink', 'poison'], to: ['bell'], comes: 60 }]);
    const step = read.prepare(s, { text: 'By noon Bell lay shaking on the floor.', idPrefix: 'm5' });
    expect(JSON.parse(step.messages[1].content.slice(step.messages[1].content.indexOf('{'))).coming).toEqual(['sick | (nobody) | bell | the poison takes hold of Bell']);
    const r = read.accept(s, step, answer({ events: [{ ref: 'v1', title: 'Bell falls ill', quote: 'Bell lay shaking', affected: ['bell'] }],
      settled: [{ id: 'sick', event: 'v1', quote: 'Bell lay shaking on the floor' }, { id: 'other', event: null, quote: 'By noon' }] }));
    if (!r.ok) throw new Error('not ok');
    expect(r.entries).toEqual([{ type: 'event', at: 20, id: 'm5.1', title: 'Bell falls ill', account: 'Bell falls ill', actors: [], affected: ['bell'], places: [], causes: ['drink', 'poison'] }, { type: 'consequence', at: 20, id: 'sick', over: true }]);
    expect(r.notes).toEqual(['settled: "other" is nothing expected, left out']);
    expect(query.consequences(reduce(w(), [...led, { type: 'consequence', at: 20, id: 'sick', what: 'x', to: ['bell'] }, ...r.entries]))).toEqual([]);
  });

  it('FS1 the request gives the events with who knows of them, what led to them and what is expected already', () => {
    const s = reduce(w(), [...led, { type: 'consequence', at: 20, what: 'Ida tells the village', because: ['poison'], by: ['ida'], to: ['village'] }]);
    const step = foresee.prepare(s, { events: ['drink'], tick: 'one second', idPrefix: 'f1', guidance: 'a quiet village' });
    expect(step.task).toBe('foresee');
    const body = JSON.parse(step.messages[1].content.slice(step.messages[1].content.indexOf('{')));
    expect(body.events).toEqual(['drink | 20 | Bell drinks from the well — Bell drinks from the well | by: bell | to: - | at: well | known to: everyone']);
    expect(body.earlier_events).toEqual(['poison | 10 | Kol poisons the well — Kol poisons the well | by: kol | to: - | at: well | known to: kol, ida']);
    expect(body.coming).toEqual(['ida | village | Ida tells the village']);
    expect(body).toMatchObject({ now: 20, tick: 'one second', limit: 5, guidance: 'a quiet village' });
    expect(JSON.stringify(foresee.prepare(s, { events: ['drink'], tick: 'one second', idPrefix: 'f1', guidance: 'a quiet village' }))).toBe(JSON.stringify(step));
    expect(() => foresee.prepare(s, { events: ['nothing'] })).toThrow(/unknown event "nothing"/);
    expect(() => foresee.prepare(reduce(w(), []))).toThrow(/no event to think from/);
  });

  it('FS2 an answer becomes consequence entries: something nobody does, something someone who knows does', () => {
    const s = reduce(w(), led);
    const step = foresee.prepare(s, { idPrefix: 'f2' });
    const r = foresee.accept(s, step, answer({ consequences: [
      { what: 'The poison takes hold of Bell', because: ['drink', 'poison'], by: [], to: ['bell'], comes_in: 40, lapses_in: null, hostile: false },
      { what: 'Ida tells the reeve who fouled the well', because: ['poison'], by: ['Ida'], to: ['reeve'], comes_in: 0, lapses_in: 500 },
    ] }));
    expect(r).toEqual({ ok: true, notes: [], entries: [
      { type: 'consequence', at: 20, id: 'f2.1', what: 'The poison takes hold of Bell', because: ['drink', 'poison'], by: [], to: ['bell'], comes: 60 },
      { type: 'consequence', at: 20, id: 'f2.2', what: 'Ida tells the reeve who fouled the well', because: ['poison'], by: ['ida'], to: ['reeve'], comes: 20, lapses: 520 }] });
    const after = reduce(w(), [...led, ...(r.ok ? r.entries : [])]);
    expect(query.due(after).map((c) => c.id)).toEqual(['f2.2']);
    expect(query.due(after, { at: 60 }).map((c) => c.id)).toEqual(['f2.2', 'f2.1']);
  });

  it('FS3 nobody acts on what they do not know; what cannot be checked is left out and said', () => {
    const s = reduce(w(), [...led, { type: 'consequence', at: 20, what: 'Ida tells the village', because: ['poison'], by: ['ida'], to: ['village'] }]);
    const step = foresee.prepare(s, { idPrefix: 'f3', limit: 2 });
    const r = foresee.accept(s, step, answer({ consequences: [
      { what: 'The reeve sends men to seize Kol', because: ['poison'], by: ['reeve'], to: ['kol'], hostile: true },
      { what: 'Ida tells the village', because: ['poison'], by: ['ida'], to: ['village'] },
      { what: 'A stranger avenges Bell', because: ['drink'], by: ['the stranger'], to: ['kol'] },
      { what: 'Rain comes', because: ['e404'] },
      { what: 'Bell warns the village off the well', because: ['drink', 'e404'], by: ['bell'], to: ['village', 'nowhere'], hostile: true },
      { what: 'Kol flees', because: ['poison'], by: ['kol'] }, { what: 'One too many', because: ['poison'], by: ['kol'] },
    ] }));
    if (!r.ok) throw new Error('not ok');
    expect(r.entries.map((e) => e.type === 'consequence' && [e.id, e.what, e.to, e.hostile])).toEqual([['f3.1', 'Bell warns the village off the well', ['village'], true], ['f3.2', 'Kol flees', [], undefined]]);
    expect(r.notes).toEqual(['"The reeve sends men to seize Kol" left out: reeve has no reason to know of poison', '"Ida tells the village" left out: it is expected already', '"A stranger avenges Bell" left out: "the stranger" is nobody known',
      '"Rain comes": cause "e404" is no known event, left out', '"Rain comes" left out: it comes of no known event', '"Bell warns the village off the well": cause "e404" is no known event, left out',
      '"Bell warns the village off the well": "nowhere" is nobody known, left out of those it reaches', '"One too many" left out: more than 2 were given']);
    const bad = foresee.accept(s, step, 'no');
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.retry.length).toBe(4);
  });
});
