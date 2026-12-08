// K1–K8: the kernel by its public entry alone (src/core/kernel.ts): a world without a history pack, entries in,
// state and answers out.
import { describe, expect, it } from 'vitest';
import { createWorld, reduce, query, type Entry } from '../../src/core/kernel';

const world = () => createWorld({
  language: 'en',
  predicates: [{ id: 'condition', value_type: 'string' }, { id: 'holder', value_type: 'entity_ref' }, { id: 'members', value_type: 'entity_set' }],
  entities: [
    { id: 'anna', name: 'Anna', kind: 'person' }, { id: 'kol', name: 'Kol', kind: 'person', aliases: ['the fishmonger'] }, { id: 'bela', name: 'Bela', kind: 'person' },
    { id: 'stall', name: "Kol's stall", kind: 'object' }, { id: 'market', name: 'the market', kind: 'place' }, { id: 'guild', name: 'the Guild', kind: 'organization' },
  ],
});
const DAY = 1440;
const story: Entry[] = [
  { type: 'event', at: 100, id: 'debt', title: 'Kol refuses to pay Anna what he owes', actors: ['kol'], affected: ['anna'], places: ['market'], knownTo: ['anna', 'bela'] },
  { type: 'event', at: 130, id: 'smash', title: "Anna smashes Kol's stall", account: 'Anna overturns the stall and breaks its awning.', actors: ['anna'], affected: ['kol'], places: ['market'],
    causes: ['debt'], phrases: ['the day of the stall'], changes: [{ entity: 'stall', predicate: 'condition', set: 'wrecked' }], knownTo: [] },
  { type: 'facts', at: 140, changes: [{ entity: 'guild', predicate: 'members', add: ['kol', 'bela'] }] },
  { type: 'event', at: 3 * DAY, id: 'fair', title: 'The autumn fair opens', places: ['market'] },
];

