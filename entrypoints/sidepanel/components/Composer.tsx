// ─── Composer：基于 tiptap 的纯文本输入框 ───
// 图片是编辑器里的自定义原子节点；工具栏、状态提示和放大浮层留在 EditorContent 外面。

import type { Editor } from '@tiptap/core';
import Placeholder from '@tiptap/extension-placeholder';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  ArrowUp,
  Camera,
  FileText,
  Loader2,
  Mic,
  MicOff,
  MousePointer2,
  Settings2,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { TopTip } from '@/components/ui/top-tip';
import { addSelectedElement, MAX_SELECTED_ELEMENTS } from '@/lib/agent/selected-elements';
import type { ContextSnapshot } from '@/lib/context/types';
import type {
  CaptureResult,
  ElementAttachment,
  ElementPickControl,
  ElementPickResult,
  FileAttachment,
  ImageAttachment,
  SkillRef,
} from '@/lib/ipc/protocol';
import { attachmentIdFor } from '@/lib/sessions/attachments';
import { needsSeparator } from '@/lib/speech/transcript';
import { cn } from '@/lib/utils';
import { draftToDoc } from '../editor/draft-doc';
import {
  applyResolvedDrafts,
  collectImageAttachments,
  collectImageStats,
  type ImageDocStats,
  insertImageNodes,
  insertReadyImage,
  readImageNodes,
  updateImageDraft,
} from '../editor/image-doc';
import {
  type ImageDraftAttrs,
  imageFilesFromClipboard,
  imageFilesFromDataTransfer,
  MAX_ATTACHMENTS,
  MAX_IMAGE_BYTES,
  MAX_TOTAL_BYTES,
  prepareImageFile,
  selectImageFiles,
} from '../editor/image-drafts';
import { PagehandImageNode } from '../editor/image-node';
import { ImagePreviewProvider } from '../editor/image-preview';
import { PAGEHAND_SKILL_TYPE, PagehandSkillNode, type SkillRefAttrs } from '../editor/skill-node';
import {
  type DraftFileMeta,
  pdfFilesFromClipboard,
  pdfFilesFromDataTransfer,
  readFileBase64,
  selectPdfFiles,
} from '../lib/file-drafts';
import { t, useI18n } from '../lib/i18n';
import { type SpeechFailure, useSpeechRecognition } from '../useSpeechRecognition';
import { ContextMeter } from './ContextMeter';

/** 斜杠引用技能时用得到的最少字段；停用的技能仍可手动引用。 */
export interface SkillOption {
  name: string;
  title: string;
  description: string;
  enabled: boolean;
}

/** 首页场景卡往外暴露的入口：只把草稿填进输入框，不直接发送。 */
export interface ComposerHandle {
  fill(text: string): void;
}

interface ComposerProps {
  busy: boolean;
  /** 已点停止、正在等当前操作收尾；按钮改成转圈并禁用，避免看起来没反应。 */
  stopping?: boolean;
  configured: boolean;
  supportsImages: boolean;
  /** 可用于 `/` 引用的技能；顺序按「启用在前」。 */
  skills: SkillOption[];
  onSend: (
    text: string,
    attachments: ImageAttachment[],
    files: FileAttachment[],
    skills: SkillRef[],
    elements: ElementAttachment[],
  ) => void;
  onCapture: () => Promise<CaptureResult>;
  onPickElement: () => Promise<ElementPickResult>;
  /** 选元素时把侧边栏收到的 Esc / ↑↓ 转给页面提示层（点完按钮焦点还留在侧边栏）。 */
  onControlPick: (action: ElementPickControl) => void;
  onStop: () => void;
  onOpenSettings: () => void;
  context: ContextSnapshot | null;
  onCompact: () => void;
  ref?: Ref<ComposerHandle>;
}

const EMPTY_STATS: ImageDocStats = { count: 0, preparing: 0, error: 0, bytes: 0 };

/** `/` 唤起技能列表时的浮层状态；位置在唤起那一刻算好，避免渲染期读布局。 */
interface SlashState {
  /** `/` 在文档里的位置，选中技能后从这里删到光标。 */
  from: number;
  query: string;
  index: number;
  top: number;
  left: number;
}

const SLASH_MENU_WIDTH = 248;
const SLASH_MENU_MAX = 6;

/** 按插入顺序收集技能块，同名只留第一次；text 里不再重复这段文案。 */
export function collectSkillRefs(doc: Editor['state']['doc']): SkillRef[] {
  const refs: SkillRef[] = [];
  const seen = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name !== PAGEHAND_SKILL_TYPE) return true;
    const attrs = node.attrs as SkillRefAttrs;
    if (!attrs.name || seen.has(attrs.name)) return false;
    seen.add(attrs.name);
    refs.push({
      name: attrs.name,
      title: attrs.title || attrs.name,
      ...(attrs.description ? { description: attrs.description } : {}),
    });
    return false;
  });
  return refs;
}

