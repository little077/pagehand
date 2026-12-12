/**
 * 输入框接收的非图片附件（目前只有 PDF）。
 * 这里只做“收下并暂存”，字节在发送时才读出来交给后台落进会话文件。
 */

export const MAX_FILES = 3;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

export interface DraftFileMeta {
  id: string;
  name: string;
  size: number;
}

export function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

function fileKey(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

function dedupe(files: File[]): File[] {
  const seen = new Set<string>();
  return files.filter((file) => {
    const key = fileKey(file);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function filesFromDataTransfer(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files = [...data.files].filter(isPdfFile);
  for (const item of [...data.items]) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file && isPdfFile(file)) files.push(file);
  }
  return dedupe(files);
}

export function pdfFilesFromClipboard(event: ClipboardEvent): File[] {
  return filesFromDataTransfer(event.clipboardData);
}

export function pdfFilesFromDataTransfer(data: DataTransfer | null): File[] {
  return filesFromDataTransfer(data);
}

export interface PdfSelection {
  accepted: File[];
  error: string | null;
}

export function selectPdfFiles(existingCount: number, files: File[]): PdfSelection {
  const room = MAX_FILES - existingCount;
  if (room <= 0) {
    return { accepted: [], error: `每条消息最多 ${MAX_FILES} 个文件。` };
  }

  const accepted: File[] = [];
  const errors: string[] = [];
  let oversized = false;
  let overflow = false;

  for (const file of files) {
    if (file.size > MAX_FILE_BYTES) {
      oversized = true;
      continue;
    }
    if (accepted.length >= room) {
      overflow = true;
      continue;
    }
    accepted.push(file);
  }

  if (oversized) errors.push(`单个文件不能超过 ${MAX_FILE_BYTES / 1024 / 1024} MB。`);
  if (overflow) errors.push(`最多还能加 ${room} 个文件，多余的已忽略。`);
  return { accepted, error: errors.length > 0 ? errors.join('') : null };
}

/** FileReader 的 data URL 前缀在逗号前，模型和 VFS 只要后半段。 */
export function readFileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      if (comma < 0) {
        reject(new Error('读取文件失败'));
        return;
      }
      resolve(result.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}
