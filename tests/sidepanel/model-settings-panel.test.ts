import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ModelSettingsPanel } from '@/entrypoints/sidepanel/components/ModelSettingsPanel';
import type { ProviderConfig } from '@/lib/ipc/protocol';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const noop = () => {};
const baseConfig: ProviderConfig = {
  presetId: 'custom',
  baseUrl: 'https://example.com/v1',
  modelId: 'm1',
  apiKey: 'sk-test-key',
};

describe('模型设置自定义请求头', () => {
  it('默认界面解释用途、会话 ID 绑定与空值规则', () => {
    const html = renderToStaticMarkup(
      createElement(ModelSettingsPanel, {
        config: baseConfig,
        onSave: noop,
        onListModels: async () => [],
      }),
    );

    expect(html).toContain('自定义请求头（可选）');
    expect(html).toContain('为什么要填');
    expect(html).toContain('同一会话保持不变，新会话换成新 ID');
    expect(html).toContain('名称或值为空的行不会发送');
    expect(html).toContain('只随备份中的「模型密钥与自定义请求头」选项保存和恢复');
    expect(html).toContain('添加请求头');
  });

  it('已有请求头回显到名称和值输入框', () => {
    const html = renderToStaticMarkup(
      createElement(ModelSettingsPanel, {
        config: {
          ...baseConfig,
          headers: [{ name: 'x-opencode-session', value: '{{sessionId}}' }],
        },
        onSave: noop,
        onListModels: async () => [],
      }),
    );

    expect(html).toContain('value="x-opencode-session"');
    expect(html).toContain('value="{{sessionId}}"');
    expect(html).toContain('aria-label="第 1 行请求头名称"');
    expect(html).toContain('aria-label="删除第 1 行请求头"');
  });

  it('保存时丢弃空行并把会话占位值交给上层', async () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    const onSave = vi.fn();
    const config: ProviderConfig = {
      ...baseConfig,
      headers: [
        { name: ' x-session ', value: '{{sessionId}}' },
        { name: 'x-empty', value: '' },
      ],
    };
    try {
      await act(() =>
        root.render(
          createElement(ModelSettingsPanel, { config, onSave, onListModels: async () => [] }),
        ),
      );
      await act(() => {
        container
          .querySelector('form')
          ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          headers: [{ name: 'x-session', value: '{{sessionId}}' }],
        }),
      );
    } finally {
      await act(() => root.unmount());
    }
  });

  it('尝试覆盖系统管理请求头时显示错误且不保存', async () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    const onSave = vi.fn();
    const config: ProviderConfig = {
      ...baseConfig,
      headers: [{ name: 'Authorization', value: 'Bearer wrong' }],
    };
    try {
      await act(() =>
        root.render(
          createElement(ModelSettingsPanel, { config, onSave, onListModels: async () => [] }),
        ),
      );
      await act(() => {
        container
          .querySelector('form')
          ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      expect(onSave).not.toHaveBeenCalled();
      expect(container.textContent).toContain('Authorization 由系统管理');
    } finally {
      await act(() => root.unmount());
    }
  });
});

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function pressKey(input: HTMLInputElement, key: string) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  input.dispatchEvent(event);
  return event;
}

function optionLabels(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('[role="option"]')).map(
    (node) => node.textContent?.trim() ?? '',
  );
}

async function renderModelPanel(config: ProviderConfig, onListModels: () => Promise<string[]>) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const onSave = vi.fn();
  await act(() =>
    root.render(
      createElement(ModelSettingsPanel, {
        config,
        onSave,
        onListModels: async () => onListModels(),
      }),
    ),
  );
  return {
    container,
    onSave,
    input: () => {
      const input = container.querySelector<HTMLInputElement>('#ph-model-id');
      if (!input) throw new Error('未找到模型输入框');
      return input;
    },
    fetchButton: () => {
      const button = container.querySelector<HTMLButtonElement>(
        'button[aria-label="获取模型列表"]',
      );
      if (!button) throw new Error('未找到获取模型按钮');
      return button;
    },
    unmount: async () => {
      await act(() => root.unmount());
      container.remove();
    },
  };
}

