# 更新日志 / Changelog

本文件记录 Pagehand 的重要变更。
All notable changes to Pagehand are documented in this file.

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/)。
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### 新增 / Added

- 运行时可观测性补到「单次模型调用」这一级：诊断包新增 `llmEvents`，逐次记录开始时间、墙钟耗时、首个可见文本的延迟、结束原因（`stop` / `toolUse` / `length` / `error` / `aborted`）、输出与思考 token、缓存命中，以及「慢」和「超时」标记；`summary.md` 增加「模型调用」表并直接给出模型累计与工具累计的对照，慢在模型还是慢在工具一眼能分清。模型以 `length` 结束时单独记一条「输出被截断」。
- Observability now reaches the individual model call: diagnostic bundles carry `llmEvents` with start time, wall-clock duration, first visible token latency, finish reason (`stop` / `toolUse` / `length` / `error` / `aborted`), output and reasoning tokens, cache reads, plus "slow" and "timeout" marks. `summary.md` gains a model-call table and a model-vs-tool time comparison, so it is obvious whether a stall was the model or a tool. A call that ends with `length` is flagged as truncated output.

- 单次模型调用有看门狗：判活看「流上还有没有增量」，不看「用户看见了几行字」。静默 45 秒先在对话里说明「模型响应较慢，可按停止中断」，静默满 120 秒认为连接已经死透并中止，单次累计超过 10 分钟即使还在吐字也中止；两种中止都记为 `llm_timeout`（不再和「没有进展」混用）。思考与工具参数的增量同样算活，所以「长时间思考但一个字没给」不会再被误杀成超时。
- Each model call now has a watchdog that judges liveness by whether the stream is still producing deltas, not by how many lines the user can see: a 45-second gap shows a "still generating, you can stop it" note, 120 seconds of silence aborts it as a dead connection, and a call running past 10 minutes is aborted even while still streaming. Both aborts record the stop reason `llm_timeout` (no longer conflated with "no progress"). Thinking and tool-argument deltas count as activity, so a long reasoning phase that has not produced visible text yet is no longer killed as a timeout.

- 收尾守卫：本轮一次副作用动作都没有、结论又只是一句「我先看看 / 接下来……」时，运行时自动追一句「继续执行」并只提醒一次（预算已用 90% 或用户点过停止则不催）。提示词第 29 条从建议变成了兜底。
- Turn-end guard: when a turn made no side-effecting calls and ends with a progress line such as "I'll take a look first", the runtime appends one "keep going" nudge, at most once per turn (skipped when 90% of the budget is gone or the user already stopped). Prompt rule 29 is now enforced rather than merely suggested.

- 新增 `execute_js`：在指定标签页的主世界里执行一小段 JavaScript 并取回返回值，作为结构化工具表达不了时的最后一层（虚拟列表累积、页面 JS 状态、`localStorage`、调用页面自己的函数）。不做执行前确认，直接执行；站点与实际目标仍记入诊断包，事后可复盘。执行结果有明确契约：字符串原样、对象转 JSON、没有 `return` 单独报 `no_value`、不可序列化与超限（20 万字符）都各自给下一步；超时只停止等待并如实说明脚本可能仍在页面里跑；严格 CSP 拦截时直接给出替代方案而不是静默失败。
- Added `execute_js`: runs a short piece of JavaScript in the target tab's main world and returns its value, as the last resort when structured tools cannot express the task (accumulating a virtual list, reading page JS state or `localStorage`, calling the page's own functions). Every run needs its own confirmation, with no "always allow" and no per-site memory. Results follow an explicit contract: strings verbatim, objects as JSON, a missing `return` reported as `no_value`, and unserialisable or oversized results (200k characters) each carrying their own next step. A timeout only stops waiting and says plainly that the script may still be running; a strict CSP block names the alternatives instead of failing silently.

- 会话文件从「能存能读」变成「能整理」：新增四个工具。`create_dir` 建目录（缺的上级一起建）；`move_file` 改名或移动，目录连同里面所有内容一起搬，`to` 写成已有目录就按原文件名放进去，目标被占用时拒绝覆盖、不把目录移进自己的子目录；`search_files` 可按正文找「哪份文件提到过某个词」（返回路径 + 行号 + 该行内容），也可按文件名/路径找文件；`edit_file` 只替换文件里的一段，原文必须唯一匹配，出现 0 次或多次都会说明下一步该怎么改，改完返回前后片段供核对。`delete_file` 同时支持删空目录，非空时拒绝并说明还剩几项。
- Session files now go beyond read/write to actual organising, through four new tools. `create_dir` creates directories (including missing parents); `move_file` renames or moves a file, or a whole directory with everything inside it, treats an existing directory as "move into it", refuses to overwrite an occupied target and refuses to move a directory inside itself; `search_files` finds which file mentions a phrase (path, line number and that line) or locates a file by name/path; `edit_file` replaces one passage, requires the original text to be unique, and explains the next step when it matches zero or several times, returning a snippet around the change for review. `delete_file` now also removes empty directories and refuses non-empty ones while reporting how many entries remain.