describe('kernel: a world of its own', () => {
  it('K1 an empty definition is a world; entities and facts can come with the entries', () => {
    const s = reduce(createWorld(), [
      { type: 'entity', at: 0, entity: { id: 'ren', name: 'Ren', kind: 'person', aliases: ['the courier'] } },
      { type: 'facts', at: 5, changes: [{ entity: 'ren', predicate: 'mood', set: 'wary' }] },
    ]);
    expect(query.entity(s, 'ren')).toEqual({ id: 'ren', name: 'Ren', kind: 'person', facts: [{ predicate: 'mood', value: 'wary', since: 5 }] });
    expect(query.who(s, 'the courier')).toEqual(['ren']);
    expect(query.now(s)).toBe(5);
    expect(query.entity(s, 'nobody')).toBeNull();
  });

  it('K2 a fact has a value, a time it holds from and the event that made it so', () => {
    const s = reduce(world(), story);
    expect(query.fact(s, 'stall', 'condition')).toEqual({ known: true, value: 'wrecked', since: 130, event: 'smash' });
    expect(query.fact(s, 'guild', 'members').note).toBe('Facts');
    expect(query.fact(s, 'stall', 'condition', 120)).toEqual({ known: false });
    expect(query.fact(s, 'guild', 'members').value).toEqual(['bela', 'kol']);
    expect(query.now(s)).toBe(3 * DAY);
  });

  it('K3 a value that lasts so many ticks is over afterwards, and the fact is what it was before', () => {
    const s = reduce(world(), [
      { type: 'facts', at: 0, changes: [{ entity: 'kol', predicate: 'condition', set: 'well' }] },
      { type: 'facts', at: 10, changes: [{ entity: 'kol', predicate: 'condition', set: 'stunned', lasts: { ticks: 30 } }] },
      { type: 'time', at: 100 },
    ]);
    expect(query.fact(s, 'kol', 'condition', 20).value).toBe('stunned');
    expect(query.fact(s, 'kol', 'condition').value).toBe('well');
    expect(query.history(s, 'kol', 'condition').map((h) => h.value)).toEqual(['well', 'stunned']);
  });

  it('K4 what is recalled: the events about someone, with what caused them', () => {
    const s = reduce(world(), story);
    const r = query.recall(s, { about: ['stall'] });
    expect(r.map((x) => [x.id, x.why])).toEqual([['smash', ['about']], ['debt', ['cause']]]);
    // by the words of the story as well
    expect(query.recall(s, { text: 'the day of the stall' }).map((x) => x.id)).toContain('smash');
    // and only what had happened by then
    expect(query.recall(s, { about: ['market'], at: 120 }).map((x) => x.id)).toEqual(['debt']);
  });

  it('K5 a viewer recalls only what they have reason to know of', () => {
    const s = reduce(world(), story);
    const ids = (viewer?: string) => query.recall(s, { about: ['market'], viewer }).map((x) => x.id).sort();
    expect(ids()).toEqual(['debt', 'fair', 'smash']);
    expect(ids('anna')).toEqual(['debt', 'fair', 'smash']); // told to her face, and her own deed
    expect(ids('kol')).toEqual(['debt', 'fair']);            // his own deed; the stall was wrecked behind his back
    expect(ids('bela')).toEqual(['debt', 'fair']);          // told of the debt, not there for the stall
    expect(ids('guild')).toEqual(['fair']);
  });

  it('K6 the same entries always give the same state', () => {
    const a = reduce(world(), story), b = reduce(world(), story);
    expect(JSON.stringify(query.recall(a, { about: ['anna', 'kol'] }))).toBe(JSON.stringify(query.recall(b, { about: ['anna', 'kol'] })));
    expect(a.world.hash).toBe(b.world.hash);
    expect(query.event(a, 'smash')).toEqual(query.event(b, 'smash'));
  });

  it('K7 entries that contradict themselves are refused with the reason', () => {
    expect(() => reduce(world(), [{ type: 'event', at: 5, id: 'x', title: 'X', causes: ['later'] }])).toThrow(/not an earlier event/);
    expect(() => reduce(world(), [{ type: 'event', at: 5, id: 'x', title: 'X' }, { type: 'event', at: 6, id: 'x', title: 'Y' }])).toThrow(/used twice/);
    expect(() => reduce(world(), [{ type: 'time', at: 1.5 }])).toThrow(/whole number/);
    expect(() => createWorld({ entities: [{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }] })).toThrow(/used twice/);
    expect(() => createWorld({ predicates: [{ id: 'p', value_type: 'colour' as any }] })).toThrow(/unknown value type/);
  });

  it('K8 an entry about an earlier time does not turn the clock back', () => {
    const s = reduce(world(), [{ type: 'time', at: 500 }, { type: 'event', at: 200, id: 'old', title: 'Something remembered', actors: ['anna'] }]);
    expect(query.now(s)).toBe(500);
    expect(query.event(s, 'old')!.at).toEqual({ from: 200, to: 200 });
  });
});

