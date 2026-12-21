import type { PageRefMeta, PageRefStore } from './ref-store';
import type { PageTarget } from './target';

export type InspectHiddenReason =
  | 'display_none'
  | 'visibility_hidden'
  | 'opacity_zero'
  | 'near_transparent'
  | 'zero_size'
  | 'ancestor_hidden';

export type InspectLabelSource =
  | 'aria-labelledby'
  | 'aria-label'
  | 'label'
  | 'placeholder'
  | 'alt'
  | 'title'
  | 'text';

export type InspectKind = 'input' | 'button' | 'link' | 'container';

export interface InspectState {
  checked?: boolean;
  selected?: boolean;
  disabled?: boolean;
  readonly?: boolean;
  expanded?: boolean;
  pressed?: boolean;
  focused?: boolean;
}

export interface InspectElement {
  ref: string;
  selector: string;
  /** 给模型复用的短选择器：优先 #id / data-e2e / 共享 class，最后才是结构路径。 */
  selector_hint?: string;
  data_e2e?: string | null;
  data_e2e_attr?: 'data-e2e' | 'data-testid' | null;
  /** 本次显式检查的目标，或目标最近的可点击父级。 */
  relation?: 'target' | 'ancestor' | null;
  tag: string;
  kind: InspectKind | null;
  role: string | null;
  label: string | null;
  label_source: InspectLabelSource | null;
  text: string | null;
  value: string | null;
  placeholder: string | null;
  input_type: string | null;
  name: string | null;
  autocomplete: string | null;
  state: InspectState | null;
  visible: boolean;
  hidden_reason: InspectHiddenReason | null;
  pointer_events_none: boolean;
  covered: boolean;
  covered_by: string | null;
  in_viewport: boolean;
  rect: { x: number; y: number; w: number; h: number } | null;
}

export interface InspectRoleCount {
  role: string;
  total: number;
  visible: number;
}

export interface InspectScope {
  options?: boolean;
  selector: string | null;
  ref?: string | null;
  all?: boolean;
  text: string | null;
  frame_id: number;
}

export interface InspectSnapshot {
  title: string;
  url: string;
  scope_total: number;
  total: number;
  returned: number;
  hidden_count: number;
  covered_count: number;
  truncated: boolean;
  scope_miss: boolean;
  scope_error: string | null;
  role_counts: InspectRoleCount[];
  fingerprint: string;
  scope: InspectScope;
  elements: InspectElement[];
}

export interface InspectCollectOptions extends PageTarget {
  /** selector 匹配多个时，是否把所有匹配都作为目标返回。 */
  all?: boolean;
  text?: string | null;
  role?: string | null;
  kind?: InspectKind | null;
  inputType?: string | null;
  includeHidden?: boolean;
  options?: boolean;
  limit?: number;
  frameId?: number;
}

/**
 * 注入到页面里执行。函数会被序列化，不能引用模块级变量。
 * 只读：不点击、不聚焦、不滚动、不修改 DOM，也不读取密码框。
 */
