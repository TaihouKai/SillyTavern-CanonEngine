/**
 * Copilot (许愿) through the real UI: a turn whose every draft is sent back, the 许愿 button in the status bar, the
 * dialog, a proposal the engine tried (the reply waits), approval; then the engine stopped at a message and
 * 按原样接受. Model outputs come from the mock server.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, openST, connect, sleep, newChat, bind, packText, send, chat, engineState, mock, check, waitIdle, taskLogs, ROOT } from './lib.mjs';

const OUT = join(ROOT, 'tests', 'e2e', 'out');
mkdirSync(OUT, { recursive: true });
const results = [];
const tick = (d, h, m = 0) => d * 1440 + h * 60 + m;
const { browser, page, consoleLines } = await launch();
const shot = (name) => page.screenshot({ path: join(OUT, `copilot-${name}.png`) });
const DEAD = 'Mira 早已不在人世，诊所的门锁着。DEAD_G';
const cp = () => page.evaluate(() => { const v = window.CanonEngine.engine.copilot; return { phase: v.phase, message: v.message, proposal: v.proposal || null, refusals: v.refusals || [] }; });
const dialog = () => page.$eval('#canon-copilot', (e) => e.innerText).catch(() => '');

try {
  await mock('/reset', {});
  await openST(page);
  await newChat(page);
  await bind(page, packText(), tick(0, 8));
  // ---- a turn that cannot pass: every draft takes Mira to be dead, the books say she is alive ----
  await mock('/control', {
    mainQueue: Array(12).fill(DEAD),
    taskRules: [{ task: 'evaluate', match: 'DEAD_G', patch: { state_claims: [{ entity_id: 'mira', predicate: 'alive', value: false, quote: '早已不在人世', at: null }] } }],
    clearLogs: true,
  });
  await send(page, '我去诊所找 Mira。');
  let st = await engineState(page);
  const n0 = (await chat(page)).length;
  check(results, 'Setup: every draft was sent back; the turn failed', st.status.phase === 'error' && !(await chat(page)).some((m) => m.mes?.includes('DEAD_G')), JSON.stringify(st.status).slice(0, 300));
  const btn = await page.$('.canon-status [data-act="copilot"]');
  check(results, 'CP-UI1 the status bar offers 许愿 when the game is stuck', !!btn);
  await btn.click();
  await shot('01-dialog');
  const d0 = await dialog();
  check(results, 'CP-UI2 the dialog says where it is stuck and takes a wish', /presupposes/.test(d0) && !!(await page.$('#canon-copilot .canon-wish')), d0.slice(0, 300));
  // ---- first proposal names nothing real, the second is right: only the second is shown ----
  await mock('/control', { addTaskRules: [
    { task: 'copilot', once: true, response: { diagnosis: '记错了。', statement: 'x', corrections: [{ entity: 'nobody-here', predicate: 'alive', value: false }], accept_as_is: false } },
    { task: 'copilot', response: { diagnosis: '账上把 Mira 记成活着，故事里她已经去世。', statement: 'Mira 已经去世。', corrections: [{ entity: 'mira', predicate: 'alive', value: false, why: '故事里这么写' }], accept_as_is: false } },
  ] });
  await page.fill('#canon-copilot .canon-wish', 'Mira 在这局里已经死了，按这个来。');
  await page.click('#canon-copilot [data-c="wish"]');
  await page.waitForFunction(() => window.CanonEngine.engine.copilot.phase === 'pending', null, { timeout: 120000, polling: 200 });
  await page.waitForTimeout(500);
  await shot('02-pending');
  const v = await cp();
  const d1 = await dialog();
  check(results, 'CP-UI3 a proposal is shown only after the engine ran the turn with it: the reply that passed waits with it', v.proposal?.kind === 'turn' && v.proposal.reply === DEAD && v.proposal.lines.length === 1 && /Mira 已经去世/.test(d1) && /DEAD_G/.test(d1), JSON.stringify(v.proposal).slice(0, 400));
  check(results, 'CP-UI4 nothing is published while it waits', (await chat(page)).length === n0 && (await engineState(page)).status.phase === 'awaiting');
  const asks = await taskLogs('copilot');
  check(results, 'CP-UI5 the refused proposal went back to the copilot with the reason', asks.length === 2 && /no entity/.test(JSON.stringify(asks[1].input.earlier_attempts)) && asks[1].input.wish.includes('已经死了'), `${asks.length}`);
  await page.click('#canon-copilot [data-c="approve"]');
  await waitIdle(page);
  await page.waitForFunction(() => window.CanonEngine.engine.copilot.phase === 'idle', null, { timeout: 60000 });
  st = await engineState(page);
  const msgs = await chat(page);
  check(results, 'CP-UI6 approved: the reply is out, the correction is recorded, the game is no longer stuck', msgs.length === n0 + 1 && msgs[msgs.length - 1].mes.includes('DEAD_G') && st.facts['mira|alive'] === false && st.status.phase === 'idle', JSON.stringify({ n: msgs.length, f: st.facts['mira|alive'], s: st.status.phase }));
  await page.waitForTimeout(400);
  await shot('03-approved');
  const d2 = await dialog();
  check(results, 'CP-UI7 the correction is listed with 撤销', /Mira 已经去世/.test(d2) && !!(await page.$('#canon-copilot [data-c="undo"]')), d2.slice(0, 300));
  await page.click('#canon-copilot [data-c="close"]');
  // ---- the next turn goes through on its own ----
  await mock('/control', { mainQueue: ['你在门口站了一会儿。NEXT_G'], clearLogs: true });
  await send(page, '我在门口站一会儿。');
  check(results, 'CP-UI8 play goes on after the correction', (await chat(page)).some((m) => m.mes?.includes('NEXT_G')));
  // ---- a reload keeps it ----
  await page.evaluate(async () => { const m = await import('/script.js'); await m.saveChat(); });
  const ref = await page.evaluate(() => ({ chatId: SillyTavern.getContext().getCurrentChatId(), characterId: SillyTavern.getContext().characterId }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!window.CanonEngine?.engine, null, { timeout: 90000 });
  await sleep(2000);
  await page.evaluate(async (ref) => {
    const ctx = SillyTavern.getContext();
    if (String(ctx.characterId) !== String(ref.characterId)) await ctx.selectCharacterById(Number(ref.characterId));
    await new Promise((r) => setTimeout(r, 1000));
    if (ctx.getCurrentChatId() !== ref.chatId) await SillyTavern.getContext().openCharacterChat(ref.chatId);
  }, ref);
  await page.waitForFunction(() => !!SillyTavern.getContext().chatMetadata?.canonEngine && !!window.CanonEngine.engine.current, null, { timeout: 60000, polling: 300 });
  await connect(page);
  await sleep(2000);
  await waitIdle(page);
  st = await engineState(page);
  check(results, 'CP-UI9 after a reload the correction is still in force and nothing is stuck', st.facts['mira|alive'] === false && st.status.phase === 'idle' && await page.evaluate(() => window.CanonEngine.engine.corrections().length === 1), JSON.stringify(st.status).slice(0, 200));

  // ---- refused: nothing stays ----
  await mock('/control', {
    mainQueue: Array(12).fill('Mira 向你招手，她看起来很精神。ALIVE_G'),
    taskRules: [
      { task: 'evaluate', match: 'ALIVE_G', patch: { state_claims: [{ entity_id: 'mira', predicate: 'alive', value: true, quote: '向你招手', at: null }] } },
      { task: 'copilot', response: { diagnosis: 'd', statement: 'Mira 还活着。', corrections: [{ entity: 'mira', predicate: 'alive', value: true }], accept_as_is: false } },
    ],
    clearLogs: true,
  });
  await send(page, '我回头看。');
  const n1 = (await chat(page)).length;
  await page.click('.canon-status [data-act="copilot"]');
  await page.click('#canon-copilot [data-c="wish"]');
  await page.waitForFunction(() => window.CanonEngine.engine.copilot.phase === 'pending', null, { timeout: 120000, polling: 200 });
  await page.click('#canon-copilot [data-c="refuse"]');
  await waitIdle(page);
  await page.waitForFunction(() => window.CanonEngine.engine.copilot.phase === 'idle', null, { timeout: 60000 });
  st = await engineState(page);
  check(results, 'CP-UI10 refused: no reply, no correction, the books as before', (await chat(page)).length === n1 && st.facts['mira|alive'] === false && await page.evaluate(() => window.CanonEngine.engine.corrections().length === 1 && !window.CanonEngine.engine.campaign().manualRecords.some((m) => m.provisional)), JSON.stringify({ n: (await chat(page)).length, n1 }));
  // ---- 按原样接受 ----
  await page.click('#canon-copilot [data-c="accept"]').catch(async () => { await page.click('.canon-status [data-act="copilot"]'); await page.click('#canon-copilot [data-c="accept"]'); });
  await page.waitForFunction(() => window.CanonEngine.engine.copilot.phase === 'pending', null, { timeout: 120000, polling: 200 });
  const va = await cp();
  await shot('04-accept');
  await page.click('#canon-copilot [data-c="approve"]');
  await waitIdle(page);
  await page.waitForFunction(() => window.CanonEngine.engine.copilot.phase === 'idle', null, { timeout: 60000 });
  st = await engineState(page);
  check(results, 'CP-UI11 按原样接受: the reply is out as written and its version is recorded', va.proposal?.accept === true && (await chat(page)).slice(-1)[0].mes.includes('ALIVE_G') && st.facts['mira|alive'] === true && st.status.phase === 'idle', JSON.stringify({ a: va.proposal?.accept, f: st.facts['mira|alive'], s: st.status.phase }));
  // ---- a fact corrected by hand in the inspector (no model) ----
  const asked = (await taskLogs('copilot')).length;
  await page.evaluate(() => document.getElementById('canon-copilot')?.remove());
  if (!(await page.$('#canon-inspector'))) await page.click('.canon-status [data-act="inspect"]');
  await page.waitForSelector('#canon-inspector [data-tab="facts"]', { timeout: 15000 });
  await page.click('#canon-inspector [data-tab="facts"]');
  await page.click('#canon-inspector [data-act="fact-edit"][data-e="mira"][data-p="alive"]');
  await page.selectOption('#canon-inspector .ci-fact-val', 'false');
  await shot('05-hand');
  await page.click('#canon-inspector [data-act="fact-save"]');
  await page.waitForFunction(() => window.CanonEngine.engine.corrections().length === 2, null, { timeout: 30000, polling: 200 });
  await waitIdle(page);
  st = await engineState(page);
  const listed = await page.textContent('#canon-inspector .ci-scroll');
  check(results, 'CP-UI12 当前事实: a fact corrected by hand is recorded at once, without the model, and listed', st.facts['mira|alive'] === false && /alive/.test(listed || '') && !!(await page.$('#canon-inspector [data-act="fact-undo"]')) && (await taskLogs('copilot')).length === asked, JSON.stringify({ f: st.facts['mira|alive'] }));
  await page.click('#canon-inspector [data-act="fact-undo"]');
  await page.waitForFunction(() => window.CanonEngine.engine.corrections().length === 1, null, { timeout: 30000, polling: 200 });
  await waitIdle(page);
  st = await engineState(page);
  check(results, 'CP-UI13 撤销 in the inspector takes the correction out again', st.facts['mira|alive'] === true && st.status.phase === 'idle', JSON.stringify({ f: st.facts['mira|alive'], s: st.status.phase }));
  const errs = consoleLines.filter((l) => /Uncaught|TypeError|ReferenceError/.test(l) && !/Horae|TavernHelper/.test(l));
  check(results, 'No script errors in the page console (other extensions aside)', errs.length === 0, errs.slice(0, 3).join(' | '));
} catch (e) {
  console.error('FATAL', e);
  results.push({ name: 'FATAL', pass: false, detail: String(e?.stack || e).slice(0, 800) });
  try { await shot('fatal'); } catch { /* ignore */ }
} finally {
  writeFileSync(join(OUT, 'copilot-results.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 1));
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.pass ? '' : `  — ${r.detail}`}`);
  console.log(`\n${results.filter((r) => r.pass).length}/${results.length} passed`);
  await browser.close();
}
