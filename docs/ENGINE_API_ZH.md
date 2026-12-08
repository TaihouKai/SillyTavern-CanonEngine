# Canon Engine 内核：给任何宿主用的叙事记忆与推理

内核是 Canon Engine 里不知道 SillyTavern、不知道历史包、也不知道「玩家」的那一部分。它把故事里发生过的事记成一本账，并回答关于这本账的问题：现在什么是真的、当时什么是真的、谁知道什么、谁记恨谁以及什么时候找上门、过去的哪些事和眼前这场戏有关。它还能把一段故事文字读成账本条目——用的语言模型由**你**来调用。

- 纯函数：条目进，状态和答案出。内核不存任何东西，也不调用任何东西。
- 没有网络、没有依赖包、没有全局状态。只有一个文件：[`dist/canon-kernel.mjs`](../dist/canon-kernel.mjs)。
- 不是 JavaScript？[`dist/canon-kernel-cli.mjs`](../dist/canon-kernel-cli.mjs) 吃一个 JSON 请求，吐一个 JSON 答案。
- 可以直接跑的示例：[`examples/minimal-host/story.mjs`](../examples/minimal-host/story.mjs)（`node examples/minimal-host/story.mjs`）。

接口版本：`API_VERSION`（目前 `0.1.x`），见[稳定性](#稳定性)。英文版：[ENGINE_API.md](ENGINE_API.md)。

## 怎么拿到

没有 npm 包。直接从本仓库取构建好的文件（没有任何依赖）：

```js
import { createWorld, reduce, query, read, API_VERSION } from './canon-kernel.mjs';
```

Node 18+ 和浏览器都能跑。自己构建：`npm install && npm run build`。

## 概念

**世界（World）**　有哪些人和东西，以及记哪几种事实。用 `createWorld` 定义一次：实体（人、地点、物品、组织：id、名字、别名）和谓词（一种事实：id 和值的类型）。世界本身不变；故事里发生的事都在账本里。

**账本（Ledger）**　一个由**你**保管的条目数组（放内存、文件、数据库都行）。一条条目说一件事：发生了一件事、某个事实变了、时间过去了、某人得知了某事、某人结了仇。条目按顺序生效。要撤销，就删掉条目重新归并——内核里从不存东西。

**状态（State）**　`reduce(world, entries)` 得到状态，查询读的都是它。状态是推导出来的，随时可以重建；同样的条目永远得到同样的状态。

**时间**　一个整数刻度（tick）。一刻是一分钟、一回合还是一天，由你决定；内核只做比较和加法。条目的 `at` 只会把时钟往前推，不会往回拨。

**事实**　`实体.谓词 = 值`，从某个时刻起成立。一次改动可以说明持续多久（`lasting`，或 `{ ticks: n }`：到时后恢复成之前的值）。关于事实的每个答案都带着「从什么时候起」和「是什么让它变成这样的」。

**事件**　发生过的一件事：标题、经过、谁做的（`actors`）、对谁做的（`affected`）、在哪、改变了什么、由之前哪些事件引起（`causes`）。有了 `causes`，日后回想起一个后果时才能把它的来由一起带出来。

**谁知道**　一件事要么是公开的，要么只有做这件事的人和你点名的人知道（`knownTo`）。被做了这件事的人只有在被点名时才知道：没被看见的盗窃，失主并不知道是谁干的。之后可以用 `learn` 条目让某人从那一刻起得知此事。查询可以带 `viewer`，只回答那个人在所问时刻知道的内容。

**仇怨**　某人记恨某人并打算动手：谁记恨（holder）、记恨谁（target）、为什么、最早什么时候来。`query.due` 告诉你此刻谁来找某人。「找上门」在你的故事里长什么样由你来演；演完后把发生的事记下，并用 `over: true` 了结这笔仇。

**回想（recall）**　`query.recall` 给出一场戏值得提起的旧事：和你点名的人或物有关的、文字上对得上的、以及这两类事件的起因，每条都附带它被想起的原因。

**读文字**　`read.prepare` 用一段文字和当前状态组出给语言模型的请求；你把它发给你用的任何模型；`read.accept` 检查模型的回答并把它变成条目，同时报告这段文字和账面矛盾的地方。用哪个模型、花多少钱、记不记日志、要不要重试，都是你的事。

内核里没有「玩家」。多个玩家角色就是多个实体，对每一个分别问 `due`、`recall`、`knowledge` 即可。

## 接口

### `createWorld(def) → World`

```ts
createWorld({
  id?: string, title?: string,
  language?: string,              // 标题和经过用什么语言写（read 用）
  start?: number,                 // 时钟从哪里开始（默认 0）
  predicates?: { id: string, value_type: 'boolean'|'number'|'string'|'entity_ref'|'entity_set',
                 description?: string, allowed_values?: string[] }[],
  entities?: { id: string, name: string, kind?: 'person'|'organization'|'place'|'object'|'world'|'other',
               aliases?: string[], description?: string }[],
})
```

定义自相矛盾时（同一个 id 用了两次、未知的 kind 或值类型）抛出 `EngineError`（`kind: 'invalid_input'`）。

### `reduce(world, entries) → State`

按顺序应用条目。条目提到了不存在的东西（未知实体、值不符合谓词的类型、事件 id 重复）时抛出 `EngineError`（`invalid_input`），错误信息会说是第几条。世界没有声明的谓词按原样保留、不做检查：想要检查的就声明出来。

### 条目

每条都有 `type` 和 `at`（一个刻度，或表示一段时间的 `{ from, to }`）。

| type | 字段 | 含义 |
|---|---|---|
| `event` | `id?`、`title`、`account?`、`actors?`、`affected?`、`places?`、`changes?`、`causes?`、`phrases?`、`knownTo?` | 发生了一件事。`id` 必须唯一（默认 `e<位置>`）。`causes`：之前事件的 id。`phrases`：日后可能用来指这件事的说法。`knownTo`：`'public'`（默认）或一组 id。 |
| `facts` | `changes`、`note?` | 事实变了，但没有值得讲的事件（初始设置、更正）。 |
| `time` | | 时间过去了。 |
| `entity` | `entity`（同 `createWorld` 里的写法） | 故事里新出现的人或东西。 |
| `name` | `words`、`entity` | 故事里指某人的说法（「那个高个子」是 Kol）。 |
| `grudge` | `holder`、`target`、`why?`、`comes?`、`over?` | 结仇（`comes`：最早来的刻度，默认立刻），或了结（`over: true`）。 |
| `learn` | `who`（一组 id）、`event` | 这些人得知了之前的某件事。 |
| `knows` | `knower`、`subject`、`about`、`forgotten?` | 某人知道另一人的某件事（不是事件）。同一对人以最新一条为准。 |

一次改动（change）是下面之一：

```ts
{ entity, predicate, set: value, lasts?: 'lasting' | { ticks: number } }
{ entity, predicate, clear: true }
{ entity, predicate, add: [ids], lasts? }     // 用于 entity_set 类型的谓词（成员）
{ entity, predicate, drop: [ids] }
```

### `query`

第一个参数都是状态；可选的 `at` 表示问更早的某个时刻。

| 函数 | 答案 |
|---|---|
| `now(s)` | 时钟 |
| `fact(s, entity, predicate, at?)` | `{ known, value?, since?, event? \| note? }` |
| `history(s, entity, predicate)` | 每一次变化：`{ at, value?, cleared, event? \| note? }[]` |
| `entity(s, id, at?)` | `{ id, name, kind, facts: { predicate, value, since }[] }` 或 `null` |
| `who(s, words)` | 这个说法指的实体 id（名字、别名、绑定过的说法）；明确时只有一个 |
| `event(s, id)` | `{ id, title, account, at: { from, to }, actors, affected, places, causes, knownTo }` 或 `null` |
| `recall(s, { about?, text?, viewer?, at?, limit? })` | 事件，最相关的在前，每条带 `why: ('about'\|'text'\|'cause')[]` |
| `grudges(s, { holder?, target?, at? })` | `{ holder, target, why, since, comes }[]` |
| `due(s, { target, at? })` | 针对 `target` 且时候已到的仇怨，最早的在前 |
| `knowledge(s, { knower?, subject?, at? })` | `{ knower, subject, about, since }[]` |

### `read`

```ts
const step = read.prepare(state, { text, idPrefix?, tick?, by?, kind?, language? });
// step.messages：发给对话模型的 [{ role, content }]；step.schema：答案的 JSON Schema；step.maxTokens：建议的上限
const answer = await yourModel(step.messages);          // 字符串
const result = read.accept(state, step, answer);
if (result.ok) ledger.push(...result.entries);           // 另有 result.contradictions、result.notes
else retryWith(result.retry);                            // 再试一次要发的消息；result.problems 说明原因
```

- `idPrefix`：读出的事件 id 的前缀，每段文字用一个不重复的（比如消息 id）。
- `tick`：一刻是什么，用文字说（「一分钟」），模型据此数时间。
- `contradictions`：`{ quote, entity, predicate, claimed, actual, since, event? | note? }[]`。条目照样给出；这段文字是保留、改掉还是去问作者，由你决定。
- `accept` 从不轻信模型：引文必须在原文里，id 必须存在，值必须符合谓词类型。不合格的会被去掉并列在 `notes` 里。

## 从零开始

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
  // 第 1 天：一次没人看见的盗窃
  { type: 'event', at: 1440, id: 'theft', title: 'Mara steals the manifest',
    actors: ['mara'], affected: ['harl'], knownTo: [],
    changes: [{ entity: 'manifest', predicate: 'holder', set: 'mara' }] },
];

