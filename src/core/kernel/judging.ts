// Judging a confrontation — a contest whose result depends on one side's abilities against the other's — by the
// world's setting graph: what the judge is shown (the people in it with what the ledger says of them now, the part of
// the setting graph they reach, what each knows of the others' abilities, what is fixed), and the check of its ruling
// (every basis is something it was shown; an outcome the given message states stands unless an objective mechanism
// stops it; states, objects changing hands, things that stop, who saw what). Worked out on live games.
// A caller may put the acts of some of the people in a message of its own (someone plays them): `played`.
import type { FactDelta, FactValue, Id, StatusChange, Until, Witnessed } from './types';
import { ABILITY_PARTS } from './types';
import type { World } from './world';
import type { WorldIndex } from './world-query';
import { factAt } from './reducer';
import { normalizeName, valuesEqual } from './values';
import { quoteInText, uniq } from './util';
import { combatNodes, fightNow, heldBy, knowsNode, linksOf, statusesOf, styleOf, walkCombat, type ComingHolder } from './confrontation';

/** One exchange of a ruling as the code accepted it. */
export interface RulingExchange { actor: Id; text: string; basis: { ref: string; quote?: string }[]; unsupported?: boolean }
/** An outcome the message states for the act of someone played, and whether it happens as written:
 *  only an objective mechanism (basis) can stop it. */
export interface StatedOutcome { quote: string; stands: boolean; why: string; basis: { ref: string; quote?: string }[] }
/** What a ruling decided, as the code accepted it. */
export interface RulingCore {
  fighters: Id[];
  exchanges: RulingExchange[];
  statuses: StatusChange[];
  witnessed: Witnessed[];
  over: boolean; overWhy: string; stopAt: string;
  /** People here who joined the confrontation this turn on their own. */
  joined: Id[];
  /** Things at work in it that stopped this turn (destroyed, switched off, carried off). */
  ended?: Id[];
  /** Objects of the world that changed hands this turn: who holds each now (null: nobody). */
  handovers?: { object: Id; to: Id | null }[];
  /** Each outcome the message states, standing or stopped by an objective mechanism. */
  outcomes: StatedOutcome[];
  /** The message's words that stand although the judge ruled against them without an objective mechanism. */
  stands: string[];
  /** Nodes the walk left out for the budget. */
  cut: Id[];
  notes: string[];
  reasoning: string;
  /** The nodes the judge was given, in the walk's order. */
  walked: { node: Id; depth: number; full: boolean; from: Id; label: string | null }[];
}
/** The judge's answer. */
export interface JudgeOut { reasoning?: string; joins?: string[]; [key: string]: unknown; stated_outcomes?: { quote: string; stands: boolean; basis?: { ref: string; quote?: string }[]; why?: string }[]; exchanges: { actor: string; text: string; basis: { ref: string; quote?: string }[]; unsupported?: boolean }[]; statuses: { who: string; text: string; count?: number | null; until?: unknown; node?: string | null; removed?: boolean; replaces?: string | null; quote?: string }[]; witnessed?: { node: string; part?: string | null; who: string[] }[]; stops?: { node: string; how?: string; why?: string }[]; handovers?: { object: string; to: string | null; quote?: string }[]; over: boolean; over_why?: string; stop_at?: string }

/** Something fixed for later that this turn must not bring about (a game that follows a script of events knows such
 *  things): a fact that becomes so only by what onlyBy names. */
export interface FixedOutcome { ref: string; outcome: { entity_id: Id; predicate: Id; op?: 'set' | 'add' | 'remove'; value?: FactValue }; onlyBy: string }
/** The names of the request's and the answer's fields a caller may call otherwise. */
export interface JudgeKeys { message: string; played: string; fixed: string; outcomes: string }
export const JUDGE_KEYS: JudgeKeys = { message: 'message', played: 'acts_given', fixed: 'fixed', outcomes: 'stated_outcomes' };
export interface JudgeSettings { maxDepth: number; fullDepth: number; budgetChars: number }

