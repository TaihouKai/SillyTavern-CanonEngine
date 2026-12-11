// Keeps the engine apart from its hosts: src/core imports nothing outside src/core (and the schemas) and uses no host globals
// (SillyTavern, its scripts, jQuery, toastr); a host (src/hosts/*) and the site's demo use the core only through
// src/core/index.ts. Run by npm run build and npm test.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const root = process.cwd();
const rel = (p) => relative(root, p).split(sep).join('/');
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.ts$/.test(f) && !/\.d\.ts$/.test(f) ? [p] : []; });
// import/export statements (static, re-exports, side-effect imports) and import('...') in types or code
const specs = (src) => [
  ...[...src.matchAll(/^\s*(?:import|export)\b[^;'"`]*?\bfrom\s*['"]([^'"]+)['"]/gm)].map((m) => m[1]),
  ...[...src.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)].map((m) => m[1]),
  ...[...src.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]),
];
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
const problems = [];

for (const f of walk('src/core')) {
  const src = readFileSync(f, 'utf8');
  for (const s of specs(src)) {
    if (!s.startsWith('.')) { if (!/^node:/.test(s)) problems.push(`${rel(f)}: imports package "${s}" (the core bundles no packages)`); else problems.push(`${rel(f)}: imports "${s}" (the core runs in any JavaScript host)`); continue; }
    const target = rel(resolve(dirname(f), s));
    // the task and pack schemas (schemas/) are the engine's own contracts
    if (!target.startsWith('src/core/') && !target.startsWith('schemas/')) problems.push(`${rel(f)}: imports ${target}, outside the core`);
  }
  const body = code(src);
  for (const [re, what] of [[/\bSillyTavern\s*\./, 'the SillyTavern global'], [/['"`]\/scripts?\//, 'a SillyTavern script path'], [/\bjQuery\b|\$\(\s*['"`]/, 'jQuery'], [/\btoastr\b/, 'toastr'], [/\bgetContext\(\)/, 'getContext()']]) {
    if (re.test(body)) problems.push(`${rel(f)}: uses ${what}`);
  }
}
for (const f of [...walk('src/hosts'), ...walk('site/src')]) {
  for (const s of specs(readFileSync(f, 'utf8'))) {
    if (!s.startsWith('.')) continue;
    const target = rel(resolve(dirname(f), s));
    if (target.startsWith('src/core/') && target !== 'src/core/index' && target !== 'src/core/index.ts') problems.push(`${rel(f)}: imports ${target}; a host uses the core through src/core/index.ts`);
  }
}
// 条目的属性 (aspects): an entity's aspects are read only through the readers of src/core/domain/aspects.ts, each
// module naming the kinds it reads (aspectReader). Raw access is the aspect module's own, the pack lint's (the combat
// section is checked with what the entities have) and the Persona read's, which writes the player character's.
// (world.ts and the kernel entry hand a definition's aspects on as written; they read none)
const ASPECTS_RAW = ['src/core/domain/aspects.ts', 'src/core/combat/graph.ts', 'src/core/runtime/integration.ts', 'src/core/domain/world.ts', 'src/core/kernel.ts'];
for (const f of walk('src/core')) {
  if (ASPECTS_RAW.includes(rel(f)) || rel(f).startsWith('src/core/generated/')) continue;
  if (/\.aspects\b/.test(code(readFileSync(f, 'utf8')))) problems.push(`${rel(f)}: reads an entity's aspects directly; use a reader (aspectReader / aspectWritten in src/core/domain/aspects.ts) naming the kinds it reads`);
}
// Feature modules: 战斗 (src/core/combat), 主动敌对 (src/core/hostility) and NSFW 场景 (src/core/nsfw). The rest of the core uses each through its
// index.ts. Only the domain layer reaches their pure parts directly (pack loading indexes the combat graph, the reducer
// replays the changes), and the prompt registry their prompt text. A module does not reach into the engine, the gate
// or the UI, and uses another module through that one's index.ts too.
const MODULES = {
  combat: { 'src/core/combat/graph': ['src/core/domain/'], 'src/core/combat/state': ['src/core/domain/'], 'src/core/combat/prompts': ['src/core/runtime/prompts.ts'] },
  hostility: { 'src/core/hostility/state': ['src/core/domain/'], 'src/core/hostility/prompts': ['src/core/runtime/prompts.ts'] },
  nsfw: {},
};
for (const f of walk('src/core')) {
  const from = rel(f);
  for (const s of specs(readFileSync(f, 'utf8'))) {
    if (!s.startsWith('.')) continue;
    const target = rel(resolve(dirname(f), s)).replace(/\.ts$/, '');
    for (const [m, direct] of Object.entries(MODULES)) {
      const dir = `src/core/${m}/`;
      if (from.startsWith(dir)) {
        if (/^src\/core\/(runtime\/(engine|gate)|ui\/)/.test(target)) problems.push(`${from}: imports ${target}; the ${m} module does not reach into the engine, the gate or the UI`);
        continue;
      }
      if (!target.startsWith(dir) || target === `${dir}index`) continue;
      if (!(direct[target] || []).some((p) => from.startsWith(p))) problems.push(`${from}: imports ${target}; the core uses ${m} through ${dir}index.ts`);
    }
  }
}
// The general engine (src/core/api.ts: the kernel and its reasoning steps) knows no original story, no player, no
// chat and no host: the code it is built from (what its entry imports, and what those import; type-only imports
// carry no code) is the files below and nothing else. A history pack and its timeline, the session, the combat,
// hostility and other modules are built on it, never the other way. (combat/graph.ts: a world's setting graph is
// part of its definition.)
const KERNEL = new Set(['api', 'kernel', 'reasoning', 'generated/kernel-validators.js', 'combat/graph',
  ...['types', 'util', 'values', 'time', 'frames', 'aspects', 'world', 'delta', 'names', 'address', 'reducer', 'consequences', 'world-query'].map((f) => `domain/${f}`)].map((f) => `src/core/${f}`));
const seen = new Set();
const queue = ['src/core/api'];
while (queue.length) {
  const f = queue.pop();
  if (seen.has(f)) continue;
  seen.add(f);
  if (!KERNEL.has(f)) { if (!f.startsWith('schemas/')) problems.push(`${f}: is built into the general engine (reached from src/core/api.ts); the kernel imports no pack, session or module code`); continue; }
  if (f.endsWith('.js')) continue;
  const src = readFileSync(`${f}.ts`, 'utf8');
  for (const m of src.matchAll(/^\s*(?:import|export)\b([^;'"`]*?)\bfrom\s*['"]([^'"]+)['"]/gm)) {
    if (/^\s*type\b/.test(m[1]) || !m[2].startsWith('.')) continue;
    queue.push(rel(resolve(dirname(`${f}.ts`), m[2])));
  }
}
if (problems.length) { console.error('Boundary problems:\n  ' + problems.join('\n  ')); process.exit(1); }
console.log(`boundary ok: src/core stands alone; hosts use src/core/index.ts; ${Object.keys(MODULES).join(', ')} are used through their index.ts; the general engine is built from ${seen.size} files of its own`);
