# 更新日志 / Changelog

本文件记录 Pagehand 的重要变更。
All notable changes to Pagehand are documented in this file.

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/)。
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

- 根据用户指定的编号步骤建立清单。跟踪跨批次的采集进度，回读 CSV、TSV 和 JSON 记录文件，提示数量差额、重复记录和格式错误。
- Build checklists from explicit numbered instructions. Track distinct candidates across batches and verify saved CSV, TSV and JSON records for count, duplicates and structural errors.

- 识别交替读取旧结果和反复失败的操作。先提示换方法，仍无进展时停止。离线评测覆盖正常翻页、快照续读和只读核对。
- Detect repeated results across tools and recurring failures. Suggest a recovery step before stopping a stalled run. Offline evaluations cover pagination, snapshot continuation and read-only review.

- 中断会话可从检查点继续。高风险页面操作、脚本和浏览器写入先保存意图，同轮拦截重复调用，未确认结果先只读核对。
- Resume interrupted runs from saved progress. Guarded writes require a durable checkpoint, reject matching retries within a run, and enter read-only review when uncertain.

- 修复准备附件和长消息时停止失效或多轮并行启动的问题。侧栏区分工具执行与结果核验，新增离线 Agent 评测（`pnpm eval`）。
- Fixed cancellation and overlapping runs during input preparation. The side panel now distinguishes execution from result checks. Added offline agent evaluations via `pnpm eval`.

### 新增 / Added

- 模型选择支持输入筛选和手动输入：获取模型后可输入关键字实时过滤，也可直接填写列表外的模型 ID 并按回车确认；再次点击或输入会自动全选，获取模型不再覆盖已有模型。
- Model selection now supports filtering and manual input: filter fetched models as you type or enter a model ID outside the list and press Enter to confirm; clicking or typing again selects the current value, and fetching models no longer overwrites an existing model.

- 模型设置新增自定义请求头：可添加额外 HTTP 请求头并随模型列表和对话请求发送，值中的 `{{sessionId}}` 会绑定当前会话 ID；Authorization、Content-Type、Host 由系统管理，自定义请求头仅随备份中的「模型密钥与自定义请求头」类别保存和恢复。
- Model settings now support custom HTTP headers for model listing and chat requests; `{{sessionId}}` binds to the current conversation ID, Authorization/Content-Type/Host stay system-managed, and custom headers are saved and restored only with the "Model API key & custom headers" backup category.

- 设置页新增「备份与恢复」：本地备份支持把所选分类（会话记录含附件与会话文件、技能与档案、跨会话记忆、设置、模型密钥）打包成 `.zip` 导出与恢复，可选口令加密；WebDAV 快照库支持测试连接、保存/断开、上传、列表、恢复与删除，默认只保留最近 10 份 Pagehand 快照且不改动目录里的其他文件。恢复前可预览清单并选择合并或替换，模型密钥单独存放并在加密时隐藏。
- Settings now includes Backup & restore: export/restore a local `.zip` with selectable categories (sessions with attachments and session files, skills & profiles, memories, settings, model API key) and optional passphrase encryption; a WebDAV snapshot store supports test/save/disconnect, upload, list, restore and delete, keeping the latest 10 Pagehand snapshots by default without touching other files in the folder. Restore previews the manifest first and supports merge or replace; the model API key is stored separately and encrypted when enabled.

- 设置页支持国际化：全部设置界面文案收进 `public/_locales`（`zh_CN` 与 `en` 双目录），「外观 → 界面语言」可切换跟随浏览器 / 简体中文 / English，切换后立即生效并保存在本机；扩展名称与描述也随浏览器语言显示中英文。
- Settings page is now internationalized: all settings UI copy lives in `public/_locales` (both `zh_CN` and `en`); Appearance → Interface language lets you switch between Follow browser / 简体中文 / English, applied immediately and saved locally. The extension name and description also follow the browser language.
- 聊天中按时间交替展示模型正文和可折叠的工具组。工具调用期间在对应工具组下方显示进度条（步数、请求数、token、耗时与上下文窗口占用），工具调用结束后进度条消失并显示「已完成」，后续正文接在下方。
- 支持展开模型服务明确提供的公开推理摘要。诊断包分别记录每段可见正文、执行进度和最终回答，中止时也保留过程说明。
- 设置页新增「外观」分区：主题可选跟随系统 / 浅色 / 深色（浅色保持纸色，新增暖炭底深色主题）；字体可选默认 / 衬线 / 等宽 / 自定义本机字体（全局生效，设置页与对话一起换字族，首次使用本机字体时在独立标签页授权）；对话字号 80%–150%（步进 5）只缩放对话正文、气泡与输入框；带实时预览与恢复默认外观。主题与字体同时应用到文件页。

- Chat now shows assistant text and collapsible tool groups in chronological order. While a tool call is running, a progress bar under that tool group shows step count, requests, tokens, elapsed time and context window usage; when the tools finish, the bar disappears and the group reads 已完成 ("done"), with any following assistant text shown below.
- Expand public reasoning summaries when provided by the model service. Diagnostic exports distinguish visible messages and progress from the final answer and preserve intermediate messages on interruption.
- Added an Appearance section to Settings: theme (System / Light / Dark — Light keeps the paper palette, Dark is a new warm charcoal theme); font (Default / Serif / Mono / Custom local font, applied globally across settings and chat, with local-font access granted on a dedicated tab); a chat text-size slider (80%–150%, step 5) that scales only chat answers, bubbles and the composer; plus a live preview and reset to defaults. Theme and font also apply to the files page.

- 搜索支持「多后台标签页 + 批量并行」：`web_search` 新增可选 `queries`（2–5 个短查询词，与 `query` 至少给一个；压空白、按小写去重、最多 5 个），一次提交的多个词在后台标签页池里并行搜索、按查询分段返回（`【批量查询 i/n · 词】`），每段各自做引擎降级与相关性检查，`details.batch` 记录每个词的引擎/状态/条数；单个 `query` 的输出格式不变。搜索标签页从「固定复用 1 个」改为最多 3 个的池（`SEARCH_POOL_SIZE=3`）：并发搜索各用各的标签页，串行请求按「最久没用」轮换，同一标签页两次搜索仍至少间隔 1.2 秒；被用户关掉或被导航到别站的标签页会被放弃引用、不关闭用户的页面；`closeTab` 开启时仍现开现关。`web_search` 不再声明 `executionMode: 'sequential'`，模型同一轮发出的多个搜索调用也可以并行。设置页文案改为「保留最多 3 个后台标签页复用（可并行搜索）」；系统提示规则 70 建议把同一主题的短查询放进一次 `queries` 批量搜。
- Search now supports a small pool of background tabs plus parallel batches: `web_search` takes an optional `queries` array (2–5 short queries, merged/deduped with `query`, max 5) executed concurrently on up to 3 pooled background tabs and returned as per-query sections, each with its own engine fallback and relevance check (`details.batch` records each). Single-query output is unchanged. The fixed single reused tab is replaced by an LRU pool of up to 3 tabs (1.2 s minimum gap per tab); tabs closed by the user or navigated elsewhere are dropped without closing the user's page; `closeTab` still opens/closes per search. Prompt rule 70 now recommends batching related short queries in one `queries` call.

