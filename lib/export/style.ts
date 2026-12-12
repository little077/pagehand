/** 导出文档的样式：屏幕上是预览稿，打印按 A4 排版。单独成文件，打印页只需要这段 CSS，不该带上 Markdown 渲染器。 */
export const EXPORT_CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; }
body {
  color: #1b1f26;
  font-family: -apple-system, "PingFang SC", "Microsoft YaHei", "Segoe UI", "Noto Sans SC", sans-serif;
  font-size: 14px;
  line-height: 1.75;
  -webkit-font-smoothing: antialiased;
}
.ph-page { max-width: 820px; margin: 0 auto; padding: 36px 28px 72px; }
.ph-page > :first-child { margin-top: 0; }
h1, h2, h3, h4, h5, h6 { font-weight: 600; line-height: 1.35; margin: 1.6em 0 0.6em; break-after: avoid; }
h1 { font-size: 1.7em; }
h2 { font-size: 1.35em; padding-bottom: 0.25em; border-bottom: 1px solid #e2e5ea; }
h3 { font-size: 1.15em; }
h4, h5, h6 { font-size: 1em; }
p { margin: 0.75em 0; }
ul, ol { margin: 0.75em 0; padding-left: 1.5em; }
li { margin: 0.3em 0; }
li > ul, li > ol { margin: 0.3em 0; }
a { color: #1f6feb; text-decoration: none; word-break: break-all; }
blockquote { margin: 1em 0; padding: 0.2em 0 0.2em 1em; border-left: 3px solid #d8dce2; color: #4a4f57; }
hr { border: 0; border-top: 1px solid #e2e5ea; margin: 2em 0; }
img { max-width: 100%; height: auto; }
table { width: 100%; margin: 1em 0; border-collapse: collapse; font-size: 0.92em; }
th, td { border: 1px solid #d8dce2; padding: 7px 10px; text-align: left; vertical-align: top; }
th { background: #f4f5f7; font-weight: 600; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.9em;
  background: #f4f5f7;
  padding: 0.1em 0.35em;
  border-radius: 3px;
  word-break: break-word;
}
pre { margin: 1em 0; padding: 12px 14px; background: #f7f8fa; border-radius: 6px; overflow-x: auto; break-inside: avoid; }
pre code { background: none; padding: 0; font-size: 0.88em; }
.ph-plain {
  white-space: pre-wrap;
  word-break: break-word;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.88em;
  line-height: 1.7;
}
.ph-toolbar {
  position: sticky; top: 0; z-index: 10;
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 10px 16px; border-bottom: 1px solid #e2e5ea; background: rgba(255,255,255,0.94);
  backdrop-filter: blur(6px);
}
.ph-toolbar span { font-size: 12px; color: #6b7280; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ph-toolbar button {
  flex-shrink: 0; font: inherit; font-size: 12px; padding: 6px 12px; border-radius: 8px;
  border: 1px solid #d0d5dd; background: #fff; color: #1b1f26; cursor: pointer;
}
.ph-toolbar button:hover { background: #f5f6f8; }
.ph-toolbar button:disabled { opacity: 0.5; cursor: default; }
@media print {
  @page { size: A4; margin: 16mm 14mm; }
  body { font-size: 11pt; }
  .ph-page { max-width: none; padding: 0; }
  .ph-toolbar { display: none; }
  a { color: inherit; text-decoration: underline; }
  h2 { border-bottom-color: #d8dce2; }
}
`;
