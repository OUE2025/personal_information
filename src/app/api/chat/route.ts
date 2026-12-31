import { NextResponse } from "next/server";
import { availableVertexChatModels, createVertexChatClient, preferredVertexChatModel } from "@/lib/vertex-chat";
import { driveAccessToken, getDriveAttachment, uploadDriveAttachment, type DriveAttachment } from "@/lib/google-drive";
import { attachmentParts, CHAT_FILE_MIMES, ChatAttachmentError, type AttachmentBudget } from "@/lib/chat-attachments";
import {
  ALLOWED_MODEL_ATTACHMENT_MIMES,
  buildGeneratedFile,
  CHAT_FILE_SYSTEM_INSTRUCTION,
  extractGeneratedFiles,
} from "@/lib/chat-generated-files";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ChatMessage = { role: "user" | "model"; text: string; attachments?: DriveAttachment[] };

const headers = { "Cache-Control": "no-store, private" };
const configurationError = "VERTEX_AI_API_KEYとGOOGLE_CLOUD_PROJECTを設定してください。";
const MAX_MESSAGES = 100;
const MAX_USER_MESSAGE_LENGTH = 50_000;
const MAX_MODEL_MESSAGE_LENGTH = 100_000;
const MAX_TOTAL_LENGTH = 400_000;