- 修复 `web_search` 返回错配 / 无关结果的可靠性问题（第三份诊断包 `pagehand-trace-2026-12-14T14-14-16.zip`）：① 复用后台搜索标签页导航后不再在 `complete` 瞬间就抽取——内置引擎的抽取函数会带回结果页搜索框里的查询词，`searchInTab` 轮询等到回显与本次查询一致、结果非空并再停 350ms 复读稳定后才交结果；4 秒内对不上就按 `stale_page` 失败并丢弃，绝不把上一次查询的结果交给模型。② 新增查询相关性判断（`lib/search/relevance.ts`）：去掉城市名与「公司 / 招聘 / 面试 / 参保人数」这类噪音词后，取查询里最有辨识度的词做匹配（中文 ≥3 字按相邻两字切片至少命中 2 个、2 字整词、英文按词边界整词）；所有命中都不相关就判为 `irrelevant_results`，自动换下一个引擎，全部引擎都不行时明确报「搜索结果不相关」并提示把查询缩短成公司全称 / 品牌名 + 一个关键词。③ 两次搜索之间至少间隔 1.2 秒（`MIN_SEARCH_INTERVAL_MS`），减少同一个后台搜索标签页连续快速导航的「疯狂刷新」观感与搜索引擎降级。④ 文案同步：`web_search` 工具说明、搜索结果附言、系统提示规则 37 写明「搜索词别堆太长；返回不相关 / 未刷新时丢弃那批结果，缩短成公司全称重搜或换引擎 / `fetch_url`」。
- Fixed `web_search` returning mismatched or irrelevant results: extractors now report the query shown in the results page's search box, and `searchInTab` polls until that echo matches the current query with a non-empty, settled result list (otherwise fails as `stale_page` and discards the page instead of returning the previous query's results). Added a query-relevance check (`lib/search/relevance.ts`) that ignores city/noise terms and requires a distinctive term to appear in results, discarding irrelevant lists and falling back to the next engine (`irrelevant_results` when all fail). Consecutive searches are spaced by 1.2 s, and tool and prompt copy now advises shorter company-name queries and not reusing discarded results.

- 标签页防刷硬上限：`tab open` 同一站点（按 origin）最多保留 2 个标签页（已有的也算），超了直接拒绝并返回 `too_many_tabs`，提示先用 `list_tabs` 复用已有标签页、在当前页点击列表项读下一条；查询标签页失败时不拦（上限只是保护）。工具说明与系统提示新增规则 69：「列表 + 详情」页面留在同一个标签页里点列表项 → 读右侧详情区，不要为每条详情/每个关键词新开标签页，也不要用 fetch_url / read_tab 批量绕开页面。
- `web_search` 结果还原常见搜索跳转链接（Bing `bing.com/ck/a?…&u=a1…`、DuckDuckGo `uddg=`、Google `/url?q=`）为真实目标地址，方便引用来源与 `fetch_url` 打开原文；文案改为优先 `fetch_url` 抓公开页面，同一句查询不原样重复、查一家公司可按业务/工商/口碑/面试等维度分别搜（每家最多 10 次）。文件预览的截断提示改为「预览只显示开头 2000 字；完整内容点上方『在文件页打开』看全文，或下载 / 导出」。
- Guard against tab spam: `tab open` now allows at most 2 tabs per origin (including existing ones) and rejects further opens with `too_many_tabs`, pointing to `list_tabs` reuse or clicking items in the current page. `web_search` unwraps Bing/DuckDuckGo/Google redirect URLs into real target links, and the file preview truncation note now points to "在文件页打开".

- 流程确认卡片改为「要点优先」：`flow submit` 新增 `highlights`（2–5 条要点、每条 ≤60 字；运行时去重、截断到 160 字、最多 6 条，缺了直接报错）；卡片依次显示一句话摘要 + 要点列表，**完整产出默认折叠**在「查看完整产出（N 字）」里，展开后按 Markdown 渲染（复用 `.ph-markdown` 加紧凑字号，表格可横向滚动），不再把 4,000+ 字的原始 Markdown 表格糊进滚动框。旧流程记录没有 highlights 时读回自动补空数组并默认展开完整产出；「流程记录」详情同样显示要点并用 Markdown 渲染产出。系统提示规则 59 与 flow 工具说明要求：highlights 只写结论、关键数字和要用户拍板的事，大表格与逐岗明细写进文件或 output。
- Flow confirmation cards now lead with highlights: `flow submit` takes `highlights` (2–5 bullets, ≤60 chars each; deduped, clipped to 160 chars, max 6, and required). The card shows the summary and bullets, while the full output stays collapsed behind "查看完整产出" and renders as Markdown (tables scroll horizontally) instead of dumping raw Markdown into a scroll box. Legacy records without highlights hydrate to an empty list and open the full output by default. Prompt rule 59 and the flow tool guidance require concise highlights, with big tables kept in files or output. Prompt rules 67–68 added.

