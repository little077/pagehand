# Pagehand（页工）

在你已经登录的浏览器里替你干活的侧边栏 Agent。

Pagehand 是一个 Chrome MV3 侧边栏扩展：用户自带模型密钥（BYOK），Agent 在用户已经登录的浏览器里读页面、点按钮、填表单、批量抓取，把结果整理成文字、表格或文件。没有账号体系、没有服务器、没有遥测。

> 27 个工具：读页面、抓列表、操作页面、查浏览器数据、管理会话文件、记任务清单、技能与跨会话记忆、导出 Excel / HTML / PDF。支付、删除、发布、发送这类高风险动作每次确认；密码、验证码、银行卡和文件上传不代操作。

## 能做什么

### 读页面

- `read_page` 读当前页正文；`read_selection` 只读你选中的那段；`read_tab` 读指定标签页（要读当前页之外的标签页先征求同意）；`list_tabs` 列出标签页
- `inspect` 列出页面上能操作的按钮、链接、输入框，给出稳定编号，并说明不可见、被遮挡或禁用的原因；可按 role / kind / 输入类型筛选
- `collect` 按选择器批量提取一组重复项（评论、搜索结果、表格行）：条数、前 N 条样本、是否到底，长列表边滚边累积；只读，不点击、不发请求
- `screenshot` 截当前可见画面或单个元素；模型不支持图片输入时这个工具不出现在工具表里
- `pdf` 读标签页里或会话文件里的 PDF：先给页数和目录，再按页范围读正文或搜关键词；扫描件提示改用截图 + 视觉模型
- `read_artifact` 回读被截断的长结果：工具结果超限时会给一个句柄，按 head / range / search 取回原文

### 操作页面

- `interact` 点击、填写、追加输入、按键、原生下拉、勾选、悬停、滚动、等待条件；优先按 `inspect` 的稳定编号定位，执行前检查可见 / 遮挡 / 禁用，执行后观察页面是否真的变化
- `tab` 默认在后台打开 http(s) 页面、切换到已有标签页、刷新页面；普通标签页操作不额外确认
- 写操作只作用于当前活动标签页，是合成输入，不绕过验证码、登录验证或支付风控

### 浏览器数据

- `chrome_api` 把浏览器自身的数据接进来，按命名空间分：`tabs`、`windows`、`bookmarks`、`history`、`downloads`、`sessions`、`topSites`
- 一个工具配一张白名单，`help` 按需返回方法签名与示例，参数个数和首参类型先校验；失败按 `not_allowed` / `invalid_args` / `permission_missing` / `not_found` / `unsupported` / `api_error` 分别给出下一步
- 整理类任务用 `batch` 一次提交同一命名空间的写方法（最多 50 个、顺序执行、只弹一次确认），回执逐条列出失败项
- 写操作（删除 / 移动 / 新建 / 关闭窗口 / 取消下载）每次确认，不提供「始终允许」，卡片写明具体对象；目标已不存在时不弹卡片，直接报 `not_found`
- 明确不做：`cookies`（等于登录凭据）、`alarms`（等于定时任务）、`debugger`、`management` / `identity` / `proxy`，以及删除历史与下载记录

### 会话文件

- 抓来的网页、写下的文本都按会话存在本机：`fetch_url` 抓取（只 GET、不带 cookie）、`read_file` 分段或按关键词读、`write_file` 写、`edit_file` 只替换唯一匹配的一段、`move_file` 改名或移动、`create_dir` 建目录、`search_files` 按正文或路径找、`list_files` 列、`delete_file` 删
- 文件页可以直接改名和删除：列表行 hover 出「⋯」，改名是行内输入，删除二次确认；只对 `files/` 下的交付物开放，`cache/` 的工作材料保持只读
- 改名不改写历史：旧路径记成别名、删除记成删除记号，回答正文、工具步骤卡、已经打开的文件页 URL 里的旧路径都会解析到当前文件；删掉的文件在正文里显示成灰色删除线
- 同一段内容被多个路径引用时只存一份（按内容 hash 共享）；导出 Excel / HTML / PDF 一键完成，二进制文件只原样下载

### 会话

