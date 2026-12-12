import type { ReactNode } from 'react';
import { openVfsPage, vfsPageUrl } from '../lib/open-vfs';

interface FileLinkProps {
  sessionId: string;
  path: string;
  children?: ReactNode;
}

/**
 * 会话流里的文件链接。内容里只存会话内相对路径，点击时才拼扩展页地址，
 * 换机器、换扩展 id 都不会留下失效 URL。
 *
 * 用 `<a>` 而不是按钮：右键能复制地址，中键能新开标签。
 */
export function FileLink({ sessionId, path, children }: FileLinkProps) {
  return (
    <a
      href={vfsPageUrl(sessionId, path)}
      className="ph-file-link"
      title={`打开 ${path}`}
      onClick={(event) => {
        // 扩展页地址不交给浏览器默认导航，统一走 tabs.create，行为才确定。
        event.preventDefault();
        openVfsPage(sessionId, path);
      }}
    >
      {children ?? path}
    </a>
  );
}