- 目录是会话文件系统里的真条目（`kind: 'dir'`），所以「建好但还空着」的目录能被列出、也能被删；但它默认不出现在文件列表和「文件」抽屉里——那些地方要的是能打开的文件，路径本身已经带着目录前缀。
- Directories are real entries in the session file system (`kind: 'dir'`), so a directory that exists but is still empty can be listed and deleted. They stay out of the default file listing and the Files drawer, which are about openable files; the path itself already carries the directory prefix.

- 新增 `todo` 工具与会话级任务清单：用户一次交代多件事、或步骤可拆（三步以上）时，模型先建一份最多 8 条的扁平清单，每完成一步就更新；清单独立于上下文压缩，跟着会话落盘，侧边栏重连也不丢。输入框上方有一条可折叠的进度条（`任务 2/5 · 当前项`），点开能看全部条目的完成状态。清单只在还有未完成项时注入下一轮，全部完成就不再占上下文。
- Added the `todo` tool and a session-level task list: when the user hands over several things at once, or the work splits into three or more steps, the model first writes a flat list of at most eight items and updates it as each step finishes. The list lives outside context compaction, is saved with the session, and survives a side panel reconnect. A collapsible progress row above the composer (`2/5 · current item`) expands into every item with its state. The list is only injected into the next turn while something is still open, so a finished list stops costing tokens.

- `pdf` 工具多一种来源：除了标签页，也能读会话文件里的 PDF（`path` 参数，如 `files/uploads/合同.pdf`）。离屏文档直接解析文件字节，不再走网络下载；`info` 先给页数和目录，`read` 用 `page_range` 只取需要的页。文件不是 PDF、是文本、或不存在时会明确说下一步该用哪个工具，而不是一句「读不了」。
- Added a second source to the `pdf` tool: besides tabs it can read PDFs stored in session files through the new `path` argument (e.g. `files/uploads/contract.pdf`). The offscreen document parses the stored bytes directly, without a network fetch; `info` returns the page count and outline and `read` takes only the requested `page_range`. A missing file, a text file or a non-PDF now names the tool to use next instead of a bare failure.

- 用户可以把 PDF 直接拖进输入框：文件存进 `files/uploads/`，消息里只带路径、大小和页数，模型用 `pdf` 的 `path` 参数按页读。气泡里显示文件标签，点开就是会话文件页；单条消息最多 3 个文件、单个不超过 20 MB。页数预读失败也照常保存，只是提示里写「页数未读到」。
- PDFs can now be dragged straight into the composer: the file lands in `files/uploads/`, while the message carries only the path, size and page count, and the model reads pages through the `pdf` tool's `path` argument. The bubble shows a file chip that opens the session file page; up to three files per message, 20 MB each. If the page count cannot be read in advance the file is still stored, with the hint saying the count is unknown.

- 上下文压缩不再只留摘要：被压掉的原文会先归档到 `cache/archive/turn-N.md`，摘要的「原文句柄」里多一行路径，需要细节时可以 `read_file` 分段回读；摘要同时写明「如无必要不要回读」，避免把刚省下的 token 又花回去。归档失败不拦压缩，只是这段原文找不回来。
- Compaction no longer keeps only the summary: the raw text being dropped is archived to `cache/archive/turn-N.md` first, the summary's reference list gains that path, and details can be read back with `read_file` in ranges. The summary also says not to re-read unless necessary, so the tokens just saved are not spent again. A failed archive does not block compaction; only that raw text becomes unrecoverable.

- 联网搜索的引擎不再写死两个：内置扩到 Bing、百度、Google、DuckDuckGo 四个，设置里可以任选一个当默认；还能填「结果页地址模板」添加自定义引擎——把查询词的位置写成 `{query}`（也兼容 `%s`、`{searchTerms}`、`{search_term}`、`{q}`），输入时实时预览拼好的地址、确认词落在哪，校验不通过不让存；加进来的引擎出现在默认引擎列表里，可以直接选。自定义引擎用一套通用链接抽取兜底，不给某个网站单独写规则；主引擎被拦截或空结果时只在内置引擎之间降级。`web_search` 的 `engine` 参数也放开，用户点名某个引擎（含自定义的）时模型可以按名匹配。

