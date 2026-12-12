# Canon Engine 内核：给任何宿主用的叙事记忆与推理

内核是 Canon Engine 里不知道 SillyTavern、不知道历史包、也不知道「玩家」的那一部分。它把故事里发生过的事记成一本账，并回答关于这本账的问题：现在什么是真的、当时什么是真的、谁知道什么、谁记恨谁以及什么时候找上门、过去的哪些事和眼前这场戏有关。它还能把一段故事文字读成账本条目——用的语言模型由**你**来调用。

- 纯函数：条目进，状态和答案出。内核不存任何东西，也不调用任何东西。
- 没有网络、没有依赖包、没有全局状态。只有一个文件：[`dist/canon-kernel.mjs`](../dist/canon-kernel.mjs)（ES 模块），或者 [`dist/canon-kernel.js`](../dist/canon-kernel.js)（普通脚本）。
- 对运行环境没有要求：只用 JavaScript 语言自带的东西，不用 `TextEncoder`、`console`、定时器、`crypto` 之类宿主提供的对象。内嵌的 V8、QuickJS 可以直接跑。
- 不是 JavaScript？[`dist/canon-kernel-cli.mjs`](../dist/canon-kernel-cli.mjs) 吃一个 JSON 请求，吐一个 JSON 答案。
- 可以直接跑的示例：[`examples/minimal-host/story.mjs`](../examples/minimal-host/story.mjs)（`node examples/minimal-host/story.mjs`）。