describe('kernel: grudges and who knows what', () => {
  const s0 = (extra: Entry[] = []) => reduce(world(), [...story,
    { type: 'grudge', at: 130, holder: 'kol', target: 'anna', why: 'she wrecked his stall', comes: 130 + 2 * DAY },
    ...extra]);

  it('K9 a grudge is held by someone against someone, and comes when its time has come', () => {
    const s = s0();
    expect(query.grudges(s, { target: 'anna' })).toEqual([{ holder: 'kol', target: 'anna', why: 'she wrecked his stall', since: 130, comes: 130 + 2 * DAY }]);
    expect(query.grudges(s, { target: 'bela' })).toEqual([]);
    expect(query.due(s, { target: 'anna', at: DAY })).toEqual([]);
    expect(query.due(s, { target: 'anna' }).map((g) => g.holder)).toEqual(['kol']);   // the clock is at day 3
    expect(query.due(s, { target: 'bela' })).toEqual([]);
  });

  it('K10 several grudges at once, each against its own target; one that is over is gone', () => {
    const s = s0([{ type: 'grudge', at: 200, holder: 'kol', target: 'bela', why: 'she laughed' }, { type: 'grudge', at: 300, holder: 'bela', target: 'anna', why: 'an old slight' }]);
    expect(query.grudges(s, { holder: 'kol' }).map((g) => g.target).sort()).toEqual(['anna', 'bela']);
    expect(query.grudges(s, { target: 'anna' }).map((g) => g.holder).sort()).toEqual(['bela', 'kol']);
    const over = s0([{ type: 'grudge', at: 4 * DAY, holder: 'kol', target: 'anna', over: true }]);
    expect(query.grudges(over, { target: 'anna' })).toEqual([]);
    expect(query.grudges(over, { target: 'anna', at: 3 * DAY }).length).toBe(1);
  });

  it('K11 someone told of an event later knows of it from then on', () => {
    const s = s0([{ type: 'learn', at: 3 * DAY + 60, who: ['bela'], event: 'smash' }]);
    const ids = (at?: number) => query.recall(s, { about: ['stall'], viewer: 'bela', at }).map((x) => x.id);
    expect(ids()).toEqual(['smash', 'debt']);
    expect(ids(3 * DAY)).toEqual([]);   // not before she was told
    expect(query.event(s, 'smash')!.knownTo).toEqual(['bela']);
    expect(() => s0([{ type: 'learn', at: 9, who: ['bela'], event: 'nothing' }])).toThrow(/not an earlier event/);
  });

  it('K12 what one knows about another: per pair, the latest holds', () => {
    const s = s0([
      { type: 'knows', at: 150, knower: 'bela', subject: 'anna', about: 'Anna was at the market that morning' },
      { type: 'knows', at: 160, knower: 'kol', subject: 'bela', about: 'Bela owes the Guild' },
      { type: 'knows', at: 400, knower: 'bela', subject: 'anna', about: 'Anna wrecked the stall' },
    ]);
    expect(query.knowledge(s, { knower: 'bela' })).toEqual([{ knower: 'bela', subject: 'anna', about: 'Anna wrecked the stall', since: 400 }]);
    expect(query.knowledge(s, { subject: 'bela' }).map((k) => k.knower)).toEqual(['kol']);
    expect(query.knowledge(s, { knower: 'bela', at: 200 })[0].about).toMatch(/that morning/);
  });
});

// K13: an entry that names what is not there is refused, and the message says which entry
import { it as itK } from 'vitest';
itK('K13 entries are checked against the world', () => {
  const w = createWorld({ predicates: [{ id: 'holder', value_type: 'entity_ref' }, { id: 'members', value_type: 'entity_set' }, { id: 'mood', value_type: 'string', allowed_values: ['calm', 'angry'] }],
    entities: [{ id: 'a', name: 'A', kind: 'person' }, { id: 'box', name: 'Box', kind: 'object' }] });
  const no = (entries: Entry[], re: RegExp) => { let m = ''; try { reduce(w, entries); } catch (e) { m = `${(e as { kind?: string }).kind}: ${(e as Error).message}`; } expect(m).toMatch(re); };
  no([{ type: 'facts', at: 0, changes: [{ entity: 'nobody', predicate: 'holder', set: 'a' }] }], /invalid_input: entry 1 \(facts\): unknown entity "nobody"/);
  no([{ type: 'facts', at: 0, changes: [{ entity: 'box', predicate: 'holder', set: 'ghost' }] }], /box\.holder takes the id of an entity/);
  no([{ type: 'facts', at: 0, changes: [{ entity: 'a', predicate: 'mood', set: 'sad' }] }], /a\.mood takes one of calm, angry/);
  no([{ type: 'facts', at: 0, changes: [{ entity: 'box', predicate: 'holder', add: ['a'] }] }], /add and drop take a list of entity ids/);
  no([{ type: 'time', at: 1 }, { type: 'event', at: 2, title: 'x', actors: ['b'] }], /entry 2 \(event\): unknown entity "b" in actors/);
  no([{ type: 'grudge', at: 0, holder: 'a', target: 'z' }], /a holder and a target that are known/);
  no([{ type: 'entity', at: 0, entity: { id: 'a', name: 'Again' } }], /entity id "a" is used already/);
  // someone an entry brought in is known from then on
  const s = reduce(w, [{ type: 'entity', at: 0, entity: { id: 'b', name: 'B', kind: 'person' } }, { type: 'facts', at: 1, changes: [{ entity: 'box', predicate: 'holder', set: 'b' }, { entity: 'a', predicate: 'members', add: ['b'] }] }]);
  expect(query.fact(s, 'box', 'holder').value).toBe('b');
});