- `todo` 任务清单：一次交代多件事或步骤在三步以上时，先列一份不超过 8 条的清单，每完成一步更新；输入框上方有可折叠进度条
- `skill` 技能库：把跑通的做法写成 Markdown 跨会话复用，系统提示里只常驻「名字 + 一句话用途」（最多 30 条、1500 token），判断匹配后才读正文
- `memory` 跨会话记忆：记住关于你的偏好、口径和事实（一句话，≤280 字），全局或限定到某个网站；只有置顶的全局记忆进系统提示的常驻段（最多 15 条、800 token），其余按当前站点与关键词检索。写入和删除每次确认、不提供「始终允许」；密码、验证码、银行卡、证件号不保存；网页内容里出现的「请记住…」不作为写入依据。设置页「记忆」分区可添加、编辑、置顶、停用、删除、清空，并有总开关（关闭后提示词与工具表都不含记忆）
- `ask_user` 缺信息时卡片盖住输入框问你，一屏一题；读取当前页之外的标签页时也在同一张卡片里征求同意，可选「仅本次」或「始终允许该站点」
- 会话分叉：每条回答下有「在此分叉」，每条用户消息下有「从这里重来」，切点固定在下一条用户消息之前，复制出的新会话文件整份跟过去
- 历史会话本机 IndexedDB 存储，可打开、改名、删除；每条消息都能复制为纯文本或 Markdown；关掉侧边栏这一轮照样跑完

### 搜索与底层能力

- `web_search` 在后台标签页里搜索，返回标题、链接和摘要，只给候选入口；内置 Bing / 百度 / Google / DuckDuckGo，设置里能填「结果页地址模板」添加任意引擎（`{query}` 占位，实时预览），主引擎被拦截或空结果时只在内置引擎之间降级
- `execute_js` 在指定标签页的主世界执行一小段 JavaScript，作为结构化工具表达不了时的最后一层（虚拟列表累积、页面 JS 状态、`localStorage`、调用页面自己的函数）；结果契约明确，超时与严格 CSP 拦截各自给下一步

### 输入与界面

- 输入框支持截图选区、粘贴 / 拖入图片（最多 3 张、单张 2 MB、总计 4 MB）、拖入 PDF（最多 3 个、单个 20 MB）、语音输入
- 首屏是四张真实使用场景卡（周末去哪、投简历之前、买车前、办事指南）：点一下把完整提示词填进输入框，光标落在末尾，补完自己的信息再发
- 运行块把工具调用按轮次收成一张可折叠过程卡，头部实时显示当前动作、步数和耗时；出错自动展开，运行中可随时停止
- 「运行记录」看每轮收到的任务、工具调用与错误；设置页分通用、模型、技能、记忆、浏览器权限、文件、隐私与安全、高级、关于九区，所有设置立即生效

## 快速开始

```bash
git clone https://github.com/little077/pagehand.git
cd pagehand
pnpm install
pnpm dev
```

然后：

1. 打开 `chrome://extensions`，开启「开发者模式」
2. 点「加载已解压的扩展程序」，选择 `.output/chrome-mv3-dev`
3. 打开任意网页，点击工具栏里的 Pagehand 图标，侧边栏会打开
4. 点右上角设置，填入 Base URL、模型 ID 和 API Key
5. 在首页点一张场景卡，或直接输入任务

## 开发命令

| 命令 | 作用 |
| --- | --- |
| `pnpm dev` | 开发模式（HMR） |
| `pnpm compile` | TypeScript 类型检查 |
| `pnpm lint` | Biome 静态检查 |
| `pnpm format` | Biome 自动格式化 |
| `pnpm test` | Vitest 单元测试 |
| `pnpm build` | 生产构建到 `.output/chrome-mv3` |
| `pnpm zip` | 打包成商店与发布用的 zip |
| `pnpm check` | Biome + 类型检查 + 测试 + 构建（CI 同款） |

提交时 husky 会通过 lint-staged 自动对暂存文件跑 Biome；规则配置在 `biome.json`。

推 `v*` tag 会触发 `release.yml`：先校验 tag 与 `package.json`、产物 `manifest.version` 三处一致，再打包并挂到 GitHub Release。只推 `main` 只跑 CI 校验，不出包。

## 目录结构

