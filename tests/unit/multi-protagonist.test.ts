// MP: several player characters in one game (HostPort.personas): each has its own profile, entity and seed.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeEngine, tick } from './fake';
import { ROOT } from './helpers';

const demo = readFileSync(join(ROOT, 'examples', 'demo', 'demo.canon.json'), 'utf8');
const VERA = { name: 'Vera', description: 'Vera runs a tea house at the harbor.' };
const OSK = { name: 'Osk', description: 'Osk is a ferryman who works the night crossings.', key: 'osk', controller: 'second' };
const profile = (name: string, summary: string) => ({ player: { name, aliases: [], summary, public_identity: summary }, affiliations: [], places: [], resources: [], goals: [], relationships: [], knowers: [], uncertain: [] });

async function setup(personas: any[]) {
  const x = makeEngine();
  (x.host as any).persona = () => personas[0];
  (x.host as any).personas = () => personas;
  x.model.on('profile', (i) => i.persona.name === 'Vera', profile('Vera', 'owner of a dockside tea house'));
  x.model.on('profile', (i) => i.persona.name === 'Osk', profile('Osk', 'a night ferryman'));
  await x.engine.bind(demo, { startTick: tick(1, 9, 30), mode: 'new' });
  await x.engine.reconcile('test');
  return x;
}
async function turn(x: Awaited<ReturnType<typeof setup>>, user: string, draft: string, evalPatch: any = {}) {
  x.host.addUser(user);
  x.model.draft(draft);
  x.model.on('evaluate', (i) => String(i.candidate).includes(draft.slice(-6)), evalPatch);
  return x.engine.runOperation('normal');
}