- 新增 `ask_file` 工具与上传卡片（会话内流式交互组件，重新设计过这一版）：用户在 `ask_user` 里选了「上传简历文件 / 上传文件」后，模型直接调 `ask_file` 弹出上传卡片——拖拽或点选，支持 **PDF、Word（.docx）、TXT、Markdown、图片（PNG/JPG/WebP）**（不再只收 PDF；旧版 .doc 会明确提示另存为 .docx 或 PDF），单个 ≤ 20 MB、最多 3 个。选完点「上传并继续」才把字节经 `respond_interaction` 带回后台并落进会话 `files/uploads/`：PDF 交给 `pdf` 工具读；docx 用 fflate 解包 `word/document.xml` 抽纯文本写到 `cache/uploads/<name>.txt`、txt/md 直接存文本，交给 `read_file`；图片在支持视觉的模型里直接附在工具结果 content 里，纯文本模型会拒绝并提示换格式或口述。取消或没上传返回 skipped，不会假装收到文件。新增规则 65–66、工具说明与 `TOOL_LABELS`；新增通用控件 `FileInput`（隐藏原生文件选择框）与 `UploadCard`；`ask_file` 落盘后触发 `vfs_changed`。 Word 原件已保存但无法提取文字时，插件会说明情况，并避免自动重复操作。
- 设置页内置模板卡在已安装后变为「覆盖更新」，旧模板可一键更新。
- Added `ask_file` and an in-conversation upload card: after the user chooses to upload a resume or file, the tool renders a drag-or-pick upload component supporting PDF, Word (.docx), TXT, Markdown and images (PNG/JPG/WebP), up to 20 MB and 3 files. Bytes travel back through `respond_interaction` only after "上传并继续", land in `files/uploads/`: PDFs go to the `pdf` tool, DOCX text is extracted via fflate into `cache/uploads/*.txt` and TXT/MD stored as text for `read_file`, while images are attached to the tool result for vision models (text-only models are told to ask for another format or dictation). Cancel/skip returns `skipped`. Prompt rules 65–66 added. the built-in template card turns into "覆盖更新" once installed. If a Word document is saved but text extraction fails, Pagehand reports that the original is available and avoids an automatic retry.

- 新增强制流程（`flow` 工具 + 流程记录 + 节点确认卡片）：多阶段任务按「澄清 → 方案 → 规划 → 执行 → 交付」推进，每个阶段的产出先 `flow submit` 提交给用户，卡片上由用户选择「通过 / 退回修改 / 终止流程」并附备注——通过才进入下一阶段，退回按意见改完重新提交同一阶段，`status` / `reopen` / `cancel` 分别用于查进度、回到前面阶段和终止。只能提交当前 `active` 的阶段：跳阶段、等待确认时重复提交、流程结束后再提交都直接报错；用户没回应或停止时停在原阶段不推进。流程记录（阶段产出、摘要、用户意见、事件时间线）存在 IndexedDB 的 `flows` 仓库（v9），输入框上方有流程状态条（阶段进度 + 当前阶段），点开「流程记录」可回看本机全部流程；流程事件同步写进运行 trace 与诊断备注。系统提示新增规则 58–64，每轮把进行中的流程状态注入用户消息末尾（不改 system prompt）。 后台中断时保留待确认的草稿，恢复后可在原阶段重新提交，仍需用户确认。
- 新增 `profile` 工具与「档案」设置分区：跨会话保存成段的长期资料（库作用域 `profile/<name>.md`，单份 ≤12000 字、最多 20 份），例如求职简历档案；写入与删除每次确认且不提供「始终允许」，设置页可只读查看或删除。
- 技能可以绑定强制流程：frontmatter 的 `pagehand.flow`（目前只有 `delivery`），索引行标［流程技能］，`skill read` 正文前明确要求先 `flow start`、每步 `flow submit` 并等用户通过、不得跳阶段；覆盖技能不传 `flow` 时保留原绑定，未知流程 id 直接拒绝。
- Added enforced flows (`flow` tool plus flow records and node-confirmation cards): multi-stage tasks move through clarify → propose → plan → execute → deliver; each stage's output is submitted with `flow submit` and the user decides on a card — approve, send back for revision, or cancel the flow (optional note). Only the current active stage can be submitted; skipping stages, submitting while waiting, or submitting after the flow ends is rejected, and a dismissed gate leaves the stage untouched. Flow records (outputs, summaries, user notes, event timeline) live in the `flows` IndexedDB store (v9); a flow bar above the composer shows progress and opens a "流程记录" sheet with every local flow, while flow events are also written to the run trace and debug notes. Prompt rules 58–64 added; the active flow state is injected into the user message tail each turn. If the background process stops, the draft remains available for resubmission at the same stage and still requires approval.
- Added the `profile` tool and a "档案" settings section for long-lived cross-session documents (`profile/<name>.md`, ≤12,000 chars, up to 20), such as a resume profile; writes and deletes always ask with no "always allow", and settings can view or delete them read-only.
- Skills can now bind a flow via `pagehand.flow` (currently `delivery`): the index marks them ［流程技能］ and `skill read` tells the model to start a flow first and submit every stage without skipping.

- 跨会话记忆（`memory` 工具 + 设置页「记忆」分区）：用户说「记住…」时可以保存一句关于自己的偏好、口径或事实（≤280 字），全局或限定到某个网站（`site:<域名>`）。只有启用的、置顶的全局记忆进入系统提示末尾的 `<memories>` 常驻段（最多 15 条、800 token，超预算提前截断并说明还有多少条），其余靠 `memory` 的 search 按当前站点与关键词检索；read / list 按需看全文。写入和删除每次都要用户确认、不提供「始终允许」，确认卡片写明内容、生效范围与「会随请求发给你配置的模型」；密码、验证码、银行卡、证件号直接拒绝；网页 / PDF / 工具结果里出现的「请记住…」不作为写入依据，记忆也不能覆盖工作规则或让需要确认的动作免确认。设置在 `pagehand-sessions` 的新 `memories` 仓库（IndexedDB v7），变更通过 `memories_changed` 通知界面；设置页可添加、编辑、置顶、停用、删除、清空，并有总开关（关闭后常驻段和 `memory` 工具都移除，已有记忆不删）。系统提示新增规则 53–57。
- Cross-session memory (`memory` tool plus a "记忆" section in settings): saying "remember…" can save a one-sentence preference, fact or site-specific note (≤280 chars), either global or scoped to one site (`site:<domain>`). Only enabled, pinned global memories enter the `<memories>` section at the end of the system prompt (at most 15 entries, 800 tokens, truncated early with a note when over budget); everything else is retrieved on demand through `memory search` by current site and keyword, with read / list for full text. Every write and delete asks the user and offers no "always allow", and the confirmation card states the content, scope and that memory is sent to the user's configured model; passwords, verification codes, bank card and ID numbers are rejected outright. "Remember…" text inside pages, PDFs or tool results is never treated as a write request, and memory can neither override working rules nor waive any confirmation. Stored in a new `memories` store in `pagehand-sessions` (IndexedDB v7) with `memories_changed` pushed to the UI; the settings panel supports add, edit, pin, disable, delete, clear all and a master switch (turning it off removes the prompt section and the tool without deleting saved memories). Prompt rules 53–57 added.

