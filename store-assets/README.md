# 应用商店素材

Chrome 应用商店后台三项图片都按官方尺寸导出，24 位 PNG、无透明层。

| 文件 | 尺寸 | 后台位置 | 上传顺序 |
| --- | --- | --- | --- |
| `screenshots/01-read-and-summarize.png` | 1280 × 800 | 屏幕截图 | 1 |
| `screenshots/02-form-confirm.png` | 1280 × 800 | 屏幕截图 | 2 |
| `screenshots/03-home.png` | 1280 × 800 | 屏幕截图 | 3 |
| `screenshots/04-privacy.png` | 1280 × 800 | 屏幕截图 | 4 |
| `promo/tile.png` | 440 × 280 | 小型宣传图块 | 单独上传 |
| `promo/marquee.png` | 1400 × 560 | 最大型宣传图块（可选） | 单独上传 |

## 画面内容

1. **读页面并总结**：左边是「定价方案 v3」页面，右边是侧边栏跑完 4 步、给出 5 条要点和一句判断。
2. **填表前确认**：左边是职位申请表，右边是提问卡片问「用哪个邮箱提交」，提交动作还没发生。
3. **空状态**：左边是产品日志文章，右边是带照片的首屏、常用词和输入框。
4. **隐私默认**：左边是三条静态说明，右边是设置 →「隐私与安全」，站点授权可逐条撤销。

截图与宣传图里的网页（Harbor）、价格、表单内容都是示意数据，不是真实客户或真实站点。

## 怎么改、怎么重新导出

`source/` 是可以重新生成这些图的源文件：

- `source/shot-*.html` 是每张截图的合成页：左边网页自己写，右边 iframe 加载 `pagehand-redesign/v3` 的原型（`?clean=1&scene=…`）。
- `source/v3/` 是导出时用的原型快照，只多了 `shot.css`（把 420 × 880 的面板固定成 420 × 800、去掉圆角阴影）和 `app.js` 里一处 `?sec=` 参数（直接打开设置里的某个分区）。
- `source/tile.html`、`source/marquee.html` 是两张宣传图。

重新导出：

```powershell
cd D:\code\pagehand\store-assets\source
node server.js                                        # 起在 http://127.0.0.1:4321
& "C:\Program Files\Google\Chrome\Application\chrome.exe" `
  --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=2 `
  --window-size=1280,800 --virtual-time-budget=15000 `
  --screenshot=raw.png "http://127.0.0.1:4321/shot-task.html"
```

`raw.png` 是 2560 × 1600 的 2 倍图，需要等比缩到 1280 × 800 再交给商店；直接用 2 倍图会被后台判为尺寸不合规。宣传图同理（`--window-size=440,280` 与 `1400,560`）。
