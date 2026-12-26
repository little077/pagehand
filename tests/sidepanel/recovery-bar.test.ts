import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { RecoveryBar } from '@/entrypoints/sidepanel/components/RecoveryBar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
it('只读核对和解除保护是独立操作，解除需要二次确认，可撤回', () => {
  const div = document.createElement('div');
  const root = createRoot(div);
  const onChoose = vi.fn();
  const checkpoint = {
    id: 'run',
    userId: 'u',
    calls: 2,
    write: { tool: 'interact' as const, state: 'pending' as const },
  };
  function click(label: string) {
    const button = Array.from(div.querySelectorAll('button')).find((b) => b.textContent === label);
    expect(button).toBeDefined();
    act(() => button?.click());
  }
  try {
    act(() => root.render(createElement(RecoveryBar, { checkpoint, onChoose })));
    expect(onChoose).not.toHaveBeenCalled();
    click('只读核对');
    expect(onChoose).toHaveBeenCalledWith('resume');
    click('我已核对');
    click('取消');
    expect(onChoose).toHaveBeenCalledTimes(1);
    click('我已核对');
    click('确认解除保护');
    expect(onChoose).toHaveBeenLastCalledWith('release');
  } finally {
    act(() => root.unmount());
  }
});
