import { type AssistantMessage, normalizeContext } from '@earendil-works/pi-ai';
import { stream } from '@earendil-works/pi-ai/api/openai-completions';
import { describe, expect, it } from 'vitest';
import { toPiModel } from '@/lib/agent/model';
import { publicReasoningSummary } from '@/lib/agent/reasoning-summary';

describe('模型提供的公开推理摘要', () => {
  it('真实 Chat Completions 适配器将多段公开摘要拼接，正文和其他块保持独立', async () => {
    const model = toPiModel({
      presetId: 'custom',
      baseUrl: 'https://example.invalid/v1',
      modelId: 'fixture',
      apiKey: 'fake',
    });
    const deltas = [
      { reasoning_content: '不可公开内容' },
      { reasoning_details: [{ type: 'reasoning.text', text: '不能显示' }] },
      { reasoning_details: [{ type: 'reasoning.summary', summary: '核对' }] },
      { reasoning_details: [{ type: 'reasoning.summary', summary: '列表顺序。' }] },
      { content: '这是可见正文。' },
    ];
    const body = `${deltas
      .map(
        (delta, i) =>
          'data: ' +
          JSON.stringify({
            id: 'fixture',
            model: 'fixture',
            created: 1,
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta, finish_reason: i === deltas.length - 1 ? 'stop' : null }],
          }) +
          '\n\n',
      )
      .join('')}data: [DONE]\n\n`;
    const output = stream(model, normalizeContext({ messages: [] }), {
      apiKey: 'fake',
      fetch: async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }),
    });
    const message = await output.result();
    expect(message.stopReason, message.errorMessage).toBe('stop');
    expect(publicReasoningSummary(message)).toBe('核对列表顺序。');
    expect(message.content).toContainEqual(
      expect.objectContaining({ type: 'text', text: '这是可见正文。' }),
    );
  });

  it('兼容结构化的 summary_text，拒绝返回原始思考、加密、已遮盖和损坏的块', () => {
    const summary = (signature: string, redacted = false) =>
      publicReasoningSummary({
        content: [{ type: 'thinking', thinking: '隐藏', thinkingSignature: signature, redacted }],
      } as AssistantMessage);
    const signature = JSON.stringify({
      type: 'reasoning',
      summary: [
        { type: 'summary_text', text: '公开内容' },
        { type: 'text', text: '隐藏' },
      ],
    });
    expect(summary(signature)).toBe('公开内容');
    expect(summary(signature, true)).toBeUndefined();
    expect(summary('reasoning_content')).toBeUndefined();
    expect(summary('[{"type":"reasoning.encrypted","data":"密文"}]')).toBeUndefined();
    expect(
      summary('{"type":"other","summary":[{"type":"summary_text","text":"不展示"}]}'),
    ).toBeUndefined();
  });
});
