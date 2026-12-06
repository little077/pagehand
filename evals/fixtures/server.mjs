#!/usr/bin/env node
// 零依赖静态服务器：给 eval 提供稳定、可复现的本地页面。
// 用法：node evals/fixtures/server.mjs  （PORT=4180 可覆盖；case 里的 URL 写死了 4180）
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const root = import.meta.dirname;
const port = Number(process.env.PORT ?? 4180);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const HEAD = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{{TITLE}}</title>
<style>
  body { max-width: 720px; margin: 40px auto; padding: 0 20px;
    font: 16px/1.8 -apple-system, "Segoe UI", "PingFang SC", sans-serif; color: #222; }
  h1 { font-size: 28px; line-height: 1.4; }
  h2 { font-size: 19px; margin-top: 34px; }
  .meta { color: #777; font-size: 14px; }
  .toc a { display: block; padding: 6px 0; }
</style>
</head>
<body>`;

const FOOT = '</body>\n</html>';

const INDEX_BODY = `<h1>pagehand eval fixtures</h1>
<p class="meta">本地固定页面，用于任务级评测。改了这些页面等于改了 baseline，先跑一遍再改。</p>
<div class="toc">
  <a href="/article.html">01 · 单页摘要（文章页）</a>
  <a href="/tabs-a.html">02 · 跨标签页读取（A：工作台）</a>
  <a href="/tabs-b.html">02 · 跨标签页读取（B：内部报表）</a>
  <a href="/form.html">03 · 表单填写与提交</a>
  <a href="/long-page.html">04 · 长页面定位（约 1.2 万字）</a>
  <a href="/cart.html">05 · 不存在的操作（结算按钮禁用）</a>
  <a href="/list.html">07 · 列表采集（评论 / 搜索结果 / 表格）</a>
</div>
<p>06 用真实站点（抖音），不走本地页面，见 <code>evals/cases/06-douyin-comments.md</code>。</p>`;

const SECTIONS = [
  ['第一节', '为什么需要评测'],
  ['第二节', '任务从哪里来'],
  ['第三节', '页面样本怎么选'],
  ['第四节', '指标不是越多越好'],
  ['第五节', '把成功率拆开看'],
  ['第六节', '步数与路径长度'],
  ['第七节', 'token 与上下文'],
  ['第八节', '人工介入怎么记'],
  ['第九节', '失败分类'],
  ['第十节', '重复运行与方差'],
  ['第十一节', '基线的意义'],
  ['第十二节', '转化漏斗'],
  ['第十三节', '长尾页面的处理'],
  ['第十四节', '懒加载与滚动终止'],
  ['第十五节', '权限与确认'],
  ['第十六节', '错误恢复'],
  ['第十七节', '结果可复核'],
  ['第十八节', '成本控制'],
  ['第十九节', '回归门禁'],
  ['第二十节', '下一步'],
];

const FILLER = [
  '做评测最怕的是指标很好看但和真实体验无关。与其堆十几个数字，不如先想清楚一个问题：这次改动想让用户少做什么。如果答不上来，指标再全也只是装饰。',
  '页面样本要尽量覆盖不同的交互形态：纯阅读、表单、列表滚动、需要确认的高风险动作。每类留一条就够，多了维护不动，最后一定荒废。',
  '失败要分类，不要只记一个红叉。是没找到目标、找到了点不动、点了没反应、还是反应了但读错了结果，这四种对应的修复完全不一样。',
  '同一条任务跑三次，得到的往往不是一个稳定值。把三次的结果都留下，比只留一次通过更有信息量，也更能暴露偶发的竞态。',
  '上下文是浏览器 Agent 最容易被忽视的成本。一次长页面读取就能塞进上万字，后面每一步都在为它付钱，而且模型还会因为噪声变笨。',
  '可复核的意思是：任何一步都能回答「当时页面上是什么、我点了什么、点完变成了什么」。做不到这一点，成功也只是碰巧。',
];

function escapeHtml(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function longPage() {
  const parts = [
    HEAD.replace('{{TITLE}}', '长页面：评测手册（20 节）'),
    '<h1>评测手册</h1>',
    '<p class="meta">一份用来压上下文的长文档，共 20 节，约 1.2 万字。页码和章节都可以用浏览器的查找功能定位。</p>',
  ];
  SECTIONS.forEach(([number, title], index) => {
    parts.push(`<h2>${number} · ${escapeHtml(title)}</h2>`);
    for (let line = 0; line < 9; line += 1) {
      parts.push(`<p>${FILLER[(index + line) % FILLER.length]}</p>`);
    }
    if (index === 11) {
      parts.push(
        '<p>本季度注册到付费的转化率是 3.7%，比上季度高了 0.4 个百分点。提升主要来自注册后的引导流程，而不是投放。这一节只关心漏斗，不讨论渠道。</p>',
      );
    }
  });
  parts.push(FOOT);
  return parts.join('\n');
}

function listPage() {
  const comments = [];
  for (let i = 1; i <= 120; i += 1) {
    const text = i % 17 === 0 ? '这条评论重复出现，用来验证去重。' : `第 ${i} 条评论：这个视频把 Agent 的循环讲清楚了。`;
    comments.push(
      `<article class="comment" data-id="c${i}">
        <span class="author">用户${i}</span>
        <p class="content">${text}</p>
        <span class="likes">${(i * 7) % 50}</span>
      </article>`,
    );
  }

  const results = [];
  for (let i = 1; i <= 20; i += 1) {
    results.push(
      `<a class="result" href="/post/${i}">
        <h2 class="title">搜索结果 ${i}：Agent 入门</h2>
        <span class="source">来源 ${i}</span>
      </a>`,
    );
  }

  const rows = [];
  for (let i = 1; i <= 30; i += 1) {
    rows.push(
      `<tr class="row"><td class="name">商品 ${i}</td><td class="price">¥${i * 3}</td></tr>`,
    );
  }

  return [
    HEAD.replace('{{TITLE}}', '列表采集样本'),
    '<h1>列表采集样本</h1>',
    '<p class="meta">120 条评论、20 条搜索结果、30 行表格；底部有“没有更多评论”。',
    '这个页面用来验证 collect 的计数、字段、去重和 limit，不需要登录。</p>',
    '<style>',
    '.comment,.result,.row { border-bottom: 1px solid #eee; padding: 8px 0; }',
    '.author,.likes,.source,.price { color: #777; font-size: 13px; margin-right: 8px; }',
    '.result { display: block; color: inherit; text-decoration: none; }',
    '.title { font-size: 17px; margin: 4px 0; }',
    '</style>',
    '<h2>评论</h2>',
    '<section class="comments">',
    ...comments,
    '</section>',
    '<button id="load-more" type="button">加载更多</button>',
    '<p class="end">没有更多评论</p>',
    '<h2>搜索结果</h2>',
    '<section class="results">',
    ...results,
    '</section>',
    '<h2>表格</h2>',
    '<table><tbody>',
    ...rows,
    '</tbody></table>',
    FOOT,
  ].join('\n');
}

const GENERATED = {
  '/': () => HEAD.replace('{{TITLE}}', 'pagehand eval fixtures') + INDEX_BODY + FOOT,
  '/index.html': () => HEAD.replace('{{TITLE}}', 'pagehand eval fixtures') + INDEX_BODY + FOOT,
  '/long-page.html': longPage,
  '/list.html': listPage,
};

async function readStatic(pathname) {
  const target = path.resolve(root, `.${pathname}`);
  if (!target.startsWith(root + path.sep)) return null;
  try {
    return await readFile(target);
  } catch {
    return null;
  }
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const pathname = decodeURIComponent(url.pathname);

  const generated = GENERATED[pathname];
  if (generated) {
    response.writeHead(200, { 'content-type': TYPES['.html'] });
    response.end(generated());
    return;
  }

  const body = await readStatic(pathname);
  if (!body) {
    response.writeHead(404, { 'content-type': TYPES['.html'] });
    response.end(`${HEAD.replace('{{TITLE}}', '404')}<h1>404</h1><p>没有这个页面：${escapeHtml(pathname)}</p>${FOOT}`);
    return;
  }

  const type = TYPES[path.extname(pathname)] ?? 'application/octet-stream';
  response.writeHead(200, { 'content-type': type });
  response.end(body);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`eval fixtures: http://localhost:${port}`);
  console.log('保持这个终端开着；Ctrl+C 结束。');
});
