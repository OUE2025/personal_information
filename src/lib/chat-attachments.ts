import JSZip from "jszip";
import type { Readable } from "node:stream";

export const CHAT_FILE_MIMES: Record<string, string> = {
  pdf: "application/pdf", txt: "text/plain", md: "text/markdown",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  zip: "application/zip",
};
export class ChatAttachmentError extends Error {}
type AiPart = { text: string } | { inlineData: { mimeType: string; data: string } };
export type AttachmentBudget = { bytes: number; files: number };
const MAX_BYTES = 20 * 1024 * 1024;

function consume(budget: AttachmentBudget, bytes: number) {
  budget.bytes += bytes;
  if (budget.bytes > MAX_BYTES) throw new ChatAttachmentError("添付ファイルはZIP展開後も含め、会話全体で合計20MB以内にしてください。");
}

function parts(name: string, mimeType: string, bytes: Uint8Array): AiPart[] {
  if (mimeType === "text/plain" || mimeType === "text/markdown") {
    let text: string;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { throw new ChatAttachmentError(`${name} はUTF-8のテキストに変換してから添付してください。`); }
    return [{ text: `添付ファイル（${name}）の内容:\n${text}` }];
  }
  return [{ text: `添付ファイル名: ${name}` }, { inlineData: { mimeType, data: Buffer.from(bytes).toString("base64") } }];
}

export async function attachmentParts(name: string, mimeType: string, bytes: Uint8Array, budget: AttachmentBudget): Promise<AiPart[]> {
  if (mimeType !== "application/zip") {
    if (++budget.files > 30) throw new ChatAttachmentError("ZIP内を含む添付ファイルは合計30件以内にしてください。");
    consume(budget, bytes.byteLength);
    return parts(name, mimeType, bytes);
  }
  let zip: JSZip;
  try { zip = await JSZip.loadAsync(bytes); }
  catch { throw new ChatAttachmentError(`${name} を開けません。破損やパスワード保護のないZIPを使用してください。`); }
  const entries = Object.values(zip.files).filter((entry) => !entry.dir && !entry.name.startsWith("__MACOSX/") && !entry.name.endsWith(".DS_Store"));
  if (!entries.length) throw new ChatAttachmentError(`${name} に送信できるファイルがありません。`);
  if (entries.length + budget.files > 30) throw new ChatAttachmentError("ZIP内を含む添付ファイルは合計30件以内にしてください。");
  const result: AiPart[] = [];
  for (const entry of entries) {
    const extension = entry.name.split(".").at(-1)?.toLowerCase() ?? "";
    const entryMime = CHAT_FILE_MIMES[extension];
    if (!entryMime || extension === "zip") throw new ChatAttachmentError(`${name} 内の「${entry.name}」は未対応です。PDF・TXT・MD・PNG・JPG・WEBPだけを含むZIPにしてください（入れ子のZIPは対象外）。`);
    // Read incrementally so the expanded data cannot exceed the byte budget.
    const content = await new Promise<Uint8Array>((resolve, reject) => {
      const chunks: Uint8Array[] = [];
      let size = 0;
      const stream = entry.nodeStream("nodebuffer") as Readable;
      stream.on("data", (chunk: Buffer) => {
        try { consume(budget, chunk.byteLength); size += chunk.byteLength; chunks.push(chunk); }
        catch (error) { stream.destroy(); reject(error); }
      });
      stream.on("error", () => reject(new ChatAttachmentError(`${name} 内の「${entry.name}」を展開できませんでした。`)));
      stream.on("end", () => {
        const joined = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
        resolve(joined);
      });
    });
    budget.files++;
    result.push(...parts(`${name}/${entry.name}`, entryMime, content));
  }
  return result;
}
