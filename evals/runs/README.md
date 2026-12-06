# runs

放每次运行导出的 trace。目录结构决定 `aggregate.mjs` 怎么归类：

```
runs/
  01-summarize-article/
    run1/
      trace.json
      summary.md
    run2/
    run3/
  06-douyin-comments/
    run1/
```

规则：

- **一级目录名 = case id**，必须和 `cases/` 下的文件名一致，否则 `verdicts.json` 对不上。
- 每次运行一个 `runN/`，按路径排序对应 `verdicts.json` 数组的顺序。
- 只留 `trace.json` 和 `summary.md`。截图只在 FAIL 时留一张，且改小。
- 提交前脱敏：`list_tabs` 返回的真实标签页标题和 URL 已替换为 fixture 数据，执行步骤、步数和 token 保持原样。
- 不要提交 zip（`.gitignore` 已忽略 `*.zip`）。
- 一次会话跑了多次任务时，一个 `trace.json` 里会有多条 run，脚本会全部计入；但评测要求独立会话，别图省事。
