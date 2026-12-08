// CP1–CP9: the copilot. A proposal is tried by the engine before the player sees it, and is approved or refused whole.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeEngine, tick } from './fake';
import { factAt } from '../../src/core/domain/reducer';
import { checkProposal } from '../../src/core/copilot';
import { ROOT } from './helpers';

const demo = readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');
type X = ReturnType<typeof makeEngine>;
const [A, B, C] = ['mira', 'bo', 'cy'];
const withBox = () => {
  const p = JSON.parse(demo);
  if (!p.predicates.some((x: any) => x.id === 'holder')) p.predicates.push({ id: 'holder', description: 'Who holds the object.', value_type: 'entity_ref' });
  for (const [id, name] of [['bo', 'Bo'], ['cy', 'Cy']]) p.entities.push({ id, name, aliases: [], kind: 'person', static_description: `${name}, a dockhand.`, source_refs: [p.sources[0].id],
    aspects: { combat_style: [{ from_event: null, start: '照常人', force: '照常人', response: '照常人', limit: '照常人', stop: '照常人' }] } });
  p.entities.push({ id: 'box', name: 'Tin Box', aliases: [], kind: 'object', static_description: 'An old tin box.', source_refs: [p.sources[0].id] });
  return JSON.stringify(p);
};
const give = (to: string, quote: string) => ({ transitions: [{ entity_id: 'box', predicate: 'holder', op: 'set', value: to, quote, until: 'lasting' }] });
const claim = (who: string, quote: string) => ({ state_claims: [{ entity_id: 'box', predicate: 'holder', value: who, quote, at: null }] });
const holder = (x: X) => factAt(x.engine.current!.replay.state, 'box', 'holder').value;
const fix = (who: string, extra: any = {}) => ({ diagnosis: 'The box was filed with the wrong holder.', statement: `The Tin Box is with ${who}.`, corrections: [{ entity: 'box', predicate: 'holder', value: who, why: 'the story says so' }], accept_as_is: false, ...extra });
const CY = 'The Tin Box, long since with Cy, is not here. [CY]';
const until = async (f: () => boolean) => { for (let i = 0; i < 400 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); expect(f()).toBe(true); };
const gmTexts = (x: X) => x.host.chat.filter((m) => m.role === 'gm').map((m) => m.text);

/** Mira holds the box; then every draft of the next reply takes it to be with Cy and the turn fails. */
async function stuckTurn() {
  const x = makeEngine();
  await x.engine.bind(withBox(), { startTick: tick(4, 19, 0), mode: 'new' });
  await x.engine.reconcile('t');
  x.host.addUser('I look.');
  x.model.draft('Mira picks up the Tin Box. [GIVE]');
  x.model.on('evaluate', (i) => String(i.candidate).includes('[GIVE]'), give(A, 'picks up the Tin Box'));
  expect(await x.engine.runOperation('normal')).toBe(true);
  x.model.on('evaluate', (i) => String(i.candidate).includes('[CY]'), claim(C, 'long since with'));
  x.host.addUser('I ask about the box.');
  x.model.draft(CY, CY, CY);
  expect(await x.engine.runOperation('normal')).toBe(false);
  expect(x.engine.stuck()?.kind).toBe('turn');
  x.model.draft(...Array(12).fill(CY));
  return x;
}

/** A reply that takes the box to be with Mira, and then a record that says Bo has had it since before: the engine
 *  stops at that reply. */
async function stuckMessage() {
  const x = makeEngine();
  await x.engine.bind(withBox(), { startTick: tick(4, 19, 0), mode: 'new' });
  await x.engine.reconcile('t');
  x.host.addUser('I look.');
  x.model.draft('Mira picks up the Tin Box. [GIVE]');
  x.model.on('evaluate', (i) => String(i.candidate).includes('[GIVE]'), give(A, 'picks up the Tin Box'));
  expect(await x.engine.runOperation('normal')).toBe(true);
  x.host.addUser('I ask about the box.');
  x.model.draft('Mira still has the Tin Box. [MIRA]');
  x.model.on('evaluate', (i) => String(i.candidate).includes('[MIRA]'), claim(A, 'still has the Tin Box'));
  expect(await x.engine.runOperation('normal')).toBe(true);
  const c = x.engine.campaign()!;
  const t = x.engine.current!.replay.state.clock.lo;
  c.manualRecords = [...(c.manualRecords || []), { afterMessageId: x.host.chat[2].mid, at: 1, record: {
    recordId: 'rec_rogue', kind: 'world_event', storyTime: { lo: t, hi: t, precision: 'minute' }, sourceRefs: [], factsSetOrUnset: [{ op: 'set', entity_id: 'box', predicate: 'holder', value: B, until: 'lasting' }],
    eventOccurrenceIds: [], visibility: { mode: 'public', knower_ids: [] }, summary: 'A misread record: the box filed with Bo', evidenceKind: 'direct' } }];
  await x.engine.reconcile('t');
  expect(c.recoveryState.status).toBe('conflict');
  expect(x.engine.stuck()).toMatchObject({ kind: 'conflict', index: 4 });
  return x;
}

