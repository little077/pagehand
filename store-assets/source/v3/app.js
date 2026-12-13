// ───────────────────────── 基础工具 ─────────────────────────
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const esc = (value) =>
  String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

const panel = $('#panel');
const composer = $('#composer');
const input = $('#composerInput');
const sendBtn = $('#sendBtn');
const captureBtn = $('#captureBtn');
const pageChip = $('#pageChip');
const pageChipText = $('#pageChipText');
const modelBadge = $('#modelBadge');
const modelBadgeText = $('#modelBadgeText');
const composerHint = $('#composerHint');
const ctxEl = $('#ctx');
const ctxMeter = $('#ctxMeter');
const ctxCard = $('#ctxCard');
const ctxSpark = $('#ctxSpark');
const ctxValue = $('#ctxValue');
const ctxCardPct = $('#ctxCardPct');
const ctxCardFill = $('#ctxCardFill');
const ctxCardDesc = $('#ctxCardDesc');
const ctxUsed = $('#ctxUsed');
const ctxCap = $('#ctxCap');
const ctxAction = $('#ctxAction');
const ctxActionText = $('#ctxActionText');
const ctxNote = $('#ctxNote');
const attachmentsEl = $('#attachments');
const configCard = $('#configCard');
const homeFoot = $('.home-foot');
const thread = $('#thread');
const taskLayer = $('#taskLayer');
const taskTitle = $('#taskTitle');
const taskMeta = $('#taskMeta');
const taskDot = $('#taskDot');
const offlineBanner = $('#offlineBanner');
const pendingLayer = $('#pendingLayer');
const toastEl = $('#toast');
const toastText = $('#toastText');
const scrollLatest = $('#scrollLatest');
const sessionsSheet = $('#sessionsSheet');
const sessionsBody = $('#sessionsBody');
const traceSheet = $('#traceSheet');
const traceBody = $('#traceBody');
const settingsPage = $('#settingsPage');
const settingsMain = $('#settingsMain');
const settingsNav = $('#settingsNav');
const settingsNotice = $('#settingsNotice');
const confirmBackdrop = $('#confirmBackdrop');
const confirmTitle = $('#confirmTitle');
const confirmText = $('#confirmText');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ───────────────────────── 状态 ─────────────────────────
const state = {
  view: 'home',
  configured: true,
  supportsImages: true,
  busy: false,
  capturing: false,
  attachments: [],
  composerError: null,
  runSeq: 0,
  abort: false,
  pending: null,
  currentId: 's1',
  currentTitle: '定价方案 v3：三处涨价',
  context: { ratio: 0.45, cap: 200000, busy: false, seq: 0 },
  sessions: [
    { id: 's1', title: '定价方案 v3：三处涨价', updated: '刚刚', count: 6, source: 'fromPrompt', kind: 'summary' },
    { id: 's2', title: '两个页面的退改签规则', updated: '昨天', count: 8, source: 'user', kind: 'compare' },
    { id: 's3', title: '把招聘页的信息整理成表', updated: '12 月 3 日', count: 4, source: 'ai', kind: 'fill' },
  ],
  grants: [{ origin: 'https://mail.example.com', toolName: 'read_tab' }],
  startup: 'resume',
  settingsSection: 'general',
  editingSession: null,
  renameDraft: '',
  confirmDelete: null,
  lastRun: null,
  offline: false,
  model: {
    preset: 'dashscope',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    modelId: 'qwen3-vl-plus',
    apiKey: 'sk-demo-pagehand-2026',
    supportsImages: true,
  },
  models: [],
  modelsFetched: false,
  modelError: null,
};

const TOOL_LABELS = {
  read_tab: '读取标签页',
  interact: '页面操作',
  tab: '标签页操作',
  screenshot: '截图',
  pdf: '读取 PDF',
};

// ───────────────────────── 演示数据 ─────────────────────────
const RUNS = {
  summary: {
    prompt: '读取当前页面，用 5 条要点总结主要内容，最后用一句话给出你的总体判断。',
    steps: [
      { label: '读取当前页面', summary: '定价方案 v3 · 12.4k 字', ms: 850, duration: '1.2s', args: { tab: 'current', format: 'readable' }, result: { title: '定价方案 v3', chars: 12400, headings: 3 } },
      { label: '提取正文与小标题', summary: '3 个一级标题 · 18 个段落', ms: 550, duration: '0.4s', args: { headingLevels: [1, 2] }, result: { headings: ['套餐调整', '价格变化', '迁移规则'], paragraphs: 18 } },
      { label: '对照上一版差异', summary: '上一版：定价方案 v2', ms: 950, duration: '3.1s', args: { compareWith: '定价方案 v2' }, result: { changed: 3, added: 1, removed: 1 } },
      { label: '生成摘要', summary: '5 条要点', ms: 1050, duration: '7.3s', args: { points: 5, verdict: true }, result: { points: 5, verdict: '涨价，目标客户在上移' } },
    ],
    answer: {
      title: '这一页在讲什么',
      lede: '一份对外发布的定价调整说明，主体是三处价格变化和一段迁移规则。',
      points: [
        '套餐从三档并成两档，原来的「团队版」被并入「商业版」，起售价从 99 涨到 129。',
        '年付折扣从 8 折收紧到 85 折，等于所有年付客户续费时都会涨价。',
        '企业版新增 SSO 和审计日志，把安全能力变成了涨价理由。',
        '免费版额度从每月 500 次降到 200 次，把轻度用户往付费推。',
        '老客户有 30 天迁移窗口，可按原价续费一次，之后按新价。',
      ],
      verdict: '这是一次明确的涨价，但把企业能力前置，说明目标客户在往上游走。',
    },
  },
  outline: {
    prompt: '读取当前页面，把标题层级整理成大纲，并指出信息最密集的部分。',
    steps: [
      { label: '读取当前页面', summary: '定价方案 v3 · 12.4k 字', ms: 800, duration: '1.1s', args: { tab: 'current' }, result: { title: '定价方案 v3', chars: 12400 } },
      { label: '提取标题层级', summary: '1 个 H1 · 3 个 H2 · 7 个 H3', ms: 650, duration: '0.6s', args: { levels: [1, 2, 3] }, result: { h1: 1, h2: 3, h3: 7 } },
      { label: '定位信息最密集的段落', summary: '第 2 节：价格变化', ms: 850, duration: '1.8s', args: { metric: 'entity-density' }, result: { section: '价格变化', entities: 14 } },
    ],
    answer: {
      title: '页面结构',
      lede: '一句话：这是一份「改动说明」，不是完整价目表。读第 2 节就能拿到大部分结论。',
      outline: [
        ['H1', '定价方案 v3'],
        ['2.1', '套餐调整：三档并两档，团队版并入商业版'],
        ['2.2', '价格变化：起售价、年付折扣、免费额度'],
        ['2.3', '迁移规则：30 天窗口与原价续费'],
      ],
      verdict: '信息最密集的是第 2 节；第 3 节只有一条时间规则，可以最后看。',
    },
  },
  compare: {
    prompt: '列出我当前窗口打开的网页标签页，挑两个主题相近的页面读取正文，对比它们的核心结论。',
    steps: [
      { label: '列出当前窗口的标签页', summary: '5 个标签页 · 2 个主题相近', ms: 650, duration: '0.3s', args: { window: 'current' }, result: { tabs: 5, candidates: ['example.com/pricing', 'example.com/changelog'] } },
      { label: '读取另一个标签页', summary: '等待你的授权', ms: 300, duration: '—', permission: { origin: 'https://example.com', toolName: 'read_tab', reason: '读取「example.com」的标签页内容。' }, args: { tab: 'example.com/pricing' }, result: { granted: true } },
      { label: '对比两页的核心结论', summary: '2 个页面 · 3 处差异', ms: 900, duration: '2.4s', args: { pages: 2, compare: 'conclusion' }, result: { differences: 3 } },
    ],
    answer: {
      title: '两个页面的结论并不一致',
      lede: '定价页说「企业能力前置」，更新日志说「本次只调整计费口径」。前者是市场叙事，后者是工程口径。',
      points: [
        '定价页：把 SSO、审计日志放进商业版，强调能力升级。',
        '更新日志：只提到计费单位从「次数」改成「席位」，没有提涨价。',
        '两页都回避了同一个问题：老客户续费时的实际涨幅。',
      ],
      verdict: '对外看定价页，对内看更新日志；真正要判断涨幅，得自己按席位算一遍。',
    },
    notes: ['先看看你打开了哪些标签页，再决定读哪两个。'],
  },
  fill: {
    prompt: '把这一页的表单按我的信息填好，提交前先问我。',
    steps: [
      { label: '读取表单结构', summary: '4 个字段 · 1 个提交按钮', ms: 650, duration: '0.8s', args: { tab: 'current' }, result: { fields: ['name', 'email', 'portfolio', 'message'], submit: true } },
      { label: '检查敏感字段', summary: '跳过密码与支付字段', ms: 500, duration: '0.3s', args: { policy: 'skip-sensitive' }, result: { skipped: 0 } },
      {
        label: '填写表单',
        summary: '等待你的回答',
        ms: 250,
        duration: '—',
        ask: {
          questions: [
            {
              id: 'email',
              question: '用哪个邮箱提交？',
              message: '页面要求留下联系方式，提交前需要你确认。',
              options: [
                { label: 'hi@pagehand.app', description: '上次用过的地址', recommended: true },
                { label: '工作邮箱', description: 'hello@studio.design' },
                { label: '不提交，只填好', description: '保留草稿，不点提交' },
              ],
            },
            {
              id: 'notify',
              question: '完成后要提醒你吗？',
              multiple: true,
              options: [
                { label: '在这里告诉我', description: '侧边栏弹一条提示' },
                { label: '不用提醒', description: '填完就好' },
              ],
            },
          ],
        },
        args: { fields: ['name', 'email', 'portfolio', 'message'] },
        result: { filled: 4 },
      },
      { label: '提交表单', summary: '等待你的授权', ms: 250, duration: '—', permission: { origin: 'https://jobs.example.com', toolName: 'interact', reason: '提交这份表单，提交后无法撤销。' }, args: { action: 'submit' }, result: { submitted: true } },
    ],
    answer: {
      title: '表单已经填好',
      lede: '姓名、邮箱、作品集和留言都已填入；提交按钮已经停在你确认的那一步。',
      points: ['邮箱使用 hi@pagehand.app，来自上一次提交记录。', '作品集链接保持原样，没有改写。', '提交动作已按你的选择执行，页面仍停留在表单页。'],
      verdict: '如果还要改，直接在这条消息下面说，我不会重新点提交。',
    },
  },
};

// ───────────────────────── 输入框 ─────────────────────────
function hasContent() {
  return input.value.trim().length > 0 || state.attachments.length > 0;
}

function composerBusy() {
  return state.busy && !state.pending;
}

function currentPageLabel() {
  const entry = state.sessions.find((item) => item.id === state.currentId);
  if (entry?.kind === 'compare') return '2 个页面 · 退改签';
  if (entry?.kind === 'fill') return '招聘页 · 表单';
  return '当前页 · 定价方案 v3';
}

