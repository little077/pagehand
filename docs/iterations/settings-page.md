# 设置页（2026-12-05）

参考原型：`C:\Users\Administrator\Documents\Qoder\2026-11-29\7a5da65a\sidepanel.html`（11 套风格实验室）。落地选用 **01 瑞士网格** 的克制留白与清晰层级，颜色仍走项目 `@theme` token。

## 范围

设置从底部弹层改成整页，五个分区：**通用 / 模型 / 隐私与安全 / 高级 / 关于**。页面盖在聊天之上（`fixed inset-0`），聊天保持挂载，未发送的输入草稿和正在跑的任务不会被卸载。

- 通用：打开侧边栏时（继续上次 / 新对话 / 历史记录）；高风险操作确认显示为常开、不可关闭。
- 模型：原模型设置整块迁入，保存后开始新会话。
- 隐私与安全：按「站点 + 工具」列出已授权项，可逐条撤销；全局边界只读展示。
- 高级：清除全部本地会话（二次确认）、恢复默认偏好。
- 关于：版本取 `runtime.getManifest().version`，MIT、MV3、本地优先、无遥测。

## 代码落点

| 文件 | 职责 |
| --- | --- |
| `entrypoints/sidepanel/components/SettingsPage.tsx` | 整页外壳、分区导航、面板与行组件 |
| `entrypoints/sidepanel/components/ModelSettingsPanel.tsx` | 模型连接表单（由原 `SettingsSheet` 迁出） |
| `components/ui/switch.tsx` / `components/ui/dialog.tsx` | 开关与二次确认框 |
| `lib/config/ui-settings.ts` | 打开方式的存储与归一化 |
| `lib/agent/grants.ts` | 新增 `removeGrant` / `parseGrantKeys` |
| `lib/sessions/store.ts` | 新增 `clearAllSessions`（删除整个 IndexedDB 库） |
| `lib/ipc/protocol.ts` + `entrypoints/background.ts` | `list_grants` / `revoke_grant` / `load_ui_settings` / `save_ui_settings` / `clear_local_data` |

设置即时生效，底部状态条显示「所有更改已保存」，不做草稿态。

## 没做

- **通知**：需要新增 `notifications` 权限，当前未申请。
- **全局快捷键改键**：Chrome 扩展不能在页面内改写全局快捷键，用户只能去 `chrome://extensions/shortcuts`；扩展内也没有 `commands` 声明。
- **外观主题 / 缩放 / 强调色**：会引入 `@theme` 之外的硬编码颜色，与 UI 规范冲突，暂不做。
- 任务历史保留期、并行任务数、操作速度、失败自动重试、请求超时、最近活动日志：没有对应后端，不摆空开关。
- 原型里的「匿名使用统计」「崩溃诊断上传」「随浏览器启动」「后台保持运行开关」：与「无服务器、不遥测、后台自持保活」的约束冲突，未实现。

## 验收

- `pnpm check` 全绿：Biome、类型、424 个用例、生产构建。
- 380×800 headless Chrome 实测：`navScrollWidth = clientWidth = 380`，五个分区无横向溢出；确认框垂直居中；临时 probe 入口与截图已删除。
- 未真机验收：扩展内加载、撤销授权后门禁是否立即失效、清除数据后重开会话。