describe('copilot: a turn whose drafts were all sent back', () => {
  it('CP1 the proposal is run in the turn; the reply waits for the player and is published on approval, with the correction', async () => {
    const x = await stuckTurn();
    x.model.on('copilot', null, fix(C));
    const before = x.host.chat.length;
    const run = x.engine.copilotWish('the box is with Cy');
    await until(() => x.engine.copilot.phase === 'pending');
    const p = x.engine.copilot.proposal!;
    expect(p).toMatchObject({ kind: 'turn', accept: false, round: 1, reply: CY });
    expect(p.lines).toEqual([{ entityId: 'box', name: 'Tin Box', predicate: 'holder', from: 'Mira', to: 'Cy', why: 'the story says so' }]);
    // nothing is out while it waits
    expect(x.host.chat.length).toBe(before);
    expect(x.engine.status.phase).toBe('awaiting');
    expect(x.engine.corrections()).toEqual([]);
    await x.engine.copilotDecide(true);
    await run;
    expect(gmTexts(x).slice(-1)[0]).toBe(CY);
    expect(holder(x)).toBe(C);
    expect(x.engine.campaign()!.recoveryState.status).toBe('ok');
    expect(x.engine.corrections().map((c) => c.statement)).toEqual(['The Tin Box is with cy.']);
    expect(x.engine.campaign()!.manualRecords!.some((m) => m.provisional)).toBe(false);
    expect(x.engine.copilot.phase).toBe('idle');
    // a reload reads the same game
    x.host.reload();
    await x.engine.onChatLoaded();
    expect(x.engine.current!.replay.issue).toBeNull();
    expect(holder(x)).toBe(C);
  });

  it('CP2 refused: no reply is published and nothing of the proposal stays', async () => {
    const x = await stuckTurn();
    x.model.on('copilot', null, fix(C));
    const before = x.host.chat.length;
    const run = x.engine.copilotWish('the box is with Cy');
    await until(() => x.engine.copilot.phase === 'pending');
    await x.engine.copilotDecide(false);
    await run;
    expect(x.host.chat.length).toBe(before);
    expect(x.engine.campaign()!.manualRecords?.some((m) => m.record.correction) || false).toBe(false);
    expect(holder(x)).toBe(A);
    expect(x.engine.copilot.phase).toBe('idle');
  });

  it('CP3 a proposal the turn does not pass with is never shown: the copilot is told why and asked again', async () => {
    const x = await stuckTurn();
    let n = 0;
    x.model.on('copilot', null, () => (++n === 1 ? fix(B) : fix(C)));
    const run = x.engine.copilotWish('fix it');
    await until(() => x.engine.copilot.phase === 'pending');
    expect(x.engine.copilot.proposal).toMatchObject({ round: 2 });
    expect(x.engine.copilot.proposal!.lines[0].to).toBe('Cy');
    const asks = x.model.tasks('copilot');
    expect(asks.length).toBe(2);
    expect(JSON.stringify(asks[1].input.earlier_attempts)).toMatch(/presupposes Tin Box\.holder=\\"cy\\"/);
    // the first proposal left nothing behind
    expect(x.engine.campaign()!.manualRecords!.filter((m) => m.record.correction).length).toBe(1);
    await x.engine.copilotDecide(true);
    await run;
    expect(holder(x)).toBe(C);
  });

  it('CP4 proposals about things that do not exist are refused in code; then the reply is taken as it stands, and its version is recorded', async () => {
    const x = await stuckTurn();
    x.model.on('copilot', null, { diagnosis: 'd', statement: 's', corrections: [{ entity: 'no-such-thing', predicate: 'holder', value: 'cy' }], accept_as_is: false });
    const run = x.engine.copilotWish('fix it');
    await until(() => x.engine.copilot.phase === 'pending');
    expect(x.engine.copilot.proposal).toMatchObject({ accept: true, lines: [], reply: CY });
    expect(JSON.stringify(x.model.tasks('copilot')[1].input.earlier_attempts)).toMatch(/no entity/);
    await x.engine.copilotDecide(true);
    await run;
    expect(gmTexts(x).slice(-1)[0]).toBe(CY);
    expect(holder(x)).toBe(C);
    // the next reply that takes the box to be with Cy passes on its own
    x.host.addUser('And now?');
    expect(await x.engine.runOperation('normal')).toBe(true);
  });

  it('CP5 按原样接受 without the copilot model', async () => {
    const x = await stuckTurn();
    const run = x.engine.copilotWish('', { acceptOnly: true });
    await until(() => x.engine.copilot.phase === 'pending');
    expect(x.model.tasks('copilot').length).toBe(0);
    await x.engine.copilotDecide(true);
    await run;
    expect(holder(x)).toBe(C);
  });
});

