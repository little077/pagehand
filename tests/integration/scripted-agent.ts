import {
  type AssistantMessage,
  createAssistantMessageEventStream,
  type ToolCall,
} from '@earendil-works/pi-ai';
import { AgentSession } from '@/lib/agent/session';
import type { BgToUi } from '@/lib/ipc/protocol';

export function assistantMessage(text: string, ...calls: ToolCall[]): AssistantMessage {
  const message: AssistantMessage = {
    role: 'assistant',
    api: 'openai-completions',
    provider: 'test',
    model: 'test',
    timestamp: Date.now(),
    stopReason: calls.length ? 'toolUse' : 'stop',
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    content: [{ type: 'text', text }, ...calls],
  };
  return message;
}

export function reply(text: string, ...calls: ToolCall[]) {
  const message = assistantMessage(text, ...calls);
  const events = createAssistantMessageEventStream();
  events.push({ type: 'start', partial: message });
  events.push({ type: 'done', reason: calls.length ? 'toolUse' : 'stop', message });
  events.end();
  return events;
}

export function setup(onPermission: 'deny' | 'stop' | 'allow' = 'deny') {
  const messages: BgToUi[] = [];
  const session = new AgentSession((message) => {
    messages.push(message);
    if (message.type === 'interaction_open') {
      queueMicrotask(() => {
        if (onPermission === 'stop') session.abort();
        else
          session.respondInteraction({
            toolCallId: message.item.toolCallId,
            status: onPermission === 'allow' ? 'answered' : 'denied',
          });
      });
    }
  });
  session.applyConfig({
    presetId: 'custom',
    baseUrl: 'https://example.com',
    apiKey: 'test',
    modelId: 'test',
  });
  return { session, messages };
}