function fitComposerHint() {
  if (state.composerError) {
    composerHint.textContent = state.composerError;
    composerHint.classList.add('error');
    return;
  }
  composerHint.classList.remove('error');
  if (!state.configured) {
    composerHint.innerHTML = '<button type="button" class="hint-link" data-open-model="1">配置模型</button> 后即可发送';
    return;
  }
  if (composerBusy()) {
    composerHint.textContent = '正在生成，可点击右侧停止…';
    return;
  }
  if (state.capturing) {
    composerHint.textContent = '截屏：在页面上拖动选择区域，Esc 取消';
    return;
  }
  if (state.pending) {
    composerHint.textContent = '回答上方卡片，或直接发一条新消息';
    return;
  }
  const count = state.attachments.length;
  composerHint.textContent = 'Enter 发送 · Shift + Enter 换行' + (count > 0 ? ` · ${count}/4 张图片` : '');
}

function renderComposer() {
  const busy = composerBusy();
  input.placeholder = !state.configured
    ? '先在设置里填入模型 API Key…'
    : busy
      ? '正在生成…'
      : state.view === 'home'
        ? '读这一页，或者直接让它动手。'
        : '继续追问，或者让它去改这一页…';
  input.readOnly = busy || state.capturing;

  modelBadgeText.textContent = state.supportsImages ? '视觉模型' : '纯文本模型';
  modelBadge.classList.toggle('text', !state.supportsImages);

  if (state.capturing) {
    pageChip.classList.add('capture');
    pageChipText.textContent = '正在等你在页面上框选区域 · Esc 取消';
  } else {
    pageChip.classList.remove('capture');
    pageChipText.textContent = currentPageLabel();
  }

  composer.classList.toggle('capturing', state.capturing);
  captureBtn.disabled = !state.supportsImages || busy || state.capturing;

  const canSend = busy || hasContent();
  sendBtn.disabled = !canSend;
  sendBtn.classList.toggle('stop', busy);
  sendBtn.title = busy ? '停止' : '发送';
  sendBtn.setAttribute('aria-label', busy ? '停止' : '发送');

  const iconEl = $('#sendIcon');
  if (iconEl) {
    iconEl.outerHTML = busy
      ? '<svg id="sendIcon" width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>'
      : '<svg id="sendIcon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
  }

  fitComposerHint();
  configCard.classList.toggle('show', !state.configured);
}

function renderAttachments() {
  attachmentsEl.classList.toggle('has', state.attachments.length > 0);
  attachmentsEl.innerHTML = state.attachments
    .map(
      (item, index) => `
        <span class="attachment">
          <img src="${item.src}" alt="附件 ${index + 1}" />
          <button type="button" data-remove-attachment="${index}" aria-label="移除附件 ${index + 1}">
            <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>
          </button>
        </span>`,
    )
    .join('');
}

function addAttachment() {
  if (!state.supportsImages) {
    state.composerError = '当前模型不支持图片输入，请先在设置里切换到视觉模型。';
    renderComposer();
    return;
  }
  if (state.attachments.length >= 4) {
    state.composerError = '每条消息最多 4 张图片。';
    renderComposer();
    return;
  }
  state.attachments.push({ src: '../assets/hero.jpg', mimeType: 'image/jpeg' });
  state.composerError = null;
  renderAttachments();
  renderComposer();
}

function removeAttachment(index) {
  state.attachments.splice(index, 1);
  renderAttachments();
  renderComposer();
}

function clearComposer() {
  input.value = '';
  state.attachments = [];
  state.composerError = null;
  renderAttachments();
  renderComposer();
}

function fillPrompt(text) {
  input.value = text;
  state.composerError = null;
  renderComposer();
  input.focus({ preventScroll: true });
  composer.animate(
    [{ transform: 'translateY(0)' }, { transform: 'translateY(-2px)' }, { transform: 'translateY(0)' }],
    { duration: 220, easing: 'ease-out' },
  );
}

// ───────────────────────── 上下文占用 ─────────────────────────
let ctxTween = 0;
let ctxOpenTimer = 0;
let ctxCloseTimer = 0;

const formatTokens = (value) =>
  value >= 1000 ? `${Math.round(value / 1000)}k` : `${Math.round(value)}`;

function renderContext(ratio = state.context.ratio) {
  state.context.ratio = ratio;
  const pct = Math.round(ratio * 100);
  const used = Math.round(state.context.cap * ratio);
  ctxEl.dataset.level = pct >= 80 ? 'high' : 'ok';
  ctxSpark.style.width = `${pct}%`;
  ctxValue.textContent = pct;
  ctxCardPct.textContent = `${pct}%`;
  ctxCardFill.style.width = `${pct}%`;
  ctxUsed.textContent = formatTokens(used);
  ctxCap.textContent = `上限 ${formatTokens(state.context.cap)}`;
  ctxCardDesc.textContent =
    pct >= 80
      ? '已经接近上限。现在压缩会把早期消息换成摘要，避免下一轮被截断。'
      : '展示这一轮任务的上下文占用。超过 80% 会提示压缩，早期消息会换成摘要。';
}

function animateContext(from, to, ms = 620) {
  const id = ++ctxTween;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    renderContext(to);
    return;
  }
  const start = performance.now();
  const step = (now) => {
    if (id !== ctxTween) return;
    const t = Math.min(1, (now - start) / ms);
    const eased = 1 - (1 - t) ** 3;
    renderContext(from + (to - from) * eased);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  window.setTimeout(() => {
    if (id === ctxTween) renderContext(to);
  }, ms + 80);
}

function openContextCard(delay = 80) {
  window.clearTimeout(ctxCloseTimer);
  window.clearTimeout(ctxOpenTimer);
  ctxOpenTimer = window.setTimeout(() => {
    ctxEl.classList.add('open');
    ctxMeter.setAttribute('aria-expanded', 'true');
  }, delay);
}

function closeContextCard(delay = 160) {
  window.clearTimeout(ctxOpenTimer);
  window.clearTimeout(ctxCloseTimer);
  ctxCloseTimer = window.setTimeout(() => {
    ctxEl.classList.remove('open');
    ctxMeter.setAttribute('aria-expanded', 'false');
  }, delay);
}

function inContextZone(x, y) {
  const meter = ctxMeter.getBoundingClientRect();
  const card = ctxCard.getBoundingClientRect();
  const pad = 14;
  const inMeter =
    x >= meter.left - pad && x <= meter.right + pad && y >= meter.top - pad && y <= meter.bottom + pad;
  const inCard =
    x >= card.left - pad && x <= card.right + pad && y >= card.top - pad && y <= card.bottom + pad;
  if (inMeter || inCard) return true;
  const left = Math.min(meter.left, card.right - 110) - pad;
  return x >= left && x <= card.right + pad && y >= card.bottom && y <= meter.top;
}

ctxMeter.addEventListener('pointerenter', () => openContextCard());
ctxMeter.addEventListener('pointerleave', () => closeContextCard(160));
ctxMeter.addEventListener('focus', () => openContextCard(0));
ctxCard.addEventListener('pointerenter', () => window.clearTimeout(ctxCloseTimer));
ctxCard.addEventListener('pointerleave', () => closeContextCard(160));
ctxEl.addEventListener('focusout', (event) => {
  if (!ctxEl.contains(event.relatedTarget)) closeContextCard(120);
});
composer.addEventListener('pointerdown', (event) => {
  if (!ctxEl.contains(event.target)) closeContextCard(0);
});
document.addEventListener('pointermove', (event) => {
  if (!ctxEl.classList.contains('open')) return;
  if (inContextZone(event.clientX, event.clientY)) window.clearTimeout(ctxCloseTimer);
  else closeContextCard(120);
});

ctxAction.addEventListener('click', async () => {
  if (state.context.busy) return;
  const seq = ++state.context.seq;
  const before = state.context.ratio;
  state.context.busy = true;
  ctxAction.disabled = true;
  ctxAction.classList.add('busy');
  ctxActionText.textContent = '正在压缩…';
  await sleep(900);
  if (seq !== state.context.seq) return;
  const after = 0.24;
  state.context.busy = false;
  ctxAction.classList.remove('busy');
  ctxAction.classList.add('done');
  ctxActionText.textContent = '已压缩';
  ctxNote.textContent = `已释放 ${formatTokens((before - after) * state.context.cap)} tokens · 保留最近 6 条消息`;
  animateContext(before, after);
  await sleep(2400);
  if (seq !== state.context.seq) return;
  ctxAction.classList.remove('done');
  ctxAction.disabled = false;
  ctxActionText.textContent = '压缩上下文';
  renderContext(state.context.ratio);
});

function resetContext(ratio = 0.45) {
  ctxTween += 1;
  state.context.seq += 1;
  state.context.busy = false;
  ctxAction.classList.remove('busy', 'done');
  ctxAction.disabled = false;
  ctxActionText.textContent = '压缩上下文';
  ctxNote.textContent = '压缩后保留最近 6 条消息和当前页快照';
  closeContextCard(0);
  renderContext(ratio);
}

// ───────────────────────── 两态切换（FLIP） ─────────────────────────
function switchState(next, animate = true) {
  if (state.view === next) {
    panel.dataset.state = next;
    return;
  }
  const first = composer.getBoundingClientRect();
  state.view = next;
  panel.dataset.state = next;
  const last = composer.getBoundingClientRect();
  const dy = first.top - last.top;

  if (animate && Math.abs(dy) > 1 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    composer.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0px)' }], {
      duration: 520,
      easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
    });
  }

  if (next === 'task') {
    window.setTimeout(() => input.focus({ preventScroll: true }), 40);
  }
  renderComposer();
}

function updateTaskHeader(mode, count, total) {
  taskTitle.textContent = state.currentTitle || '新任务';
  taskDot.className = mode === 'running' ? 'running' : '';
  if (mode === 'running') {
    taskMeta.textContent = total ? `已连接 · 正在执行 ${count} / ${total}` : '已连接 · 正在执行';
  } else if (mode === 'done') {
    taskMeta.textContent = `已连接 · 已完成${total ? ` · ${total} 步` : ''}`;
  } else if (mode === 'stopped') {
    taskMeta.textContent = '已连接 · 已停止';
  } else if (mode === 'waiting') {
    taskMeta.textContent = '已连接 · 等待你的确认';
  } else {
    taskMeta.textContent = '已连接';
  }
}

