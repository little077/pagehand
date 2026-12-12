// useSpeechRecognition —— sidepanel 语音输入的 React 状态机。
//
// 把 lib/speech/recognition.ts 的物理识别会话，包成一次「逻辑录音」：
// 开始 → （下载语言包）→ 持续听写 → 用户停止 / 出错结束。
//
// 关键设计（都为了体验与健壮性，不照搬任何现成实现）：
//  - 逻辑会话用一个 AbortController 统一兜底：停止、重开、卸载都会 abort 它，
//    所有在途回调与异步修正都以 signal.aborted 为准提前退出，杜绝串台与泄漏。
//  - Web Speech 引擎会在静音稍长或有 final 后自行 onend。若此刻用户仍在「录音中」
//    （没主动点停止），自动续听下一段——短暂思考不会掐断输入。续听有次数上限，
//    防止无麦克风 / 反复失败时进入重启死循环。
//  - 中间结果只作只读预览（partial），不写进可编辑区：从根上避开「边听边改被覆盖」。
//  - 每段最终结果经清洗 + 可选修正后，通过 onCommit 交上层落定，输入框始终可编辑。

import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { passthroughCorrector, type TranscriptCorrector } from '@/lib/speech/correction';
import {
  type MicrophoneOutcome,
  queryMicrophoneState,
  requestMicrophone,
} from '@/lib/speech/permission';
import {
  hasOnDeviceEngine,
  hasSpeechRecognition,
  installLanguage,
  queryLanguage,
  resolveRecognitionLang,
  type SpeechEndReason,
  type SpeechErrorKind,
  type SpeechMode,
  type SpeechSessionHandle,
  startRecognition,
} from '@/lib/speech/recognition';
import { cleanTranscript } from '@/lib/speech/transcript';

export type SpeechState = 'idle' | 'preparing' | 'listening' | 'error';

/** 上报给上层的失败：非 granted 的麦克风授权结局、识别错误（已剔除 aborted），
 *  或「侧边栏弹不出授权、已改开独立授权页」这一可恢复情形。 */
export type SpeechFailure =
  | Exclude<MicrophoneOutcome, 'granted'>
  | Exclude<SpeechErrorKind, 'aborted'>
  | 'permission-needed';

// 打开独立授权页：在普通标签页里 getUserMedia 的授权气泡挂地址栏、能正常弹出，
// 绕开侧边栏「点了不弹、直接 dismissed」的问题。授权后本扩展源被记住，回侧边栏即可用。
function openSpeechPermissionPage(): void {
  try {
    void browser.tabs.create({ url: browser.runtime.getURL('/permission.html') });
  } catch {
    // 打不开就退回手动授权，不阻断输入。
  }
}

// 单次逻辑会话最多自动续听的次数。够覆盖正常停顿，又能兜住「设备根本不可用」的死循环。
const MAX_AUTO_RESUME = 8;

// 离线语言包下载超时：本地模型下载走 Google 服务器，国内可能很慢甚至下不动。
// 超过这个时间就放弃本地、切云端继续，绝不把用户卡在「准备中」。
const INSTALL_TIMEOUT_MS = 10_000;
// 授权宽限：侧边栏点麦克风时，授权气泡可能挂到主窗口而没被注意到，getUserMedia
// 会「不报错地一直 pending」。先查权限状态，只有明确还没决定时才等待用户去点，
// 避免在「已阻止 / 无设备」时无限干等。
const MIC_GRACE_MS = 12_000;

/** 给 promise 套一个超时：超时返回 fallback，不影响原 promise 稍后完成。 */
function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

export interface UseSpeechRecognitionOptions {
  /** 识别路径，默认 auto（本地优先、云端兜底）。为将来的用户开关预留。 */
  mode?: SpeechMode;
  /** 覆盖识别语言（BCP-47）。默认取运行环境语言。 */
  locale?: string;
  /** 每段最终结果（已清洗、可选已修正）的落定回调。 */
  onCommit: (text: string) => void;
  /** 失败回调，用于内联文案与降级。 */
  onError?: (failure: SpeechFailure) => void;
  /** 注入式 AI 修正器，默认直通。签名稳定，接后台不改调用点。 */
  correct?: TranscriptCorrector;
}

