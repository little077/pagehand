import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSpeechRecognition } from '@/entrypoints/sidepanel/useSpeechRecognition';
import type { SpeechSessionCallbacks } from '@/lib/speech/recognition';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// 假识别会话：startRecognition 被调用时把回调抓出来，测试里手动喂 interim/final。
const mocks = vi.hoisted(() => ({
  session: null as SpeechSessionCallbacks | null,
}));

vi.mock('@/lib/speech/recognition', () => ({
  hasSpeechRecognition: () => true,
  hasOnDeviceEngine: () => false, // 走云端分支，跳过语言包下载，简化时序
  resolveRecognitionLang: () => 'cmn-Hans-CN',
  queryLanguage: async () => 'available',
  installLanguage: async () => true,
  startRecognition: (
    _lang: string,
    _mode: string,
    cb: SpeechSessionCallbacks,
  ): { stop: () => void; abort: () => void } => {
    mocks.session = cb;
    return { stop: () => {}, abort: () => {} };
  },
}));

// 麦克风一律已授权，聚焦「停止保留末句」这条逻辑。
vi.mock('@/lib/speech/permission', () => ({
  requestMicrophone: async (): Promise<string> => 'granted',
  queryMicrophoneState: async (): Promise<string> => 'granted',
}));

interface HarnessProps {
  onCommit: (text: string) => void;
  onError: (failure: string) => void;
  onRender: (value: ReturnType<typeof useSpeechRecognition>) => void;
}

function Harness({ onCommit, onError, onRender }: HarnessProps) {
  const value = useSpeechRecognition({ onCommit, onError });
  onRender(value);
  return null;
}

// 让挂起的 promise 链（interim/final 的串行队列）与 React 状态都跑完。
function flush(): Promise<void> {
  return act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

let root: Root | null = null;

async function mount(
  onCommit: (text: string) => void,
): Promise<{ current: ReturnType<typeof useSpeechRecognition> }> {
  let current!: ReturnType<typeof useSpeechRecognition>;
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      createElement(Harness, {
        onCommit,
        onError: () => {},
        onRender: (value) => {
          current = value;
        },
      }),
    );
  });
  return {
    get current() {
      return current;
    },
  };
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  mocks.session = null;
});

describe('useSpeechRecognition 停止保留末句', () => {
  it('只说了未定稿内容就停止 → 末句被提交，不丢失', async () => {
    const onCommit = vi.fn();
    const { current } = await mount(onCommit);

    await act(async () => {
      await current.start();
    });
    expect(mocks.session).not.toBeNull();

    // 说了一段但引擎还没出 final：partial 是未定稿实时内容。
    act(() => mocks.session?.onInterim('你好世界'));
    await flush();
    onCommit.mockClear();

    // 直接停止：应把这段未定稿内容落进正文。
    act(() => current.stop());
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('你好世界');
  });

  it('正常定稿后再停止 → 不重复提交', async () => {
    const onCommit = vi.fn();
    const { current } = await mount(onCommit);

    await act(async () => {
      await current.start();
    });

    // 引擎给出定稿段：经清洗后提交，并清掉预览。
    act(() => mocks.session?.onFinal('第一句话', true));
    await flush();
    expect(onCommit).toHaveBeenCalledWith('第一句话');
    onCommit.mockClear();

    // 此时已无未定稿内容，停止不应再提交任何东西。
    act(() => current.stop());
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('定稿段里的中文空格被清洗后再提交', async () => {
    const onCommit = vi.fn();
    const { current } = await mount(onCommit);

    await act(async () => {
      await current.start();
    });

    act(() => mocks.session?.onFinal('今 天 天 气', false));
    await flush();
    expect(onCommit).toHaveBeenCalledWith('今天天气');
  });
});
