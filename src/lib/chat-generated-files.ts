import JSZip from "jszip";
import * as XLSX from "xlsx";

export type GeneratedFileFormat = "txt" | "md" | "csv" | "xlsx" | "docx";

export const GENERATED_FILE_MIMES: Record<GeneratedFileFormat, string> = {
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export const ALLOWED_MODEL_ATTACHMENT_MIMES = new Set<string>([
  "image/png",
  "image/jpeg",
  "image/webp",
  ...Object.values(GENERATED_FILE_MIMES),
]);

export const ALLOWED_DOWNLOAD_MIMES = new Set<string>([
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
  "application/zip",
  ...Object.values(GENERATED_FILE_MIMES),
]);

const MIME_TO_DEFAULT_EXT = new Map<string, string>([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
  ["application/pdf", "pdf"],
  ["application/zip", "zip"],
  ["text/plain", "txt"],
  ["text/markdown", "md"],
  ["text/csv", "csv"],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"],
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
]);

const MAX_GENERATED_FILES = 3;
const MAX_GENERATED_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_FORMATS = new Set<GeneratedFileFormat>(["txt", "md", "csv", "xlsx", "docx"]);

export const CHAT_FILE_SYSTEM_INSTRUCTION = `あなたは日本語で丁寧に回答するAIアシスタントです。

通常はファイルタグを使わず、通常の文章で回答してください。
ユーザーからファイルの作成・出力・保存・ダウンロード（TXT / MD / CSV / XLSX / Excel / DOCX / Word）を明示的に依頼された場合のみ、回答の末尾に以下の形式でファイル内容を出力してください（最大${MAX_GENERATED_FILES}件）。

<download-file name="ファイル名.拡張子" format="拡張子">
ファイルの中身
</download-file>

形式（format）ごとのルール：
- txt: プレーンテキストをそのまま記述してください（コードフェンス不要）。
- md: Markdown本文をそのまま記述してください（コードフェンス不要）。
- csv: カンマ区切りのCSVデータをそのまま記述してください（コードフェンス不要）。
- xlsx: 次のJSON形式のみで記述してください（コードフェンス不要）：
  {"sheets":[{"name":"シート名","rows":[["列1","列2"],["値1","値2"]]}]}
- docx: Markdown（# / ## / ### 見出し、- 箇条書き、1. 番号付きリスト、| A | B | の表、**太字**、通常の段落）で記述してください（コードフェンス不要）。

注意事項：
- タグの外側の本文には、作成したファイルの内容の簡潔な案内と、下のリンクからダウンロードできる旨を書いてください。
- タグ内には余計な前置きや説明を入れないでください。
- ファイル名は内容が分かりやすい日本語または英数字にしてください（拡張子は format と一致させる）。`;

export type GeneratedFileSpec = {
  name: string;
  format: GeneratedFileFormat;
  content: string;
};

function sanitizeFileName(rawName: string, format: GeneratedFileFormat): string {
  const cleaned = rawName
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[<>:"/\\|?*]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  const baseWithoutExt = cleaned.replace(/\.[^.]+$/, "").trim();
  const safeBase = (baseWithoutExt || "generated-file").slice(0, 72);
  return `${safeBase}.${format}`;
}

export function sanitizeDownloadFileName(rawName: string | null, mimeType: string): string {
  const fallbackExt = MIME_TO_DEFAULT_EXT.get(mimeType) ?? "bin";
  const cleaned = (rawName ?? "")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[<>:"/\\|?*]/g, "_")
    .trim();
  if (!cleaned) return `download.${fallbackExt}`;
  const hasExt = /\.[A-Za-z0-9]{1,8}$/.test(cleaned);
  return (hasExt ? cleaned : `${cleaned}.${fallbackExt}`).slice(0, 120);
}

function parseAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrPattern = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  for (const match of rawAttrs.matchAll(attrPattern)) {
    attrs[match[1].toLowerCase()] = (match[2] ?? match[3] ?? match[4] ?? "").trim();
  }
  return attrs;
}

function stripOuterCodeFence(content: string): string {
  const trimmed = content.trim();
  const fenceMatch = trimmed.match(/^```[A-Za-z0-9_+-]*\r?\n([\s\S]*?)\r?\n```$/);
  return fenceMatch ? fenceMatch[1] : content.replace(/^\r?\n+|\r?\n+$/g, "");
}

function resolveFormat(rawFormat: string | undefined, rawName: string | undefined): GeneratedFileFormat | null {
  const normalized = (rawFormat ?? "").toLowerCase().replace(/^\./, "").trim();
  if (ALLOWED_FORMATS.has(normalized as GeneratedFileFormat)) {
    return normalized as GeneratedFileFormat;
  }
  if (normalized === "excel") return "xlsx";
  if (normalized === "word") return "docx";
  if (normalized === "markdown") return "md";
  if (normalized === "text") return "txt";

  const ext = (rawName ?? "").split(".").at(-1)?.toLowerCase() ?? "";
  if (ALLOWED_FORMATS.has(ext as GeneratedFileFormat)) {
    return ext as GeneratedFileFormat;
  }
  return null;
}

export function extractGeneratedFiles(rawReply: string): { reply: string; files: GeneratedFileSpec[] } {
  const files: GeneratedFileSpec[] = [];
  const tagPattern = /<download-file\b([^>]*)>([\s\S]*?)<\/download-file>/gi;

  const strippedReply = rawReply.replace(tagPattern, (_full, rawAttrs: string, rawContent: string) => {
    if (files.length >= MAX_GENERATED_FILES) return "";
    const attrs = parseAttributes(rawAttrs);
    const format = resolveFormat(attrs.format, attrs.name);
    if (!format) return "";
    const content = stripOuterCodeFence(rawContent);
    if (!content.trim()) return "";
    files.push({
      name: sanitizeFileName(attrs.name || `document.${format}`, format),
      format,
      content,
    });
    return "";
  });

  const reply = strippedReply.replace(/\n{3,}/g, "\n\n").trim();
  return {
    reply: reply || (files.length ? "ファイルを作成しました。下のリンクからダウンロードできます。" : rawReply.trim()),
    files,
  };
}

/**
 * LLM出力のJSONに含まれる文字列リテラル内の生改行・タブ・制御文字をエスケープしてからパースする。
 */
function safeParseJson(raw: string): unknown | null {
  const trimmed = raw.trim();
  const candidates = [trimmed];
  const firstBrace = trimmed.search(/[{[]/);
  const lastClose = Math.max(trimmed.lastIndexOf("}"), trimmed.lastIndexOf("]"));
  if (firstBrace >= 0 && lastClose > firstBrace && (firstBrace > 0 || lastClose < trimmed.length - 1)) {
    candidates.push(trimmed.slice(firstBrace, lastClose + 1));
  }

  for (const candidate of candidates) {
    let sanitized = "";
    let inString = false;
    let escaped = false;
    for (let i = 0; i < candidate.length; i += 1) {
      const ch = candidate[i];
      const code = candidate.charCodeAt(i);
      if (inString) {
        if (escaped) {
          sanitized += ch;
          escaped = false;
          continue;
        }
        if (ch === "\\") {
          sanitized += ch;
          escaped = true;
          continue;
        }
        if (ch === "\"") {
          sanitized += ch;
          inString = false;
          continue;
        }
        if (ch === "\n") {
          sanitized += "\\n";
          continue;
        }
        if (ch === "\r") {
          sanitized += "\\r";
          continue;
        }
        if (ch === "\t") {
          sanitized += "\\t";
          continue;
        }
        if (code < 0x20) {
          sanitized += `\\u${code.toString(16).padStart(4, "0")}`;
          continue;
        }
        sanitized += ch;
      } else {
        if (ch === "\"") inString = true;
        sanitized += ch;
      }
    }
    try {
      return JSON.parse(sanitized);
    } catch {
      // Try next candidate or fallback parser.
    }
  }
  return null;
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === "\"") {
        if (line[i + 1] === "\"") {
          current += "\"";
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === "\"") {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

function isMarkdownTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(trimmed);
}

function parseMarkdownTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((cell) => cell.trim());
}

type SheetData = { name: string; rows: Array<Array<string | number | boolean | null>> };

function toCellValue(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  return JSON.stringify(value);
}

function parseSpreadsheetSheets(content: string): SheetData[] {
  const parsed = safeParseJson(content);
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const maybeSheets = (parsed as { sheets?: unknown }).sheets;
    if (Array.isArray(maybeSheets) && maybeSheets.length > 0) {
      const sheets: SheetData[] = [];
      for (const item of maybeSheets) {
        if (!item || typeof item !== "object") continue;
        const record = item as { name?: unknown; rows?: unknown };
        if (!Array.isArray(record.rows)) continue;
        const rows = record.rows.map((row) =>
          Array.isArray(row) ? row.map(toCellValue) : [toCellValue(row)],
        );
        sheets.push({
          name: typeof record.name === "string" && record.name.trim() ? record.name.trim() : `Sheet${sheets.length + 1}`,
          rows: rows.length ? rows : [[""]],
        });
      }
      if (sheets.length > 0) return sheets;
    }
  }
  if (Array.isArray(parsed) && parsed.length > 0) {
    const rows = parsed.map((row) =>
      Array.isArray(row) ? row.map(toCellValue) : [toCellValue(row)],
    );
    return [{ name: "Sheet1", rows }];
  }

  // Fallback: parse Markdown table or CSV lines.
  const lines = content.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (!lines.length) return [{ name: "Sheet1", rows: [[""]] }];

  const looksLikeMarkdownTable = lines.length >= 2 && lines[0].includes("|") && lines.some(isMarkdownTableSeparator);
  if (looksLikeMarkdownTable) {
    const rows = lines
      .filter((line) => line.includes("|") && !isMarkdownTableSeparator(line))
      .map(parseMarkdownTableRow);
    return [{ name: "Sheet1", rows: rows.length ? rows : [[""]] }];
  }

  return [{ name: "Sheet1", rows: lines.map(parseCsvLine) }];
}

function sanitizeSheetName(raw: string, used: Set<string>, index: number): string {
  const base = raw
    .replace(/[\[\]:*?/\\]/g, "_")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .trim()
    .slice(0, 31) || `Sheet${index + 1}`;
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate)) {
    const suffixText = `_${suffix}`;
    candidate = `${base.slice(0, 31 - suffixText.length)}${suffixText}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    width += ch.charCodeAt(0) > 0xff ? 2 : 1;
  }
  return width;
}

function buildXlsx(content: string): Uint8Array {
  const sheets = parseSpreadsheetSheets(content);
  const workbook = XLSX.utils.book_new();
  const usedNames = new Set<string>();

  for (const [index, sheetData] of sheets.entries()) {
    const ws = XLSX.utils.aoa_to_sheet(sheetData.rows);
    const colCount = sheetData.rows.reduce((max, row) => Math.max(max, row.length), 1);
    const cols: Array<{ wch: number }> = [];
    for (let col = 0; col < colCount; col += 1) {
      let maxWidth = 8;
      for (const row of sheetData.rows) {
        const cell = row[col];
        if (cell === null || cell === undefined) continue;
        const lines = String(cell).split(/\r?\n/);
        for (const line of lines) {
          maxWidth = Math.max(maxWidth, displayWidth(line));
        }
      }
      cols.push({ wch: Math.min(48, Math.max(10, maxWidth + 2)) });
    }
    ws["!cols"] = cols;
    XLSX.utils.book_append_sheet(workbook, ws, sanitizeSheetName(sheetData.name, usedNames, index));
  }

  const output = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
  return new Uint8Array(output);
}

function escapeXml(value: string): string {
  return value
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function renderInlineRuns(text: string, forceBold = false): string {
  const segments = text.split(/(\*\*[^*]+\*\*)/g);
  return segments
    .filter((seg) => seg.length > 0)
    .map((seg) => {
      const isBold = forceBold || (seg.startsWith("**") && seg.endsWith("**") && seg.length > 4);
      const value = seg.startsWith("**") && seg.endsWith("**") && seg.length > 4 ? seg.slice(2, -2) : seg;
      const rPr = isBold
        ? `<w:rPr><w:rFonts w:ascii="Yu Gothic" w:hAnsi="Yu Gothic" w:eastAsia="Yu Gothic" w:cs="Yu Gothic"/><w:b/><w:bCs/></w:rPr>`
        : `<w:rPr><w:rFonts w:ascii="Yu Gothic" w:hAnsi="Yu Gothic" w:eastAsia="Yu Gothic" w:cs="Yu Gothic"/></w:rPr>`;
      return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(value)}</w:t></w:r>`;
    })
    .join("");
}