export interface UseSpeechRecognitionResult {
  /** 浏览器是否支持语音输入；false 时上层应禁用 / 隐藏入口。 */
  supported: boolean;
  state: SpeechState;
  /** 当前实时中间结果（只读预览用）。 */
  partial: string;
  /** 是否处于准备或听写中。 */
  active: boolean;
  start: () => Promise<void>;
  stop: () => void;
  toggle: () => void;
}

export function useSpeechRecognition(
  options: UseSpeechRecognitionOptions,
): UseSpeechRecognitionResult {
  const { mode = 'auto', locale, onCommit, onError, correct = passthroughCorrector } = options;

  const supported = hasSpeechRecognition() && (mode === 'on-device' ? hasOnDeviceEngine() : true);
  const [state, setState] = useState<SpeechState>('idle');
  const [partial, setPartial] = useState('');
  // 镜像最新实时内容，供 stop 同步读取（state 是异步的，stop 里直接读 partial 会拿到旧值）。
  const partialRef = useRef('');
  const writePartial = useCallback((text: string) => {
    partialRef.current = text;
    setPartial(text);
  }, []);

  const controllerRef = useRef<AbortController | null>(null);
  const handleRef = useRef<SpeechSessionHandle | null>(null);
  const resumeRef = useRef(0);
  // 用 ref 镜像最新回调，避免把它们绑进 useCallback 依赖导致 start 每次渲染都换引用。
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const correctRef = useRef(correct);
  correctRef.current = correct;

  // 卸载时作废在途会话，避免组件销毁后识别仍在跑或回调仍 setState。
  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
      handleRef.current = null;
    };
  }, []);

  const stop = useCallback(() => {
    // 停止前先把「最后还没定稿的实时内容」落进正文——否则用户刚说完但引擎还没出 final
    // 的那句，会被下面的 abort + 清空一起丢掉，表现为「一点停止内容就没了」。
    const tail = cleanTranscript(partialRef.current);
    if (tail) onCommitRef.current(tail);
    writePartial('');
    // 再 abort 作废在途回调与续听，立即翻转状态，不等引擎 onend。
    controllerRef.current?.abort();
    controllerRef.current = null;
    handleRef.current = null;
    setState('idle');
  }, [writePartial]);

  const start = useCallback(async () => {
    if (!supported || controllerRef.current) return;

    // 先建会话控制器并占住 controllerRef：挡住宽限等待期间的重复点击（重复点会二次
    // getUserMedia，反而把授权气泡顶掉）。stop / 卸载都能 abort 它来取消在途等待。
    const controller = new AbortController();
    controllerRef.current = controller;
    const aborted = () => controller.signal.aborted;
    const endSession = () => {
      controller.abort();
      controllerRef.current = null;
      handleRef.current = null;
      writePartial('');
    };

    // 只在用户手势里请求一次麦克风授权。
    let permission = await requestMicrophone();
    if (aborted()) return;
    // 明确「还没决定」时，多半是授权气泡挂到主窗口没被注意到、getUserMedia 在干等：
    // 等用户去点，最多宽限一次；已阻止 / 无设备则不空等。等待可被 stop 取消。
    if (permission === 'dismissed' && (await queryMicrophoneState()) === 'prompt') {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, MIC_GRACE_MS);
        controller.signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      });
      if (aborted()) return;
      permission = await requestMicrophone();
      if (aborted()) return;
    }
    if (permission !== 'granted') {
      if (permission === 'unsupported' || permission === 'device-error') {
        setState('error');
        onErrorRef.current?.(permission);
      } else {
        // dismissed / denied：侧边栏里授权气泡常常弹不出来（MV3 已知行为）。
        // 与其让用户反复点，不如开一个独立授权页——普通标签页里气泡挂地址栏、能正常授权。
        openSpeechPermissionPage();
        setState('idle');
        onErrorRef.current?.('permission-needed');
      }
      endSession();
      return;
    }

    const lang = resolveRecognitionLang(locale);
    resumeRef.current = 0;

    // 决议本次走本地还是云端。本地优先：有引擎且语言包可用就用本地（离线免费隐私）；
    // 语言包需下载则进入 preparing 后台装、装完接着听；下载超时或不可用再退云端兜底。
    let sessionMode: 'on-device' | 'cloud' | null = null;
    if (mode !== 'cloud' && hasOnDeviceEngine()) {
      let status = await queryLanguage(lang);
      if (aborted()) return;
      if (status === 'downloadable' || status === 'downloading') {
        setState('preparing');
        // 下载走 Google 服务器，国内可能很慢或下不动——超时即放弃本地，别把人卡在「准备中」。
        const ok = await withTimeout(installLanguage(lang), INSTALL_TIMEOUT_MS, false);
        if (aborted()) return;
        status = ok ? await queryLanguage(lang) : 'unavailable';
        if (aborted()) return;
      }
      if (status === 'available') sessionMode = 'on-device';
    }
    if (sessionMode === null) {
      // 强制本地但本地不可用：明确报错，绝不悄悄退到云端。
      if (mode === 'on-device') {
        setState('error');
        onErrorRef.current?.('language-unavailable');
        endSession();
        return;
      }
      sessionMode = 'cloud';
    }

    setState('listening');

    // 串行应用 interim / final：定稿要 await 修正（异步），若与随后到达的 interim 交错，
    // 会被后到的 interim 抢先，导致刚定稿的句子和预览重复或被误删。把两类回调按到达顺序
    // 挂到同一条 promise 链上，保证「先定稿清预览、再上下一段预览」。
    let chain: Promise<void> = Promise.resolve();
    const enqueue = (work: () => void | Promise<void>) => {
      chain = chain.then(work).catch(() => {});
    };

    const beginPass = () => {
      if (aborted()) return;
      const handle = startRecognition(
        lang,
        sessionMode,
        {
          onInterim: (text) => {
            enqueue(() => {
              if (!aborted()) writePartial(text);
            });
          },
          onFinal: (raw) => {
            enqueue(async () => {
              if (aborted()) return;
              const cleaned = cleanTranscript(raw);
              if (!cleaned) return;
              const corrected = await correctRef.current(cleaned, controller.signal);
              if (aborted()) return;
              // 定稿并入正文，清掉对应的未定稿预览。
              writePartial('');
              if (corrected) onCommitRef.current(corrected);
            });
          },
          onError: (kind) => {
            if (aborted() || kind === 'aborted') return;
            setState('error');
            onErrorRef.current?.(kind);
          },
          onEnd: (reason: SpeechEndReason) => {
            if (aborted()) return;
            handleRef.current = null;
            // 引擎主动结束（静音到点 / 出 final 后收尾）且用户没停：自动续听。
            const resumeable = reason === 'silence' || reason === 'complete';
            if (resumeable && resumeRef.current < MAX_AUTO_RESUME) {
              resumeRef.current += 1;
              beginPass();
              return;
            }
            writePartial('');
            // 出错路径已置 error 并上报；其余（含续听耗尽）安静回到空闲。
            setState((s) => (s === 'error' ? 'error' : 'idle'));
          },
        },
        controller.signal,
      );

      if (!handle) {
        setState('error');
        onErrorRef.current?.('unknown');
        return;
      }
      handleRef.current = handle;
    };

    beginPass();
  }, [supported, mode, locale, writePartial]);

  const toggle = useCallback(() => {
    if (controllerRef.current) stop();
    else void start();
  }, [start, stop]);

  return {
    supported,
    state,
    partial,
    active: state === 'preparing' || state === 'listening',
    start,
    stop,
    toggle,
  };
}
