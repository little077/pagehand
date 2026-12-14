import type { Ref } from 'react';

interface FileInputProps {
  inputRef?: Ref<HTMLInputElement>;
  /** 原生 accept 属性，例如 `.pdf,.docx,.txt`。 */
  accept?: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
}

/**
 * 隐藏的原生文件选择框：业务组件只通过按钮触发它，不在业务代码里直接写裸 `<input type="file">`。
 * 选完立刻清空 value，这样连续两次选同一个文件也会触发 change。
 */
export function FileInput({ inputRef, accept, multiple, onFiles }: FileInputProps) {
  return (
    <input
      ref={inputRef}
      type="file"
      accept={accept}
      multiple={multiple}
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      onChange={(event) => {
        const files = [...(event.target.files ?? [])];
        event.target.value = '';
        if (files.length > 0) onFiles(files);
      }}
    />
  );
}
