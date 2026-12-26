import JSZip from "jszip";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import * as XLSX from "xlsx";
import { DlpRequestError, inspectAndDeidentify } from "@/lib/pii";

const WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const MAX_TEXT_LENGTH = 20_000;
const MAX_FILE_BYTES = 3_500_000;
const ALLOWED_EXTENSIONS = new Set(["txt", "md", "docx", "xlsx", "xls"]);
const SURROGATE_TOKEN_PATTERN = /[A-Z][A-Z0-9_]*_TOKEN\(\d+\):[A-Za-z0-9+/=]+?(?=[A-Z][A-Z0-9_]*_TOKEN\(\d+\):|[^A-Za-z0-9+/=]|$)/g;
type XmlDocument = ReturnType<DOMParser["parseFromString"]>;
type XmlElement = ReturnType<XmlDocument["getElementsByTagNameNS"]>[number];
type XmlNode = NonNullable<ReturnType<XmlElement["childNodes"]["item"]>>;

export class FileMaskingError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export type FileMaskingResult = {
  bytes: Uint8Array;
  extension: string;
  findings: Array<{ infoType: string; count: number; likelihood?: string }>;
};

function getExtension(fileName: string): string {
  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (!ALLOWED_EXTENSIONS.has(extension)) {
    throw new FileMaskingError(415, "対応形式は .txt、.md、.docx、.xlsx、.xls です。.doc は対象外です。");
  }
  return extension;
}

function assertDlpConfigured() {
  if (!process.env.GOOGLE_CLOUD_PROJECT || !process.env.DLP_KMS_KEY_NAME || !process.env.DLP_KMS_WRAPPED_KEY_B64) {
    throw new FileMaskingError(503, "Sensitive Data Protectionと復元可能なトークン化に必要な環境変数が未設定です。");
  }
}

async function maskSegments(segments: string[], registeredNames: string[]) {
  const masked: string[] = [];
  const findings = new Map<string, { count: number; likelihood?: string }>();
  let batch: string[] = [];
  let batchLength = 0;
  const flush = async () => {
    if (!batch.length) return;
    const markers = batch.map((_, index) => `[[[SEGMENT_${String(index).padStart(4, "0")}]]]`);
    const source = batch.map((segment, index) => `${markers[index]}${segment}`).join("");
    const result = await inspectAndDeidentify(source, registeredNames);
    if (result.mode !== "google-cloud") {
      throw new FileMaskingError(503, "この機能はSensitive Data Protectionの実接続が必要です。デモ用の置換は使いません。");
    }
    for (const finding of result.findings) {
      const previous = findings.get(finding.infoType) ?? { count: 0, likelihood: finding.likelihood };
      previous.count += finding.count;
      previous.likelihood = finding.likelihood ?? previous.likelihood;
      findings.set(finding.infoType, previous);
    }
    const output: string[] = [];
    for (let index = 0; index < markers.length; index += 1) {
      const marker = markers[index];
      const start = result.maskedText.indexOf(marker);
      const nextMarker = markers[index + 1];
      const end = nextMarker ? result.maskedText.indexOf(nextMarker, start + marker.length) : result.maskedText.length;
      if (start < 0 || end < 0 || result.maskedText.indexOf(marker, start + marker.length) >= 0) {
        throw new FileMaskingError(502, "DLP処理中に文書の区切りを確認できませんでした。ファイルを小さく分けて再度お試しください。");
      }
      output.push(result.maskedText.slice(start + marker.length, end).replace(SURROGATE_TOKEN_PATTERN, "●●●"));
    }
    masked.push(...output);
    batch = [];
    batchLength = 0;
  };

  for (const segment of segments) {
    if (segment.length > MAX_TEXT_LENGTH) {
      throw new FileMaskingError(413, "1つの段落またはセルが20,000文字を超えています。ファイルを分けてください。");
    }
    if (batch.length >= 300 || batchLength + segment.length > 9_000) await flush();
    batch.push(segment);
    batchLength += segment.length;
  }
  await flush();
  return { masked, findings: [...findings.entries()].map(([infoType, value]) => ({ infoType, ...value })) };
}