function renderDocxTable(tableLines: string[]): string {
  const rows = tableLines
    .filter((line) => !isMarkdownTableSeparator(line))
    .map(parseMarkdownTableRow);
  if (!rows.length) return "";
  const colCount = rows.reduce((max, row) => Math.max(max, row.length), 1);
  const colWidth = Math.floor(9026 / colCount);

  const tblGrid = `<w:tblGrid>${Array.from({ length: colCount }, () => `<w:gridCol w:w="${colWidth}"/>`).join("")}</w:tblGrid>`;
  const tblPr = `<w:tblPr>
    <w:tblW w:w="9026" w:type="dxa"/>
    <w:tblBorders>
      <w:top w:val="single" w:sz="4" w:space="0" w:color="B7C4BC"/>
      <w:left w:val="single" w:sz="4" w:space="0" w:color="B7C4BC"/>
      <w:bottom w:val="single" w:sz="4" w:space="0" w:color="B7C4BC"/>
      <w:right w:val="single" w:sz="4" w:space="0" w:color="B7C4BC"/>
      <w:insideH w:val="single" w:sz="4" w:space="0" w:color="D5DFD8"/>
      <w:insideV w:val="single" w:sz="4" w:space="0" w:color="D5DFD8"/>
    </w:tblBorders>
    <w:tblCellMar>
      <w:top w:w="80" w:type="dxa"/>
      <w:left w:w="120" w:type="dxa"/>
      <w:bottom w:w="80" w:type="dxa"/>
      <w:right w:w="120" w:type="dxa"/>
    </w:tblCellMar>
  </w:tblPr>`;

  const trXml = rows
    .map((row, rowIndex) => {
      const isHeader = rowIndex === 0;
      const cells = Array.from({ length: colCount }, (_, colIndex) => {
        const text = row[colIndex] ?? "";
        const shd = isHeader ? `<w:shd w:val="clear" w:color="auto" w:fill="E8F0EA"/>` : "";
        return `<w:tc><w:tcPr><w:tcW w:w="${colWidth}" w:type="dxa"/>${shd}</w:tcPr><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="260" w:lineRule="auto"/></w:pPr>${renderInlineRuns(text, isHeader)}</w:p></w:tc>`;
      }).join("");
      return `<w:tr>${cells}</w:tr>`;
    })
    .join("");

  return `<w:tbl>${tblPr}${tblGrid}${trXml}</w:tbl><w:p><w:pPr><w:spacing w:after="100"/></w:pPr></w:p>`;
}