export function filterSkills(skills: SkillOption[], query: string): SkillOption[] {
  const keyword = query.trim().toLowerCase();
  const matched = keyword
    ? skills.filter(
        (skill) =>
          skill.name.toLowerCase().includes(keyword) || skill.title.toLowerCase().includes(keyword),
      )
    : skills;
  return [...matched]
    .sort((left, right) => Number(right.enabled) - Number(left.enabled))
    .slice(0, SLASH_MENU_MAX);
}

// 语音失败 → 简体中文内联提示。区分「可自行补救的授权提示」和「硬错误」，并给出
// 可操作的去处；tone 决定颜色（warning 不吓人，danger 才是真出错）。
interface SpeechNotice {
  text: string;
  tone: 'warning' | 'danger';
}

function speechFailureText(failure: SpeechFailure): SpeechNotice {
  switch (failure) {
    case 'permission-needed':
      return {
        text: '侧边栏里弹不出麦克风授权，已为你打开一个授权页：在那一页点「允许」，再回到这里点一次麦克风即可。',
        tone: 'warning',
      };
    case 'dismissed':
      return {
        text: '浏览器把麦克风授权忽略了：再点一次麦克风；一直没反应就点地址栏右侧的麦克风图标选「允许」。',
        tone: 'warning',
      };
    case 'not-allowed':
    case 'denied':
      return {
        text: '麦克风权限被阻止了：点地址栏右侧（或扩展图标）的麦克风图标改成「允许」，再点麦克风。',
        tone: 'danger',
      };
    case 'unsupported':
      return { text: '当前浏览器不支持语音输入。', tone: 'danger' };
    case 'device-error':
    case 'audio-capture':
      return { text: '没有可用的麦克风，或被其他程序占用。', tone: 'danger' };
    case 'no-speech':
      return { text: '没听到声音，再点一次说点什么。', tone: 'warning' };
    case 'network':
      return { text: '云端识别失败，检查网络后再试。', tone: 'warning' };
    case 'language-unavailable':
      return { text: '当前语言暂不支持本地识别。', tone: 'danger' };
    case 'unknown':
      return { text: '语音输入出错了，请重试。', tone: 'danger' };
  }
}