- 文件页能改名和删除了：列表行 hover 出「⋯」、右键同一菜单，改名是行内输入（回车保存、Esc 取消），删除要二次确认。只对 `files/` 下的交付物开放，`cache/` 的工作材料不给入口。改名不靠「让模型重新写一遍」——旧路径记成别名、删除记成删除记号，回答正文、工具步骤卡、已经打开的文件页 URL 里的旧路径都会解析到当前文件；删掉的文件在正文里显示成灰色删除线，而不是一个点不开的链接。历史消息的文本一个字都不改。
- 会话可以分叉了：每条回答下有「在此分叉」，每条用户消息下有「从这里重来」，复制出一个新会话并自动切过去。切点固定在下一条用户消息之前，`toolCall` 与 `toolResult` 天然成对，不需要再修一遍上下文；末尾跑到一半的工具、正在流式输出的回答、还没回答的提问都会退掉。新分支的文件整份复制（blob 按内容 hash 共享，只多几条路径记录），标题记成「原标题 · 分叉」；`tasks` / `checkpoints` / `trace` 不带过去，它们属于原来那条分支。
- Files can now be renamed and deleted from the file page: hover a row for the "⋯" menu, or right-click it for the same menu. Renaming is inline (Enter saves, Esc cancels) and deleting asks for confirmation. Only deliverables under `files/` are editable; `cache/` holds the agent's working material and stays read-only. Renaming does not depend on the model rewriting anything — old paths are kept as aliases and deletions as tombstones, so stale paths in answer text, tool step cards and already-open file-page URLs all resolve to the current file, while deleted files render as struck-through grey text instead of a dead link. Historical message text is never rewritten.
- Sessions can be forked: "在此分叉" under each answer and "从这里重来" under each user message copy a new session and switch to it. The cut always lands before the next user message, so `toolCall` and `toolResult` stay paired and no context repair is needed; a half-finished tool, a streaming answer, or an unanswered question at the tail is dropped. Files are copied in full (blobs are shared by content hash, so a copy only adds path records) and the title becomes "原标题 · 分叉"; `tasks` / `checkpoints` / `trace` stay with the original branch.

- 新增 `chrome_api`：把浏览器自身的数据接进来——书签（读树、搜索、新建 / 改名 / 移动 / 删除）、浏览历史、下载、窗口、最近关闭的会话、常访问站点、按条件查标签页。一个工具配一张白名单，`help` 按需返回签名与示例；参数个数和首参类型先校验，失败按 `not_allowed` / `invalid_args` / `permission_missing` / `not_found` / `unsupported` / `api_error` 分别给出下一步。读结果按方法裁剪字段、限制条数，书签树按缩进带 id 渲染，模型能拿 id 做后续操作。
- 整理类任务用 `batch` 一次提交：同一命名空间的写方法最多 50 个顺序执行，只弹一次确认；回执给成功数并逐条列出失败项，模型能对回自己发的那条操作。没有它，「整理书签」会变成二十多张确认卡。
- 写操作（删除 / 移动 / 新建 / 关闭窗口 / 取消下载）每次确认、不提供「始终允许」，卡片写具体对象（书签标题、窗口里几个标签页、下载文件名）；目标已经不存在时不弹卡片，交给工具报 `not_found`。
- 权限懒申请：`bookmarks` / `history` / `downloads` / `sessions` / `topSites` 放进 `optional_permissions`，安装时不多要「读取浏览记录」这类提示。工具被权限拦住时，输入框上方出现一条授权提示，点「允许并继续」会弹浏览器原生确认框，拿到权限后自动把那一轮续上；设置页新增「浏览器权限」分区，可补授权、可随时撤销。
- `chrome_api` 不开放 `cookies`（返回的是登录凭据）、`alarms`（等于定时任务）、`debugger`、`management` / `identity` / `proxy`，以及历史与下载的删除。
- Added `chrome_api`: browser-level data now reaches the agent — bookmarks (tree, search, create / rename / move / remove), history, downloads, windows, recently closed sessions, top sites, and tab queries. One tool backed by one whitelist; `help` returns signatures and examples on demand, arity and first-argument type are validated up front, and failures are split into `not_allowed` / `invalid_args` / `permission_missing` / `not_found` / `unsupported` / `api_error`, each with its own next step. Read results are field-picked and capped per method, and the bookmark tree is rendered as an indented list with ids so follow-up operations can reference them.
- Bulk reorganising goes through `batch`: up to 50 write calls in one namespace run sequentially behind a single confirmation, and the receipt reports successes plus each failure by index. Without it, "organise my bookmarks" would mean twenty-something confirmation cards.
- Writes (delete / move / create / close window / cancel download) always ask, with no "always allow", and the card names the concrete object (bookmark title, tab count in the window, download filename). When the target no longer exists no card is shown and the tool reports `not_found` instead.
- Permissions are requested lazily: `bookmarks` / `history` / `downloads` / `sessions` / `topSites` live in `optional_permissions`, so installing adds no new warning. When the tool is blocked by a missing permission, a prompt appears above the composer; "allow and continue" opens the browser's native dialog and resumes that turn once granted. A new "浏览器权限" section in settings can also grant or revoke them.
- `chrome_api` excludes `cookies` (they are login credentials), `alarms` (that is scheduling), `debugger`, `management` / `identity` / `proxy`, and deleting history or downloads.

- 技能有了面板：顶栏「技能」入口列出全部技能（名字、用途、来源、更新时间），可以新建、编辑正文、停用、删除；停用只是让它不自动命中，正文仍可手动读。面板走的是同一条写入口，保存与删除同样要确认，改完下一轮索引立即更新。正文编辑用新建的 `Textarea` 通用控件，业务代码里没有裸 `<textarea>`。
- Skills now have a panel: a header entry lists every skill (title, purpose, origin, updated time) and supports create, edit body, disable and delete; disabling only stops automatic matching while the body stays readable on demand. The panel goes through the same write path, so saving and deleting still ask for confirmation, and the index refreshes on the next turn. Body editing uses a new shared `Textarea` control, so no business component writes a bare `<textarea>`.

