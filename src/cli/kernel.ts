// canon-kernel: the general engine for callers that are not JavaScript. One JSON request in (a file, or standard
// input), one JSON answer out. No state is kept: every request carries the world and the whole ledger.
// Usage: node dist/canon-kernel-cli.mjs [request.json] < request.json
//
// Request:  { "world": <WorldDef>, "entries": [<Entry>...], "ask": [ { "op": "<name>", "args": [...] }, ... ] }
// Answer:   { "api": "<API_VERSION>", "ok": true, "now": <clock>, "answers": [ ... one per ask ... ] }
//           { "api": "<API_VERSION>", "ok": false, "error": { "code": "...", "message": "..." } }
// ops: every function of `query` by its name (fact, history, entity, who, event, recall, grudges, consequences, due,
// knowsOf, knowledge, now) with the arguments after the state; "read.prepare" (args: [ReadInput]) gives the step to send to a model,
// "read.accept" (args: [step, the model's answer, {cut: true} when the provider said it stopped at the token limit]) gives entries to append; "foresee.prepare" (args: [ForeseeInput])
// and "foresee.accept" likewise, for what will come of events.
import { readFileSync } from 'node:fs';
import { API_VERSION, createWorld, reduce, query, read, foresee, type Entry, type WorldDef } from '../core/kernel/api';

interface Ask { op: string; args?: unknown[] }
function run(text: string): unknown {
  const req = JSON.parse(text) as { world?: WorldDef; entries?: Entry[]; ask?: Ask[] };
  const state = reduce(createWorld(req.world || {}), req.entries || []);
  const answers = (req.ask || []).map((a) => {
    const args = Array.isArray(a.args) ? a.args : [];
    if (a.op === 'read.prepare') return read.prepare(state, args[0] as Parameters<typeof read.prepare>[1]);
    if (a.op === 'read.accept') return read.accept(state, args[0] as Parameters<typeof read.accept>[1], String(args[1] ?? ''), (args[2] || {}) as Parameters<typeof read.accept>[3]);
    if (a.op === 'foresee.prepare') return foresee.prepare(state, (args[0] || {}) as Parameters<typeof foresee.prepare>[1]);
    if (a.op === 'foresee.accept') return foresee.accept(state, args[0] as Parameters<typeof foresee.accept>[1], String(args[1] ?? ''), (args[2] || {}) as Parameters<typeof foresee.accept>[3]);
    const f = (query as unknown as Record<string, (...x: unknown[]) => unknown>)[a.op];
    if (typeof f !== 'function' || !Object.prototype.hasOwnProperty.call(query, a.op)) throw Object.assign(new Error(`unknown op "${a.op}"`), { code: 'invalid_input' });
    return f(state, ...args) ?? null;
  });
  return { api: API_VERSION, ok: true, now: query.now(state), answers };
}

const file = process.argv[2];
let out: unknown;
try { out = run(readFileSync(file && file !== '-' ? file : 0, 'utf8')); }
catch (e) { out = { api: API_VERSION, ok: false, error: { code: (e as { kind?: string; code?: string }).kind || (e as { code?: string }).code || 'invalid_input', message: (e as Error).message } }; process.exitCode = 1; }
process.stdout.write(JSON.stringify(out) + String.fromCharCode(10));