接口版本：`API_VERSION`（目前 `0.3.x`），见[稳定性](#稳定性)。英文版：[ENGINE_API.md](ENGINE_API.md)。

## 怎么拿到

没有 npm 包。直接从本仓库取构建好的文件（没有任何依赖）：

```js
import { createWorld, reduce, query, read, API_VERSION } from './canon-kernel.mjs';
```

Node 18+ 和浏览器都能跑。

不能执行模块、只能执行普通脚本的引擎（从 Python、Go、Rust 等内嵌的 V8 或 QuickJS）用 `dist/canon-kernel.js`：执行后留下一个全局对象 `CanonKernel`，上面就是同样的那些导出（语法 ES2020）。

```js
// 先执行 canon-kernel.js 的全文，然后：
var s = CanonKernel.reduce(CanonKernel.createWorld(def), entries);
JSON.stringify(CanonKernel.query.fact(s, 'manifest', 'holder'));
```

自己构建：`npm install && npm run build`。

## 概念

**世界（World）**　有哪些人和东西，以及记哪几种事实。用 `createWorld` 定义一次：实体（人、地点、物品、组织：id、名字、别名）和谓词（一种事实：id 和值的类型）。世界本身不变；故事里发生的事都在账本里。

**账本（Ledger）**　一个由**你**保管的条目数组（放内存、文件、数据库都行）。一条条目说一件事：发生了一件事、某个事实变了、时间过去了、某人得知了某事、某人结了仇。条目按顺序生效。要撤销，就删掉条目重新归并——内核里从不存东西。

**状态（State）**　`reduce(world, entries)` 得到状态，查询读的都是它。状态是推导出来的，随时可以重建；同样的条目永远得到同样的状态。

**时间**　一个整数刻度（tick）。一刻是一分钟、一回合还是一天，由你决定；内核只做比较和加法。刻度必须是整数：按秒计时又带小数的宿主，把一刻定成自己用到的最小单位（比如毫秒）。条目的 `at` 只会把时钟往前推，不会往回拨。`at` 是一段时间 `{ from, to }` 时，这条条目带来的改动从 `from` 起成立，时钟走到 `to`。

**事实**　`实体.谓词 = 值`，从某个时刻起成立。一次改动可以说明持续多久（`lasting`，或 `{ ticks: n }`：到时后恢复成之前的值）。关于事实的每个答案都带着「从什么时候起」（`since`）、是哪条条目让它变成这样的（`entry`：条目在数组里的位置，从 1 数起；是事件就再带 `event`，是写了 `note` 的 `facts` 条目就再带 `note`），只持续一段的值还带着「到什么时候自己结束」（`until`）。

**事件**　发生过的一件事：标题、经过、谁做的（`actors`）、对谁做的（`affected`）、在哪、改变了什么、由之前哪些事件引起（`causes`）。有了 `causes`，日后回想起一个后果时才能把它的来由一起带出来。

**谁知道**　一件事要么是公开的，要么只有做这件事的人和你点名的人知道（`knownTo`）。被做了这件事的人只有在被点名时才知道：没被看见的盗窃，失主并不知道是谁干的。之后可以用 `learn` 条目让某人从那一刻起得知此事。查询可以带 `viewer`，只回答那个人在所问时刻知道的内容。

**后果**　一件事引出的、将要发生的事：发生什么（`what`）、因为哪些事件（`because`）、谁去做（`by`；没人做就留空，比如毒发作、火蔓延）、落到谁或哪里头上（`to`：人、一群人、一个地方；没有特定对象就留空）、最早什么时候（`comes`）、过了什么时候就不会再发生（`lapses`，可选）、是不是带敌意（`hostile`）。`query.due` 告诉你此刻有哪些到了时候；怎么演由你定，演完把发生的事记成事件，并用 `over: true` 了结这条后果。没到时候的用 `query.consequences` 看。`foresee` 这一步可以让模型从刚发生的事推演出后果（见下）。

**仇怨**　后果里的一种：某一个人记恨某一个人并打算动手，等同于一条 `by` 是记恨者、`to` 是对象、带敌意的后果，`due` 和 `consequences` 里也会列出（`kind: 'grudge'`）。它单独留着一种条目，是因为一个人对另一个人的几笔仇常常一起结、一起了。某人记恨某人并打算动手：谁记恨（holder）、记恨谁（target）、为什么（`why` 是文字，`because` 指向引起这笔仇的事件）、最早什么时候来。同一个人对同一个人可以有好几笔仇，每条 `grudge` 条目是独立的一笔，各有各的原因和时间；想改已有的那一笔，就写上它的 `id`。`query.due` 告诉你此刻谁来找某人。「找上门」在你的故事里长什么样由你来演；演完后把发生的事记下，并用 `over: true` 了结这笔仇。

**回想（recall）**　`query.recall` 给出一场戏值得提起的旧事：和你点名的人或物有关的、文字上对得上的、你按 id 点名的，以及这几类事件的起因（往回两步）和后果（往后两步），每条都附带它被想起的原因。细节见[回想是怎么找的](#回想是怎么找的)。

**读文字**　`read.prepare` 用一段文字和当前状态组出给语言模型的请求；你把它发给你用的任何模型；`read.accept` 检查模型的回答并把它变成条目，同时报告这段文字和账面矛盾的地方。用哪个模型、花多少钱、记不记日志、要不要重试，都是你的事。

内核里没有「玩家」。多个玩家角色就是多个实体，对每一个分别问 `due`、`recall`、`knowledge` 即可（`due` 的 `to` 可以一次给多个：这个角色、他所属的群体、他所在的地方）。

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
               aliases?: string[], description?: string,
               aspects?: { mind?: { deliberation: 'rarely'|'situational'|'habitual', sharpness: 'plain'|'sharp'|'exceptional',
                                    approach: string, thinks_hard_about?: string, pushed?: string,
                                    notices?: string, blind?: string, speaks?: string } } }[],
  markers?: { id: string, title?: string, by?: number }[],     // 转折点，见下
  relations?: { people: [id, id],
                stages: { from_event: string | null,           // null：从一开始；否则是一个转折点的 id
                          bond: string,                        // 两人是什么关系
                          views: { who: id, sees: string,      // 这一方怎么看对方
                                   address?: { term: string, use: 'always'|'usually'|'sometimes', when?: string }[] }[],
                          together?: string }[] }[],
})
```

**转折点（marker）** 是世界定义里事先点名的一件事，别的东西挂在它上面：一个值可以「持续到它了结为止」（住院，直到出院）；两人的关系可以「从它发生起」进入下一阶段。内核对一个转折点只知道三样：它的 id、最晚到什么时候算过去（`by`，可不写）、以及了结之后「发生了」还是「不会发生了」。用 `settle` 条目了结它。

**思考方式（`aspects.mind`）** 写一个人行动前花多少心思想（`deliberation`）、想的时候有多准（`sharpness`）、怎么想（`approach`）等，供 `deliberate` 使用。

定义自相矛盾时（同一个 id 用了两次、未知的 kind 或值类型）抛出 `EngineError`（`kind: 'invalid_input'`）。

### `reduce(world, entries) → State`

按顺序应用条目。条目提到了不存在的东西（未知实体、值不符合谓词的类型、事件 id 重复）时抛出 `EngineError`（`invalid_input`），错误信息会说是第几条。世界没有声明的谓词按原样保留、不做检查：想要检查的就声明出来。

### 条目

每条都有 `type` 和 `at`（一个刻度，或表示一段时间的 `{ from, to }`）。任何条目都可以带 `quote`（它依据的原句，`read` 读出的条目都带着）：账本不使用它，只是跟着条目一起由你保存。

| type | 字段 | 含义 |
|---|---|---|
| `event` | `id?`、`title`、`account?`、`actors?`、`affected?`、`places?`、`changes?`、`causes?`、`phrases?`、`knownTo?` | 发生了一件事。`id` 必须唯一（默认 `e<位置>`）。`causes`：之前事件的 id。`phrases`：日后可能用来指这件事的说法。`knownTo`：`'public'`（默认）或一组 id。 |
| `facts` | `changes`、`note?` | 事实变了，但没有值得讲的事件（初始设置、更正）。 |
| `time` | | 时间过去了。 |
| `settle` | `marker`、`happened?` | 一个转折点了结了：发生了（默认），或不会发生了（`happened: false`）。「持续到它为止」的值从这时起结束；从它起算的关系阶段只在它发生了时才生效。同一个转折点再写一条，以后一条为准。 |
| `relation` | `people`（两个 id）、`bond?`、`views?`、`together?`、`ended?` | 两人的关系变了。写了的部分替换原来的那部分，没写的不变；称呼逐条合并（`use: 'dropped'` 表示不再这么叫）。一旦用条目改过一对人的关系，世界定义里后面的阶段不再自动生效。 |
| `entity` | `entity`（同 `createWorld` 里的写法） | 故事里新出现的人或东西。 |
| `name` | `words`、`entity` | 故事里指某人的说法（「那个高个子」是 Kol）。 |
| `grudge` | `holder`、`target`、`id?`、`why?`、`because?`、`comes?`、`over?` | 结一笔仇（`comes`：最早来的刻度，默认立刻；`because`：引起它的事件 id）。每条条目是独立的一笔（`id` 默认 `g<位置>`）；带上已有那一笔的 `id` 则是修改它（`since` 不变）。`over: true` 了结：带 `id` 只了结那一笔，不带则了结这个人对这个人的全部。 |
| `consequence` | `id?`、`what`、`because?`、`by?`、`to?`、`comes?`、`lapses?`、`hostile?`、`over?` | 将要发生的一件事。`because`：之前事件的 id。`by`、`to`：实体 id，可以为空。`comes` 默认立刻；`lapses` 必须晚于 `comes`。`id` 默认 `c<位置>`；带上已有的 `id` 是修改它（`since` 不变）。`over: true` 加 `id`：了结（发生了，或者被避免了）。 |
| `learn` | `who`（一组 id）、`event` | 这些人得知了之前的某件事。 |
| `knows` | `knower`、`subject`、`id?`、`about`、`events?`、`forgotten?` | 某人知道另一人的某件事（不是事件；`events`：它出自哪些事件）。每条条目是独立的一件（`id` 默认 `k<位置>`），同一对人可以有好几件；带上已有那一件的 `id` 则是替换它。`forgotten: true`：带 `id` 只忘那一件，不带则关于这个人的全忘。 |

一次改动（change）是下面之一：

```ts
{ entity, predicate, set: value, lasts?: 'lasting' | { ticks: number } | { marker: id } }
{ entity, predicate, clear: true }
{ entity, predicate, add: [ids], lasts? }     // 用于 entity_set 类型的谓词（成员）
{ entity, predicate, drop: [ids] }
```

### `query`

第一个参数都是状态；可选的 `at` 表示问更早的某个时刻。

**问题里写错了 id 会报错，不会当成「没有」。** 查询里出现不存在的实体（`fact` / `history` 的实体，`recall` 的 `about`、`viewer`，`grudges`、`due`、`knowledge` 的筛选条件）或不存在的事件（`recall` 的 `events`），以及不是整数的 `at`，都抛出 `EngineError`（`invalid_input`），和账本条目一样。只有两个查询本身就是在问「有没有」：`entity(s, id)` 和 `event(s, id)`，没有时返回 `null`。谓词不要求声明，所以没人设过的谓词只是 `{ known: false }`。

| 函数 | 答案 |
|---|---|
| `now(s)` | 时钟 |
| `marker(s, id)` | `{ settled, happened?, at?, by? }`：这个转折点了结了没有、发生了没有、什么时候 |
| `relation(s, a, b)` | 两人现在的关系：`{ people, bond, views, together?, ended?, since }`，没有则 `null` |
| `relations(s, of)` | 这个人现在与所有人的关系 |
| `fact(s, entity, predicate, at?)` | `{ known, value?, since?, until?, entry?, event? \| note? }` |
| `history(s, entity, predicate)` | 每一次变化：`{ at, value?, cleared, until?, entry, event? \| note? }[]`。`until`：这次改动只持续一段，到这一刻自己结束，之后事实是仍然成立的最近一次改动给的值 |
| `entity(s, id, at?)` | `{ id, name, kind, facts: { predicate, value, since }[] }` 或 `null` |
| `who(s, words)` | 这个说法指的实体 id（名字、别名、绑定过的说法）；明确时只有一个 |
| `event(s, id)` | `{ id, title, account, at: { from, to }, actors, affected, places, causes, knownTo }` 或 `null` |
| `recall(s, { about?, text?, events?, viewer?, at?, limit? })` | 事件，最相关的在前，每条带 `why: ('about'\|'text'\|'event'\|'cause'\|'effect')[]` |
| `grudges(s, { holder?, target?, at? })` | `{ id, holder, target, why, because, since, comes }[]`，每笔仇一项 |
| `consequences(s, { by?, to?, at? })` | 还在等着发生的后果（仇怨也在内）：`{ id, kind: 'consequence'\|'grudge', what, by, to, informs, because, since, comes, lapses?, hostile, unaware }[]`，最早的在前。`by`：其中任何一个人要做的；`to`：落到其中任何一个头上的。两者都可以是一个 id 或一组 id。已了结的、过了 `lapses` 的、要做的人全都死了的（`alive` 为 `false`）不在其中。`unaware`：`by` 里此刻没有理由知道某个起因事件的人——人不会为不知道的事行动，这一项不为空就说明这条后果还不成立 |
| `due(s, { by?, to?, at? })` | `consequences` 里时候已到的（`comes` ≤ 所问时刻） |
| `knowsOf(s, who, event, at?)` | 这个人（在所问时刻）有没有理由知道这件事：公开的、他自己做的、或被告知的 |
| `knowledge(s, { knower?, subject?, at? })` | `{ id, knower, subject, about, events, since }[]`，每件知道的事一项 |

#### 回想是怎么找的

`recall` 先找直接相关的事件，再顺着因果往两头各走两步：

- `about`：这些实体是事件的 `actors`、`affected`、`places` 之一，或者事件改了它们的某个事实。`why` 里是 `'about'`。
- `text`：**按字面，不按意思**。把文字和每个事件的标题、经过、`phrases`，以及事件里的人、物、地点的名字和别名比对，看有没有共同的词（中文按相邻两个字算），越少见的词分量越重，够分才算。所以「贝尔从村口的井里打水喝」能对上投毒（文字里有「井」的名字），「贝尔打了一桶水喝」对不上。要按意思找，就由宿主把这场戏里的人、物、地点放进 `about`（比如贝尔所在的那口井），或者给事件写上日后可能的说法（`phrases`）。`why` 里是 `'text'`。
- `events`：你按 id 点名的事件，比如一笔仇的 `because`、一件知情的 `events`。`why` 里是 `'event'`。
- 以上事件的起因（它们的 `causes`，往回两步，`'cause'`）和后果（`causes` 里写了它们的事件，往后两步，`'effect'`）。

带了 `viewer` 时，每一条都只给这个人在所问时刻有理由知道的。所以要回答「村长为什么要找科尔」：`recall(s, { events: 那笔仇的 because, viewer: 村长 })`。

### `read`

```ts
const step = read.prepare(state, { text, at?, idPrefix?, tick?, by?, kind?, language? });
// step.messages：发给对话模型的 [{ role, content }]；step.schema：答案的 JSON Schema；step.maxTokens：答案本身需要的上限
const answer = await yourModel(step.messages);          // 字符串
const result = read.accept(state, step, answer, { cut }); // cut：服务商说这次是到了上限才停的（可不传）
if (result.ok) ledger.push(...result.entries);           // 另有 result.at、result.contradictions、result.notes
else retryWith(result.retry);                            // 再试一次要发的消息；result.problems 说明原因
```

- `idPrefix`：读出的事件 id 的前缀，每段文字用一个不重复的（比如消息 id）。
- **时间由谁定**：
  - 你自己记时间（按秒、按回合）：传 `at`，即这段文字所在的时刻（不早于时钟）。所有条目都记在这个时刻，模型不被问「过了多久」，文字里提到的任何时间都不会推动时钟。
  - 不传 `at`：由模型说这段文字把时钟推到了哪里（「两天后」）。只是被提到的时间（明天的打算、期限、回忆）不算时间流逝。`tick` 是一刻是什么，用文字说（「一分钟」），模型据此数时间。
  - 两种情况下，`result.at` 都是这些条目所在的时刻。
- **只收文字里写到的人**：做事的人、受影响的人、知情的人、得知某事的人、记仇的双方、事实被改的那个实体，必须是这段文字写到的。算作写到的有：
  - 账上的名字或别名出现在原文里；
  - 说这段话的人（`by`）；
  - 模型在答案的 `mentions` 里指出了原文中指这个人的词（代词、称谓、描述），且这个词确实在原文里；
  - 这段文字新带进来的人（名字或引文在原文里）。

  其余的人从条目里去掉，并写进 `notes`（「… is not spoken of in the text」）。事件的地点和事实的新值不做这项检查。代词指的是谁，仍然是模型说的，代码只能确认那个词在原文里。
- **别名（`name` 条目）只收专属的称呼**：专名、绰号、只有这个人才有的头衔。说他是什么、做什么、长什么样的词（「登记者」「眼前的神职者」「那个洗衣妇」）和代词只用来认人（`mentions`），不记成别名，所以不会影响以后按文字的回想。代码另外挡两种：同一个词在一次答案里给了两个人；这个词在账上已经指别人。挡掉的写在 `notes` 里。一个词是不是泛称由模型判断，代码判断不了。
- **每个条目带着原句**：`result.entries` 里读出来的条目都有 `quote`（事件、仇怨、得知、知情、了结的后果、新实体、称呼）。可以原样写进账本。
- **读出的条目类型**：`time`、`entity`、`event`、`name`、`grudge`、`learn`（某人得知了账上的一件事）、`knows`（某人知道了关于另一个人或东西的、不是事件的一件事：秘密、身份、藏在哪里）、`consequence`（了结一条在等的后果）。已经知道那件事的人不会再得到 `learn`，账上已有的知情不会重复。
- `contradictions`：`{ quote, entity, predicate, claimed, actual, exact, since, entry, event? | note? }[]`。条目照样给出；这段文字是保留、改掉还是去问作者，由你决定。
  - 布尔、数字、实体、有固定取值（`allowed_values`）的文字：代码直接比，不一样就报，`exact: true`。
  - 自由文字（`string` 且没有 `allowed_values`）：两句话写法不同不等于矛盾（「水里有毒」和「井被人下了毒」是一回事），代码分不出来，所以由读这段文字的模型判断两者能不能同时为真，它说不能才报，`exact: false`。想要代码级的确定，就给这个谓词列出 `allowed_values`。
  - 只报账面上已有值的事实；这段文字自己改掉的不算矛盾。
- `accept` 从不轻信模型：引文必须在原文里，id 必须存在，值必须符合谓词类型。不合格的会被去掉，并且每一样都列在 `notes` 里（不存在的人、原文没写到的人、不存在的起因事件、不在原文里的引文和说法、类型不对的值）。
- `by` 写了不存在的实体，或 `at` 早于时钟、不是整数时，`read.prepare` 抛出 `invalid_input`。
- 请求里的人物表带着每个实体的 `description`：文字用身份称呼某人（「那个洗衣妇」）时，模型靠它认出是账上的谁，而不是当成新人物。

#### 答案被截断

`read` 和 `foresee` 一样。`step.maxTokens` 是答案本身需要的量；会先思考再回答的模型，思考也算在上限里，要在这之上另加。

- 答案是空的，或者 JSON 没有写完：`accept` 返回 `{ ok: false, cut: true, problems, retry }`。这时 `retry` 就是原来的请求，应该调大上限后重发，而不是把残缺的答案发回去让模型改。
- 服务商明确说了是到上限才停的（OpenAI 兼容接口的 `finish_reason: "length"`，Anthropic 的 `stop_reason: "max_tokens"`），把 `{ cut: true }` 作为第四个参数传给 `accept`，结果相同。
- 被截断的答案绝不会被当成「什么都没有」：`ok: true` 且条目为空，只在模型完整地回答了「没有」时出现。

### `foresee`：一件事会引出什么

```ts
const step = foresee.prepare(state, { events?, background?, guidance?, tick?, idPrefix?, limit?, language? });
const result = foresee.accept(state, step, await yourModel(step.messages), { cut });
if (result.ok) ledger.push(...result.entries);           // consequence 条目（以及它们带进来的 entity 条目）；另有 result.notes
```

- `events`：从哪些事件想起（id；默认最近五件）。请求里带着每件事的经过、谁做的、**谁知道**，以及它们的起因和已经在等的后果，还有每个实体的 `description`。
- `background`：你对这个世界的说明，账本里没有的那部分：设定、规矩、谁管什么、出了这种事通常会怎样。整份给或只给相关的部分都行，原样交给模型，不截断。没有它，模型只能凭账本推，后果会很泛；这个世界特有的后果要靠它。
- `guidance`：你对「想要什么样的后果」的说明（题材、分寸、别碰什么）。
- 模型给出：会发生什么、因为哪件事、谁去做（或没人做）、落到谁头上、谁会由此得知起因（`informs`）、多久以后、多久以后就不会再发生、是否带敌意。
- **「没人做」和「得知」**：`by` 为空只用于根本没有行动者的事（药性发作、天气、疾病、期限到了）。某人的使魔、仆从、法术、装置做的事，算那个人做的。
  - `informs` 是这条后果发生时会得知起因事件本身的人。对一件事的知情只能从知情的人那里传出去：`informs` 里有人还不知道某个起因，而 `by` 为空，这条就被去掉并写明原因（「消息传进他耳朵里」「使魔在门外望见」都属于这种）。
  - `by` 不为空时，原有的检查照旧：去做的人必须知道每一件起因。
  - 发现一件事留下的痕迹（尸体、空箱子）不算得知那件事，`informs` 为空，可以没人做。
  - 模型如果把「某人得知」写进 `what` 却不填 `informs`，代码查不出来；这一点靠提示词。
  - `read` 读到这条后果发生时，会替 `informs` 里被文字写到的人给出 `learn` 条目。
- **账上还没有的人**：后果可以由一个账上还没有的人或组织去做，或者落到他们头上（行会、巡回法官、被请来的大夫）。`result.entries` 里，这个人的 `entity` 条目排在用到他的那条后果前面，照顺序写进账本即可；没被任何一条留下的后果用到的新人物不会给出。同名的人不会建第二次。
  - 新来的人只知道人人都知道的事：起因里有不公开的事件时，他不能是去做的人，这一条会被去掉并写明原因。该先发生的是「知情的人去告诉他」，那一条里他在 `to`。
- `accept` 的检查：起因必须是账上的事件；人必须是账上的人或答案里新带进来的人；**去做的人必须有理由知道每一件起因**（不知道的整条去掉——该先发生的是「有人告诉他」那一条，由知情的人去做）；已经在等的不重复；超过 `limit`（默认 5）的去掉。去掉的每一条都在 `notes` 里写明原因。
- 答案被截断时见上面「答案被截断」。
- 之后的事由 `read` 接上：`read.prepare` 的请求里带着在等的后果，文字里写到某条后果发生了（或再也不可能了），`read.accept` 就给出了结它的条目，并把它的起因接到发生的那个事件的 `causes` 上。

一个回合的常见用法：`read` 读完这回合的文字 → 对新事件调一次 `foresee` → 下回合开场前问 `due`。

### `deliberate`：会动脑的人怎么看眼前这一刻

给出几个人和一段刚发生的文字，问模型：他们各自怎么看、想要什么、接下来做什么。每个人只凭自己知道的东西来想。

```ts
const step = deliberate.prepare(s, {
  people: ['anna', 'kol'],        // 1 到 6 个人
  text: '……刚发生的那段文字……',
  leave?: ['bela'],               // 这些人的言行由别人决定（玩家的角色、另一位作者的角色）：谁的打算都不替他们做决定
  known?: true,                   // 默认 true：内核从账本里给每个人列出他知道的东西；false：你已经自己写进 background
  background?: string,            // 场景、世界、谁在哪
  rules?: string[],               // 你自己的规则，每条一句
  language?: string,
});
// 把 step.messages 发给模型，拿回文字 answer
const r = deliberate.accept(s, step, answer);
// r = { ok: true, minds: [{ who, reads: [{ what, basis?, sure?, surface: 'say'|'show'|'keep', purpose? }], wants, move, next? }], notes }
```

- **每个人知道什么由内核按账本列出**，不靠模型自觉：与这一刻有关、且此人有理由知道的事件（`known_events`）、他知道的别人的事（`knows_about`）、他与别人的关系（`relations`）、他已经打算做的事（`means_to`）。别人才知道的事不会出现在他那一栏里。
- 写了 `aspects.mind` 的人按它来想；没写的，当作符合其描述的普通人。
- `reads` 是他的判断，每条带「怎么露出来」：`say` 说出口（`purpose`：说出来图什么）、`show` 不说但做出来、`keep` 藏着。
- **不往账本里写任何东西**：打算不是发生了的事。他之后真做了什么，由 `read` 从讲述它的文字里读出来。
- 答案不能用或被截断时，返回值与 `read` 相同（`ok: false`、`retry`、`cut`）。

### `judge`：按设定判一回合对抗

对抗指结果取决于双方本事高下的较量：打斗、追逐、从守卫眼皮底下溜过去、比试技艺。想让引擎来判的世界，要给出**设定图**（`createWorld` 的 `setting`：这个世界靠什么运转、它的规则与概念作为节点、节点之间的联系），并在各个实体上写明他们会什么（`aspects.abilities`，分部分写：原理、效果、条件、代价、限制、克制）和对抗时怎么行事（`aspects.combat_style`）。

对抗状态和别的东西一样记在账本里，用条目写入：

```js
{ type: 'confrontation', at, participants: [ids], over?, things?: [{ node, why }], ended?: [nodes], why? }
{ type: 'state', at, who, text, count?, lasts?: 'lasting' | { ticks }, removed?, node?, while? }   // 受伤、力竭、拿着什么
{ type: 'link', at, who, node, label, removed? }     // 某人从此拥有设定里的某样东西
{ type: 'saw', at, who: [ids], node, part? }          // 他们亲眼见过这项能力：从此知道
```

用 `query.confrontation(s)`、`query.states(s, id)`、`query.links(s, id)`、`query.setting(s)` 查询。

```js
const step = judge.prepare(state, { message, played?, present?, places?, sources?, fixed?, recent?, time?, budget?, language? });
let r = judge.accept(state, step, await yourModel(step.messages));
if (r.ok === 'again') r = judge.accept(state, r.step, await yourModel(r.step.messages));
// r.ruling：{ exchanges: [{ actor, text, basis: [{ ref, quote? }], unsupported? }], outcomes, statuses, witnessed, handovers?, joined, ended?, over, overWhy, stopAt, reasoning, notes }
// r.entries：状态、物品易手、谁见到了什么、对抗结束，可以直接追加进账本
```

- **裁定者看到什么，由内核从账本里取**：对抗中的每个人及其状态、手里拿着什么、账本此刻对他们的记载、对抗时怎么行事；他们够得着的那部分设定图（自己的能力、手中物品和所属组织带来的东西、与之相连的规则），由近及远、在预算之内；每个人对别人的能力知道多少（标为不公开的能力，只有拥有者和亲眼见过的人知道，按部分算）。
- **`played`**：`message` 写的是谁的行动（有人在扮演他们）。他们不会做消息里没写的事；消息为他们的行动写明的结果，**除非有客观机制阻挡，否则成立**：设定里的一个节点、某份资料的原话、账本对某人此刻的记载。只凭主观判断就拦下的裁定不会被接受：`accept` 返回 `ok: 'again'`，附上同一份请求并注明该结果成立。没有人被扮演时，所有人都由裁定者按各自的行事方式和所知来决定。
- **每一次交手都有依据**，并由代码核对它确实在给裁定者看的东西里：节点 id、资料的 `ref` 加原话、`style:<id>`、`world:<id>` 加账本里的原话，或 `judgement`（此时标 `unsupported`）。不属于这几种的依据会被去掉。
- `fixed`：这一回合不能造成的事，因为它要由之后的某件事来造成（`{ ref, entity, predicate, value, only_by }`）：对它的尝试会差一点，会造成它的结果会被拦下。
- **回合停在被扮演的人下一次必须做决定的地方**（`stopAt`）。这一回合发生了什么，由根据裁定写出来的文字来讲：用 `read` 读那段文字得到事件。
- 不能用或被截断的回答，处理方式与 `read` 相同。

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
query.fact(s, 'manifest', 'holder');                       // { known: true, value: 'mara', since: 1440, entry: 2, event: 'theft' }
query.recall(s, { about: ['manifest'], viewer: 'harl' });  // [] —— Harl 不知道

// 第 4 天：有人告诉了 Harl，他打算明天去算账
ledger = [...ledger,
  { type: 'learn', at: 5760, who: ['harl'], event: 'theft' },
  { type: 'grudge', at: 5760, holder: 'harl', target: 'mara', why: 'she stole his manifest', comes: 7200 },
];
s = reduce(world, ledger);
query.recall(s, { about: ['manifest'], viewer: 'harl' });  // [ 那次盗窃 ]
query.due(s, { to: 'mara', at: 7000 });                    // [] —— 还没到时候
query.due(s, { to: 'mara', at: 7300 });                    // [ { id: 'g4', kind: 'grudge', by: ['harl'], ... } ] —— 把这场戏演出来，然后：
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

答案是一行 JSON：`{ "api": "0.6.0", "ok": true, "now": 5760, "answers": [ ... ] }`，每个 `ask` 对应一个答案；出错时是 `{ "ok": false, "error": { "code", "message" } }`，退出码为 1。`op` 是 `query` 里的函数名（参数是状态之后的那些），外加 `read.prepare`（`args: [input]`）和 `read.accept`（`args: [step, answer]`，或 `[step, answer, { "cut": true }]`）、`foresee.prepare`（`args: [input]`）和 `foresee.accept`（参数同 `read.accept`）。每个请求都带着完整的账本：这个命令在两次调用之间不保留任何状态。请求样例：[`examples/minimal-host/request.json`](../examples/minimal-host/request.json)。

## 稳定性

- 公开接口就是 [`src/core/kernel/api.ts`](../src/core/kernel/api.ts) 导出的那些，仓库里其他任何东西都不算。`State` 是不透明的，只能通过 `query` 读。
- `API_VERSION` 遵循语义化版本。在 `0.x` 期间，次版本号变化可能不兼容；`1.0` 之后只有主版本号变化才会。新增条目类型、查询或可选字段不算不兼容。
- 契约测试（[`tests/unit/contract.test.ts`](../tests/unit/contract.test.ts)）保存了一份标准请求和它的答案，以及导出名的清单；改动了其中任何一样，测试就会失败，直到版本号随之提升。
- 两个构建文件在一个没有任何宿主对象的环境里跑同一份标准请求，也是契约测试的一部分。
- `0.6.0`（在 `0.5` 上增加；`0.5` 的请求答案不变）：对抗状态（`confrontation`、`state`、`link`、`saw` 条目；`query.confrontation` / `states` / `links` / `setting`）与 `judge` 步骤；`query.written`（世界对一个实体写下的东西，按此刻生效的版本：性情、头脑、对抗时的行事、能力）、`query.ties`（某人手里有什么、属于哪些组织）、`query.frames`（时间不走主时钟的地方的当地时间）。`read` 认得世界的转折点（列出未了结的、接受 `lasts: { marker }`、文字了结某个转折点时给出 `settle` 条目），接受 `same_as`（其实是已知的人换了个说法），并用长期实测得来的检查核对「文字默认为真的事」与账本（记在文字没提到的地方上、或句子没提到的持有人上的，不算；自身没有记载但位于已毁之地内的东西算矛盾：`Contradiction.inside`）。
- `0.5.0`（在 `0.4` 上增加；`0.4` 的请求答案不变）：转折点（`createWorld` 的 `markers`、`settle` 条目、`query.marker`、`lasts: { marker }`）；两人关系（`createWorld` 的 `relations`、`relation` 条目、`query.relation` / `relations`）；`deliberate` 步骤与 `aspects.mind`；`read` 会读出两人关系的变化（请求里带上两人现在的关系，答案里的变化成为 `relation` 条目：结交、反目、改口换称呼等），并且认得世界的转折点（请求里列出尚未了结的转折点；文字里某个转折点发生了或再也不会发生，就得到一条 `settle`；一项状态可以「持续到某个转折点」，例如「关到开堂为止」）。变严的一处：`lasts` 或关系阶段点名了世界里没有定义的转折点，现在会被拒绝（以前会收下，但永远不会结束）。
- `0.4.1`：后果多了 `informs`（发生时谁会得知起因），`foresee` 据此不再收「没人做却让人得知了不公开的事」的后果；`read` 不再把泛称记成别名。
- `0.4.0`（不兼容 `0.3`）：`read` 可以由宿主定时间（`at`），只收文字里写到的人（`mentions`），条目带原句（`quote`），能读出 `knows`，结果多了 `at`；`foresee` 有了 `background`，可以带进账上还没有的人；被截断的答案明确报 `cut`；`consequences` / `due` 的 `by` 可以是一组 id。不兼容之处：原文没写到的人现在会被 `read.accept` 去掉；`read` 请求里的人物表多了一栏描述。
- `0.3.0`（不兼容 `0.2`）：新增通用的「后果」（`consequence` 条目、`query.consequences`、`query.knowsOf`、`foresee` 步骤，`read` 会了结写到的后果）；`query.due` 改为回答所有到时候的后果，筛选条件从 `target` 改成 `by` / `to`，答案的形状随之改变。
- `0.2.0`（不兼容 `0.1`）：同一对人可以有多笔仇怨、多件知情（原先后一条盖掉前一条），视图多了 `id`；查询里写错 id 报错（原先返回空）；`recall` 带出后果并可按事件 id 问；事实的答案带 `entry` 和 `until`，没写 `note` 的 `facts` 条目不再显示占位的 "Facts"；自由文字的矛盾由模型判断后报告（`exact`）。
- `read.prepare` 组出的提示词措辞可能在任何版本里改进；`Step` 的形状和 `read.accept` 返回值的形状属于契约。

## 内核里没有的

沿着一部原作的时间线跑故事（历史包、必须或可能发生的原作事件）、逐回合的游戏会话（起草回复、审查、打回重写）、世界对玩家的反应、幕后结算、战斗、检查面板，都是建在内核之上的层（其中「世界会有什么反应」里通用的那部分，就是这里的后果和 `foresee`；会话层自己的那几步目前仍然绑着历史包和玩家，还没有搬到这上面来）：SillyTavern 扩展和 Canon Engine Play 是这些层的两个宿主。它们的说明见 [ARCHITECTURE.md](ARCHITECTURE.md)；拆分的计划见 [GENERAL_ENGINE_DESIGN_ZH.md](GENERAL_ENGINE_DESIGN_ZH.md)。