- Search engines are no longer hardcoded to two. Built-ins now cover Bing, Baidu, Google and DuckDuckGo, and you can pick any of them as the default in settings. You can also add a custom engine by supplying a results-page URL template — write the query position as `{query}` (also accepting `%s`, `{searchTerms}`, `{search_term}`, `{q}`), with a live preview of the assembled URL and validation that blocks a save until it is well-formed; added engines show up in the default list so you can select them. Custom engines fall back to a single generic link extractor rather than per-site rules, and the blocked/empty fallback only runs across built-in engines. The `web_search` `engine` argument is now open, so when the user names an engine (including a custom one) the model can match it by name.

- 新增导出：会话文件可以一键变成 Excel、HTML 或 PDF。Excel 从 Markdown 表格 / CSV / TSV / JSON 还原，表头加粗、首行冻结、中文列宽按两格算；HTML 是样式内联的单文件网页；PDF 在新标签页里排版好，用浏览器打印「另存为 PDF」保存，中文不嵌字体所以不会出现方块。二进制文件不提供转换，只原样下载。
- Added export: a session file can become Excel, HTML or PDF in one click. Excel is rebuilt from Markdown tables / CSV / TSV / JSON with a bold frozen header and CJK-aware column widths; HTML is a single file with inline styles; PDF is laid out in a new tab and saved through the browser's "Save as PDF", so no font is embedded and CJK text never turns into boxes. Binary files are not converted, only downloaded as-is.

- 新增会话文件与「文件」抽屉：Agent 抓取的网页/文件、写下的文本都按会话存在这台电脑的浏览器里；顶栏入口可以预览前 2000 字、下载、删除，角标显示当前会话文件数，「其他会话」折叠后展开才查。删除会话时它名下的文件一起清掉。

- Added per-session files and a Files drawer: pages and files the agent fetches, plus text it writes, are stored locally per session. The header entry previews the first 2000 characters and offers download and delete; a badge shows the current session's file count and other sessions stay collapsed until opened. Deleting a session also removes its files.

- 新增 `fetch_url` / `read_file` / `list_files` / `write_file` / `delete_file` 五个工具：`fetch_url` 只发 GET、不带 cookie，流式读取并限制体积；`read_file` 支持分段与关键词查找；`write_file` 只写文本、同名整体覆盖；`delete_file` 不可撤销。写操作都接入了权限门禁：新文件不打扰，覆盖和删除会先确认，且不提供长期授权。

- Added five tools — `fetch_url`, `read_file`, `list_files`, `write_file` and `delete_file`. `fetch_url` sends GET only, omits cookies, streams the body and enforces a size cap; `read_file` supports ranged reads and keyword search; `write_file` writes text and replaces the whole file; `delete_file` is irreversible. All writes go through the permission gate: new files do not interrupt, overwriting and deleting ask first, and neither offers a permanent grant.

- 新增 `web_search` 工具：需要外部资料时由模型自己在后台标签页里搜索，返回标题、链接和摘要；只给候选入口，正文仍要打开页面再读。设置页可以选默认引擎（Bing / 百度），主引擎被拦截或返回空结果时自动降级到另一个；搜索词会发给你选择的搜索引擎。

- Added the `web_search` tool: when the model needs outside material it searches in a background tab and returns titles, links and snippets. Results are entry points only — the page still has to be opened and read. Settings let you pick the default engine (Bing / Baidu), and a blocked or empty result falls back to the other engine. Queries are sent to the engine you choose.

- 设置页改为整页分区：通用、模型、隐私与安全、高级、关于。站点授权可以逐条撤销；可以设置打开侧边栏时默认展示上次会话、新对话或历史列表；可以清除本机会话数据或恢复默认偏好。所有设置立即生效，不需要点保存。

- Rebuilt settings as a full page with sections for general, model, privacy, advanced and about. Site grants can be revoked one by one; the panel can open on the last session, a new chat or history; local session data can be cleared or preferences reset. Changes apply immediately without a save step.

- 新增 `tab` 标签页工具：支持默认后台打开、切换和刷新网页标签页；普通浏览器操作不额外确认，高风险动作仍每次确认。

- Added the `tab` tool for opening tabs in the background by default, switching tabs, and reloading pages. Routine browser actions do not require extra confirmation; high-risk actions still require confirmation each time.

- 新增只读工具 `collect`：按 CSS 选择器批量提取当前页面里的一组重复项（评论、搜索结果、商品、表格行），返回条数和前 N 条样本；不点击、不滚动、不执行任意代码。

