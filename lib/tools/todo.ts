import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import type { TaskItem } from '@/lib/ipc/protocol';
import {
  MAX_TASK_TEXT,
  MAX_TASKS,
  normalizeTasks,
  renderTasks,
  setTasks,
  taskCounts,
} from './task-board';

const parameters = Type.Object({
  items: Type.Array(
    Type.Object({
      text: Type.String({
        description: '一条任务的完整描述，20 字左右；不要编号，不要写“第一步 / 接下来”这类过程词。',
        maxLength: MAX_TASK_TEXT,
      }),
      status: Type.Union(
        [Type.Literal('pending'), Type.Literal('in_progress'), Type.Literal('completed')],
        {
          description:
            'pending 未开始；in_progress 正在做（同时只能有一条）；completed 已完成且结果已经拿到。',
        },
      ),
    }),
    {
      description: `完整清单，每次传全部条目——这是覆盖，不是追加；传空数组等于清空。最多 ${MAX_TASKS} 条。`,
      maxItems: MAX_TASKS,
    },
  ),
});

interface TodoDetails {
  items: TaskItem[];
  total: number;
  done: number;
  hasCurrent: boolean;
  error?: string;
  code?: 'empty_text';
}

function errorResult(message: string, code: 'empty_text'): AgentToolResult<TodoDetails> {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
    details: { items: [], total: 0, done: 0, hasCurrent: false, error: message, code },
  };
}

export const todoTool: AgentTool<typeof parameters, TodoDetails> = {
  name: 'todo',
  label: '任务清单',
  description:
    '写或更新本次任务的任务清单，让多步骤任务有账本。' +
    '用户一次交代多件事、或步骤明显可拆（三步以上）时，先建清单再动手；只有一件事时不要用，纯问答也不要用。' +
    '每次传完整清单（覆盖），不要只传改动的那一条；最多 8 条，扁平不嵌套，不做优先级和截止时间。' +
    '同一时间只保留一条 in_progress；每完成一步立刻改成 completed，不要等全部做完再一次性勾。' +
    '用户改了目标、加了要求或砍掉某一步时，先更新清单再继续，不要沿用旧清单。' +
    '清单是给你自己跟踪进度用的：不要拿它当最终回答，也不要把“分析需求 / 理解页面”这种空动作写进去。',
  parameters,
  replay: 'never',
  async execute(_toolCallId, params): Promise<AgentToolResult<TodoDetails>> {
    const raw = params.items ?? [];
    const items = normalizeTasks(raw);
    if (raw.length > 0 && items.length === 0) {
      return errorResult('清单里每条都要有非空的 text；没有内容就不要建清单。', 'empty_text');
    }

    setTasks(items);
    const { total, done, current } = taskCounts(items);
    return {
      content: [{ type: 'text', text: renderTasks(items) }],
      details: {
        items,
        total,
        done,
        hasCurrent: current !== null,
        ...(items.length === 0 ? {} : {}),
      },
    };
  },
};
