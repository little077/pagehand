export interface PickedElement {
  selector: string;
  tag: string;
  label: string;
  text?: string;
  attributes?: Record<string, string>;
  rect: { x: number; y: number; w: number; h: number };
  inViewport: boolean;
}

export type ElementPickOverlayResult =
  | { cancelled: true; reason: 'escape' | 'cancel' | 'timeout' }
  | { cancelled: false; element: PickedElement };

interface PickCleanupHolder {
  __pagehandPickCleanup?: () => void;
  __pagehandPickAction?: (action: string) => void;
}

/**
 * 注入到页面里执行：显示选元素提示层，跟随鼠标高亮并点击选中，
 * 返回选中那一刻的元素快照（唯一选择器、文字摘录、属性、视口矩形）。
 * 默认跳过纯文字行内节点，落在它所在的块级单元上；↑ / ↓ 可在祖先链上放大或缩小范围。
 * 只读：不改页面 DOM、不触发被选元素的点击处理。函数会被序列化，不能引用模块级变量。
 */
export function pickElementOverlay(): Promise<ElementPickOverlayResult> {
  return new Promise((resolve) => {
    const holder = window as unknown as PickCleanupHolder;
    // 上一次提示层还挂着就先让它以「取消」收尾，避免两套监听器叠加。
    if (typeof holder.__pagehandPickCleanup === 'function') holder.__pagehandPickCleanup();
    document.getElementById('pagehand-element-picker')?.remove();

    const MAX_ATTRS = 16;
    const ATTR_VALUE_MAX = 200;
    const TEXT_MAX = 240;
    const LABEL_MAX = 24;
    const MAX_INLINE_CLIMB = 6;
    const INLINE_TAGS = new Set([
      'span',
      'em',
      'strong',
      'b',
      'i',
      'u',
      's',
      'small',
      'code',
      'mark',
      'label',
      'time',
      'abbr',
      'cite',
      'q',
      'sub',
      'sup',
      'font',
    ]);
    const CONTROL_SELECTOR =
      'button, a[href], summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], input, select, textarea';

    const host = document.createElement('div');
    host.id = 'pagehand-element-picker';
    host.style.cssText =
      'all:initial !important;position:fixed !important;inset:0 !important;z-index:2147483647 !important;pointer-events:auto !important;';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        .overlay {
          position: fixed; inset: 0; cursor: crosshair;
          background: rgba(22, 35, 49, 0.04);
        }
        .banner {
          position: fixed; top: 12px; left: 50%; transform: translateX(-50%);
          display: flex; align-items: center; gap: 7px; max-width: calc(100vw - 24px);
          padding: 6px 9px; border-radius: 9px; background: rgba(22, 35, 49, 0.92);
          color: #fff; font-size: 11px; line-height: 1.4; white-space: nowrap;
          font-family: "Aptos", "Segoe UI", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
          box-shadow: 0 8px 24px rgba(22, 35, 49, 0.25);
        }
        .banner .dot { width: 6px; height: 6px; border-radius: 50%; background: #8ad6a8; }
        .banner .text { overflow: hidden; text-overflow: ellipsis; }
        .banner button {
          border: 0; background: transparent; color: #fff; font: inherit; font-weight: 700;
          text-decoration: underline; text-underline-offset: 2px; padding: 0; cursor: pointer;
        }
        .highlight {
          position: fixed; display: none; pointer-events: none; box-sizing: border-box;
          border: 2px solid #4a7666; background: rgba(74, 118, 102, 0.12); border-radius: 2px;
        }
        .tooltip {
          position: fixed; display: none; align-items: baseline; gap: 6px;
          max-width: 320px; padding: 2px 6px; border-radius: 5px;
          background: rgba(22, 35, 49, 0.92); color: #fff;
          font: 11px/1.5 "SF Mono", "Cascadia Code", Consolas, monospace;
          white-space: nowrap; overflow: hidden; pointer-events: none;
        }
        .tooltip .name { overflow: hidden; text-overflow: ellipsis; }
        .tooltip .size { opacity: 0.65; flex: none; }
      </style>
      <div class="overlay"></div>
      <div class="highlight"></div>
      <div class="tooltip"><span class="name"></span><span class="size"></span></div>
      <div class="banner">
        <i class="dot"></i>
        <span class="text"></span>
        <button type="button" class="cancel">取消</button>
      </div>
    `;

    const overlay = shadow.querySelector('.overlay') as HTMLDivElement;
    const highlight = shadow.querySelector('.highlight') as HTMLDivElement;
    const tooltip = shadow.querySelector('.tooltip') as HTMLDivElement;
    const tooltipName = shadow.querySelector('.tooltip .name') as HTMLSpanElement;
    const tooltipSize = shadow.querySelector('.tooltip .size') as HTMLSpanElement;
    const bannerText = shadow.querySelector('.banner .text') as HTMLSpanElement;
    const cancel = shadow.querySelector('.cancel') as HTMLButtonElement;
    bannerText.textContent = '选元素 · 点击确认，↑↓ 调整范围，Esc 取消';

    const normalize = (value: string): string => value.replace(/\s+/g, ' ').trim();
    const cut = (value: string, max: number): string => {
      const chars = Array.from(value);
      return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : value;
    };
    const escapeId = (value: string): string => {
      if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
      return value.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`);
    };

    const uniqueIdSelector = (el: Element): string | null => {
      if (!el.id) return null;
      const selector = `#${escapeId(el.id)}`;
      try {
        return document.querySelectorAll(selector).length === 1 ? selector : null;
      } catch {
        return null;
      }
    };

    /** 唯一 CSS 选择器：唯一 id → 锚到唯一 id 祖先 → nth-of-type 链 → 兜底 nth-child 绝对路径。 */
    const selectorFor = (el: Element): string => {
      const ownId = uniqueIdSelector(el);
      if (ownId) return ownId;

      const parts: string[] = [];
      let node: Element | null = el;
      while (node && node !== document.body && node !== document.documentElement) {
        const current: Element = node;
        if (current !== el) {
          const anchor = uniqueIdSelector(current);
          if (anchor) {
            parts.unshift(anchor);
            break;
          }
        }
        const parent: Element | null = current.parentElement;
        if (!parent) break;
        const tag = current.tagName.toLowerCase();
        const sameTag = Array.from(parent.children).filter(
          (child) => child.tagName === current.tagName,
        );
        parts.unshift(
          sameTag.length > 1 ? `${tag}:nth-of-type(${sameTag.indexOf(current) + 1})` : tag,
        );
        node = parent;
      }
      if (node === document.body) parts.unshift('body');
      const candidate = parts.join(' > ');
      try {
        if (candidate && document.querySelectorAll(candidate).length === 1) return candidate;
      } catch {
        // 选择器语法不成立时落到绝对路径。
      }

      const fallback: string[] = [];
      node = el;
      while (node && node !== document.body && node !== document.documentElement) {
        const parent: Element | null = node.parentElement;
        if (!parent) break;
        const index = Array.from(parent.children).indexOf(node) + 1;
        fallback.unshift(`${node.tagName.toLowerCase()}:nth-child(${index})`);
        node = parent;
      }
      return `body > ${fallback.join(' > ')}`;
    };

    const attributesFor = (el: Element): Record<string, string> => {
      const attributes: Record<string, string> = {};
      let count = 0;
      for (const attr of Array.from(el.attributes)) {
        if (count >= MAX_ATTRS) break;
        const name = attr.name;
        if (
          name.startsWith('data-v-') ||
          name.startsWith('__react') ||
          name.startsWith('_ngcontent')
        ) {
          continue;
        }
        attributes[name] = cut(normalize(attr.value), ATTR_VALUE_MAX);
        count += 1;
      }
      return attributes;
    };

    const snapshot = (el: Element): PickedElement => {
      const tag = el.tagName.toLowerCase();
      let rawText = '';
      try {
        // biome-ignore lint/performance/useDomNodeTextContent: 只取渲染出来的可见文字，隐藏模板里的文案不算数
        rawText = el instanceof HTMLElement ? el.innerText : (el.textContent ?? '');
      } catch {
        rawText = '';
      }
      if (!rawText) rawText = el.textContent ?? '';
      const text = normalize(rawText);

      const ariaLabel = (el.getAttribute('aria-label') ?? '').trim();
      const alt = (el.getAttribute('alt') ?? '').trim();
      const title = (el.getAttribute('title') ?? '').trim();
      const label = cut(ariaLabel || alt || text || title || tag, LABEL_MAX);

      const rect = el.getBoundingClientRect();
      const attributes = attributesFor(el);
      return {
        selector: selectorFor(el),
        tag,
        label,
        ...(text ? { text: cut(text, TEXT_MAX) } : {}),
        ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
        rect: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          w: Math.round(rect.width),
          h: Math.round(rect.height),
        },
        inViewport:
          rect.bottom > 0 &&
          rect.right > 0 &&
          rect.top < window.innerHeight &&
          rect.left < window.innerWidth,
      };
    };

    let settled = false;
    let lastRaw: Element | null = null;
    let chain: Element[] = [];
    let chainIndex = 0;
    let lastX: number | null = null;
    let lastY: number | null = null;

    /** 临时让提示层不参与命中测试，拿到鼠标下的真实页面元素；同步恢复，不触发重排。 */
    const underlyingAt = (x: number, y: number): Element | null => {
      host.style.setProperty('pointer-events', 'none', 'important');
      overlay.style.setProperty('pointer-events', 'none', 'important');
      let el: Element | null = null;
      try {
        el = document.elementFromPoint(x, y);
      } catch {
        el = null;
      }
      host.style.setProperty('pointer-events', 'auto', 'important');
      overlay.style.setProperty('pointer-events', 'auto', 'important');
      if (!el || el === host || el === document.documentElement) return null;
      return el;
    };

    /** 从命中的元素一路往上到 body；↑ 放大就是往后走，↓ 缩小是往前走。 */
    const chainFor = (raw: Element): Element[] => {
      const list: Element[] = [];
      let node: Element | null = raw;
      while (node && node !== document.documentElement) {
        list.push(node);
        node = node.parentElement;
      }
      return list;
    };

    /**
     * 默认落点：图标先归到它所在的 <svg>，可点击控件直接选中控件本身，
     * 纯文字行内节点（span/em/...）往上找到第一个块级单元，避免默认选中一小截文字。
     */
    const initialIndexFor = (raw: Element, list: Element[]): number => {
      let start: Element = raw;
      try {
        const svg = raw.closest('svg');
        if (svg && svg !== raw) start = svg;
      } catch {
        // 保持原元素。
      }
      const control = start.closest(CONTROL_SELECTOR);
      if (control) {
        const at = list.indexOf(control);
        if (at >= 0) return at;
      }
      let node: Element = start;
      for (let depth = 0; depth < MAX_INLINE_CLIMB; depth += 1) {
        const tag = node.tagName.toLowerCase();
        let display = '';
        try {
          display = window.getComputedStyle(node).display;
        } catch {
          display = '';
        }
        const inline = INLINE_TAGS.has(tag) || display === 'contents';
        if (!inline) break;
        const parent = node.parentElement;
        const at = parent ? list.indexOf(parent) : -1;
        if (!parent || at < 0) break;
        node = parent;
      }
      return Math.max(list.indexOf(node), 0);
    };

    const hideHighlight = (): void => {
      highlight.style.display = 'none';
      tooltip.style.display = 'none';
    };

    const renderTarget = (): void => {
      const target = chain[chainIndex] ?? lastRaw;
      if (!target?.isConnected) {
        hideHighlight();
        return;
      }
      const rect = target.getBoundingClientRect();
      highlight.style.display = 'block';
      highlight.style.left = `${rect.left}px`;
      highlight.style.top = `${rect.top}px`;
      highlight.style.width = `${rect.width}px`;
      highlight.style.height = `${rect.height}px`;

      const firstClass = target.classList[0];
      tooltipName.textContent = `${target.tagName.toLowerCase()}${target.id ? `#${target.id}` : ''}${firstClass ? `.${firstClass}` : ''}`;
      tooltipSize.textContent = `${Math.round(rect.width)}×${Math.round(rect.height)}`;
      tooltip.style.display = 'flex';
      if (lastX !== null && lastY !== null) {
        let left = lastX + 12;
        let top = lastY - 30;
        if (left + 320 > window.innerWidth) left = Math.max(4, lastX - 320);
        if (top < 4) top = lastY + 16;
        tooltip.style.left = `${left}px`;
        tooltip.style.top = `${top}px`;
      }
    };

    /** 鼠标下的原始元素变了才重算默认落点；在同一个元素内抖动不会丢掉用户按 ↑↓ 调好的范围。 */
    const refreshAt = (raw: Element | null): void => {
      if (!raw) {
        lastRaw = null;
        chain = [];
        chainIndex = 0;
        hideHighlight();
        return;
      }
      if (raw !== lastRaw) {
        lastRaw = raw;
        chain = chainFor(raw);
        chainIndex = initialIndexFor(raw, chain);
      }
      renderTarget();
    };

    function onPointerMove(event: MouseEvent): void {
      lastX = event.clientX;
      lastY = event.clientY;
      refreshAt(underlyingAt(lastX, lastY));
    }

    function onScrollOrResize(): void {
      if (lastX === null || lastY === null) return;
      refreshAt(underlyingAt(lastX, lastY));
    }

    function onMouseDown(event: MouseEvent): void {
      // 不让点击落到页面输入框上抢焦点或开始拖选。
      event.preventDefault();
      event.stopPropagation();
    }

    function onBlock(event: Event): void {
      event.preventDefault();
      event.stopPropagation();
    }

    function onClick(event: MouseEvent): void {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (event.button !== 0) return;
      refreshAt(underlyingAt(event.clientX, event.clientY));
      const target = chain[chainIndex] ?? null;
      if (!target || target === host) return;
      finish({ cancelled: false, element: snapshot(target) });
    }

    /**
     * 侧边栏与页面各自的键盘事件都落到这里：取消，或沿祖先链放大 / 缩小。
     * 按钮刚点完时焦点还在侧边栏，Esc 不会发到页面，所以后台会把侧边栏收到的按键转进来。
     */
    function applyAction(action: string): void {
      if (settled) return;
      if (action === 'cancel') {
        finish({ cancelled: true, reason: 'cancel' });
        return;
      }
      if (chain.length === 0) return;
      const next =
        action === 'parent' ? chainIndex + 1 : action === 'child' ? chainIndex - 1 : chainIndex;
      if (next < 0 || next >= chain.length || next === chainIndex) return;
      chainIndex = next;
      renderTarget();
    }

    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        finish({ cancelled: true, reason: 'escape' });
        return;
      }
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      applyAction(event.key === 'ArrowUp' ? 'parent' : 'child');
    }

    const timer = window.setTimeout(() => {
      finish({ cancelled: true, reason: 'timeout' });
    }, 60_000);

    function cleanup(): void {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize, true);
      overlay.removeEventListener('pointermove', onPointerMove);
      overlay.removeEventListener('mousedown', onMouseDown);
      overlay.removeEventListener('click', onClick);
      overlay.removeEventListener('contextmenu', onBlock);
      overlay.removeEventListener('dblclick', onBlock);
      overlay.removeEventListener('auxclick', onBlock);
      cancel.removeEventListener('click', onCancel);
      host.remove();
      if (holder.__pagehandPickCleanup === cancelCurrent) delete holder.__pagehandPickCleanup;
      if (holder.__pagehandPickAction === applyAction) delete holder.__pagehandPickAction;
    }

    function finish(result: ElementPickOverlayResult): void {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    }

    function cancelCurrent(): void {
      finish({ cancelled: true, reason: 'cancel' });
    }

    function onCancel(event: Event): void {
      event.preventDefault();
      event.stopPropagation();
      cancelCurrent();
    }

    holder.__pagehandPickCleanup = cancelCurrent;
    holder.__pagehandPickAction = applyAction;
    overlay.addEventListener('pointermove', onPointerMove);
    overlay.addEventListener('mousedown', onMouseDown);
    overlay.addEventListener('click', onClick);
    overlay.addEventListener('contextmenu', onBlock);
    overlay.addEventListener('dblclick', onBlock);
    overlay.addEventListener('auxclick', onBlock);
    cancel.addEventListener('click', onCancel);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize, true);
    document.documentElement.appendChild(host);
  });
}
