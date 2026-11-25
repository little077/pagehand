# `tab` 工具技术实施文档

> 一句话：`tab` 让 Agent 能安全地打开、切换和刷新标签页，把操作目标从一个页面搬到另一个页面。
>
> 本文只写技术实施；给 AI 的工具描述、提示词改造和真实用户 Case 放在配套使用文档。

## 1. 技术可行性

**现有 Chrome API 和项目基础已经够用，不需要新增权限，也不需要引入新依赖。**

| 能力 | 现有基础 | 结论 |
| --- | --- | --- |
| 打开、切换、刷新、关闭标签页 | `browser.tabs` | 可直接实现 |
| 聚焦已有窗口 | `browser.windows.update` | 可直接实现 |
| 返回、前进 | 向页面注入 `history.back()/forward()` | 可实现，但要处理导航等待 |
| 列出 iframe | `browser.scripting.executeScript({ allFrames: true })` | 可实现，但当前 `read_page` 已有基础探测 |
| 工具串行执行 | pi-agent-core 支持 `executionMode: 'sequential'` | 可直接使用 |
| 刷新后废弃旧元素引用 | `invalidateInspectCache` 已存在 | 可直接复用 |
| 目标绑定与策略入口 | 现有 `ToolGate` 注册表 | 增加 `tabGate`，普通动作不弹卡 |

权限方面，当前 manifest 已有 `activeTab`、`scripting` 和 `<all_urls>`。`tabs.create/update/reload/remove/query/get` 不要求额外声明 `"tabs"`，因此本工具不扩大权限面。

## 2. 功能与边界

**`tab` 只负责“换页面”，不负责读正文、找元素或执行任意脚本。**

### 2.1 目标动作

| 动作 | 大白话 | 阶段 |
| --- | --- | --- |
| `open` | 打开一个新标签页，默认在后台打开 | P0 |
| `switch` | 切到一个已打开的标签页 | P0 |
| `reload` | 刷新一个标签页 | P0 |
| `back` | 回到当前标签页的上一个页面 | P1 |
| `forward` | 走到当前标签页的下一个页面 | P1 |
| `close` | 关闭一个标签页 | P2 |
| `list_frames` | 列出页面里的 iframe | P2 |

### 2.2 不做什么

- 不读正文：读页面继续用 `read_page` / `read_tab`。
- 不找按钮和输入框：继续用 `inspect`。
- 不点击和填写：继续用 `interact`。
- 不执行任意 JavaScript。
- 不打开 `chrome://`、扩展页、`file://`、`data:`、`blob:` 或 `javascript:`。
- 不创建、关闭或排列窗口。
- 不自动关闭 Agent 自己打开的页面。
- 不为了读后台页而切换标签页。

## 3. 为什么需要这个工具

**现有工具能“看页面”和“操作当前页”，但缺少“把 Agent 带到另一个页面”的能力。**

| 现有工具 | 已经能做 | 不能做 | `tab` 的补充 |
| --- | --- | --- | --- |
| `list_tabs` | 列出标签页 | 不改变标签页 | 提供目标 `tab_id` |
| `read_tab` | 读后台标签页 | 不能操作后台页 | 需要操作时先 `switch` |
| `read_page` | 读当前页、发现子框架 | 不能打开或刷新页面 | 打开后读取、刷新后重读 |
| `inspect` | 找当前页面的可操作元素 | 不能切到后台页 | `switch` 后重新 `inspect` |
| `interact` | 操作当前活动页 | 不能操作后台页 | 先把目标页变成活动页 |

新增意义很简单：让 Agent 能完成“打开结果页 → 读取 → 切到表单页 → 填写”的多页任务，而不是每一步都要求用户手动切页面。

## 4. 工具契约

**模型只传动作和必要参数，工具返回“做了什么、现在在哪、下一步怎么读或操作”。**

### 4.1 基本定义

```ts
{
  name: 'tab',
  label: '管理标签页',
  replay: 'never',
  executionMode: 'sequential',
}
```