const items = (v: unknown): unknown[] => (Array.isArray(v) ? v : [v]);
const meets = (d: FactDelta, o: FixedOutcome['outcome']): boolean => {
  if (d.entity_id !== o.entity_id || d.predicate !== o.predicate || d.op !== (o.op || 'set')) return false;
  if (d.op === 'set') return valuesEqual(d.value, o.value as FactValue);
  const got = items(d.value);
  return items(o.value).every((w) => got.some((g) => valuesEqual(g as FactValue, w as FactValue)));
};
/** A model's "until" for a state: lasting, or minutes (anything else: not given). */
export const cleanUntil = (u: unknown): Until | undefined => {
  if (u === 'lasting') return 'lasting';
  if (u && typeof u === 'object' && 'minutes' in u && Number.isFinite(Number((u as { minutes: unknown }).minutes)) && Number((u as { minutes: number }).minutes) > 0) return { minutes: Math.round(Number((u as { minutes: number }).minutes)) };
  return undefined;
};

/** One turn of a confrontation under way, for a judge: what it is shown (input), whether its answer must be asked
 *  again (again: what to add to the input), and its ruling as it holds up. Null: the world has no setting to judge
 *  by, or nothing is under way. */
export function judgeTurn(a: {
  world: World; index: WorldIndex;
  /** Those whose acts the message gives (someone plays them): their name as played, a text that is their source
   *  (cited by ref), what anyone may know of them. */
  played?: Map<Id, { name: string; text: string; public: string; ref: string }>;
  /** Texts the judge may decide by besides the setting graph, each cited by its ref with its words. */
  sources?: { ref: string; text: string }[];
  message: string; statements: string[]; recent: string; timeLabel: string; places: Id[];
  /** The people here not (yet) in it: they may join on their own. */
  present?: Id[];
  fixed?: FixedOutcome[];
  coming?: readonly ComingHolder[];
  when?: (eventId: Id) => { lo: number; hi: number; exact: boolean } | null;
  settings: JudgeSettings;
  keys?: JudgeKeys;
}): { input: Record<string, unknown>; again: (out: JudgeOut) => Record<string, unknown> | null; ruling: (out: JudgeOut, askedAgain: boolean) => RulingCore } | null {
  const L = a.world, index = a.index, K = a.keys || JUDGE_KEYS;
  if (L.combat.none !== null) return null;
  const N = combatNodes(L, index.state);
  const now = fightNow(index.state);
  if (!now.ongoing) return null;
  const fighters = now.participants.filter((id) => index.entityExists(id));
  const pcOf = a.played || new Map<Id, { name: string; text: string; public: string; ref: string }>();
  const bystanders = uniq((a.present || []).filter((id) => index.entityExists(id) && !fighters.includes(id) && !pcOf.has(id))).slice(0, 8);
  if (fighters.length < 1) return null;
  const notes: string[] = [];
  const name = (id: Id) => pcOf.get(id)?.name || index.entityName(id);
  // a link as the analysis reads it: what it is, the node, and what it comes with (an object held, an organization)
  const linkLine = (l: ReturnType<typeof linksOf>[number]) => `${l.label} ${l.node}${l.via && l.via !== l.node ? ` (through ${l.via}, which they ${l.how === 'holds' ? 'hold' : 'belong to'})` : ''}${l.source === 'fill' ? ' (filled in: a guess)' : ''}`;
  const worldNow = (id: Id) => index.entityState(id).facts.filter((f) => L.predicates.get(f.predicate)?.value_type !== 'entity_set').slice(0, 10).map((f) => `${f.predicate}: ${f.display}`.slice(0, 200));
  // the objects of the world someone holds now (the facts): what a ruling may hand over
  const holdsNow = (id: Id) => heldBy(L, index.state, id, a.coming).map((o) => `${o} | ${index.entityName(o)}`);
  const statesNow = (id: Id) => statusesOf(index.state, id).map((s) => `${s.text}${s.count != null ? ` ×${s.count}` : ''}`);
  // what is so of someone here now (the fight's states, what they hold, the world's record): a basis that stops an
  // outcome as a mechanism does ("world:<id>"; live, "the sword is still in his hand" counted as mere judgement)
  const recordText = (ref: string) => { const id = ref.startsWith('world:') ? ref.slice(6) : ''; return fighters.includes(id) || bystanders.includes(id) ? [...statesNow(id), ...holdsNow(id), ...worldNow(id)].join('\n') || null : null; };
  const describe = (id: Id) => (L.entities.get(id)?.static_description || index.state.runtimeEntities.get(id)?.description || '').slice(0, 600);

  // 2. what the fight needs
  // (the people here who may join are walked from too: what they can do is part of the turn)
  // (and the things of the setting at work in it: a device running, an object used)
  const inFight = now.things.map((t) => t.node).filter((x) => N.has(x));
  const starts = uniq([...fighters, ...bystanders, ...a.places, ...inFight]);
  const walk = walkCombat(L, index.state, starts, { ...a.settings, when: a.when });
  const objective = new Set(walkCombat(L, index.state, starts, { ...a.settings, budgetChars: Infinity, objective: true, when: a.when }).nodes.map((w) => w.node.id));
  const sourceText = new Map<string, string>((a.sources || []).map((x) => [x.ref, x.text]));
  // what the story fixes for later: an outcome of a near HARD event about someone here, what they hold, or the very
  // thing at work in the fight (an object of the pack that is that device) happens only by that event. The fight is
  // told so, and it stops an outcome as a mechanism does (live: Alice cut the 能力下降 two days before the raid that
  // destroys it; the ruling had it cut, the reply check refused every reply that showed it, and the turn failed)
  const at = index.state.clock.hi;
  const here = new Set([...fighters, ...bystanders, ...[...fighters, ...bystanders].flatMap((id) => heldBy(L, index.state, id, a.coming))]);
  const isThingHere = (id: Id) => L.entities.get(id)?.kind !== 'person' && linksOf(L, index.state, id).some((l) => inFight.includes(l.node));
  // (of what the caller says is fixed: what is about someone or something here, and is not so already)
  const fixed = (a.fixed || []).filter((f) => {
    const o = f.outcome;
    if (!here.has(o.entity_id) && !(L.entities.has(o.entity_id) && isThingHere(o.entity_id))) return false;
    const cur = factAt(index.state, o.entity_id, o.predicate, { tick: at });
    return !((o.op || 'set') === 'set' && cur.known && cur.value !== undefined && o.value !== undefined && valuesEqual(cur.value, o.value));
  }).map((f) => ({ ref: f.ref, who: f.outcome.entity_id, outcome: f.outcome, onlyBy: f.onlyBy }));
  const fixedRefs = new Set(fixed.map((f) => f.ref));
  const valueText = (v: unknown) => (Array.isArray(v) ? v : [v]).map((x) => (typeof x === 'string' && index.entityExists(x) ? name(x) : typeof x === 'string' ? x : JSON.stringify(x))).join(', ');
  const relations = [];
  for (let i = 0; i < fighters.length; i++) for (let j = i + 1; j < fighters.length; j++) {
    const r = index.relationNow(fighters[i], fighters[j]);
    if (r) relations.push({ people: [fighters[i], fighters[j]], bond: r.bond, views: r.views.map((v) => ({ who: v.who, sees: v.sees })) });
  }
  const knows = fighters.map((who) => ({
    who,
    of: walk.nodes.filter((w) => w.node.kind === 'ability' && !w.from.includes(who)).flatMap((w) => (w.node.parts || [{ part: 'effect' as const, text: '' }]).filter((p) => knowsNode(L, index.state, who, w.node.id, p.part)).map((p) => `${w.node.id}:${p.part}`)),
  }));
  // the words the story uses for them now (称呼: the player's 「金发混混」 is 滨面)
  const called = (id: Id) => { const w = index.namesNow().filter((n) => n.id === id).map((n) => n.words).slice(0, 4); return w.length ? { called: w } : {}; };
  const input = {
    basis: L.combat.basis,
    time: a.timeLabel,
    fighters: fighters.map((id) => ({
      id, name: name(id), ...called(id), ...(pcOf.has(id) ? { [K.played]: true, ...(pcOf.get(id)!.public ? { known_to_all: pcOf.get(id)!.public.slice(0, 600) } : {}) } : {}), description: describe(id),
      states: statesNow(id),
      ...(holdsNow(id).length ? { holds: holdsNow(id) } : {}),
      // what the world says of them now (an arm cut off by the story, a condition): live, a judge that had only the
      // fight's own states had 上条 raise the right arm the story had cut off
      ...(worldNow(id).length ? { world_now: worldNow(id) } : {}),
      ...(pcOf.has(id) ? {} : { style: styleOf(L, index.state, id)?.style || null }),
      linked: linksOf(L, index.state, id).map(linkLine),
    })),
    nodes: walk.nodes.map((w) => ({
      id: w.node.id, kind: w.node.owner === w.node.id ? L.entities.get(w.node.id)?.kind || w.node.kind : w.node.kind, name: w.node.name, ...(w.node.owner && w.node.owner !== w.node.id ? { of: name(w.node.owner) } : {}), ...(w.node.of ? { use_of: w.node.of } : {}), reached: w.viaFrom === w.node.id ? `at work in this fight: ${now.things.find((t) => t.node === w.node.id)?.why || ''}` : w.via,
      ...(w.full ? { text: w.node.text, ...(w.node.parts ? { parts: w.node.parts.map((p) => ({ part: p.part, text: p.text })) } : {}), ...(w.node.who ? { who: w.node.who } : {}) } : { gist: w.node.gist }),
    })),
    sources: [...sourceText].map(([ref, text]) => ({ ref, text: text.slice(0, 3000) })),
    relations, knows,
    ...(fixed.length ? { [K.fixed]: fixed.map((f) => ({ ref: f.ref, who: `${f.who} | ${name(f.who)}`, what: `${f.outcome.predicate}${f.outcome.op === 'add' ? ' gains' : f.outcome.op === 'remove' ? ' loses' : ' becomes'} ${valueText(f.outcome.value)}`, only_by: f.onlyBy })) } : {}),
    present: bystanders.map((id) => ({ id, name: name(id), ...called(id), description: describe(id), style: styleOf(L, index.state, id)?.style || null, linked: linksOf(L, index.state, id).map(linkLine), relations: fighters.map((f) => index.relationNow(id, f)).filter(Boolean).map((r) => r!.bond) })),
    [K.message]: a.message, statements: a.statements, recent: a.recent.slice(-2000),
  };
  // 3. the code's checks: an outcome the message states is stopped only by an objective mechanism (a node the fighters
  // reach without filled-in links; a source's own words). One that is not gets the ruling asked again with it standing.
  // a fighter's 对抗倾向 can be cited for how they act ("style:<id>", with its words); it never stops a stated outcome
  const styleText = (ref: string) => { const id = ref.startsWith('style:') ? ref.slice(6) : ''; const st = fighters.includes(id) || bystanders.includes(id) ? styleOf(L, index.state, id)?.style : null; return st ? [st.start, st.force, st.response, st.limit, st.stop].join(' ') : null; };
  // a part of a node cited as "<node>:<part>" (the way knows lists them) is that node (live: the effect of a jamming
  // device a gang ran was cited so, and left out)
  // a line of someone's links quoted as what is so of them is that node (live: world:hamazura-shiage 「是 level-0」)
  const linkedRef = (b: { ref: string; quote?: string }) => {
    const id = b.ref.startsWith('world:') ? b.ref.slice(6) : '';
    if (!id || !b.quote || recordOk(b) || (!fighters.includes(id) && !bystanders.includes(id))) return b;
    const l = linksOf(L, index.state, id).find((x) => quoteInText(b.quote!, linkLine(x)));
    return l ? { ref: l.node } : b;
  };
  const fixRef = (b: { ref: string; quote?: string }) => { const r = String(b.ref || ''), i = r.lastIndexOf(':'); return i > 0 && N.has(r.slice(0, i)) && (ABILITY_PARTS as readonly string[]).includes(r.slice(i + 1)) ? { ...b, ref: r.slice(0, i) } : linkedRef(b); };
  const recordOk =(b: { ref: string; quote?: string }) => !!b.quote && !!recordText(b.ref) && quoteInText(b.quote, recordText(b.ref)!);
  const basisOk = (b: { ref: string; quote?: string }) => b.ref === 'judgement' || fixedRefs.has(b.ref) || N.has(b.ref) && walk.nodes.some((w) => w.node.id === b.ref) || (sourceText.has(b.ref) && !!b.quote && quoteInText(b.quote, sourceText.get(b.ref)!)) || (!!b.quote && !!styleText(b.ref) && quoteInText(b.quote, styleText(b.ref)!)) || recordOk(b);
  const objectiveOk = (b: { ref: string; quote?: string }) => objective.has(b.ref) || fixedRefs.has(b.ref) || (sourceText.has(b.ref) && !!b.quote && quoteInText(b.quote, sourceText.get(b.ref)!)) || recordOk(b);
  const checkOutcomes = (o: JudgeOut) => {
    const list: StatedOutcome[] = [], unfounded: string[] = [];
    for (const x of (o[K.outcomes] as JudgeOut['stated_outcomes']) || []) {
      const quote = String(x.quote || '').trim();
      if (!quote || !quoteInText(quote, a.message)) { notes.push(`ruling: an outcome of words that are not in the message was left out ("${quote.slice(0, 40)}")`); continue; }
      const basis = (x.basis || []).map(fixRef).filter(basisOk);
      if (!x.stands && !basis.some(objectiveOk)) { unfounded.push(quote); continue; }
      list.push({ quote, stands: !!x.stands, why: String(x.why || '').slice(0, 300), basis: x.stands ? [] : basis });
    }
    return { list, unfounded };
  };
  // a thing at work that what is fixed keeps (it, or the object of the pack that is it) is not destroyed in the fight:
  // a stop that destroys it, or does not say how, is ruled again (live: told 能力下降 is destroyed only by the raid,
  // the ruling still had Alice cut it open)
  const keptNodes = new Set(fixed.filter((f) => L.entities.get(f.who)?.kind !== 'person').flatMap((f) => [f.who, ...linksOf(L, index.state, f.who).map((l) => l.node)]).filter((n) => inFight.includes(n)));
  const destroys = (o: JudgeOut) => uniq((o.stops || []).filter((x) => keptNodes.has(x.node) && !['switched_off', 'carried_off', 'out_of_reach'].includes(String(x.how))).map((x) => x.node));
  const checkedOf = new WeakMap<JudgeOut, ReturnType<typeof checkOutcomes>>();
  const check = (o: JudgeOut) => { let c = checkedOf.get(o); if (!c) { c = checkOutcomes(o); checkedOf.set(o, c); } return c; };
  const stands: string[] = [];
  const again = (out: JudgeOut): Record<string, unknown> | null => {
    const checked = check(out), broken = destroys(out);
    if (!checked.unfounded.length && !broken.length) return null;
    if (checked.unfounded.length) notes.push(`ruling: stopped without an objective mechanism, so they stand: ${checked.unfounded.map((q) => `"${q}"`).join(', ')} (ruled again)`);
    if (broken.length) notes.push(`ruling: destroys ${broken.map((n) => `"${N.get(n)?.name || n}"`).join(', ')}, which only a later event of the story does (ruled again)`);
    return { ...(checked.unfounded.length ? { outcomes_that_stand: checked.unfounded } : {}), ...(broken.length ? { not_destroyed: broken.map((n) => `${n} | ${N.get(n)?.name || n}`) } : {}) };
  };
  const ruling = (out: JudgeOut, askedAgain: boolean): RulingCore => {
  const checked = check(out);
  if (askedAgain) {
    if (destroys(out).length) notes.push(`ruling: still destroys ${destroys(out).map((n) => `"${N.get(n)?.name || n}"`).join(', ')} (kept as stopped)`);
    // what still does not hold stands in any case
    for (const q of checked.unfounded) { stands.push(q); checked.list.push({ quote: q, stands: true, why: 'no objective mechanism stops it', basis: [] }); }
  }
  const outcomes = checked.list;
  const bystander = (x: unknown) => (bystanders.includes(String(x)) ? String(x) : (() => { const id = index.whoOne(x); return id && bystanders.includes(id) ? id : null; })());
  // someone present the ruling has act in the fight has joined it, said or not (live: the grudge holder's Level 3
  // friend attacked the player and his exchange was dropped as "not a fighter")
  const joined = uniq([...(out.joins || []), ...(out.exchanges || []).map((x) => x.actor)].map(bystander).filter((x): x is Id => !!x));
  fighters.push(...joined);
  const exchanges: RulingExchange[] = [];
  for (const x of out.exchanges || []) {
    const actor = fighters.includes(x.actor) ? x.actor : (() => { const id = index.whoOne(x.actor); return id && fighters.includes(id) ? id : null; })();
    if (!actor || !String(x.text || '').trim()) { notes.push(`ruling: an exchange of "${x.actor}" left out (not a fighter)`); continue; }
    const basis = (x.basis || []).map(fixRef).filter((b) => { const ok = basisOk(b); if (!ok) notes.push(`ruling: basis "${b.ref}" is not in what the fight was given (left out)`); return ok; });
    exchanges.push({ actor, text: String(x.text).trim().slice(0, 800), basis: basis.length ? basis : [{ ref: 'judgement' }], ...(x.unsupported || !basis.length || basis.every((b) => b.ref === 'judgement') ? { unsupported: true } : {}) });
  }
  const statuses: StatusChange[] = [];
  for (const s of out.statuses || []) {
    const who = fighters.includes(s.who) ? s.who : (() => { const id = index.whoOne(s.who); return id && fighters.includes(id) ? id : null; })();
    const text = String(s.text || '').trim().slice(0, 120);
    if (!who || !text) { notes.push(`ruling: a state of "${s.who}" left out (not a fighter)`); continue; }
    const count = typeof s.count === 'number' && Number.isFinite(s.count) ? Math.max(0, Math.round(s.count)) : null;
    let node = s.node && N.has(s.node) ? s.node : null;
    // (live: a wound from a teleported dart named the thrower's ability, and linked it to the one hit)
    if (node && N.get(node)!.kind === 'ability' && !linksOf(L, index.state, who).some((l) => l.node === node) && fighters.some((f) => f !== who && linksOf(L, index.state, f).some((l) => l.node === node))) {
      notes.push(`ruling: the state "${text}" of ${name(who)} names ${N.get(node)!.name}, another fighter's ability (not linked)`);
      node = null;
    }
    // as long as a thing at work in the fight goes on (a headache from a jamming noise): lasting until it stops
    const w = s.until && typeof s.until === 'object' && 'while' in s.until ? String((s.until as { while: unknown }).while) : null;
    if (w && !inFight.includes(w)) notes.push(`ruling: the state "${text}" of ${name(who)} lasts while "${w}", not a thing at work in the fight (lasting)`);
    const until = w ? 'lasting' : cleanUntil(s.until);
    // the state it takes the place of ends (one of theirs now, by its text)
    const old = s.replaces && !s.removed ? statusesOf(index.state, who).find((x) => normalizeName(x.text) === normalizeName(String(s.replaces)) && normalizeName(x.text) !== normalizeName(text)) : undefined;
    if (old) statuses.push({ entity: who, text: old.text, removed: true, source: 'play' });
    else if (s.replaces && !s.removed) notes.push(`ruling: the state "${text}" of ${name(who)} replaces "${String(s.replaces).slice(0, 60)}", which they do not have (kept both)`);
    statuses.push({ entity: who, text, ...(count !== null ? { count } : {}), ...(until ? { until } : {}), ...(w && inFight.includes(w) ? { while: w } : {}), ...(node ? { node } : {}), ...(s.removed ? { removed: true } : {}), source: 'play' });
  }
  const ended: Id[] = [];
  // an object changes hands: one a fighter or someone here holds, to a fighter, someone here or nobody
  const handovers: NonNullable<RulingCore['handovers']> = [];
  const heldHere = new Set([...fighters, ...bystanders].flatMap((id) => heldBy(L, index.state, id, a.coming)));
  for (const x of out.handovers || []) {
    // an object or a person by id, "id | name" or name (live, the gun was handed over as 「女式手枪」 and left out)
    const among = (v: string, ids: Iterable<Id>) => { const s = new Set(ids), w = v.split('|')[0].trim(); if (s.has(w)) return w; const hit = index.whoIs(v.split('|').pop()!.trim()).filter((id) => s.has(id)); return hit.length === 1 ? hit[0] : w; };
    const obj = among(String(x.object || ''), heldHere), to = x.to ? among(String(x.to), [...fighters, ...bystanders]) : null;
    if (!heldHere.has(obj)) { notes.push(`ruling: "${obj}" changes hands, but nobody here holds it (left out)`); continue; }
    if (to && !fighters.includes(to) && !bystanders.includes(to)) { notes.push(`ruling: "${obj}" goes to "${to}", who is not here (left out)`); continue; }
    const d: FactDelta = to ? { op: 'set', entity_id: obj, predicate: 'holder', value: to } : { op: 'unset', entity_id: obj, predicate: 'holder' };
    const by = fixed.find((f) => meets(d, f.outcome));
    if (by) { notes.push(`ruling: "${obj}" goes to "${to}", which only "${by.onlyBy}" brings about (left out)`); continue; }
    if (!handovers.some((h) => h.object === obj)) handovers.push({ object: obj, to });
  }
  for (const x of out.stops || []) {
    if (!inFight.includes(x.node)) { notes.push(`ruling: "${x.node}" stops, but it is not a thing at work in the fight (left out)`); continue; }
    if (!ended.includes(x.node)) ended.push(x.node);
  }
  const witnessed: Witnessed[] = [];
  for (const w of out.witnessed || []) {
    if (!N.has(w.node)) continue;
    const who = (w.who || []).filter((x) => fighters.includes(x) || index.entityExists(x));
    if (who.length) witnessed.push({ node: w.node, ...(w.part && (ABILITY_PARTS as readonly string[]).includes(w.part) ? { part: w.part as Witnessed['part'] } : {}), who });
  }
  return { fighters, joined, ...(ended.length ? { ended } : {}), ...(handovers.length ? { handovers } : {}), exchanges, statuses, witnessed, over: !!out.over, overWhy: String(out.over_why || '').slice(0, 300), stopAt: String(out.stop_at || '').slice(0, 300), outcomes, stands, cut: walk.cut, notes,
    reasoning: String(out.reasoning || '').trim().slice(0, 1500), walked: walk.nodes.map((w) => ({ node: w.node.id, depth: w.depth, full: w.full, from: w.viaFrom, label: w.viaLabel })) };
  };
  return { input, again, ruling };
}
