import { describe, expect, it } from 'vitest';
import { formatTabForModel, type TabSuccessDetails } from '@/lib/tools/tab-format';

function details(overrides: Partial<TabSuccessDetails> = {}): TabSuccessDetails {
  return {
    action: 'open',
    tab_id: 7,
    window_id: 1,
    title: '示例页面',
    url: 'https://example.com/',
    active: false,
    status: 'complete',
    navigation: 'complete',
    ...overrides,
  };
}

describe('tab 结果格式化', () => {
  it('后台打开成功时给出 tab_id 和读取下一步', () => {
    const text = formatTabForModel(details());

    expect(text).toContain('已在后台打开新标签页');
    expect(text).toContain('[tab_id=7]');
    expect(text).toContain('read_tab');
  });

  it('加载超时说明动作已执行，防止重复打开', () => {
    const text = formatTabForModel(details({ status: 'loading', navigation: 'timeout' }));

    expect(text).toContain('动作已经执行');
    expect(text).toContain('不要重复执行同一动作');
  });

  it('切换成功后提示重新 inspect', () => {
    const text = formatTabForModel(
      details({ action: 'switch', active: true, navigation: 'skipped', focused: true }),
    );

    expect(text).toContain('已切换标签页');
    expect(text).toContain('重新 inspect');
    expect(text).toContain('ref 已失效');
  });

  it('标签页关闭后要求重新列出标签页', () => {
    const text = formatTabForModel(details({ title: '', url: '', navigation: 'closed' }));

    expect(text).toContain('list_tabs');
    expect(text).toContain('不要继续使用这个 tab_id');
  });

  it('窗口聚焦失败不会把已经完成的切换说成失败', () => {
    const text = formatTabForModel(
      details({ action: 'switch', active: true, navigation: 'skipped', focused: false }),
    );

    expect(text).toContain('已切换标签页');
    expect(text).toContain('未能获得焦点');
  });

  it('清理页面标题里的控制字符', () => {
    const text = formatTabForModel(details({ title: '示例\n页面\t标题' }));

    expect(text).toContain('示例 页面 标题');
    expect(text).not.toContain('示例\n页面');
  });
});
