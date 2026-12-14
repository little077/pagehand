# Pagehand 当前架构说明

> 基线：`main` @ `9a4bf23`（版本 0.1.1） · 生成日期：2026-12-13
> 路由：`system-modeler`（当前架构建模）+ `c4model`（上下文/容器）+ `graphviz`（运行链路/模块依赖）
> 范围：当前状态。没有目标态、迁移方案或质量评审结论。

## 一句话

Pagehand 是一个 **没有自有后端** 的 Chrome MV3 侧边栏 Agent：后台 Service Worker 是唯一的 Agent 运行时，
负责模型流、工具执行、权限门禁和会话落盘；侧边栏只是协议客户端；用户页面、离屏文档和独立扩展页分别承担
DOM 读写、后台解析和文件/打印等外围职责。

## 视图清单

| 文件 | 回答的问题 |
| --- | --- |
| `pagehand.structurizr.dsl` | 系统边界、外部系统、扩展内有哪些可独立部署/运行的单元 |
| `runtime-turn.dot` / `.svg` | 用户发一句话后，消息、模型、存储和交互卡如何走完一轮 |
| `tool-surface.dot` / `.svg` | 工具在哪些上下文执行、门禁在哪一层 |
| `module-layers.dot` / `.svg` | 按入口 / 核心 / 能力 / 协议与持久化分层的依赖总量 |
| `module-map.dot` / `.svg` | 逐模块静态 import 明细，哪些模块耦合最重 |
| `overview.html` | 上面内容的明亮版总览页，可直接在浏览器打开 |

## L1 系统上下文

参与者只有「用户」。系统外只有四类依赖：

1. **LLM 服务商**：用户自带的 OpenAI 兼容端点，后台通过 HTTPS 流式请求；没有 Pagehand 中转。
2. **用户已登录的网页**：当前标签页与子框架，通过 `chrome.scripting.executeScript` 注入自包含函数读取或合成输入。
3. **搜索引擎结果页**：`web_search` 在后台标签页打开结果页，再抽取标题/链接/摘要。
4. **Chrome 浏览器 API**：标签页、窗口、书签、历史、下载、会话列表、常访问站点；部分权限按需申请。

明确不存在的东西：云端账号体系、Pagehand 自己的服务器、遥测、内置厂商密钥。
证据：`README.md:5`、`AGENTS.md` §1、`wxt.config.ts` 的 manifest 只有扩展权限，没有服务端声明。

## L2 容器视图

| 容器 | 职责 | 关键技术 | 证据 |
| --- | --- | --- | --- |
| 侧边栏 UI | 输入、运行过程、交互卡、文件抽屉、设置 | React 19、Tailwind、TipTap | `entrypoints/sidepanel/` |
| 后台 Service Worker | Agent 循环、模型请求、工具执行、IPC、会话、保活 | WXT、`@earendil-works/pi-agent-core`、`pi-ai` | `entrypoints/background.ts:116`、`lib/agent/session.ts:1135` |
| 离屏文档 | HTML→Markdown、截图裁剪缩放、PDF 解析 | Readability、Turndown、Canvas、pdfjs-dist | `lib/page/offscreen.ts:50`、`entrypoints/offscreen/main.ts:58` |
| 文件页 `vfs.html` | 列表、查看、改名、删除、下载交付物 | React；直接访问 IndexedDB | `entrypoints/vfs/VfsPage.tsx` |
| 导出预览 `print.html` | 排好版后交给浏览器打印成 PDF | `storage.session` 一次性交接 | `entrypoints/print/main.ts:23` |
| 麦克风授权页 `permission.html` | 在普通标签页完成 getUserMedia 授权 | Web Speech / getUserMedia | `entrypoints/permission/main.ts:1` |
| 本地配置存储 | 模型配置（含 Key）、授权、UI 设置、当前会话指针 | `chrome.storage.local` | `lib/config/storage.ts:5`、`lib/agent/grants.ts:8` |
| 会话级临时存储 | 打印正文一次性交接 | `chrome.storage.session` | `entrypoints/sidepanel/lib/export.ts:49` |
| 会话数据库 | 会话、元数据、附件、归档、会话文件 | IndexedDB `pagehand-sessions` v6 | `lib/sessions/store.ts:10` |

### 容器间关系

