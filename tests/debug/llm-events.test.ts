import { describe, expect, it } from 'vitest';
import {
  beginLlmCall,
  beginRun,
  createDebugTrace,
  finishLlmCall,
  markLlmFirstToken,
  markLlmStalled,
  traceSummaryMarkdown,
} from '@/lib/debug/trace';

function makeRun() {
  const trace = createDebugTrace();
  const run = beginRun(trace, {
    id: 'run-llm',
    prompt: '帮我画一只小猪',
    model: {
      presetId: 'custom',
      baseUrl: 'https://api.example.com/v1',
      modelId: 'slow-model',
      supportsImages: true,
    },
    toolset: ['read_page', 'inspect'],
    at: 1_000_000,
  });
  return { trace, run };
}

describe('单次模型调用事件', () => {
  it('记录耗时、首 token、结束原因和用量', () => {
    const { trace, run } = makeRun();
    const event = beginLlmCall(run, 1_000_000);
    markLlmFirstToken(event, 1_009_000);
    finishLlmCall(event, {
      at: 1_163_000,
      finishReason: 'stop',
      usage: { input: 1_170, output: 8_000, cacheRead: 44_000, cacheWrite: 0, reasoning: 7_600 },
    });

    expect(run.llmEvents).toHaveLength(1);
    expect(run.llmEvents?.[0]).toMatchObject({
      call: 1,
      durationMs: 163_000,
      firstTokenMs: 9_000,
      finishReason: 'stop',
      output: 8_000,
      reasoning: 7_600,
    });
    expect(trace.runs[0]?.llmEvents).toHaveLength(1);
  });

  it('慢与超时分别打标', () => {
    const { run } = makeRun();
    const slow = beginLlmCall(run, 1_000_000);
    markLlmStalled(slow);
    finishLlmCall(slow, { at: 1_060_000, finishReason: 'stop' });

    const timedOut = beginLlmCall(run, 1_100_000);
    markLlmStalled(timedOut);
    finishLlmCall(timedOut, { at: 1_220_000, finishReason: 'aborted', timedOut: true });

    expect(run.llmEvents?.[0]?.stalled).toBe(true);
    expect(run.llmEvents?.[0]?.timedOut).toBeUndefined();
    expect(run.llmEvents?.[1]).toMatchObject({ call: 2, timedOut: true, finishReason: 'aborted' });
  });

  it('摘要里给出模型调用表和模型/工具耗时对照', () => {
    const { trace, run } = makeRun();
    const event = beginLlmCall(run, 1_000_000);
    markLlmFirstToken(event, 1_006_300);
    finishLlmCall(event, {
      at: 1_169_700,
      finishReason: 'stop',
      usage: { input: 8_275, output: 8_485, cacheRead: 15_616 },
    });

    const markdown = traceSummaryMarkdown(trace);
    expect(markdown).toContain('### 模型调用');
    expect(markdown).toContain('| 1 |');
    expect(markdown).toContain('169700 ms');
    expect(markdown).toContain('模型累计 169.7 秒');
  });
});
