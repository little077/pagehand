/**
 * 「读回来是空的」时给模型的解释。
 *
 * 读空本身有多种完全不同的原因，而模型看不到页面，只能靠这段文字判断下一步：
 * 是再等一会儿、换选择器、去子框架里读，还是这一块本来就没有内容。
 * 所以结论必须建立在**页面给的真实信号**上，不能靠猜。
 */

export type EmptyPageReason =
  | 'loading'
  | 'blank'
  | 'iframe_only'
  | 'shadow_only'
  | 'no_visible_text'
  | 'no_text';

export interface PageSignals {
  /** document.readyState；读取探测失败时是 unknown。 */
  readyState: string;
  /** body 的可见文本长度（innerText）。 */
  textChars: number;
  /** 页面元素总数，用来区分「空文档」和「渲染了但没有文字」。 */
  elementCount: number;
  scrollHeight: number;
  iframeCount: number;
  /** 开放的 shadow root 数量；普通注入读不到里面的文字。 */
  shadowRoots: number;
}

export interface EmptyPageVerdict {
  reason: EmptyPageReason;
  text: string;
}

interface ExplainInput {
  signals: PageSignals;
  /** 页面里内容较多的子框架数量；调用方负责把列表附在结果后面。 */
  frameCount: number;
}

const REASON_TEXT: Record<EmptyPageReason, { cause: string; next: string }> = {
  loading: {
    cause: '页面还没渲染完（readyState 不是 complete）。',
    next: '等 1–2 秒再读一次；仍为空就先 scroll(to="bottom") 或 wait_for 触发渲染，再读。',
  },
  blank: {
    cause: '文档里几乎没有元素：可能还在初始化，或者这个页面/框架本身就是空的。',
    next: '确认地址是不是你要的页面；换一个标签页用 read_tab，或让用户在浏览器里打开并登录后再试。',
  },
  iframe_only: {
    cause: '顶层页面没有可见文字，内容在子框架里。',
    next: '用下面列出的 frame_id 再读一次（read_page 带 frame_id）。',
  },
  shadow_only: {
    cause: '可见文字都在 shadow DOM 里，普通读取拿不到。',
    next: '改用 screenshot 看渲染结果；或请用户展开内容后再读。',
  },
  no_visible_text: {
    cause: '元素很多，但没有可见文字：内容可能是图片、canvas，或被弹层遮住。',
    next: '改用 screenshot；或用 selector 只读某一块。',
  },
  no_text: {
    cause: '这个范围里确实没有可见文字。',
    next: '换一个 selector，或去掉 selector 读整页。',
  },
};

function decide(input: ExplainInput): EmptyPageReason {
  const { signals } = input;
  if (signals.readyState === 'loading') return 'loading';
  if (signals.textChars === 0 && signals.elementCount <= 3) return 'blank';
  if (signals.textChars === 0 && input.frameCount > 0) return 'iframe_only';
  if (signals.textChars === 0 && signals.shadowRoots > 0) return 'shadow_only';
  if (signals.textChars === 0 && signals.elementCount > 50) return 'no_visible_text';
  return 'no_text';
}

export function describeEmptyPage(input: ExplainInput): EmptyPageVerdict {
  const reason = decide(input);
  const explain = REASON_TEXT[reason];
  const { signals } = input;
  const facts = [
    `readyState=${signals.readyState}`,
    `可见文字 ${signals.textChars} 字`,
    `元素 ${signals.elementCount} 个`,
    `页面高度 ${signals.scrollHeight}px`,
    `iframe ${signals.iframeCount} 个`,
  ].join('；');
  const lines = [
    '【读取结果为空】',
    `事实：${facts}。`,
    `可能原因：${explain.cause}`,
    `下一步：${explain.next}`,
  ];
  if (signals.textChars === 0 && signals.shadowRoots > 0 && reason !== 'shadow_only') {
    lines.push(`补充：页面里有 ${signals.shadowRoots} 个 shadow root，其中可能有读不到的正文。`);
  }
  return { reason, text: lines.join('\n') };
}
