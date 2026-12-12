// Web Speech API 的识别原语层：只做「和浏览器 SpeechRecognition 打交道」这一件事。
//
// 不引第三方封装库——Web Speech API 的可用性几乎全是坑（结果累积、句间边界、
// 静默自动结束、stop 不可靠、on-device 语言包），手写才能精确控制这些行为。
// 本层刻意保持无 React、无 DOM 组件依赖，纯逻辑、可单测。
//
// 两条识别路径：
//  - on-device（本地）：较新 Chromium 的本地引擎。首次需下载语言包，装好后完全
//    离线、免费、不出网。是否可用要运行时 `available()` 才知道——「构造函数存在」
//    不等于「能用」，部分浏览器方法都在却对所有语言返回不可用。
//  - cloud（云端）：浏览器默认识别，免下载，给没有本地引擎的环境兜底。
// 上层策略默认本地优先、云端兜底（见 useSpeechRecognition）。
//
// 一次 startRecognition 只对应「一个物理识别会话」：引擎结束（onend）即结束，
// 不在此层做自动重启。重启属于会话生命周期，放在上层 hook，便于用 AbortSignal
// 统一管理一次「录音逻辑会话」。

/** 识别路径开关。`auto` 由上层决议成具体的本地或云端后再下传。 */
export type SpeechMode = 'auto' | 'on-device' | 'cloud';

/** 一次物理会话结束的具体原因，供上层区分「静默到点自动重启」与「该停了」。 */
export type SpeechEndReason =
  // 用户或上层主动停止 / 中止
  | 'stopped'
  // 引擎在没有任何最终结果时自己结束（多为静音超时）——可安全重启
  | 'silence'
  // 已有最终结果后结束——正常收尾
  | 'complete'
  // 不可恢复的错误（紧随其后会有一次 onError）
  | 'error';

/** 归一化后的识别错误，供上层做文案与降级决策。`aborted` 不经 onError 上报。 */
export type SpeechErrorKind =
  | 'not-allowed'
  | 'no-speech'
  | 'audio-capture'
  | 'network'
  | 'language-unavailable'
  | 'aborted'
  | 'unknown';

/** on-device 语言包状态，对应 `SpeechRecognition.available()` 的返回。 */
export type LanguageAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable';

/** 一次识别会话的回调集合。 */
export interface SpeechSessionCallbacks {
  /** 实时中间结果（临时、会被后续覆盖），仅用于预览，不作为落定文本。 */
  onInterim: (text: string) => void;
  /** 一段最终结果（原始文本，未清洗）。连续识别会分多段触发。 */
  onFinal: (text: string, isSegmentBoundary: boolean) => void;
  /** 归一化错误。`aborted`（主动停止）视为正常，不经此上报。 */
  onError: (kind: SpeechErrorKind) => void;
  /** 会话结束，携带结束原因。出错时也会触发，原因记为 `error`。 */
  onEnd: (reason: SpeechEndReason) => void;
}

/** 控制一个进行中的物理会话。 */
export interface SpeechSessionHandle {
  /** 优雅停止：让引擎 flush 最后一段后结束。 */
  stop: () => void;
  /** 立即终止：丢弃挂起结果。切会话 / 卸载的兜底。 */
  abort: () => void;
}

