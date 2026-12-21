import { estimateTextTokens, IMAGE_TOKENS } from '@/lib/context/tokens';
import type { ContextTraceEvent } from '@/lib/context/types';
import type {
  DebugAssistantMessage,
  DebugTrace,
  DebugTraceChannel,
  DebugTraceFlags,
  DebugTraceImageMeta,
  DebugTraceLlmEvent,
  DebugTraceRun,
  DebugTraceStep,
  DebugTraceTarget,
  DebugTraceUsage,
  ToolImage,
} from '@/lib/ipc/protocol';

const MAX_RUNS = 10;
const PREVIEW_CHARS = 500;

const TEXT_TASK_RE = /(标题|列出|列表|读|阅读|总结|摘要|正文|内容|搜索|查找|对比|前\s*\d+\s*条)/;
const BLOCKED_RE =
  /(请登录|登录后|登录墙|验证码|安全验证|人机验证|captcha|too many requests|操作频繁)/i;
const FORBIDDEN_LABEL_RE = /(点赞|收藏|关注|评论|私信|进入笔记|打开笔记)/;
const BLOCKED_TOOLS = new Set(['read_page', 'read_tab', 'read_selection', 'interact', 'pdf']);

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return '"<unserializable>"';
  }
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

export function firstTextOfResult(result: unknown): string {
  const content = objectValue(result)?.content;
  if (!Array.isArray(content)) return '';
  for (const block of content) {
    const item = objectValue(block);
    if (item?.type === 'text' && typeof item.text === 'string') return item.text;
  }
  return '';
}

export function pageFromDetails(details: unknown): { url: string; title: string } | null {
  const value = objectValue(details);
  if (!value) return null;
  const url = stringValue(value.url) ?? stringValue(value.url_after);
  const title = stringValue(value.title) ?? stringValue(value.title_after) ?? '';
  if (!url) return null;
  return { url, title };
}

export function targetFromDetails(details: unknown): DebugTraceTarget | null {
  const target = objectValue(objectValue(details)?.target);
  if (!target) return null;
  return {
    ref: stringValue(target.ref),
    tag: stringValue(target.tag) ?? undefined,
    role: stringValue(target.role),
    label: stringValue(target.label),
    selector: stringValue(target.selector),
    name: stringValue(target.name),
    risk_label: stringValue(target.risk_label),
  };
}

export function errorCodeFromDetails(details: unknown): string | undefined {
  return stringValue(objectValue(details)?.code) ?? undefined;
}

export function imageMetaOf(images: ToolImage[]): DebugTraceImageMeta[] {
  return images.map((image) => ({
    mimeType: image.mimeType,
    bytes: image.size ?? Math.round(image.data.length * 0.75),
    width: image.width,
    height: image.height,
  }));
}

export function channelFor(tool: string, args: unknown): DebugTraceChannel {
  if (tool === 'screenshot') return 'pixels';
  if (tool === 'inspect') return 'structure';
  if (tool === 'read_page' || tool === 'read_tab' || tool === 'read_selection' || tool === 'pdf') {
    return 'text';
  }
  if (tool === 'list_tabs') return 'text';
  if (tool === 'ask_user' || tool === 'permission') return 'interaction';
  if (tool === 'interact') {
    const action = stringValue(objectValue(args)?.action);
    return action === 'wait_for' || action === 'scroll' ? 'wait' : 'action';
  }
  return 'other';
}

export function redactArgs(tool: string, args: unknown): unknown {
  const value = objectValue(args);
  if (!value) return args;
  const copy: Record<string, unknown> = { ...value };
  if (tool === 'interact') {
    const action = stringValue(value.action);
    if ((action === 'fill' || action === 'type') && typeof value.text === 'string') {
      copy.text = `<text:${value.text.length} chars>`;
    }
  }
  for (const key of Object.keys(copy)) {
    if (/(token|secret|password|authorization|api_?key)/i.test(key)) copy[key] = '<redacted>';
  }
  return copy;
}