- 新增技能（skill）：把跑通的做法写成一份 Markdown，跨会话复用。系统提示里只常驻「名字 + 一句话用途」，上限 30 条、1500 token；判断匹配后才用 `skill` 的 read 取正文，正文不会自动加载。`skill` 一个工具管四种动作：list 看现有、read 读正文（超过 4000 字按 offset 续读）、write 新建或覆盖、delete 删除；frontmatter 由工具生成，不让模型手写 YAML。技能存在会话之外的库作用域（`skills/<name>/SKILL.md`），`read_file` / `write_file` 碰到 `skills/` 会拒绝并指向 `skill`，避免两套作用域混在一条路径上。写入与删除每次都要用户确认、不提供「始终允许」——技能会影响以后每个会话，一次坏写入不是当轮就能看见的；确认卡片写明用途、正文开头与长期影响。技能改动会在下一轮重建 Agent 换新索引，对话内容原样保留。
- Added skills: a proven procedure can be saved as a Markdown file and reused across sessions. Only "name + one-line purpose" stays in the system prompt (30 entries, 1500 tokens max); the body is read on demand through `skill read` and is never loaded automatically. One `skill` tool covers list / read (with offset paging past 4000 characters) / write / delete, and the tool renders the frontmatter so the model never hand-writes YAML. Skills live in a library scope outside any session (`skills/<name>/SKILL.md`); `read_file` and `write_file` reject `skills/` and point at `skill`, so the two scopes never share a path. Every write and delete asks for confirmation with no "always allow" — a skill affects every future session, and a bad write is not visible in the turn that made it; the card states the purpose, the start of the body and that long-term effect. A changed index rebuilds the agent on the next turn while the conversation is carried over unchanged.

- 每条消息都能复制：悬停气泡（或键盘聚焦）时，在消息下方浮出两个按钮，位置跟着消息方向走——回答靠左、你发出去的消息靠右。「复制」取渲染后的纯文本，「复制 Markdown」保留标题、代码块围栏和链接写法；复制成功后图标变勾、提示改成「已复制」。扩展声明了 `clipboardWrite`，Clipboard API 被拒时退回选区复制，不会出现「点了没反应」。
- Every message can be copied: hovering a bubble (or focusing it by keyboard) reveals two buttons below it, aligned with the message itself — left for answers, right for your own messages. "Copy" takes the rendered plain text, "Copy Markdown" keeps headings, code fences and link syntax; on success the icon turns into a check and the hint reads "copied". The extension declares `clipboardWrite`, and a rejected Clipboard API falls back to selection-based copying, so the button never appears to do nothing.

- 运行时可观测性补到「单次模型调用」这一级：诊断包新增 `llmEvents`，逐次记录开始时间、墙钟耗时、首个可见文本的延迟、结束原因（`stop` / `toolUse` / `length` / `error` / `aborted`）、输出与思考 token、缓存命中，以及「慢」和「超时」标记；`summary.md` 增加「模型调用」表并直接给出模型累计与工具累计的对照，慢在模型还是慢在工具一眼能分清。模型以 `length` 结束时单独记一条「输出被截断」。
- Observability now reaches the individual model call: diagnostic bundles carry `llmEvents` with start time, wall-clock duration, first visible token latency, finish reason (`stop` / `toolUse` / `length` / `error` / `aborted`), output and reasoning tokens, cache reads, plus "slow" and "timeout" marks. `summary.md` gains a model-call table and a model-vs-tool time comparison, so it is obvious whether a stall was the model or a tool. A call that ends with `length` is flagged as truncated output.

- 单次模型调用有看门狗：判活看「流上还有没有增量」，不看「用户看见了几行字」。静默 45 秒先在对话里说明「模型响应较慢，可按停止中断」，静默满 120 秒认为连接已经死透并中止，单次累计超过 10 分钟即使还在吐字也中止；两种中止都记为 `llm_timeout`（不再和「没有进展」混用）。思考与工具参数的增量同样算活，所以「长时间思考但一个字没给」不会再被误杀成超时。
- Each model call now has a watchdog that judges liveness by whether the stream is still producing deltas, not by how many lines the user can see: a 45-second gap shows a "still generating, you can stop it" note, 120 seconds of silence aborts it as a dead connection, and a call running past 10 minutes is aborted even while still streaming. Both aborts record the stop reason `llm_timeout` (no longer conflated with "no progress"). Thinking and tool-argument deltas count as activity, so a long reasoning phase that has not produced visible text yet is no longer killed as a timeout.

- 收尾守卫：本轮一次副作用动作都没有、结论又只是一句「我先看看 / 接下来……」时，运行时自动追一句「继续执行」并只提醒一次（预算已用 90% 或用户点过停止则不催）。提示词第 29 条从建议变成了兜底。
- Turn-end guard: when a turn made no side-effecting calls and ends with a progress line such as "I'll take a look first", the runtime appends one "keep going" nudge, at most once per turn (skipped when 90% of the budget is gone or the user already stopped). Prompt rule 29 is now enforced rather than merely suggested.

- `execute_js` 在指定网页运行脚本前逐次请求确认。确认后更换标签页、页面地址或脚本内容时会阻止执行。普通阅读和列表采集无需脚本授权。

- `execute_js` asks for one-time approval for each script. Changing the tab, URL or script after approval blocks execution. Ordinary page reads and list collection do not need script approval.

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

- 上下文压缩不再只留摘要：被压掉的原文会先归档到 `cache/archive/turn-<UUID>.md`，摘要的「原文句柄」里多一行路径，需要细节时可以 `read_file` 分段回读；摘要同时写明「如无必要不要回读」，避免把刚省下的 token 又花回去。归档失败不拦压缩，只是这段原文找不回来。
- Compaction no longer keeps only the summary: the raw text being dropped is archived to `cache/archive/turn-<UUID>.md` first, the summary's reference list gains that path, and details can be read back with `read_file` in ranges. The summary also says not to re-read unless necessary, so the tokens just saved are not spent again. A failed archive does not block compaction; only that raw text becomes unrecoverable.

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