let s = reduce(world, ledger);
query.fact(s, 'manifest', 'holder');                       // { known: true, value: 'mara', since: 1440, event: 'theft' }
query.recall(s, { about: ['manifest'], viewer: 'harl' });  // [] —— Harl 不知道

// 第 4 天：有人告诉了 Harl，他打算明天去算账
ledger = [...ledger,
  { type: 'learn', at: 5760, who: ['harl'], event: 'theft' },
  { type: 'grudge', at: 5760, holder: 'harl', target: 'mara', why: 'she stole his manifest', comes: 7200 },
];
s = reduce(world, ledger);
query.recall(s, { about: ['manifest'], viewer: 'harl' });  // [ 那次盗窃 ]
query.due(s, { target: 'mara', at: 7000 });                // [] —— 还没到时候
query.due(s, { target: 'mara', at: 7300 });                // [ { holder: 'harl', ... } ] —— 把这场戏演出来，然后：
ledger.push({ type: 'grudge', at: 7300, holder: 'harl', target: 'mara', over: true });
```

完整示例（用模型读文字、两个玩家角色）见 [`examples/minimal-host/story.mjs`](../examples/minimal-host/story.mjs)。

## 非 JavaScript 的调用方

```
node dist/canon-kernel-cli.mjs request.json        （或把请求从标准输入传进来）
```

```json
{ "world": { ... }, "entries": [ ... ], "ask": [ { "op": "fact", "args": ["manifest", "holder"] } ] }
```

答案是一行 JSON：`{ "api": "0.1.0", "ok": true, "now": 5760, "answers": [ ... ] }`，每个 `ask` 对应一个答案；出错时是 `{ "ok": false, "error": { "code", "message" } }`，退出码为 1。`op` 是 `query` 里的函数名（参数是状态之后的那些），外加 `read.prepare`（`args: [input]`）和 `read.accept`（`args: [step, answer]`）。每个请求都带着完整的账本：这个命令在两次调用之间不保留任何状态。请求样例：[`examples/minimal-host/request.json`](../examples/minimal-host/request.json)。

## 稳定性

- 公开接口就是 [`src/core/api.ts`](../src/core/api.ts) 导出的那些，仓库里其他任何东西都不算。`State` 是不透明的，只能通过 `query` 读。
- `API_VERSION` 遵循语义化版本。在 `0.x` 期间，次版本号变化可能不兼容；`1.0` 之后只有主版本号变化才会。新增条目类型、查询或可选字段不算不兼容。
- 契约测试（[`tests/unit/contract.test.ts`](../tests/unit/contract.test.ts)）保存了一份标准请求和它的答案，以及导出名的清单；改动了其中任何一样，测试就会失败，直到版本号随之提升。
- `read.prepare` 组出的提示词措辞可能在任何版本里改进；`Step` 的形状和 `read.accept` 返回值的形状属于契约。

## 内核里没有的

沿着一部原作的时间线跑故事（历史包、必须或可能发生的原作事件）、逐回合的游戏会话（起草回复、审查、打回重写）、战斗、检查面板，都是建在内核之上的层：SillyTavern 扩展和 Canon Engine Play 是这些层的两个宿主。它们的说明见 [ARCHITECTURE.md](ARCHITECTURE.md)；拆分的计划见 [GENERAL_ENGINE_DESIGN_ZH.md](GENERAL_ENGINE_DESIGN_ZH.md)。