export function Composer({
  busy,
  stopping = false,
  configured,
  supportsImages,
  skills,
  onSend,
  onCapture,
  onPickElement,
  onControlPick,
  onStop,
  onOpenSettings,
  context,
  onCompact,
  ref,
}: ComposerProps) {
  useI18n();
  const [empty, setEmpty] = useState(true);
  const [stats, setStats] = useState<ImageDocStats>(EMPTY_STATS);
  const [capturing, setCapturing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [elements, setElements] = useState<ElementAttachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [docs, setDocs] = useState<DraftFileMeta[]>([]);
  const [slash, setSlash] = useState<SlashState | null>(null);
  const docsRef = useRef(new Map<string, File>());
  const elementsRef = useRef(elements);
  const controlPickRef = useRef(onControlPick);
  controlPickRef.current = onControlPick;
  const submittingRef = useRef(false);
  const skillsRef = useRef(skills);
  const busyRef = useRef(busy);
  const slashRef = useRef<SlashState | null>(null);
  const slashOptionsRef = useRef<SkillOption[]>([]);
  skillsRef.current = skills;
  busyRef.current = busy;
  elementsRef.current = elements;
  slashRef.current = slash;
  // editor 只创建一次，最新状态经 ref 提供给键盘/粘贴/拖拽回调与占位符函数。
  const submitRef = useRef<() => void>(() => {});
  const pasteRef = useRef<(files: File[], text: string) => void>(() => {});
  const dropRef = useRef<(files: File[], pos?: number) => void>(() => {});
  const pdfDropRef = useRef<(files: File[]) => void>(() => {});
  const placeholderRef = useRef('');
  const editorRef = useRef<Editor | null>(null);
  const draftsRef = useRef(new Map<string, { file: File; blobUrl: string }>());
  const resolvedRef = useRef(new Map<string, Partial<ImageDraftAttrs>>());
  const restoringRef = useRef(false);
  const [speechError, setSpeechError] = useState<SpeechNotice | null>(null);

  // 把一段识别文本追加到文档末尾。直接走 view.dispatch 而非 tiptap 命令链：
  // busy 时编辑器被锁（isEditable=false），命令链会静默拒绝，而我们要保证已落定的
  // 语音不会因锁被吞掉。按当前文档末尾字符决定是否补分隔空格（CJK 不补）。
  function insertDictation(text: string) {
    const current = editorRef.current;
    if (!current || current.isDestroyed || !text) return;
    const size = current.state.doc.content.size;
    const tail =
      size > 0 ? current.state.doc.textBetween(Math.max(0, size - 1), size, '\n', ' ') : '';
    const tr = current.state.tr.insertText((needsSeparator(tail, text) ? ' ' : '') + text, size);
    current.view.dispatch(tr.scrollIntoView());
  }

  const speech = useSpeechRecognition({
    onCommit: insertDictation,
    onError: (failure) => setSpeechError(speechFailureText(failure)),
  });
  const speechActive = speech.active;

  // 生成中、截图或选元素时编辑器被锁、且不该并发听写，主动结束录音，按钮同步禁用。
  useEffect(() => {
    if (busy || capturing || picking) speech.stop();
  }, [busy, capturing, picking, speech.stop]);

  // 点完「选元素」焦点还在侧边栏，按键不会发到页面：在这里接住 Esc 与 ↑↓，经后台转给提示层。
  useEffect(() => {
    if (!picking) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        controlPickRef.current('cancel');
        return;
      }
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      controlPickRef.current(event.key === 'ArrowUp' ? 'parent' : 'child');
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [picking]);

  placeholderRef.current = stopping
    ? '正在停止，等当前操作收尾…'
    : busy
      ? '正在生成，可点击右侧停止…'
      : picking
        ? t('composerPickingPlaceholder')
        : capturing
          ? '正在等你在页面上完成截图…'
          : configured
            ? '直接说要做什么；输入 / 引用技能…'
            : '先在设置里填入模型 API Key…';

  function releaseDraft(draftId: string) {
    const draft = draftsRef.current.get(draftId);
    if (!draft) return;
    URL.revokeObjectURL(draft.blobUrl);
    draftsRef.current.delete(draftId);
  }

  function releaseAllDrafts() {
    for (const draft of draftsRef.current.values()) URL.revokeObjectURL(draft.blobUrl);
    draftsRef.current.clear();
    resolvedRef.current.clear();
  }

  /** PDF 只暂存 File；字节在发送时才读，避免大文件常驻 React 状态。 */
  function addPdfFiles(files: File[]) {
    if (busy || capturing) return;
    const selection = selectPdfFiles(docs.length, files);
    setAttachError(selection.error);
    if (selection.accepted.length === 0) return;

    const added: DraftFileMeta[] = selection.accepted.map((file) => {
      const id = crypto.randomUUID();
      docsRef.current.set(id, file);
      return { id, name: file.name || '未命名.pdf', size: file.size };
    });
    setDocs((current) => [...current, ...added]);
  }

  function removePdfFile(id: string) {
    docsRef.current.delete(id);
    setDocs((current) => current.filter((doc) => doc.id !== id));
  }

  function clearPdfFiles() {
    docsRef.current.clear();
    setDocs([]);
  }

  pdfDropRef.current = addPdfFiles;

  function pruneDrafts(instance: Editor) {
    const alive = new Set(readImageNodes(instance.state.doc).map((node) => node.attrs.draftId));
    for (const draftId of [...draftsRef.current.keys()]) {
      if (!alive.has(draftId)) releaseDraft(draftId);
    }
  }

  function restoreResolved(instance: Editor) {
    if (restoringRef.current || resolvedRef.current.size === 0) return;
    const pending = new Set(
      readImageNodes(instance.state.doc)
        .filter((node) => node.attrs.status === 'preparing')
        .map((node) => node.attrs.draftId),
    );
    if (![...resolvedRef.current.keys()].some((draftId) => pending.has(draftId))) return;

    restoringRef.current = true;
    applyResolvedDrafts(instance, resolvedRef.current);
    queueMicrotask(() => {
      restoringRef.current = false;
    });
  }

  const editor = useEditor({
    extensions: [
      // 聊天输入只要纯文本 + 换行，关闭所有富文本能力。
      StarterKit.configure({
        heading: false,
        blockquote: false,
        codeBlock: false,
        horizontalRule: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        bold: false,
        italic: false,
        strike: false,
        code: false,
        link: false,
        underline: false,
      }),
      // 默认只在可编辑时显示占位符；busy 锁编辑后仍要提示「正在生成…」。
      Placeholder.configure({
        placeholder: () => placeholderRef.current,
        showOnlyWhenEditable: false,
      }),
      PagehandImageNode,
      PagehandSkillNode,
    ],
    editorProps: {
      attributes: {
        'aria-label': '输入消息',
        'aria-multiline': 'true',
      },
      handleKeyDown: (_view, event) => {
        // 斜杠浮层打开时，方向键和回车先归它用，不能穿透成发送。
        const slashState = slashRef.current;
        if (slashState) {
          const total = slashOptionsRef.current.length;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (total > 0) {
              const step = event.key === 'ArrowDown' ? 1 : -1;
              setSlash((prev) =>
                prev ? { ...prev, index: (prev.index + step + total) % total } : prev,
              );
            }
            return true;
          }
          if ((event.key === 'Enter' || event.key === 'Tab') && !event.isComposing) {
            event.preventDefault();
            if (total > 0) applySlash(slashState.index);
            else setSlash(null);
            return true;
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            setSlash(null);
            return true;
          }
        }
        if (event.key === 'Enter' && !event.shiftKey) {
          // 中文输入法候选确认的回车不触发发送。
          if (event.isComposing || event.keyCode === 229) return false;
          submitRef.current();
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const images = imageFilesFromClipboard(event);
        const pdfs = pdfFilesFromClipboard(event);
        if (images.length === 0 && pdfs.length === 0) return false;
        event.preventDefault();
        if (images.length > 0) {
          pasteRef.current(images, event.clipboardData?.getData('text/plain') ?? '');
        }
        if (pdfs.length > 0) pdfDropRef.current(pdfs);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false;
        const images = imageFilesFromDataTransfer(event.dataTransfer);
        const pdfs = pdfFilesFromDataTransfer(event.dataTransfer);
        if (images.length === 0 && pdfs.length === 0) return false;
        event.preventDefault();
        if (images.length > 0) {
          const coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
          dropRef.current(images, coords?.pos);
        }
        if (pdfs.length > 0) pdfDropRef.current(pdfs);
        return true;
      },
    },
    onUpdate: ({ editor: instance }) => {
      setEmpty(instance.isEmpty);
      setStats(collectImageStats(instance.state.doc));
      pruneDrafts(instance);
      restoreResolved(instance);
      detectSlash(instance);
    },
    onSelectionUpdate: ({ editor: instance }) => detectSlash(instance),
    onCreate: ({ editor: instance }) => {
      setEmpty(instance.isEmpty);
      setStats(collectImageStats(instance.state.doc));
    },
  });

  editorRef.current = editor;

  useImperativeHandle(
    ref,
    () => ({
      fill(text: string) {
        const current = editorRef.current;
        if (!current || current.isDestroyed) return;
        current.commands.setContent(draftToDoc(text), { emitUpdate: true });
        current.commands.focus('end');
      },
    }),
    [],
  );

  /**
   * 光标前是否是「段首或空格 + / + 非空白关键词」。只看当前段落，
   * 所以网址里的斜杠、换行后的斜杠都不会误触发。
   */
  function detectSlash(instance: Editor) {
    if (busyRef.current || instance.isDestroyed) {
      setSlash(null);
      return;
    }
    const { selection } = instance.state;
    if (!selection.empty) {
      setSlash(null);
      return;
    }
    const { $from } = selection;
    // 用 leafText 给原子节点（图片、技能块）占一个字符，让下标和 parentOffset 对齐；
    // 直接读 textContent 会在节点后面错位，把节点后面的 `/` 误判成刚输入。
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
    const match = /(?:^|\s)\/([^\s/]*)$/.exec(before);
    if (!match) {
      setSlash(null);
      return;
    }
    const query = match[1] ?? '';
    const from = $from.pos - query.length - 1;
    const previous = slashRef.current;
    if (previous && previous.from === from && previous.query === query) return;

    let top = 0;
    let left = 0;
    try {
      const coords = instance.view.coordsAtPos(from);
      top = coords.top;
      left = coords.left;
    } catch {
      // 编辑器还没上屏时没有坐标；下一帧输入会重新算。
      return;
    }
    setSlash({ from, query, index: 0, top, left });
  }

  function applySlash(index: number) {
    const current = editorRef.current;
    const state = slashRef.current;
    const picked = slashOptionsRef.current[index];
    if (!current || current.isDestroyed || !state || !picked) return;
    const to = current.state.selection.from;
    current
      .chain()
      .focus()
      .deleteRange({ from: state.from, to })
      .insertContent({
        type: PAGEHAND_SKILL_TYPE,
        attrs: {
          name: picked.name,
          title: picked.title,
          description: picked.description,
        },
      })
      .run();
    setSlash(null);
  }

  async function addImageFiles(files: File[], text = '', pos?: number) {
    const current = editorRef.current;
    if (!current || current.isDestroyed || busy || capturing) return;
    if (!supportsImages) {
      setAttachError('当前模型不支持图片输入，请先在设置里切换到视觉模型。');
      return;
    }

    const selection = selectImageFiles(collectImageStats(current.state.doc).count, files);
    setAttachError(selection.error);
    if (selection.accepted.length === 0) return;

    const drafts = selection.accepted.map((file) => {
      const draftId = crypto.randomUUID();
      const blobUrl = URL.createObjectURL(file);
      draftsRef.current.set(draftId, { file, blobUrl });
      return { draftId, blobUrl, name: file.name || null, mimeType: file.type };
    });

    insertImageNodes(current, drafts, {
      ...(pos !== undefined ? { from: pos, to: pos } : {}),
      ...(text.trim() ? { text } : {}),
    });

    for (const draft of drafts) {
      if (current.isDestroyed) return;
      const source = draftsRef.current.get(draft.draftId)?.file;
      if (!source) continue;
      try {
        const prepared = await prepareImageFile(source);
        const attachmentId = await attachmentIdFor(prepared.mimeType, prepared.data);
        // 哈希是异步的：这里必须重新读一次，否则两批并发粘贴会同时通过 4 MB 检查。
        const latest = collectImageStats(current.state.doc);
        if (prepared.size > MAX_IMAGE_BYTES) throw new Error('单张图片不能超过 2 MB。');
        if (latest.bytes + prepared.size > MAX_TOTAL_BYTES) {
          throw new Error('附件总大小不能超过 4 MB。');
        }
        const patch: Partial<ImageDraftAttrs> = {
          status: 'ready',
          attachmentId,
          src: `data:${prepared.mimeType};base64,${prepared.data}`,
          mimeType: prepared.mimeType,
          size: prepared.size,
          width: prepared.width,
          height: prepared.height,
          name: prepared.name,
          error: null,
        };
        resolvedRef.current.set(draft.draftId, patch);
        updateImageDraft(current, draft.draftId, patch);
        releaseDraft(draft.draftId);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        resolvedRef.current.delete(draft.draftId);
        updateImageDraft(current, draft.draftId, { status: 'error', error: message });
      }
    }
  }

  pasteRef.current = (files, text) => {
    void addImageFiles(files, text);
  };
  dropRef.current = (files, pos) => {
    void addImageFiles(files, '', pos);
  };

  submitRef.current = () => {
    void submit();
  };

  async function submit() {
    const current = editorRef.current;
    if (!current || current.isDestroyed || busy || capturing || picking || submittingRef.current)
      return;
    submittingRef.current = true;
    try {
      const currentStats = collectImageStats(current.state.doc);
      if (currentStats.count > 0 && !supportsImages) {
        setAttachError('当前模型是纯文本，图片不会发给模型。请先移除图片，或切换支持图片的模型。');
        return;
      }
      if (currentStats.preparing > 0) {
        setAttachError('图片还在处理中，稍等一下再发送。');
        return;
      }
      if (currentStats.error > 0) {
        setAttachError('有图片处理失败，先移除再发送。');
        return;
      }

      // Shift+Enter 产生的是 hardBreak，默认 getText 会把它序列化成空串，这里补回换行。
      // 技能块单独收集成 skills，不在 text 里留文案：气泡要还原成块，不能再变成一行字。
      const text = current
        .getText({
          blockSeparator: '\n',
          textSerializers: {
            hardBreak: () => '\n',
            [PAGEHAND_SKILL_TYPE]: () => '',
          },
        })
        .trim();
      const skills = collectSkillRefs(current.state.doc);
      const images = collectImageAttachments(current.state.doc);
      if (
        !text &&
        skills.length === 0 &&
        images.length === 0 &&
        docs.length === 0 &&
        elements.length === 0
      )
        return;

      let files: FileAttachment[] = [];
      if (docs.length > 0) {
        try {
          files = await Promise.all(
            docs.map(async (doc) => {
              const file = docsRef.current.get(doc.id);
              if (!file) throw new Error('附件已丢失');
              return {
                name: doc.name,
                mimeType: file.type || 'application/pdf',
                size: file.size,
                data: await readFileBase64(file),
              };
            }),
          );
        } catch {
          setAttachError('附件读取失败，请重新拖入再发送。');
          return;
        }
      }

      onSend(text, images, files, skills, elements);
      current.commands.clearContent(true);
      setEmpty(true);
      setStats(EMPTY_STATS);
      setElements([]);
      setAttachError(null);
      releaseAllDrafts();
      clearPdfFiles();
    } finally {
      submittingRef.current = false;
    }
  }

  // 生成中、截图或选元素时锁编辑，草稿保留，结束后恢复。
  useEffect(() => {
    editor?.setEditable(!busy && !capturing && !picking);
  }, [busy, capturing, picking, editor]);

  const canSend =
    (!empty || stats.count > 0 || docs.length > 0 || elements.length > 0) &&
    !busy &&
    !capturing &&
    !picking &&
    stats.preparing === 0 &&
    stats.error === 0 &&
    (stats.count === 0 || supportsImages);
  const imagesBlocked = stats.count > 0 && !supportsImages;

  const startPickElement = async () => {
    if (busy || capturing || picking) return;
    setAttachError(null);
    setPicking(true);
    try {
      const result = await onPickElement();
      if (!result.ok) {
        if (!result.cancelled) setAttachError(result.error);
        return;
      }
      const added = addSelectedElement(elementsRef.current, result.element);
      if (!added.ok) {
        setAttachError(
          added.reason === 'duplicate'
            ? t('composerElementDuplicate')
            : t('composerElementLimit', [String(MAX_SELECTED_ELEMENTS)]),
        );
        return;
      }
      elementsRef.current = added.elements;
      setElements(added.elements);
    } catch (error) {
      setAttachError(error instanceof Error ? error.message : String(error));
    } finally {
      setPicking(false);
    }
  };

  const removeElement = (id: string) => {
    const next = elementsRef.current.filter((element) => element.id !== id);
    elementsRef.current = next;
    setElements(next);
  };

  const startCapture = async () => {
    const current = editorRef.current;
    if (!supportsImages || busy || capturing || picking || !current || current.isDestroyed) return;
    const currentStats = collectImageStats(current.state.doc);
    if (currentStats.count >= MAX_ATTACHMENTS) {
      setAttachError(`每条消息最多 ${MAX_ATTACHMENTS} 张图片。`);
      return;
    }
    setAttachError(null);
    setCapturing(true);
    try {
      const result = await onCapture();
      if (!result.ok) {
        if (!result.cancelled || result.reason === 'too_small' || result.reason === 'timeout') {
          setAttachError(result.error);
        }
        return;
      }
      const image = result.image;
      const latest = collectImageStats(current.state.doc);
      if (image.size > MAX_IMAGE_BYTES) {
        setAttachError('单张截图不能超过 2 MB。');
        return;
      }
      if (latest.bytes + image.size > MAX_TOTAL_BYTES) {
        setAttachError('附件总大小不能超过 4 MB。');
        return;
      }
      insertReadyImage(current, image);
    } catch (error) {
      setAttachError(error instanceof Error ? error.message : String(error));
    } finally {
      setCapturing(false);
    }
  };

  const slashOptions = slash ? filterSkills(skillsRef.current, slash.query) : [];
  slashOptionsRef.current = slashOptions;
  const activeSlashIndex =
    slash && slashOptions.length > 0 ? Math.min(slash.index, slashOptions.length - 1) : 0;

  return (
    <fieldset
      aria-label="消息输入与图片拖放区"
      className="m-0 min-w-0 flex-shrink-0 border-0 bg-transparent px-3.5 pb-3.5 pt-1.5"
      onDragOver={(event) => {
        if (Array.from(event.dataTransfer?.types ?? []).includes('Files')) event.preventDefault();
      }}
      onDrop={(event) => {
        // 编辑器内部的 drop 由 ProseMirror 处理并 preventDefault；这里兜住工具栏等非编辑区。
        if (event.defaultPrevented) return;
        const images = imageFilesFromDataTransfer(event.dataTransfer);
        const pdfs = pdfFilesFromDataTransfer(event.dataTransfer);
        if (images.length === 0 && pdfs.length === 0) return;
        event.preventDefault();
        if (images.length > 0) dropRef.current(images);
        if (pdfs.length > 0) pdfDropRef.current(pdfs);
      }}
    >
      <div
        className={cn(
          'flex min-h-[176px] flex-col rounded-[18px] border bg-surface shadow-[0_18px_42px_rgb(var(--ph-shadow-rgb)_/_16%),0_1px_0_var(--ph-highlight)_inset] transition-[border-color,box-shadow] duration-150',
          capturing
            ? 'border-success/45 shadow-[0_18px_42px_rgb(var(--ph-shadow-rgb)_/_14%),0_0_0_3px_rgb(var(--ph-success-rgb)_/_10%)]'
            : 'border-line/80 hover:border-line-strong focus-within:border-brand-strong/75 focus-within:shadow-[0_22px_48px_rgb(var(--ph-shadow-rgb)_/_17%),0_0_0_2px_rgb(var(--ph-brand-rgb)_/_10%),0_1px_0_var(--ph-highlight)_inset]',
        )}
      >
        <div className="flex flex-none items-center gap-1.5 border-b border-line px-3.5 pb-[7px] pt-2.5">
          <button
            type="button"
            onClick={() => void startCapture()}
            disabled={!supportsImages || busy || capturing || picking}
            title={supportsImages ? '拖动选择截图区域' : '当前模型不支持图片输入'}
            className={cn(
              'flex h-[22px] flex-none items-center gap-1 rounded-[7px] px-1.5 text-[12px] font-semibold text-ink-soft transition hover:bg-ink/[0.045] hover:text-ink disabled:cursor-not-allowed disabled:opacity-40',
              capturing && 'bg-success/10 text-success',
            )}
          >
            <Camera size={11} className={capturing ? undefined : 'text-brand'} />
            {capturing ? '截屏中…' : '截屏'}
          </button>

          <Button
            type="button"
            variant="ghost"
            onClick={() => void startPickElement()}
            disabled={busy || capturing || picking}
            title={t('composerPickElementTitle')}
            className={cn(
              'h-[22px] flex-none gap-1 rounded-[7px] px-1.5 text-[12px] font-semibold text-ink-soft',
              picking && 'bg-success/10 text-success',
            )}
          >
            <MousePointer2 size={11} className={picking ? undefined : 'text-brand'} />
            {picking ? t('composerPickingElement') : t('composerPickElement')}
          </Button>

          {capturing && (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] text-success">
              <span className="size-1.5 flex-shrink-0 animate-pulse rounded-full bg-success" />
              <span className="truncate">在页面上拖动选择区域，Esc 取消</span>
            </span>
          )}

          {picking && (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] text-success">
              <span className="size-1.5 flex-shrink-0 animate-pulse rounded-full bg-success" />
              <span className="truncate">{t('composerPickElementHint')}</span>
            </span>
          )}

          <span
            className={cn(
              'ml-auto inline-flex h-[18px] flex-none items-center gap-1 rounded-full px-1.5 text-[12px] font-bold tracking-[0.01em]',
              supportsImages ? 'bg-success/[0.09] text-success' : 'bg-warning/10 text-warning',
            )}
          >
            <i className="size-1 rounded-full bg-current" />
            {supportsImages ? '视觉模型' : '纯文本模型'}
          </span>
        </div>

        <div className="flex max-h-[min(46vh,380px)] min-h-0 flex-1 flex-col overflow-y-auto px-3.5 pt-2">
          {elements.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pb-1.5">
              {elements.map((element) => (
                <span
                  key={element.id}
                  title={`${element.label} · ${element.selector}`}
                  className="inline-flex max-w-[170px] items-center gap-1 rounded-[7px] border border-brand/30 bg-brand/[0.06] px-1.5 py-1 text-[12px] text-brand-strong"
                >
                  <MousePointer2 size={11} className="flex-none" />
                  <span className="min-w-0 truncate">{element.label}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => removeElement(element.id)}
                    aria-label={t('composerRemoveElementAria', [element.label])}
                    className="size-4 rounded-md text-brand-strong/70 hover:bg-brand/10 hover:text-brand-strong"
                  >
                    <X size={11} />
                  </Button>
                </span>
              ))}
            </div>
          )}
          {docs.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pb-1.5">
              {docs.map((doc) => (
                <span
                  key={doc.id}
                  className="inline-flex max-w-full items-center gap-1 rounded-[7px] border border-line bg-surface px-1.5 py-1 text-[12px] text-ink-soft"
                >
                  <FileText size={11} className="flex-none text-brand" />
                  <span className="truncate">{doc.name}</span>
                  <span className="flex-none text-ink-faint">
                    {(doc.size / 1024 / 1024).toFixed(1)} MB
                  </span>
                  <button
                    type="button"
                    onClick={() => removePdfFile(doc.id)}
                    aria-label={`移除 ${doc.name}`}
                    className="flex-none text-ink-faint transition hover:text-danger"
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
          {attachError && (
            <p className="pb-1 text-[12px] leading-relaxed text-danger">{attachError}</p>
          )}
          {stats.preparing > 0 && (
            <p className="pb-1 text-[12px] text-ink-faint">图片处理中，完成后可发送。</p>
          )}
          {imagesBlocked && (
            <p className="pb-1 text-[12px] leading-relaxed text-warning">
              当前模型是纯文本，图片不会发给模型。请先移除图片，或在设置里切换支持图片的模型。
            </p>
          )}
          {speechError && (
            <p
              className={cn(
                'pb-1 text-[12px] leading-relaxed',
                speechError.tone === 'warning' ? 'text-warning' : 'text-danger',
              )}
            >
              {speechError.text}
            </p>
          )}

          <ImagePreviewProvider>
            <EditorContent
              editor={editor}
              className="composer-editor flex min-h-[54px] flex-1 flex-col"
            />
          </ImagePreviewProvider>

          {/* 未定稿：实时中间结果，灰色不可选；说完定稿会并入上面的正文，这里随即清空。 */}
          {speech.state === 'listening' && speech.partial && (
            <p className="pointer-events-none max-h-[3.5em] select-none overflow-hidden text-[14px] leading-relaxed text-ink-faint">
              {speech.partial}
            </p>
          )}
        </div>

        <div className="flex flex-none items-center gap-2 px-3.5 pb-2.5 pt-1">
          {speechActive ? (
            <span className="mr-auto inline-flex min-w-0 items-center gap-1.5 text-[12px] text-brand">
              <span className="size-1.5 flex-shrink-0 animate-pulse rounded-full bg-brand" />
              <span className="truncate">
                {speech.state === 'preparing'
                  ? '首次使用，正在准备离线识别（稍候自动开始）…'
                  : '聆听中，说完自动上屏…'}
              </span>
            </span>
          ) : !configured ? (
            <button
              type="button"
              onClick={onOpenSettings}
              className="flex items-center gap-1 rounded-[7px] px-1 py-0.5 text-[12px] font-semibold text-brand-strong transition hover:text-brand"
            >
              <Settings2 size={11} />
              配置模型
            </button>
          ) : (
            <span className="mr-auto min-w-0 truncate text-[12px] text-ink-faint">
              Enter 发送 · Shift + Enter 换行
              {stats.count > 0 ? ` · ${stats.count}/${MAX_ATTACHMENTS} 张图片` : ''}
              {docs.length > 0 ? ` · ${docs.length} 个文件` : ''}
            </span>
          )}

          {speech.supported && !busy && !capturing && (
            <button
              type="button"
              onClick={() => {
                setSpeechError(null);
                speech.toggle();
              }}
              aria-label={speechActive ? '停止语音输入' : '语音输入'}
              className={cn(
                'group relative flex size-[26px] flex-shrink-0 items-center justify-center rounded-full transition',
                speechActive
                  ? 'bg-danger/10 text-danger hover:bg-danger/15'
                  : 'text-ink-soft hover:bg-ink/[0.045] hover:text-ink',
              )}
            >
              {speech.state === 'preparing' ? (
                <Loader2 size={13} className="animate-spin" />
              ) : speech.state === 'listening' ? (
                <MicOff size={13} />
              ) : (
                <Mic size={13} />
              )}
              <TopTip
                label={speechActive ? '停止语音输入' : '语音输入'}
                desc={speechActive ? '识别结果会直接写进输入框' : '说话转文字，说完点一下停止'}
                side="top"
              />
            </button>
          )}

          <ContextMeter context={context} busy={busy} onCompact={onCompact} />

          {busy ? (
            <button
              type="button"
              onClick={stopping ? undefined : onStop}
              disabled={stopping}
              className={cn(
                'flex size-[30px] flex-shrink-0 items-center justify-center rounded-full bg-inverse text-inverse-ink shadow-[0_4px_12px_rgb(var(--ph-shadow-ink-rgb)_/_24%)] transition hover:bg-inverse/85',
                stopping && 'opacity-70',
              )}
              aria-label={stopping ? '正在停止' : '停止'}
              title={stopping ? '正在停止，等当前操作收尾' : '停止'}
            >
              {stopping ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Square size={11} fill="currentColor" />
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => submitRef.current()}
              disabled={!canSend}
              className="flex size-[30px] flex-shrink-0 items-center justify-center rounded-full bg-brand text-white shadow-[0_4px_12px_rgb(var(--ph-brand-rgb)_/_32%)] transition enabled:hover:-translate-y-px enabled:hover:bg-brand-pressed enabled:hover:shadow-[0_6px_16px_rgb(var(--ph-brand-rgb)_/_40%)] disabled:cursor-not-allowed disabled:bg-line-strong disabled:text-ink-faint disabled:shadow-none"
              aria-label="发送"
              title="发送"
            >
              <ArrowUp size={14} />
            </button>
          )}
        </div>
      </div>

      {slash &&
        createPortal(
          <div
            role="listbox"
            aria-label="引用技能"
            className="fixed z-50 overflow-hidden rounded-xl border border-line bg-surface shadow-[0_16px_40px_rgb(var(--ph-shadow-ink-rgb)_/_18%)]"
            style={{
              width: SLASH_MENU_WIDTH,
              left: Math.max(8, Math.min(slash.left, window.innerWidth - SLASH_MENU_WIDTH - 8)),
              bottom: window.innerHeight - slash.top + 8,
            }}
          >
            <p className="border-b border-line px-2.5 py-1.5 text-[12px] text-ink-faint">
              {slashOptions.length > 0 ? '↑↓ 选择 · Enter 插入' : '没有匹配的技能'}
            </p>
            {slashOptions.map((skill, index) => (
              <button
                key={skill.name}
                type="button"
                role="option"
                aria-selected={index === activeSlashIndex}
                onMouseDown={(event) => {
                  // 阻止默认行为，避免编辑器先失焦再重新聚焦导致光标位置丢失。
                  event.preventDefault();
                  applySlash(index);
                }}
                className={cn(
                  'flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[13px] transition',
                  index === activeSlashIndex ? 'bg-brand/[0.08] text-ink' : 'text-ink-soft',
                )}
              >
                <Sparkles size={11} className="flex-none text-brand" />
                <span className="min-w-0 flex-1 truncate">{skill.title}</span>
                {!skill.enabled && (
                  <span className="flex-none text-[12px] text-ink-faint">已停用</span>
                )}
                <span className="flex-none text-[12px] text-ink-faint">{skill.name}</span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </fieldset>
  );
}
