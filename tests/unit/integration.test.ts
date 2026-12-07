// NI: narrative integration — the world reacts to the player character (requirements doc + the user's decisions).
// The Persona becomes a checked profile (P0: the HARD planner gets it too); the integrate task suggests contacts;
// the player's decisions and the contacts that reached them are replayable records; one policy filters every way in.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeEngine, tick, at, occ, legacyCampaign } from './fake';
import { ROOT } from './helpers';
import { engagementView, isBinding, engagementRecord } from '../../src/core/runtime/integration';
import { PROMPTS, gmRulesFor, GM_INTEGRATION_RULES } from '../../src/core/runtime/prompts';
import { DEFAULT_PLAYER_VOICE, voiceRule, LIVELY, REACT_NOT_DECIDE, ANSWER_IN_SCENE, voiceTurnNote } from '../../src/core/runtime/voice';
import { ENGINE_RELEASE } from '../../src/core/runtime/types';
import { aspectReader } from '../../src/core/domain/aspects';

// the player character's 常态 is on their entity, read like anyone's
const NATURE = aspectReader(['nature'] as const);
const playerNature = (x: ReturnType<typeof makeEngine>) => NATURE(x.engine.current!.index, x.engine.playerProfile()!.profile.playerId).nature?.version;

const demo = readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');
type X = ReturnType<typeof makeEngine>;

const VERA = { name: 'Vera', description: 'Vera runs the Grey Lantern, a secret smuggling ring at the harbor, from her tea house. Mira owes her a debt.' };
const PROFILE = {
  player: { name: 'Vera', aliases: [], summary: 'Leader of the Grey Lantern, a secret smuggling ring at the harbor.', public_identity: 'owner of a dockside tea house' },
  affiliations: [{ name: 'Grey Lantern', existing_id: null, kind: 'organization', role: 'leader', status: 'member', secrecy: 'secret', description: 'a smuggling ring' }],
  places: [{ name: 'Lantern Tea House', existing_id: null, use: 'front and base' }],
  resources: ['twelve members', 'a fast boat'], goals: ['keep the ring alive'],
  relationships: [
    { name: 'Mira', existing_id: 'mira', relation: 'owes Vera a debt', basis: 'persona_stated' },
    { name: 'Mira', existing_id: 'mira', relation: 'Vera\'s handler', basis: 'implied' },
  ],
  knowers: [
    { who: 'members of the Grey Lantern', existing_id: null, level: 'identity', about: 'their leader', basis: 'implied' },
    { who: 'the Council', existing_id: 'council', level: 'exists', about: 'a smuggling ring works the harbor', basis: 'implied' },
    { who: 'Mira', existing_id: 'mira', level: 'identity', about: 'Vera runs the ring', basis: 'implied' },
    { who: 'rival smugglers', existing_id: null, level: 'secrets', about: 'the boat route', basis: 'implied' },
  ],
  uncertain: [],
};
const OPP = (over: any = {}) => ({ ref: 'o1', target_event_id: 'medic-ambush', scope_kind: 'event', scope_ref: 'medic-ambush', kind: 'request', direct_impact: false, actors: ['council'], motivation: 'needs a discreet boat to move Mira out of the harbor', knowledge: 'knows a smuggling ring exists through its medicine purchases', contact: 'a Council clerk leaves a sealed note at the tea house', establishes: ['a clerk named Oda'], earliest: null, latest: null, priority: 1, basis_refs: [], ...over });

async function setup(opts: { persona?: { name: string; description: string }; start?: number; pack?: string; integrate?: any; profile?: any } = {}) {
  const x = makeEngine();
  const persona = { ...(opts.persona || VERA) };
  (x.host as any).persona = () => persona;
  (x as any).persona = persona;
  x.model.on('profile', null, opts.profile || PROFILE);
  if (opts.integrate !== undefined) x.model.on('integrate', null, opts.integrate);
  await x.engine.bind(opts.pack || demo, { startTick: opts.start ?? tick(1, 9, 30), mode: 'new' });
  await x.engine.reconcile('test');
  return x;
}
async function turn(x: X, user: string, draft: string, evalPatch: any = {}, extract?: any) {
  x.host.addUser(user);
  if (extract) x.model.on('extract_user', (i) => String(i.message).includes(user.slice(0, 12)), extract, true);
  x.model.draft(draft);
  x.model.on('evaluate', (i) => String(i.candidate).includes(draft.slice(-6)), evalPatch);
  return x.engine.runOperation('normal');
}
const st = (x: X) => x.engine.current!.replay.state;
const lastCtx = (x: X) => String(x.model.tasks('draft').slice(-1)[0].input.engineContext);
const decline = (quote: string, scope_kind = 'event', scope_ref = 'medic-ambush', stance = 'declined') => ({ statements: [{ kind: 'engagement', quote, summary: `${stance} ${scope_ref}`, entities: [], facts: [], event_id: null, time: null, ambiguous: false, stance, scope_kind, scope_ref, scope_label: null, until: null }], references: [], scene_entities: [] });
const contact = (quote: string, over: any = {}) => ({ quote, actors: ['council'], kind: 'request', scope_kind: 'event', scope_ref: 'medic-ambush', scope_label: '', opportunity_id: null, ...over });

describe('player presence (Persona -> profile)', () => {
  it('NI-07 the Persona becomes a profile and a persona_seed: original organizations/places get stable runtime ids; the pack is untouched', async () => {
    const x = await setup();
    await turn(x, 'I open the tea house.', 'Steam rises from the kettles. [P1]');
    const prof = x.engine.playerProfile()!;
    expect(prof.rev).toBe(1);
    expect(prof.afterMessageId).toBeNull();
    expect(prof.profile.playerId).toMatch(/^rt\.player\./);
    expect(prof.profile.affiliations[0]).toMatchObject({ name: 'Grey Lantern', role: 'leader', secrecy: 'secret' });
    expect(prof.profile.affiliations[0].entityId).toMatch(/^rt\.org\./);
    expect(prof.profile.places[0].entityId).toMatch(/^rt\.place\./);
    // in the world: the player and their organization exist as entities (no story event was invented)
    expect(st(x).runtimeEntities.has(prof.profile.playerId)).toBe(true);
    expect(st(x).runtimeEntities.has(prof.profile.affiliations[0].entityId)).toBe(true);
    expect(st(x).records.filter((r) => r.kind === 'persona_seed')).toHaveLength(1);
    expect([...st(x).occurrences.values()].some((o) => /Grey Lantern/.test(o.title))).toBe(false);
    expect(x.engine.pack().pack.entities.some((e) => /Lantern/.test(e.name))).toBe(false);
    // the Persona is read once; later turns reuse the profile
    await turn(x, 'I pour tea.', 'A quiet morning. [P2]');
    expect(x.model.tasks('profile')).toHaveLength(1);
  });

  it('NI-03c the handler the Persona states knows who the player is, even when the model calls it implied; secrets need the Persona to give them', async () => {
    const x = await setup({
      persona: { name: 'Vera', description: 'Vera runs the Grey Lantern. Chain: Grey Lantern -> Mira. 联络人: Mira.' },
      profile: { ...PROFILE, relationships: [{ name: 'Mira', existing_id: 'mira', relation: '联络人，隶属链上的上级', basis: 'persona_stated' }], knowers: [{ who: 'Mira', existing_id: 'mira', level: 'secrets', about: 'everything about Vera', basis: 'implied' }] },
    });
    await turn(x, 'I open the tea house.', 'Steam rises. [K3]');
    const p = x.engine.playerProfile()!.profile;
    expect(p.knowers.map((k) => `${k.who}:${k.level}`)).toEqual(['Mira:identity']);
    expect(p.notes.join(' ')).not.toMatch(/dropped implied knower Mira/);
  });

  it('NI-03/user decision 1: implied knowers stay groups/roles at their level; a known character is never made a superior or knower on a guess', async () => {
    const x = await setup();
    await turn(x, 'I open the tea house.', 'Steam rises. [K1]');
    const p = x.engine.playerProfile()!.profile;
    // stated: kept; implied handler role for a known character: dropped
    expect(p.relationships.map((r) => `${r.name}:${r.basis}`)).toEqual(['Mira:persona_stated']);
    // implied knowers: groups and organizations stay; a known person is dropped; implied "secrets" becomes identity level
    expect(p.knowers.map((k) => `${k.who}:${k.level}`)).toEqual(['members of the Grey Lantern:identity', 'the Council:exists', 'rival smugglers:identity']);
    expect(p.notes.join(' ')).toMatch(/dropped implied relationship with Mira/);
    expect(p.notes.join(' ')).toMatch(/dropped implied knower Mira/);
    // the GM is told who knows what at which level
    const ctx = lastCtx(x);
    expect(ctx).toMatch(/PLAYER IN THIS WORLD[\s\S]*Vera \[rt\.player\.[^\]]+\] \(the player character\)/);
    expect(ctx).toMatch(/who knows: the Council knows the organization exists [(]not that the player is in it[)] — a smuggling ring/);
    expect(ctx).toMatch(/the public identity is what anyone may know — famous things \(a rank or title, a known ability, a reputation\) even strangers, personal details only people who would plausibly know them; beyond it, people know about the player only as listed/);
    // not marked secret = public; secret by nature (a hidden organization) stays secret
    expect(PROMPTS.profile).toMatch(/public_identity: everything about the player that is public\. Public by default is whatever the Persona does not mark as secret[^]*their skills or powers if they have any[^]*Secret even when not marked is what is secret by nature in this world: membership in a hidden organization/);
  });

  it('NI-08 what the engine read is visible: the standard Persona only, with its size', async () => {
    const x = await setup();
    await turn(x, 'I open the tea house.', 'Steam rises. [K2]');
    const v = x.engine.integrationView(false)!;
    expect(v.profile).toMatchObject({ name: 'Vera', source: 'standard_persona', chars: VERA.description.length });
    expect(x.model.tasks('profile')[0].input.persona).toEqual(VERA);
  });

  it('NI-34 a changed Persona is reported, applies only from where the player updates it, and older messages keep their identity', async () => {
    const x = await setup();
    await turn(x, 'I open the tea house.', 'Steam rises. [V1]');
    (x as any).persona.description = 'Vera is a retired courier with no ring any more.';
    expect(x.engine.personaChanged()).toBe(true);
    await turn(x, 'I sweep the floor.', 'Dust motes. [V2]');
    expect(x.engine.notices.some((n) => /和本局的玩家（"[^"]*"）不同/.test(n.text))).toBe(true);
    expect(x.engine.playerProfile()!.rev).toBe(1); // nothing changes until the player chooses
    await x.engine.updateIdentity();
    expect(x.engine.playerProfile()!.rev).toBe(2);
    expect(x.engine.personaChanged()).toBe(false);
    // the first user message is re-read after an edit: with the identity it was written with (revision 1)
    x.host.edit(1, 'I open the tea house early.');
    x.engine.sourceChanged('edit');
    await x.engine.reconcile('edit');
    const reread = x.model.tasks('extract_user').filter((t: any) => String(t.input.message).includes('early')).slice(-1)[0];
    expect(reread.input.persona.description).toBe(VERA.description);
  });
});

describe('P0: the HARD planner knows the player', () => {
  it('NI-00 the plan request carries the player context (identity, organization, knowers, decisions), not just a name', async () => {
    const x = await setup();
    await turn(x, 'I open the tea house.', 'Steam rises. [H1]');
    const plan = x.model.tasks('plan').slice(-1)[0].input;
    expect(plan.player.name).toBe('Vera');
    expect(plan.player.who).toMatch(/Grey Lantern/);
    expect(plan.player.affiliations[0].name).toBe('Grey Lantern');
    expect(plan.player.knowers.length).toBe(3);
    expect(plan.player_interests).toEqual([]); // 关注 contacts come from the integrate task now
    expect(x.engine.activePlan()!.playerContextHash).toBeTruthy();
  });

  it('NI-00 a new decision or identity makes the old plan stale (replanned with the new context)', async () => {
    const x = await setup();
    await turn(x, 'I open the tea house.', 'Steam rises. [H2]');
    const before = x.model.tasks('plan').length;
    await turn(x, 'I pour tea for myself.', 'Quiet. [H3]');
    expect(x.model.tasks('plan').length).toBe(before); // nothing about the player changed: plan reused
    await turn(x, 'I stay out of the Council business.', 'The note stays sealed. [H4]', {}, decline('I stay out of the Council business'));
    expect(x.model.tasks('plan').length).toBe(before + 1);
    expect(x.model.tasks('plan').slice(-1)[0].input.player.decisions.join(' ')).toMatch(/declined: Ambush of Mira/);
  });

  it('NI-00 a campaign bound before integration still gives the planner the Persona text, not only the name', async () => {
    const x = makeEngine();
    await x.engine.bind(demo, { startTick: tick(1, 9, 30), mode: 'new' });
    legacyCampaign(x);
    await x.engine.reconcile('t');
    await turn(x, 'I look around.', 'Gulls. [H5]');
    expect(x.model.tasks('plan').slice(-1)[0].input.player).toEqual({ name: 'Traveler', persona: 'a wandering cartographer' });
    expect(x.model.tasks('profile')).toHaveLength(0);
  });
});

