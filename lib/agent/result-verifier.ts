import { parseDelimited } from '@/lib/export/tables';
import { isDeliverablePath } from '@/lib/vfs/paths';
import { readTextFile } from '@/lib/vfs/store';
import type { DeliveryPlan } from './task-plan';

export interface DeliveryCheck {
  status: 'missing' | 'ambiguous' | 'unreadable' | 'invalid' | 'mismatch' | 'matched';
  path?: string;
  rows: number | null;
  duplicates?: number;
}

function records(text: string, format: DeliveryPlan['format']): string[] | null {
  const source = text.replace(/^\uFEFF/, '');
  if (format === 'json') {
    const rows: unknown = JSON.parse(source);
    if (!Array.isArray(rows)) return null;
    const keys: string[] = [];
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
      const fields = Object.keys(row).sort();
      if (
        !fields.length ||
        fields.some((k) => !k.trim()) ||
        !fields.some((k) => row[k] != null && String(row[k]).trim())
      )
        return null;
      keys.push(
        JSON.stringify(fields.map((k) => [k, typeof row[k] === 'string' ? row[k].trim() : row[k]])),
      );
    }
    return keys;
  }
  const [header, ...rows] = parseDelimited(source, format === 'csv' ? ',' : '\t', true)
    .map((row) => row.map((cell) => cell.trim()))
    .filter((row) => row.some(Boolean));
  if (!header || header.some((cell) => !cell) || new Set(header).size !== header.length)
    return null;
  const columns = JSON.stringify(header);
  const keys: string[] = [];
  for (const row of rows) {
    const key = JSON.stringify(row);
    if (row.length !== header.length || key === columns) return null;
    keys.push(key);
  }
  return keys;
}

export function verifyRecords(text: string, plan: DeliveryPlan): DeliveryCheck {
  try {
    const keys = records(text, plan.format);
    if (keys) {
      const rows = new Set(keys).size;
      const duplicates = keys.length - rows;
      return {
        rows,
        duplicates,
        status: rows === plan.expected && !duplicates ? 'matched' : 'mismatch',
      };
    }
  } catch {
    // JSON 解析错误只反馈格式问题，不把文件原文带入提示。
  }
  return { status: 'invalid', rows: null };
}

// 只追踪本任务成功写入的文件，不能拿同会话的历史文件充数。
export class ResultVerifier {
  private readonly paths = new Set<string>();

  record(tool: string, details: unknown): boolean {
    const d = details as { path?: unknown; from?: unknown; to?: unknown } | undefined;
    if ((tool === 'write_file' || tool === 'edit_file') && typeof d?.path === 'string') {
      this.paths.add(d.path);
      return true;
    }
    if (tool === 'delete_file' && typeof d?.path === 'string') return this.paths.delete(d.path);
    if (tool === 'move_file' && typeof d?.from === 'string' && typeof d.to === 'string') {
      let moved = false;
      for (const path of [...this.paths]) {
        if (path !== d.from && !path.startsWith(`${d.from}/`)) continue;
        this.paths.delete(path);
        this.paths.add(d.to + path.slice(d.from.length));
        moved = true;
      }
      return moved;
    }
    return false;
  }

  async check(sessionId: string, plan: DeliveryPlan): Promise<DeliveryCheck> {
    const files = [...this.paths].filter(
      (path) => isDeliverablePath(path) && path.toLowerCase().endsWith(`.${plan.format}`),
    );
    const [path] = files;
    if (!path) return { status: 'missing', rows: null };
    if (files.length > 1) return { status: 'ambiguous', rows: null };
    try {
      const file = await readTextFile(sessionId, path);
      if (file) return { ...verifyRecords(file.text, plan), path };
    } catch {
      // 存储不可用不能把生成的文字当成交付。
    }
    return { status: 'unreadable', rows: null, path };
  }
}