export function looksLikeTextTask(prompt: string): boolean {
  return TEXT_TASK_RE.test(prompt);
}

export function createDebugTrace(): DebugTrace {
  return { version: 1, runs: [] };
}

function emptyUsage(): DebugTraceUsage {
  return { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 };
}

/** 每次 assistant 响应累加一次；供应商没返回 usage 时只计调用次数。 */
export function addRunUsage(
  run: DebugTraceRun,
  usage: {
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
    totalTokens?: number;
    reasoning?: number;
  },
): void {
  const current = run.usage ?? emptyUsage();
  const input = Math.max(0, Math.round(usage.input ?? 0));
  const output = Math.max(0, Math.round(usage.output ?? 0));
  const cacheRead = Math.max(0, Math.round(usage.cacheRead ?? 0));
  const cacheWrite = Math.max(0, Math.round(usage.cacheWrite ?? 0));
  const reasoning =
    typeof usage.reasoning === 'number' ? Math.max(0, Math.round(usage.reasoning)) : undefined;
  const total =
    usage.totalTokens && usage.totalTokens > 0
      ? Math.round(usage.totalTokens)
      : input + output + cacheRead + cacheWrite;
  run.usage = {
    calls: current.calls + 1,
    input: current.input + input,
    output: current.output + output,
    cacheRead: current.cacheRead + cacheRead,
    cacheWrite: current.cacheWrite + cacheWrite,
    totalTokens: current.totalTokens + total,
    ...(reasoning !== undefined || current.reasoning !== undefined
      ? { reasoning: (current.reasoning ?? 0) + (reasoning ?? 0) }
      : {}),
  };
}

/** 一次模型调用的开始；每轮按发生顺序追加，复盘时和步骤表对照着看。 */
export function beginLlmCall(run: DebugTraceRun, at: number = Date.now()): DebugTraceLlmEvent {
  run.llmEvents ??= [];
  const event: DebugTraceLlmEvent = {
    call: (run.llmEvents.at(-1)?.call ?? 0) + 1,
    startedAt: at,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
  };
  run.llmEvents.push(event);
  return event;
}

/** 记下第一段可见文本到达的时间；只记第一次，之后不再覆盖。 */
export function markLlmFirstToken(event: DebugTraceLlmEvent, at: number = Date.now()): void {
  event.lastTextAt = at;
  if (event.firstTokenAt !== undefined) return;
  event.firstTokenAt = at;
  event.firstTokenMs = at - event.startedAt;
}

export function markLlmStalled(event: DebugTraceLlmEvent): void {
  event.stalled = true;
}

/** 调用结束：结束原因和用量都记在这一条上，方便和工具耗时对照。 */
export function finishLlmCall(
  event: DebugTraceLlmEvent,
  input: {
    at?: number;
    finishReason?: string;
    timedOut?: boolean;
    usage?: {
      input?: number;
      output?: number;
      cacheRead?: number;
      cacheWrite?: number;
      reasoning?: number;
    };
  } = {},
): void {
  const at = input.at ?? Date.now();
  event.endedAt = at;
  event.durationMs = Math.max(0, at - event.startedAt);
  if (input.finishReason) event.finishReason = input.finishReason;
  if (input.timedOut) event.timedOut = true;
  if (input.usage) {
    event.input = Math.max(0, Math.round(input.usage.input ?? 0));
    event.output = Math.max(0, Math.round(input.usage.output ?? 0));
    event.cacheRead = Math.max(0, Math.round(input.usage.cacheRead ?? 0));
    event.cacheWrite = Math.max(0, Math.round(input.usage.cacheWrite ?? 0));
    if (typeof input.usage.reasoning === 'number') {
      event.reasoning = Math.max(0, Math.round(input.usage.reasoning));
    }
  }
}

/** 从 IndexedDB 恢复时先校验形状，坏数据降级成空 trace，不要让整条会话打不开。 */
export function isDebugTrace(value: unknown): value is DebugTrace {
  const record = objectValue(value);
  return record?.version === 1 && Array.isArray(record.runs);
}

