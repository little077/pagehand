import { fileExtension, isMarkdownPath, isPlainPath } from './plan';

/**
 * 导出用的表格模型：表头一行 + 若干数据行，单元格统一是字符串。
 * 数值/日期这类格式判断留给写出端（xlsx.ts），解析端只管把内容取出来。
 */
export interface ExportTable {
  /** 工作表名候选；Markdown 取最近的标题，CSV/JSON 用文件名。 */
  name: string;
  header: string[];
  rows: string[][];
}

/** 按文件类型选解析器；解析不出来时返回空数组，由调用方决定是报错还是退回纯文本。 */
export function extractTables(path: string, text: string): ExportTable[] {
  const extension = fileExtension(path);
  const name = stemOf(path);
  if (extension === '.csv') return fromDelimited(text, ',', name);
  if (extension === '.tsv') return fromDelimited(text, '\t', name);
  if (extension === '.json') return fromJson(text, name);
  if (isMarkdownPath(path)) return fromMarkdown(text);
  if (isPlainPath(path)) return [];
  return fromMarkdown(text);
}

function stemOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

// ─── Markdown ───────────────────────────────────────────────────────────────

function fromMarkdown(markdown: string): ExportTable[] {
  const lines = markdown.split(/\r?\n/);
  const tables: ExportTable[] = [];
  const nameCounts = new Map<string, number>();
  let heading = '';
  let inFence = false;
  let index = 0;

  while (index < lines.length) {
    const trimmed = (lines[index] ?? '').trim();

    if (/^(```|~~~)/.test(trimmed)) {
      inFence = !inFence;
      index += 1;
      continue;
    }
    if (inFence) {
      index += 1;
      continue;
    }

    const headingMatch = /^#{1,6}\s+(.+)$/.exec(trimmed);
    if (headingMatch?.[1]) {
      heading = stripInline(headingMatch[1]);
      index += 1;
      continue;
    }

    const next = (lines[index + 1] ?? '').trim();
    if (!looksLikeRow(trimmed) || !looksLikeRow(next)) {
      index += 1;
      continue;
    }

    const header = splitRow(trimmed);
    const delimiter = splitRow(next);
    if (header.length === 0 || header.length !== delimiter.length) {
      index += 1;
      continue;
    }
    if (!delimiter.every((cell) => /^:?-+:?$/.test(cell))) {
      index += 1;
      continue;
    }

    const rows: string[][] = [];
    let cursor = index + 2;
    while (cursor < lines.length) {
      const line = (lines[cursor] ?? '').trim();
      if (!looksLikeRow(line)) break;
      const cells = splitRow(line);
      if (cells.some((cell) => cell !== '')) rows.push(fitWidth(cells, header.length));
      cursor += 1;
    }

    tables.push({
      name: nextTableName(heading || `表格 ${tables.length + 1}`, nameCounts),
      header: header.map(stripInline),
      rows: rows.map((row) => row.map(stripInline)),
    });
    index = cursor;
  }

  return tables;
}

/** 同一个标题下有多张表时补序号，省得后面再猜哪个是哪个。 */
function nextTableName(base: string, counts: Map<string, number>): string {
  const seen = (counts.get(base) ?? 0) + 1;
  counts.set(base, seen);
  return seen === 1 ? base : `${base} ${seen}`;
}

function looksLikeRow(line: string): boolean {
  return line.includes('|') && line !== '';
}

/** 拆一行表格：尊重 `\|` 转义和反引号里的竖线，去掉首尾各一个管道符。 */
function splitRow(line: string): string[] {
  let body = line;
  if (body.startsWith('|')) body = body.slice(1);
  if (body.endsWith('|') && !body.endsWith('\\|')) body = body.slice(0, -1);

  const cells: string[] = [];
  let cell = '';
  let escaped = false;
  let inCode = false;

  for (const char of body) {
    if (escaped) {
      cell += char;
      escaped = false;
      continue;
    }
    if (char === '\\') {
      cell += char;
      escaped = true;
      continue;
    }
    if (char === '`') {
      inCode = !inCode;
      cell += char;
      continue;
    }
    if (char === '|' && !inCode) {
      cells.push(cell.trim());
      cell = '';
      continue;
    }
    cell += char;
  }
  cells.push(cell.trim());
  return cells;
}

// ─── CSV / TSV ──────────────────────────────────────────────────────────────

function fromDelimited(text: string, delimiter: string, name: string): ExportTable[] {
  const records = parseDelimited(text.replace(/^\uFEFF/, ''), delimiter).filter((record) =>
    record.some((cell) => cell.trim() !== ''),
  );
  if (records.length < 2) return [];
  const [header, ...body] = records;
  if (!header || header.length === 0) return [];
  const width = header.length;
  return [
    {
      name,
      header: header.map((cell) => cell.trim()),
      rows: body.map((row) => fitWidth(row, width)),
    },
  ];
}

/** RFC 4180：引号包裹、`""` 转义、字段内换行；引号只在单元格开头才算定界符。 */
export function parseDelimited(text: string, delimiter: string, strict = false): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = '';
  let quoted = false;
  let closed = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] as string;

    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
          closed = true;
        }
        continue;
      }
      cell += char;
      continue;
    }

    if (strict && closed && char !== delimiter && char !== '\r' && char !== '\n') return [];
    if (strict && char === '"' && cell !== '') return [];
    if (char === '"' && cell === '') {
      quoted = true;
      continue;
    }
    if (char === delimiter) {
      closed = false;
      record.push(cell);
      cell = '';
      continue;
    }
    if (char === '\n') {
      closed = false;
      record.push(cell);
      records.push(record);
      record = [];
      cell = '';
      continue;
    }
    if (char === '\r') {
      if (strict && text[index + 1] !== '\n') return [];
      continue;
    }
    cell += char;
  }

  if (strict && quoted) return [];
  if (cell !== '' || record.length > 0) {
    record.push(cell);
    records.push(record);
  }
  return records;
}

