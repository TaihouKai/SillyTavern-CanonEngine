# Canon Engine kernel: narrative memory and reasoning for any host

The kernel is the part of Canon Engine that does not know about SillyTavern, about history packs, or about a
"player". It keeps what happened in a story as a ledger and answers questions about it: what is true now, what was
true then, who knows what, who holds a grudge against whom and when they come, what from the past matters to the
scene at hand. It can also read a piece of story text into ledger entries, with a language model that **you** call.

- Pure functions: entries in, state and answers out. The kernel stores nothing and calls nothing.
- No network, no packages, no globals. One file: [`dist/canon-kernel.mjs`](../dist/canon-kernel.mjs) (an ES module), or
  [`dist/canon-kernel.js`](../dist/canon-kernel.js) (a plain script).
- It asks nothing of where it runs: only what the JavaScript language itself has, no `TextEncoder`, `console`, timers,
  `crypto` or other objects a host provides. An embedded V8 or QuickJS runs it as it is.
- Not JavaScript? [`dist/canon-kernel-cli.mjs`](../dist/canon-kernel-cli.mjs) takes a JSON request and prints a JSON answer.
- A runnable example: [`examples/minimal-host/story.mjs`](../examples/minimal-host/story.mjs) (`node examples/minimal-host/story.mjs`).