describe('copilot: the engine stopped at a message', () => {
  it('CP6 the proposal is tried on a copy: nothing changes until the player approves; then the game goes on', async () => {
    const x = await stuckMessage();
    x.model.on('copilot', null, fix(A));
    await x.engine.copilotWish('Mira has the box');
    expect(x.engine.copilot.phase).toBe('pending');
    expect(x.engine.copilot.proposal).toMatchObject({ kind: 'conflict', messageIndex: 4, accept: false });
    expect(x.engine.copilot.proposal!.lines[0]).toMatchObject({ from: 'Bo', to: 'Mira' });
    expect(x.engine.campaign()!.recoveryState.status).toBe('conflict');
    expect(x.engine.corrections()).toEqual([]);
    await x.engine.copilotDecide(true);
    expect(x.engine.current!.replay.issue).toBeNull();
    expect(x.engine.campaign()!.recoveryState.status).toBe('ok');
    expect(holder(x)).toBe(A);
    x.host.addUser('I go on.');
    expect(await x.engine.runOperation('normal')).toBe(true);
    // taken out again, the engine stops where it did
    await x.engine.undoCorrection(x.engine.corrections()[0].id);
    expect(x.engine.campaign()!.recoveryState.status).toBe('conflict');
  });

  it('CP7 a proposal that does not get the message through is not shown', async () => {
    const x = await stuckMessage();
    let n = 0;
    x.model.on('copilot', null, () => (++n === 1 ? fix(C) : fix(A)));
    await x.engine.copilotWish('fix it');
    expect(x.engine.copilot.proposal).toMatchObject({ round: 2 });
    expect(JSON.stringify(x.model.tasks('copilot')[1].input.earlier_attempts)).toMatch(/still cannot follow/);
    await x.engine.copilotDecide(false);
    expect(x.engine.campaign()!.recoveryState.status).toBe('conflict');
    expect(x.engine.corrections()).toEqual([]);
  });

  it('CP8 按原样接受: the message is taken as it stands, its version recorded, and it stays so when read again', async () => {
    const x = await stuckMessage();
    await x.engine.copilotWish('', { acceptOnly: true });
    expect(x.engine.copilot.proposal).toMatchObject({ accept: true, lines: [] });
    await x.engine.copilotDecide(true);
    expect(x.engine.current!.replay.issue).toBeNull();
    expect(holder(x)).toBe(A);
    x.host.reload();
    await x.engine.onChatLoaded();
    expect(x.engine.current!.replay.issue).toBeNull();
  });

  it('CP9 a proposal waiting while the conversation is changed no longer applies', async () => {
    const x = await stuckMessage();
    x.model.on('copilot', null, fix(A));
    await x.engine.copilotWish('Mira has the box');
    x.host.addUser('Something else.');
    await x.engine.copilotDecide(true);
    expect(x.engine.copilot.phase).toBe('failed');
    expect(x.engine.corrections()).toEqual([]);
  });
});

describe('copilot: what a proposal may name', () => {
  it('CP10 entities, predicates and values are checked; one error refuses the whole proposal', async () => {
    const x = await stuckMessage();
    const idx = x.engine.current!.index;
    const one = (c: any, accept = false) => checkProposal(idx, { diagnosis: '', corrections: [c].flat(), accept_as_is: accept });
    expect(one({ entity: 'Tin Box', predicate: 'holder', value: 'Mira' }).deltas).toEqual([{ op: 'set', entity_id: 'box', predicate: 'holder', value: 'mira', until: 'lasting' }]);
    expect(one({ entity: 'box', predicate: 'holder', value: 'nobody' }).errors[0]).toMatch(/must be an entity id/);
    expect(one({ entity: 'box', predicate: 'no-such', value: 'x' }).errors[0]).toMatch(/no predicate/);
    expect(one({ entity: 'box', predicate: 'holder', value: 'bo' }).errors[0]).toMatch(/already recorded/);
    expect(one({ entity: 'mira', predicate: 'holder', value: null }).errors[0]).toMatch(/nothing to remove/);
    expect(one([{ entity: 'box', predicate: 'holder', value: 'mira' }, { entity: 'ghost', predicate: 'holder', value: 'mira' }])).toMatchObject({ deltas: [], lines: [] });
    expect(one([]).errors[0]).toMatch(/changes nothing/);
    expect(one([], true).errors).toEqual([]);
  });
  it('CP11 what a HARD event that has not happened results in is never set by a correction', async () => {
    const y = makeEngine();
    await y.engine.bind(withBox(), { startTick: tick(0, 8, 0), mode: 'new' });
    await y.engine.reconcile('t');
    const r = checkProposal(y.engine.current!.index, { diagnosis: '', corrections: [{ entity: 'conflict', predicate: 'active', value: true }], accept_as_is: false });
    expect(r.errors[0]).toMatch(/result of the HARD event/);
    expect(r.deltas).toEqual([]);
  });
});

