import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it } from 'vitest';
import { draftToDoc } from '@/entrypoints/sidepanel/editor/draft-doc';

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe('draftToDoc', () => {
  it('每行一段，空行保留成空段落', () => {
    expect(draftToDoc('第一段\n\n第三段').content).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: '第一段' }] },
      { type: 'paragraph' },
      { type: 'paragraph', content: [{ type: 'text', text: '第三段' }] },
    ]);
  });

  it('填进编辑器后段落结构不变', () => {
    editor = new Editor({ extensions: [StarterKit], content: '<p></p>' });
    editor.commands.setContent(draftToDoc('第一段\n\n第三段'), { emitUpdate: true });
    expect(editor.state.doc.childCount).toBe(3);
    expect(editor.getText({ blockSeparator: '\n' })).toBe('第一段\n\n第三段');
  });
});
