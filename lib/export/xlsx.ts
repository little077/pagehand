import { strToU8, zipSync } from 'fflate';
import type { ExportTable } from './tables';

/**
 * 最小可用的 xlsx 写出：OOXML 是一包 zip，这里只生成 Excel 打开需要的 5 个部件，
 * 单元格一律用 inlineStr / 纯数字，不写 sharedStrings，也不支持公式。
 * 之所以自己写而不引表格库：本项目只需要「表头 + 数据行 + 列宽」，
 * 引入通用库要多背几百 KB 的固定成本；这里的实现由 tests/export/xlsx.test.ts 逐部件断言。
 */

const MAX_SHEET_NAME = 31;
const MIN_COLUMN_WIDTH = 8;
const MAX_COLUMN_WIDTH = 60;

/** 只有规范写法的十进制数才转成数值，避免把 007、1e5、+12 这类内容改坏。 */
const NUMERIC_CELL = /^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,10})?$/;

export function tablesToXlsx(tables: ExportTable[]): Uint8Array {
  const sheets = normalizeSheets(tables);
  if (sheets.length === 0) throw new Error('没有可写出的表格');

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(contentTypesXml(sheets.length)),
    '_rels/.rels': strToU8(ROOT_RELS_XML),
    'xl/workbook.xml': strToU8(workbookXml(sheets)),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRelsXml(sheets.length)),
    'xl/styles.xml': strToU8(STYLES_XML),
  };

  sheets.forEach((sheet, index) => {
    files[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(worksheetXml(sheet));
  });

  return zipSync(files, { level: 6 });
}

interface Sheet {
  name: string;
  header: string[];
  rows: string[][];
}

function normalizeSheets(tables: ExportTable[]): Sheet[] {
  const used = new Set<string>();
  const sheets: Sheet[] = [];
  for (const table of tables) {
    if (table.header.length === 0) continue;
    sheets.push({
      name: uniqueSheetName(table.name, used, sheets.length),
      header: table.header,
      rows: table.rows,
    });
  }
  return sheets;
}

function uniqueSheetName(raw: string, used: Set<string>, index: number): string {
  const cleaned =
    raw
      .replace(/[[\]:*?/\\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_SHEET_NAME) || `Sheet ${index + 1}`;
  let name = cleaned;
  let suffixIndex = 2;
  while (used.has(name.toLowerCase())) {
    const suffix = ` (${suffixIndex})`;
    name = `${cleaned.slice(0, MAX_SHEET_NAME - suffix.length)}${suffix}`;
    suffixIndex += 1;
  }
  used.add(name.toLowerCase());
  return name;
}

function worksheetXml(sheet: Sheet): string {
  let columnCount = sheet.header.length;
  for (const row of sheet.rows) columnCount = Math.max(columnCount, row.length);
  const widths = columnWidths(sheet, columnCount);

  const rows: string[] = [];
  const headerCells = sheet.header.map((value, index) =>
    cellXml(`${columnName(index)}1`, value, HEADER_STYLE),
  );
  rows.push(`<row r="1">${headerCells.join('')}</row>`);

  sheet.rows.forEach((row, rowIndex) => {
    const rowNumber = rowIndex + 2;
    const cells: string[] = [];
    row.forEach((value, index) => {
      const cell = cellXml(`${columnName(index)}${rowNumber}`, value, BODY_STYLE);
      if (cell) cells.push(cell);
    });
    rows.push(cells.length > 0 ? `<row r="${rowNumber}">${cells.join('')}</row>` : '');
  });

  const cols = widths
    .map(
      (width, index) =>
        `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`,
    )
    .join('');

  return [
    XML_DECL,
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<sheetViews><sheetView workbookViewId="0">',
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>',
    '</sheetView></sheetViews>',
    `<cols>${cols}</cols>`,
    `<sheetData>${rows.join('')}</sheetData>`,
    '</worksheet>',
  ].join('');
}

const HEADER_STYLE = '1';
const BODY_STYLE = '0';

function cellXml(reference: string, raw: string, style: string): string {
  if (raw === '') return '';
  const trimmed = raw.trim();
  if (trimmed === raw && NUMERIC_CELL.test(trimmed)) {
    return `<c r="${reference}" s="${style}"><v>${trimmed}</v></c>`;
  }
  return `<c r="${reference}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(raw)}</t></is></c>`;
}

function columnWidths(sheet: Sheet, columnCount: number): number[] {
  const widest: number[] = [];
  for (let index = 0; index < columnCount; index += 1) {
    widest.push(displayWidth(sheet.header[index] ?? ''));
  }
  for (const row of sheet.rows) {
    for (let index = 0; index < row.length && index < columnCount; index += 1) {
      widest[index] = Math.max(widest[index] ?? 0, displayWidth(row[index] ?? ''));
    }
  }
  return widest.map((width) => Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, width + 2)));
}

/** 东亚宽字符按两格算，否则中文列会被压得很窄。 */
function displayWidth(value: string): number {
  let width = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    width += isWide(code) ? 2 : 1;
  }
  return width;
}

function isWide(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1f9ff)
  );
}

function columnName(index: number): string {
  let current = index + 1;
  let name = '';
  while (current > 0) {
    const remainder = (current - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    current = Math.floor((current - 1) / 26);
  }
  return name;
}

function escapeXml(value: string): string {
  let result = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    // XML 1.0 不允许大部分控制字符，写进去 Excel 会直接判文件损坏。
    if (
      (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
      code === 0xfffe ||
      code === 0xffff
    ) {
      continue;
    }
    if (char === '&') result += '&amp;';
    else if (char === '<') result += '&lt;';
    else if (char === '>') result += '&gt;';
    else if (char === '"') result += '&quot;';
    else result += char;
  }
  return result;
}

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function contentTypesXml(sheetCount: number): string {
  const sheets = Array.from(
    { length: sheetCount },
    (_value, index) =>
      `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  ).join('');
  return [
    XML_DECL,
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    sheets,
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    '</Types>',
  ].join('');
}

const ROOT_RELS_XML = [
  XML_DECL,
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
  '</Relationships>',
].join('');

function workbookXml(sheets: Sheet[]): string {
  const entries = sheets
    .map(
      (sheet, index) =>
        `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
    )
    .join('');
  return [
    XML_DECL,
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    `<sheets>${entries}</sheets>`,
    '</workbook>',
  ].join('');
}

function workbookRelsXml(sheetCount: number): string {
  const sheets = Array.from(
    { length: sheetCount },
    (_value, index) =>
      `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
  ).join('');
  return [
    XML_DECL,
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    sheets,
    `<Relationship Id="rId${sheetCount + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    '</Relationships>',
  ].join('');
}

const STYLES_XML = [
  XML_DECL,
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
  '<fonts count="2">',
  '<font><sz val="11"/><name val="Calibri"/></font>',
  '<font><b/><sz val="11"/><name val="Calibri"/></font>',
  '</fonts>',
  '<fills count="3">',
  '<fill><patternFill patternType="none"/></fill>',
  '<fill><patternFill patternType="gray125"/></fill>',
  '<fill><patternFill patternType="solid"><fgColor rgb="FFF2F3F5"/><bgColor indexed="64"/></patternFill></fill>',
  '</fills>',
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>',
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
  '<cellXfs count="2">',
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>',
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>',
  '</cellXfs>',
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
  '</styleSheet>',
].join('');