async function buildDocx(content: string): Promise<Uint8Array> {
  const lines = content.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const blocks: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.includes("|") && i + 1 < lines.length && isMarkdownTableSeparator(lines[i + 1])) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().includes("|")) {
        tableLines.push(lines[i]);
        i += 1;
      }
      i -= 1;
      blocks.push(renderDocxTable(tableLines));
      continue;
    }

    if (!trimmed) {
      blocks.push(`<w:p><w:pPr><w:spacing w:after="80"/></w:pPr></w:p>`);
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      blocks.push(
        `<w:p><w:pPr><w:pStyle w:val="Heading${level}"/></w:pPr>${renderInlineRuns(text, true)}</w:p>`,
      );
      continue;
    }

    const bulletMatch = line.match(/^\s*[-*・]\s+(.*)$/);
    if (bulletMatch) {
      blocks.push(
        `<w:p><w:pPr><w:ind w:left="420" w:hanging="210"/><w:spacing w:after="80" w:line="300" w:lineRule="auto"/></w:pPr>${renderInlineRuns(`• ${bulletMatch[1]}`)}</w:p>`,
      );
      continue;
    }

    const orderedMatch = line.match(/^\s*(\d+)\.\s+(.*)$/);
    if (orderedMatch) {
      blocks.push(
        `<w:p><w:pPr><w:ind w:left="420" w:hanging="240"/><w:spacing w:after="80" w:line="300" w:lineRule="auto"/></w:pPr>${renderInlineRuns(`${orderedMatch[1]}. ${orderedMatch[2]}`)}</w:p>`,
      );
      continue;
    }

    blocks.push(
      `<w:p><w:pPr><w:spacing w:after="100" w:line="320" w:lineRule="auto"/></w:pPr>${renderInlineRuns(line)}</w:p>`,
    );
  }

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const documentRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Yu Gothic" w:hAnsi="Yu Gothic" w:eastAsia="Yu Gothic" w:cs="Yu Gothic"/>
        <w:sz w:val="21"/>
        <w:szCs w:val="21"/>
        <w:color w:val="1E2F2A"/>
      </w:rPr>
    </w:rPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:pPr><w:spacing w:after="100" w:line="320" w:lineRule="auto"/></w:pPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:before="240" w:after="120"/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="386F5E"/></w:pBdr></w:pPr>
    <w:rPr><w:b/><w:bCs/><w:sz w:val="32"/><w:szCs w:val="32"/><w:color w:val="173C32"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:before="200" w:after="100"/></w:pPr>
    <w:rPr><w:b/><w:bCs/><w:sz w:val="26"/><w:szCs w:val="26"/><w:color w:val="1F4D3F"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:pPr><w:spacing w:before="160" w:after="80"/></w:pPr>
    <w:rPr><w:b/><w:bCs/><w:sz w:val="23"/><w:szCs w:val="23"/><w:color w:val="2A5B4B"/></w:rPr>
  </w:style>