`replay: 'never'` 是因为同一个工具包含打开、刷新、关闭等副作用；`executionMode: 'sequential'` 用于避免 `switch` 和 `inspect` 在同一批工具调用里抢跑。

### 4.2 参数

| 参数 | 用途 | 规则 |
| --- | --- | --- |
| `action` | 要执行的动作 | 必填，只能是定义的动作 |
| `url` | `open` 的地址 | 只允许 http/https，最长 2048 字符 |
| `tab_id` | 目标标签页 | 必须来自 `list_tabs` 或上一次 `tab` 返回 |
| `window_id` | 指定打开到哪个窗口 | 可选；跨窗口打开不额外确认 |
| `active` | 是否立即切到新标签页 | `open` 默认 `false` |
| `wait` | 是否等待加载完成 | `open/reload` 默认 `true`，`switch` 默认 `false` |
| `timeout_ms` | 加载等待上限 | 默认 10000，范围 1000–30000 |
| `bypass_cache` | 是否强制刷新 | 默认 `false`，只有用户明确要求时才传 `true` |
| `direction` | 返回或前进的方向 | `back/forward` 使用 `'back' | 'forward'` |

### 4.3 动作语义

| 动作 | 必要条件 | 默认行为 | 主要风险 |
| --- | --- | --- | --- |
| `open` | `url` | 后台打开并等待加载 | 打开不可信页面 |
| `switch` | `tab_id` | 切到目标页，不等待 | 打断用户；跨窗口会抢焦点 |
| `reload` | `tab_id` | 等待加载 | 未保存内容可能丢失 |
| `back/forward` | `tab_id`、`direction` | 注入历史导航并等待 | 可能离开当前站点 |
| `close` | `tab_id` | 关闭后返回关闭前快照 | 不可逆 |
| `list_frames` | `tab_id` | 返回框架列表 | 受限页面可能注入失败 |

### 4.4 返回结构

`content` 给模型看短文本，`details` 给 UI、日志和测试使用。

```ts
interface TabDetails {
  action: 'open' | 'switch' | 'reload' | 'back' | 'forward' | 'close' | 'list_frames';
  tab_id: number | null;
  window_id: number | null;
  title: string;
  url: string;
  active: boolean;
  status: string;
  navigation?: 'complete' | 'timeout' | 'closed' | 'aborted' | 'skipped';
  focused?: boolean;
  frames?: Array<{
    frame_id: number;
    url: string;
    title: string;
    is_top: boolean;
    same_origin: boolean;
  }>;
  error?: string;
  code?: string;
}
```

真实失败必须返回 `isError: true`。`open/reload` 已经执行但加载超时不算执行失败，应返回成功结果和 `navigation: 'timeout'`，防止模型重复开页或重复刷新。

## 5. 执行流程

**所有动作都遵循“校验 → 授权 → 重新获取标签页 → 执行 → 等待 → 返回状态”。**

### 5.1 通用流程

1. 检查 `AbortSignal`，已取消就直接返回 `aborted`。
2. 校验参数、URL 协议和 `tab_id`。
3. 由 `tabGate` 判断是否需要用户确认。
4. 执行前重新 `browser.tabs.get`，不信任模型或缓存里的旧标签页信息。
5. 执行动作；需要时等待加载完成。
6. 刷新、切换、关闭后调用 `invalidateInspectCache`。
7. 重新获取标签页快照，返回模型文本和结构化详情。

### 5.2 各动作流程

| 动作 | 流程 |
| --- | --- |
| `open` | 校验 URL → `tabs.create` → 等待加载 → 返回新 `tab_id` |
| `switch` | 获取标签页 → 激活标签页 → 尝试聚焦窗口 → 废弃 inspect 缓存 |
| `reload` | 获取标签页 → `tabs.reload` → 等待加载 → 废弃 inspect 缓存 |
| `back/forward` | 获取标签页 → 注入 `history.back()/forward()` → 等待 URL 变化或超时 → 废弃 inspect 缓存 |
| `close` | 获取标签页 → 检查活动页和最后标签保护 → `tabs.remove` → 废弃 inspect 缓存 |
| `list_frames` | 获取标签页 → `allFrames` 注入 → 返回 frame_id、URL、标题和同源判断 |