describe('模型设置模型选择框', () => {
  it('获取模型后保留已有输入，输入关键字可按大小写不敏感地过滤列表', async () => {
    const panel = await renderModelPanel(baseConfig, async () => [
      'deepseek-chat',
      'deepseek-reasoner',
      'gpt-4o',
    ]);
    try {
      await act(async () => {
        panel.fetchButton().click();
        await Promise.resolve();
      });

      expect(panel.input().value).toBe('m1');
      expect(panel.container.textContent).toContain('已获取 3 个');
      expect(optionLabels(panel.container)).toEqual([]);

      const input = panel.input();
      await act(async () => input.focus());
      expect(optionLabels(panel.container)).toEqual([
        'deepseek-chat',
        'deepseek-reasoner',
        'gpt-4o',
      ]);

      await act(async () => typeInto(input, 'Deepseek'));
      expect(optionLabels(panel.container)).toEqual(['deepseek-chat', 'deepseek-reasoner']);
      expect(input.getAttribute('aria-expanded')).toBe('true');

      await act(async () => typeInto(input, 'no-such-model'));
      expect(optionLabels(panel.container)).toEqual([]);
      expect(panel.container.textContent).toContain('没有匹配的模型');

      await act(async () => typeInto(input, 'deepseek'));
      await act(async () => {
        panel.container.querySelector<HTMLButtonElement>('[role="option"]')?.click();
      });
      expect(panel.input().value).toBe('deepseek-chat');
      expect(panel.container.querySelector('[role="listbox"]')).toBeNull();
    } finally {
      await panel.unmount();
    }
  });

  it('支持手动输入模型 ID，回车确认且不触发表单保存', async () => {
    const panel = await renderModelPanel({ ...baseConfig, modelId: 'old-model' }, async () => []);
    try {
      const input = panel.input();
      await act(async () => input.focus());
      await act(async () => typeInto(input, '  my-custom/model  '));

      let enterEvent: KeyboardEvent | undefined;
      await act(async () => {
        enterEvent = pressKey(input, 'Enter');
      });

      expect(enterEvent?.defaultPrevented).toBe(true);
      expect(panel.input().value).toBe('my-custom/model');
      expect(panel.container.querySelector('[role="listbox"]')).toBeNull();
      expect(panel.onSave).not.toHaveBeenCalled();

      await act(async () => {
        panel.container
          .querySelector('form')
          ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      expect(panel.onSave).toHaveBeenCalledWith(
        expect.objectContaining({ modelId: 'my-custom/model' }),
      );
    } finally {
      await panel.unmount();
    }
  });

  it('方向键在过滤结果中移动高亮，回车选中模型，Esc 关闭列表', async () => {
    const panel = await renderModelPanel(baseConfig, async () => [
      'deepseek-chat',
      'deepseek-reasoner',
      'gpt-4o',
    ]);
    try {
      await act(async () => {
        panel.fetchButton().click();
        await Promise.resolve();
      });
      const input = panel.input();
      await act(async () => input.focus());
      await act(async () => typeInto(input, 'deepseek'));

      await act(async () => pressKey(input, 'ArrowDown'));
      expect(input.getAttribute('aria-activedescendant')).toContain('option-0');
      await act(async () => pressKey(input, 'ArrowDown'));
      expect(input.getAttribute('aria-activedescendant')).toContain('option-1');
      await act(async () => pressKey(input, 'Enter'));

      expect(panel.input().value).toBe('deepseek-reasoner');
      expect(panel.container.querySelector('[role="listbox"]')).toBeNull();

      await act(async () => pressKey(panel.input(), 'ArrowDown'));
      expect(optionLabels(panel.container)).toHaveLength(3);
      await act(async () => pressKey(panel.input(), 'Escape'));
      expect(panel.container.querySelector('[role="listbox"]')).toBeNull();
      expect(panel.input().value).toBe('deepseek-reasoner');
    } finally {
      await panel.unmount();
    }
  });

  it('当前模型为空时，获取模型后默认填入第一项', async () => {
    const panel = await renderModelPanel({ ...baseConfig, modelId: '' }, async () => [
      'gpt-4o',
      'deepseek-chat',
    ]);
    try {
      await act(async () => {
        panel.fetchButton().click();
        await Promise.resolve();
      });
      expect(panel.input().value).toBe('gpt-4o');
    } finally {
      await panel.unmount();
    }
  });
});