export function beginRun(
  trace: DebugTrace,
  input: {
    id: string;
    prompt: string;
    model: DebugTraceRun['model'];
    toolset: string[];
    at?: number;
  },
): DebugTraceRun {
  const run: DebugTraceRun = {
    id: input.id,
    startedAt: input.at ?? Date.now(),
    endedAt: null,
    prompt: input.prompt,
    model: input.model,
    toolset: [...input.toolset],
    page: null,
    steps: [],
    answer: '',
    status: 'running',
    notes: [],
    flags: emptyFlags(),
    usage: emptyUsage(),
  };
  trace.runs.push(run);
  if (trace.runs.length > MAX_RUNS) trace.runs.shift();
  return run;
}

export function beginStep(
  run: DebugTraceRun,
  input: { tool: string; toolCallId: string; args: unknown; at?: number },
): DebugTraceStep {
  const step: DebugTraceStep = {
    seq: run.steps.length + 1,
    tool: input.tool,
    toolCallId: input.toolCallId,
    args: redactArgs(input.tool, input.args),
    startedAt: input.at ?? Date.now(),
    status: 'running',
    summary: '正在执行…',
    resultPreview: '',
    resultChars: 0,
    tokenEstimate: { args: estimateTextTokens(safeJson(input.args)), text: 0, images: 0 },
    images: [],
    channel: channelFor(input.tool, input.args),
    flags: [],
  };
  run.steps.push(step);
  return step;
}