function maskPlainText(bytes: Uint8Array, registeredNames: string[]) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
  if (text.length > MAX_TEXT_LENGTH) throw new FileMaskingError(413, "テキストファイルは20,000文字以内にしてください。");
  return maskSegments([text], registeredNames);
}

function textNodesInParagraph(paragraph: XmlElement): XmlElement[] {
  const nodes: XmlElement[] = [];
  const visit = (node: XmlNode) => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue;
      const element = child as XmlElement;
      if (element.namespaceURI === WORD_NS && element.localName === "p") continue;
      if (element.namespaceURI === WORD_NS && ["t", "delText"].includes(element.localName ?? "")) nodes.push(element);
      else visit(element);
    }
  };
  visit(paragraph);
  return nodes;
}

async function maskDocx(bytes: Uint8Array, registeredNames: string[]) {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  } catch {
    throw new FileMaskingError(400, "DOCXファイルを開けません。破損、暗号化、または形式違いの可能性があります。");
  }
  const paragraphNodes: Array<{ fileName: string; nodes: XmlElement[]; original: string }> = [];
  const xmlParts = new Map<string, { document: XmlDocument; changed: boolean }>();
  let totalLength = 0;
  for (const fileName of Object.keys(zip.files).filter((name) => /^word\/.*\.xml$/i.test(name) && !zip.files[name].dir)) {
    const file = zip.file(fileName);
    if (!file) continue;
    const xml = await file.async("string");
    let document: XmlDocument;
    try {
      document = new DOMParser({
        onError: (level, message) => { if (level !== "warning") throw new Error(message); },
      }).parseFromString(xml, "application/xml");
    } catch {
      throw new FileMaskingError(400, "DOCX内のXMLを安全に読み取れませんでした。");
    }
    const paragraphs = Array.from(document.getElementsByTagNameNS(WORD_NS, "p"));
    for (const paragraph of paragraphs) {
      const nodes = textNodesInParagraph(paragraph);
      if (!nodes.length) continue;
      const original = nodes.map((node) => node.textContent ?? "").join("");
      totalLength += original.length;
      if (totalLength > MAX_TEXT_LENGTH) throw new FileMaskingError(413, "文書内のテキストが20,000文字を超えています。ファイルを分けてください。");
      paragraphNodes.push({ fileName, nodes, original });
    }
    xmlParts.set(fileName, { document, changed: false });
  }
  if (!paragraphNodes.length) throw new FileMaskingError(400, "DOCX内に処理できる本文テキストがありません。");
  const result = await maskSegments(paragraphNodes.map(({ original }) => original), registeredNames);
  paragraphNodes.forEach(({ fileName, nodes }, index) => {
    const maskedText = result.masked[index];
    nodes[0].textContent = maskedText;
    for (const node of nodes.slice(1)) node.textContent = "";
    const xml = xmlParts.get(fileName);
    if (xml) xml.changed = true;
  });
  for (const [fileName, part] of xmlParts) {
    if (part.changed) zip.file(fileName, new XMLSerializer().serializeToString(part.document));
  }
  return { bytes: await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }), findings: result.findings };
}

