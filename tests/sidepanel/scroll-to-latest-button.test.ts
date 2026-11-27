import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScrollToLatestButton } from '@/entrypoints/sidepanel/components/ScrollToLatestButton';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = '';
});

describe('ScrollToLatestButton', () => {
  it('提供可读名称、圆形外观和自定义回底图标', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(ScrollToLatestButton, { onClick: () => {} }));
    });

    try {
      const button = container.querySelector('button');
      expect(button?.getAttribute('aria-label')).toBe('回到最新');
      expect(button?.getAttribute('title')).toBe('回到最新');
      expect(button?.className).toContain('rounded-full');
      expect(button?.querySelectorAll('svg path')).toHaveLength(3);
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('点击时触发回底动作', async () => {
    const onClick = vi.fn();
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(ScrollToLatestButton, { onClick }));
    });

    try {
      const button = container.querySelector('button');
      expect(button).not.toBeNull();
      act(() => button?.click());
      expect(onClick).toHaveBeenCalledOnce();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});