export function collectInteractiveElements(options: InspectCollectOptions): InspectSnapshot {
  const MAX_CANDIDATES = 400;
  const DEFAULT_LIMIT = 40;
  const MAX_LIMIT = 200;
  const LABEL_MAX = 80;
  const TEXT_MAX = 120;
  const VALUE_MAX = 80;
  const NAME_MAX = 60;
  const AUTOCOMPLETE_MAX = 40;
  const COVERED_BY_MAX = 60;
  const ANCESTOR_DEPTH = 40;
  const ROLE_COUNT_MAX = 8;
  const REF_STORE_KEY = '__pagehandRefStoreV1';
  const REF_STORE_MAX = 4000;

  // 注册表挂在 isolated world 的 globalThis 上，跨多次注入保持；页面导航后自动消失。
  const holder = globalThis as unknown as Record<string, unknown>;
  let refStore = holder[REF_STORE_KEY] as PageRefStore | undefined;
  if (!refStore) {
    refStore = {
      seq: 0,
      byElement: new WeakMap<Element, string>(),
      byRef: new Map<string, WeakRef<Element>>(),
      meta: new Map<string, PageRefMeta>(),
    };
    holder[REF_STORE_KEY] = refStore;
  }

  // 长页面反复 inspect 时先回收已经被 GC 的元素，避免 meta 无限增长。
  if (refStore.byRef.size > REF_STORE_MAX) {
    for (const [ref, weak] of [...refStore.byRef]) {
      if (!weak.deref()) {
        refStore.byRef.delete(ref);
        refStore.meta.delete(ref);
      }
    }
    // 活元素太多时按插入顺序淘汰最老的；旧 ref 会变成 stale，重新 inspect 即可。
    let overflow = refStore.byRef.size - REF_STORE_MAX;
    for (const ref of refStore.byRef.keys()) {
      if (overflow <= 0) break;
      refStore.byRef.delete(ref);
      refStore.meta.delete(ref);
      overflow -= 1;
    }
  }

  const refFor = (el: Element): string => {
    const existing = refStore.byElement.get(el);
    if (existing && refStore.byRef.get(existing)?.deref() === el) return existing;
    const ref = `e${++refStore.seq}`;
    refStore.byElement.set(el, ref);
    refStore.byRef.set(ref, new WeakRef(el));
    return ref;
  };

  const normalize = (value: string): string => value.replace(/\s+/g, ' ').trim();
  const cut = (value: string, max: number): string =>
    value.length > max ? `${value.slice(0, max - 1)}…` : value;

  const escapeId = (value: string): string => {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(value);
    }
    return value.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`);
  };

  const selectorFor = (el: Element): string => {
    const path: string[] = [];
    let node: Element | null = el;
    while (node && node !== document.body && node !== document.documentElement) {
      const html = node as HTMLElement;
      if (html.id) {
        path.unshift(`#${escapeId(html.id)}`);
        return path.join(' > ');
      }
      const current: Element = node;
      const tag = current.tagName.toLowerCase();
      const parent: Element | null = current.parentElement;
      if (!parent) {
        path.unshift(tag);
        break;
      }
      const sameTag = Array.from(parent.children).filter(
        (child: Element) => child.tagName === current.tagName,
      );
      path.unshift(
        sameTag.length > 1 ? `${tag}:nth-of-type(${sameTag.indexOf(current) + 1})` : tag,
      );
      node = parent;
    }
    if (node === document.body) path.unshift('body');
    else if (node === document.documentElement) path.unshift('html');
    return path.join(' > ');
  };

  const dataE2eOf = (el: Element): { value: string; attr: 'data-e2e' | 'data-testid' } | null => {
    const e2e = el.getAttribute('data-e2e');
    if (e2e?.trim()) return { value: e2e.trim(), attr: 'data-e2e' };
    const testId = el.getAttribute('data-testid');
    if (testId?.trim()) return { value: testId.trim(), attr: 'data-testid' };
    return null;
  };

  /** 给模型复用的短选择器：优先 id / data-e2e / 共享 class，最后才用结构路径。 */
  const selectorHintFor = (el: Element): string => {
    const html = el as HTMLElement;
    if (html.id) return `#${escapeId(html.id)}`;
    const e2e = dataE2eOf(el);
    if (e2e) return `[${e2e.attr}="${e2e.value.replace(/"/g, '\\"')}"]`;
    const tag = el.tagName.toLowerCase();
    for (const cls of Array.from(el.classList).slice(0, 3)) {
      const candidate = `${tag}.${escapeId(cls)}`;
      try {
        if (document.querySelectorAll(candidate).length > 1) return cut(candidate, 180);
      } catch {
        // 忽略 class 里的特殊字符，继续试下一个。
      }
    }
    return cut(selectorFor(el), 180);
  };

  const roleFor = (el: Element): string | null => {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit;
    const editable = el.getAttribute('contenteditable');
    if (editable === '' || editable === 'true') return 'textbox';
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') {
      const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
      if (type === 'button' || type === 'submit' || type === 'reset') return 'button';
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'range') return 'slider';
      if (type === 'search') return 'searchbox';
      return 'textbox';
    }
    if (tag === 'a') return el.hasAttribute('href') ? 'link' : null;
    if (tag === 'button') return 'button';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'summary') return 'button';
    return null;
  };

  /**
   * 非语义可点容器：卡片、列表项常是带 cursor:pointer / tabindex / onclick 的 div。
   * 只按通用页面特征识别，不看站点、class 或文本内容。
   */
  const isClickableContainer = (el: Element): boolean => {
    if (!(el instanceof HTMLElement) || el.isContentEditable) return false;
    const tabindex = el.getAttribute('tabindex');
    if (tabindex !== null && Number(tabindex) >= 0) return true;
    if (el.hasAttribute('onclick') || el.onclick !== null) return true;
    const style = styleOf(el);
    return style?.cursor === 'pointer';
  };

  const kindFor = (el: Element): InspectKind | null => {
    const role = roleFor(el);
    const tag = el.tagName.toLowerCase();
    const editable = el.getAttribute('contenteditable');
    if (
      tag === 'input' ||
      tag === 'textarea' ||
      tag === 'select' ||
      editable === '' ||
      editable === 'true' ||
      role === 'textbox' ||
      role === 'searchbox' ||
      role === 'combobox'
    ) {
      return 'input';
    }
    if (tag === 'button' || tag === 'summary' || role === 'button') return 'button';
    if ((tag === 'a' && el.hasAttribute('href')) || role === 'link') return 'link';
    if (isClickableContainer(el)) return 'container';
    return null;
  };

  /** 从目标向上找最近的可点元素：语义控件或 cursor:pointer/tabindex/onclick 容器。 */
  const clickableAncestor = (el: Element): Element | null => {
    let node = el.parentElement;
    let depth = 0;
    while (node && node !== document.body && depth < 6) {
      if (kindFor(node) !== null) return node;
      node = node.parentElement;
      depth += 1;
    }
    return null;
  };

  const labelInfoFor = (
    el: Element,
  ): { value: string | null; source: InspectLabelSource | null } => {
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const parts = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
        .filter(Boolean);
      if (parts.length > 0) {
        return { value: cut(normalize(parts.join(' ')), LABEL_MAX), source: 'aria-labelledby' };
      }
    }

    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel?.trim()) {
      return { value: cut(normalize(ariaLabel), LABEL_MAX), source: 'aria-label' };
    }

    const formControl =
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement;

    if (formControl) {
      const id = el.id;
      if (id) {
        const bound = document.querySelector(`label[for="${escapeId(id)}"]`);
        const boundText = bound?.textContent?.trim();
        if (boundText) {
          return { value: cut(normalize(boundText), LABEL_MAX), source: 'label' };
        }
      }
      if (!(el instanceof HTMLSelectElement)) {
        const wrapping = el.closest('label');
        const wrappingText = wrapping?.textContent?.trim();
        if (wrappingText) {
          return { value: cut(normalize(wrappingText), LABEL_MAX), source: 'label' };
        }
      }
      const placeholder = (el as HTMLInputElement).placeholder;
      if (placeholder?.trim()) {
        return { value: cut(normalize(placeholder), LABEL_MAX), source: 'placeholder' };
      }
    }

    const alt = el.getAttribute('alt');
    if (alt?.trim()) return { value: cut(normalize(alt), LABEL_MAX), source: 'alt' };

    const title = el.getAttribute('title');
    if (title?.trim()) return { value: cut(normalize(title), LABEL_MAX), source: 'title' };

    const role = roleFor(el);
    if (
      options.options ||
      role === 'button' ||
      role === 'link' ||
      role === 'menuitem' ||
      role === 'tab'
    ) {
      const text = normalize((el.textContent ?? '').trim());
      if (text) return { value: cut(text, LABEL_MAX), source: 'text' };
    }
    if (isClickableContainer(el)) {
      const text = normalize((el.textContent ?? '').trim());
      if (text && text.length <= 240) return { value: cut(text, LABEL_MAX), source: 'text' };
    }

    return { value: null, source: null };
  };

  const textFor = (el: Element): string | null => {
    if (
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
    ) {
      return null;
    }
    const role = roleFor(el);
    const actionable =
      role === 'button' || role === 'link' || role === 'menuitem' || role === 'tab';
    if (!actionable && !isClickableContainer(el)) {
      return null;
    }
    const text = normalize(el.textContent ?? '');
    return text ? cut(text, TEXT_MAX) : null;
  };

  const valueFor = (el: Element): string | null => {
    if (el instanceof HTMLInputElement) {
      const type = (el.type || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio' || type === 'password') return null;
      const autocomplete = (el.getAttribute('autocomplete') ?? '').toLowerCase();
      const hint = `${el.name} ${el.id}`.toLowerCase();
      if (
        autocomplete.startsWith('cc-') ||
        autocomplete === 'one-time-code' ||
        /(cvv|cvc|security code|verification|one[-_ ]time|otp|passcode|验证码|password|card number|credit card|银行卡|信用卡|密码)/.test(
          hint,
        )
      ) {
        return null;
      }
      return el.value ? cut(el.value, VALUE_MAX) : null;
    }
    if (el instanceof HTMLTextAreaElement) {
      return el.value ? cut(el.value, VALUE_MAX) : null;
    }
    if (el instanceof HTMLSelectElement) {
      return el.value ? cut(el.value, VALUE_MAX) : null;
    }
    return null;
  };

  const placeholderFor = (el: Element): string | null => {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const placeholder = el.placeholder?.trim();
      return placeholder ? cut(normalize(placeholder), LABEL_MAX) : null;
    }
    return null;
  };

  const inputTypeFor = (el: Element): string | null => {
    if (!(el instanceof HTMLInputElement)) return null;
    return (el.type || 'text').toLowerCase();
  };

  const nameFor = (el: Element): string | null => {
    const name = el.getAttribute('name')?.trim();
    return name ? cut(normalize(name), NAME_MAX) : null;
  };

  const autocompleteFor = (el: Element): string | null => {
    const autocomplete = el.getAttribute('autocomplete')?.trim();
    return autocomplete ? cut(normalize(autocomplete), AUTOCOMPLETE_MAX) : null;
  };

  const stateFor = (el: Element): InspectState | null => {
    const state: InspectState = {};
    if (el instanceof HTMLInputElement) {
      if (el.type === 'checkbox' || el.type === 'radio') state.checked = el.checked;
      if (el.disabled) state.disabled = true;
      if (el.readOnly) state.readonly = true;
    }
    if (el instanceof HTMLTextAreaElement) {
      if (el.disabled) state.disabled = true;
      if (el.readOnly) state.readonly = true;
    }
    if (el instanceof HTMLSelectElement && el.disabled) state.disabled = true;
    if (
      el.getAttribute('aria-selected') === 'true' ||
      (el instanceof HTMLOptionElement && el.selected)
    )
      state.selected = true;
    if (el.getAttribute('aria-checked') === 'true') state.checked = true;
    if (el.hasAttribute('disabled') && state.disabled === undefined) state.disabled = true;
    if (el.getAttribute('aria-expanded') === 'true') state.expanded = true;
    if (el.getAttribute('aria-pressed') === 'true') state.pressed = true;
    if (document.activeElement === el) state.focused = true;
    return Object.keys(state).length > 0 ? state : null;
  };

  const styleOf = (el: Element): CSSStyleDeclaration | null => {
    try {
      return window.getComputedStyle(el);
    } catch {
      return null;
    }
  };

  const analyzeVisibility = (
    el: Element,
  ): { visible: boolean; reason: InspectHiddenReason | null; pointerEventsNone: boolean } => {
    let pointerEventsNone = false;
    let current: Element | null = el;
    let depth = 0;

    while (current && depth < ANCESTOR_DEPTH) {
      const style = styleOf(current);
      if (!style) break;
      const own = current === el;

      if (own && style.pointerEvents === 'none') pointerEventsNone = true;
      if (style.display === 'none') {
        return {
          visible: false,
          reason: own ? 'display_none' : 'ancestor_hidden',
          pointerEventsNone,
        };
      }
      if (style.visibility === 'hidden' || style.visibility === 'collapse') {
        return {
          visible: false,
          reason: own ? 'visibility_hidden' : 'ancestor_hidden',
          pointerEventsNone,
        };
      }

      const opacity = Number.parseFloat(style.opacity);
      if (Number.isFinite(opacity)) {
        if (opacity === 0) {
          return {
            visible: false,
            reason: own ? 'opacity_zero' : 'ancestor_hidden',
            pointerEventsNone,
          };
        }
        if (own && opacity <= 0.1) {
          return { visible: false, reason: 'near_transparent', pointerEventsNone };
        }
      }

      current = current.parentElement;
      depth += 1;
    }

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return { visible: false, reason: 'zero_size', pointerEventsNone };
    }
    return { visible: true, reason: null, pointerEventsNone };
  };

  const describeElement = (el: Element): string => {
    const role = roleFor(el);
    const label = labelInfoFor(el).value;
    if (role && label) return cut(`${role}「${label}」`, COVERED_BY_MAX);
    if (label) return cut(label, COVERED_BY_MAX);
    if (role) return cut(role, COVERED_BY_MAX);
    const id = (el as HTMLElement).id;
    if (id) return cut(`${el.tagName.toLowerCase()}#${id}`, COVERED_BY_MAX);
    return cut(el.tagName.toLowerCase(), COVERED_BY_MAX);
  };

  const coveredBy = (el: Element, rect: DOMRect): string | null => {
    if (typeof document.elementFromPoint !== 'function') return null;
    const x = Math.min(Math.max(rect.x + rect.width / 2, 0), window.innerWidth - 1);
    const y = Math.min(Math.max(rect.y + rect.height / 2, 0), window.innerHeight - 1);
    let top: Element | null = null;
    try {
      top = document.elementFromPoint(x, y);
    } catch {
      return null;
    }
    if (!top || top === el || el.contains(top)) return null;
    return describeElement(top);
  };

  const inViewport = (rect: DOMRect): boolean =>
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < window.innerHeight &&
    rect.left < window.innerWidth;

  const scope: InspectScope = {
    selector: options.selector ?? null,
    ref: options.ref ?? null,
    all: options.all === true,
    ...(options.options ? { options: true } : {}),
    text: options.text ?? null,
    frame_id: options.frameId ?? 0,
  };

  const empty = (scopeMiss: boolean, scopeError: string | null): InspectSnapshot => ({
    title: document.title,
    url: location.href,
    scope_total: 0,
    total: 0,
    returned: 0,
    hidden_count: 0,
    covered_count: 0,
    truncated: false,
    scope_miss: scopeMiss,
    scope_error: scopeError,
    role_counts: [],
    fingerprint: `${location.href}|0:0`,
    scope,
    elements: [],
  });

  let roots: Element[] = [];
  let allTruncated = false;
  if (options.ref) {
    const target = refStore.byRef.get(options.ref)?.deref() ?? null;
    if (!target?.isConnected) {
      return empty(true, `ref「${options.ref}」已失效，请重新 inspect 获取新的 ref。`);
    }
    roots = [target];
  } else if (options.selector) {
    if (options.all) {
      try {
        roots = Array.from(document.querySelectorAll(options.selector));
      } catch {
        return empty(true, '选择器语法无效');
      }
      if (roots.length > 50) {
        roots = roots.slice(0, 50);
        allTruncated = true;
      }
    } else {
      let root: Element | null = null;
      try {
        root = document.querySelector(options.selector);
      } catch {
        return empty(true, '选择器语法无效');
      }
      if (root) roots = [root];
    }
    if (roots.length === 0) return empty(true, null);
  } else {
    roots = [document.body];
  }

  // 只从触发器关联的浮层、内部或紧邻的列表查选项，避免回传整段 HTML。
  if (options.options) {
    const trigger = roots[0];
    if (
      !trigger ||
      roots.length !== 1 ||
      !(options.ref || options.selector) ||
      trigger === document.body ||
      trigger === document.documentElement
    )
      return empty(true, '查看选项需指定一个控件 ref 或 selector。');
    const related = new Set<Element>([trigger]);
    for (const id of [trigger.getAttribute('aria-controls'), trigger.getAttribute('aria-owns')]
      .join(' ')
      .trim()
      .split(/\s+/)
      .slice(0, 4)) {
      const menu = id && document.getElementById(id);
      if (menu) related.add(menu);
    }
    if (trigger.nextElementSibling) related.add(trigger.nextElementSibling);
    const choices = new Set<Element>();
    for (const root of related) {
      for (const item of root.querySelectorAll(
        'li,option,[role="option"],[role^="menuitem"],[role="checkbox"],[role="radio"],button,label',
      )) {
        if (
          item.querySelector('input[type=password]') ||
          item.querySelector('li') ||
          item.matches('input[type=password]')
        )
          continue;
        if (
          !normalize(item.textContent ?? item.getAttribute('aria-label') ?? '') &&
          !item.hasAttribute('aria-label')
        )
          continue;
        choices.add(item);
        if (choices.size >= 60) {
          allTruncated = true;
          break;
        }
      }
      if (allTruncated) break;
    }
    roots = [...choices];
    if (!roots.length) return empty(false, null);
  }

  const interactiveSelector = [
    'a[href]',
    'button',
    'input:not([type="hidden"]):not([type="password"])',
    'select',
    'textarea',
    'summary',
    '[contenteditable=""]',
    '[contenteditable="true"]',
    '[role="button"]',
    '[role="link"]',
    '[role="menuitem"]',
    '[role="tab"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="switch"]',
    '[role="option"]',
    '[role="combobox"]',
    '[role="textbox"]',
    '[role="searchbox"]',
    '[role="slider"]',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');

  const scopeNodes: Element[] = options.options ? [...roots] : [];
  for (const current of options.options ? [] : roots) {
    if (current.matches(interactiveSelector)) scopeNodes.push(current);
    for (const node of Array.from(current.querySelectorAll(interactiveSelector))) {
      if (!scopeNodes.includes(node)) scopeNodes.push(node);
    }
  }

  // 显式检查一个 selector/ref 时，目标本身也要能被拿到 ref：
  // 即使它不是语义控件，只要没有交互后代，就把它作为 target 返回；
  // 如果目标只是图标/子元素，再补一个最近的可点击父级。
  const relations = new Map<Element, 'target' | 'ancestor'>();
  const explicitTarget = Boolean(options.ref || options.selector);
  const targetNodes: Element[] = [];
  if (options.options) {
    for (const item of roots) relations.set(item, 'target');
  } else if (explicitTarget) {
    for (const current of roots) {
      if (current === document.body || current === document.documentElement) continue;
      const rootInteractive = current.matches(interactiveSelector) || isClickableContainer(current);
      const hasInteractiveDescendant = current.querySelector(interactiveSelector) !== null;
      const shouldAdd = options.all === true || rootInteractive || !hasInteractiveDescendant;
      if (shouldAdd) {
        if (!scopeNodes.includes(current)) targetNodes.push(current);
        relations.set(current, 'target');
      }
      if (!rootInteractive && shouldAdd) {
        const ancestor = clickableAncestor(current);
        if (ancestor && ancestor !== document.body) {
          if (!scopeNodes.includes(ancestor)) scopeNodes.unshift(ancestor);
          relations.set(ancestor, 'ancestor');
        }
      }
    }
  }
  if (targetNodes.length > 0) {
    if (options.all) scopeNodes.unshift(...targetNodes);
    else scopeNodes.unshift(...targetNodes.reverse());
  }
  // 再补一层「非语义可点容器」：卡片、列表项常是 div，没有 role 也没有 href。
  // 只收视口内、有短文字、内部没有交互元素的那种，避免把链接/按钮的包装层重复列出来。
  const MAX_CONTAINER_SCAN = 2500;
  const addedContainers = new Set<Element>();
  const hasContainerAncestor = (node: Element): boolean => {
    let parent = node.parentElement;
    let depth = 0;
    while (parent && parent !== document.body && depth < 8) {
      if (addedContainers.has(parent)) return true;
      if (isClickableContainer(parent)) {
        const text = normalize(parent.textContent ?? '');
        if (text.length >= 2 && text.length <= 240) return true;
      }
      parent = parent.parentElement;
      depth += 1;
    }
    return false;
  };
  if (!options.options && scopeNodes.length < MAX_CANDIDATES) {
    let scanned = 0;
    for (const current of roots) {
      const nodes = current.querySelectorAll('*');
      const cap = Math.min(nodes.length, MAX_CONTAINER_SCAN);
      for (let index = 0; index < cap; index += 1) {
        if (scopeNodes.length >= MAX_CANDIDATES || scanned >= MAX_CONTAINER_SCAN) break;
        scanned += 1;
        const node = nodes[index];
        if (!node || !(node instanceof HTMLElement)) continue;
        if (hasContainerAncestor(node)) continue;
        const rect = node.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        if (rect.width * rect.height < 2000) continue;
        if (
          rect.bottom <= 0 ||
          rect.right <= 0 ||
          rect.top >= window.innerHeight ||
          rect.left >= window.innerWidth
        ) {
          continue;
        }
        if (node.matches(interactiveSelector)) continue;
        const text = normalize(node.textContent ?? '');
        if (!text || text.length < 2 || text.length > 240) continue;
        if (node.closest(interactiveSelector)) continue;
        if (node.querySelector(interactiveSelector)) continue;
        if (!isClickableContainer(node)) continue;
        if (!analyzeVisibility(node).visible) continue;
        addedContainers.add(node);
        scopeNodes.push(node);
      }
    }
  }

  const cappedScope = scopeNodes.slice(0, MAX_CANDIDATES);
  const labelCache = new Map<
    Element,
    { value: string | null; source: InspectLabelSource | null }
  >();
  const labelInfoOf = (
    el: Element,
  ): { value: string | null; source: InspectLabelSource | null } => {
    const cached = labelCache.get(el);
    if (cached) return cached;
    const info = labelInfoFor(el);
    labelCache.set(el, info);
    return info;
  };

  const elements: InspectElement[] = cappedScope.map((el) => {
    const rect = el.getBoundingClientRect();
    const visibility = analyzeVisibility(el);
    const visible = visibility.visible;
    const viewport = inViewport(rect);
    const covered = visible && viewport ? coveredBy(el, rect) : null;
    const labelInfo = labelInfoOf(el);
    const ref = refFor(el);
    const selector = selectorFor(el);
    const selectorHint = selectorHintFor(el);
    const e2e = dataE2eOf(el);
    const tag = el.tagName.toLowerCase();
    const role = roleFor(el);

    refStore.meta.set(ref, {
      ref,
      selector,
      tag,
      role,
      label: labelInfo.value,
    });

    return {
      ref,
      selector,
      selector_hint: options.options && selector.length <= 500 ? selector : selectorHint,
      data_e2e: e2e?.value ?? null,
      data_e2e_attr: e2e?.attr ?? null,
      relation: relations.get(el) ?? null,
      tag,
      kind: kindFor(el),
      role,
      label: labelInfo.value,
      label_source: labelInfo.source,
      text: textFor(el),
      value: valueFor(el),
      placeholder: placeholderFor(el),
      input_type: inputTypeFor(el),
      name: nameFor(el),
      autocomplete: autocompleteFor(el),
      state: stateFor(el),
      visible,
      hidden_reason: visibility.reason,
      pointer_events_none: visibility.pointerEventsNone,
      covered: covered !== null,
      covered_by: covered,
      in_viewport: viewport,
      rect: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        w: Math.round(rect.width),
        h: Math.round(rect.height),
      },
    };
  });

  const needle = normalize(options.text ?? '').toLowerCase();
  const roleFilter = normalize(options.role ?? '').toLowerCase();
  const kindFilter = options.kind ?? null;
  const inputTypeFilter = normalize(options.inputType ?? '').toLowerCase();

  const matched = elements.filter((element) => {
    if (needle) {
      const haystack =
        `${element.label ?? ''} ${element.placeholder ?? ''} ${element.text ?? ''} ${element.name ?? ''}`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    if (kindFilter && element.kind !== kindFilter) return false;
    if (roleFilter && (element.role ?? '').toLowerCase() !== roleFilter) return false;
    if (inputTypeFilter && (element.input_type ?? '').toLowerCase() !== inputTypeFilter) {
      return false;
    }
    return true;
  });

  const includeHidden = options.options || options.includeHidden === true;
  const shown = includeHidden ? matched : matched.filter((element) => element.visible);
  const requestedLimit = Number.isFinite(options.limit) ? Math.floor(options.limit ?? 0) : 0;
  const limit = Math.min(MAX_LIMIT, Math.max(1, requestedLimit || DEFAULT_LIMIT));
  const returned = shown.slice(0, limit);
  const hiddenCount = matched.filter((element) => !element.visible).length;
  const coveredCount = matched.filter((element) => element.visible && element.covered).length;

  const roleCounts = new Map<string, { total: number; visible: number }>();
  for (const element of matched) {
    const key = element.role ?? element.tag;
    const entry = roleCounts.get(key) ?? { total: 0, visible: 0 };
    entry.total += 1;
    if (element.visible) entry.visible += 1;
    roleCounts.set(key, entry);
  }
  const role_counts = Array.from(roleCounts, ([role, count]) => ({
    role,
    total: count.total,
    visible: count.visible,
  }))
    .sort((a, b) => b.total - a.total || a.role.localeCompare(b.role))
    .slice(0, ROLE_COUNT_MAX);

  let hash = 5381;
  for (const element of elements) {
    const part = `${element.ref}|${element.selector}|${element.role}|${element.label}|${element.placeholder}|${element.visible}|${element.hidden_reason}|${element.covered}|${JSON.stringify(element.state)}|${element.value}`;
    for (let index = 0; index < part.length; index += 1) {
      hash = ((hash * 33) ^ part.charCodeAt(index)) >>> 0;
    }
  }

  return {
    title: document.title,
    url: location.href,
    scope_total: elements.length,
    total: matched.length,
    returned: returned.length,
    hidden_count: hiddenCount,
    covered_count: coveredCount,
    truncated: allTruncated || shown.length > limit || scopeNodes.length > cappedScope.length,
    scope_miss: false,
    scope_error: null,
    role_counts,
    fingerprint: `${location.href}|${elements.length}:${hash.toString(36)}`,
    scope,
    elements: returned,
  };
}