async function maskSpreadsheet(bytes: Uint8Array, extension: string, registeredNames: string[]) {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(bytes, { type: "array", cellFormula: true, cellText: true, cellDates: false });
  } catch {
    throw new FileMaskingError(400, "Excelファイルを開けません。破損、暗号化、または形式違いの可能性があります。");
  }
  const segments: string[] = [];
  const applyMaskedText: Array<(masked: string) => void> = [];
  let totalLength = 0;
  const addText = (text: string, apply: (masked: string) => void) => {
    totalLength += text.length;
    if (totalLength > MAX_TEXT_LENGTH) throw new FileMaskingError(413, "Excelファイル内のテキストが20,000文字を超えています。");
    segments.push(text);
    applyMaskedText.push(apply);
  };
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    for (const address of Object.keys(sheet).filter((key) => !key.startsWith("!"))) {
      const cell = sheet[address] as XLSX.CellObject | undefined;
      if (!cell) continue;
      if (typeof cell.v === "string") {
        const original = cell.v;
        addText(original, (masked) => {
          if (cell.f && masked !== original) throw new FileMaskingError(422, "数式の計算結果に個人情報が含まれています。数式セルを確認してから再度お試しください。");
          if (masked !== original) {
            cell.v = masked;
            cell.t = "s";
            delete cell.r;
            delete cell.h;
            delete cell.w;
          }
        });
      }
      if (typeof cell.f === "string") {
        const original = cell.f;
        addText(original, (masked) => {
          if (masked !== original) throw new FileMaskingError(422, "数式自体に個人情報が含まれているため、安全に書き戻せません。該当する数式を確認してから再度お試しください。");
        });
      }
      for (const comment of cell.c ?? []) {
        if (comment.a) {
          const original = comment.a;
          addText(original, (masked) => { comment.a = masked; });
        }
        const original = comment.t;
        addText(original, (masked) => { comment.t = masked; });
      }
      if (cell.l?.Target) {
        const original = cell.l.Target;
        addText(original, (masked) => { cell.l!.Target = masked; });
      }
      if (cell.l?.Tooltip) {
        const original = cell.l.Tooltip;
        addText(original, (masked) => { if (cell.l) cell.l.Tooltip = masked; });
      }
    }
  }
  if (!segments.length) throw new FileMaskingError(400, "Excelファイル内に処理できるテキストがありません。");
  const result = await maskSegments(segments, registeredNames);
  result.masked.forEach((masked, index) => applyMaskedText[index](masked));
  let output: Uint8Array;
  try {
    output = XLSX.write(workbook, { type: "array", bookType: extension === "xls" ? "biff8" : "xlsx", cellStyles: true }) as Uint8Array;
  } catch {
    throw new FileMaskingError(422, "Excelファイルをマスキング済み形式へ書き戻せませんでした。");
  }
  return { bytes: output, findings: result.findings };
}

export async function maskUploadedFile(fileName: string, bytes: Uint8Array, registeredNames: string[] = []): Promise<FileMaskingResult> {
  assertDlpConfigured();
  if (!bytes.length) throw new FileMaskingError(400, "空のファイルは処理できません。");
  if (bytes.length > MAX_FILE_BYTES) throw new FileMaskingError(413, "ファイルは3.5MB以内にしてください。");
  const extension = getExtension(fileName);
  if (extension === "txt" || extension === "md") {
    const result = await maskPlainText(bytes, registeredNames);
    if (result.masked.length !== 1) throw new FileMaskingError(502, "マスキング結果を確認できませんでした。");
    return { bytes: new TextEncoder().encode(result.masked[0]), extension, findings: result.findings };
  }
  const result = extension === "docx" ? await maskDocx(bytes, registeredNames) : await maskSpreadsheet(bytes, extension, registeredNames);
  return { ...result, extension };
}

export async function maskTextForClipboard(text: string, registeredNames: string[] = []) {
  assertDlpConfigured();
  if (!text.trim()) throw new FileMaskingError(400, "マスキングする文章を入力してください。");
  if (text.length > MAX_TEXT_LENGTH) throw new FileMaskingError(413, "文章は20,000文字以内にしてください。");
  const result = await maskSegments([text], registeredNames);
  return { maskedText: result.masked[0] ?? "", findings: result.findings };
}

export function fileMaskError(error: unknown): FileMaskingError {
  if (error instanceof FileMaskingError) return error;
  if (error instanceof DlpRequestError) {
    if (error.httpStatus === 401) return new FileMaskingError(502, "Google Cloud認証に失敗しました。認証設定を確認してください。");
    if (error.httpStatus === 403) return new FileMaskingError(502, "Sensitive Data Protection APIの有効化と実行権限を確認してください。");
    if (error.httpStatus === 400) return new FileMaskingError(502, `Sensitive Data Protectionが ${error.httpStatus} / ${error.reason} を返しました。APIとCloud KMS鍵の設定を確認してください。`);
    return new FileMaskingError(502, `Sensitive Data Protectionが ${error.httpStatus} / ${error.reason} を返しました。`);
  }
  return new FileMaskingError(500, "ファイルを処理できませんでした。対応形式、暗号化、ファイル内容を確認してください。");
}