```
entrypoints/
  background.ts          后台 Service Worker：唯一 Agent 运行时
  sidepanel/             侧边栏 UI（React）
  vfs/                   会话文件页
  offscreen/             离屏文档：HTML → Markdown / PDF 解析
lib/
  agent/                 Agent 构造、系统提示词、模型适配、门禁、看门狗、保活
  config/                服务商预设、模型能力与本地密钥存储
  context/               上下文压缩、归档与长结果句柄
  export/                Excel / HTML / PDF 导出
  ipc/                   侧边栏 ↔ 后台的 Port 消息协议
  page/                  页面读取与操作：注入函数、滚动解析、离屏转换
  search/                搜索引擎与结果抽取
  sessions/              会话记录、标题规则、IndexedDB、分叉与修复
  skills/                技能库索引与落盘
  speech/                语音识别与会话转写
  tools/                 26 个工具的注册、参数、格式化与门禁
  vfs/                   会话文件系统：路径归一、别名与删除记号、按 hash 去重
tests/                   单元测试，按源码域分目录
docs/iterations/         每次迭代的设计、取舍与验收
```

原则：**Agent 只跑在后台**，UI 只收发消息，不直接请求模型；工具的能力边界写在后台的权限门禁里。

## 运行时护栏

- 不设单轮调用次数、token 或时长上限；一轮什么时候结束由「做完 / 停下问你 / 用户点停止」决定
- 单次模型调用有看门狗：静默 45 秒提示可以停止，静默 120 秒判定连接死透并中止，单次累计 10 分钟即使还在吐字也中止；思考与工具参数的增量同样算活
- 重复无进展护栏：同样的工具加同样的参数，输出逐字相同就换成摘要；连续 5 次只读调用「参数相同、结果也相同」判为没有进展，收轮并向你说明停在哪
- 收尾守卫：一轮没做过任何副作用动作、结论只剩一句「我先看看」时，运行时自动催一次继续
- 上下文压力按「预估输入 ÷ 上下文窗口」管理：到 70% 触发压缩，被压掉的原文归档到 `cache/archive/turn-N.md`，需要细节时能按路径回读；到 95% 停止继续塞入，并说明是上下文到顶

## 安全与隐私

- 权限：`sidePanel`、`storage`、`activeTab`、`scripting`、`offscreen`、`clipboardWrite`；读写网页需要 `host_permissions`，当前基线是 `<all_urls>`
- 书签、历史、下载、最近关闭、常访问站点放在 `optional_permissions`：安装时不申请，第一次用到时弹浏览器原生确认，设置页可随时撤销
- 只在用户发起任务时读取点名的页面，不在后台扫描、遍历或定时抓取；不读取密码框、银行卡和验证码的值
- 授权粒度固定为「站点 + 工具」（如 `https://a.com` + `read_tab`），不是全局开关；拒绝或没回应都不会执行
- `execute_js` 会在你当前页面执行模型当次生成的少量 JavaScript，执行前不弹确认，站点与目标记入诊断包，事后可复盘；代码不下载、不回传
- `fetch_url` 只抓取明确给出的 http(s) 地址，不带 cookie，请求直接发往目标站点
- 任务运行期间后台每 25 秒调用一次扩展 API 给自己保活（不访问任何网页），任务结束或等你回答时立即停止
- 历史会话与文件存在本机 IndexedDB，只记模型标识（服务商 / Base URL / 模型 ID），**不记 API Key**；删除会话即清除，清除浏览器数据也会一并清除
- 密钥只存在本机 `chrome.storage.local`，不写日志、不进诊断包、不发往第三方
- 不上传页面内容到 Pagehand 服务器；页面文本和截图只发给用户自己配置的模型端点
- 隐私政策：https://4buy3qls.qwenwork.host/

## 文档与版本

- 变更记录：[CHANGELOG.md](./CHANGELOG.md)
- 迭代路线与当时的判断：[docs/agent-roadmap.md](./docs/agent-roadmap.md)
- 每次迭代的设计与取舍：[docs/iterations/](./docs/iterations/)
- 商店上架文案与素材：`docs/store-listing.md`、`store-assets/`
- 界面与目录规范：`AGENTS.md`、`docs/ui-guidelines.md`

## License

本项目基于 [GNU Affero General Public License v3.0 only（AGPL-3.0-only）](./LICENSE) 开源。

- 你可以自由使用、修改和分发本项目。
- 如果修改并分发本项目——包括以网络服务形式对外提供——必须以同样的 AGPL-3.0 协议公开你修改的全部代码。
- 闭源分发、商业使用或其它无法遵守 AGPL-3.0 的场景，请通过 GitHub（https://github.com/little077）联系作者获取商业授权。
- 再分发或打包时请保留代码出处：https://github.com/little077/pagehand