describe('the world reaches the player', () => {
  it('NI-01 without naming any event, a player with an organization gets a world reaction the GM may use; it is not history', async () => {
    const x = await setup({ integrate: { assessments: [{ target: 'medic-ambush', classification: 'opportunity', reason: 'the Council needs a boat' }], opportunities: [OPP()] } });
    await turn(x, 'I drink tea in the back room.', 'Rain on the windows. [W1]');
    const inp = x.model.tasks('integrate')[0].input;
    expect(inp.player.affiliations[0].name).toBe('Grey Lantern');
    expect(inp.candidate_events.map((c: any) => c.id)).toContain('medic-ambush');
    const ctx = lastCtx(x);
    expect(ctx).toMatch(/WORLD REACTION \(optional for this reply — NOT history[\s\S]*The Council: a Council clerk leaves a sealed note at the tea house/);
    expect(st(x).contacts).toHaveLength(0); // offered is not delivered
    expect([...st(x).occurrences.values()].some((o) => /note/.test(o.account))).toBe(false);
  });

  it('NI-02 the analysis runs with no pending HARD event at all', async () => {
    const p = JSON.parse(demo);
    for (const e of p.events) if (e.classification === 'HARD') { e.classification = 'SOFT'; e.required_description = null; }
    const x = await setup({ pack: JSON.stringify(p), integrate: { assessments: [], opportunities: [OPP()] } });
    await turn(x, 'I drink tea.', 'Rain. [W2]');
    expect(x.model.tasks('plan')).toHaveLength(0);
    expect(x.model.tasks('integrate')).toHaveLength(1);
    expect(lastCtx(x)).toMatch(/WORLD REACTION [(]optional/);
  });

  it('NI-27/NI-25 a contact the reply delivers is recorded with its evidence; an invitation is not acceptance', async () => {
    const x = await setup({ integrate: { assessments: [], opportunities: [OPP()] } });
    const oppId = () => x.engine.campaign()!.integrationCache!.opportunities[0].id;
    await turn(x, 'I drink tea.', 'A clerk slips a sealed note under the door. [W3]', { contacts: [contact('A clerk slips a sealed note under the door', { opportunity_id: 'x' })] });
    expect(st(x).contacts).toHaveLength(1);
    expect(st(x).contacts[0]).toMatchObject({ scopeKind: 'event', scopeRef: 'medic-ambush', contactKind: 'request', actors: ['council'] });
    expect(st(x).contacts[0].opportunityId).toBeNull(); // the reviewer named a wrong suggestion id
    expect(st(x).engagements).toHaveLength(0);
    // the next turn: the same thing is not offered again while unanswered
    await turn(x, 'I read a book.', 'Pages turn. [W4]');
    expect(lastCtx(x)).not.toMatch(/WORLD REACTION [(]optional/);
    expect(lastCtx(x)).toMatch(/already offered, not answered: Ambush of Mira/);
    void oppId;
  });

  it('NI-27b going along with a contact by the player\'s own act answers it — and later contacts about the same thing', async () => {
    const x = await setup({ integrate: { assessments: [], opportunities: [OPP()] } });
    await turn(x, 'I drink tea.', 'A clerk slips a sealed note under the door. [K1]', { contacts: [contact('A clerk slips a sealed note under the door', { kind: 'information' })] });
    const first = st(x).contacts[0].recordId;
    const accept = { statements: [{ kind: 'engagement', quote: 'I go to the Council office as the note says', summary: 'goes', entities: [], facts: [], event_id: null, time: null, ambiguous: false, stance: 'accepted', scope_kind: 'contact', scope_ref: first, scope_label: null, until: null }], references: [], scene_entities: [] };
    await turn(x, 'I go to the Council office as the note says.', 'The clerk says: come alone tonight. [K2]', { contacts: [contact('come alone tonight')] }, accept);
    await turn(x, 'I nod.', 'The clerk leaves. [K3]');
    expect(lastCtx(x)).not.toMatch(/already offered, not answered: Ambush of Mira/);
    expect(lastCtx(x)).toMatch(/accepted: The Council: “A clerk slips a sealed note under the door” \("I go to the Council office as the note says"\) — continue it naturally\. That request has its answer/);
  });

  it('NI-27c acting with the people who reached out answers their contact even without a stated decision (live: walking with 绢旗)', async () => {
    const x = await setup({ integrate: { assessments: [], opportunities: [OPP()] } });
    await turn(x, 'I drink tea.', 'A clerk slips a sealed note under the door. [L1]', { contacts: [contact('A clerk slips a sealed note under the door')] });
    await turn(x, 'I find the clerk and walk with him.', 'You walk with the Council clerk. [L2]', { occurrences: [occ('o1', 'Vera walks with the clerk', 'You walk with the Council clerk', { origin: 'player', actors: [x.engine.playerProfile()!.profile.playerId], affected: ['council'] })] });
    await turn(x, 'I nod.', 'Quiet. [L3]');
    expect(lastCtx(x)).not.toMatch(/already offered, not answered/);
    expect(lastCtx(x)).toMatch(/taken up by the player in play: Ambush of Mira — they went along with it themselves/);
  });

  it('NI-27d going to the people who reached out answers their contact whatever the reviewer called the beat’s origin; the reply that made the contact does not answer it itself', async () => {
    const x = await setup({ integrate: { assessments: [], opportunities: [OPP()] } });
    const me = () => x.engine.playerProfile()!.profile.playerId;
    await turn(x, 'I wake.', 'Morning. [M0]');
    // the same reply has the player talking to the clerk: not an answer to the note it delivers
    await turn(x, 'I drink tea.', 'A clerk slips a sealed note under the door and you glance at him. [M1]', { contacts: [contact('A clerk slips a sealed note under the door')], occurrences: [occ('o1', 'Vera sees the clerk', 'you glance at him', { actors: [me()], affected: ['council'] })] });
    let k = st(x).contacts[0].recordId;
    expect(x.engine.integrationView(true)!.unanswered).toContain(k);
    // live: the reviewer labels nearly every beat "gm"; the actors show the player went
    await turn(x, 'I go to the Council office.', 'You walk into the Council office. [M2]', { occurrences: [occ('o2', 'Vera at the Council office', 'You walk into the Council office', { origin: 'gm', actors: [me(), 'council'] })] });
    const v = x.engine.integrationView(true)!;
    expect(v.unanswered).not.toContain(k);
    expect(v.contacts.find((c) => c.recordId === k)).toMatchObject({ answer: null, inPlay: true });
    void k; k = '';
  });

  it('NI-27e the panel answers a contact by hand: 接受 then 完成; 拒绝 then 重新接受 — kept as the player’s decisions and told to the GM', async () => {
    const x = await setup({ integrate: { assessments: [], opportunities: [OPP()] } });
    await turn(x, 'I drink tea.', 'A clerk slips a sealed note under the door. [N1]', { contacts: [contact('A clerk slips a sealed note under the door')] });
    const k = st(x).contacts[0].recordId;
    const ans = () => x.engine.integrationView(true)!.contacts.find((c) => c.recordId === k)!.answer;
    await x.engine.answerContact(k, 'accepted');
    expect(ans()).toBe('accepted');
    expect(x.engine.integrationView(true)!.unanswered).not.toContain(k);
    await x.engine.answerContact(k, 'done');
    expect(ans()).toBe('done');
    await turn(x, 'I nod.', 'Quiet. [N2]');
    expect(lastCtx(x)).toMatch(/done: The Council: “A clerk slips a sealed note under the door” — the player finished it/);
    expect(lastCtx(x)).not.toMatch(/already offered, not answered/);
    // a later request about the same thing: declined, then accepted again
    await turn(x, 'I wait.', 'The clerk is back: one more errand tonight. [N3]', { contacts: [contact('one more errand tonight')] });
    const k2 = st(x).contacts[1].recordId;
    await x.engine.answerContact(k2, 'declined');
    expect(x.engine.integrationView(true)!.contacts.find((c) => c.recordId === k2)!.answer).toBe('declined');
    await x.engine.answerContact(k2, 'accepted');
    expect(x.engine.integrationView(true)!.contacts.find((c) => c.recordId === k2)!.answer).toBe('accepted');
    // kept as UI decisions (replayed from the campaign)
    expect(x.engine.campaign()!.manualRecords!.filter((m) => m.record.engagement?.source === 'ui').map((m) => m.record.engagement!.stance)).toEqual(['accepted', 'done', 'declined', 'accepted']);
  });

  it('NI-05b someone the player dealt with in play becomes a connection: their events days ahead are considered (live: 滨面/泷壶)', async () => {
    const x = await setup({ start: tick(2, 10, 0), integrate: { assessments: [], opportunities: [] } });
    const ids = () => x.model.tasks('integrate').slice(-1)[0].input.candidate_events.map((c: any) => c.id);
    await turn(x, 'I drink tea.', 'Rain. [N1]');
    expect(ids()).not.toContain('conflict-ends'); // two days ahead, nobody of hers in it
    const vera = x.engine.playerProfile()!.profile.playerId;
    await turn(x, 'I share a drink with the Union dockers.', 'The Union dockers drink with you. [N2]', { occurrences: [occ('o1', 'Drinks with the Union', 'The Union dockers drink with you', { origin: 'player', actors: [vera], affected: ['union'] })] });
    await turn(x, 'I go home.', 'Home. [N3]');
    expect(ids()).toContain('conflict-ends');
  });

  it('NI-14 a reply that does not use the reaction passes without repair; NI-26 a time skip past it does not make it happen', async () => {
    const x = await setup({ integrate: { assessments: [], opportunities: [OPP({ earliest: { day: 1, minute: 570 }, latest: { day: 1, minute: 600 } })] } });
    await turn(x, 'I sleep until the evening.', 'You wake at dusk. [W5]', { scene_end: at(1, 18, 0) });
    expect(x.model.tasks('draft')).toHaveLength(1);
    expect(st(x).contacts).toHaveLength(0);
    expect(st(x).engagements).toHaveLength(0);
  });

  it('NI-14b after a time jump, a reaction possible where the jump lands is offered (live: sleeping until 08:00)', async () => {
    const x = await setup({ integrate: { assessments: [], opportunities: [OPP({ target_event_id: null, scope_kind: 'storyline', scope_ref: 'debts', kind: 'information', contact: 'a debtor knocks at dawn', earliest: { day: 2, minute: 480 }, latest: { day: 2, minute: 720 } })] } });
    const sleep = { statements: [{ kind: 'time_proposal', quote: 'I sleep until 8 tomorrow morning', summary: 'sleep', entities: [], facts: [], event_id: null, time: { day: 2, minute: 480 }, ambiguous: false, stance: null, scope_kind: null, scope_ref: null, scope_label: null, until: null }], references: [], scene_entities: [] };
    await turn(x, 'I sleep until 8 tomorrow morning.', 'Morning comes. [J1]', { scene_end: at(2, 8, 10) }, sleep);
    expect(lastCtx(x)).toMatch(/WORLD REACTION [(]optional[\s\S]*a debtor knocks at dawn/);
  });

  it('NI-14c after a long time jump the reviewer knows the canon events open where it lands (live: 10/15 tunnel explosion)', async () => {
    const x = await setup({ integrate: { assessments: [], opportunities: [] } });
    const jump = { statements: [{ kind: 'time_proposal', quote: 'Two days pass; on day 3 at 15:50 I walk to the harbor', summary: 'skip', entities: [], facts: [], event_id: null, time: { day: 3, minute: 950 }, ambiguous: false, stance: null, scope_kind: null, scope_ref: null, scope_label: null, until: null }], references: [], scene_entities: [] };
    await turn(x, 'Two days pass; on day 3 at 15:50 I walk to the harbor.', 'Lanterns everywhere. [J2]', { scene_end: at(3, 15, 55) }, jump);
    const now = x.model.tasks('evaluate').slice(-1)[0].input.canon_events_now.map((e: any) => e.id);
    expect(now[0]).toBe('harbor-festival');
  });

  it('NI-11 a settled event or one whose original conditions failed is not revived; its consequences may still reach the player', async () => {
    const x = await setup({ integrate: { assessments: [], opportunities: [OPP({ ref: 'a' }), OPP({ ref: 'b', kind: 'consequence', direct_impact: true, contact: 'the wounded are brought to the tea house' }), OPP({ ref: 'c', kind: 'information', contact: 'a runner tells Vera that Mira died' })] } });
    await x.engine.forceComplete('medic-ambush'); // settled (Mira dies in the original)
    await turn(x, 'I drink tea.', 'Rain. [W6]');
    const cache = x.engine.campaign()!.integrationCache!;
    expect(cache.dropped.map((d) => d.reason).join(' ')).toMatch(/already settled/);
    // live: news that the player's friend died (a settled event) was dropped; news of what happened may reach them
    expect(cache.opportunities.map((o) => o.kind)).toEqual(['consequence', 'information']);
  });
});

describe('declines, deferrals and re-engagement', () => {
  it('NI-16 a decline stops every way in — another person, another channel — across turns and reloads; the world still goes on', async () => {
    const x = await setup({ integrate: (i: any) => ({ assessments: [], opportunities: [OPP({ ref: 'u', actors: ['union'], contact: 'a Union runner begs Vera to help Mira' }), OPP({ ref: 'n', actors: ['council'], kind: 'information', contact: 'a newspaper story about the ambush is left on the counter' })] }) });
    await turn(x, 'I stay out of the Council business.', 'The note stays sealed. [D1]', {}, decline('I stay out of the Council business'));
    expect(st(x).engagements.map((e) => `${e.stance}:${e.scopeRef}`)).toEqual(['declined:medic-ambush']);
    for (let i = 0; i < 3; i++) {
      await turn(x, `I tidy the shelves ${i}.`, `Quiet day ${i}. [D2${i}]`);
      expect(lastCtx(x)).not.toMatch(/WORLD REACTION [(]optional/);
      expect(lastCtx(x)).toMatch(/PLAYER'S DECISIONS[\s\S]*wish — declined: Ambush of Mira \("I stay out of the Council business"\) — respect it: do not arrange for anyone to pull the player into it/);
    }
    expect(x.engine.campaign()!.integrationCache!.dropped.every((d) => /the player declined Ambush of Mira/.test(d.reason))).toBe(true);
    // the reviewer gets the decisions too (required context, also in review mode)
    const ev = x.model.tasks('evaluate').slice(-1)[0].input;
    expect(ev.engagement.join(' ')).toMatch(/declined: Ambush of Mira/);
    expect(ev.retrieved_context).toMatch(/PLAYER'S DECISIONS/);
    x.host.reload();
    await x.engine.reconcile('reload');
    expect(engagementView(st(x), x.engine.pack()).blockedBy({ eventId: 'medic-ambush' }, st(x).clock.lo)?.stance).toBe('declined');
  });

  it('NI-23 after a decline, harm with an actual recorded cause can still reach the player; an invented one cannot', async () => {
    const x = await setup();
    await turn(x, 'I stay out of the Council business.', 'The note stays sealed. [A1]', {}, decline('I stay out of the Council business'));
    const vera = x.engine.playerProfile()!.profile.playerId;
    await turn(x, 'I watch the street.', 'Council guards rough up your runner and mark the tea house. [A2]', { occurrences: [occ('o1', 'Council guards mark the tea house', 'Council guards rough up your runner', { actors: ['council'], affected: [vera] })] });
    const cause = [...st(x).occurrences.values()].find((o) => /mark the tea house/.test(o.title))!.occurrenceId;
    x.model.on('integrate', null, { assessments: [], opportunities: [
      OPP({ ref: 'h', kind: 'hostile', direct_impact: true, contact: 'guards come to search the tea house', basis_refs: [cause] }),
      OPP({ ref: 'f', actors: ['council'], kind: 'hostile', direct_impact: true, contact: 'they kidnap Vera\'s friend to force her to help', basis_refs: [] }),
    ] });
    await turn(x, 'I lock the door.', 'Footsteps outside. [A3]');
    const cache = x.engine.campaign()!.integrationCache!;
    expect(cache.opportunities.map((o) => o.contact)).toEqual(['guards come to search the tea house']);
    expect(cache.dropped.map((d) => d.reason)).toEqual(['the player declined Ambush of Mira']);
  });

  it('NI-17 a newer decline outweighs an older 关注 on every path (GM lines, planner, integrate input)', async () => {
    const x = await setup();
    await x.engine.toggleFocus('medic-ambush');
    await turn(x, 'I stay out of the Council business.', 'The note stays sealed. [F1]', {}, decline('I stay out of the Council business'));
    const inp = x.model.tasks('integrate').slice(-1)[0].input;
    expect(inp.candidate_events.find((c: any) => c.id === 'medic-ambush').player_decision).toBe('declined: Ambush of Mira');
    expect(x.model.tasks('plan').slice(-1)[0].input.player_interests).toEqual([]);
    expect(lastCtx(x)).not.toMatch(/PLAYER WANTS TO EXPERIENCE/);
    // ☆ again on a declined event is an explicit "allow contact again"
    await x.engine.toggleFocus('medic-ambush');
    await x.engine.toggleFocus('medic-ambush');
    expect(engagementView(st(x), x.engine.pack()).blockedBy({ eventId: 'medic-ambush' }, st(x).clock.lo)).toBeNull();
    expect(st(x).engagements.slice(-1)[0]).toMatchObject({ stance: 'reopened', source: 'ui' });
  });

  it('NI-18/NI-19 declining a storyline (arc, out of character) blocks its other events too, whatever the id, actor or wording', async () => {
    const x = await setup({ integrate: { assessments: [], opportunities: [OPP({ ref: 'b', target_event_id: 'council-broadcast', scope_ref: 'council-broadcast', actors: ['union'], contact: 'a Union friend asks Vera to listen to the broadcast' })] } });
    await turn(x, '(OOC: stop pulling me into the harbor conflict storyline.)', 'The harbor stays calm. [S1]', {}, decline('stop pulling me into the harbor conflict storyline', 'arc', 'harbor-conflict', 'ooc_suppress'));
    const cache = x.engine.campaign()!.integrationCache!;
    expect(cache.opportunities).toHaveLength(0);
    expect(cache.dropped[0].reason).toMatch(/suppressed Harbor conflict/);
    expect(lastCtx(x)).toMatch(/out of character, stop: Harbor conflict/);
  });

  it('NI-20 refusing one faction\'s request does not block the event for others', async () => {
    const x = await setup({ integrate: { assessments: [], opportunities: [OPP({ ref: 'c' }), OPP({ ref: 'u', actors: ['union'], contact: 'a Union runner warns Vera' })] } });
    await turn(x, 'I will not work for the Council.', 'Fine. [S2]', {}, decline('I will not work for the Council', 'faction', 'council'));
    const cache = x.engine.campaign()!.integrationCache!;
    expect(cache.opportunities.map((o) => o.actors[0])).toEqual(['union']);
  });

  it('NI-20b a blanket refusal can be scoped to the sender: the extractor sees who reached the player and the organizations nearby, not only the player\'s own', async () => {
    const x = await setup({ integrate: { assessments: [], opportunities: [OPP()] } });
    await turn(x, 'I drink tea.', 'A clerk slips a sealed note under the door. [B1]', { contacts: [contact('A clerk slips a sealed note under the door')] });
    await turn(x, 'No more jobs from anyone for a while.', 'The note burns. [B2]');
    const ctx = x.model.tasks('extract_user').slice(-1)[0].input.engagement_context;
    expect(ctx.recent_contacts[0].by).toEqual([{ id: 'council', name: expect.any(String) }]);
    const orgs = ctx.organizations.map((o: any) => `${o.id}:${o.player_member}`);
    expect(orgs).toContain('council:false');
    expect(orgs.some((o: string) => /^rt\.org\..*:true$/.test(o))).toBe(true);
  });

  it('NI-21 "not now" holds until the time the player named, then contacts may come again', async () => {
    const x = await setup({ integrate: { assessments: [], opportunities: [OPP()] } });
    const later = { statements: [{ kind: 'engagement', quote: 'ask me again at noon', summary: 'defers', entities: [], facts: [], event_id: null, time: null, ambiguous: false, stance: 'deferred', scope_kind: 'event', scope_ref: 'medic-ambush', scope_label: null, until: { day: 1, minute: 720 } }], references: [], scene_entities: [] };
    await turn(x, 'Tell them to ask me again at noon.', 'The clerk bows. [S3]', {}, later);
    expect(lastCtx(x)).not.toMatch(/WORLD REACTION [(]optional/);
    expect(lastCtx(x)).toMatch(/not now: Ambush of Mira[^\n]*until D1 12:00/);
    const eng = engagementView(st(x), x.engine.pack());
    expect(eng.blockedBy({ eventId: 'medic-ambush' }, tick(1, 11, 0))?.stance).toBe('deferred');
    expect(eng.blockedBy({ eventId: 'medic-ambush' }, tick(1, 12, 0))).toBeNull();
  });

  it('user decision 6: a clear voluntary intervention re-engages that event (no words or button needed); a single act does not', async () => {
    const x = await setup();
    await turn(x, 'I stay out of the Council business.', 'The note stays sealed. [J1]', {}, decline('I stay out of the Council business'));
    await turn(x, 'I pull one wounded man out of the alley and leave.', 'He lives. [J2]', {}, decline('I pull one wounded man out of the alley', 'event', 'medic-ambush', 'limited'));
    let eng = engagementView(st(x), x.engine.pack());
    expect(eng.blockedBy({ eventId: 'medic-ambush' }, st(x).clock.lo)?.stance).toBe('declined');
    expect(eng.lines(st(x).clock.lo).join(' ')).toMatch(/one act only: Ambush of Mira/);
    await turn(x, 'I run to the road and fight the attackers.', 'Steel flashes. [J3]', {}, decline('I run to the road and fight the attackers', 'event', 'medic-ambush', 'joined'));
    eng = engagementView(st(x), x.engine.pack());
    expect(eng.blockedBy({ eventId: 'medic-ambush' }, st(x).clock.lo)).toBeNull();
    expect(eng.lines(st(x).clock.lo).join(' ')).toMatch(/took part by their own action: Ambush of Mira/);
    // the earlier refusal stays in history
    expect(st(x).engagements.map((e) => e.stance)).toEqual(['declined', 'limited', 'joined']);
  });

  it('user decision 6: joining one event does not lift an out-of-character suppression of its whole storyline', async () => {
    const x = await setup();
    await turn(x, '(OOC: stop pulling me into the harbor conflict.)', 'Calm. [J4]', {}, decline('stop pulling me into the harbor conflict', 'arc', 'harbor-conflict', 'ooc_suppress'));
    await turn(x, 'I run to the road and fight the attackers.', 'Steel. [J5]', {}, decline('I run to the road and fight the attackers', 'event', 'medic-ambush', 'joined'));
    const eng = engagementView(st(x), x.engine.pack());
    expect(eng.blockedBy({ eventId: 'medic-ambush' }, st(x).clock.lo)).toBeNull();
    expect(eng.blockedBy({ eventId: 'council-broadcast' }, st(x).clock.lo)?.stance).toBe('ooc_suppress');
  });

  it('NI-24 pressure on a refusal made binding (强烈拒绝) is a blocking problem even when the reviewer mentions a pending HARD event', async () => {
    const x = await setup();
    await turn(x, 'I stay out of the Council business.', 'The note stays sealed. [G1]', {}, decline('I stay out of the Council business'));
    await x.engine.setDecisionStrong('event', 'medic-ambush', true);
    x.host.addUser('I sip tea.');
    x.model.draft('Your best friend begs you to join the harbor conflict. [G2]');
    x.model.on('evaluate', (i) => String(i.candidate).includes('[G2]'), { violations: [{ code: 'engagement_pressure', quote: 'Your best friend begs you', detail: 'pushes the declined ambush toward The harbor conflict begins', blocking: true }] }, true);
    x.model.draft('You sip tea; the harbor is quiet. [G3]');
    expect(await x.engine.runOperation('normal')).toBe(true);
    expect(x.engine.lastTrace!.attempts[0].violations.join(' ')).toMatch(/pulls the player toward something they declined/);
    expect(x.model.tasks('draft')).toHaveLength(3); // first turn + draft + repair
  });

  it('NI-24b a plain refusal is a wish: the GM is told to respect it, but a reviewer complaint about it is only a note (user decision)', async () => {
    const x = await setup();
    await turn(x, 'I stay out of the Council business.', 'The note stays sealed. [W1]', {}, decline('I stay out of the Council business'));
    x.host.addUser('I sip tea.');
    x.model.draft('Mira calls: "don’t forget tonight." [W2]');
    x.model.on('evaluate', (i) => String(i.candidate).includes('[W2]'), { violations: [{ code: 'engagement_pressure', quote: 'don’t forget tonight', detail: 'reminds the player of the declined ambush', blocking: true }] }, true);
    expect(await x.engine.runOperation('normal')).toBe(true);
    expect(x.model.tasks('draft')).toHaveLength(2); // no repair
    expect(x.engine.lastTrace!.attempts[0].violations).toEqual([]);
    expect(x.engine.integrationView(true)!.decisions[0]).toMatchObject({ stance: 'declined', active: true, strong: false, binding: false });
  });

  it('NI-24c 强烈拒绝 and 取消强烈 are kept as the player’s decisions (replayed after a reload); an out-of-character stop is always binding', async () => {
    const x = await setup();
    await turn(x, 'I stay out of the Council business.', 'The note stays sealed. [S1]', {}, decline('I stay out of the Council business'));
    const eng = () => engagementView(st(x), x.engine.pack());
    expect(eng().binding(st(x).clock.lo)).toEqual([]);
    await x.engine.setDecisionStrong('event', 'medic-ambush', true);
    expect(eng().binding(st(x).clock.lo).map((e) => [e.stance, e.quote, e.source])).toEqual([['declined', 'I stay out of the Council business', 'ui']]);
    await turn(x, 'I sip tea.', 'Quiet. [S2]');
    expect(lastCtx(x)).toMatch(/BINDING — declined: Ambush of Mira/);
    x.host.reload();
    await x.engine.reconcile('reload');
    expect(eng().binding(st(x).clock.lo)).toHaveLength(1);
    await x.engine.setDecisionStrong('event', 'medic-ambush', false);
    expect(eng().binding(st(x).clock.lo)).toEqual([]);
    expect(eng().blockedBy({ eventId: 'medic-ambush' }, st(x).clock.lo)?.stance).toBe('declined'); // still kept out of world reactions
    expect(isBinding({ stance: 'ooc_suppress' })).toBe(true);
    expect(isBinding({ stance: 'declined' })).toBe(false);
    expect(isBinding({ stance: 'accepted', strong: true })).toBe(false);
  });

  it('NI-24d a free-text reviewer complaint about the player character’s line is dropped when the settings let the GM write dialogue (live finding)', async () => {
    const x = await setup();
    x.host.addUser('I get up and dress.');
    x.model.draft('The phone rings. “刚起。” you answer. [F1]');
    x.model.on('evaluate', (i) => String(i.candidate).includes('[F1]'), { violations: [{ code: 'other', quote: '“刚起。”', detail: '回复替玩家角色写了台词，属于player_only之外的代写', blocking: true }] }, true);
    expect(await x.engine.runOperation('normal')).toBe(true);
    expect(x.model.tasks('draft')).toHaveLength(1);
  });
});

describe('contacts about the same matter', () => {
  it('NI-40 a contact filed as a free storyline that names a pack event (also without its storyline prefix) or an earlier contact’s matter is filed there; the panel groups them', async () => {
    const p = JSON.parse(demo);
    p.events.find((e: any) => e.id === 'medic-ambush').title = 'Harbor feud：Ambush of Mira';
    const x = await setup({ pack: JSON.stringify(p) });
    await turn(x, 'I drink tea.', 'A clerk slips a sealed note under the door. [M1]', { contacts: [contact('A clerk slips a sealed note under the door')] });
    await turn(x, 'I wait.', 'A runner shouts that Mira is in danger. [M2]', { contacts: [contact('A runner shouts that Mira is in danger', { kind: 'consequence', scope_kind: 'storyline', scope_ref: '', scope_label: 'Ambush of Mira' })] });
    await turn(x, 'I wait more.', 'The clerk knocks again. [M3]', { contacts: [contact('The clerk knocks again', { scope_kind: 'event', scope_ref: 'no-such-event', scope_label: 'harbor feud: ambush of mira' })] });
    await turn(x, 'I read.', 'A poet asks you for a rhyme. [M4]', { contacts: [contact('A poet asks you for a rhyme', { scope_kind: 'storyline', scope_ref: '', scope_label: 'Ambush' })] });
    await turn(x, 'I read on.', 'A Council courier offers you work. [M5]', { contacts: [contact('A Council courier offers you work', { scope_kind: 'faction', scope_ref: 'council', scope_label: '' })] });
    await turn(x, 'I read even more.', 'The courier comes back. [M6]', { contacts: [contact('The courier comes back', { scope_kind: 'storyline', scope_ref: '', scope_label: 'the council' })] });
    expect(st(x).contacts.map((k) => `${k.scopeKind}:${k.scopeRef}`)).toEqual(['event:medic-ambush', 'event:medic-ambush', 'event:medic-ambush', 'storyline:ambush', 'faction:council', 'faction:council']);
    const v = x.engine.integrationView(true)!;
    expect(new Set(v.contacts.map((k) => k.scope)).size).toBe(3);
    // a contact recorded before this change as a free storyline is shown with the event it names
    st(x).contacts.push({ ...st(x).contacts[0], recordId: 'old', scopeKind: 'storyline', scopeRef: 'ambush-of-mira', scopeLabel: 'Ambush of Mira' });
    expect(x.engine.integrationView(true)!.contacts.find((k) => k.recordId === 'old')).toMatchObject({ scope: 'event:medic-ambush', label: 'Harbor feud：Ambush of Mira' });
    expect(PROMPTS.evaluate).toMatch(/A contact about the same matter as one in recent_contacts \(a follow-up, a reminder, a consequence of it\) is filed with it: scope_kind "contact" \+ that contact's id/);
    // a request with no pack event: a follow-up filed with the earlier contact, or under its storyline ref with other words, is the same matter
    const poet = st(x).contacts.find((k) => k.scopeRef === 'ambush')!;
    await turn(x, 'I ignore the poet.', 'The poet asks again. [M7]', { contacts: [contact('The poet asks again', { scope_kind: 'contact', scope_ref: poet.recordId, scope_label: 'a rhyme for the poet' })] });
    await turn(x, 'I still ignore him.', 'The poet sighs. [M8]', { contacts: [contact('The poet sighs', { scope_kind: 'storyline', scope_ref: 'ambush', scope_label: 'the poet wants a rhyme' })] });
    expect(st(x).contacts.slice(-2).map((k) => [k.scopeKind, k.scopeRef, k.scopeLabel])).toEqual([['storyline', 'ambush', 'Ambush'], ['storyline', 'ambush', 'Ambush']]);
  });
});

describe('replay: decisions and contacts live with their messages', () => {
  it('NI-29 a swipe without the invitation drops its contact record; selecting the old swipe brings it back', async () => {
    const x = await setup();
    await turn(x, 'I drink tea.', 'A clerk slips a sealed note under the door. [R1]', { contacts: [contact('A clerk slips a sealed note under the door')] });
    expect(st(x).contacts).toHaveLength(1);
    x.model.draft('Only rain. [R2]');
    expect(await x.engine.runOperation('swipe')).toBe(true);
    expect(st(x).contacts).toHaveLength(0);
    x.host.selectSwipe(2, 0);
    x.engine.sourceChanged('swipe');
    await x.engine.reconcile('swipe');
    expect(st(x).contacts).toHaveLength(1);
  });

  it('NI-30 deleting the message with the decline removes the decline (rebuilt from the remaining history)', async () => {
    const x = await setup();
    await turn(x, 'I stay out of the Council business.', 'The note stays sealed. [R3]', {}, decline('I stay out of the Council business'));
    await turn(x, 'I pour tea.', 'Quiet. [R4]');
    expect(st(x).engagements).toHaveLength(1);
    x.host.remove(1); // the decline message (index 0 is the greeting)
    x.host.remove(1); // its reply
    x.engine.sourceChanged('delete');
    await x.engine.reconcile('delete');
    expect(st(x).engagements).toHaveLength(0);
    expect(engagementView(st(x), x.engine.pack()).blockedBy({ eventId: 'medic-ambush' }, st(x).clock.lo)).toBeNull();
  });

  it('NI-32 a rejected draft records no contact; a failed save keeps nothing', async () => {
    const x = await setup();
    x.host.addUser('I drink tea.');
    x.model.draft('A clerk slips a note. [R5]');
    x.model.on('evaluate', (i) => String(i.candidate).includes('[R5]'), { contacts: [contact('A clerk slips a note')], violations: [{ code: 'x', quote: 'A clerk slips a note', detail: 'bad', blocking: true }] });
    x.model.draft('Rain. [R6]');
    x.model.on('evaluate', (i) => String(i.candidate).includes('[R6]'), {});
    expect(await x.engine.runOperation('normal')).toBe(true);
    expect(st(x).contacts).toHaveLength(0);
  });
});

describe('robustness', () => {
  it('NI-37 an unusable analysis leaves the turn without a reaction; the decisions still apply', async () => {
    const x = await setup();
    await turn(x, 'I stay out of the Council business.', 'The note stays sealed. [B1]', {}, decline('I stay out of the Council business'));
    (x.model as any).rules.unshift({ task: 'integrate', raw: 'not json at all', once: false });
    await turn(x, 'I pour tea.', 'Quiet. [B2]');
    expect(x.engine.lastTimings!.ok).toBe(true);
    expect(lastCtx(x)).not.toMatch(/WORLD REACTION [(]optional/);
    expect(lastCtx(x)).toMatch(/PLAYER'S DECISIONS[\s\S]*declined: Ambush of Mira/);
    expect(lastCtx(x)).not.toMatch(/PARTICIPATION OPPORTUNITIES[\s\S]*Ambush of Mira/); // legacy fallback lines skip the declined event
  });

  it('the analysis is cached by what it depends on: an ordinary turn reuses it', async () => {
    const x = await setup({ integrate: { assessments: [], opportunities: [] } });
    await turn(x, 'I pour tea.', 'Quiet. [C1]');
    await turn(x, 'I pour more tea.', 'Still quiet. [C2]');
    expect(x.model.tasks('integrate')).toHaveLength(1);
    await turn(x, 'I stay out of the Council business.', 'Sealed. [C3]', {}, decline('I stay out of the Council business'));
    expect(x.model.tasks('integrate')).toHaveLength(2); // a decision changes the basis
  });
});

describe('varied suggestions', () => {
  it('NI-41 at most two suggestions about one matter are kept, so others fit (live: all four were about the event under way); the panel groups them', async () => {
    expect(PROMPTS.integrate).toMatch(/up to 5, best first, and varied: at most 2 about the same thing[^]*never locked into one storyline/);
    const x = await setup({ integrate: { assessments: [], opportunities: [
      OPP({ ref: 'a', kind: 'request', contact: 'a clerk asks for a boat' }),
      OPP({ ref: 'b', kind: 'information', contact: 'a clerk passes on news of the ambush' }),
      OPP({ ref: 'c', kind: 'encounter', contact: 'a guard runs into Vera' }),
      OPP({ ref: 'd', kind: 'invitation', target_event_id: null, scope_kind: 'faction', scope_ref: 'union', actors: ['union'], contact: 'the Union invites Vera to a meeting' }),
    ] } });
    await turn(x, 'I watch the street.', 'Rain on the harbor. [V1]');
    const cache = x.engine.campaign()!.integrationCache!;
    expect(cache.opportunities.map((o) => o.contact)).toEqual(['a clerk asks for a boat', 'a clerk passes on news of the ambush', 'the Union invites Vera to a meeting']);
    expect(cache.dropped.map((d) => d.reason)).toEqual(['more than 2 about Ambush of Mira']);
    const v = x.engine.integrationView(true)!;
    expect(v.suggestions!.map((s) => s.scope)).toEqual(['event:medic-ambush', 'event:medic-ambush', 'faction:union']);
  });
});

describe('the list of possible contacts', () => {
  it('NI-41b lists only what is still to come: not the contact the GM just made, not a matter reached since, not an aside about the event the player is in', async () => {
    const wide = JSON.parse(demo); Object.assign(wide.events.find((e: any) => e.id === 'medic-ambush').when, { latest: { day: 1, minute: 720 }, precision: 'range' });
    const x = await setup({ pack: JSON.stringify(wide), integrate: { assessments: [], opportunities: [
      OPP({ ref: 'a', kind: 'encounter', direct_impact: true, contact: 'a Council guard blocks the road' }),
      OPP({ ref: 'b', kind: 'information', direct_impact: false, contact: 'a clerk passes on news of the ambush' }),
      OPP({ ref: 'u', kind: 'invitation', target_event_id: null, scope_kind: 'faction', scope_ref: 'union', actors: ['union'], contact: 'the Union invites Vera to a meeting' }),
    ] } });
    await turn(x, 'I watch the street.', 'Rain on the harbor. [L1]');
    const union = x.engine.campaign()!.integrationCache!.opportunities.find((o) => o.scopeRef === 'union')!;
    expect(x.engine.integrationView(true)!.suggestions!.map((s) => s.contact)).toContain('the Union invites Vera to a meeting');
    // the GM makes the Union's contact and the ambush begins with the player in it; the cache is not redone yet
    const ambush = { scene_end: at(1, 10, 0), occurrences: [occ('o1', 'Ambush on the road', 'Bolts start flying', { pack_event_id: 'medic-ambush', disposition: 'ongoing', actors: ['mira'] })], contacts: [contact('A Union runner invites you to a meeting', { scope_kind: 'faction', scope_ref: 'union', actors: ['union'], opportunity_id: union.id })] };
    await turn(x, 'I follow Mira onto the road.', 'A Union runner invites you to a meeting. At 10:00 Bolts start flying. [L2]', ambush);
    expect(x.engine.campaign()!.integrationCache!.opportunities).toHaveLength(3); // the analysis itself is unchanged
    const v = x.engine.integrationView(true)!;
    expect(v.suggestions!.map((s) => [s.contact, s.current])).toEqual([['a Council guard blocks the road', true]]);
  });
});

describe('re-evaluate possible contacts', () => {
  it('NI-42 重新评估 asks the world-reaction step again although nothing changed, and records nothing', async () => {
    const x = await setup({ integrate: { assessments: [], opportunities: [OPP({ contact: 'a clerk asks for a boat' })] } });
    await turn(x, 'I watch the street.', 'Rain on the harbor. [R1]');
    const calls = x.model.tasks('integrate').length;
    const records = x.engine.campaign()!.ledgerRecords.length;
    x.model.on('integrate', null, { assessments: [], opportunities: [OPP({ ref: 'n', kind: 'invitation', target_event_id: null, scope_kind: 'faction', scope_ref: 'union', actors: ['union'], contact: 'the Union invites Vera to a meeting' })] });
    expect(await x.engine.refreshIntegration()).toBe(1);
    expect(x.model.tasks('integrate')).toHaveLength(calls + 1);
    expect(x.engine.campaign()!.integrationCache!.opportunities.map((o) => o.contact)).toEqual(['the Union invites Vera to a meeting']);
    expect(x.engine.campaign()!.ledgerRecords.length).toBe(records);
    expect(x.engine.isBusy()).toBe(false);
  });
});

describe('preferred matters', () => {
  it('NI-43 while an event is under way only direct contacts reach the GM, unless the player marked another matter 优先 (allowed, not required)', async () => {
    expect(PROMPTS.integrate).toMatch(/preferred lists matters[^]*even while busy with another event/);
    // the ambush window widened to 10:00–12:00 so it stays under way across these replies (the demo has point windows)
    const wide = JSON.parse(demo); Object.assign(wide.events.find((e: any) => e.id === 'medic-ambush').when, { latest: { day: 1, minute: 720 }, precision: 'range' });
    const x = await setup({ pack: JSON.stringify(wide), integrate: { assessments: [], opportunities: [
      OPP({ ref: 'a', kind: 'encounter', direct_impact: true, contact: 'a Council guard blocks the road' }),
      OPP({ ref: 'u', kind: 'invitation', target_event_id: null, scope_kind: 'faction', scope_ref: 'union', actors: ['union'], contact: 'the Union invites Vera to a meeting' }),
    ] } });
    const ambush = { scene_end: at(1, 10, 0), occurrences: [occ('o1', 'Ambush on the road', 'Bolts start flying', { pack_event_id: 'medic-ambush', disposition: 'ongoing', actors: ['mira'] })] };
    await turn(x, 'I follow Mira onto the road.', 'At 10:00 Bolts start flying. [P1]', ambush);
    await turn(x, 'I duck behind the cart.', 'Bolts hit the cart. [P2]');
    expect(lastCtx(x)).toMatch(/WORLD REACTION \(optional[^]*a Council guard blocks the road/);
    const v = x.engine.integrationView(true)!;
    expect(v.suggestions!.map((s) => [s.scope, s.current, s.preferred])).toEqual([['event:medic-ambush', true, false], ['faction:union', false, false]]);
    expect(await x.engine.togglePreferred('faction:union')).toBe(true);
    await turn(x, 'I keep my head down.', 'More bolts. [P3]');
    expect(lastCtx(x)).toMatch(/WORLD REACTION \(optional[^]*not using it is fine[^]*the Union invites Vera to a meeting/);
    expect(x.engine.integrationView(true)!.suggestions!.find((s) => s.scope === 'faction:union')!.preferred).toBe(true);
    await x.engine.refreshIntegration();
    expect(x.model.tasks('integrate').slice(-1)[0].input.preferred).toEqual(['faction:union']);
    expect(await x.engine.togglePreferred('faction:union')).toBe(false);
    await turn(x, 'I wait.', 'Silence. [P4]');
    expect(lastCtx(x)).not.toMatch(/the Union invites Vera/);
  });
  it('NI-43b 避免: a matter the player marked is not brought to them (offered or required), preferred and avoided exclude each other, and the analysis is told', async () => {
    expect(PROMPTS.integrate).toMatch(/avoided lists matters[^]*propose no contact about them/);
    const x = await setup({ integrate: { assessments: [], opportunities: [
      OPP({ ref: 'u', kind: 'invitation', target_event_id: null, scope_kind: 'faction', scope_ref: 'union', actors: ['union'], contact: 'the Union invites Vera to a meeting', priority: 1 }),
      OPP({ ref: 'c', kind: 'information', target_event_id: null, scope_kind: 'faction', scope_ref: 'council', actors: ['council'], contact: 'a Council herald posts a notice', priority: 2 }),
    ] } });
    await turn(x, 'I watch the street.', 'Rain on the harbor. [V1]');
    expect(lastCtx(x)).toMatch(/the Union invites Vera to a meeting/);
    expect(await x.engine.togglePreferred('faction:union')).toBe(true);
    expect(await x.engine.toggleAvoided('faction:union')).toBe(true);
    const c = x.engine.campaign()!;
    expect([c.preferredScopes, c.avoidedScopes]).toEqual([[], ['faction:union']]);
    const s = x.engine.integrationView(true)!.suggestions!.find((v) => v.scope === 'faction:union')!;
    expect([s.avoided, s.preferred]).toEqual([true, false]); // still listed, so it can be undone
    await turn(x, 'I keep watching.', 'More rain. [V2]');
    expect(lastCtx(x)).not.toMatch(/the Union invites Vera/);
    expect(lastCtx(x)).toMatch(/a Council herald posts a notice/);
    await x.engine.refreshIntegration();
    expect(x.model.tasks('integrate').slice(-1)[0].input.avoided).toEqual(['faction:union']);
    expect(await x.engine.togglePreferred('faction:union')).toBe(true);
    expect(c.avoidedScopes).toEqual([]);
  });
  it('NI-44 重新评估 keeps the entries about the event under way and preferred matters as they are; only the rest is re-evaluated', async () => {
    expect(PROMPTS.integrate).toMatch(/already_kept, when given[^]*propose nothing about those matters/);
    const wide = JSON.parse(demo); Object.assign(wide.events.find((e: any) => e.id === 'medic-ambush').when, { latest: { day: 1, minute: 720 }, precision: 'range' });
    const x = await setup({ pack: JSON.stringify(wide), integrate: { assessments: [], opportunities: [
      OPP({ ref: 'a', kind: 'encounter', direct_impact: true, contact: 'a Council guard blocks the road' }),
      OPP({ ref: 'u', kind: 'invitation', target_event_id: null, scope_kind: 'faction', scope_ref: 'union', actors: ['union'], contact: 'the Union invites Vera to a meeting' }),
    ] } });
    const ambush = { scene_end: at(1, 10, 0), occurrences: [occ('o1', 'Ambush on the road', 'Bolts start flying', { pack_event_id: 'medic-ambush', disposition: 'ongoing', actors: ['mira'] })] };
    await turn(x, 'I follow Mira onto the road.', 'At 10:00 Bolts start flying. [K1]', ambush);
    expect(await x.engine.togglePreferred('faction:union')).toBe(true);
    // the model now proposes other contacts for the same two matters, and one about another matter
    x.model.on('integrate', null, { assessments: [], opportunities: [
      OPP({ ref: 'a2', kind: 'hostile', direct_impact: true, contact: 'a crossbowman takes aim from a roof' }),
      OPP({ ref: 'u2', kind: 'request', target_event_id: null, scope_kind: 'faction', scope_ref: 'union', actors: ['union'], contact: 'a Union runner asks for help' }),
      OPP({ ref: 'c', kind: 'information', target_event_id: null, scope_kind: 'faction', scope_ref: 'council', actors: ['council'], contact: 'a Council herald posts a notice' }),
    ] });
    await x.engine.refreshIntegration();
    const input = x.model.tasks('integrate').slice(-1)[0].input;
    expect(input.already_kept.map((k: any) => k.contact).sort()).toEqual(['a Council guard blocks the road', 'the Union invites Vera to a meeting']);
    const v = x.engine.integrationView(true)!;
    expect(v.suggestions!.map((s) => s.contact).sort()).toEqual(['a Council guard blocks the road', 'a Council herald posts a notice', 'the Union invites Vera to a meeting']);
    expect(x.engine.campaign()!.integrationCache!.dropped.filter((d) => /kept as it was/.test(d.reason))).toHaveLength(2);
  });
  it('NI-45 on a quiet day (no canon event touches today) a small job fitting the player is asked for, offered first and marked; not on a busy day; dead actors never act', async () => {
    expect(PROMPTS.integrate).toMatch(/quiet_day, when true[^]*side_job=true[^]*changes no history[^]*never involves a canonical event/);
    expect(gmRulesFor(DEFAULT_PLAYER_VOICE)).toMatch(/NEW DEVELOPMENTS[^]*Do not invent mysteries that imply hidden facts[^]*the player seen where they never were/);
    const job = OPP({ ref: 'j', kind: 'request', target_event_id: null, scope_kind: 'faction', scope_ref: 'union', actors: ['union'], contact: 'the Union dockmaster asks Vera to scare off a petty smuggling crew', side_job: true });
    const other = OPP({ ref: 'n', kind: 'information', target_event_id: null, scope_kind: 'faction', scope_ref: 'council', actors: ['council'], contact: 'a Council notice about curfew', priority: 1 });
    // day 0, 10:00: no canon event touches the day
    const x = await setup({ start: tick(0, 10, 0), integrate: { assessments: [], opportunities: [other, job] } });
    await turn(x, 'I walk along the quay.', 'Gulls over the quay. [Q1]', { scene_end: at(0, 10, 10) });
    expect(x.model.tasks('integrate').slice(-1)[0].input.quiet_day).toBe(true);
    const v = x.engine.integrationView(true)!;
    expect(v.suggestions!.find((s: any) => s.contact.includes('smuggling'))!.sideJob).toBe(true);
    await turn(x, 'I keep walking.', 'More gulls. [Q2]', { scene_end: at(0, 10, 20) });
    expect(lastCtx(x)).toMatch(/a small matter the player may take up today[^]*does not mean the player is free today[^]*never interrupt a private, intimate or continuous scene[^]*scare off a petty smuggling crew/);
    // day 1, 09:30: the ambush and the broadcast are still due today — not quiet, the flag is ignored
    const y = await setup({ integrate: { assessments: [], opportunities: [job] } });
    await turn(y, 'I look around.', 'The harbor at morning. [Q3]', { scene_end: at(1, 9, 35) });
    expect(y.model.tasks('integrate').slice(-1)[0].input.quiet_day).toBeUndefined();
    expect(y.engine.integrationView(true)!.suggestions!.every((s: any) => !s.sideJob)).toBe(true);
    // the setting turns it off
    const z = await setup({ start: tick(0, 10, 0), integrate: { assessments: [], opportunities: [job] } });
    z.engine.settings.quietDayJobs = false;
    await turn(z, 'I walk along the quay.', 'Gulls over the quay. [Q4]', { scene_end: at(0, 10, 10) });
    expect(z.model.tasks('integrate').slice(-1)[0].input.quiet_day).toBeUndefined();
    // a dead actor never makes a contact (checked against the facts)
    const w = await setup({ integrate: { assessments: [], opportunities: [OPP({ ref: 'm', kind: 'request', target_event_id: null, scope_kind: 'faction', scope_ref: 'union', actors: ['mira'], contact: 'Mira asks for help' })] } });
    await turn(w, 'I watch.', 'Mira falls and does not get up. [Q5]', { scene_end: at(1, 9, 40), occurrences: [occ('o1', 'Mira dies', 'Mira falls and does not get up', { actors: ['mira'] })], transitions: [{ op: 'set', entity_id: 'mira', predicate: 'alive', value: false, quote: 'Mira falls and does not get up', occurrence_ref: 'o1' }] });
    await w.engine.refreshIntegration();
    expect(w.engine.campaign()!.integrationCache!.dropped.some((d: any) => /its actors are dead/.test(d.reason))).toBe(true);
  });
  it('NI-46 a several-day event ending today makes the day busy (live: 恩底弥翁 on 9/18); a delivered small job lapses at the next day unless taken; the next job must be different work', async () => {
    expect(PROMPTS.integrate).toMatch(/one marked lapsed is a small matter the player did not take up in time — it is over[^]*a new, different one on a later quiet day is still expected/);
    expect(PROMPTS.integrate).toMatch(/Make it specific, not generic: who exactly[^]*one detail or complication that makes it worth playing[^]*The contact text itself states these specifics in one or two sentences — no alternatives[^]*Never generic \("someone needs a hand with something"\)/);
    expect(PROMPTS.integrate).toMatch(/recent_jobs lists small matters already brought to the player: a new one differs from them — another of the player's roles when they have several[^]*never a kind of matter the player would not get, just to be different/);
    // the festival runs from day 1 20:00 to day 3 16:00
    const wide = JSON.parse(demo); Object.assign(wide.events.find((e: any) => e.id === 'harbor-festival').when, { earliest: { day: 1, minute: 1200 }, latest: { day: 3, minute: 960 }, precision: 'range' });
    const job = OPP({ ref: 'j', kind: 'request', target_event_id: null, scope_kind: 'faction', scope_ref: 'union', actors: ['union'], contact: 'the Union dockmaster asks Vera to scare off a petty smuggling crew', side_job: true });
    // day 3, 10:00: the festival (two days long) ends today — not quiet
    const y = await setup({ pack: JSON.stringify(wide), start: tick(3, 10, 0), integrate: { assessments: [], opportunities: [job] } });
    await turn(y, 'I look around.', 'The festival stalls go up. [J0]', { scene_end: at(3, 10, 10) });
    expect(y.model.tasks('integrate').slice(-1)[0].input.quiet_day).toBeUndefined();
    // day 2, 10:00: the festival runs through the whole day — a free day is strict: not quiet either
    const w2 = await setup({ pack: JSON.stringify(wide), start: tick(2, 10, 0), integrate: { assessments: [], opportunities: [job] } });
    await turn(w2, 'I look around.', 'Bunting everywhere. [J0b]', { scene_end: at(2, 10, 10) });
    expect(w2.model.tasks('integrate').slice(-1)[0].input.quiet_day).toBeUndefined();
    // day 2, 10:00: the conflict began at 09:00 (settled at the start) — an event of the day already over still makes
    // it busy (live: a game started at 17:00 on 9/18, eleven events until 14:00, got a small job)
    const after = await setup({ start: tick(2, 10, 0), integrate: { assessments: [], opportunities: [job] } });
    await turn(after, 'I look around.', 'The harbor after the fighting began. [J0d]', { scene_end: at(2, 10, 10) });
    expect(after.model.tasks('integrate').slice(-1)[0].input.quiet_day).toBeUndefined();
    expect(after.engine.integrationView(true)!.suggestions!.every((s: any) => !s.sideJob)).toBe(true);
    // a day with no canon event at all, but at 23:50 or 05:00: no job is asked for (there is no day left for it)
    for (const [h, m] of [[23, 50], [5, 0], [18, 0]]) {
      const late = await setup({ start: tick(5, h, m), integrate: { assessments: [], opportunities: [job] } });
      await turn(late, 'I head home.', 'The street is empty. [J0c]', { scene_end: at(5, h, m + 5) });
      expect(late.model.tasks('integrate').slice(-1)[0].input.quiet_day).toBeUndefined();
    }
    // day 0, 10:00 of the plain pack: nothing touches the day — quiet
    const x = await setup({ start: tick(0, 10, 0), integrate: { assessments: [], opportunities: [job] } });
    await turn(x, 'I walk along the quay.', 'Gulls over the quay. [J1]', { scene_end: at(0, 10, 10) });
    expect(x.model.tasks('integrate').slice(-1)[0].input.quiet_day).toBe(true);
    const opp = x.engine.campaign()!.integrationCache!.opportunities.find((o) => o.sideJob)!;
    expect(opp.latest).toBe(tick(0, 20, 0)); // an unmade job suggestion lasts until 20:00 of the day
    expect(x.model.tasks('integrate').slice(-1)[0].input.recent_jobs).toBeUndefined(); // a suggestion is not yet a matter brought to the player
    // the GM delivers it
    await turn(x, 'I keep walking.', 'A Union runner hands you a note from the dockmaster. [J2]', { scene_end: at(0, 10, 20), contacts: [contact('A Union runner hands you a note', { scope_kind: 'faction', scope_ref: 'union', actors: ['union'], opportunity_id: opp.id })] });
    let v = x.engine.integrationView(true)!;
    const k = v.contacts.find((c: any) => c.sideJob)!;
    expect(k.lapsed).toBe(false);
    expect(v.unanswered).toContain(k.recordId);
    // the next small matter is asked to differ from the one actually brought (from the records, with what was asked)
    await turn(x, 'I look at the sea.', 'Waves. [J2b]', { scene_end: at(0, 10, 30) });
    expect(x.model.tasks('integrate').slice(-1)[0].input.recent_jobs).toEqual(['The Union: the Union dockmaster asks Vera to scare off a petty smuggling crew']);
    // the next day comes without an answer: it lapses
    await turn(x, 'I sleep until 08:00 the next morning.', 'Day 1, 08:00: you wake. [J3]', { scene_end: at(1, 8, 0) });
    v = x.engine.integrationView(true)!;
    expect(v.contacts.find((c: any) => c.recordId === k.recordId)!.lapsed).toBe(true);
    expect(v.unanswered).not.toContain(k.recordId);
    // the world-reaction step of the next turn is told it is over
    await turn(x, 'I stretch.', 'You stretch. [J4]', { scene_end: at(1, 8, 5) });
    const rc = x.model.tasks('integrate').slice(-1)[0].input.recent_contacts.find((c: any) => c.id === k.recordId);
    expect(rc.lapsed).toBe(true);
    // turning the job down is not turning down the organization: a later request from the same people is not blocked
    const z = await setup({ start: tick(0, 10, 0), integrate: { assessments: [], opportunities: [job] } });
    await turn(z, 'I walk along the quay.', 'Gulls over the quay. [J5]', { scene_end: at(0, 10, 10) });
    const zo = z.engine.campaign()!.integrationCache!.opportunities.find((o) => o.sideJob)!;
    await turn(z, 'I keep walking.', 'A Union runner hands you a note from the dockmaster. [J6]', { scene_end: at(0, 10, 20), contacts: [contact('A Union runner hands you a note', { scope_kind: 'faction', scope_ref: 'union', actors: ['union'], opportunity_id: zo.id })] });
    const zk = z.engine.integrationView(true)!.contacts.find((c: any) => c.sideJob)!;
    await turn(z, 'I ignore the note.', 'You leave the note unread. [J7]', { scene_end: at(0, 10, 25) }, decline('I ignore the note', 'contact', zk.recordId));
    expect(z.engine.integrationView(true)!.decisions.some((d: any) => d.stance === 'declined' && d.scopeRef === zk.recordId)).toBe(true);
    z.model.on('integrate', null, { assessments: [], opportunities: [OPP({ ref: 'u2', kind: 'request', target_event_id: null, scope_kind: 'faction', scope_ref: 'union', actors: ['union'], contact: 'the dockmaster asks Vera to guard a night shipment' })] });
    await z.engine.refreshIntegration();
    expect(z.engine.campaign()!.integrationCache!.opportunities.map((o) => o.contact)).toContain('the dockmaster asks Vera to guard a night shipment');
  });

  it('NI-47 small matters come out of the player\'s own life, whatever it is: the Persona reading keeps roles and what they cannot do (an operative, and an ordinary student with no powers and no organization)', async () => {
    expect(PROMPTS.profile).toMatch(/- roles: the parts of the player's life the Persona gives, of whatever kind[^]*an ordinary person has ordinary roles/);
    expect(PROMPTS.profile).toMatch(/- not_suited: kinds of tasks or matters the player cannot or will not take on at all[^]*Only whole kinds of tasks — not the conditions, costs or weaknesses of their skills/);
    // (the 常态's own "limits" — what the power cannot do — is part of nature, not a list of the player's limits)
    expect((PROMPTS.profile + PROMPTS.integrate).replace(/"nature":\{[^}]*\}/g, '')).not.toMatch(/"limits":\[|player\.limits|^- limits:/m);
    expect(PROMPTS.integrate).toMatch(/It comes out of the player's own life as player\.roles gives it[^]*never asks for a kind of task in player\.not_suited or beyond their capabilities — an ordinary person gets an ordinary matter[^]*a new minor person from their everyday surroundings/);
    // no setting-specific examples in the analysis prompts
    for (const k of ['profile', 'integrate', 'extract_user', 'evaluate'] as const) expect(PROMPTS[k]).not.toMatch(/暗部|gang|esper/i);
    const cases = [
      { roles: [{ role: 'EMBER 的唯一成员', brings: ['火力压制', '据点破坏'], from: ['云川芹亚'], style: '直接以火力终结' }], not_suited: ['隐蔽', '情报工作'],
        line: /- roles: EMBER 的唯一成员 \(火力压制, 据点破坏; from 云川芹亚\)\n- does not take on: 隐蔽; 情报工作/ },
      { roles: [{ role: 'high-school student', brings: ['homework help', 'class duties'], from: ['classmates', 'teachers'] }, { role: 'part-time job at a bakery', brings: ['extra shifts', 'deliveries'], from: ['the owner'] }], not_suited: ['fighting', 'anything needing powers'],
        line: /- roles: high-school student \(homework help, class duties; from classmates, teachers\) \| part-time job at a bakery \(extra shifts, deliveries; from the owner\)\n- does not take on: fighting; anything needing powers/ },
    ];
    for (const c of cases) {
      const x = await setup({ profile: { ...PROFILE, roles: c.roles, not_suited: c.not_suited } });
      await turn(x, 'I look around.', 'The harbor at morning. [W47]', { scene_end: at(1, 9, 35) });
      const want = c.roles.map((r: any) => ({ role: r.role, brings: r.brings, from: r.from, style: r.style || '' }));
      expect(x.engine.playerProfile()!.profile.roles).toEqual(want);
      expect(x.model.tasks('integrate').slice(-1)[0].input.player).toMatchObject({ roles: want, not_suited: c.not_suited });
      expect(lastCtx(x)).toMatch(c.line);
    }
    // a Persona that gives neither: nothing extra in the inputs or the GM context
    const y = await setup({});
    await turn(y, 'I look around.', 'The harbor at morning. [W48]', { scene_end: at(1, 9, 35) });
    expect(y.model.tasks('integrate').slice(-1)[0].input.player.roles).toBeUndefined();
    expect(lastCtx(y)).not.toMatch(/- roles:|- does not take on:/);
  });

  it('NI-48b a player name in parts is called by its first or last part too (live: the short name of the player was taken for someone else)', async () => {
    const two = { player: { name: 'Hana Mori', aliases: ['Little Hana'], summary: 'A student.', public_identity: 'a student' }, affiliations: [], places: [], resources: [], goals: [], relationships: [], knowers: [], uncertain: [] };
    const x = await setup({ persona: { name: 'Hana Mori', description: 'Hana Mori, a student.' }, start: tick(0, 10, 0), profile: two });
    await turn(x, 'I look around.', 'The harbor at morning. [H2]', { scene_end: at(0, 10, 10) });
    const id = x.engine.playerProfile()!.profile.playerId;
    expect(x.engine.current!.replay.state.runtimeEntities.get(id)!.aliases).toEqual(['Little Hana', 'Hana', 'Mori']);
    expect(PROMPTS.profile).toMatch(/player\.aliases: every other name the story may call them by/);
  });

  it('NI-48 an ordinary student: people the Persona names who are not in the pack become people of the chat, and a small matter may come from them or from a minor person it introduces (live: every matter for such a Persona was dropped as "no known actor")', async () => {
    expect(PROMPTS.integrate).toMatch(/a new minor person from their everyday surroundings \(give their name or a short description in actors and put them in establishes\)/);
    const wide = JSON.parse(demo); Object.assign(wide.events.find((e: any) => e.id === 'harbor-festival').when, { earliest: { day: 1, minute: 1200 }, latest: { day: 3, minute: 960 }, precision: 'range' });
    const student = {
      player: { name: 'Hana', aliases: [], summary: 'An ordinary high-school student with no powers who works at a bakery after school.', public_identity: 'student at the harbor school' },
      affiliations: [], places: [{ name: 'Wheat Bakery', existing_id: null, use: 'part-time job' }], resources: [], goals: [],
      roles: [{ role: 'part-time job at the Wheat Bakery', brings: ['extra shifts', 'deliveries'], from: ['Mr. Tanabe'] }], not_suited: ['fighting'],
      relationships: [{ name: 'Mr. Tanabe', existing_id: null, relation: 'owner of the bakery where she works', basis: 'persona_stated' }, { name: 'classmates', existing_id: null, relation: 'classmates', basis: 'implied' }],
      knowers: [], uncertain: [],
    };
    const fromOwner = OPP({ ref: 'b1', target_event_id: null, scope_kind: 'storyline', scope_ref: 'bakery order', scope_label: 'a big bakery order', actors: ['Mr. Tanabe'], contact: 'Mr. Tanabe asks Hana to deliver forty buns to the lighthouse keeper before noon', side_job: true });
    const fromNewcomer = OPP({ ref: 'b2', target_event_id: null, scope_kind: 'contact', scope_ref: 'rec_does_not_exist', scope_label: 'a lost umbrella', actors: ['an old woman in a red coat'], contact: 'an old woman in a red coat asks Hana to help find the umbrella she left on the quay', side_job: true, establishes: ['an old woman in a red coat who lives above the fish market'] });
    const notAJob = OPP({ ref: 'b3', target_event_id: null, scope_kind: 'storyline', scope_ref: 'stranger', scope_label: 'a stranger', actors: ['a stranger'], contact: 'a stranger waves' });
    const x = await setup({ persona: { name: 'Hana', description: 'Hana, an ordinary student.' }, start: tick(0, 10, 0), profile: student, integrate: { assessments: [], opportunities: [fromOwner, fromNewcomer, notAJob] } });
    await turn(x, 'I walk to the bakery.', 'The bakery smells of bread. [H1]', { scene_end: at(0, 10, 10) });
    const prof = x.engine.playerProfile()!.profile;
    const owner = prof.relationships.find((r) => r.name === 'Mr. Tanabe')!;
    expect(owner.entityId).toMatch(/^rt\.person\./);
    expect(prof.relationships.find((r) => r.name === 'classmates')!.entityId).toBeNull(); // an implied group stays a group
    const cache = x.engine.campaign()!.integrationCache!;
    const a = cache.opportunities.find((o) => o.contact.startsWith('Mr. Tanabe'))!;
    expect(a.actors).toEqual([owner.entityId]);
    const b = cache.opportunities.find((o) => o.contact.startsWith('an old woman'))!;
    expect(b).toMatchObject({ sideJob: true, actors: [], newcomers: ['an old woman in a red coat'], scopeKind: 'storyline', scopeLabel: 'a lost umbrella' }); // an unknown scope becomes its own storyline
    expect(cache.dropped).toContainEqual({ id: 'b3', reason: 'no known actor' });
    const v = x.engine.integrationView(true)!;
    expect(v.suggestions!.find((o: any) => o.id === b.id)!.by).toEqual(['an old woman in a red coat']);
  });

  it('NI-49 a question the player answered (however vaguely) or refused to answer is recorded with that question; the GM and the reviewer are told not to ask for it again (live: 白井 pressed three times after "今晚肯定没问题"; the answer had been filed as accepting the matter)', async () => {
    expect(GM_INTEGRATION_RULES).toMatch(/PLAYER'S ANSWERS: whatever the player says to a question or demand is their answer, however vague, partial, joking or evasive; refusing to answer is an answer too[^]*do not ask for the same answer again/);
    expect(PROMPTS.extract_user).toMatch(/answered \(answers a question or demand a character put to them[^]*refused \(refuses to answer such a question or demand[^]*a reply to it is "answered" even when it agrees[^]*"accepted" is only for taking up an offer to do or join something; a vague or conditional reply[^]*is "answered" too, never "deferred" or "declined" of some event/);
    expect(PROMPTS.evaluate).toMatch(/A question or request the player has answered[^]*asking them for that answer again[^]*is "engagement_pressure" \(blocking\); reacting to the answer or the refusal is not/);
    const x = await setup();
    await turn(x, 'I drink tea.', 'The clerk leans in: will you stay out of trouble tonight? [A1]', { contacts: [contact('will you stay out of trouble tonight?', { kind: 'probe' })] });
    const q1 = st(x).contacts.slice(-1)[0];
    await turn(x, 'Tonight is fine, I guess.', 'The clerk nods slowly. And tomorrow? [A2]', { contacts: [contact('And tomorrow?', { kind: 'probe' })] }, decline('Tonight is fine, I guess', 'contact', q1.recordId, 'answered'));
    const q2 = st(x).contacts.slice(-1)[0];
    let v = x.engine.integrationView(true)!;
    const d1 = v.decisions.find((d: any) => d.scopeRef === q1.recordId)!;
    expect(d1).toMatchObject({ stance: 'answered', label: 'The Council: “will you stay out of trouble tonight?”' });
    expect(v.decisions.some((d: any) => d.stance === 'accepted')).toBe(false);
    // agreeing, read as "accepted" on that one request, answers it all the same
    await turn(x, 'I drink more tea.', 'The clerk: so will you sign the ledger tonight? [A2b]', { contacts: [contact('so will you sign the ledger tonight?')] });
    const q3 = st(x).contacts.slice(-1)[0];
    await turn(x, 'Sure, no problem.', 'The clerk smiles. [A2c]', {}, decline('Sure, no problem', 'contact', q3.recordId, 'accepted'));
    await turn(x, 'I look out of the window.', 'Rain. [A2d]', {});
    expect(lastCtx(x)).toMatch(/accepted: The Council: “so will you sign the ledger tonight\?” \("Sure, no problem"\) — continue it naturally\. That request has its answer: do not ask it again\./);
    await turn(x, 'None of your business.', 'The clerk shrugs and lets it go. [A3]', {}, decline('None of your business', 'contact', q2.recordId, 'refused'));
    const ctx = lastCtx(x);
    expect(ctx).toMatch(/answered: The Council: “will you stay out of trouble tonight\?” — the player answered \("Tonight is fine, I guess"\)\. That is their answer[^\n]*do not ask for it again/);
    // the next turn's reply is told about the refusal too
    await turn(x, 'I finish the tea.', 'Quiet. [A4]', { scene_end: at(1, 9, 50) });
    expect(lastCtx(x)).toMatch(/refused to answer: The Council: “And tomorrow\?” — the player will not answer \("None of your business"\)\. Respect it[^\n]*do not ask it again/);
    // an answer must belong to a question: without a known contact nothing is recorded
    expect(engagementRecord({ stance: 'answered', scope_kind: 'event', scope_ref: 'medic-ambush', quote: 'fine', summary: '' }, x.engine.current!.index, 0, [])).toBeNull();
    // after a day it leaves the GM's decisions
    await turn(x, 'I sleep until the morning after next.', 'Two days pass. [A5]', { scene_end: at(3, 8, 0) });
    await turn(x, 'I stretch.', 'You stretch. [A6]', { scene_end: at(3, 8, 5) });
    expect(lastCtx(x)).not.toMatch(/answered: The Council|refused to answer: The Council/);
  });

  it('NI-50 the player character talks like a person: the GM writes their lines with their personality, reacts to invitations without deciding, and sees how they come across and talk (live: “补货。” “看情况。” “再说吧。” next to a vivid NPC)', async () => {
    // the GM rule: lively whenever it may write dialogue or reactions; reacting is not deciding when decisions are the player's
    const def = voiceRule(DEFAULT_PLAYER_VOICE);
    expect(def).toContain(LIVELY);
    expect(def).toContain(REACT_NOT_DECIDE);
    expect(LIVELY).toMatch(/Never reduce them to short, flat, noncommittal replies/);
    expect(REACT_NOT_DECIDE).toMatch(/still write their honest reaction[^]*neither accepts nor refuses[^]*one open question at the end is enough/);
    const decide = voiceRule({ ...DEFAULT_PLAYER_VOICE, decisions: true });
    expect(decide).toContain(LIVELY);
    expect(decide).not.toContain(REACT_NOT_DECIDE);
    const none = voiceRule({ ...DEFAULT_PLAYER_VOICE, dialogue: false, reactions: false, actions: false });
    expect(none).not.toContain(LIVELY);
    expect(none).not.toContain(REACT_NOT_DECIDE);
    expect(gmRulesFor(DEFAULT_PLAYER_VOICE)).toContain(REACT_NOT_DECIDE);
    // answered, not mute: keeping a secret and answering a question are dialogue (live: 「你倒是说句话啊」 after a whole accusation)
    expect(def).toContain(ANSWER_IN_SCENE);
    expect(none).not.toContain(ANSWER_IN_SCENE);
    expect(def).toMatch(/keeping them is not: dodging, joking, denying or a cover story[^]*is dialogue/);
    expect(def).toMatch(/answering a question, giving an opinion or an excuse, teasing back, explaining themselves, owning up, saying sorry or admitting what is true \(how they feel included, when asked\) is dialogue/);
    // live: whatever the Persona, teasing, being caught and flirting got the same stubborn denial (嘴硬)
    expect(def).toMatch(/Denial and a stubborn front \(嘴硬\) are one way among these, for a character who would — never the default/);
    expect(def).toMatch(/Everyday things \(a prank they played, who they like, a slip-up\) are not secrets unless the Persona makes them one/);
    expect(def).not.toMatch(/front slipping/);
    expect(voiceTurnNote(DEFAULT_PLAYER_VOICE)).toMatch(/not a denial by habit[^]*a dodge or a cover story is for a secret they keep/);
    expect(PROMPTS.evaluate).toMatch(/secrets is only revealing one — denying, dodging or a cover story that keeps it is dialogue/);
    // the reviewer: a reaction to an offer is dialogue
    expect(PROMPTS.evaluate).toMatch(/reacting to an offer or question without saying yes or no[^]*is dialogue, not decisions/);
    // the Persona reading: how they come across and talk, front and real self
    expect(PROMPTS.profile).toMatch(/- voice: how the player character comes across and talks[^]*a front they put on and how they really are, say both and how well the front holds/);
    expect(PROMPTS.profile).toMatch(/"not_suited":\[\],"voice":""/);
    const voice = 'Plays the quiet, elegant transfer student, badly: impatient and blunt underneath, sincere, a little dense; snaps back when teased.';
    const x = await setup({ profile: { ...PROFILE, voice } });
    await turn(x, 'I look around.', 'The harbor at morning. [W50]', { scene_end: at(1, 9, 35) });
    expect(x.engine.playerProfile()!.profile.voice).toBe(voice);
    expect(lastCtx(x)).toContain(`- how they come across and talk (write the player character's lines and reactions this way): ${voice}`);
    expect(x.engine.integrationView(true)!.profile!.voice).toBe(voice);
    // a Persona that says nothing about it: no line
    const y = await setup({});
    await turn(y, 'I look around.', 'The harbor at morning. [W51]', { scene_end: at(1, 9, 35) });
    expect(lastCtx(y)).not.toMatch(/- how they come across and talk/);
  });

  it('NI-50b the player\'s own 常态 from the Persona: the GM sees it with the player as background, deliberate use as the player-character rules allow; the timeline lists it first', async () => {
    expect(PROMPTS.profile).toMatch(/- nature: when the Persona gives the player a power[^]*Write patterns, never story[^]*an ordinary person has none/);
    expect(PROMPTS.profile).toMatch(/"nature":\{"habits":"","uses":"","others":"","limits":"","perceives":null\}/);
    const nature = { habits: 'sparks crackle in her hair when she is annoyed', uses: 'shocks a friend who goes too far, lightly', others: 'classmates keep their phones away from her', limits: 'cannot hold back a full discharge near machines' };
    const x = await setup({ profile: { ...PROFILE, nature: { ...nature, limits: '  ' + nature.limits } } });
    await turn(x, 'I look around.', 'The harbor at morning. [W52]', { scene_end: at(1, 9, 35) });
    expect(playerNature(x)).toEqual({ from_event: null, ...nature });
    // read like anyone's, in HOW THEY ARE (user: whatever an ordinary character has, the player character has too)
    const { playerId: pid, personaName } = x.engine.playerProfile()!.profile;
    const how = lastCtx(x).slice(lastCtx(x).indexOf('HOW THEY ARE'));
    expect(how).toContain(`- ${x.engine.current!.index.entityName(pid)} [${pid}] (the player character: signs that show by themselves may be written like a reaction; a deliberate use only as the player-character rules allow): habits: sparks crackle`);
    expect(personaName).toBeTruthy();
    expect(lastCtx(x)).not.toMatch(/- 常态 \(/);
    expect(x.engine.integrationView(true)!.profile!.nature.join(' ')).toContain('sparks crackle');
    const v = x.engine.natureView(false)!;
    expect(v.people[0].player).toBe(true);
    expect(v.people[0].versions[0].habits).toBe(nature.habits);
    // an ordinary Persona: nothing
    const y = await setup({ profile: { ...PROFILE, nature: { habits: '', uses: '', others: '', limits: '' } } });
    await turn(y, 'I look around.', 'The harbor at morning. [W53]', { scene_end: at(1, 9, 35) });
    expect(playerNature(y)).toBeUndefined();
    expect(lastCtx(y)).not.toMatch(/the player character: signs/);
    // an identity read now is not old; one read before this release (no readBy) is, so the page offers to read it again
    expect(x.engine.playerProfile()!.profile.readBy).toBe(ENGINE_RELEASE);
    expect(x.engine.integrationView(true)!.profileOld).toBe(false);
    delete (x.engine.playerProfile()!.profile as { readBy?: string }).readBy;
    expect(x.engine.integrationView(true)!.profileOld).toBe(true);
    // read before the player's abilities were read (1.47.0): old too
    (x.engine.playerProfile()!.profile as { readBy?: string }).readBy = '1.46.6';
    expect(x.engine.integrationView(true)!.profileOld).toBe(true);
    (x.engine.playerProfile()!.profile as { readBy?: string }).readBy = '1.48.0';
    expect(x.engine.integrationView(true)!.profileOld).toBe(false);
  });

  it('NI-50c a power that perceives reaches the player character\'s secrets unless the player turns it off; the Persona\'s shields hold (user: a mind reader was kept from a secret, the GM steering the player character\'s thoughts)', async () => {
    const p = JSON.parse(demo);
    p.entities.find((e: any) => e.id === 'mira').aspects.nature = [{ from_event: null, habits: 'hears what people near her think', uses: 'answers what was not said', others: 'people avoid her', limits: 'needs to see them', perceives: { kinds: ['thoughts', 'emotions'], how: 'within sight' } }];
    const pack = JSON.stringify(p);
    const mira = { references: [], statements: [], scene_entities: ['mira'] };
    const x = await setup({ pack });
    await turn(x, 'I sit down next to Mira.', 'Mira glances at you. [PC1]', { scene_end: at(1, 9, 35) }, mira);
    expect(lastCtx(x)).toMatch(/Mira \[mira\]:[^\n]*perceives: what someone is thinking, someone's feelings \(within sight\)/);
    expect(lastCtx(x)).toMatch(/POWERS THAT PERCEIVE \(Mira\): what such a power reaches is not hidden from its holder — secrets included, the player character's[^\n]*Do not steer the player character's thoughts toward a secret or away from it/);
    expect(lastCtx(x)).not.toMatch(/The Persona shields/);
    // turned off: never the player character's secrets
    const y = await setup({ pack });
    (y.engine.settings as any).secretsReadable = false;
    await turn(y, 'I sit down next to Mira.', 'Mira glances at you. [PC2]', { scene_end: at(1, 9, 35) }, mira);
    expect(lastCtx(y)).toMatch(/POWERS THAT PERCEIVE \(Mira\): the player has chosen that other people's powers do not reach the player character's secrets[^\n]*never those secrets/);
    // the Persona's shield
    const z = await setup({ pack, profile: { ...PROFILE, defenses: 'her mind cannot be read' } });
    await turn(z, 'I sit down next to Mira.', 'Mira glances at you. [PC3]', { scene_end: at(1, 9, 35) }, mira);
    expect(z.engine.playerProfile()!.profile.defenses).toBe('her mind cannot be read');
    expect(lastCtx(z)).toMatch(/The Persona shields the player character: her mind cannot be read — that holds against these powers/);
    // the reviewer counts learning by power as someone coming to know; the GM's voice rule says it is not revealing
    expect(PROMPTS.evaluate).toMatch(/player_knowers: .*someone learns about the player more than they knew \(also through their own power: reading the player character's mind or memories\)/);
    expect(voiceRule(DEFAULT_PLAYER_VOICE)).toMatch(/someone learning one through their own power \(reading the player character's mind\) is the world finding out, not the player character revealing it/);
  });

  it('NI-50d the player character has what anyone has (user: a fix for each "an ordinary character has it, I do not" was a patch for one spot): their 常态 and a power that perceives are read like a pack person\'s; a new Persona read replaces them', async () => {
    expect(PROMPTS.profile).toMatch(/perceives: what the power lets them LEARN that ordinary people cannot, as for any person of the world/);
    const nature = { habits: 'hears the surface thoughts of people near her', uses: 'answers what was not said', others: 'people keep their distance', limits: 'needs to see them', perceives: { kinds: ['thoughts'], how: 'within sight' } };
    const x = await setup({ profile: { ...PROFILE, nature } });
    await turn(x, 'I sit down next to Mira.', 'Mira glances at you. [PC4]', { scene_end: at(1, 9, 35) }, { references: [], statements: [], scene_entities: ['mira'] });
    const { playerId } = x.engine.playerProfile()!.profile;
    expect(playerNature(x)!.perceives).toEqual({ kinds: ['thoughts'], how: 'within sight' });
    // the same structure as a pack person's: the index answers for the player as for anyone
    expect(NATURE(x.engine.current!.index, playerId).nature!.version).toMatchObject({ from_event: null, habits: nature.habits, perceives: { kinds: ['thoughts'] } });
    const how = lastCtx(x).slice(lastCtx(x).indexOf('HOW THEY ARE'));
    expect(how).toMatch(/\(the player character: [^)]*\): habits: hears the surface thoughts[^\n]*perceives: what someone is thinking \(within sight\)/);
    expect(how).toMatch(/THE PLAYER CHARACTER PERCEIVES: what their power reaches is not hidden from them — other people's secrets included/);
    expect(how).not.toMatch(/POWERS THAT PERCEIVE \(/); // nobody else here perceives
    expect(x.engine.natureView(false)!.people[0]).toMatchObject({ id: playerId, player: true, versions: [{ perceives: { kinds: ['thoughts'] }, state: 'now' }] });
    // a new Persona read describes the player anew
    x.model.on('profile', null, { ...PROFILE, nature: { ...nature, habits: 'hums when she reads someone', perceives: null } });
    (x as any).persona.description += '\nNow she hums.';
    await x.engine.updateIdentity();
    expect(NATURE(x.engine.current!.index, playerId).nature!.version).toMatchObject({ habits: 'hums when she reads someone' });
    expect(NATURE(x.engine.current!.index, playerId).nature!.version.perceives).toBeUndefined();
  });

  it('NI-50e which organizations the Persona puts the player in is decided one by one (live: "Level 5的第八位" in the Persona\'s 本局设定 was taken for a change of the world only; an organization she was only managed from was made hers)', async () => {
    expect(PROMPTS.affiliations).toMatch(/lines marked 本局设定 or "world change" \(this game's changes of the world\) included[^]*A rank, seat, number or title that makes them one of a group counts/);
    expect(PROMPTS.affiliations).toMatch(/"none": the Persona only connects them with it some other way — works with it or for one of its people, is managed/);
    const p = JSON.parse(demo);
    p.entities.find((e: any) => e.id === 'council').aliases = ['Elders们'];
    const persona = { name: 'Vera', description: 'Vera runs the Grey Lantern.\n- The Elders have a fourth seat: Vera\'s (本局设定)\nShe is managed by a clerk of the Union.' };
    // the read misses the seat and makes the Union hers
    const read = { ...PROFILE, affiliations: [...PROFILE.affiliations, { name: 'The Union', existing_id: 'union', kind: 'organization', role: 'client', status: 'member', secrecy: 'public' }] };
    const x = await setup({ persona, pack: JSON.stringify(p), profile: read });
    x.model.on('affiliations', null, { organizations: [{ ref: 'council', status: 'member', role: 'the fourth elder', secrecy: 'public' }, { ref: 'union', status: 'none' }, { ref: 'own1', status: 'member', role: 'leader', leads: true, secrecy: 'secret' }] });
    await turn(x, 'I look around.', 'The harbor. [AF1]', { scene_end: at(1, 9, 35) });
    const input = x.model.tasks('affiliations')[0].input as any;
    // the code finds the candidates: named by an alias (with 们 dropped), given by the read, the Persona's own
    expect(input.organizations.map((o: any) => o.ref).sort()).toEqual(['council', 'own1', 'union']);
    expect(input.organizations.find((o: any) => o.ref === 'union').read).toEqual({ status: 'member', role: 'client' });
    expect(input.organizations.find((o: any) => o.ref === 'council').read).toBeNull();
    const prof = x.engine.playerProfile()!.profile;
    expect(prof.affiliations.map((a) => [a.entityId.startsWith('rt.org.') ? 'own' : a.entityId, a.status, a.role])).toEqual([['council', 'member', 'the fourth elder'], ['own', 'member', 'leader']]);
    expect(x.engine.membershipView(false)!.now.find((o) => o.id === 'council')!.members).toContain('Vera');
    // a failed check keeps the read
    const y = await setup({ persona, pack: JSON.stringify(p), profile: read });
    y.model.on('affiliations', null, () => { throw new Error('down'); });
    await turn(y, 'I look around.', 'The harbor. [AF2]', { scene_end: at(1, 9, 35) });
    expect(y.engine.playerProfile()!.profile.affiliations.map((a) => a.entityId).filter((id) => !id.startsWith('rt.'))).toEqual(['union']);
  });

  it('NI-51 the steps that judge plausibility see who people and places are: the world reaction and the reviewer get the pack descriptions of the entities they handle, the planner those of the events it plans around', async () => {
    const pack = JSON.parse(demo);
    const desc = new Map<string, string>(pack.entities.map((e: any) => [e.id, e.static_description]));
    const x = await setup();
    await turn(x, 'I ask Mira about the council.', 'Mira shrugs. The council meets at noon. [W52]', { scene_end: at(1, 9, 35) });
    const line = (reg: any, id: string) => reg.entities.find((l: string) => l.startsWith(`${id} | `));
    // the reviewer and the world reaction: one line per entity, ending in its description
    for (const task of ['evaluate', 'integrate'] as const) {
      const reg = x.model.tasks(task).slice(-1)[0].input.registry;
      expect(reg.entities_format).toBe('id | name | aliases | kind | description');
      expect(line(reg, 'mira')).toMatch(new RegExp(`\\| person \\| ${desc.get('mira')!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
      // the player (a runtime entity) carries its own description
      if (task === 'evaluate') expect(reg.entities.some((l: string) => l.startsWith('rt.player.') && / \| The player character\./.test(l))).toBe(true);
    }
    // the other steps keep the short registry
    const ex = x.model.tasks('extract_user').slice(-1)[0].input.registry;
    expect(ex.entities_format).toBe('id | name | aliases | kind');
    expect(line(ex, 'mira')).toBe('mira | Mira | ' + (pack.entities.find((e: any) => e.id === 'mira').aliases || []).join(', ') + ' | person');
    // the planner: descriptions for the entities of the events it plans around, names only for the rest
    const plan = x.model.tasks('plan').slice(-1)[0]?.input;
    expect(plan).toBeTruthy();
    const ids = new Set<string>();
    for (const h of plan.protected_hard_detailed) { const e = pack.events.find((v: any) => v.id === h.id); [...e.entity_ids, ...e.location_ids, ...e.outcomes.map((o: any) => o.entity_id)].forEach((v: string) => ids.add(v)); }
    expect(ids.size).toBeGreaterThan(0);
    for (const id of ids) if (desc.get(id)) expect(plan.entities.find((e: any) => e.id === id)).toMatchObject({ about: desc.get(id) });
    const involved = new Set<string>(pack.events.flatMap((e: any) => [...e.entity_ids, ...e.location_ids, ...e.outcomes.map((o: any) => o.entity_id), ...(e.cast || []).map((c: any) => c.entity_id)]));
    const outside = plan.entities.filter((e: any) => !involved.has(e.id));
    for (const e of outside) expect(e.about).toBeUndefined();
    // long descriptions are cut
    expect(x.engine.current!.index.entityNote('nobody-at-all')).toBe('');
  });

});