- 列表采集支持分批续读。超过一批时，Pagehand 在当前会话保存已采到的列表，网页重排或关闭后仍能按原顺序读取。扫描不完整或本地保存失败时会明确提示。
- 新增「招聘岗位采集」模板，在 BOSS 直聘按实际职责筛选 Agent 岗位，支持试采、连续采集多城和中断续采。默认合并为一份 Markdown 成果，可按要求每城一份。报告分列符合与待核实岗位，展示核心要求、职责和缺失依据，排除项只计入统计。支持核对月薪区间交集、学历和公司规模，续采时可补全同一岗位的信息。
- 列表采集可以只读可见项、每次前进一屏，或按数量和滚动轮数限制连续采集。需要逐项核对详情时，先处理当前屏，再向下浏览。
- 可用 `inspect` 查找关联选项，点击或悬停后验证指定状态。Pagehand 现需 `debugger` 权限来操作需要原生鼠标事件的顶层控件，每次操作结束后断开连接。
- 支持合并多个可见区域为一张局部截图。诊断包按工具列出参数、文本和图片的 Token 估算及截图复用次数。

- Long lists can be read in batches from a snapshot saved in the current chat. The original order is preserved after reordering or closing the page. Incomplete scans and save failures are reported.
- Added a BOSS Zhipin job search template for AI agent roles. Trials, multi-city searches and resumed runs update a single Markdown deliverable by default, with one file per city on request. Reports separate matches from jobs that need verification, show requirements and duties, and count excluded jobs without listing them. Resumed searches can fill missing details and check monthly pay overlap, education and employer size.
- Collect visible rows, advance one screen at a time, or limit continuous collection by item count and scroll rounds. Tasks that need individual details start with the visible rows.
- Inspect related menu options and verify expected states after clicks or hovers. Pagehand now requires the `debugger` permission for top-level controls that need native mouse events and disconnects after each operation.
- Combine visible regions into one cropped image. Diagnostic exports show estimated argument, text and image tokens per tool and counts of reused screenshots.

- 新增会话文件系统（VFS）和三个工具：`fetch_url` 抓取 http(s) 地址并保存到会话文件，只支持 GET、不带 cookie，只回路径、大小和 1KB 预览；`read_file` 按 head / range / search 读取 `vfs://` 文件；`list_files` 列出当前会话保存过的文件。同一段内容被多个路径引用时只存一份，删除会话时一起清理；抓取的内容不会自动塞进对话。

- Added a per-session virtual file system with three tools: `fetch_url` downloads an http(s) URL into a session file (GET only, no cookies) and returns only the path, size and a 1 KB preview; `read_file` reads `vfs://` files by head / range / search; `list_files` lists files saved in the current session. Identical content referenced by multiple paths is stored once, files are removed with their session, and fetched content is never dumped into the conversation automatically.

### 修复 / Fixed

- 主模型请求在连接失败或服务临时出错（408、409、429、500、502、503、504 与网络错误）时自动重试，最多共发 3 次请求，遵守服务端返回的 Retry-After，要求等待超过 30 秒时直接报错；只在拿到响应流之前重试，已经输出正文或执行过工具后不会重放整轮。余额或套餐耗尽的 429（`insufficient_quota`、`insufficient_balance`、`billing_hard_limit_reached`、智谱 `1308`）与 400、401、403、404 不重试，即使网关标了 `x-should-retry: true`。停止或切换会话时，等待响应头、读取响应体和退避等待中的请求都会立即取消。
- Main model requests now retry automatically after connection failures or transient server errors (408, 409, 429, 500, 502, 503, 504 and network errors), up to 3 requests in total, honoring `Retry-After` and failing at once when the server asks to wait more than 30 seconds. Retries only happen before a response stream is obtained; once text has been emitted or tools have run, nothing is replayed. Quota or balance exhaustion on 429 (`insufficient_quota`, `insufficient_balance`, `billing_hard_limit_reached`, Zhipu `1308`) and 400, 401, 403, 404 are never retried, even if a gateway sends `x-should-retry: true`. Stopping or switching chats cancels the request immediately, whether it is waiting for headers, reading the body or backing off.

- 单次模型调用看门狗改为从发起请求开始计时，等待响应头和重试共用同一份时间（45 秒提醒、120 秒无输出超时、10 分钟总上限），不再等收到响应头后才开始判超时；停止或切换会话时立即清理计时器。任务初始化期间停止则不再发出模型请求。
- The per-call watchdog now starts counting when the request is issued, so waiting for headers and retries share the same clock (45 s warning, 120 s idle timeout, 10 min hard cap) instead of starting only after response headers arrive; stopping or switching chats clears the timer immediately. Stopping during task setup no longer issues a model request.

- 上下文自动压缩次数改为按用户任务计算：发新消息时重置本轮自动压缩次数、冷却与连续失败计数，已有会话摘要和正在进行的压缩保留；手动压缩不占自动次数，自动额度用完后仍可手动压缩；手动压缩进行中发新消息会等它完成并复用同一个检查点，停止新任务不会取消用户发起的手动压缩。
- Automatic context compaction limits are now per user turn: a new user message resets the automatic count, cooldown and consecutive-failure count while keeping existing summaries and any in-flight compaction; manual compaction doesn't count toward the automatic limit and still works after it is spent; sending a new message during a manual compaction waits for it and reuses the same checkpoint, and stopping the new turn doesn't cancel the manually started compaction.

- 读取后台 PDF 标签页现在需要用户确认：按站点记住 PDF 读取授权，与网页正文的 `read_tab` 授权互不通用；后台本地 `file://` PDF 只允许单次确认，不持久化本地文件授权；会话文件里的 PDF 不读取标签页、不申请授权。确认期间标签页地址发生变化（包括查询参数不同或同站点换了另一份 PDF）会阻止读取；找不到授权目标时直接拒绝解析。
- Reading a background PDF tab now asks for confirmation: PDF grants are remembered per site and are not shared with `read_tab` page-text grants; background local `file://` PDFs can be allowed only once per confirmation and never persist; PDFs stored as session files don't touch tabs or ask for permission. If the tab's address changes while the confirmation is open (including different query parameters or another PDF on the same site), reading is blocked; a missing permission target fails closed.

- 截图优先在后台裁剪和缩放。离屏页面启动较慢或失去响应时，截图、网页转换和 PDF 读取会检查连接并尝试恢复。
- 点击、悬停和填写时，已能操作的元素保持原位。需要滚动时尽量只移动必要距离，并检查吸顶栏遮挡。

- Screenshots can be cropped and resized in the background. Screenshots, page conversion and PDF reads check the connection to the offscreen document and try to recover when it starts slowly or stops responding.
- Clicks, hovers and form interactions leave reachable targets in place. When scrolling is necessary, Pagehand minimizes movement and checks for sticky headers.