### 5.3 等待加载

不要使用固定 `sleep`。使用 `tabs.onUpdated`、`tabs.onRemoved`、超时和 `AbortSignal`，并在注册监听器后立即读取一次当前状态，避免快页面在监听前就加载完成。

等待结果统一为：`complete`、`timeout`、`closed`、`aborted`、`skipped`。P1 的 `back/forward` 不能只依赖 `tabs.onUpdated`：SPA 或 hash 导航可能不触发该事件，需要对比导航前后的 URL，必要时使用有界轮询，URL 没变化就不能报告成功。

### 5.4 并发

- 设置 `executionMode: 'sequential'`，让同批工具调用按顺序执行。
- 每次执行前重新读取标签页，不缓存 `Tab` 对象。
- 不并行打开多个链接；顺序执行更容易归因，也避免一次性打开大量页面。
- 如果后续出现跨批次竞态，再增加模块级队列，不在 P0 提前引入。

## 6. 权限与安全

**普通标签页操作不弹确认；只有不可逆的 `close` 留到 P2 后每次确认。**

| 动作 | 当前策略 |
| --- | --- |
| `open` | 不确认，默认后台打开 |
| `switch` | 不确认，同窗口和跨窗口都不弹卡 |
| `reload` | 不确认，但只能由用户明确要求触发 |
| `back/forward` | 不确认，但只能由用户明确要求触发 |
| `close` | P2 每次确认，且不接受关闭活动页和最后标签页 |
| `list_frames` | 不确认 |

安全约束：

- URL 只能来自用户、工具结果或当前页面链接，不能凭模型记忆猜。
- URL 协议白名单是真正的机器边界；“来源可信”由提示词约束。
- 页面标题、URL 和正文都是不可信输入，展示时截断控制字符。
- 跨域 iframe 可以读取，但 `interact` 继续拒绝操作。
- 不通过 `execute_js` 或 `window.open` 绕过 `tab` 的能力边界。
- `close` 不自动执行，不自动关闭用户页面。
- 现有 `ToolGate` 注册表保留为后续设置策略入口，但当前不提供设置项或开关。

## 7. 边界与错误处理

**每个错误都要告诉模型“没做成、为什么、下一步做什么”，不能只返回失败。**

下表只列 `isError: true` 的错误码；`timeout`、`closed`、`aborted` 是导航状态，其中 `open/reload` 超时仍返回成功结果。

| code | 触发条件 | 给模型的处理建议 |
| --- | --- | --- |
| `no_tab` | 标签页不存在或已关闭 | 重新 `list_tabs`，不要猜 ID |
| `unsupported_scheme` | 非 http/https | 停止，不尝试其他协议 |
| `window_gone` | 窗口不存在 | 省略 `window_id`，使用当前窗口 |
| `close_active` | 试图关闭当前活动页 | 拒绝，让用户自己关闭或先切走 |
| `close_last` | 试图关闭窗口最后一个标签页 | 拒绝，避免关闭整个窗口 |
| `inject_failed` | PDF、内部页或受限页无法注入 | 说明限制，建议用户手动处理 |

导航状态单独处理：

- `closed`：等待期间标签页被关闭，重新 `list_tabs`。
- `aborted`：用户停止或切换会话，先检查页面状态，再决定是否重试。
- `timeout`：`open/reload` 的动作已经发生，返回成功结果和 `navigation: 'timeout'`，不能返回普通失败让模型再次执行。

## 8. 改造范围

**P0 只改工具、门禁、提示词和现有时间线展示，不改 IPC 协议，也不改 manifest。**

