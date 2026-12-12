// How a text changes what two people are to each other, as a model that read it reports it: the rule the model is
// given and the check of its answer. One implementation for every step that reads a text (the kernel's read, a
// session's review of a reply); each caller names its own inputs in the rule and says what counts as evidence.
import type { AddressChange, Id } from './types';
import type { WorldIndex } from './world-query';
import { cleanForms, cleanViews } from './address';
import { normalizeName } from './values';

/** A relation change as a model writes it (the shape of RELATIONS_SHAPE). */
export interface RelationRead {
  people: string[]; bond?: string; views?: { who: string; sees?: string }[];
  address?: { by: string; to?: string; term: string; use: string; when?: string; quote?: string }[];
  together?: string; ended?: boolean; quote?: string;
}
export const RELATIONS_SHAPE = '"relations":[{"people":["",""],"bond":"","views":[{"who":"","sees":""}],"address":[{"by":"","to":"","term":"","use":"usually","when":"","quote":""}],"together":"","ended":false,"quote":""}]';

/** The rule (worked out on live games: every clause is there for a case that went wrong). A caller names its own
 *  inputs and adds its own clauses: this / the (what is read: "this reply" / "the reply"), also (a second text that
 *  counts, in brackets), who (a clause on whom it covers), now / table / lines / forms (where the relations as they
 *  stand and the forms of address in use are shown), ids (how a person is referred to), from / quoteFrom (where a
 *  quote is taken from), mine / mineForms (clauses on a side the model must not assume things for). */
export interface RelationsRuleWords { this: string; the: string; also: string; who: string; now: string; table: string; lines: string; forms: string; ids: string; from: string; quoteFrom: string; mine: string; mineForms: string }
export function relationsRule(o: RelationsRuleWords): string {
  return `relations: how ${o.this}${o.also} begins, changes or ends a relationship between two people who matter in the story${o.who}compared with ${o.now}: a meeting that matters beyond the moment (an introduction with a reason to meet again), becoming friends, allies, rivals or enemies, falling in love, dating, a falling-out, a debt or favor owed, trust won or broken, a family tie revealed, a form of address taken up or given up (a nickname offered and then used, starting to call the other by the given name, a cold surname after a falling-out — a change of its own, even in a light exchange and when nothing else between them changes), a change in how one of them treats the other (also one ${o.the} shows as already so where ${o.table} says otherwise: "姐姐给御坂买了冰淇淋" from a sister ${o.table} calls distant), one of them dying (ended: true) or the tie broken off for good (ended: true). people: the two, ${o.ids}. The change is merged into the relationship as ${o.table} has it: a part you give replaces that part, a part you leave out stays as it is — so give anew every part this change makes untrue (a falling-out: each side's regard, how they are together, and each form of address that no longer fits — a pet name dropped, a cold surname or an insult in its place; growing close: the new name they use), and for two with no line there, every side ${o.the} shows. bond: what they are to each other now, one short phrase in the story's language, the whole of it, not only the change ("同班同学，刚和好的朋友"); "" when it does not change (only for two with a line in ${o.lines}); never forms of address — they go in address. views: each side that changes — who (one of the two), sees (how they regard and treat the other now, one sentence; "" when unchanged)${o.mine}. address: each form of address between the two that changes, as ${o.forms} has them: a new form, one used otherwise now, or one no longer used — by: the one who uses it, to: the one called so (the other of the two); a form is the speaker's own: "爱丽丝 starts calling 美琴 「电电」" is by 爱丽丝 to 美琴, also where 美琴 puts up with the name, objects to it or repeats it; term: the form itself as the text has it, nothing else; use: always (the only form by uses for to now), usually, sometimes (with when: in what situation) or dropped (no longer used); quote: verbatim, the words where by calls or names to so (or stops), with the term in it${o.from}; [] when none changes; never the other's plain full name; a form only when ${o.the} makes it how by addresses to from now on — someone starts calling them so, a nickname is given — not a form used once, and never a form that is another person's for that one (姐姐大人 is 白井黑子's for 御坂美琴: someone else using it is a mistake of ${o.the}, not a change)${o.mineForms}. together: how the two are when together now, when that changes ("" when unchanged). Not: small talk (a form of address someone takes up is not small talk), a passing stranger, a mood of the moment, what ${o.table} already says. quote: verbatim from ${o.quoteFrom}. Nothing changed: empty list.`;
}
/** The rule as a step that reads a text by itself words it (the kernel's read). */
export const READ_RELATIONS_WORDS: RelationsRuleWords = {"ids": "each by id from entities or new_entities ref (a person met in this text who matters gets a new_entities entry)", "this": "this text", "also": "", "who": ", ", "now": "relations_now", "lines": "relations_now", "mine": "", "forms": "relations_now", "from": " — from the text", "mineForms": "", "quoteFrom": "the text", "table": "relations_now", "the": "the text"};