- 侧边栏 ↔ 后台：唯一 Port `pagehand.sidepanel`；消息联合类型在 `lib/ipc/protocol.ts:330`（UiToBg）与 `:383`（BgToUi），端口名在 `:485`。
- 后台 → 页面：`chrome.scripting.executeScript` 注入自包含函数；注入函数不能引用模块级变量（`AGENTS.md` §10.4）。
- 后台 ↔ 离屏文档：`browser.runtime.sendMessage`；离屏文档按需创建（`lib/page/offscreen.ts:50-76`）。
- 后台 ↔ IndexedDB：会话串行落盘（`lib/agent/session.ts:1125-1133`），文件读写走 `lib/vfs/store.ts`。
- 文件页 → IndexedDB：独立页面直接读写 `files/`，完成后发 `vfs_mutated`，后台再通知侧边栏重拉清单（`entrypoints/vfs/VfsPage.tsx:270-273`、`entrypoints/background.ts:596-604`）。
- 侧边栏 → 打印页/文件页/授权页：`chrome.tabs.create`（`entrypoints/sidepanel/lib/open-vfs.ts:11`、`lib/export.ts:50`、`useSpeechRecognition.ts:50`）。

## 一次任务的生命周期

1. **提交**：输入框把文本、截图、文件、技能引用通过 Port `send` 交给后台。
2. **建会话**：第一条消息才创建 sessionId；附件先落进会话文件，模型只拿路径和元数据。
3. **准备上下文**：每次模型请求前，`ContextRunner` 重建请求消息，到水位就单飞压缩；被压掉的原文归档成 `cache/archive/turn-N.md`；压到硬顶仍放不下就中止本轮。
4. **模型流**：`Agent` 使用 OpenAI 兼容流；任何增量都刷新看门狗，首 token 单独打点。
5. **工具门禁**：`beforeToolCall` 先查白名单，再查 `TOOL_GATES`；需要确认时通过 `InteractionBridge` 挂起一张卡，四种结局（once/always/denied/dismissed）分别给模型不同理由，拦住时终止本轮。
6. **工具执行**：页面类走注入函数，离屏类走 runtime 消息，文件类走 VFS，搜索类开后台标签页，浏览器数据走 `chrome.*` 白名单（执行面见 `tool-surface.dot`）。
7. **执行后处理**：释放工具目标；写文件类工具触发 `vfs_changed`；`todo` 同步任务清单；重复调用护栏可能省略重复结果，连续相同则停止。
8. **收尾**：统计调用次数、token、耗时；串行写入 IndexedDB；只有「正在干活且没有挂起卡片」才保持 25 秒心跳，挂起等人时释放保活。

## 数据与密钥落点

| 数据 | 位置 | 关键约束 |
| --- | --- | --- |
| API Key | `chrome.storage.local` · `pagehand.provider.v1` | 不写日志、不进 trace、不进 IndexedDB；会话记录只存 presetId/baseUrl/modelId（`session.ts:1103-1113`） |
| 站点授权 | `chrome.storage.local` · `pagehand.grants.v1` | `origin::toolName`，普通网页才可授权 |
| UI 设置 | `chrome.storage.local` · `pagehand.ui.v1` | 保存后立即生效 |
| 当前会话指针 | `chrome.storage.local` · `pagehand.sessions.current.v1` | 只存 sessionId |
| 会话/附件/归档/文件 | IndexedDB `pagehand-sessions` | v6；内容按 hash 去重；删除记 tombstone |
| 打印正文 | `chrome.storage.session` | 一次性键，读完即删 |
| 运行中的一轮 | Service Worker 内存 | 侧边栏重连返回 live 快照，不用磁盘覆盖 |

## 模块依赖读数

数字来自静态 `import` 聚合，**不是运行时调用次数**。

- 分层总量：入口层 → 协议/配置/持久化 44 个文件；核心 → 持久化 27；核心 → 能力 23；入口 → 核心 12；核心内部互引 15。
- 最重的模块级耦合：`lib/tools → lib/page`（17 个文件）、`lib/tools → lib/vfs`（10）、`lib/tools → lib/agent`（8）。
- 侧边栏最依赖 `lib/ipc`（16），其次是 `lib/agent`（7，主要是类型与 token 格式化）；对 `lib/tools` 只有 1 条：读可选权限白名单。
- `lib/ipc` 对 `lib/agent/sessions/context/config` 的引用全部是 `import type`（`lib/ipc/protocol.ts:1-6`），编译后消失，不构成运行时环。
- `lib/page` 没有反向引用 `lib/tools` 或任何 UI；这是注入函数可序列化的前提。
- 文件页同时引用 `lib/vfs`、`lib/sessions`、`lib/export`，说明它是一个「能直接读写本机会话文件」的独立页面，而不是纯展示壳。

## 架构不变量（已在代码中核实）