- Added the read-only `collect` tool: given a CSS selector, returns the item count and a bounded sample from repeated items such as comments, search results, products and table rows. It never clicks, scrolls or executes arbitrary code.

- 新增会话文件系统（VFS）和三个工具：`fetch_url` 抓取 http(s) 地址并保存到会话文件，只支持 GET、不带 cookie，只回路径、大小和 1KB 预览；`read_file` 按 head / range / search 读取 `vfs://` 文件；`list_files` 列出当前会话保存过的文件。同一段内容被多个路径引用时只存一份，删除会话时一起清理；抓取的内容不会自动塞进对话。

- Added a per-session virtual file system with three tools: `fetch_url` downloads an http(s) URL into a session file (GET only, no cookies) and returns only the path, size and a 1 KB preview; `read_file` reads `vfs://` files by head / range / search; `list_files` lists files saved in the current session. Identical content referenced by multiple paths is stored once, files are removed with their session, and fetched content is never dumped into the conversation automatically.

### 修复 / Fixed

- 修复截图被误判成重复：重复调用护栏只比较文字，而截图的正文是固定元数据（视口尺寸），连续截图因此被当成「逐字相同」，第 5 次直接以 `stuck` 结束整轮。现在指纹把图片一起算（长度 + FNV 哈希），画面变了就不算重复；画面确实没变仍会判定没有进展。
- Fixed screenshots being mistaken for repeats: the repeat guard compared text only, while a screenshot's text is fixed viewport metadata, so successive screenshots looked byte-identical and the fifth one ended the turn as `stuck`. The fingerprint now includes the image (length + FNV hash), so a changed frame is no longer a repeat, while a genuinely unchanged frame still counts as no progress.

- 修复「输出被截断」直接收轮：模型以 `length` 结束、正文很短且没有动手时，自动提醒继续一次；同时放宽进度叙述识别，「我看到这是白板。我先确认工具」这类先叙述现状的收尾也能识别。
- Fixed turns ending on a truncated response: when the model stops with `length`, produced only a short line and had not acted yet, the runtime now nudges it to continue once. Progress-narration detection also accepts a leading status sentence such as "I can see this is a whiteboard. Let me first check the toolbar".

- 修复单次输出上限被写死成 8,192：所有模型共用同一个常量，思考型模型的推理阶段就能把它吃光，回答停在半句话、工具参数根本发不出去。现在按模型名给保守上限（数值取自依赖库自带的模型目录，同一前缀取其中最小档：deepseek-v4 / deepseek-flash 384,000，老款 deepseek 65,536，claude 64,000，gpt-4.1 与 gemini 32,768，glm 16,384，kimi 98,304，未知模型回落 16,384），并且和上下文窗口一样可以在设置里按模型覆盖。诊断包里的「首 token」仍然只记第一个可见字符，思考耗时不会污染这个指标。
- Fixed the per-call output cap being hard-coded to 8,192 for every model: a reasoning model could spend that entire budget thinking, so answers stopped mid-sentence and tool arguments were never emitted. The cap now comes from a per-model-name table of conservative values (taken from the model catalogue shipped by our provider library, using the smallest entry per prefix: deepseek-v4 / deepseek-flash 384,000, legacy deepseek 65,536, claude 64,000, gpt-4.1 and gemini 32,768, glm 16,384, kimi 98,304, unknown models fall back to 16,384), and — like the context window — can be overridden per model in settings. The "first token" metric still marks the first visible character only, so thinking time no longer skews it.

### 变更 / Changed

- `execute_js` 不再弹执行前确认：实测一轮任务弹 10 次、累计等待 826 秒（占整轮 90%），而选择全是「允许」，重复确认没有带来额外判断。现在脚本直接执行，权限只保留目标绑定（实际执行的标签页会校验）与 trace 记录；`chrome://` 这类页面仍然直接拒绝。
- `execute_js` no longer asks before executing: one real task produced ten prompts and 826 seconds of waiting (90% of wall time), all answered "allow", so the repeated confirmation added no judgement. Scripts now run directly; the only remaining control is target binding (the tab actually executed is verified) plus trace records. Non-web pages such as `chrome://` are still rejected.

- 移除「单轮预算」：设置里的快速 / 标准 / 深度档位、运行块上的预算条、以及按调用次数 / token / 时长拦截的整套逻辑都删掉了，一轮任务不再有配额。现在只有三类护栏会让它提前停下：重复调用没有进展（`stuck`）、单次模型调用超过 120 秒（`llm_timeout`）、用户主动停止（`aborted`）；上下文占满窗口时仍由压缩流程处理，压不下去才中止。运行块继续显示步数、token 和耗时，只是不再有上限。
- Removed the per-run budget: the fast / standard / deep presets, the budget bar on the run block, and the whole call/token/time gating path are gone, so a turn no longer has a quota. Only three guards can end a turn early now: no progress from repeated calls (`stuck`), a single model call exceeding 120 seconds (`llm_timeout`), and the user stopping it (`aborted`). Context pressure is still handled by compaction and only aborts when it cannot get under the limit. The run block still reports steps, tokens and elapsed time, just without caps.

