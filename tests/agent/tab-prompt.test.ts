import { describe, expect, it } from 'vitest';
import { SYSTEM_PROMPT } from '@/lib/agent/prompt';

describe('tab 提示词规则', () => {
  it('告诉模型何时使用 tab，以及不要为了读后台页而切换', () => {
    expect(SYSTEM_PROMPT).toContain('tab（写操作）');
    expect(SYSTEM_PROMPT).toContain('只是读取后台标签页时用 read_tab');
    expect(SYSTEM_PROMPT).toContain('默认 active=false');
  });

  it('包含刷新超时、跨窗口边界和关闭边界', () => {
    expect(SYSTEM_PROMPT).toContain('不要重复刷新');
    expect(SYSTEM_PROMPT).toContain('跨窗口 switch 会改变当前窗口');
    expect(SYSTEM_PROMPT).toContain('tab 不负责关闭标签页');
  });
});