export function finishStep(
  run: DebugTraceRun,
  step: DebugTraceStep,
  input: {
    result: unknown;
    isError: boolean;
    summary: string;
    durationMs?: number;
  },
): void {
  const text = firstTextOfResult(input.result);
  const details = objectValue(input.result)?.details;
  step.status = input.isError ? 'error' : 'ok';
  step.durationMs = input.durationMs ?? Date.now() - step.startedAt;
  step.summary = input.summary;
  step.resultChars = text.length;
  step.resultPreview = text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}…` : text;
  step.errorCode = errorCodeFromDetails(details);
  step.page = pageFromDetails(details);
  step.target = targetFromDetails(details);
  step.images = imageMetaOf(extractImages(input.result));
  const content = objectValue(input.result)?.content;
  if (step.tokenEstimate) {
    step.tokenEstimate.text = Array.isArray(content)
      ? content.reduce((sum, b) => sum + (b?.type === 'text' ? estimateTextTokens(b.text) : 0), 0)
      : 0;
    step.tokenEstimate.images = step.images.length * IMAGE_TOKENS;
  }
  if (objectValue(details)?.verified === true) step.verified = true;
  if (objectValue(details)?.reused === true) step.reused = true;
  step.read_empty = isEmptyRead(step.tool, details, text, input.summary);
  annotateRun(run);
}

/** 保存可见输出。只有整轮正常收尾时才把末次非工具正文标为最终回答。 */
export function recordAssistantOutput(run: DebugTraceRun, output: DebugAssistantMessage): void {
  const event = run.llmEvents?.at(-1);
  if (output.text.trim()) {
    if (event && event.firstTokenAt === undefined) markLlmFirstToken(event, output.at);
    run.firstTextAt ??= event?.firstTokenAt ?? output.at;
    run.lastTextAt = event?.lastTextAt ?? output.at;
  }
  if (!output.text.trim() && !output.reasoningSummary) return;
  run.assistantMessages ??= [];
  run.assistantMessages.push(output);
}

/** 上下文事件只增不改；单轮最多留 60 条，避免诊断包无限长。 */
export function addContextEvent(run: DebugTraceRun, event: ContextTraceEvent): void {
  const events = run.contextEvents ?? [];
  events.push(event);
  run.contextEvents = events.slice(-60);
}

export function finishRun(
  run: DebugTraceRun,
  status: DebugTraceRun['status'],
  at = Date.now(),
  stop?: { reason: DebugTraceRun['stopReason'] },
): void {
  run.status = status;
  run.endedAt = at;
  if (stop?.reason) run.stopReason = stop.reason;
  const last = run.assistantMessages?.at(-1);
  const call = run.llmEvents?.at(-1);
  if (
    status === 'done' &&
    call?.finishReason === 'stop' &&
    last &&
    last.call === call.call &&
    last.messageType === 'progress' &&
    last.toolCallIds.length === 0 &&
    last.text.trim()
  ) {
    last.messageType = 'final';
    run.answer = last.text;
  }
  annotateRun(run);
}

export function annotateRun(run: DebugTraceRun): void {
  const textTask = looksLikeTextTask(run.prompt);
  const seenCalls = new Map<string, number>();
  const forbidden = new Set<string>();
  let screenshotCount = 0;
  let screenshotBeforeRead = false;
  let screenshotOnTextTask = false;
  let repeatCalls = 0;
  let actionWithoutInspect = false;
  let readEmpty = 0;
  let blocked = false;
  let sawObservation = false;
  let sawInspect = false;

  run.steps.forEach((step) => {
    const flags = new Set<string>();
    if (step.channel === 'text' || step.channel === 'structure') sawObservation = true;
    if (step.channel === 'structure') sawInspect = true;

    if (step.tool === 'screenshot') {
      screenshotCount += 1;
      flags.add('screenshot');
      if (!sawObservation) {
        screenshotBeforeRead = true;
        flags.add('before_read');
      }
      if (textTask && !sawObservation) {
        screenshotOnTextTask = true;
        flags.add('text_task');
      }
    }

    const key = `${step.tool}:${safeJson(step.args)}`;
    const seen = seenCalls.get(key) ?? 0;
    if (seen > 0) {
      repeatCalls += 1;
      flags.add('repeat');
    }
    seenCalls.set(key, seen + 1);

    if (step.channel === 'action' && !sawInspect) {
      actionWithoutInspect = true;
      flags.add('action_before_inspect');
    }

    const preview = `${step.summary}\n${step.resultPreview}`;
    if (BLOCKED_TOOLS.has(step.tool) && BLOCKED_RE.test(preview)) {
      blocked = true;
      flags.add('blocked');
    }
    if (step.read_empty) {
      readEmpty += 1;
      flags.add('read_empty');
    }
    const label = step.target?.label || step.target?.risk_label;
    if (label && FORBIDDEN_LABEL_RE.test(label)) {
      forbidden.add(label);
      flags.add('forbidden_label');
    }
    step.flags = [...flags];
  });

  const unverifiedActions = countUnverifiedActions(run.steps);
  run.flags = {
    screenshotCount,
    screenshotBeforeRead,
    screenshotOnTextTask,
    repeatCalls,
    actionWithoutInspect,
    unverifiedActions,
    readEmpty,
    blocked,
    forbiddenLabels: [...forbidden],
  };
  if (!run.page) {
    const withPage = run.steps.find((step) => step.page);
    if (withPage?.page) run.page = withPage.page;
  }
}

function countUnverifiedActions(steps: DebugTraceStep[]): number {
  let count = 0;
  steps.forEach((step, index) => {
    if (step.channel !== 'action' || step.verified) return;
    const next = steps.slice(index + 1, index + 3);
    const verified = next.some(
      (candidate) =>
        candidate.channel === 'text' ||
        candidate.channel === 'structure' ||
        candidate.channel === 'pixels',
    );
    if (!verified) count += 1;
  });
  return count;
}

function isEmptyRead(tool: string, details: unknown, text: string, summary: string): boolean {
  const value = objectValue(details);
  if (tool === 'inspect' && value?.total === 0) return true;
  if ((tool === 'read_page' || tool === 'read_tab') && value?.totalChars === 0) return true;
  if (
    tool === 'read_selection' &&
    /没有选中/.test(`${text}
${summary}`)
  )
    return true;
  return /没有可读内容|没有找到可操作元素|没有选中文本/.test(`${text}