- 文件分成「成果」和「工作文件」两层：`files/` 是交付给你的东西，抽屉默认展示、角标只数它；`fetch_url` 抓来的原文固定落在 `cache/`，在抽屉里折叠，可以一键清理（只删工作文件，成果不受影响）。历史会话里已经混在 `files/` 的抓取文件不会自动搬家。
- Files now split into deliverables and working files: `files/` holds what the agent delivers and is what the drawer shows and the badge counts; material pulled by `fetch_url` always lands in `cache/`, which stays collapsed in the drawer and can be cleared in one step without touching deliverables. Fetched files that older sessions already put under `files/` are not moved automatically.

- 抓取网页时先转成 Markdown 正文再存（正文抽不出来时退回整页转换），不再把原始 HTML 顶着 `.md` 后缀存下来；转换不可用就老实存 `.html`，正文少于 200 字会提示改用 `tab` + `read_page`。
- Fetched pages are converted to Markdown before being saved, falling back to whole-page conversion and then to raw `.html`; the result says so when conversion was not available, and pages with under 200 characters of text point the model at `tab` + `read_page` instead.

- 连续 5 次读到逐字相同的只读结果时直接停止本轮，停止原因记为「连续没有进展」，不再一路重试到预算耗尽；写操作不受影响（连续点「加载更多」是正常用法）。

- The run now stops after five identical read-only results in a row, reported as “no progress”, instead of retrying until the budget runs out. Write actions are unaffected, since clicking “load more” repeatedly is legitimate.

- 工具结果更可观测：`scroll` 返回距底距离、内容高度及本次增量、滚动容器和容器底部文本；`read_page` / `read_tab` 支持 `offset` / `tail` 分页，同一段原样重读只返回开头结尾摘要，单次读取上限调整为 24000 字；`screenshot` 最长边缩放到 1280、JPEG 质量 70，并返回图片与 CSS 的坐标换算；`list_tabs` 压缩过长 URL。

- Tool results are more observable: `scroll` reports distance to bottom, content height and growth, the chosen container and its tail text; `read_page` / `read_tab` support `offset` / `tail` pagination and collapse identical re-reads into an edge digest, with the per-read cap lowered to 24000 characters; `screenshot` scales the longest edge to 1280 at JPEG quality 70 and returns image-to-CSS coordinate conversion; `list_tabs` shortens long URLs.

- 统一页面 target 语义：`inspect` 支持 `ref`，并会把显式 `selector`/`ref` 指向的目标及最近可点击父级返回成 ref；`collect` 支持 `ref`（只传 ref 取同组兄弟项，ref + selector 在容器内取重复项）；`interact` 点击图标/子元素时自动上溯最近的可点击父级。

- Unified page target semantics: `inspect` accepts `ref` and returns the explicit target plus its nearest clickable ancestor as refs; `collect` accepts `ref` (a lone ref collects its sibling group, ref + selector collects repeated items inside the container); `interact` walks up to the nearest clickable ancestor when the target is an icon or child element.

- `inspect` 支持 `all=true` 一次查询多个匹配，并在结果里暴露 `selector_hint` / `data-e2e`；`collect` 的 ref 分组会向上找同组项，并支持 `scroll` 先滚到底再采集；`interact` 点击后提示先用 `wait_for` 确认新列表出现。

- `inspect` supports `all=true` to return every match and exposes `selector_hint` / `data-e2e`; `collect` walks up to find the sibling group for a ref and can scroll the container to the bottom before collecting; `interact` now suggests `wait_for` after click/expand to confirm the new list appeared.

- 预算档位与上限对齐：快速 16 步 / 30 万 token、标准 32 步 / 80 万 token、深度 64 步 / 150 万 token。原数值下每次调用约 2 万 token，token 会先触发，界面上写的步数永远到不了；诊断包新增 `budgetEvents` 与 `softWarned`，`summary.md` 输出软着陆状态和预算事件表，能分清「没触发」和「触发了但被忽略」。
- Budget presets now match their token ceilings: 16 / 32 / 64 tool calls for fast / standard / deep, so the step count shown in the UI is actually reachable. Diagnostic bundles record `budgetEvents` and `softWarned`, and `summary.md` prints the soft-landing status plus an event table.