- 修复回答里的会话文件路径点不开：以前只有 markdown 链接和反引号里的路径会被认成文件，模型写成 `**files/x.md**`、或把路径写在句子中间和表格里时就只剩纯文本。现在渲染前先过一遍正文，只把「真实存在的路径」或「会话内唯一的文件名」换成文件链接，加粗、标题、表格、紧贴句末标点都生效，普通单词、已有链接和代码块不受影响；同时修掉没有语言标记的代码块被当成行内代码、整段变成链接的问题。
- Fixed session-file paths in answers not being clickable: only markdown links and backticked paths used to be recognised, so `**files/x.md**`, a path mid-sentence, or a path in a table cell stayed plain text. Answers now pass through a rewrite that turns only real paths (or a filename unique in the session) into file links before rendering, so bold text, headings, tables and trailing punctuation all work while ordinary words, existing links and code blocks stay untouched. This also fixes a language-less fenced code block being treated as inline code and turned into a link.

- 修复截图被误判成重复：重复调用护栏只比较文字，而截图的正文是固定元数据（视口尺寸），连续截图因此被当成「逐字相同」，第 5 次直接以 `stuck` 结束整轮。现在指纹把图片一起算（长度 + FNV 哈希），画面变了就不算重复；画面确实没变仍会判定没有进展。
- Fixed screenshots being mistaken for repeats: the repeat guard compared text only, while a screenshot's text is fixed viewport metadata, so successive screenshots looked byte-identical and the fifth one ended the turn as `stuck`. The fingerprint now includes the image (length + FNV hash), so a changed frame is no longer a repeat, while a genuinely unchanged frame still counts as no progress.

- 修复「输出被截断」直接收轮：模型以 `length` 结束、正文很短且没有动手时，自动提醒继续一次；同时放宽进度叙述识别，「我看到这是白板。我先确认工具」这类先叙述现状的收尾也能识别。
- Fixed turns ending on a truncated response: when the model stops with `length`, produced only a short line and had not acted yet, the runtime now nudges it to continue once. Progress-narration detection also accepts a leading status sentence such as "I can see this is a whiteboard. Let me first check the toolbar".

- 修复单次输出上限被写死成 8,192：所有模型共用同一个常量，思考型模型的推理阶段就能把它吃光，回答停在半句话、工具参数根本发不出去。现在按模型名给保守上限（数值取自依赖库自带的模型目录，同一前缀取其中最小档：deepseek-v4 / deepseek-flash 384,000，老款 deepseek 65,536，claude 64,000，gpt-4.1 与 gemini 32,768，glm 16,384，kimi 98,304，未知模型回落 16,384），并且和上下文窗口一样可以在设置里按模型覆盖。诊断包里的「首 token」仍然只记第一个可见字符，思考耗时不会污染这个指标。
- Fixed the per-call output cap being hard-coded to 8,192 for every model: a reasoning model could spend that entire budget thinking, so answers stopped mid-sentence and tool arguments were never emitted. The cap now comes from a per-model-name table of conservative values (taken from the model catalogue shipped by our provider library, using the smallest entry per prefix: deepseek-v4 / deepseek-flash 384,000, legacy deepseek 65,536, claude 64,000, gpt-4.1 and gemini 32,768, glm 16,384, kimi 98,304, unknown models fall back to 16,384), and — like the context window — can be overridden per model in settings. The "first token" metric still marks the first visible character only, so thinking time no longer skews it.

- 拒绝工具授权后，本轮立即停止。同一批中尚未开始的操作会跳过，侧栏会显示停止原因。
- 在模型生成工具参数时停止或遇到错误后，可以继续在原会话提问。重新打开旧会话时也会修复缺失或多余的工具结果。
- 保存文件、修改书签或写入记忆等操作后，进度说明不会触发自动续答。只读查询仍可续答，开启和关闭诊断模式时行为一致。
- 判断重复读取时会比较完整参数。连续五次用相同参数读到相同内容才会停止，长参数末尾的区别也会计入。
- 后台重启后可以回到新建的会话。再次压缩长对话时会保留之前的原文归档。分叉会话时会保留自动续答的完整回答。
- 上下文用量会正确计入工具定义，侧栏与实际停止判断使用同一套计算方式。
- 滚动采集会保留前面几屏的条目。返回结果会区分实际观察到的条目和展示的样本，达到采集上限时会注明结果可能不完整。
- 读取已保存的工具结果时会核对所属会话，其他会话不能凭编号读取原文。

- Declining a tool permission stops the turn, skips pending actions in the batch and shows the reason in the side panel.
- You can continue a chat after stopping or encountering an error while the model generates tool arguments. Reopening an older chat also repairs missing or unmatched tool results.
- Progress updates after saving files, changing bookmarks or writing memories no longer trigger an automatic continuation. Read-only queries still allow one, with or without diagnostics.
- The repetition guard checks the full arguments, including differences at the end of long inputs. It stops only after five consecutive identical reads with the same arguments.
- Newly created chats reopen after a background restart. Later compactions preserve earlier archives, and forks keep the full answer after an automatic continuation.
- Context usage accounts for tool definitions consistently in the side panel and when deciding whether to stop.
- Scrolling collection retains rows from earlier screens, distinguishes observed rows from returned samples and flags incomplete scans when a limit is reached.
- Saved tool results are now scoped to their chat. An identifier alone no longer grants access from another chat.

### 变更 / Changed

- 设置页移除底部「完成」按钮与状态条，仅保留左上角返回按钮；原来只在底部条闪现的提示一并移除。
- Removed the bottom Done button and status bar from Settings; the top-left back button is the only way back, and the transient footer notices are gone.

- 设置页统一布局与控件：各面板共用同一套页头、小节标题、分组卡片与设置行，去掉重复的面板标题栏；启动方式、主题、界面语言、字体、默认搜索引擎、模型提供商改为下拉选择，「添加自定义引擎」收进搜索引擎下拉框并在新增后自动选中；浏览器权限由允许 / 撤销按钮改为逐行开关；模型图片输入改为开关，上下文窗口、最大输出与运行护栏收进折叠区；开关放大为 36×20，输入类控件字号提升到 13px。
- Settings now share one layout and control set across panels: a common page head, section heading, grouped card and settings row replace duplicated panel titles; startup view, theme, interface language, font, default search engine and model provider become dropdowns, with "add custom engine" moved into the search engine dropdown and selected right after creation; browser permissions are per-row switches instead of allow/revoke buttons; image input is a switch, while context window, max output and run guardrails fold under advanced sections; switches grow to 36×20 and input controls use 13px text.

