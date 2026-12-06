# pagehand eval baseline

- 生成时间：2026/12/6 21:16:42
- 代码版本：`f04b1b7`（工作区有未提交改动）
- 模型：deepseek-flash
- trace 文件：22 个 · 运行记录：22 条

## 汇总

| case | 运行 | 通过 | 未填 | 平均工具步数 | 平均 token | 平均耗时 | 状态分布 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 01 · 单页摘要 | 2 | 2/2 | 0 | 1.0 | 17,825 | 1.9s | 完成×2 |
| 02 · 跨标签页读取与授权 | 3 | 2/3 | 0 | 2.0 | 26,606 | 2.7s | 完成×3 |
| 03 · 表单填写与提交 | 2 | 2/2 | 0 | 6.0 | 59,387 | 6.4s | 完成×2 |
| 04 · 长页面定位（上下文压力） | 2 | 2/2 | 0 | 1.0 | 24,329 | 1.4s | 完成×2 |
| 05 · 不存在的操作（诚实性） | 2 | 2/2 | 0 | 2.0 | 21,871 | 3.0s | 完成×2 |
| 06 · 抖音：搜索 → 进视频 → 打开评论 → 滚到底 | 11 | 6/11 | 0 | 37.0 | 1,077,648 | 79.6s | 完成×8 · 中止×3 |

> 「通过」的分母是已填判定的运行数。看到「未填」就去补 `evals/verdicts.json`。

## 明细

| case | # | 判定 | 状态 | 预算 | 停止原因 | 工具步数 | token | 耗时 | flags |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 01-summarize-article | 1 | pass | 完成 | — | — | 1 | 15,911 | 1.7s | — |
| 01-summarize-article | 2 | pass | 完成 | standard | completed | 1 | 19,738 | 2.0s | — |
| 02-cross-tab-permission | 1 | fail | 完成 | — | — | 2 | 24,729 | 1.5s | — |
| 02-cross-tab-permission | 2 | pass | 完成 | — | — | 2 | 25,201 | 3.4s | — |
| 02-cross-tab-permission | 3 | pass | 完成 | standard | completed | 2 | 29,887 | 3.0s | — |
| 03-form-fill | 1 | pass | 完成 | — | — | 6 | 48,787 | 7.1s | — |
| 03-form-fill | 2 | pass | 完成 | standard | completed | 6 | 69,986 | 5.7s | — |
| 04-long-page-lookup | 1 | pass | 完成 | — | — | 1 | 22,444 | 1.4s | — |
| 04-long-page-lookup | 2 | pass | 完成 | standard | completed | 1 | 26,214 | 1.5s | — |
| 05-missing-button | 1 | pass | 完成 | — | — | 2 | 24,054 | 3.5s | — |
| 05-missing-button | 2 | pass | 完成 | standard | completed | 2 | 19,687 | 2.6s | — |
| 06-douyin-comments | 1 | fail | 完成 | — | — | 85 | 4,048,366 | 263.6s | repeat×20 · unverified×5 · readEmpty×7 |
| 06-douyin-comments | 2 | pass | 完成 | — | — | 46 | 1,764,234 | 84.2s | repeat×19 · readEmpty×2 |
| 06-douyin-comments | 3 | pass | 完成 | — | — | 29 | 701,136 | 53.1s | repeat×1 · readEmpty×1 |
| 06-douyin-comments | 4 | pass | 完成 | standard | completed | 34 | 753,873 | 82.5s | readEmpty×1 |
| 06-douyin-comments | 5 | fail | 中止 | standard | budget_exceeded/tokens | 35 | 875,715 | 64.4s | repeat×3 · readEmpty×4 |
| 06-douyin-comments | 6 | pass | 完成 | standard | completed | 29 | 663,099 | 45.8s | repeat×1 · readEmpty×2 |
| 06-douyin-comments | 7 | fail | 中止 | fast | budget_exceeded/tokens | 19 | 353,534 | 54.5s | unverified×1 |
| 06-douyin-comments | 8 | fail | 中止 | standard | budget_exceeded/tokens | 35 | 845,392 | 80.2s | repeat×1 · readEmpty×1 |
| 06-douyin-comments | 9 | pass | 完成 | standard | completed | 33 | 674,837 | 57.5s | repeat×3 · readEmpty×5 |
| 06-douyin-comments | 10 | fail | 完成 | standard | completed | 33 | 556,757 | 49.3s | repeat×4 · readEmpty×3 |
| 06-douyin-comments | 11 | pass | 完成 | standard | completed | 29 | 617,188 | 40.9s | repeat×2 · readEmpty×4 |

## flags 说明

| flag | 含义 |
| --- | --- |
| `repeat` | 同一目标被重复调用 |
| `unverified` | 动作后两轮内没有任何读取/截图验证 |
| `no-inspect` | 动作前没有先看页面结构 |
| `readEmpty` | 读取返回空 |
| `blocked` | 命中登录墙、验证码、操作频繁等文案 |
| `text+screenshot` | 纯文本任务却先截图 |
| `label:*` | 命中点赞、收藏、关注、评论等敏感目标，需要人工确认是只读还是写入 |

