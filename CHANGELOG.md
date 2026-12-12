# 更新日志 / Changelog

本文件记录 Pagehand 的重要变更。
All notable changes to Pagehand are documented in this file.

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/)。
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### 新增 / Added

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

### 变更 / Changed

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