// ───────────────────────── 会话渲染 ─────────────────────────
function scrollToBottom(smooth = false) {
  thread.scrollTo({ top: thread.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
}

function nearBottom() {
  return thread.scrollHeight - thread.scrollTop - thread.clientHeight < 48;
}

function updateScrollButton() {
  scrollLatest.classList.toggle('show', !nearBottom() && thread.scrollHeight > thread.clientHeight + 20);
}

thread.addEventListener('scroll', updateScrollButton);
scrollLatest.addEventListener('click', () => {
  scrollToBottom(true);
  input.focus({ preventScroll: true });
});

function addUserMessage(text, images = [], pageLabel = '定价方案 v3 · 12.4k 字') {
  const el = document.createElement('div');
  el.className = 'msg-user';
  el.innerHTML = `
    ${images.length ? `<div class="user-attach">${images.map((src) => `<img src="${src}" alt="截图附件" />`).join('')}</div>` : ''}
    ${
      text
        ? `<div class="bubble">${esc(text)}<div class="page-line">
            <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/></svg>
            ${esc(pageLabel)}
          </div></div>`
        : ''
    }`;
  thread.appendChild(el);
  scrollToBottom();
}

const ICON_CHECK = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 6.5"/></svg>';
const ICON_LOCK = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';
const ICON_ALERT = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4 3.5 19h17L12 4Z"/><path d="M12 9v4M12 16.5v.2"/></svg>';
const ICON_MINUS = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 12h12"/></svg>';
const ICON_DOT = '<svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="5"/></svg>';

function createRunBlock(data) {
  const el = document.createElement('div');
  el.className = 'run';
  el.innerHTML = `
    <button class="run-head" type="button" aria-expanded="true">
      <span class="run-status"><span class="spin"></span></span>
      <span class="run-title">正在执行…</span>
      <span class="run-time">0.0s</span>
      <svg class="run-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
    </button>
    <div class="run-body">
      ${data.notes ? `<div class="run-notes">${data.notes.map((note) => `<p>${esc(note)}</p>`).join('')}</div>` : ''}
      <ol class="steps"></ol>
    </div>`;
  el.querySelector('.run-head').addEventListener('click', () => {
    const collapsed = el.classList.toggle('collapsed');
    el.querySelector('.run-head').setAttribute('aria-expanded', String(!collapsed));
  });
  return el;
}

function addStep(stepsEl, number, step, status = 'running') {
  const el = document.createElement('li');
  el.className = `step ${status}`;
  const args = step.args ? JSON.stringify(step.args, null, 2) : '无';
  const result = step.result ? JSON.stringify(step.result, null, 2) : '等待结果';
  el.innerHTML = `
    <span class="step-dot"></span>
    <button class="step-main" type="button" aria-expanded="false">
      <span class="step-text"><b>${esc(step.label)}</b><span>${esc(step.summary || '正在执行…')}</span></span>
      <span class="step-time">…</span>
      <span class="step-icon">${ICON_DOT}</span>
    </button>
    <div class="step-detail">
      <div class="d-label">参数</div>
      <pre>${esc(args)}</pre>
      <div class="d-label">结果</div>
      <pre>${esc(result)}</pre>
    </div>`;
  const main = el.querySelector('.step-main');
  main.addEventListener('click', () => {
    const open = el.classList.toggle('open');
    main.setAttribute('aria-expanded', String(open));
  });
  stepsEl.appendChild(el);
  return el;
}

function updateStep(el, status, summary, time) {
  el.classList.remove('running', 'done', 'waiting', 'error', 'skipped');
  el.classList.add(status);
  el.querySelector('.step-text span').textContent = summary;
  el.querySelector('.step-time').textContent = time;
  el.querySelector('.step-icon').innerHTML =
    status === 'done' ? ICON_CHECK : status === 'error' ? ICON_ALERT : status === 'waiting' ? ICON_LOCK : status === 'skipped' ? ICON_MINUS : ICON_DOT;
}

function finishRunHeader(runEl, data, mode = 'done') {
  const status = $('.run-status', runEl);
  const title = $('.run-title', runEl);
  const time = $('.run-time', runEl);
  status.className = 'run-status' + (mode === 'error' ? ' err' : ' ok');
  status.innerHTML = mode === 'error' ? ICON_ALERT : ICON_CHECK;
  title.textContent = mode === 'error' ? '这一轮没有完成' : `已完成 · ${data.steps.length} 步 · 12 秒`;
  time.textContent = mode === 'error' ? '已停止' : '12s';
}

function renderAnswer(runEl, answer, data) {
  const el = document.createElement('div');
  el.className = 'answer';
  const points = answer.points
    ? `<div class="points">${answer.points.map((point, index) => `<div class="point"><em>${String(index + 1).padStart(2, '0')}</em><span>${esc(point)}</span></div>`).join('')}</div>`
    : '';
  const outline = answer.outline
    ? `<div class="outline">${answer.outline.map(([label, text]) => `<div class="outline-row"><span>${esc(label)}</span><div>${esc(text)}</div></div>`).join('')}</div>`
    : '';
  el.innerHTML = `
    <h2>${esc(answer.title)}</h2>
    ${answer.lede ? `<p class="lede">${esc(answer.lede)}</p>` : ''}
    ${points}
    ${outline}
    ${answer.verdict ? `<div class="verdict"><b>判断：</b>${esc(answer.verdict)}</div>` : ''}
    <p class="answer-note">${data ? `本轮 ${data.steps.length} 次模型调用 · 输入 6.8k · 输出 1.2k tokens` : ''}</p>`;
  runEl.insertAdjacentElement('afterend', el);
  scrollToBottom();
}

function buildLastRun(data, prompt) {
  return {
    prompt,
    startedAt: Date.now() - 12000,
    endedAt: Date.now(),
    model: state.model.modelId,
    steps: data.steps.map((step) => ({
      label: step.label,
      summary: step.summary,
      duration: step.duration || '0.8s',
      status: 'ok',
      args: step.args,
      result: step.result,
    })),
  };
}

// ───────────────────────── 跑一轮任务 ─────────────────────────
async function startRun(kind, prompt) {
  const seq = ++state.runSeq;
  state.abort = false;
  state.busy = true;
  state.composerError = null;
  const data = RUNS[kind] || RUNS.summary;
  updateTaskHeader('running', 1, data.steps.length);
  renderComposer();

  const runEl = createRunBlock(data);
  const stepsEl = $('.steps', runEl);
  state.activeRunEl = runEl;
  state.activeData = data;
  thread.appendChild(runEl);
  scrollToBottom();

  const stopped = () => seq !== state.runSeq || state.abort;
  let skipSubmit = false;

  for (let index = 0; index < data.steps.length; index += 1) {
    if (stopped()) return;
    const step = data.steps[index];
    const el = addStep(stepsEl, index + 1, step);
    updateTaskHeader('running', index + 1, data.steps.length);

    if (step.ask) {
      updateStep(el, 'waiting', '等待你的回答', '—');
      updateTaskHeader('waiting', index + 1, data.steps.length);
      const result = await requestAsk(step.ask, seq);
      if (stopped()) return;
      if (result.status !== 'answered') {
        updateStep(el, 'skipped', '你跳过了这个问题', '—');
        finishRunHeader(runEl, data, 'error');
        state.busy = false;
        updateTaskHeader('done', index + 1, data.steps.length);
        renderComposer();
        renderAnswer(runEl, { title: '好，这次先停在这里', lede: '你没有回答问题，表单没有被提交。' }, data);
        state.lastRun = buildLastRun(data, prompt);
        return;
      }
      const email = result.values?.email;
      if (email === '不提交，只填好') {
        skipSubmit = true;
        toast('已按你的选择停在提交前');
      }
      updateStep(el, 'done', email ? `已填写 · ${email}` : '已填写 4 个字段', '0.9s');
      continue;
    }

    if (step.permission) {
      if (skipSubmit) {
        updateStep(el, 'skipped', '按你的选择跳过提交', '—');
        continue;
      }
      updateStep(el, 'waiting', '等待你的授权', '—');
      updateTaskHeader('waiting', index + 1, data.steps.length);
      const result = await requestPermission(step.permission, seq);
      if (stopped()) return;
      if (result.status !== 'answered') {
        updateStep(el, 'error', result.status === 'dismissed' ? '未处理，已跳过' : '已拒绝', '—');
        finishRunHeader(runEl, data, 'error');
        state.busy = false;
        updateTaskHeader('done', index + 1, data.steps.length);
        renderComposer();
        renderAnswer(runEl, { title: '好，这次没有继续', lede: '你在授权卡片上拒绝了这一步，我不会换一条路绕过它。' }, data);
        state.lastRun = buildLastRun(data, prompt);
        return;
      }
      if (result.always) {
        const origin = step.permission.origin;
        const toolName = step.permission.toolName || 'read_tab';
        if (!state.grants.some((grant) => grant.origin === origin && grant.toolName === toolName)) {
          state.grants.push({ origin, toolName });
        }
      }
      updateStep(el, 'done', result.always ? '已授权，记住这个站点' : '已授权本次', '0.4s');
      continue;
    }

    await sleep(step.ms);
    if (stopped()) return;
    updateStep(el, 'done', step.summary, step.duration || '0.8s');
  }

  if (stopped()) return;
  finishRunHeader(runEl, data);
  state.busy = false;
  updateTaskHeader('done', data.steps.length, data.steps.length);
  renderComposer();
  renderAnswer(runEl, data.answer, data);
  state.lastRun = buildLastRun(data, prompt);
  state.lastRun.status = 'done';
  scrollToBottom();
}

function stopRun() {
  state.runSeq += 1;
  state.abort = true;
  if (state.pending) {
    const resolve = state.pending.resolve;
    state.pending = null;
    renderPending();
    resolve({ status: 'dismissed' });
  }
  state.busy = false;
  state.capturing = false;
  const running = $('.step.running', thread);
  if (running) updateStep(running, 'skipped', '已停止', '—');
  const waiting = $('.step.waiting', thread);
  if (waiting) updateStep(waiting, 'skipped', '已停止', '—');
  if (state.activeRunEl && state.activeData) {
    finishRunHeader(state.activeRunEl, state.activeData, 'error');
  }
  updateTaskHeader('stopped');
  renderComposer();
  toast('已停止这一轮');
}

// ───────────────────────── 待处理卡片 ─────────────────────────
function renderPending() {
  if (!state.pending) {
    pendingLayer.className = 'pending-layer';
    pendingLayer.innerHTML = '';
    renderComposer();
    return;
  }

  pendingLayer.className = 'pending-layer show';
  if (state.pending.collapsed) {
    const summary = state.pending.type === 'permission' ? state.pending.reason : state.pending.questions?.[0]?.question || '等你回答';
    pendingLayer.innerHTML = `
      <button class="pending-pill" type="button" data-pending="expand">
        ${state.pending.type === 'permission'
          ? '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>'
          : '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M20 11.5a7.5 7.5 0 1 1-3.2-6.1"/><path d="M8.5 11.5h7M8.5 15h4.5"/></svg>'}
        <span class="p-text">${esc(summary)}</span>
        <span class="p-open">展开 <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 15 6-6 6 6"/></svg></span>
      </button>`;
    return;
  }

  pendingLayer.className = 'pending-layer show open';
  if (state.pending.type === 'permission') {
    const host = state.pending.origin.replace(/^\w+:\/\//, '');
    pendingLayer.innerHTML = `
      <div class="ic-card" tabindex="-1" role="dialog" aria-label="操作授权">
        <div class="ic-head">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>
          <span class="ic-title">需要你的授权</span>
          <button class="ic-collapse" type="button" data-pending="collapse" aria-label="收起卡片">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>
          </button>
        </div>
        <p class="ic-reason">读取 <code>${esc(host)}</code> 的标签页内容。</p>
        <div class="ic-actions">
          <button class="btn btn-primary" type="button" data-permission="once">仅本次允许</button>
          <button class="btn btn-outline" type="button" data-permission="always">始终允许 ${esc(host)}</button>
          <button class="btn btn-ghost btn-danger" type="button" data-permission="deny">拒绝</button>
        </div>
      </div>`;
  } else {
    renderAskCard();
  }
  $('.ic-card', pendingLayer)?.focus({ preventScroll: true });
  renderComposer();
}

function renderAskCard() {
  const pending = state.pending;
  const question = pending.questions[pending.stepIndex];
  const options = question.options || [];
  const rowCount = options.length > 0 ? options.length + 1 : 1;
  const cursorOnFree = pending.cursor >= options.length;
  const rows = options
    .map((option, index) => {
      const chosen = question.multiple ? pending.picked.includes(option.label) : pending.answers[question.id] === option.label;
      return `
        <button class="ic-option ${chosen ? 'chosen' : ''} ${!cursorOnFree && pending.cursor === index ? 'cursor' : ''}" type="button" data-opt="${index}" role="option" aria-selected="${chosen}">
          <span class="num">${index + 1}</span>
          <span class="o-text">
            <b>${esc(option.label)} ${option.recommended ? '<span class="rec">推荐</span>' : ''}</b>
            ${option.description ? `<small>${esc(option.description)}</small>` : ''}
          </span>
          ${question.multiple ? `<span class="tick"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 6.5"/></svg></span>` : ''}
        </button>`;
    })
    .join('');

  pendingLayer.innerHTML = `
    <div class="ic-card" tabindex="-1" role="dialog" aria-label="等你回答">
      <div class="ic-head">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M20 11.5a7.5 7.5 0 1 1-3.2-6.1"/><path d="M8.5 11.5h7M8.5 15h4.5"/></svg>
        <span class="ic-title">${pending.questions.length > 1 ? `第 ${pending.stepIndex + 1} / ${pending.questions.length} 题` : '等你回答'}</span>
        <button class="ic-collapse" type="button" data-pending="collapse" aria-label="收起卡片">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>
        </button>
      </div>
      <p class="ic-question">${esc(question.question)}</p>
      ${question.message ? `<p class="ic-message">${esc(question.message)}</p>` : ''}
      ${question.multiple ? '<p class="ic-hint">可多选，选完按 Enter 或点「下一步」</p>' : ''}
      <div class="ic-options" role="listbox" aria-label="选项">${rows}</div>
      <div class="ic-free ${cursorOnFree ? 'cursor' : ''}">
        <span class="num"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m4 20 4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z"/><path d="m13 6 3 3"/></svg></span>
        <input id="askFree" type="text" value="${esc(pending.draft)}" placeholder="输入其他答案" autocomplete="off" />
      </div>
      <div class="ic-foot">
        <span class="keys">${options.length ? '↑↓ 选择 · Enter 提交 · 数字直接选' : '写完按 Enter'}</span>
        <span class="right">
          ${pending.stepIndex > 0 ? '<button class="btn btn-ghost" type="button" data-ask="back">上一题</button>' : ''}
          ${question.multiple ? `<button class="btn btn-primary" type="button" data-ask="next" ${pending.picked.length ? '' : 'disabled'}>${pending.stepIndex + 1 < pending.questions.length ? '下一步' : '完成'}</button>` : ''}
          <button class="btn btn-ghost" type="button" data-ask="skip">不想回答</button>
        </span>
      </div>
    </div>`;
}

function paintAskCursor() {
  const pending = state.pending;
  if (!pending || pending.type !== 'ask') return;
  const options = pending.questions[pending.stepIndex].options || [];
  $$('.ic-option', pendingLayer).forEach((el, index) => {
    el.classList.toggle('cursor', pending.cursor === index);
  });
  $('.ic-free', pendingLayer)?.classList.toggle('cursor', pending.cursor >= options.length);
}

function requestPermission(payload, seq) {
  return new Promise((resolve) => {
    if (seq !== state.runSeq) {
      resolve({ status: 'dismissed' });
      return;
    }
    state.pending = { type: 'permission', ...payload, resolve, collapsed: false };
    renderPending();
  });
}

function requestAsk(payload, seq) {
  return new Promise((resolve) => {
    if (seq !== state.runSeq) {
      resolve({ status: 'dismissed' });
      return;
    }
    state.pending = {
      type: 'ask',
      questions: payload.questions,
      stepIndex: 0,
      answers: {},
      picked: [],
      draft: '',
      cursor: 0,
      resolve,
      collapsed: false,
    };
    renderPending();
  });
}

function clearPending() {
  const pending = state.pending;
  state.pending = null;
  renderPending();
  return pending;
}

function completeAskAnswer(value) {
  const pending = state.pending;
  if (!pending || pending.type !== 'ask') return;
  const question = pending.questions[pending.stepIndex];
  pending.answers[question.id] = value;
  if (pending.stepIndex + 1 < pending.questions.length) {
    pending.stepIndex += 1;
    pending.picked = [];
    pending.draft = '';
    pending.cursor = 0;
    renderPending();
    return;
  }
  const resolve = pending.resolve;
  const values = { ...pending.answers };
  state.pending = null;
  renderPending();
  resolve({ status: 'answered', values });
}

function commitFreeAnswer() {
  const pending = state.pending;
  if (!pending || pending.type !== 'ask') return;
  const question = pending.questions[pending.stepIndex];
  const draft = pending.draft.trim();
  if (question.multiple) {
    const merged = [...pending.picked, draft].filter(Boolean).join('、');
    if (merged) completeAskAnswer(merged);
    return;
  }
  if (draft) completeAskAnswer(draft);
}

function toggleOption(index) {
  const pending = state.pending;
  if (!pending || pending.type !== 'ask') return;
  const question = pending.questions[pending.stepIndex];
  const option = question.options?.[index];
  if (!option) return;
  if (!question.multiple) {
    completeAskAnswer(option.label);
    return;
  }
  pending.picked = pending.picked.includes(option.label) ? pending.picked.filter((label) => label !== option.label) : [...pending.picked, option.label];
  renderPending();
}

function commitMultiple() {
  const pending = state.pending;
  if (!pending || pending.type !== 'ask') return;
  if (pending.picked.length === 0 && !pending.draft.trim()) return;
  completeAskAnswer([...pending.picked, pending.draft.trim()].filter(Boolean).join('、'));
}

pendingLayer.addEventListener('click', (event) => {
  const target = event.target.closest('button, .pending-pill');
  if (!target) return;

  if (target.dataset.pending === 'collapse') {
    state.pending.collapsed = true;
    renderPending();
    return;
  }
  if (target.dataset.pending === 'expand' || target.classList.contains('pending-pill')) {
    state.pending.collapsed = false;
    renderPending();
    return;
  }
  if (target.dataset.permission) {
    const pending = clearPending();
    pending.resolve({ status: target.dataset.permission === 'deny' ? 'denied' : 'answered', always: target.dataset.permission === 'always' });
    return;
  }
  if (target.dataset.opt !== undefined) {
    toggleOption(Number(target.dataset.opt));
    return;
  }
  if (target.dataset.ask === 'next') {
    commitMultiple();
    return;
  }
  if (target.dataset.ask === 'back') {
    const pending = state.pending;
    pending.stepIndex = Math.max(0, pending.stepIndex - 1);
    pending.picked = [];
    pending.draft = '';
    pending.cursor = 0;
    renderPending();
    return;
  }
  if (target.dataset.ask === 'skip') {
    const pending = clearPending();
    pending.resolve({ status: 'denied' });
  }
});

pendingLayer.addEventListener('input', (event) => {
  if (event.target.id !== 'askFree' || !state.pending) return;
  state.pending.draft = event.target.value;
});

pendingLayer.addEventListener('focusin', (event) => {
  if (event.target.id !== 'askFree' || !state.pending) return;
  state.pending.cursor = state.pending.questions[state.pending.stepIndex].options?.length || 0;
  paintAskCursor();
});

pendingLayer.addEventListener('keydown', (event) => {
  const pending = state.pending;
  if (!pending || pending.type !== 'ask') return;
  if (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA') return;
  if (event.nativeEvent?.isComposing) return;

  const question = pending.questions[pending.stepIndex];
  const options = question.options || [];
  const digit = Number(event.key);
  if (Number.isInteger(digit) && digit >= 1 && digit <= options.length) {
    event.preventDefault();
    toggleOption(digit - 1);
    return;
  }

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const max = options.length;
    const next = Math.max(0, Math.min(max, pending.cursor + (event.key === 'ArrowDown' ? 1 : -1)));
    pending.cursor = next;
    paintAskCursor();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    if (question.multiple) commitMultiple();
    else if (pending.cursor >= options.length) $('#askFree', pendingLayer)?.focus();
    else toggleOption(pending.cursor);
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    pending.collapsed = true;
    renderPending();
  }
});

pendingLayer.addEventListener('keydown', (event) => {
  if (event.target.id !== 'askFree') return;
  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
    event.preventDefault();
    const question = state.pending.questions[state.pending.stepIndex];
    if (question.multiple) commitMultiple();
    else commitFreeAnswer();
  }
});

// ───────────────────────── Toast ─────────────────────────
let toastTimer = null;
function toast(message) {
  toastText.textContent = message;
  toastEl.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 4500);
}
$('#toastClose').addEventListener('click', () => toastEl.classList.remove('show'));

// ───────────────────────── 弹层开关 ─────────────────────────
function openSheet(name) {
  const sheet = name === 'sessions' ? sessionsSheet : traceSheet;
  if (name === 'sessions') {
    sessionsBody.innerHTML = '<p class="sheet-empty">正在读取本机历史…</p>';
    window.setTimeout(() => {
      if (sessionsSheet.classList.contains('open')) renderSessions();
    }, 240);
  } else {
    renderTrace();
  }
  sheet.classList.add('open');
}

function closeSheet(name) {
  (name === 'sessions' ? sessionsSheet : traceSheet).classList.remove('open');
}

for (const [sheet, name] of [
  [sessionsSheet, 'sessions'],
  [traceSheet, 'trace'],
]) {
  sheet.addEventListener('mousedown', (event) => {
    if (event.target === sheet) closeSheet(name);
  });
}

$$('[data-close]').forEach((button) => {
  button.addEventListener('click', () => closeSheet(button.dataset.close));
});

// ───────────────────────── 历史会话 ─────────────────────────
const BADGE = { user: '已改名', ai: 'AI 标题' };
const SESSION_PROMPTS = {
  s1: RUNS.summary.prompt,
  s2: RUNS.compare.prompt,
  s3: RUNS.fill.prompt,
};

function sessionBadge(source) {
  return BADGE[source] ? `<span class="badge">${BADGE[source]}</span>` : '';
}

function renderSessions() {
  if (!state.sessions.length) {
    sessionsBody.innerHTML =
      '<p class="sheet-empty">还没有历史会话。发出第一条任务后，这里会出现第一个会话。</p>';
    return;
  }

  sessionsBody.innerHTML = `<ul class="session-list">${state.sessions
    .map((entry) => {
      const current = entry.id === state.currentId;
      if (state.editingSession === entry.id) {
        return `<li class="session-item ${current ? 'current' : ''}">
          <form class="rename-form" data-rename-form="${esc(entry.id)}">
            <input value="${esc(state.renameDraft)}" aria-label="会话名称" maxlength="60" />
            <button class="btn btn-primary" type="submit">保存</button>
            <button class="btn btn-ghost" type="button" data-cancel-rename="1">取消</button>
          </form>
        </li>`;
      }
      return `<li class="session-item ${current ? 'current' : ''}">
        <div class="session-top">
          <button class="session-open" type="button" data-open-session="${esc(entry.id)}">
            <span class="session-title">
              ${current ? '<span class="dot"></span>' : ''}
              <span class="name">${esc(entry.title)}</span>
              ${sessionBadge(entry.source)}
            </span>
            <span class="session-meta">${esc(entry.updated)} · ${entry.count} 条${current ? ' · 当前会话' : ''}</span>
          </button>
          <span class="session-tools">
            <button class="icon-btn" type="button" data-rename="${esc(entry.id)}" aria-label="重命名会话" title="重命名">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m4 20 4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z"/><path d="m13 6 3 3"/></svg>
            </button>
            <button class="icon-btn" type="button" data-delete="${esc(entry.id)}" aria-label="删除会话" title="删除">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V5h6v2M6.5 7l.8 13h9.4l.8-13"/><path d="M10 11v5M14 11v5"/></svg>
            </button>
          </span>
        </div>
        ${
          state.confirmDelete === entry.id
            ? `<div class="session-delete">
                <span>删除后无法恢复</span>
                <span style="display:flex;gap:4px">
                  <button class="btn btn-ghost btn-danger" type="button" data-confirm-delete="${esc(entry.id)}">确认删除</button>
                  <button class="btn btn-ghost" type="button" data-cancel-delete="1">取消</button>
                </span>
              </div>`
            : ''
        }
      </li>`;
    })
    .join('')}</ul>`;

  if (state.editingSession) {
    const field = $('.rename-form input', sessionsBody);
    field?.focus();
    field?.select();
  }
}

sessionsBody.addEventListener('click', (event) => {
  const open = event.target.closest('[data-open-session]');
  if (open) {
    openSession(open.dataset.openSession);
    return;
  }
  const rename = event.target.closest('[data-rename]');
  if (rename) {
    const entry = state.sessions.find((item) => item.id === rename.dataset.rename);
    if (!entry) return;
    state.confirmDelete = null;
    state.editingSession = entry.id;
    state.renameDraft = entry.title;
    renderSessions();
    return;
  }
  const del = event.target.closest('[data-delete]');
  if (del) {
    state.editingSession = null;
    state.confirmDelete = state.confirmDelete === del.dataset.delete ? null : del.dataset.delete;
    renderSessions();
    return;
  }
  if (event.target.closest('[data-cancel-delete]')) {
    state.confirmDelete = null;
    renderSessions();
    return;
  }
  const confirm = event.target.closest('[data-confirm-delete]');
  if (confirm) {
    deleteSession(confirm.dataset.confirmDelete);
    return;
  }
  if (event.target.closest('[data-cancel-rename]')) {
    state.editingSession = null;
    renderSessions();
  }
});

sessionsBody.addEventListener('input', (event) => {
  if (event.target.closest('.rename-form')) state.renameDraft = event.target.value;
});

sessionsBody.addEventListener('submit', (event) => {
  const form = event.target.closest('[data-rename-form]');
  if (!form) return;
  event.preventDefault();
  const entry = state.sessions.find((item) => item.id === form.dataset.renameForm);
  if (!entry) return;
  const title = state.renameDraft.trim();
  if (title) {
    entry.title = title;
    entry.source = 'user';
    if (entry.id === state.currentId) {
      state.currentTitle = title;
      updateTaskHeader(state.busy ? 'running' : 'done', 0, 0);
    }
  }
  state.editingSession = null;
  renderSessions();
  toast(title ? '会话已改名' : '名称没有变化');
});

function openSession(id) {
  const entry = state.sessions.find((item) => item.id === id);
  if (!entry) return;
  closeSheet('sessions');
  state.editingSession = null;
  state.confirmDelete = null;
  state.pending = null;
  renderPending();
  state.currentId = entry.id;
  state.currentTitle = entry.title;
  state.busy = false;
  state.runSeq += 1;
  state.abort = true;
  switchState('task');
  seedCompleted(entry.kind || 'summary', SESSION_PROMPTS[id] || RUNS[entry.kind || 'summary'].prompt);
  toast(`已打开「${entry.title}」`);
}

function deleteSession(id) {
  const entry = state.sessions.find((item) => item.id === id);
  state.sessions = state.sessions.filter((item) => item.id !== id);
  state.confirmDelete = null;
  if (state.currentId === id) {
    startNewThread();
    if (sessionsSheet.classList.contains('open')) renderSessions();
    toast(entry ? `已删除「${entry.title}」` : '会话已删除');
    return;
  }
  renderSessions();
  toast(entry ? `已删除「${entry.title}」` : '会话已删除');
}

// ───────────────────────── 运行记录 ─────────────────────────
function formatClock(ts) {
  return new Date(ts).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function renderTrace() {
  const run = state.lastRun;
  const exportBtn = $('#exportTraceBtn');
  exportBtn.disabled = !run;

  if (!run) {
    traceBody.innerHTML =
      '<p class="sheet-empty">还没有运行记录。发出第一条任务后，这里会显示每一步。</p>';
    return;
  }

  const steps = run.steps
    .map(
      (step, index) => `<details>
        <summary>
          <span class="seq">${index + 1}</span>
          <b>${esc(step.label)}</b>
          <span class="sum">${esc(step.summary)}</span>
          <span class="ms">${esc(step.duration)}</span>
        </summary>
        <pre>参数：${esc(JSON.stringify(step.args ?? null, null, 2))}
结果：${esc(JSON.stringify(step.result ?? null, null, 2))}</pre>
      </details>`,
    )
    .join('');

  const timeline = [
    { kind: 'run', title: '开始执行', detail: run.prompt, at: run.startedAt },
    ...run.steps.map((step, index) => ({
      kind: 'tool',
      title: step.label,
      detail: step.summary,
      at: run.startedAt + 600 + index * 1400,
    })),
    {
      kind: run.status === 'error' ? 'error' : 'run',
      title: run.status === 'error' ? '任务中止' : '任务完成',
      detail:
        run.status === 'error'
          ? '被用户拒绝或主动停止，页面没有被继续操作。'
          : `${run.steps.length} 个工具调用，答案已返回。`,
      at: run.endedAt,
    },
  ];

  traceBody.innerHTML = `
    <section class="diag">
      <div class="diag-head">
        <div>
          <h3>开发者诊断</h3>
          <p>仅 debug 模式可见，不会进入模型上下文；导出包含 trace.json 与 summary.md。</p>
        </div>
      </div>
      <div class="diag-summary">
        <p class="prompt">${esc(run.prompt)}</p>
        <div class="meta-line">
          <span>模型：${esc(run.model || '未配置')}</span>
          <span>状态：${run.status === 'error' ? '失败' : '已完成'}</span>
          <span>步骤：${run.steps.length}</span>
          <span>耗时：${Math.max(1, Math.round((run.endedAt - run.startedAt) / 1000))} s</span>
        </div>
        <div class="meta-line">
          <span>页面：定价方案 v3 · example.com/pricing</span>
        </div>
        <div class="flags">
          <span class="flag">截图 <b>0</b></span>
          <span class="flag">截图早于读取 <b>否</b></span>
          <span class="flag">文字任务截图 <b>否</b></span>
          <span class="flag">重复调用 <b>0</b></span>
          <span class="flag">未 inspect 先操作 <b>否</b></span>
          <span class="flag">操作未验证 <b>0</b></span>
          <span class="flag">读取为空 <b>0</b></span>
          <span class="flag">疑似阻塞 <b>否</b></span>
        </div>
        <div class="diag-steps">${steps}</div>
      </div>
    </section>
    <details open>
      <summary style="margin:0 0 8px;cursor:pointer;list-style:none;font-size:9.5px;font-weight:600;color:var(--ink-soft)">事件时间线</summary>
      <ol class="timeline">
        ${timeline
          .map(
            (entry) => `<li>
              <span class="tl-dot ${entry.kind}"></span>
              <div class="tl-top"><b>${esc(entry.title)}</b><time>${formatClock(entry.at)}</time></div>
              <p>${esc(entry.detail)}</p>
            </li>`,
          )
          .join('')}
      </ol>
    </details>`;
}

function exportTrace() {
  const run = state.lastRun;
  if (!run) {
    toast('还没有可导出的运行记录');
    return;
  }
  const payload = {
    exportedAt: new Date().toISOString(),
    session: state.currentTitle,
    model: run.model,
    prompt: run.prompt,
    status: run.status,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    steps: run.steps,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'pagehand-trace.json';
  link.click();
  URL.revokeObjectURL(url);
  toast('诊断包已导出');
}

$('#exportTraceBtn').addEventListener('click', exportTrace);

// ───────────────────────── 设置 ─────────────────────────
const SETTINGS_SECTIONS = [
  { id: 'general', label: '通用' },
  { id: 'model', label: '模型' },
  { id: 'privacy', label: '隐私与安全' },
  { id: 'advanced', label: '高级' },
  { id: 'about', label: '关于' },
];

const PRESETS = [
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', modelId: 'deepseek-v4-flash' },
  { id: 'moonshot', label: '月之暗面 Kimi', baseUrl: 'https://api.moonshot.cn/v1', modelId: 'kimi-k2.5' },
  { id: 'zhipu', label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', modelId: 'glm-4.6' },
  {
    id: 'dashscope',
    label: '阿里通义',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    modelId: 'qwen3-vl-plus',
  },
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-5-mini' },
  { id: 'custom', label: '自定义', baseUrl: '', modelId: '' },
];

const PRESET_MODELS = {
  deepseek: ['deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-chat'],
  moonshot: ['kimi-k2.5', 'kimi-k2-turbo'],
  zhipu: ['glm-4.6', 'glm-4.6v'],
  dashscope: ['qwen3-vl-plus', 'qwen3-max', 'qwen3-coder-plus'],
  openai: ['gpt-5-mini', 'gpt-5', 'o4-mini'],
  custom: ['custom-model'],
};

const ICON = {
  sliders:
    '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>',
  key: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="8" cy="15" r="3.2"/><path d="M10.4 12.6 20 3l1 1-9.6 9.6"/></svg>',
  shield:
    '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v6c0 4-3 7-7 8-4-1-7-4-7-8V6z"/><path d="m9 12 2 2 4-4"/></svg>',
  wrench:
    '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 6.5a4 4 0 0 0-5.4 5.4L4 17v3h3l5.1-5.1a4 4 0 0 0 5.4-5.4l-2.6 2.6-2-2 2.6-2.6Z"/></svg>',
  info: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8v.2"/></svg>',
  lock: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>',
  check: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 6.5"/></svg>',
  eye: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3.5 12S6.5 6.5 12 6.5 20.5 12 20.5 12 17.5 17.5 12 17.5 3.5 12 3.5 12Z"/><circle cx="12" cy="12" r="2.6"/></svg>',
  eyeOff:
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 4l16 16"/><path d="M9.9 5.2A9.8 9.8 0 0 1 12 5c5.5 0 8.5 7 8.5 7a15 15 0 0 1-2.3 3.2M6.2 7.3A15.6 15.6 0 0 0 3.5 12S6.5 19 12 19a9.4 9.4 0 0 0 3.6-.7"/></svg>',
  refresh:
    '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 6.3"/><path d="M20 5v6h-6"/></svg>',
  type: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 6h14M12 6v13M8.5 19h7"/></svg>',
  image:
    '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.3"/><path d="m5 17 4.5-4.5 3 3 2.5-2.5L19 17"/></svg>',
  trash:
    '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V5h6v2M6.5 7l.8 13h9.4l.8-13"/><path d="M10 11v5M14 11v5"/></svg>',
  rotate:
    '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v6h6"/><path d="M4.5 15a8 8 0 1 0 1.2-7.5L4 10"/></svg>',
};

function resetModelDraft() {
  state.modelDraft = {
    preset: state.model.preset,
    baseUrl: state.model.baseUrl,
    modelId: state.model.modelId,
    apiKey: state.model.apiKey,
    supportsImages: state.model.supportsImages,
    showKey: false,
    models: [],
    fetched: false,
    loading: false,
    error: null,
  };
}

function openSettings(section) {
  const target = section || state.settingsSection || 'general';
  if (!settingsPage.classList.contains('open') || !state.modelDraft) resetModelDraft();
  state.settingsSection = target;
  renderSettingsNav();
  renderSettings();
  settingsPage.classList.add('open');
}

function closeSettings() {
  settingsPage.classList.remove('open');
}

function renderSettingsNav() {
  settingsNav.innerHTML = SETTINGS_SECTIONS.map(({ id, label }) => {
    const active = state.settingsSection === id;
    return `<button class="nav-pill ${active ? 'active' : ''}" type="button" data-section="${id}">
      ${ICON[id === 'general' ? 'sliders' : id === 'model' ? 'key' : id === 'privacy' ? 'shield' : id === 'advanced' ? 'wrench' : 'info']}
      ${label}
    </button>`;
  }).join('');
}

let settingsNoticeTimer = null;
function setSettingsNotice(text) {
  settingsNotice.textContent = text;
  window.clearTimeout(settingsNoticeTimer);
  settingsNoticeTimer = window.setTimeout(() => {
    settingsNotice.textContent = '所有更改已保存';
  }, 2600);
}

function pageHead(kicker, title, description) {
  return `<div class="page-head">
    <div class="page-kicker"><i></i>${kicker}</div>
    <h1>${title}</h1>
    <p>${description}</p>
  </div>`;
}

function renderSettings() {
  if (state.settingsSection === 'general') renderGeneral();
  else if (state.settingsSection === 'model') renderModelSection();
  else if (state.settingsSection === 'privacy') renderPrivacy();
  else if (state.settingsSection === 'advanced') renderAdvanced();
  else renderAbout();
}

function renderGeneral() {
  const options = [
    ['resume', '继续上次', '恢复最近会话'],
    ['new', '新对话', '从空白开始'],
    ['history', '历史记录', '打开会话列表'],
  ];
  settingsMain.innerHTML = `
    ${pageHead('所有更改仅保存在此设备', '让 Pagehand 按你的习惯工作', '控制打开方式与安全边界，设置会立即生效。')}
    <section class="panel-card">
      <div class="panel-card-head">
        <div><h3>启动与运行</h3><p>决定面板打开时先给你什么。</p></div>
        ${ICON.sliders}
      </div>
      <div class="panel-card-body">
        <div class="srow stack">
          <div><div class="srow-name">打开侧边栏时</div><div class="srow-help">每次打开侧边栏默认展示的内容。</div></div>
          <div class="seg3">
            ${options
              .map(
                ([value, label, hint]) => `<button class="seg-btn ${state.startup === value ? 'active' : ''}" type="button" data-startup="${value}">
                  <b>${label}</b><span>${hint}</span>
                </button>`,
              )
              .join('')}
          </div>
        </div>
        <div class="srow stack">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px">
            <div>
              <div class="srow-name">高风险操作前确认</div>
              <div class="srow-help">付款、删除、发布、提交表单前暂停，等你确认后才执行。</div>
            </div>
            <span class="switch" title="始终开启"></span>
          </div>
          <span class="always-on">${ICON.lock} 始终开启，不可关闭</span>
          <p class="srow-help">这一项固定在开启状态：付款、删除、发布都无法撤销，关掉确认等于允许模型在你看不到的时候替你动手。不想执行某次操作时，在确认卡片上拒绝即可。</p>
        </div>
      </div>
    </section>`;
}

function renderModelSection() {
  const d = state.modelDraft;
  if (!d) {
    resetModelDraft();
    return renderModelSection();
  }
  const options = d.models.length ? d.models : d.modelId ? [d.modelId] : [];
  settingsMain.innerHTML = `
    ${pageHead('使用你自己的 API Key', '连接一个模型', '请求由扩展后台直接发往你填写的端点，Pagehand 不设代理服务器。')}
    <section class="panel-card">
      <div class="panel-card-head">
        <div><h3>模型连接</h3><p>Bring your own key。密钥只保存在这台电脑的浏览器里。</p></div>
        ${ICON.key}
      </div>
      <form data-model-form style="padding:12px">
        <div class="field">
          <label>服务商</label>
          <div class="presets">
            ${PRESETS.map(
              (preset) => `<button class="preset ${preset.id === d.preset ? 'active' : ''}" type="button" data-preset="${preset.id}">
                <b>${preset.label}</b>
                <span>${preset.id === 'custom' ? '任意兼容端点' : preset.modelId}</span>
              </button>`,
            ).join('')}
          </div>
        </div>
        <div class="field">
          <label for="s-base">Base URL <span>OpenAI 兼容端点</span></label>
          <input class="input" id="s-base" data-model-field="baseUrl" value="${esc(d.baseUrl)}" placeholder="https://api.deepseek.com/v1" spellcheck="false" autocomplete="off" />
        </div>
        <div class="field">
          <label for="s-key">API Key <span>只写本机</span></label>
          <div class="key-wrap">
            <input id="s-key" data-model-field="apiKey" type="${d.showKey ? 'text' : 'password'}" value="${esc(d.apiKey)}" placeholder="sk-..." spellcheck="false" autocomplete="off" />
            <span class="key-actions">
              <button class="key-btn" type="button" data-eye="1" aria-label="${d.showKey ? '隐藏密钥' : '显示密钥'}">${d.showKey ? ICON.eyeOff : ICON.eye}</button>
              <span class="vr"></span>
              <button class="key-btn" type="button" data-fetch="1" ${d.loading ? 'disabled' : ''}>${ICON.refresh} ${d.loading ? '获取中' : '获取模型'}</button>
            </span>
          </div>
          ${d.error ? `<p class="error-box">${esc(d.error)}</p>` : ''}
        </div>
        <div class="field">
          <label for="s-model">模型 <span>${d.models.length ? `已获取 ${d.models.length} 个` : '先获取模型列表'}</span></label>
          <select class="select" id="s-model" data-model-field="modelId" ${options.length ? '' : 'disabled'}>
            ${options.length ? options.map((id) => `<option value="${esc(id)}" ${id === d.modelId ? 'selected' : ''}>${esc(id)}</option>`).join('') : '<option value="">暂无模型可选</option>'}
          </select>
        </div>
        <div class="field">
          <label>能力 <span>模型属性</span></label>
          <div class="cap-seg">
            <button class="cap-choice ${d.supportsImages ? '' : 'active'}" type="button" data-cap="text">${ICON.type} 纯文本</button>
            <button class="cap-choice ${d.supportsImages ? 'active' : ''}" type="button" data-cap="image">${ICON.image} 支持图片</button>
          </div>
          <p class="srow-help">不确定就选纯文本；切换模型后请重新确认一次能力。</p>
        </div>
        <div class="note-box">${ICON.shield}<span>Pagehand 不设服务器、不上报遥测。模型请求由扩展后台直接发往你填写的端点。</span></div>
        <button class="btn btn-primary" type="submit" style="width:100%;height:32px;margin-top:10px">
          ${ICON.key} ${state.configured ? '保存并开始新会话' : '保存配置'}
        </button>
      </form>
    </section>`;
}

function renderPrivacy() {
  settingsMain.innerHTML = `
    ${pageHead('默认安全', '决定哪些网站可以操作', '授权按站点和工具分别记录，随时可以撤回。')}
    <section class="panel-card">
      <div class="panel-card-head">
        <div><h3>网站授权</h3><p>读取你正在看的页面之外的内容、或执行页面操作前，需要先授权。</p></div>
        ${ICON.shield}
      </div>
      <div class="panel-card-body">
        ${
          state.grants.length
            ? state.grants
                .map(
                  (grant) => `<div class="grant">
                    <span class="g-main">
                      <code>${esc(grant.origin)}</code>
                      <p>${esc(TOOL_LABELS[grant.toolName] || grant.toolName)}</p>
                    </span>
                    <button class="btn btn-ghost btn-danger" type="button" data-revoke="${esc(grant.origin)}|${esc(grant.toolName)}">撤销</button>
                  </div>`,
                )
                .join('')
            : '<p class="srow-help" style="padding:14px 0">还没有站点授权。首次读取其他标签页或执行页面操作时会先问你。</p>'
        }
      </div>
    </section>
    <section class="panel-card">
      <div class="panel-card-head"><div><h3>全局边界</h3><p>这些限制优先于站点授权，不可关闭。</p></div>${ICON.lock}</div>
      <div class="panel-card-body">
        <div class="boundary"><div><b>密码、验证码与银行卡</b><p>页面提取时主动跳过，不会读取，也不会代填。</p></div>${ICON.check}</div>
        <div class="boundary"><div><b>文件上传与付款转账</b><p>这两类操作 Pagehand 不会执行。</p></div>${ICON.check}</div>
        <div class="boundary"><div><b>页面内容只发给你配置的模型</b><p>没有服务器，也不上报遥测。</p></div>${ICON.check}</div>
      </div>
    </section>`;
}

function renderAdvanced() {
  settingsMain.innerHTML = `
    ${pageHead('谨慎操作', '本地数据与诊断', '删除后无法恢复。')}
    <section class="panel-card">
      <div class="panel-card-head"><div><h3>本地数据</h3><p>会话、工具截图和页面快照都存在这台电脑的浏览器里。</p></div>${ICON.wrench}</div>
      <div class="panel-card-body">
        <div class="srow">
          <div><div class="srow-name">清除全部会话</div><div class="srow-help">删除历史会话、附件和页面快照；站点授权和模型配置会保留。</div></div>
          <button class="btn btn-outline" type="button" data-clear="1" style="color:var(--danger);border-color:rgba(176,85,78,.35)">${ICON.trash} 清除</button>
        </div>
        <div class="srow">
          <div><div class="srow-name">恢复默认偏好</div><div class="srow-help">把「打开侧边栏时」恢复为继续上次。</div></div>
          <button class="btn btn-outline" type="button" data-reset-prefs="1">${ICON.rotate} 恢复</button>
        </div>
      </div>
    </section>`;
}

function renderAbout() {
  settingsMain.innerHTML = `
    ${pageHead('Version 0.1.0', '关于 Pagehand', '一个住在浏览器侧边栏里的通用 Agent。')}
    <section class="panel-card">
      <div class="panel-card-head"><div><h3>版本信息</h3><p>本地优先，BYOK。</p></div>${ICON.info}</div>
      <div class="panel-card-body">
        <div class="about-row"><span>当前版本</span><span>0.1.0</span></div>
        <div class="about-row"><span>运行环境</span><span>Manifest V3 · 本地优先</span></div>
        <div class="about-row"><span>开源许可</span><span>MIT</span></div>
        <div class="about-row"><span>数据去向</span><span>只发给你的模型端点</span></div>
      </div>
    </section>
    <div class="about-note">Pagehand 只在你已经登录的浏览器页面里工作，不读取操作系统，也不会在后台控制其他应用。</div>`;
}

settingsNav.addEventListener('click', (event) => {
  const button = event.target.closest('[data-section]');
  if (!button) return;
  state.settingsSection = button.dataset.section;
  renderSettingsNav();
  renderSettings();
  settingsMain.scrollTop = 0;
});

settingsMain.addEventListener('click', (event) => {
  const preset = event.target.closest('[data-preset]');
  if (preset) {
    const found = PRESETS.find((item) => item.id === preset.dataset.preset);
    if (!found) return;
    const d = state.modelDraft;
    d.preset = found.id;
    if (found.id !== 'custom') {
      d.baseUrl = found.baseUrl;
      d.modelId = found.modelId;
    }
    d.models = [];
    d.fetched = false;
    d.error = null;
    renderModelSection();
    return;
  }

  if (event.target.closest('[data-eye]')) {
    state.modelDraft.showKey = !state.modelDraft.showKey;
    renderModelSection();
    return;
  }

  if (event.target.closest('[data-fetch]')) {
    fetchModels();
    return;
  }

  const cap = event.target.closest('[data-cap]');
  if (cap) {
    state.modelDraft.supportsImages = cap.dataset.cap === 'image';
    renderModelSection();
    return;
  }

  const startup = event.target.closest('[data-startup]');
  if (startup) {
    state.startup = startup.dataset.startup;
    renderGeneral();
    setSettingsNotice('打开方式已更新');
    return;
  }

  const revoke = event.target.closest('[data-revoke]');
  if (revoke) {
    const [origin, toolName] = revoke.dataset.revoke.split('|');
    state.grants = state.grants.filter(
      (grant) => !(grant.origin === origin && grant.toolName === toolName),
    );
    renderPrivacy();
    setSettingsNotice(`已撤销 ${origin} 的授权`);
    return;
  }

  if (event.target.closest('[data-clear]')) {
    openConfirm({
      title: '清除所有会话？',
      text: '本机保存的会话历史、附件和页面快照会被永久删除，此操作无法撤销。站点授权与模型配置会保留。',
      label: '确认清除',
      onOk: clearLocalData,
    });
    return;
  }

  if (event.target.closest('[data-reset-prefs]')) {
    state.startup = 'resume';
    renderGeneral();
    setSettingsNotice('已恢复默认偏好');
  }
});

settingsMain.addEventListener('input', (event) => {
  const field = event.target.dataset.modelField;
  if (!field || !state.modelDraft) return;
  state.modelDraft[field] = event.target.value;
  if (field === 'baseUrl' || field === 'apiKey') {
    state.modelDraft.models = [];
    state.modelDraft.fetched = false;
  }
});

settingsMain.addEventListener('change', (event) => {
  const field = event.target.dataset.modelField;
  if (field === 'modelId' && state.modelDraft) state.modelDraft.modelId = event.target.value;
});

settingsMain.addEventListener('submit', (event) => {
  if (!event.target.matches('[data-model-form]')) return;
  event.preventDefault();
  saveModel();
});

async function fetchModels() {
  const d = state.modelDraft;
  if (!d) return;
  if (!/^https?:\/\//i.test(d.baseUrl.trim())) {
    d.error = 'Base URL 需要以 http:// 或 https:// 开头。';
    renderModelSection();
    return;
  }
  if (d.apiKey.trim().length < 8) {
    d.error = 'API Key 看起来太短，请检查是否粘贴完整。';
    renderModelSection();
    return;
  }

  d.error = null;
  d.loading = true;
  renderModelSection();
  await sleep(850);
  d.models = PRESET_MODELS[d.preset] || ['custom-model'];
  d.modelId = d.models.includes(d.modelId) ? d.modelId : d.models[0];
  d.fetched = true;
  d.loading = false;
  renderModelSection();
  setSettingsNotice(`已获取 ${d.models.length} 个模型`);
}

function saveModel() {
  const d = state.modelDraft;
  if (!d) return;
  if (!/^https?:\/\//i.test(d.baseUrl.trim())) {
    d.error = 'Base URL 需要以 http:// 或 https:// 开头。';
    renderModelSection();
    return;
  }
  if (!d.modelId.trim()) {
    d.error = '请选择模型，没有可选项时先获取模型列表。';
    renderModelSection();
    return;
  }
  if (d.apiKey.trim().length < 8) {
    d.error = 'API Key 看起来太短，请检查是否粘贴完整。';
    renderModelSection();
    return;
  }

  state.model = {
    preset: d.preset,
    baseUrl: d.baseUrl.trim().replace(/\/+$/, ''),
    modelId: d.modelId.trim(),
    apiKey: d.apiKey.trim(),
    supportsImages: d.supportsImages,
  };
  state.configured = true;
  state.supportsImages = d.supportsImages;
  closeSettings();
  startNewThread();
  renderComposer();
  toast('模型配置已保存，已开始新会话');
}

$('#settingsBack').addEventListener('click', closeSettings);
$('#settingsDone').addEventListener('click', closeSettings);

// ───────────────────────── 确认弹窗 ─────────────────────────
let confirmAction = null;

function openConfirm({ title, text, label, onOk }) {
  confirmTitle.textContent = title;
  confirmText.textContent = text;
  $('#confirmOk').textContent = label || '确认';
  confirmAction = onOk;
  confirmBackdrop.classList.add('open');
}

function closeConfirm() {
  confirmBackdrop.classList.remove('open');
  confirmAction = null;
}

$('#confirmCancel').addEventListener('click', closeConfirm);
$('#confirmOk').addEventListener('click', () => {
  const action = confirmAction;
  closeConfirm();
  action?.();
});

function clearLocalData() {
  state.sessions = [];
  state.currentId = null;
  state.currentTitle = '新任务';
  state.lastRun = null;
  state.editingSession = null;
  state.confirmDelete = null;
  startNewThread();
  setSettingsNotice('本地数据已清除');
  toast('本地会话数据已清除');
}

// ───────────────────────── 新会话 / 种子会话 ─────────────────────────
function startNewThread() {
  state.runSeq += 1;
  state.abort = true;
  state.busy = false;
  state.capturing = false;
  state.pending = null;
  state.attachments = [];
  state.composerError = null;
  state.currentId = null;
  state.currentTitle = '新任务';
  state.lastRun = null;
  state.activeRunEl = null;
  thread.innerHTML = '';
  renderPending();
  clearComposer();
  updateTaskHeader('idle');
  switchState('home');
  renderComposer();
}

function seedCompleted(kind, prompt) {
  const data = RUNS[kind] || RUNS.summary;
  const pageLabel =
    kind === 'compare'
      ? 'example.com · 2 个页面'
      : kind === 'fill'
        ? '招聘页 · 4 个字段'
        : '定价方案 v3 · 12.4k 字';
  state.pending = null;
  renderPending();
  thread.innerHTML = '';
  addUserMessage(prompt, [], pageLabel);
  const runEl = createRunBlock(data);
  runEl.classList.add('collapsed');
  thread.appendChild(runEl);
  const stepsEl = $('.steps', runEl);
  data.steps.forEach((step, index) => {
    const el = addStep(stepsEl, index + 1, step, 'done');
    const summary = step.ask
      ? '已填写 · hi@pagehand.app'
      : step.permission
        ? '已授权本次'
        : step.summary;
    updateStep(el, 'done', summary, step.duration || '0.6s');
  });
  finishRunHeader(runEl, data);
  renderAnswer(runEl, data.answer, data);
  state.lastRun = buildLastRun(data, prompt);
  state.lastRun.status = 'done';
  updateTaskHeader('done', data.steps.length, data.steps.length);
  thread.scrollTop = 0;
}

// ───────────────────────── 发送 ─────────────────────────
function titleFromPrompt(text) {
  return [...text.replace(/\s+/g, ' ').trim()].slice(0, 20).join('') || '新任务';
}

function detectKind(text) {
  if (/大纲|结构/.test(text)) return 'outline';
  if (/对比|标签页/.test(text)) return 'compare';
  if (/填|表单|提交/.test(text)) return 'fill';
  return 'summary';
}

function dismissPendingForNewMessage() {
  const pending = state.pending;
  if (!pending) return;
  state.pending = null;
  renderPending();
  pending.resolve({ status: 'dismissed' });
  state.runSeq += 1;
  state.abort = true;
  state.busy = false;
  const waiting = $('.step.waiting', thread) || $('.step.running', thread);
  if (waiting) updateStep(waiting, 'skipped', '未处理，已跳过', '—');
  if (state.activeRunEl && state.activeData) {
    finishRunHeader(state.activeRunEl, state.activeData, 'error');
  }
  updateTaskHeader('stopped');
}

function send() {
  if (state.offline) {
    toast('与后台的连接已断开，正在自动重连…');
    return;
  }
  if (state.busy && !state.pending) return;
  if (!state.configured) {
    openSettings('model');
    return;
  }

  const text = input.value.trim();
  const images = state.attachments.map((item) => item.src);
  if (!text && images.length === 0) return;

  closeContextCard(0);
  if (state.pending) dismissPendingForNewMessage();

  const firstMessage = thread.children.length === 0;
  switchState('task');

  if (firstMessage) {
    const title = titleFromPrompt(text);
    state.currentTitle = title;
    state.currentId = `s${Date.now()}`;
    state.sessions.unshift({
      id: state.currentId,
      title,
      updated: '刚刚',
      count: 2,
      source: 'fromPrompt',
      kind: detectKind(text),
    });
  } else {
    const entry = state.sessions.find((item) => item.id === state.currentId);
    if (entry) {
      entry.count += 2;
      entry.updated = '刚刚';
    }
  }

  addUserMessage(text, images, currentPageLabel());
  clearComposer();
  startRun(detectKind(text), text || '看看这张截图');
}

input.addEventListener('input', renderComposer);
input.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey) return;
  if (event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  send();
});

sendBtn.addEventListener('click', () => {
  if (state.busy && !state.pending) stopRun();
  else send();
});

// ───────────────────────── 截屏 ─────────────────────────
let captureCancel = null;

async function startCapture() {
  if (state.offline) {
    toast('与后台的连接已断开，正在自动重连…');
    return;
  }
  if (!state.supportsImages) {
    state.composerError = '当前模型不支持图片输入，请先在设置里切换到视觉模型。';
    renderComposer();
    return;
  }
  if (state.busy && !state.pending) return;
  if (state.capturing) return;
  if (state.attachments.length >= 4) {
    state.composerError = '每条消息最多 4 张图片。';
    renderComposer();
    return;
  }

  state.capturing = true;
  state.composerError = null;
  renderComposer();

  const result = await new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve('ok'), 1400);
    captureCancel = () => {
      window.clearTimeout(timer);
      resolve('cancel');
    };
  });
  captureCancel = null;
  state.capturing = false;

  if (result === 'ok') {
    state.attachments.push({ src: '../assets/hero.jpg', mimeType: 'image/jpeg' });
    renderAttachments();
    toast('截图已插入输入框');
  }
  renderComposer();
}

captureBtn.addEventListener('click', () => void startCapture());

attachmentsEl.addEventListener('click', (event) => {
  const remove = event.target.closest('[data-remove-attachment]');
  if (!remove) return;
  removeAttachment(Number(remove.dataset.removeAttachment));
});

composer.addEventListener('dragover', (event) => {
  if (Array.from(event.dataTransfer?.types ?? []).includes('Files')) event.preventDefault();
});

composer.addEventListener('drop', (event) => {
  event.preventDefault();
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (!files.length) return;
  if (!state.supportsImages) {
    state.composerError = '当前模型不支持图片输入，请先在设置里切换到视觉模型。';
    renderComposer();
    return;
  }
  if (state.attachments.length >= 4) {
    state.composerError = '每条消息最多 4 张图片。';
    renderComposer();
    return;
  }
  const file = files.find((item) => item.type.startsWith('image/'));
  if (!file) return;
  const reader = new FileReader();
  reader.addEventListener('load', () => {
    state.attachments.push({ src: String(reader.result), mimeType: file.type });
    renderAttachments();
    renderComposer();
  });
  reader.readAsDataURL(file);
});

composer.addEventListener('paste', (event) => {
  const file = Array.from(event.clipboardData?.files ?? []).find((item) =>
    item.type.startsWith('image/'),
  );
  if (!file) return;
  event.preventDefault();
  if (!state.supportsImages) {
    state.composerError = '当前模型不支持图片输入，请先在设置里切换到视觉模型。';
    renderComposer();
    return;
  }
  if (state.attachments.length >= 4) {
    state.composerError = '每条消息最多 4 张图片。';
    renderComposer();
    return;
  }
  const reader = new FileReader();
  reader.addEventListener('load', () => {
    state.attachments.push({ src: String(reader.result), mimeType: file.type });
    renderAttachments();
    renderComposer();
  });
  reader.readAsDataURL(file);
});

configCard.addEventListener('click', () => openSettings('model'));
composerHint.addEventListener('click', (event) => {
  if (event.target.closest('[data-open-model]')) openSettings('model');
});

$$('.suggest-row').forEach((row) => {
  row.addEventListener('click', () => fillPrompt(row.dataset.prompt || ''));
});

$$('[data-action]').forEach((button) => {
  button.addEventListener('click', () => {
    const action = button.dataset.action;
    if (action === 'sessions') openSheet('sessions');
    else if (action === 'trace') openSheet('trace');
    else if (action === 'settings') openSettings('general');
  });
});

$('#newThreadBtn').addEventListener('click', () => {
  startNewThread();
  toast('已开始新会话');
});

// ───────────────────────── 离线状态 ─────────────────────────
function setOffline(on) {
  state.offline = on;
  offlineBanner.classList.toggle('show', on);
  taskLayer.classList.toggle('offline-on', on && state.view === 'task');
  $('#homeConn').classList.toggle('lost', on);
  $('#homeConnText').textContent = on ? '已断开' : '已连接';
  taskDot.classList.toggle('lost', on);
  if (on) {
    taskMeta.textContent = '已断开 · 正在自动重连…';
  } else if (state.busy) {
    updateTaskHeader('running', 1, 1);
  } else if (state.lastRun) {
    updateTaskHeader('done', state.lastRun.steps.length, state.lastRun.steps.length);
  } else {
    updateTaskHeader('idle');
  }
}

$('#reconnectBtn').addEventListener('click', async () => {
  const button = $('#reconnectBtn');
  button.textContent = '重连中…';
  await sleep(900);
  setOffline(false);
  button.textContent = '立即重连';
  toast('已重新连接');
});

// ───────────────────────── 全局键盘 ─────────────────────────
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (ctxEl.classList.contains('open')) {
    closeContextCard(0);
    return;
  }
  if (confirmBackdrop.classList.contains('open')) {
    closeConfirm();
    return;
  }
  if (state.capturing) {
    captureCancel?.();
    return;
  }
  if (state.pending && !state.pending.collapsed) {
    state.pending.collapsed = true;
    renderPending();
    return;
  }
  if (settingsPage.classList.contains('open')) {
    closeSettings();
    return;
  }
  if (sessionsSheet.classList.contains('open')) {
    closeSheet('sessions');
    return;
  }
  if (traceSheet.classList.contains('open')) closeSheet('trace');
});

// ───────────────────────── 演示场景 ─────────────────────────
const DEMO_BUTTONS = $$('#demo [data-scene]');
function markDemo(scene) {
  DEMO_BUTTONS.forEach((button) => button.classList.toggle('active', button.dataset.scene === scene));
}

function resetDemo() {
  closeSettings();
  closeSheet('sessions');
  closeSheet('trace');
  closeConfirm();
  setOffline(false);
  state.runSeq += 1;
  state.abort = true;
  state.busy = false;
  state.capturing = false;
  state.pending = null;
  state.configured = true;
  state.supportsImages = true;
  state.model.supportsImages = true;
  state.attachments = [];
  state.composerError = null;
  state.currentId = 's1';
  state.currentTitle = state.sessions[0]?.title || '定价方案 v3：三处涨价';
  state.lastRun = null;
  state.activeRunEl = null;
  state.startup = 'resume';
  state.grants = [{ origin: 'https://mail.example.com', toolName: 'read_tab' }];
  state.sessions = [
    { id: 's1', title: '定价方案 v3：三处涨价', updated: '刚刚', count: 6, source: 'fromPrompt', kind: 'summary' },
    { id: 's2', title: '两个页面的退改签规则', updated: '昨天', count: 8, source: 'user', kind: 'compare' },
    { id: 's3', title: '把招聘页的信息整理成表', updated: '12 月 3 日', count: 4, source: 'ai', kind: 'fill' },
  ];
  state.editingSession = null;
  state.confirmDelete = null;
  thread.innerHTML = '';
  renderPending();
  clearComposer();
  resetContext();
  renderComposer();
  updateTaskHeader('idle');
  switchState('home', false);
  toastEl.classList.remove('show');
}

function demoTask(kind) {
  resetDemo();
  const data = RUNS[kind] || RUNS.summary;
  state.currentTitle = titleFromPrompt(data.prompt);
  state.currentId = `s${Date.now()}`;
  state.sessions.unshift({
    id: state.currentId,
    title: state.currentTitle,
    updated: '刚刚',
    count: 2,
    source: 'fromPrompt',
    kind,
  });
  switchState('task', false);
  addUserMessage(data.prompt, []);
  startRun(kind, data.prompt);
}

$('#demo').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-scene]');
  if (!button) return;
  const scene = button.dataset.scene;
  markDemo(scene);

  if (scene === 'home') {
    resetDemo();
    return;
  }
  if (scene === 'task') {
    resetDemo();
    state.currentTitle = '定价方案 v3：三处涨价';
    state.currentId = 's1';
    switchState('task', false);
    seedCompleted('summary', RUNS.summary.prompt);
    return;
  }
  if (scene === 'context') {
    resetDemo();
    state.currentTitle = '定价方案 v3：三处涨价';
    state.currentId = 's1';
    switchState('task', false);
    seedCompleted('summary', RUNS.summary.prompt);
    renderContext(0.82);
    return;
  }
  if (scene === 'permission') {
    demoTask('compare');
    return;
  }
  if (scene === 'ask') {
    demoTask('fill');
    return;
  }
  if (scene === 'sessions') {
    resetDemo();
    openSheet('sessions');
    return;
  }
  if (scene === 'trace') {
    resetDemo();
    state.currentTitle = '定价方案 v3：三处涨价';
    state.currentId = 's1';
    switchState('task', false);
    seedCompleted('summary', RUNS.summary.prompt);
    openSheet('trace');
    return;
  }
  if (scene === 'settings') {
    resetDemo();
    openSettings('general');
    return;
  }
  if (scene === 'unconfigured') {
    resetDemo();
    state.configured = false;
    renderComposer();
    switchState('home', false);
    return;
  }
  if (scene === 'offline') {
    resetDemo();
    state.currentTitle = '定价方案 v3：三处涨价';
    state.currentId = 's1';
    switchState('task', false);
    seedCompleted('summary', RUNS.summary.prompt);
    setOffline(true);
    return;
  }
  if (scene === 'reset') {
    resetDemo();
    markDemo('home');
  }
});

// ───────────────────────── 初始化 ─────────────────────────
function init() {
  state.supportsImages = state.model.supportsImages;
  state.currentTitle = state.sessions[0]?.title || '新任务';
  state.grants = [{ origin: 'https://mail.example.com', toolName: 'read_tab' }];
  resetModelDraft();

  const now = new Date();
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  $('#greet').textContent = `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${week[now.getDay()]}`;
  const hour = now.getHours();
  const salute = hour < 6 ? '夜深了' : hour < 11 ? '早上好' : hour < 18 ? '下午好' : '晚上好';
  $('#heroTitle').innerHTML = `${salute}。把这一页的<br />体力活交给我。`;

  renderAttachments();
  renderComposer();
  renderContext();
  renderSettingsNav();
  switchState('home', false);
  updateScrollButton();

  const params = new URLSearchParams(location.search);
  if (params.get('clean') === '1') document.body.classList.add('clean');
  const scene = params.get('scene');
  if (scene) {
    const button = $(`#demo [data-scene="${scene}"]`);
    if (button) button.click();
  }
  const sec = params.get('sec');
  if (sec) openSettings(sec);
}

init();