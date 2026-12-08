# Canon Engine kernel: narrative memory and reasoning for any host

The kernel is the part of Canon Engine that does not know about SillyTavern, about history packs, or about a
"player". It keeps what happened in a story as a ledger and answers questions about it: what is true now, what was
true then, who knows what, who holds a grudge against whom and when they come, what from the past matters to the
scene at hand. It can also read a piece of story text into ledger entries, with a language model that **you** call.

- Pure functions: entries in, state and answers out. The kernel stores nothing and calls nothing.
- No network, no packages, no globals. One file: [`dist/canon-kernel.mjs`](../dist/canon-kernel.mjs).
- Not JavaScript? [`dist/canon-kernel-cli.mjs`](../dist/canon-kernel-cli.mjs) takes a JSON request and prints a JSON answer.
- A runnable example: [`examples/minimal-host/story.mjs`](../examples/minimal-host/story.mjs) (`node examples/minimal-host/story.mjs`).

Interface version: `API_VERSION` (now `0.1.x`). See [Stability](#stability).

## Getting it

There is no npm package. Take the built file from this repository (it has no dependencies):

```js
import { createWorld, reduce, query, read, API_VERSION } from './canon-kernel.mjs';
```

It runs in Node 18+ and in browsers. To build it yourself: `npm install && npm run build`.

## Concepts

**World.** Who and what there is, and which kinds of facts are kept. You define it once with `createWorld`:
entities (people, places, objects, organizations: an id, a name, aliases) and predicates (a fact kind: an id and a
value type). The world does not change; what happens in the story is in the ledger.

**Ledger.** An array of entries that **you** keep (in memory, a file, a database row). An entry says one thing:
an event happened, a fact changed, time passed, someone learned of something, someone took up a grudge. Entries are
applied in order. To undo, drop entries and reduce again: nothing is ever stored in the kernel.

**State.** `reduce(world, entries)` gives the state: everything the queries read. It is derived; you can always
rebuild it. Reducing the same entries always gives the same state.

**Time.** A number of ticks. What a tick is (a minute, a turn, a day) is yours to decide; the kernel only compares
and adds. An entry's `at` moves the clock forward, never back.

**Facts.** A fact is `entity.predicate = value` from some time on. A change may say how long it lasts
(`lasting`, or `{ ticks: n }`: after that the fact is what it was before). Every answer about a fact says since when
it holds and what made it so.

**Events.** Something that happened: a title, an account, who did it (`actors`), whom it was done to (`affected`),
where, what it changed, and which earlier events caused it (`causes`). Causes are what let a consequence be recalled
together with what led to it.

**Who knows.** An event is public, or known to those who did it and those you name (`knownTo`). Someone it was done
to knows only when named: the victim of an unseen theft does not know who did it. Later, a `learn` entry lets someone
come to know of it, from that time on. Queries take a `viewer` and answer with only what that one knows, as of the
time asked.

**Grudges.** Someone holds something against someone and means to act: holder, target, why, and the earliest time
they come. `query.due` tells you who comes for someone now. What "coming" looks like in your story is yours to stage;
you then write down what happened and end the grudge with `over: true`.

**Recall.** `query.recall` gives the events worth bringing up for a scene: those about the people or things you
name, those whose words match a text, and the causes of both, each with the reason it came up.

**Reading text.** `read.prepare` builds a request for a language model from a piece of text and the state;
you send it to whatever model you use; `read.accept` checks the answer and turns it into entries, and reports where
the text contradicts the ledger. You decide which model, what it costs, what is logged, and whether to retry.

There is no "player" in the kernel. Several player characters are simply several entities; ask `due`, `recall` and
`knowledge` for each.

## Interface

### `createWorld(def) → World`

```ts
createWorld({
  id?: string, title?: string,
  language?: string,              // the language titles and accounts are written in (for read)
  start?: number,                 // where the clock starts (default 0)
  predicates?: { id: string, value_type: 'boolean'|'number'|'string'|'entity_ref'|'entity_set',
                 description?: string, allowed_values?: string[] }[],
  entities?: { id: string, name: string, kind?: 'person'|'organization'|'place'|'object'|'world'|'other',
               aliases?: string[], description?: string }[],
})
```

Throws `EngineError` (`kind: 'invalid_input'`) when the definition contradicts itself (an id used twice, an unknown
kind or value type).

### `reduce(world, entries) → State`

Applies the entries in order. Throws `EngineError` (`invalid_input`) on an entry that names what is not there (an
unknown entity, a value that is not of its predicate's type, an event id used twice); the message says which entry.
A predicate the world does not declare is kept as given, unchecked: declare the ones you want checked.

### Entries

Every entry has `type` and `at` (a tick, or `{ from, to }` for a span).

| type | fields | meaning |
|---|---|---|
| `event` | `id?`, `title`, `account?`, `actors?`, `affected?`, `places?`, `changes?`, `causes?`, `phrases?`, `knownTo?` | Something happened. `id` must be unique (default `e<position>`). `causes`: ids of earlier events. `phrases`: words it may later be spoken of by. `knownTo`: `'public'` (default) or ids. |
| `facts` | `changes`, `note?` | Facts changed with no event worth telling (a setup, a correction). |
| `time` | | Time passes. |
| `entity` | `entity` (as in `createWorld`) | Someone or something the story brought in. |
| `name` | `words`, `entity` | Words of the story that mean someone ("the tall one" is Kol). |
| `grudge` | `holder`, `target`, `why?`, `comes?`, `over?` | A grudge taken up (comes: earliest tick they come, default at once) or ended (`over: true`). |
| `learn` | `who` (ids), `event` | People come to know of an earlier event. |
| `knows` | `knower`, `subject`, `about`, `forgotten?` | What someone knows about someone that is not an event. The latest entry for the pair holds. |

A change is one of:

```ts
{ entity, predicate, set: value, lasts?: 'lasting' | { ticks: number } }
{ entity, predicate, clear: true }
{ entity, predicate, add: [ids], lasts? }     // for entity_set predicates (members)
{ entity, predicate, drop: [ids] }
```

### `query`

All take the state first; `at` (optional) asks about an earlier time.

| function | answer |
|---|---|
| `now(s)` | the clock |
| `fact(s, entity, predicate, at?)` | `{ known, value?, since?, event? \| note? }` |
| `history(s, entity, predicate)` | every change: `{ at, value?, cleared, event? \| note? }[]` |
| `entity(s, id, at?)` | `{ id, name, kind, facts: { predicate, value, since }[] }` or `null` |
| `who(s, words)` | the ids the words mean (a name, an alias, bound words); one id when it is clear |
| `event(s, id)` | `{ id, title, account, at: { from, to }, actors, affected, places, causes, knownTo }` or `null` |
| `recall(s, { about?, text?, viewer?, at?, limit? })` | events, most relevant first, each with `why: ('about'\|'text'\|'cause')[]` |
| `grudges(s, { holder?, target?, at? })` | `{ holder, target, why, since, comes }[]` |
| `due(s, { target, at? })` | the grudges against `target` whose time has come, earliest first |
| `knowledge(s, { knower?, subject?, at? })` | `{ knower, subject, about, since }[]` |

### `read`

```ts
const step = read.prepare(state, { text, idPrefix?, tick?, by?, kind?, language? });
// step.messages: [{ role, content }] to send to a chat model; step.schema: the JSON schema of the answer;
// step.maxTokens: a sensible limit
const answer = await yourModel(step.messages);          // a string
const result = read.accept(state, step, answer);
if (result.ok) ledger.push(...result.entries);           // also: result.contradictions, result.notes
else retryWith(result.retry);                            // messages for one more try; result.problems says why
```

- `idPrefix`: a prefix for the ids of the events found; make it unique per text (a message id).
- `tick`: what one tick is, in words ("one minute"), so the model can count time.
- `contradictions`: `{ quote, entity, predicate, claimed, actual, since, event? | note? }[]`. The entries are given
  all the same; whether to keep the text, correct it or ask the author is your decision.
- `accept` never trusts the model: quotes must be in the text, ids must exist, values must have the predicate's
  type. What fails is left out and listed in `notes`.

## From zero

```js
import { createWorld, reduce, query } from './canon-kernel.mjs';

const world = createWorld({
  predicates: [{ id: 'holder', value_type: 'entity_ref' }],
  entities: [
    { id: 'mara', name: 'Mara', kind: 'person' },
    { id: 'harl', name: 'Harl', kind: 'person' },
    { id: 'manifest', name: 'the manifest', kind: 'object' },
  ],
});

let ledger = [
  { type: 'facts', at: 0, changes: [{ entity: 'manifest', predicate: 'holder', set: 'harl' }] },
  // day 1: a theft nobody saw
  { type: 'event', at: 1440, id: 'theft', title: 'Mara steals the manifest',
    actors: ['mara'], affected: ['harl'], knownTo: [],
    changes: [{ entity: 'manifest', predicate: 'holder', set: 'mara' }] },
];

let s = reduce(world, ledger);
query.fact(s, 'manifest', 'holder');                       // { known: true, value: 'mara', since: 1440, event: 'theft' }
query.recall(s, { about: ['manifest'], viewer: 'harl' });  // [] — Harl does not know

// day 4: Harl is told, and means to do something about it tomorrow
ledger = [...ledger,
  { type: 'learn', at: 5760, who: ['harl'], event: 'theft' },
  { type: 'grudge', at: 5760, holder: 'harl', target: 'mara', why: 'she stole his manifest', comes: 7200 },
];
s = reduce(world, ledger);
query.recall(s, { about: ['manifest'], viewer: 'harl' });  // [ the theft ]
query.due(s, { target: 'mara', at: 7000 });                // [] — not yet
query.due(s, { target: 'mara', at: 7300 });                // [ { holder: 'harl', ... } ] — stage it, then:
ledger.push({ type: 'grudge', at: 7300, holder: 'harl', target: 'mara', over: true });
```

The full example, with text read by a model and two player characters, is
[`examples/minimal-host/story.mjs`](../examples/minimal-host/story.mjs).

## Callers that are not JavaScript

```
node dist/canon-kernel-cli.mjs request.json        (or the request on standard input)
```

```json
{ "world": { ... }, "entries": [ ... ], "ask": [ { "op": "fact", "args": ["manifest", "holder"] } ] }
```

The answer is one line of JSON: `{ "api": "0.1.0", "ok": true, "now": 5760, "answers": [ ... ] }`, one answer per
`ask`, or `{ "ok": false, "error": { "code", "message" } }` (`code` is the error's `kind`) with exit code 1. The ops are the functions of `query`
by name (arguments after the state), `read.prepare` (`args: [input]`) and `read.accept` (`args: [step, answer]`).
Every request carries the whole ledger: the command keeps no state between calls. A sample request:
[`examples/minimal-host/request.json`](../examples/minimal-host/request.json).

## Stability

- The public interface is what [`src/core/api.ts`](../src/core/api.ts) exports, and nothing else in the repository.
  `State` is opaque: read it only through `query`.
- `API_VERSION` follows semantic versioning. While it is `0.x`, a minor version may break; from `1.0` on only a
  major one does. Adding an entry type, a query or an optional field is not breaking.
- Contract tests ([`tests/unit/contract.test.ts`](../tests/unit/contract.test.ts)) hold a golden request and its
  answer and the list of exported names; a change that alters either fails until the version is raised with it.
- The wording of the prompt `read.prepare` builds may improve in any version; the shape of `Step` and of what
  `read.accept` returns is part of the contract.

## What is not in the kernel

Running a story along the timeline of an existing work (history packs, canon events that must or may happen), the
turn-by-turn game session (drafting a reply, reviewing it, sending it back), fights, and the inspector UI are layers
on top of the kernel: the SillyTavern extension and Canon Engine Play are two hosts of those layers. They are
described in [ARCHITECTURE.md](ARCHITECTURE.md); the plan of the split is in
[GENERAL_ENGINE_DESIGN_ZH.md](GENERAL_ENGINE_DESIGN_ZH.md).