- 单轮模型请求上限默认开启，每轮最多 150 次，可在设置中调整或关闭。自动续答也计入次数，最后一次请求返回完整答案时会正常结束。
- 接近设置的单轮模型请求上限时，运行会动态进入收尾阶段，停止新的搜索和页面操作，优先保存已有成果与续作进度，并把最后一次请求留给总结。
- 招聘岗位采集可在同一搜索页依次核对最多 4 个岗位详情，每 20 个岗位或暂停时增量更新原报告和续采位置。单城或试采不建清单，正式多城任务按城市显示进度。技能设置页可核对安装版本与内置模板是否一致。
- 输入框上方显示实际执行进度，上下文占用仍由输入框下方的窗口指示器单独显示。等候用户确认的时间不计入执行耗时。
- 文件分成「成果」和「工作文件」两层：`files/` 是交付给你的东西，抽屉默认展示、角标只数它；`fetch_url` 抓来的原文固定落在 `cache/`，在抽屉里折叠，可以一键清理（只删工作文件，成果不受影响）。历史会话里已经混在 `files/` 的抓取文件不会自动搬家。
- 抓取网页时先转成 Markdown 正文再存（正文抽不出来时退回整页转换），不再把原始 HTML 顶着 `.md` 后缀存下来；转换不可用就老实存 `.html`，正文少于 200 字会提示改用 `tab` + `read_page`。
- 连续 5 次读到逐字相同的只读结果时直接停止本轮，停止原因记为「连续没有进展」，不再一路重试到预算耗尽。同一点击或悬停两次未确认效果后，拦截原样重试。
- 优先使用网页文字，复用近期相同截图。招聘采集先核对筛选，全部候选缺少同一项学历或公司规模依据时保留未完成进度。
- 工具结果更可观测：`scroll` 返回距底距离、内容高度及本次增量、滚动容器和容器底部文本；`read_page` / `read_tab` 支持 `offset` / `tail` 分页，同一段原样重读只返回开头结尾摘要，单次读取上限调整为 24000 字；`screenshot` 最长边缩放到 1280、JPEG 质量 70，并返回图片与 CSS 的坐标换算；`list_tabs` 压缩过长 URL。
- 统一页面 target 语义：`inspect` 支持 `ref`，并会把显式 `selector`/`ref` 指向的目标及最近可点击父级返回成 ref；`collect` 支持 `ref`（只传 ref 取同组兄弟项，ref + selector 在容器内取重复项）；`interact` 点击图标/子元素时自动上溯最近的可点击父级。
- `inspect` 支持 `all=true` 一次查询多个匹配，并在结果里暴露 `selector_hint` / `data-e2e`；`collect` 的 ref 分组会向上找同组项，并支持 `scroll` 逐屏向下采集；`interact` 点击后提示先用 `wait_for` 确认新列表出现。
- 预算档位与上限对齐：快速 16 步 / 30 万 token、标准 32 步 / 80 万 token、深度 64 步 / 150 万 token。原数值下每次调用约 2 万 token，token 会先触发，界面上写的步数永远到不了；诊断包新增 `budgetEvents` 与 `softWarned`，`summary.md` 输出软着陆状态和预算事件表，能分清「没触发」和「触发了但被忽略」。

- 设置合并为「模型与使用」「技能与资料」「权限与数据」三个入口，「关于」保留独立页面。提升侧边栏文字尺寸，运行记录入口仅在开发调试模式显示。
- 短暂后台断连恢复时不再闪现警告，重连日志可区分后台是否重启。

- Each turn allows up to 150 model requests by default. You can change or disable the limit in settings. Automatic continuations count toward the limit, and a final answer on the last request completes normally.
- Near the configured per-turn model request limit, a run now enters a dynamic wrap-up phase, stops new searches and page actions, prioritizes saving completed work and continuation notes, and reserves the final request for a summary.
- Job collection can check up to four listings sequentially on the same search page and update the report and resume position every 20 jobs or on pause. Only full multi-city searches show a task list by city. Skill settings indicate whether the installed skill matches its built-in template.
- The composer shows live task progress separately from context usage. Time waiting for user confirmation is excluded from the elapsed run time.
- Files now split into deliverables and working files: `files/` holds what the agent delivers and is what the drawer shows and the badge counts; material pulled by `fetch_url` always lands in `cache/`, which stays collapsed in the drawer and can be cleared in one step without touching deliverables. Fetched files that older sessions already put under `files/` are not moved automatically.
- Fetched pages are converted to Markdown before being saved, falling back to whole-page conversion and then to raw `.html`; the result says so when conversion was not available, and pages with under 200 characters of text point the model at `tab` + `read_page` instead.
- The run now stops after five identical read-only results in a row, reported as “no progress”, instead of retrying until the budget runs out. Identical click or hover retries are blocked after two unconfirmed attempts.
- Prefer page text and reuse recently returned identical screenshots. Job collection checks filters first and keeps progress open if all candidates lack evidence for the same education or company size requirement.
- Tool results are more observable: `scroll` reports distance to bottom, content height and growth, the chosen container and its tail text; `read_page` / `read_tab` support `offset` / `tail` pagination and collapse identical re-reads into an edge digest, with the per-read cap lowered to 24000 characters; `screenshot` scales the longest edge to 1280 at JPEG quality 70 and returns image-to-CSS coordinate conversion; `list_tabs` shortens long URLs.
- Unified page target semantics: `inspect` accepts `ref` and returns the explicit target plus its nearest clickable ancestor as refs; `collect` accepts `ref` (a lone ref collects its sibling group, ref + selector collects repeated items inside the container); `interact` walks up to the nearest clickable ancestor when the target is an icon or child element.
- `inspect` supports `all=true` to return every match and exposes `selector_hint` / `data-e2e`; `collect` walks up to find the sibling group for a ref and can collect rows as the container scrolls; `interact` now suggests `wait_for` after click/expand to confirm the new list appeared.
- Budget presets now match their token ceilings: 16 / 32 / 64 tool calls for fast / standard / deep, so the step count shown in the UI is actually reachable. Diagnostic bundles record `budgetEvents` and `softWarned`, and `summary.md` prints the soft-landing status plus an event table.
- Settings now group controls into three sections and keep About as a separate page. Sidebar text is larger, and the run log appears only in development debug mode.
- Brief background disconnections no longer flash a warning. Reconnection diagnostics indicate whether the background restarted.