export interface RelationChangeRead { people: [Id, Id]; bond: string; views: { who: Id; address?: AddressChange[]; sees: string }[]; together?: string; ended?: true; quote: string }
export interface RelatingCtx {
  index: WorldIndex;
  /** Whom words of the answer mean (an id, a ref of this answer, a name as written), or null. */
  ref: (x: string) => Id | null;
  isPerson: (id: Id) => boolean;
  name: (id: Id) => string;
  /** Whether a change's quote is borne out by what was read. */
  evidence: (quote?: string | null) => boolean;
  /** Why a form of address is not borne out (its quote is not where this caller needs it), or null when it is. */
  notShown: (f: { by: Id; to: Id; term: string; use: string; quote: string }) => string | null;
  /** A form its user is known to have said in their own words stands even when the other side has the same term. */
  own?: (f: { by: Id; term: string }) => boolean;
  /** Someone the answer names who is not known yet, with what they are to the other: bring them in (their id), or
   *  null to leave the change out. */
  introduce?: (name: string, bond: string) => Id | null;
  warn: (m: string) => void;
}

/** The relation changes of an answer that hold up: two known people, evidence in the text, each form of address on
 *  the side of the one who uses it (a form is someone's own: the same term the other way round — in this answer, or
 *  as the other's form in the relation as it is — is a side misread), a bond that writes out no form of address. */
export function relationChanges(list: RelationRead[] | undefined, c: RelatingCtx): RelationChangeRead[] {
  const out: RelationChangeRead[] = [];
  const key = (t: string) => normalizeName(t);
  const formsShown = (given: unknown, people: [Id, Id], label: string) => {
    const now = c.index.relationNow(people[0], people[1]);
    const all = cleanForms(given, people, c.ref);
    const kept: typeof all = [];
    for (const f of all) {
      const where = `relation "${label}": form of address 「${f.term}」 (${c.name(f.by)} → ${c.name(f.to)}, ${f.use})`;
      if (f.use !== 'dropped' && !key(f.quote).includes(key(f.term))) { c.warn(`${where} ignored: its quote does not have the term`); continue; }
      const why = c.notShown(f);
      if (why) { c.warn(`${where} ignored: ${why}`); continue; }
      const otherWay = f.use !== 'dropped' && (all.some((x) => x !== f && x.by === f.to && x.use !== 'dropped' && key(x.term) === key(f.term))
        || !!now?.views.find((v) => v.who === f.to)?.address?.some((a) => key(a.term) === key(f.term)));
      if (otherWay && !c.own?.(f)) { c.warn(`${where} ignored: 「${f.term}」 is ${c.name(f.to)}'s for ${c.name(f.by)} — a form belongs to the one who uses it`); continue; }
      kept.push(f);
    }
    return kept;
  };
  for (const r of list || []) {
    let bond = String(r.bond || '').trim().slice(0, 400);
    const label = (r.people || []).join(' / ');
    if ((r.people || []).length !== 2) continue;
    if (!c.evidence(r.quote)) { c.warn(`relation "${label}" ignored: evidence not found in text`); continue; }
    // someone who now has a relation that matters becomes a person of the story
    const ids = r.people.map((x) => {
      const id = c.ref(String(x || '').trim());
      // (someone new is introduced only with what they are to the other)
      if (id || !bond || !String(x || '').trim() || /^rt[.]|^[a-z][a-z0-9_.-]*$/.test(String(x).trim())) return id;
      return c.introduce?.(String(x).trim(), bond) ?? null;
    });
    if (!ids[0] || !ids[1] || ids[0] === ids[1] || !ids.every((id) => c.isPerson(id!))) { c.warn(`relation "${label}" ignored: not two known people`); continue; }
    const people = ids as [Id, Id];
    // what they are to each other is given anew when it changes; a change of another part only (a nickname taken up)
    // keeps the bond the relation has. Two with no relation yet need it.
    if (!bond && !c.index.relationNow(people[0], people[1])) { c.warn(`relation "${label}" ignored: two with no relation yet need what they are to each other (bond)`); continue; }
    const forms = formsShown(r.address, people, label);
    // A bond never carries forms of address (live, twice, though the model is told so: 「刚互定「小黑」「小光」的称呼」):
    // a new bond that writes out a form of this change in quotation marks keeps the bond the relation has (two with
    // no relation yet keep theirs: they need one).
    const quotes = ['「」', '『』', '“”', '""', '‘’', "''"];
    if (bond && c.index.relationNow(people[0], people[1]) && forms.some((f) => quotes.some((q) => bond.includes(q[0] + f.term + q[1])))) {
      c.warn(`relation "${label}": bond 「${bond}」 not taken: it writes out a form of address, which goes in address; the bond stays as it was`);
      bond = '';
    }
    // (a side whose forms of address alone change gives those only: merged into the relation, the rest stays)
    const views = people.map((who) => {
      const v = cleanViews(r.views, people, c.ref).find((x) => x.who === who);
      const address = forms.filter((f) => f.by === who).map((f) => ({ term: f.term, use: f.use, ...(f.when ? { when: f.when } : {}) }));
      return { who, ...(address.length ? { address } : {}), sees: v?.sees || '' };
    }).filter((v) => v.sees || v.address?.length);
    const together = String(r.together || '').trim().slice(0, 400);
    if (!bond && !views.length && !together && !r.ended) continue;
    out.push({ people, bond, views, ...(together ? { together } : {}), ...(r.ended ? { ended: true as const } : {}), quote: String(r.quote).slice(0, 300) });
  }
  return out;
}