| 文件 | 改造内容 | 阶段 |
| --- | --- | --- |
| `lib/tools/tab.ts` | 工具定义、参数、执行和错误分类 | P0 |
| `lib/tools/tab-format.ts` | 模型文本和结构化详情格式化 | P0 |
| `lib/tools/index.ts` | 注册 `tabTool` | P0 |
| `lib/agent/permission-gate.ts` | 增加 `tabGate` | P0 |
| `lib/agent/session.ts` | 时间线摘要、结果描述 | P0 |
| `lib/agent/prompt.ts` | 工具清单和使用规则 | P0 |
| `entrypoints/sidepanel/lib/runs.ts` | 工具标签 | P0 |
| `entrypoints/sidepanel/components/AgentRun.tsx` | 工具图标 | P0 |
| `tests/tools/tab/` | 工具、格式化和等待逻辑测试 | P0 |
| `tests/agent/tab-gate.test.ts` | 目标绑定与免确认测试 | P0 |
| `lib/agent/interactions.ts`、`lib/ipc/protocol.ts`、`InteractionCard.tsx` | 仅在增加“始终允许打开/刷新”时增加 `grantLabel` | 后续 |
| `lib/tools/tab.ts` | 增加 `back/forward` | P1 |
| `lib/tools/tab.ts` | 增加 `close/list_frames` 及保护 | P2 |

测试至少覆盖：

- 后台打开不切换当前页。
- 切换后旧 inspect 缓存失效。
- 刷新超时不重复刷新。
- 非法协议被拒绝。
- 标签页已关闭时返回 `no_tab`。
- 普通动作不弹权限卡，目标变化后工具拒绝执行。
- `replay` 和 `executionMode` 设置正确。

## 9. 前端界面影响

**P0 不需要新页面或新卡片，只让现有工具时间线能正确显示“管理标签页”。**

必须修改：

- 工具名称：`tab → 管理标签页`。
- 工具图标：使用窗口或标签页语义图标。
- 时间线摘要：P0 显示打开、切换、刷新；P2 再增加关闭和发现框架。
- 权限卡：P0 不新增卡片，也不改变现有高风险确认卡片。

暂不做：

- 当前标签页条。
- 标签页管理器。
- Tab groups、置顶、静音、窗口管理。
- 跨窗口侧边栏迁移。

P0 不修改 `InteractionItem` 协议。只有未来设置项确实需要“始终允许打开/刷新”时，才增加 `grantLabel` 并同步 IPC 和卡片渲染。

## 10. 实施分期

**先做最小闭环，再按真实使用频率增加动作。**

| 阶段 | 范围 | 完成标准 |
| --- | --- | --- |
| P0 | `open`、`switch`、`reload` | 能后台打开并读取，能切页后操作，能刷新后重读；单测和一条真机任务通过 |
| P1 | `back`、`forward` | 能返回和前进，等待期间不误判成功 |
| P2 | `close`、`list_frames` | 关闭保护生效；框架列表只在需要时使用 |
| P3 | 可选体验 | origin 级“始终允许”、当前标签页条、跨窗口提示 |

推荐开发顺序：

1. 契约、格式化、错误类和单测。
2. `open` + `switch` + 等待逻辑。
3. `reload` + inspect 缓存失效。
4. 门禁、时间线和提示词。
5. 一条真实多页任务验收。
6. 再决定是否做 P1/P2。

## 11. 目标完成定义（P0–P2）

**工具能用、边界清楚、用户不会被悄悄打断，才算完成。**

P0 只验证 `open/switch/reload` 相关项；`close` 和 `list_frames` 的保护与验收留到 P2。

- `tab` 已注册到工具列表。
- `replay: 'never'`、`executionMode: 'sequential'` 已设置。
- `open` 默认后台打开。
- 只允许 http/https。
- 切换、刷新、关闭后 inspect 缓存失效。
- 普通读取、打开、切换、刷新、点击和填写不弹确认。
- 关闭活动页和最后标签页被拒绝。
- 真实失败返回 `isError: true`。
- 加载超时不触发重复操作。
- `pnpm check` 通过。
- 至少一条真实多页任务和一条失败任务通过。