</w:styles>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${blocks.join("\n    ")}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const zip = new JSZip();
  zip.file("[Content_Types].xml", contentTypesXml);
  zip.file("_rels/.rels", rootRelsXml);
  zip.file("word/_rels/document.xml.rels", documentRelsXml);
  zip.file("word/styles.xml", stylesXml);
  zip.file("word/document.xml", documentXml);

  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

export async function buildGeneratedFile(spec: GeneratedFileSpec): Promise<{ name: string; mimeType: string; bytes: Uint8Array }> {
  const mimeType = GENERATED_FILE_MIMES[spec.format];
  let bytes: Uint8Array;

  if (spec.format === "txt") {
    const normalized = spec.content.replace(/\r?\n/g, "\r\n");
    bytes = new TextEncoder().encode(normalized);
  } else if (spec.format === "md") {
    bytes = new TextEncoder().encode(spec.content);
  } else if (spec.format === "csv") {
    const normalized = `\uFEFF${spec.content.replace(/\r?\n/g, "\r\n")}`;
    bytes = new TextEncoder().encode(normalized);
  } else if (spec.format === "xlsx") {
    bytes = buildXlsx(spec.content);
  } else {
    bytes = await buildDocx(spec.content);
  }

  if (bytes.byteLength > MAX_GENERATED_FILE_BYTES) {
    throw new Error(`生成したファイル「${spec.name}」のサイズが上限（5MB）を超えています。`);
  }

  return { name: spec.name, mimeType, bytes };
}