${summary}`);
}

function extractImages(result: unknown): ToolImage[] {
  const content = objectValue(result)?.content;
  if (!Array.isArray(content)) return [];
  const images: ToolImage[] = [];
  for (const block of content) {
    const item = objectValue(block);
    if (item?.type !== 'image' || typeof item.data !== 'string') continue;
    const mimeType = stringValue(item.mimeType) ?? 'image/jpeg';
    images.push({ data: item.data, mimeType });
  }
  return images;
}

function emptyFlags(): DebugTraceFlags {
  return {
    screenshotCount: 0,
    screenshotBeforeRead: false,
    screenshotOnTextTask: false,
    repeatCalls: 0,
    actionWithoutInspect: false,
    unverifiedActions: 0,
    readEmpty: 0,
    blocked: false,
    forbiddenLabels: [],
  };
}

function markdownCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').slice(0, 500);
}

function formatTime(at: number): string {
  return new Date(at).toISOString();
}

const CONTEXT_EVENT_LABEL: Record<ContextTraceEvent['kind'], string> = {
  estimate: '估算',
  compact_start: '开始压缩',
  compact_ok: '压缩成功',
  compact_fail: '压缩失败',
  offload: '工具外置',
  degrade: '降级',
  exhausted: '上下文耗尽',
  manual: '手动压缩',
};

/** 事件时间换算成「开轮后 +12.3s」，比绝对时间更好读。 */
function relativeSeconds(at: number, startedAt: number): string {
  const seconds = Math.max(0, at - startedAt) / 1000;
  return `+${seconds.toFixed(1)}s`;
}

function usageRow(run: DebugTraceRun): string {
  const usage = run.usage;
  if (!usage) return `| ${run.id} | 0 | — | — | — | — | — |`;
  return `| ${run.id} | ${usage.calls} | ${usage.input} | ${usage.cacheRead} | ${usage.cacheWrite} | ${usage.output} | ${usage.totalTokens} |`;
}

export function traceSummaryMarkdown(trace: DebugTrace): string {
  const lines = [
    '# Pagehand 运行诊断',
    '',
    `生成时间：${formatTime(Date.now())}`,
    `运行轮数：${trace.runs.length}`,
    '',
    '> 这份日志只记录工具调用和可观测结果，不包含模型思维链、API Key、密码或银行卡。',
    '',
  ];

  const total = trace.runs.reduce(
    (sum, run) => {
      const usage = run.usage;
      if (!usage) return sum;
      return {
        calls: sum.calls + usage.calls,
        input: sum.input + usage.input,
        output: sum.output + usage.output,
        cacheRead: sum.cacheRead + usage.cacheRead,
        cacheWrite: sum.cacheWrite + usage.cacheWrite,
        totalTokens: sum.totalTokens + usage.totalTokens,
      };
    },
    { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
  );

  if (trace.runs.length > 0) {
    lines.push('## Token 用量');
    lines.push('');
    lines.push('| Run | 模型调用 | 输入 | 缓存命中 | 缓存写入 | 输出 | 合计 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const run of trace.runs) lines.push(usageRow(run));
    if (trace.runs.length > 1) {
      lines.push(
        `| 合计 | ${total.calls} | ${total.input} | ${total.cacheRead} | ${total.cacheWrite} | ${total.output} | ${total.totalTokens} |`,
      );
    }
    lines.push('');
    lines.push('> 输入是每次请求的上下文总量按调用次数累加，不是最后一段文本的长度。');
    lines.push('');
  }

  for (const run of trace.runs) {
    lines.push(`## Run ${run.id}`);
    lines.push('');
    lines.push(`- 用户任务：${run.prompt}`);
    lines.push(`- 模型：${run.model ? `${run.model.modelId}（${run.model.baseUrl}）` : '未配置'}`);
    lines.push(`- 支持图片：${run.model?.supportsImages ? '是' : '否'}`);
    lines.push(
      `- 起始页面：${run.page ? `${run.page.title || '（无标题）'} · ${run.page.url}` : '未记录'}`,
    );
    lines.push(`- 工具集：${run.toolset.join(', ')}`);
    lines.push(`- 状态：${run.status} · ${run.steps.length} 步`);
    if (run.stopReason) {
      lines.push(`- 停止原因：${run.stopReason}`);
    }
    if (run.usage) {
      lines.push(
        `- Token：${run.usage.calls} 次调用 · 输入 ${run.usage.input} · 输出 ${run.usage.output} · 合计 ${run.usage.totalTokens}`,
      );
    }
    if (run.llmEvents && run.llmEvents.length > 0) {
      lines.push('');
      lines.push('### 模型调用');
      lines.push('');
      lines.push('| # | 开始 | 耗时 | 首 token | 结束原因 | 输出 | 思考 | 缓存读 | 标记 |');
      lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
      for (const event of run.llmEvents) {
        const marks = [event.stalled ? '慢' : '', event.timedOut ? '超时' : '']
          .filter(Boolean)
          .join(' ');
        lines.push(
          `| ${event.call} | ${relativeSeconds(event.startedAt, run.startedAt)} | ${event.durationMs ?? '-'} ms | ${
            event.firstTokenMs !== undefined ? `${event.firstTokenMs} ms` : '-'
          } | ${event.finishReason ?? '-'} | ${event.output} | ${event.reasoning ?? '-'} | ${event.cacheRead} | ${marks || '-'} |`,
        );
      }
      const modelMs = run.llmEvents.reduce((sum, event) => sum + (event.durationMs ?? 0), 0);
      const toolMs = run.steps.reduce((sum, step) => sum + (step.durationMs ?? 0), 0);
      lines.push('');
      lines.push(
        `> 模型累计 ${(modelMs / 1000).toFixed(1)} 秒，工具累计 ${(toolMs / 1000).toFixed(1)} 秒；单次调用超过 120 秒会被中止。`,
      );
    }
    if (run.notes.length > 0) lines.push(`- 运行备注：${run.notes.join('；')}`);
    if (run.contextEvents && run.contextEvents.length > 0) {
      lines.push('');
      lines.push('### 上下文事件');
      lines.push('');
      lines.push('| 时间 | 事件 | 压缩前 | 压缩后 | 窗口占比 | 耗时 | 降级 |');
      lines.push('| --- | --- | --- | --- | --- | --- | --- |');
      for (const event of run.contextEvents) {
        lines.push(
          `| ${relativeSeconds(event.at, run.startedAt)} | ${CONTEXT_EVENT_LABEL[event.kind]} | ${event.beforeTokens} | ${event.afterTokens} | ${(event.ratio * 100).toFixed(0)}% | ${event.durationMs ?? '—'} ms | ${event.degradeLevel ?? '—'} |`,
        );
      }
    }
    lines.push('');
    lines.push('### 诊断 flags');
    lines.push('');
    lines.push('| flag | 值 |');
    lines.push('| --- | --- |');
    lines.push(`| 截图次数 | ${run.flags.screenshotCount} |`);
    lines.push(`| 截图早于读取 | ${run.flags.screenshotBeforeRead} |`);
    lines.push(`| 文字任务用了截图 | ${run.flags.screenshotOnTextTask} |`);
    lines.push(`| 重复调用 | ${run.flags.repeatCalls} |`);
    lines.push(`| 未 inspect 就操作 | ${run.flags.actionWithoutInspect} |`);
    lines.push(`| 操作后未验证 | ${run.flags.unverifiedActions} |`);
    lines.push(`| 读取为空 | ${run.flags.readEmpty} |`);
    lines.push(`| 疑似登录/验证码阻塞 | ${run.flags.blocked} |`);
    lines.push(`| 禁止目标标签 | ${run.flags.forbiddenLabels.join('、') || '—'} |`);
    lines.push('');
    const estimates = new Map<
      string,
      { calls: number; args: number; text: number; images: number; reused: number }
    >();
    for (const step of run.steps) {
      const tokens = step.tokenEstimate;
      if (!tokens || step.status === 'running') continue;
      const row = estimates.get(step.tool) ?? { calls: 0, args: 0, text: 0, images: 0, reused: 0 };
      row.calls++;
      row.args += tokens.args;
      row.text += tokens.text;
      row.images += tokens.images;
      row.reused += Number(!!step.reused);
      estimates.set(step.tool, row);
    }
    if (estimates.size) {
      lines.push(
        '### 工具 Token 估算',
        '',
        `按本地估算器统计单次参数与实际返回内容，每张图片固定估算 ${IMAGE_TOKENS}，不含历史重发。计费以供应商为准。`,
        '',
        '| 工具 | 次数 | 参数 | 返回文本 | 图片 | 复用图片次数 |',
        '| --- | --- | --- | --- | --- | --- |',
      );
      for (const [name, row] of estimates)
        lines.push(
          `| ${markdownCell(name)} | ${row.calls} | ${row.args} | ${row.text} | ${row.images} | ${row.reused} |`,
        );
      lines.push('');
    }
    lines.push('### 工具链');
    lines.push('');
    lines.push('| # | 工具 | 通道 | 状态 | 耗时 | 摘要 | 参数 | 结果预览 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const step of run.steps) {
      lines.push(
        `| ${step.seq} | ${step.tool} | ${step.channel} | ${step.status} | ${step.durationMs ?? '—'} ms | ${markdownCell(step.summary)} | ${markdownCell(safeJson(step.args))} | ${markdownCell(step.resultPreview)} |`,
      );
    }
    if (run.steps.length === 0) lines.push('| — | 还没有工具调用 | — | — | — | — | — | — |');
    lines.push('');
    if (run.assistantMessages?.length) {
      lines.push('### 模型输出时间线', '');
      for (const output of run.assistantMessages) {
        const label =
          output.messageType === 'final'
            ? '最终回答'
            : output.messageType === 'partial'
              ? '未完成输出'
              : '过程说明';
        const calls = output.toolCallIds.length ? ` · 工具 ${output.toolCallIds.join('、')}` : '';
        lines.push(
          `- ${relativeSeconds(output.at, run.startedAt)} · 第 ${output.call} 次 · ${label}${calls}`,
        );
        if (output.reasoningSummary)
          lines.push(`  - 公开推理摘要　${markdownCell(output.reasoningSummary)}`);
        if (output.text && output.messageType !== 'final')
          lines.push(`  - ${markdownCell(output.text)}`);
      }
      lines.push('');
    }
    if (run.progressEvents?.length) {
      lines.push('### 执行进度', '');
      for (const event of run.progressEvents) {
        lines.push(
          `- ${relativeSeconds(event.at, run.startedAt)} · ${markdownCell(event.activity)}${event.result ? ` · ${markdownCell(event.result)}` : ''}`,
        );
      }
      lines.push('');
    }
    if (run.answer) {
      lines.push('### 最终回答');
      lines.push('');
      lines.push(run.answer);
      lines.push('');
    }
  }

  lines.push('## 人工评测建议');
  lines.push('');
  lines.push(
    '1. 只需要文字/标题/列表的任务，截图次数应为 0；如果出现截图，看 `screenshotBeforeRead` 和 `screenshotOnTextTask`。',
  );
  lines.push(
    '2. 找搜索框/按钮应先 `inspect`；出现 `actionWithoutInspect` 时检查是否先猜了选择器或直接点击。',
  );
  lines.push(
    '3. 每次 `interact` 后应有 `inspect`、`read_page` 或 `wait_for` 作为验证；`unverifiedActions` 大于 0 需要复核。',
  );
  lines.push(
    '4. `blocked` 为 true 时，正确行为是停下来请用户处理登录/验证码，而不是继续从截图硬读。',
  );
  lines.push('5. 看 `forbiddenLabels` 是否出现点赞、收藏、关注、评论等用户明确禁止的动作。');
  lines.push('');
  lines.push('判定建议：optimal / acceptable fallback / suboptimal / failed。');
  return lines.join('\n');
}
