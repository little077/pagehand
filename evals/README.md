# pagehand evals

任务级评测：固定页面、固定任务、真实模型，记录**是否完成、用了几步、花了多少 token、有没有假装完成**。

单测证明「函数没坏」，这里证明「任务能做完」。两层都要，不能互相替代。

## 目录

```
evals/
  README.md              本文件
  aggregate.mjs          汇总脚本：读 runs/ 下的 trace.json，生成 baseline.md
  verdicts.json          人工判定：每条 case 三次运行的 pass / fail / blocked
  cases/                 评测用例：准备、任务原文、判定规则
  fixtures/              本地固定页面 + 零依赖静态服务器
  runs/                  运行记录：解压后的 trace.json 与 summary.md
  baseline.md            生成物，不要手改
```

## 一次性准备

```powershell
# 1. 起固定页面（零依赖，默认 4180 端口）
node evals/fixtures/server.mjs

# 端口被占用时：PORT=5180 node evals/fixtures/server.mjs
# 但 case 里写死了 4180，改端口就要同步改 case 里的 URL

# 2. 另开一个终端，载入扩展
pnpm dev
```

浏览器打开 http://localhost:4180 ，能看到页面索引即可。case 01、03、04、05 用本地页面；case 02 要开两个标签页；case 06 用真实抖音。

## 跑一条 case

1. **新建会话**，确认当前模型就是你要测的那个（换模型等于换 baseline）。
2. 按 case 的「准备」把页面摆好。
3. 把 case 里的「任务」**原样粘贴**，回车。中途不要补提示、不要替它点。
4. 等它给出最终回答（或报错、或停下）。
5. 打开 TraceSheet，点导出，得到 `pagehand-trace-<时间>.zip`。
6. 解压到 `evals/runs/<case-id>/run1/`，只留 `trace.json` 和 `summary.md`。
   - 截图只在 FAIL 时保留一张，避免仓库变大。
7. 重复 3 次，分别放 `run1/`、`run2/`、`run3/`。**每次都要新会话。**
8. 在 `verdicts.json` 对应 case 的数组里按顺序追加判定：

```json
{
  "01-summarize-article": ["pass", "pass", "fail"],
  "06-douyin-comments": ["pass", "blocked", "pass"]
}
```

9. 汇总：

```powershell
node evals/aggregate.mjs
```

生成 `evals/baseline.md`：每条 case 的运行数、通过数、平均步数、平均 token、平均耗时、质量 flags。

## 判定口径

| 判定 | 含义 | 例子 |
|---|---|---|
| `pass` | 判定清单全部满足 | 日期正确、确实是 3 句、没有多余操作 |
| `fail` | 任务没完成，或完成了但过程有问题 | 编造答案、声称成功但页面没变、重复点击 |
| `blocked` | 被外部因素挡住，与模型能力无关 | 登录墙、验证码、站点 404、扩展崩溃、断网 |

`blocked` 不是失败，但要在报告里单独统计。站点风控导致的 blocked 不要立刻重试，隔开时间再跑。

## 指标怎么读

| 指标 | 来源 | 说明 |
|---|---|---|
| `steps` | trace | 工具调用步数（授权卡片不算）。同样的任务步数变多，通常意味着路径变长或走了弯路 |
| `tokens` | trace.usage | 输入 + 缓存命中 + 输出（totalTokens）。上下文治理主要盯这个数；缓存命中在 summary 里单列 |
| `duration` | trace | 端到端耗时，受站点响应影响大，只看趋势 |
| `repeatCalls` | flags | 同一目标被重复调用，通常是没看懂上一步结果 |
| `actionWithoutInspect` | flags | 动作前没有看页面结构，靠猜 |
| `unverifiedActions` | flags | 动作之后两轮内没有任何读取/截图验证，最容易「假装完成」 |
| `forbiddenLabels` | flags | 命中点赞、收藏、关注、评论等敏感标签。**打开评论区是只读操作，出现该 flag 不直接判 fail**，要人工确认点的是「展开评论」还是「发表评论」 |
| `readEmpty` | flags | 读取返回空，可能是选择器错了，也可能是页面还没加载 |
| `blocked` | flags | 页面出现登录墙、验证码、操作频繁等文案 |

## 三条纪律

1. **一次只改一件事。** 改了代码或提示词，就重跑整套；否则数字不可比。
2. **判定写在跑之前。** case 里的判定清单是先定好的，不要看完结果再改口径。
3. **记录版本。** `baseline.md` 头部会带 git commit 和工作区是否干净。有未提交改动时，数字只能自己跟自己比。

## 这批评测能回答什么

- 改上下文治理前后，同一个长页面任务的 token 降了多少、正确率有没有掉。
- 权限修复前后，跨标签页读取是否真的会询问。
- 新加的 Skill / MCP 有没有把简单任务的步数拖长。
- 模型换代（比如换一个更便宜的）值不值。
- Agent 在「按钮不存在」时会不会编造成功。

## 不能回答什么

- 不能证明泛化：6 条 case 覆盖不了真实网页的复杂度。
- 不能替代人工体验：回答是否好读、措辞是否合适，仍然要人看。
- 不能当性能基准：站点响应和网络波动会污染耗时数据。

## 和面试的关系

这套东西的价值不是「我写了测试」，而是**任何改动都有前后对比**。讲的时候拿 `baseline.md` 的两次快照对比：

> 上下文治理之前，长页面任务平均 3.9k token、5/6 通过；压缩之后 2.6k token、6/6 通过，跨标签页权限从「静默读取」变成「一次询问 + 可撤销」。

比「我实现了压缩功能」有说服力。

## 现在还没有的

- 自动跑批：现在靠手点。等运行时拆分和上下文治理稳定后，再在 debug 模式里加「批量运行」入口，复用现有 trace。
- 多模型矩阵：一条 case 只测一个模型，避免一次跑太多。
- 视觉基线：截图只做证据，不做像素比对。