describe('a fact corrected by hand (the inspector), without a model', () => {
  const calls = (x: X) => x.model.tasks('copilot').length;
  it('CP12 not stuck: recorded after the last message, by name or id, and undone whole', async () => {
    const x = makeEngine();
    await x.engine.bind(withBox(), { startTick: tick(4, 19, 0), mode: 'new' });
    await x.engine.reconcile('t');
    x.host.addUser('I look.');
    x.model.draft('Mira picks up the Tin Box. [GIVE]');
    x.model.on('evaluate', (i) => String(i.candidate).includes('[GIVE]'), give(A, 'picks up the Tin Box'));
    expect(await x.engine.runOperation('normal')).toBe(true);
    expect(await x.engine.correctByHand([{ entityId: 'box', predicate: 'holder', text: ' Cy ' }])).toBe('recorded');
    expect(holder(x)).toBe(C);
    expect(x.engine.corrections()[0].statement).toBe('Tin Box · holder: Mira → Cy');
    expect(calls(x)).toBe(0);
    // what is not a real thing, or changes nothing, is refused and nothing is recorded
    await expect(x.engine.correctByHand([{ entityId: 'box', predicate: 'holder', text: 'Nobody Known' }])).rejects.toThrow(/entity id/);
    await expect(x.engine.correctByHand([{ entityId: 'box', predicate: 'holder', text: 'cy' }])).rejects.toThrow(/changes nothing/);
    expect(x.engine.corrections().length).toBe(1);
    x.host.reload();
    await x.engine.onChatLoaded();
    expect(holder(x)).toBe(C);
    // a fact removed, then all taken out again
    expect(await x.engine.correctByHand([{ entityId: 'box', predicate: 'holder', text: null }])).toBe('recorded');
    expect(factAt(x.engine.current!.replay.state, 'box', 'holder').known).toBe(false);
    for (const c of x.engine.corrections()) await x.engine.undoCorrection(c.id);
    expect(holder(x)).toBe(A);
  });

  it('CP13 stopped at a message: tried on a copy and waiting for approval; a change the engine cannot go on with changes nothing', async () => {
    const x = await stuckMessage();
    await expect(x.engine.correctByHand([{ entityId: 'box', predicate: 'holder', text: 'Cy' }])).rejects.toThrow(/still cannot follow/);
    expect(x.engine.corrections()).toEqual([]);
    expect(x.engine.campaign()!.recoveryState.status).toBe('conflict');
    expect(await x.engine.correctByHand([{ entityId: 'box', predicate: 'holder', text: 'Mira' }])).toBe('pending');
    expect(x.engine.copilot.proposal).toMatchObject({ kind: 'conflict', accept: false });
    expect(x.engine.corrections()).toEqual([]);
    await x.engine.copilotDecide(true);
    expect(x.engine.campaign()!.recoveryState.status).toBe('ok');
    expect(holder(x)).toBe(A);
    expect(calls(x)).toBe(0);
  });

  it('CP14 a turn whose drafts were sent back: the change is run in the turn and the reply waits', async () => {
    const x = await stuckTurn();
    const run = x.engine.correctByHand([{ entityId: 'box', predicate: 'holder', text: 'cy' }]);
    await until(() => x.engine.copilot.phase === 'pending');
    expect(x.engine.copilot.proposal).toMatchObject({ kind: 'turn', reply: CY });
    await x.engine.copilotDecide(true);
    expect(await run).toBe('recorded');
    expect(gmTexts(x).slice(-1)[0]).toBe(CY);
    expect(holder(x)).toBe(C);
    expect(calls(x)).toBe(0);
  });
});