export async function GET() {
  try {
    const ai = createVertexChatClient();
    if (!ai) return NextResponse.json({ configured: false, error: configurationError }, { status: 503, headers });

    const models = await availableVertexChatModels(ai, true);
    if (!models.length) {
      return NextResponse.json(
        { configured: true, error: "利用できるモデルを確認できませんでした。Vertex AIの設定を確認するか、再読み込みしてください。" },
        { status: 502, headers },
      );
    }
    const preferred = preferredVertexChatModel();
    const defaultModel = models.find(({ id }) => id === preferred)?.id ?? models[0].id;
    return NextResponse.json({ configured: true, models, defaultModel }, { headers });
  } catch {
    return NextResponse.json({ error: "Vertex AIのモデル一覧を取得できませんでした。" }, { status: 502, headers });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { messages?: unknown; model?: unknown };
    if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > MAX_MESSAGES) {
      return NextResponse.json({ error: `会話の内容を確認してください（1〜${MAX_MESSAGES}件）。` }, { status: 400 });
    }
    const messages: ChatMessage[] = [];
    let totalLength = 0;
    let attachmentCount = 0;
    const budget: AttachmentBudget = { bytes: 0, files: 0 };
    for (const entry of body.messages) {
      if (!entry || typeof entry !== "object" || !("role" in entry) || !("text" in entry)) {
        return NextResponse.json({ error: "メッセージの形式を確認してください。" }, { status: 400 });
      }
      const message = entry as Record<string, unknown>;
      if ((message.role !== "user" && message.role !== "model") || typeof message.text !== "string" || (!message.text.trim() && (!Array.isArray(message.attachments) || message.attachments.length === 0))) {
        return NextResponse.json({ error: "メッセージの内容を確認してください。" }, { status: 400 });
      }
      totalLength += message.text.length;
      const perMessageLimit = message.role === "user" ? MAX_USER_MESSAGE_LENGTH : MAX_MODEL_MESSAGE_LENGTH;
      if (message.text.length > perMessageLimit || totalLength > MAX_TOTAL_LENGTH) {
        return NextResponse.json({ error: "会話は1件50,000文字、合計400,000文字以内にしてください。" }, { status: 413 });
      }
      let attachments: DriveAttachment[] = [];
      if (message.attachments !== undefined) {
        if (!Array.isArray(message.attachments) || message.attachments.length > 5) return NextResponse.json({ error: "1回のメッセージに添付できるのは5件までです。" }, { status: 400 });
        const rawAttachments = message.attachments.map((value) => value as DriveAttachment);
        if (message.role !== "user") {
          const allModelAttachmentsValid = rawAttachments.every(
            (file) => file && typeof file.id === "string" && typeof file.name === "string" && typeof file.mimeType === "string" && ALLOWED_MODEL_ATTACHMENT_MIMES.has(file.mimeType),
          );
          if (rawAttachments.length && !allModelAttachmentsValid) {
            return NextResponse.json({ error: "添付ファイルはユーザーのメッセージにだけ追加できます。" }, { status: 400 });
          }
          attachments = [];
        } else {
          attachments = rawAttachments;
          attachmentCount += attachments.length;
          if (attachmentCount > 5) return NextResponse.json({ error: "会話全体で添付できるのは5件までです。" }, { status: 400 });
          if (attachments.some((file) => !file || typeof file.id !== "string" || typeof file.name !== "string" || typeof file.mimeType !== "string" || !Object.values(CHAT_FILE_MIMES).includes(file.mimeType))) return NextResponse.json({ error: "添付ファイルの情報を確認してください。" }, { status: 400 });
        }
      }
      messages.push({ role: message.role, text: message.text, attachments });
    }
    if (messages.at(-1)?.role !== "user") {
      return NextResponse.json({ error: "最後のメッセージを確認してください。" }, { status: 400 });
    }

    const ai = createVertexChatClient();
    if (!ai) return NextResponse.json({ error: configurationError }, { status: 503, headers });

    let model = preferredVertexChatModel();
    if (body.model !== undefined) {
      const selected = body.model;
      if (typeof selected !== "string" || !(await availableVertexChatModels(ai)).some(({ id }) => id === selected)) {
        return NextResponse.json({ error: "このモデルは選択できません。モデル一覧を再読み込みしてください。" }, { status: 400, headers });
      }
      model = selected;
    }
    const driveToken = attachmentCount ? await driveAccessToken(request.cookies.get("visit_report_drive")?.value) : "";
    const contents = [];
    for (const { role, text, attachments = [] } of messages) {
      const parts: Awaited<ReturnType<typeof attachmentParts>> = text ? [{ text }] : [];
      for (const attachment of attachments) {
        const bytes = await getDriveAttachment(driveToken, attachment);
        if (bytes.byteLength > 15 * 1024 * 1024) throw new ChatAttachmentError("添付ファイルは1件15MB以内にしてください。");
        parts.push(...await attachmentParts(attachment.name, attachment.mimeType, bytes, budget));
      }
      contents.push({ role, parts });
    }
    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: CHAT_FILE_SYSTEM_INSTRUCTION,
        maxOutputTokens: 8192,
        abortSignal: request.signal,
      },
    });
    if (request.signal.aborted) return new Response(null, { status: 499 });
    const rawReply = response.text?.trim();
    if (!rawReply) throw new Error("Empty model response");

    const { reply, files } = extractGeneratedFiles(rawReply);
    if (!files.length) {
      return NextResponse.json({ reply }, { headers: { "Cache-Control": "no-store, private" } });
    }

    let uploadToken = driveToken;
    if (!uploadToken) {
      try {
        uploadToken = await driveAccessToken(request.cookies.get("visit_report_drive")?.value);
      } catch {
        return NextResponse.json(
          { error: "生成ファイルをGoogle Driveへ保存できませんでした。GoogleアカウントでログインしてDriveに接続してください。" },
          { status: 502, headers },
        );
      }
    }

    const generatedAttachments: DriveAttachment[] = [];
    for (const spec of files) {
      if (request.signal.aborted) return new Response(null, { status: 499 });
      const built = await buildGeneratedFile(spec);
      const file = new File([built.bytes as BlobPart], built.name, { type: built.mimeType });
      generatedAttachments.push(await uploadDriveAttachment(uploadToken, file));
    }

    return NextResponse.json(
      { reply, attachments: generatedAttachments },
      { headers: { "Cache-Control": "no-store, private" } },
    );
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    if (error instanceof ChatAttachmentError) return NextResponse.json({ error: error.message }, { status: 400, headers });
    return NextResponse.json(
      { error: "Vertex AIから返答を取得できませんでした。モデル、リージョン、APIキーの設定を確認してください。" },
      { status: 502, headers: { "Cache-Control": "no-store, private" } },
    );
  }
}