describe('several player characters', () => {
  it('MP1 two Personas: two profiles, two entities, the lead first; one Persona is as before', async () => {
    const x = await setup([VERA, OSK]);
    await turn(x, 'I open the tea house.', 'The shutters go up.');
    const ps = x.engine.protagonists();
    expect(ps.map((p) => [p.profile.personaName, p.who])).toEqual([['Vera', undefined], ['Osk', 'osk']]);
    expect(x.engine.playerProfile()!.profile.personaName).toBe('Vera');
    const idx = x.engine.current!.index;
    expect(idx.playerIds).toEqual(ps.map((p) => p.profile.playerId));
    expect(idx.playerId).toBe(ps[0].profile.playerId);
    expect(idx.isPlayer(ps[1].profile.playerId)).toBe(true);
    expect(idx.isPlayer('mira')).toBe(false);
    expect(idx.entityName(ps[1].profile.playerId)).toBe('Osk');
    expect(x.model.tasks('profile')).toHaveLength(2);
    await turn(x, 'I pour the tea.', 'Steam rises.');
    expect(x.model.tasks('profile')).toHaveLength(2); // each read once

    const one = await setup([VERA]);
    await turn(one, 'I open the tea house.', 'The shutters go up.');
    expect(one.engine.protagonists()).toHaveLength(1);
    expect(one.engine.current!.index.playerIds).toHaveLength(1);
  });

  it('MP3 the reviewer and the game master are told of each; one player character changes no prompt', async () => {
    const x = await setup([VERA, OSK]);
    await turn(x, 'I open the tea house. Osk ties up his ferry.', 'The shutters go up.');
    const [vera, osk] = x.engine.protagonists().map((p) => p.profile.playerId);
    const ev = x.model.tasks('evaluate').slice(-1)[0];
    expect(ev.input.player_characters).toEqual([`${vera} | Vera | the player`, `${osk} | Osk | second`]);
    expect(ev.input.player_entity).toEqual({ id: vera, name: 'Vera' });
    expect(ev.messages[0].content).toMatch(/SEVERAL PLAYER CHARACTERS/);
    expect(ev.input.registry.entities.join(' ')).toContain(osk);
    const ctx = String(x.model.tasks('draft').slice(-1)[0].input.engineContext);
    expect(ctx).toMatch(/PLAYER CHARACTERS: this game has 2 player characters: Vera \[rt\.player\.[^\]]+\], Osk \[rt\.player\./);
    expect(ctx).toMatch(/PLAYER IN THIS WORLD — Osk \(another player character/);
    expect(ctx).toContain('a night ferryman');

    const one = await setup([VERA]);
    await turn(one, 'I open the tea house.', 'The shutters go up.');
    const ev1 = one.model.tasks('evaluate').slice(-1)[0];
    expect(ev1.input.player_characters).toBeUndefined();
    expect(ev1.messages[0].content).not.toMatch(/SEVERAL PLAYER CHARACTERS/);
    expect(String(one.model.tasks('draft').slice(-1)[0].input.engineContext)).not.toMatch(/PLAYER CHARACTERS:/);
  });

  it('MP4 a grudge is held against one of them, and comes for that one', async () => {
    const x = await setup([VERA, OSK]);
    await turn(x, 'I open the tea house.', 'The shutters go up.');
    const [vera, osk] = x.engine.protagonists().map((p) => p.profile.playerId);
    await turn(x, 'Osk refuses to ferry Mira across.', 'Mira glares at Osk. "You will regret this, ferryman."',
      { grudges: [{ who: 'mira', why: 'he refused her the crossing', quote: 'You will regret this, ferryman.', comes: null, target: osk }] });
    const st = x.engine.current!.replay.state;
    expect(st.hostility.grudges.map((g) => [g.holder, g.target])).toEqual([['mira', osk]]);
    // the same holder may hold another against the lead: both stand
    await turn(x, 'I laugh at Mira.', 'Mira turns on Vera. "And you — I will not forget this."',
      { grudges: [{ who: 'mira', why: 'she laughed at her', quote: 'I will not forget this.', comes: null }] });
    const st2 = x.engine.current!.replay.state;
    expect(st2.hostility.grudges.map((g) => [g.holder, g.target])).toEqual([['mira', osk], ['mira', vera]]);
    expect(x.model.tasks('evaluate').slice(-1)[0].input.grudges_now).toEqual([{ who: 'mira | Mira', why: 'he refused her the crossing', target: 'Osk' }]);
  });

  it('MP5 what someone comes to know is about one of them', async () => {
    const x = await setup([VERA, OSK]);
    await turn(x, 'I open the tea house.', 'The shutters go up.');
    const [vera, osk] = x.engine.protagonists().map((p) => p.profile.playerId);
    await turn(x, 'Osk shows Mira his smuggling hold.', 'Mira looks into the hold under the ferry deck and nods slowly.',
      { player_knowers: [{ who: 'Mira', existing_id: 'mira', level: 'secrets', about: 'the hold under the ferry deck', basis: 'play', quote: 'Mira looks into the hold under the ferry deck', player: osk }] });
    const st = x.engine.current!.replay.state;
    expect(st.ties.map((t) => [t.who, t.subject])).toEqual([['mira', osk]]);
    await turn(x, 'I wait.', 'Nothing stirs.');
    const ctx = String(x.model.tasks('draft').slice(-1)[0].input.engineContext);
    const [leadPart, oskPart] = ctx.split('PLAYER IN THIS WORLD — Osk');
    expect(oskPart).toContain('the hold under the ferry deck');
    expect(leadPart).not.toContain('the hold under the ferry deck');
    expect(vera).not.toBe(osk);
  });

  it('MP2 a player character who joins later enters the world from then on', async () => {
    const personas: any[] = [VERA];
    const x = await setup(personas);
    await turn(x, 'I open the tea house.', 'The shutters go up.');
    expect(x.engine.current!.index.playerIds).toHaveLength(1);
    personas.push(OSK);
    await turn(x, 'Osk ties up his ferry outside.', 'The rope creaks.');
    const ps = x.engine.protagonists();
    expect(ps).toHaveLength(2);
    expect(ps[1].afterMessageId).not.toBeNull();
    expect(x.engine.current!.index.playerIds).toEqual(ps.map((p) => p.profile.playerId));
  });
});