1. **Agent 只在后台**：模型客户端与 `Agent` 只在 `lib/agent/session.ts` 构造并运行；侧边栏没有请求模型的代码路径。
2. **工具先白名单后门禁**：`beforeToolCall` 先查 `ALLOWED_TOOL_NAMES`，再查 `TOOL_GATES`（`session.ts:1153-1167`、`permission-gate.ts:556,577`）。
3. **Key 不扩散**：provider 配置存 `chrome.storage.local`，会话记录明确排除 apiKey。
4. **上下文有硬护栏**：每次请求前压缩；失败冷却、次数上限、归档原文、超窗中止。
5. **保活有条件**：`busy && pendingCount === 0` 才启动 25 秒心跳；挂起交互卡时释放 SW 占用（`session.ts:838-840`、`keepalive.ts:4-33`）。
6. **页面注入自包含**：用 `chrome.scripting.executeScript` 注入的函数不得引用模块级变量；type-only import 可以保留。
7. **页面重连不覆盖运行态**：每个 SW 生命周期只 `restore()` 一次，重连直接返回内存快照。

## 假设、未知与建议验证

| 项 | 状态 | 说明 / 下一步 |
| --- | --- | --- |
| 搜索引擎结果抽取 | medium | 内置四种引擎 + 自定义模板；结果依赖各引擎结果页 DOM，需在真实登录/反爬环境下抽查。 |
| 可选 Chrome 权限全链路 | medium | 书签/历史/下载等已登记且 UI 有入口；未实际走完每种权限的授权与失败分支。 |
| MV3 长任务存活 | medium | 25 秒心跳能重置空闲计时，但浏览器/系统仍可能回收；`repair.ts` 会修悬空 toolCall，长跑场景值得实测。 |
| 文件页直写 IndexedDB | high（事实） | 与「会话读写只在后台」的表述存在边界差异：文件页会直接改名/删除 `files/`，随后通知后台。是否收口由产品决定，本文只记录现状。 |
| 本地存储加密 | high（事实） | `chrome.storage.local` 不加密；威胁模型是「能读本机扩展存储的人」。 |

## 证据索引

| 事实 | 证据 |
| --- | --- |
| MV3 权限、可选权限、`<all_urls>` | `wxt.config.ts:12-16` |
| 后台入口、单 Port、面板行为 | `entrypoints/background.ts:116-129,153-155,606-616` |
| 消息协议与端口名 | `lib/ipc/protocol.ts:330,383,485` |
| Agent 构造、白名单、门禁、prepareRequest | `lib/agent/session.ts:1135-1181,1153-1167,1229-1238` |
| 权限门禁注册表 | `lib/agent/permission-gate.ts:556,577` |
| 上下文压缩编排 | `lib/agent/context-runner.ts:74-128` |
| 保活 | `lib/agent/keepalive.ts:4-33`；`session.ts:838-840` |
| 串行落盘 | `lib/agent/session.ts:1125-1133` |
| 会话数据库与表 | `lib/sessions/store.ts:10-20,75-158` |
| Key 存储与归一化 | `lib/config/storage.ts:5,21-40` |
| 授权粒度 | `lib/agent/grants.ts:8,24-32` |
| 注入页面 | `lib/tools/screenshot.ts:40-42,161`；`lib/page/reader.ts:240` |
| 离屏文档创建 | `lib/page/offscreen.ts:50-76` |
| 离屏消息处理 | `entrypoints/offscreen/main.ts:58-102` |
| VFS 内容去重 | `lib/vfs/store.ts:68-73`；`lib/sessions/store.ts:332-338` |
| 文件页直写与通知 | `entrypoints/vfs/VfsPage.tsx:270-310` |
| 打印交接 | `entrypoints/print/main.ts:23-27,55`；`entrypoints/sidepanel/lib/export.ts:49-50` |
| 麦克风授权页 | `entrypoints/permission/main.ts:1-5`；`entrypoints/sidepanel/useSpeechRecognition.ts:50` |
| 搜索后台标签页 | `lib/search/tab.ts:209-220` |
| 26 个工具白名单 | `lib/tools/index.ts:30-57` |

## 如何查看

- 浏览器直接打开 `overview.html`，里面嵌了两张 SVG。
- DSL：用 Qoder 的 Structurizr DSL 查看器打开 `pagehand.structurizr.dsl`。
- DOT：用 Qoder 的 DOT 查看器打开 `.dot`；或本地有 Graphviz 时执行 `dot -Tsvg runtime-turn.dot -o runtime-turn.svg`（`tool-surface.dot`、`module-layers.dot`、`module-map.dot` 同理）。
- 本次 SVG 由 Graphviz 兼容的 WASM 渲染器生成；`.dot` 是源，SVG 是派生件。