Interface version: `API_VERSION` (now `0.3.x`). See [Stability](#stability).

## Getting it

There is no npm package. Take the built file from this repository (it has no dependencies):

```js
import { createWorld, reduce, query, read, API_VERSION } from './canon-kernel.mjs';
```

It runs in Node 18+ and in browsers.

An engine that runs plain scripts but no modules (V8 or QuickJS embedded in Python, Go, Rust…) takes
`dist/canon-kernel.js`: running it leaves one global, `CanonKernel`, with the same exports (ES2020 syntax).

```js
// after evaluating the whole of canon-kernel.js:
var s = CanonKernel.reduce(CanonKernel.createWorld(def), entries);
JSON.stringify(CanonKernel.query.fact(s, 'manifest', 'holder'));
```

To build it yourself: `npm install && npm run build`.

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
and adds. Ticks are whole numbers: a host that counts in seconds with fractions makes a tick its finest unit (a
millisecond). An entry's `at` moves the clock forward, never back. With a span `{ from, to }`, what the entry
changes holds from `from`, and the clock goes to `to`.

**Facts.** A fact is `entity.predicate = value` from some time on. A change may say how long it lasts
(`lasting`, or `{ ticks: n }`: after that the fact is what it was before). Every answer about a fact says since when
it holds (`since`), which entry made it so (`entry`: its position in the array, from 1; with `event` when it is an
event, or `note` when it is a `facts` entry that has one), and for a value that lasts only so long, when it is over
by itself (`until`).

**Events.** Something that happened: a title, an account, who did it (`actors`), whom it was done to (`affected`),
where, what it changed, and which earlier events caused it (`causes`). Causes are what let a consequence be recalled
together with what led to it.

**Who knows.** An event is public, or known to those who did it and those you name (`knownTo`). Someone it was done
to knows only when named: the victim of an unseen theft does not know who did it. Later, a `learn` entry lets someone
come to know of it, from that time on. Queries take a `viewer` and answer with only what that one knows, as of the
time asked.

**Consequences.** Something that will come of what happened: what (`what`), the events it comes of (`because`), who
will do it (`by`; nobody when it happens by itself: a poison takes effect, a fire spreads), whom or what it will
reach (`to`: people, a group, a place; nobody in particular: none), the earliest time (`comes`), the time from which
it no longer comes (`lapses`, optional), and whether it is meant as harm (`hostile`). `query.due` tells you which
have come; how to stage one is yours; you then write down what happened as an event and settle the consequence with
`over: true`. `query.consequences` shows those still waiting. The `foresee` step lets a model work them out from the
events that just happened (below).

**Grudges.** One kind of consequence: one person holds something against one other and means to act, the same as a
hostile consequence `by` the holder `to` the target, and listed by `due` and `consequences` too (`kind: 'grudge'`).
It keeps an entry of its own because a holder's grudges against someone are taken up and settled together.
Someone holds something against someone and means to act: holder, target, why (`why` in words,
`because` pointing at the events it is held for), and the earliest time they come. One holder may have several
grudges against the same target: each `grudge` entry is one of its own, with its reason and its time; to change one
already there, give its `id`. `query.due` tells you who comes for someone now. What "coming" looks like in your story is yours to stage;
you then write down what happened and end the grudge with `over: true`.

**Recall.** `query.recall` gives the events worth bringing up for a scene: those about the people or things you
name, those whose words match a text, those you ask for by id, with their causes (two steps back) and what came of
them (two steps on), each with the reason it came up. See [How recall finds things](#how-recall-finds-things).

**Reading text.** `read.prepare` builds a request for a language model from a piece of text and the state;
you send it to whatever model you use; `read.accept` checks the answer and turns it into entries, and reports where
the text contradicts the ledger. You decide which model, what it costs, what is logged, and whether to retry.

There is no "player" in the kernel. Several player characters are simply several entities; ask `due` (its `to` takes several ids at once: the character, the groups they belong to, the place they are in), `recall` and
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
               aliases?: string[], description?: string,
               aspects?: { mind?: { deliberation: 'rarely'|'situational'|'habitual', sharpness: 'plain'|'sharp'|'exceptional',
                                    approach: string, thinks_hard_about?: string, pushed?: string,
                                    notices?: string, blind?: string, speaks?: string } } }[],
  markers?: { id: string, title?: string, by?: number }[],     // turning points, see below
  relations?: { people: [id, id],
                stages: { from_event: string | null,           // null: from the start; else the id of a marker
                          bond: string,                        // what the two are to each other
                          views: { who: id, sees: string,      // how this side sees the other
                                   address?: { term: string, use: 'always'|'usually'|'sometimes', when?: string }[] }[],
                          together?: string }[] }[],
})
```

A **marker** is a turning point the world's definition names ahead of time, for other things to hang on: a value may last "until it is settled" (in hospital until the discharge), a relation may enter its next stage "from it on". The kernel knows three things about a marker: its id, the time it is over at the latest (`by`, optional), and once settled whether it happened or was ruled out. A `settle` entry settles it.

**How someone thinks (`aspects.mind`)**: how much effort they put into thinking before they act (`deliberation`), how well they reason when they do (`sharpness`), how they go about it (`approach`) and so on. `deliberate` uses it.

Throws `EngineError` (`kind: 'invalid_input'`) when the definition contradicts itself (an id used twice, an unknown
kind or value type).

### `reduce(world, entries) → State`

Applies the entries in order. Throws `EngineError` (`invalid_input`) on an entry that names what is not there (an
unknown entity, a value that is not of its predicate's type, an event id used twice); the message says which entry.
A predicate the world does not declare is kept as given, unchecked: declare the ones you want checked.

### Entries

Every entry has `type` and `at` (a tick, or `{ from, to }` for a span). Any entry may carry `quote` (the words it rests on; the entries `read` gives all do): the ledger does not use it, it is kept with the entry by you.

| type | fields | meaning |
|---|---|---|
| `event` | `id?`, `title`, `account?`, `actors?`, `affected?`, `places?`, `changes?`, `causes?`, `phrases?`, `knownTo?` | Something happened. `id` must be unique (default `e<position>`). `causes`: ids of earlier events. `phrases`: words it may later be spoken of by. `knownTo`: `'public'` (default) or ids. |
| `facts` | `changes`, `note?` | Facts changed with no event worth telling (a setup, a correction). |
| `time` | | Time passes. |
| `settle` | `marker`, `happened?` | A marker is settled: it happened (default), or it was ruled out (`happened: false`). Values that last until it are over from then on; relation stages from it on hold only when it happened. A later entry for the same marker replaces the earlier one. |
| `relation` | `people` (two ids), `bond?`, `views?`, `together?`, `ended?` | How two people stand with each other changes. The parts given replace those parts, the rest stays; forms of address merge form by form (`use: 'dropped'` ends one). Once an entry has changed a pair, later stages of the world's definition no longer apply by themselves. |
| `entity` | `entity` (as in `createWorld`) | Someone or something the story brought in. |
| `name` | `words`, `entity` | Words of the story that mean someone ("the tall one" is Kol). |
| `grudge` | `holder`, `target`, `id?`, `why?`, `because?`, `comes?`, `over?` | A grudge taken up (`comes`: earliest tick they come, default at once; `because`: ids of the events it is held for). Each entry is a grudge of its own (`id`, default `g<position>`); with the `id` of an earlier one it changes that one (`since` stays). `over: true` ends: the one with that `id`, or without an id every grudge of the holder against the target. |
| `consequence` | `id?`, `what`, `because?`, `by?`, `to?`, `comes?`, `lapses?`, `hostile?`, `over?` | Something that will happen. `because`: ids of earlier events. `by`, `to`: entity ids, may be empty. `comes`: default at once; `lapses` must be after `comes`. `id`: default `c<position>`; with the `id` of an earlier one it changes that one (`since` stays). `over: true` with the `id`: settled (it happened, or it was averted). |
| `learn` | `who` (ids), `event` | People come to know of an earlier event. |
| `knows` | `knower`, `subject`, `id?`, `about`, `events?`, `forgotten?` | What someone knows about someone that is not an event (`events`: the events it comes from). Each entry is one thing known (`id`, default `k<position>`), and a pair may have several; with the `id` of an earlier one it replaces that one. `forgotten: true`: the one with that `id`, or without an id everything about the subject. |

A change is one of:

```ts
{ entity, predicate, set: value, lasts?: 'lasting' | { ticks: number } | { marker: id } }
{ entity, predicate, clear: true }
{ entity, predicate, add: [ids], lasts? }     // for entity_set predicates (members)
{ entity, predicate, drop: [ids] }
```

### `query`

All take the state first; `at` (optional) asks about an earlier time.

**A question that names what is not there is an error, not "nothing".** An unknown entity in a query (the entity of
`fact` / `history`, `about` and `viewer` of `recall`, the filters of `grudges`, `due`, `knowledge`), an unknown event
(`events` of `recall`) or an `at` that is not a whole number throws `EngineError` (`invalid_input`), as entries do.
Two queries ask whether something is there: `entity(s, id)` and `event(s, id)` answer `null` when it is not.
Predicates need not be declared, so one nobody set is simply `{ known: false }`.

| function | answer |
|---|---|
| `marker(s, id)` | `{ settled, happened?, at?, by? }`: whether the marker is settled, whether it happened, when |
| `relation(s, a, b)` | how the two stand now: `{ people, bond, views, together?, ended?, since }`, or `null` |
| `relations(s, of)` | everyone this person has a relation with now |
| `now(s)` | the clock |
| `fact(s, entity, predicate, at?)` | `{ known, value?, since?, until?, entry?, event? \| note? }` |
| `history(s, entity, predicate)` | every change: `{ at, value?, cleared, until?, entry, event? \| note? }[]`. `until`: the change lasted only so long and was over by itself then; from then on the fact is what the latest change still holding made it |
| `entity(s, id, at?)` | `{ id, name, kind, facts: { predicate, value, since }[] }` or `null` |
| `who(s, words)` | the ids the words mean (a name, an alias, bound words); one id when it is clear |
| `event(s, id)` | `{ id, title, account, at: { from, to }, actors, affected, places, causes, knownTo }` or `null` |
| `recall(s, { about?, text?, events?, viewer?, at?, limit? })` | events, most relevant first, each with `why: ('about'\|'text'\|'event'\|'cause'\|'effect')[]` |
| `grudges(s, { holder?, target?, at? })` | `{ id, holder, target, why, because, since, comes }[]`, one per grudge |
| `consequences(s, { by?, to?, at? })` | what is still to come, grudges among it: `{ id, kind: 'consequence'\|'grudge', what, by, to, informs, because, since, comes, lapses?, hostile, unaware }[]`, earliest first. `by`: what any of those named is to do; `to`: what reaches any of those named. Each takes one id or several. Not those settled, past their `lapses`, or whose doers are all dead (`alive` is `false`). `unaware`: those of `by` with no reason, at the time asked, to know of some event it comes of — nobody acts on what they do not know, so a consequence with someone here does not stand yet |
| `due(s, { by?, to?, at? })` | those of `consequences` whose time has come (`comes` ≤ the time asked) |
| `knowsOf(s, who, event, at?)` | whether that one has reason to know of the event (at a time): it is public, they did it, or they were told |
| `knowledge(s, { knower?, subject?, at? })` | `{ id, knower, subject, about, events, since }[]`, one per thing known |

#### How recall finds things

`recall` first finds the events that are directly relevant, then follows causes both ways, two steps each:

- `about`: the entity is among the event's `actors`, `affected` or `places`, or the event changed a fact of it. `why` has `'about'`.
- `text`: **by the words, not by the meaning.** The text is compared with each event's title, account and `phrases` and with the names and aliases of those in it; shared words count (for Chinese: pairs of adjacent characters), rarer words more, and an event comes up when enough is shared. "Bell draws water from the well at the gate" finds the poisoning (the well is named); "Bell drinks a bucket of water" does not. For meaning, the host puts who and what is in the scene into `about` (the well Bell is standing at), or gives events the `phrases` they may later be spoken of by. `why` has `'text'`.
- `events`: events you ask for by id, such as a grudge's `because` or a known thing's `events`. `why` has `'event'`.
- Their causes (their `causes`, two steps back, `'cause'`) and what came of them (the events that name them among their `causes`, two steps on, `'effect'`).

With a `viewer`, every one of them is given only if that one has reason to know of it at the time asked. So "why is the reeve after Kol": `recall(s, { events: <the grudge's because>, viewer: reeve })`.

### `read`

```ts
const step = read.prepare(state, { text, at?, idPrefix?, tick?, by?, kind?, language? });
// step.messages: [{ role, content }] to send to a chat model; step.schema: the JSON schema of the answer;
// step.maxTokens: what the answer itself needs
const answer = await yourModel(step.messages);          // a string
const result = read.accept(state, step, answer, { cut }); // cut: the provider said it stopped at the limit (optional)
if (result.ok) ledger.push(...result.entries);           // also: result.at, result.contradictions, result.notes
else retryWith(result.retry);                            // messages for one more try; result.problems says why
```

- `idPrefix`: a prefix for the ids of the events found; make it unique per text (a message id).
- **Who keeps the time**:
  - You do (seconds, turns): pass `at`, the story time of this text (not before the clock). Every entry is at it,
    the model is not asked how much time passes, and no time the text speaks of moves the clock.
  - Without `at` the model says how far the text moves the clock ("two days later"). A time that is only spoken of
    (a plan for tomorrow, a term, a memory) is not time passing. `tick`: what one tick is, in words ("one minute"),
    so the model can count.
  - Either way `result.at` is the time the entries are at.
- **Only those the text speaks of**: whoever did something, was affected, knows, learned, holds or is the target of
  a grudge, or has a fact changed, must be spoken of in this text. That is:
  - a name or alias the ledger has stands in the text;
  - the one who says it (`by`);
  - the model pointed, in the answer's `mentions`, at the words of the text that mean them (a pronoun, a title, a
    description), and those words are in the text;
  - someone this text brings in (their name or quote is in the text).

  Anyone else is left out of the entries and named in `notes` ("… is not spoken of in the text"). An event's places
  and the new values of facts are not checked this way. Whom a pronoun means is still the model's word; code can
  only confirm the word is there.
- **A name (`name` entry) is one person's**: a proper name, a nickname, a title only they bear. Words for what
  someone is, does or looks like ("the registrar", "the priest before him", "the washerwoman") and pronouns only
  show whom the text means (`mentions`); they are not kept as names, so they do not touch later recall by text. Code
  stops two more: the same words given for two in one answer, and words that mean someone else in the ledger
  already; both are said in `notes`. Whether words are generic is the model's judgement; code cannot tell.
- **Every entry carries its words**: the entries read from the text have `quote` (events, grudges, learning,
  knowledge, a consequence settled, new entities, names). They can go into the ledger as they are.
- **The entries read**: `time`, `entity`, `event`, `name`, `grudge`, `learn` (someone comes to know of an event of
  the ledger), `knows` (someone comes to know something about someone or something that is no event: a secret, an
  identity, where a thing is hidden), `consequence` (settling one that was expected). Someone who knew of an event
  already gets no `learn`, and knowledge the ledger has is not repeated.
- `contradictions`: `{ quote, entity, predicate, claimed, actual, exact, since, entry, event? | note? }[]`. The
  entries are given all the same; whether to keep the text, correct it or ask the author is your decision.
  - True/false, numbers, entities, text with fixed values (`allowed_values`): compared by code, reported when they
    differ, `exact: true`.
  - Free text (`string` without `allowed_values`): two wordings are not a contradiction ("the water is poisoned" and
    "someone poisoned the well" are one thing), and code cannot tell; the model that read the text judges whether
    both can be true, and only what it says cannot is reported, `exact: false`. For certainty by code, give the
    predicate `allowed_values`.
  - Only facts the ledger has a value for; what the text itself changes is no contradiction.
- `accept` never trusts the model: quotes must be in the text, ids must exist, values must have the predicate's
  type. What fails is left out, and each such thing is listed in `notes` (someone unknown, someone the text does not
  speak of, a cause that is no known event, a quote or words not in the text, a value of the wrong type).
- An unknown entity in `by`, or an `at` before the clock or not a whole number, makes `read.prepare` throw
  `invalid_input`.
- The request's list of entities carries each one's `description`: when a text calls someone by what they are ("the
  washerwoman") the model tells by it who of the ledger is meant, instead of taking them for someone new.

#### An answer that was cut off

The same for `read` and `foresee`. `step.maxTokens` is what the answer itself needs; a model that thinks before it
answers spends the limit on its thinking too, and needs that on top.

- An empty answer, or one whose JSON never closes: `accept` returns `{ ok: false, cut: true, problems, retry }`.
  `retry` is then the same request, to send again with a larger limit, not the broken answer sent back for repair.
- When the provider says it stopped at the limit (`finish_reason: "length"` in OpenAI-compatible interfaces,
  `stop_reason: "max_tokens"` in Anthropic's), pass `{ cut: true }` as the fourth argument of `accept`: the same
  result.
- A cut answer is never taken for "nothing": `ok: true` with no entries only comes from a model that answered, whole,
  that there is nothing.

### `foresee`: what an event leads to

```ts
const step = foresee.prepare(state, { events?, background?, guidance?, tick?, idPrefix?, limit?, language? });
const result = foresee.accept(state, step, await yourModel(step.messages), { cut });
if (result.ok) ledger.push(...result.entries);           // consequence entries (and the entity entries of those they bring in); also result.notes
```

- `events`: the events to think from (ids; default: the latest five). The request carries each one's account, who did
  it and **who knows of it**, what led to them, what is already expected, and each entity's `description`.
- `background`: the world as you describe it, the part the ledger does not hold: the setting, its rules, who has
  power over what, what usually happens there after such a thing. The whole of it or the part that matters; given
  to the model as it is, never shortened. Without it the model has only the ledger to think from and what it finds
  is generic; what this world in particular would bring comes from here.
- `guidance`: your own word on what kind of consequences you want (a genre, a measure, what to leave alone).
- The model gives: what will happen, because of which events, who does it (or nobody), whom it reaches, who comes to
  know of the causes through it (`informs`), how long from now, after how long it can no longer happen, whether it
  is meant as harm.
- **"Nobody does it" and coming to know**: an empty `by` is only for what has no doer at all (a substance working,
  weather, sickness, a term running out). What someone's familiar, servant, spell or device does is done by that
  someone.
  - `informs`: those who, when it happens, come to know of the events it comes of. Knowledge of an event passes only
    from one who knows of it: when someone in `informs` does not know a cause yet and `by` is empty, the consequence
    is left out with the reason ("word reaches his ears", "a familiar saw it from outside the door").
  - With someone in `by`, the check is as before: whoever does it must know of every cause.
  - Finding what an event left behind (a body, an empty chest) is not knowing the event: `informs` is empty, and
    nobody need do it.
  - A model that writes "he learns of it" into `what` and leaves `informs` empty is not caught by code; that rests
    on the prompt.
  - When `read` reads the consequence happening, it gives the `learn` entries for those of `informs` the text speaks
    of.
- **Someone the ledger does not have yet**: a consequence may be done by, or reach, someone or some body that is not
  in the ledger (a guild, a judge on circuit, a healer sent for). In `result.entries` their `entity` entry stands
  before the consequence that needs them: append in order. A newcomer no kept consequence needs is not given, and
  nobody of the same name is made twice.
  - One who is new knows only what everyone knows: when a cause is an event that is not public they cannot be the
    one who does it, and that consequence is left out with the reason. What comes first is someone who knows telling
    them, a consequence with them in `to`.
- What `accept` checks: causes must be events of the ledger; people must be known or brought in by the answer;
  **whoever is to do it must have reason to know of every cause** (otherwise the whole of it is left out: what comes
  first is someone telling them, done by one who knows); nothing already expected is repeated; no more than `limit`
  (default 5). Everything left out is in `notes` with its reason.
- For an answer that was cut off see above.
- `read` picks it up afterwards: its request carries what is expected, and when a text shows one of them happening
  (or made impossible for good) `read.accept` gives the entry that settles it and adds what it came of to the `causes`
  of the event in which it happened.

A common turn: `read` the turn's text → `foresee` once from the new events → ask `due` before the next scene.

### `deliberate`: what people who think make of a moment

Given some people and the text of what just happened, ask a model what each of them makes of it, wants, and does next. Each thinks only from what they know.

```ts
const step = deliberate.prepare(s, {
  people: ['anna', 'kol'],        // one to six
  text: '...the text of what just happened...',
  leave?: ['bela'],               // people whose words and choices someone else decides (a player's character, another author's): no plan decides anything for them
  known?: true,                   // default true: the kernel lists what each one knows, from the ledger; false: you wrote that into background yourself
  background?: string,            // the scene, the world, who is where
  rules?: string[],               // rules of your own, a sentence each
  language?: string,
});
// send step.messages to a model, take its text as answer
const r = deliberate.accept(s, step, answer);
// r = { ok: true, minds: [{ who, reads: [{ what, basis?, sure?, surface: 'say'|'show'|'keep', purpose? }], wants, move, next? }], notes }
```

- **What each person knows is listed by the kernel from the ledger**, not left to the model: the events that bear on the moment and that this person has reason to know of (`known_events`), what they know about others (`knows_about`), how they stand with others (`relations`), what they already mean to do (`means_to`). What only others know does not appear in their lines.
- Someone with `aspects.mind` thinks by it; someone without is thought for as an ordinary person of their description.
- `reads` are their conclusions, each with how it comes out: `say` (with `purpose`: what saying it does for them), `show` (without words), `keep`.
- **Nothing is written to the ledger**: a plan is not something that happened. What they then do is read by `read` from the text that tells it.
- An answer that cannot be used, or was cut off, comes back as with `read` (`ok: false`, `retry`, `cut`).

### `judge`: one turn of a confrontation, ruled by the setting

A confrontation is a contest whose result depends on one side's abilities against the other's: a fight, a chase, sneaking past a guard, a duel of skill. A world that wants them judged gives a **setting graph** (`createWorld` `setting`: what the world runs on, its rules and concepts as nodes, links between them) and writes on its entities what they can do (`aspects.abilities`, told in parts: principle, effect, conditions, cost, limits, counters) and how they act in a confrontation (`aspects.combat_style`).

The ledger keeps the confrontation state, written by entries like everything else:

```js
{ type: 'confrontation', at, participants: [ids], over?, things?: [{ node, why }], ended?: [nodes], why? }
{ type: 'state', at, who, text, count?, lasts?: 'lasting' | { ticks }, removed?, node?, while? }   // hurt, exhausted, carrying something
{ type: 'link', at, who, node, label, removed? }     // what someone has of the setting from now on
{ type: 'saw', at, who: [ids], node, part? }          // they saw that ability used: they know it now
```

and read by `query.confrontation(s)`, `query.states(s, id)`, `query.links(s, id)` and `query.setting(s)`.

```js
const step = judge.prepare(state, { message, played?, present?, places?, sources?, fixed?, recent?, time?, budget?, language? });
let r = judge.accept(state, step, await yourModel(step.messages));
if (r.ok === 'again') r = judge.accept(state, r.step, await yourModel(r.step.messages));
// r.ruling: { exchanges: [{ actor, text, basis: [{ ref, quote? }], unsupported? }], outcomes, statuses, witnessed, handovers?, joined, ended?, over, overWhy, stopAt, reasoning, notes }
// r.entries: the states, handovers, who saw what and the end of the confrontation, ready to append
```

- **What the judge is shown is taken from the ledger by the kernel**: those in it with their states, what they hold, what the ledger says of them now, how they act; the part of the setting graph they reach (their abilities, what the objects they hold and the groups they belong to bring, the rules those are linked to), nearest first and within a budget; what each knows of the others' abilities (an ability marked as not public is known to who has it and to who saw it used, part by part).
- **`played`**: those whose acts `message` gives, because someone plays them. They do nothing the message does not say, and an outcome the message states for their act **stands unless an objective mechanism stops it**: a node of the setting, a source's own words, what the ledger says is so of someone now. A ruling that stops one by mere judgement is not taken: `accept` answers `ok: 'again'` with the same request told that the outcome stands. With nobody played, the judge decides everyone by how they act and what they know.
- **Every exchange has its basis**, and the code holds it to what the judge was shown: a node id, a source `ref` with its words, `style:<id>`, `world:<id>` with words of what is so of them, or `judgement` (then `unsupported`). A basis that is none of these is dropped.
- `fixed`: what this turn must not bring about because something later does (`{ ref, entity, predicate, value, only_by }`): an attempt at it falls short, and an outcome that would bring it about is stopped.
- **The turn stops where someone played must decide next** (`stopAt`). What happened in it is told by the text written from the ruling: `read` that text for its events.
- An answer that cannot be used, or was cut off, comes back as with `read`.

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
query.fact(s, 'manifest', 'holder');                       // { known: true, value: 'mara', since: 1440, entry: 2, event: 'theft' }
query.recall(s, { about: ['manifest'], viewer: 'harl' });  // [] — Harl does not know

// day 4: Harl is told, and means to do something about it tomorrow
ledger = [...ledger,
  { type: 'learn', at: 5760, who: ['harl'], event: 'theft' },
  { type: 'grudge', at: 5760, holder: 'harl', target: 'mara', why: 'she stole his manifest', comes: 7200 },
];
s = reduce(world, ledger);
query.recall(s, { about: ['manifest'], viewer: 'harl' });  // [ the theft ]
query.due(s, { to: 'mara', at: 7000 });                    // [] — not yet
query.due(s, { to: 'mara', at: 7300 });                    // [ { id: 'g4', kind: 'grudge', by: ['harl'], ... } ] — stage it, then:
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

The answer is one line of JSON: `{ "api": "0.6.0", "ok": true, "now": 5760, "answers": [ ... ] }`, one answer per
`ask`, or `{ "ok": false, "error": { "code", "message" } }` (`code` is the error's `kind`) with exit code 1. The ops are the functions of `query`
by name (arguments after the state), `read.prepare` (`args: [input]`) and `read.accept` (`args: [step, answer]`, or `[step, answer, { "cut": true }]`), `foresee.prepare` and `foresee.accept` likewise.
Every request carries the whole ledger: the command keeps no state between calls. A sample request:
[`examples/minimal-host/request.json`](../examples/minimal-host/request.json).

## Stability

- The public interface is what [`src/core/kernel/api.ts`](../src/core/kernel/api.ts) exports, and nothing else in the repository.
  `State` is opaque: read it only through `query`.
- `API_VERSION` follows semantic versioning. While it is `0.x`, a minor version may break; from `1.0` on only a
  major one does. Adding an entry type, a query or an optional field is not breaking.
- Contract tests ([`tests/unit/contract.test.ts`](../tests/unit/contract.test.ts)) hold a golden request and its
  answer and the list of exported names; a change that alters either fails until the version is raised with it.
- `0.6.0` (adds to `0.5`; every `0.5` request gives the same answer): the confrontation state (`confrontation`, `state`, `link`, `saw` entries; `query.confrontation` / `states` / `links` / `setting`) and the `judge` step; `query.written` (what the world writes of an entity, as it holds now: nature, mind, style, abilities), `query.ties` (what someone holds and belongs to), `query.frames` (local time of places whose clock is not the main one). `read` works with the world's markers (lists the open ones, takes `lasts: { marker }`, gives a `settle` entry for one the text settles), takes `same_as` for someone known under other words, and holds what a text presupposes against the ledger with the checks of a long-run game (a claim filed on a place the text does not mention or on a holder the sentence does not speak of is left out; something with no state of its own inside a ruined place contradicts: `Contradiction.inside`).
- `0.5.0` (adds to `0.4`; every `0.4` request gives the same answer): markers (`createWorld` `markers`, the `settle` entry, `query.marker`, `lasts: { marker }`); relations (`createWorld` `relations`, the `relation` entry, `query.relation` / `relations`); the `deliberate` step and `aspects.mind`; `read` reports how relations change (the request shows how the two stand now, a change in the answer becomes a `relation` entry: growing close, a falling-out, a new form of address) and works with the world's markers (the request lists the ones not settled yet; a text in which one comes to pass, or is made impossible, gives a `settle` entry; a change can hold `{ marker }`: "held until the hearing"). Stricter: a `lasts` or a relation stage that names a marker the world does not define is refused (before, it was kept and never ended).
- `0.4.1`: a consequence has `informs` (who comes to know of its causes when it happens), by which `foresee` no
  longer takes "nobody does it, and someone learns of what is not public"; `read` no longer keeps generic words as
  names.
- `0.4.0` (breaks `0.3`): `read` lets the host keep the time (`at`), takes only those the text speaks of
  (`mentions`), gives entries with their words (`quote`), reads `knows`, and its result has `at`; `foresee` takes a
  `background` and may bring in someone the ledger does not have; an answer that was cut off says so (`cut`);
  `by` of `consequences` / `due` takes several ids. Breaking: someone a text does not speak of is now left out by
  `read.accept`; the list of entities in `read`'s request has a description column.
- `0.3.0` (breaks `0.2`): consequences in general (the `consequence` entry, `query.consequences`, `query.knowsOf`, the
  `foresee` step; `read` settles the ones a text shows happening); `query.due` answers with every consequence whose
  time has come, its filters are `by` / `to` instead of `target`, and the shape of its answer changed with it.
- `0.2.0` (breaks `0.1`): a pair may have several grudges and several things known (before, a later entry replaced
  the earlier), and their views have an `id`; a query that names an unknown id is an error (before: an empty answer);
  `recall` brings effects and can be asked by event id; fact answers carry `entry` and `until`, and a `facts` entry
  without a `note` no longer shows the placeholder "Facts"; contradictions in free text are reported on the model's
  judgement (`exact`).
- Part of the contract tests: the plain script answers the golden request in a context with no host objects at all.
- The wording of the prompt `read.prepare` builds may improve in any version; the shape of `Step` and of what
  `read.accept` returns is part of the contract.

## What is not in the kernel

Running a story along the timeline of an existing work (history packs, canon events that must or may happen), the
turn-by-turn game session (drafting a reply, reviewing it, sending it back), characters' plans, the world's reaction
to the player, what goes on behind the scene, fights, and the inspector UI are layers on top of the kernel (what is
general in "how the world reacts" is the consequences and `foresee` here; the session layer's own steps are still
tied to a history pack and a player, and have not been moved onto them): the SillyTavern extension and Canon Engine Play are two hosts of those layers. They are
described in [ARCHITECTURE.md](ARCHITECTURE.md); the plan of the split is in
[GENERAL_ENGINE_DESIGN_ZH.md](GENERAL_ENGINE_DESIGN_ZH.md).