// SpeechRecognition 的 on-device 静态方法与 processLocally 尚未进入 TypeScript
// lib.dom，这里就地声明最小结构，不污染全局命名空间。
interface SpeechAlternativeLike {
  readonly transcript: string;
}
interface SpeechResultLike {
  readonly isFinal: boolean;
  readonly 0: SpeechAlternativeLike;
  readonly length: number;
}
interface SpeechResultListLike {
  readonly length: number;
  [index: number]: SpeechResultLike;
}
interface SpeechResultEventLike {
  readonly resultIndex: number;
  readonly results: SpeechResultListLike;
}
interface SpeechErrorEventLike {
  readonly error: string;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onerror: ((event: SpeechErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
interface SpeechRecognitionCtor {
  new (): SpeechRecognitionLike;
  available?: (opts: { langs: string[]; processLocally: boolean }) => Promise<LanguageAvailability>;
  install?: (opts: { langs: string[]; processLocally: boolean }) => Promise<boolean>;
}

function getRecognitionCtor(): SpeechRecognitionCtor | undefined {
  if (typeof window === 'undefined') return undefined;
  const scope = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
}

function normalizeError(error: string): SpeechErrorKind {
  switch (error) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'not-allowed';
    case 'no-speech':
      return 'no-speech';
    case 'audio-capture':
      return 'audio-capture';
    case 'network':
      return 'network';
    case 'language-not-supported':
      return 'language-unavailable';
    case 'aborted':
      return 'aborted';
    default:
      return 'unknown';
  }
}

/** 把界面语言（BCP-47，如 zh-CN / en-US）映射成本地引擎认得的完整语言标签。
 *  本地引擎按完整标签注册语言包，简写（zh / cmn）匹配不到。 */
export function mapLangToRecognitionLang(locale: string): string {
  const lower = locale.toLowerCase();
  if (lower.startsWith('zh') || lower.startsWith('cmn')) {
    // 繁台 / 港 / 显式 Hant 走 Hant-TW，其余中文走 Hans-CN。
    if (lower.includes('tw') || lower.includes('hk') || lower.includes('hant')) {
      return 'cmn-Hant-TW';
    }
    return 'cmn-Hans-CN';
  }
  return 'en-US';
}

/** 解析本次应使用的识别语言：显式覆盖优先，否则取运行环境语言。 */
export function resolveRecognitionLang(locale?: string): string {
  const source = locale ?? (typeof navigator !== 'undefined' ? navigator.language : 'en-US');
  return mapLangToRecognitionLang(source);
}

/** 浏览器是否暴露 SpeechRecognition 构造函数。false 时上层应禁用语音入口。 */
export function hasSpeechRecognition(): boolean {
  return getRecognitionCtor() !== undefined;
}

/** 是否存在 on-device 的 available/install 静态方法。注意：方法在 ≠ 真能用，
 *  最终可用性仍要 queryLanguage 运行时确认。不能拿它当整体可用性闸门。 */
export function hasOnDeviceEngine(): boolean {
  const ctor = getRecognitionCtor();
  return typeof ctor?.available === 'function' && typeof ctor?.install === 'function';
}

/** 查询某语言的本地语言包状态；不支持 on-device 时返回 `unavailable`。 */
export async function queryLanguage(lang: string): Promise<LanguageAvailability> {
  const ctor = getRecognitionCtor();
  if (!ctor?.available) return 'unavailable';
  try {
    return await ctor.available({ langs: [lang], processLocally: true });
  } catch {
    return 'unavailable';
  }
}

/** 下载某语言的本地语言包（首次使用前）。返回是否成功。 */
export async function installLanguage(lang: string): Promise<boolean> {
  const ctor = getRecognitionCtor();
  if (!ctor?.install) return false;
  try {
    return await ctor.install({ langs: [lang], processLocally: true });
  } catch {
    return false;
  }
}

/** 启动一个物理识别会话。调用前应已决议具体 mode 并确保麦克风已授权。
 *
 *  返回 handle 用于停止；同时接受外部 AbortSignal，signal 触发时自动 abort，
 *  省去调用方手动接线。启动失败（无构造函数 / start 抛错）返回 `null` 且不触发
 *  任何回调——保证调用方拿到的非 null handle 一定对应一个真在跑的会话。
 *
 *  句间边界（isSegmentBoundary）：连续识别会把一次长录音切成多段 final，段尾
 *  带标点即视为一句结束，据此决定段间是否补空格。无标点时保守地不补，交给
 *  CJK 感知逻辑处理。 */
export function startRecognition(
  lang: string,
  mode: Exclude<SpeechMode, 'auto'>,
  cb: SpeechSessionCallbacks,
  signal?: AbortSignal,
): SpeechSessionHandle | null {
  const ctor = getRecognitionCtor();
  if (!ctor || signal?.aborted) return null;

  const rec = new ctor();
  rec.lang = lang;
  rec.continuous = true;
  rec.interimResults = true;
  try {
    rec.processLocally = mode === 'on-device';
  } catch {
    // 老引擎不认这个属性：忽略，由上层 mode 决策兜底。
  }

  let reason: SpeechEndReason = 'complete';
  let sawFinal = false;
  let ended = false;

  const finish = (endReason: SpeechEndReason) => {
    if (ended) return;
    ended = true;
    signal?.removeEventListener('abort', onAbort);
    cb.onEnd(endReason);
  };

  const onAbort = () => {
    reason = 'stopped';
    try {
      rec.abort();
    } catch {
      finish('stopped');
    }
  };

  rec.onresult = (event: SpeechResultEventLike) => {
    // results 是整个会话累积的，必须从 resultIndex 起遍历，否则重复追加历史段。
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      if (!result) continue;
      const text = result[0]?.transcript ?? '';
      if (result.isFinal) {
        sawFinal = true;
        cb.onFinal(text, /[。！？!?.;；]$/.test(text.trim()));
      } else {
        interim += text;
      }
    }
    if (interim) cb.onInterim(interim);
  };

  rec.onerror = (event: SpeechErrorEventLike) => {
    const kind = normalizeError(event.error);
    if (kind === 'aborted') return; // 主动停止，不是错误；onend 仍会兜底清理。
    reason = 'error';
    cb.onError(kind);
  };

  rec.onend = () => {
    if (reason === 'error') finish('error');
    else if (reason === 'stopped') finish('stopped');
    else if (!sawFinal) finish('silence');
    else finish('complete');
  };

  signal?.addEventListener('abort', onAbort);

  try {
    rec.start();
  } catch {
    signal?.removeEventListener('abort', onAbort);
    return null;
  }

  return {
    stop: () => {
      reason = 'stopped';
      try {
        rec.stop();
      } catch {
        finish('stopped');
      }
    },
    abort: () => {
      reason = 'stopped';
      try {
        rec.abort();
      } catch {
        finish('stopped');
      }
    },
  };
}