// ─── JSON ───────────────────────────────────────────────────────────────────

function fromJson(text: string, name: string): ExportTable[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }

  if (isRecord(parsed) && Array.isArray(parsed.columns) && Array.isArray(parsed.rows)) {
    const header = parsed.columns.map((value) => cellText(value));
    const rows = parsed.rows
      .filter(Array.isArray)
      .map((row) => fitWidth(row.map(cellText), header.length));
    return header.length > 0 ? [{ name, header, rows }] : [];
  }

  const list = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.rows)
      ? parsed.rows
      : [];
  if (list.length === 0) return [];

  if (list.every(isRecord)) {
    const keys: string[] = [];
    for (const item of list) {
      for (const key of Object.keys(item)) {
        if (!keys.includes(key)) keys.push(key);
      }
    }
    if (keys.length === 0) return [];
    return [
      {
        name,
        header: keys,
        rows: list.map((item) => keys.map((key) => cellText(item[key]))),
      },
    ];
  }

  const matrix = list.filter(Array.isArray) as unknown[][];
  if (matrix.length < 2) return [];
  const header = (matrix[0] ?? []).map(cellText);
  if (header.length === 0) return [];
  return [
    {
      name,
      header,
      rows: matrix.slice(1).map((row) => fitWidth(row.map(cellText), header.length)),
    },
  ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return '';
  }
}

// ─── 共享 ───────────────────────────────────────────────────────────────────

function fitWidth(cells: string[], width: number): string[] {
  const next = cells.slice(0, width).map((cell) => cell.trim());
  while (next.length < width) next.push('');
  return next;
}

/** 去掉行内 Markdown 标记，只留可读文本；Excel 单元格里不该出现 `**` 和反引号。 */
export function stripInline(value: string): string {
  return value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\\([\\`*_{}[\]()#+\-.!|])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
