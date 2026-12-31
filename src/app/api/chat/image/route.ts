import { GoogleGenAI, Modality } from "@google/genai";
import { NextResponse, type NextRequest } from "next/server";
import { driveAccessToken, getDriveAttachment, uploadDriveAttachment, type DriveAttachment } from "@/lib/google-drive";
import { attachmentParts, CHAT_FILE_MIMES, ChatAttachmentError, type AttachmentBudget } from "@/lib/chat-attachments";
import { getGoogleCloudAuthClient } from "@/lib/google-cloud-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_IMAGE_MODEL = process.env.VERTEX_AI_IMAGE_MODEL?.trim() || "gemini-3.1-flash-lite-image";
const ALLOWED_IMAGE_MODELS = new Set<string>([
  "gemini-3.1-flash-lite-image",
  "gemini-nano-banana-2.1",
  "gemini-nano-banana-3",
  DEFAULT_IMAGE_MODEL,
]);
const GENERATED_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_HISTORY_MESSAGES = 12;
const MAX_HISTORY_TEXT_CHARS = 8_000;

type HistoryEntry = {
  role: "user" | "model";
  text: string;
  attachments?: DriveAttachment[];
};

type GenerateContentResponse = {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        inlineData?: { data?: string; mimeType?: string };
      }>;
    };
  }>;
};

const IMAGE_CONTEXT_INSTRUCTION =
  "あなたは会話の文脈を理解して画像を生成・編集するアシスタントです。これまでの会話履歴の決定事項や文脈、添付資料、参照画像がある場合はそれらを踏まえてユーザーの指示を解釈し、必ず画像を生成してください。";

function parseHistoryEntries(raw: unknown): HistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: HistoryEntry[] = [];
  for (const item of raw.slice(-MAX_HISTORY_MESSAGES)) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (record.role !== "user" && record.role !== "model") continue;
    const text = typeof record.text === "string" ? record.text.trim() : "";
    const attachments = Array.isArray(record.attachments)
      ? record.attachments.filter(
          (file): file is DriveAttachment =>
            Boolean(
              file &&
                typeof file === "object" &&
                typeof (file as DriveAttachment).id === "string" &&
                typeof (file as DriveAttachment).name === "string" &&
                typeof (file as DriveAttachment).mimeType === "string",
            ),
        )
      : undefined;
    if (!text && (!attachments || attachments.length === 0)) continue;
    entries.push({ role: record.role, text, attachments });
  }
  return entries;
}

function buildConversationTranscript(history: HistoryEntry[]): string {
  if (!history.length) return "";
  const lines: string[] = [];
  let totalChars = 0;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const entry = history[i];
    const speaker = entry.role === "user" ? "ユーザー" : "アシスタント";
    const body = entry.text.slice(0, 2_000);
    if (!body) continue;
    const formatted = `[${speaker}]: ${body}`;
    if (lines.length > 0 && totalChars + formatted.length > MAX_HISTORY_TEXT_CHARS) break;
    lines.unshift(formatted);
    totalChars += formatted.length;
  }
  return lines.join("\n\n");
}

function findLatestHistoryImage(history: HistoryEntry[], excludeIds: Set<string>): { file: DriveAttachment; fromModel: boolean } | null {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const entry = history[i];
    if (!entry.attachments?.length) continue;
    for (let j = entry.attachments.length - 1; j >= 0; j -= 1) {
      const candidate = entry.attachments[j];
      if (excludeIds.has(candidate.id)) continue;
      if (GENERATED_IMAGE_MIMES.has(candidate.mimeType)) {
        return { file: candidate, fromModel: entry.role === "model" };
      }
    }
  }
  return null;
}

export async function POST(request: NextRequest) {
  let selectedModel = DEFAULT_IMAGE_MODEL;
  try {
    const body = await request.json() as {
      prompt?: unknown;
      attachments?: unknown;
      history?: unknown;
      model?: unknown;
      includePreviousImage?: unknown;
    };
    if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 5_000) {
      return NextResponse.json({ error: "画像の説明を1〜5,000文字で入力してください。" }, { status: 400 });
    }

    if (body.model !== undefined) {
      if (typeof body.model !== "string" || !ALLOWED_IMAGE_MODELS.has(body.model)) {
        return NextResponse.json({ error: "選択された画像モデルは利用できません。" }, { status: 400 });
      }
      selectedModel = body.model;
    }

    let attachments: DriveAttachment[] = [];
    if (body.attachments !== undefined) {
      if (!Array.isArray(body.attachments) || body.attachments.length > 5) {
        return NextResponse.json({ error: "1回の画像作成に添付できるのは5件までです。" }, { status: 400 });
      }
      attachments = body.attachments.map((value) => value as DriveAttachment);
      if (
        attachments.some(
          (file) =>
            !file ||
            typeof file.id !== "string" ||
            typeof file.name !== "string" ||
            typeof file.mimeType !== "string" ||
            !Object.values(CHAT_FILE_MIMES).includes(file.mimeType),
        )
      ) {
        return NextResponse.json({ error: "添付ファイルの情報を確認してください。" }, { status: 400 });
      }
    }

    const history = parseHistoryEntries(body.history);
    const includePreviousImage = body.includePreviousImage === true;

    const project = process.env.GOOGLE_CLOUD_PROJECT;
    if (!project) {
      return NextResponse.json({ error: "GOOGLE_CLOUD_PROJECTを設定してください。" }, { status: 503 });
    }

    const driveToken = await driveAccessToken(request.cookies.get("visit_report_drive")?.value);
    const parts: Awaited<ReturnType<typeof attachmentParts>> = [{ text: IMAGE_CONTEXT_INSTRUCTION }];
    const budget: AttachmentBudget = { bytes: 0, files: 0 };

    // 1. Compact text transcript for conversational continuity with minimal token usage.
    const transcript = buildConversationTranscript(history);
    if (transcript) {
      parts.push({
        text: `これまでの会話履歴（文脈・決定事項の参照用）:\n${transcript}`,
      });
    }

    // 2. Explicitly attached files in this turn.
    const currentAttachmentParts: Awaited<ReturnType<typeof attachmentParts>> = [];
    const includedIds = new Set<string>();
    for (const attachment of attachments) {
      const bytes = await getDriveAttachment(driveToken, attachment);
      if (bytes.byteLength > 15 * 1024 * 1024) {
        throw new ChatAttachmentError("添付ファイルは1件15MB以内にしてください。");
      }
      currentAttachmentParts.push(...await attachmentParts(attachment.name, attachment.mimeType, bytes, budget));
      includedIds.add(attachment.id);
    }

    // 3. Only attach the single most recent image when the user explicitly toggles "前の画像を引き継ぐ" ON.
    if (includePreviousImage) {
      const latestImage = findLatestHistoryImage(history, includedIds);
      if (latestImage) {
        try {
          const bytes = await getDriveAttachment(driveToken, latestImage.file);
          if (bytes.byteLength <= 10 * 1024 * 1024) {
            const extracted = await attachmentParts(latestImage.file.name, latestImage.file.mimeType, bytes, budget);
            parts.push({
              text: latestImage.fromModel
                ? `ベース画像（直前に作成した画像: ${latestImage.file.name}。今回の指示に沿ってこの画像を修正・踏襲してください）:`
                : `ベース画像（前の会話で添付された画像: ${latestImage.file.name}）:`,
            });
            parts.push(...extracted);
          }
        } catch {
          // Ignore missing history attachment without failing generation.
        }
      }
    }

    if (currentAttachmentParts.length > 0) {
      parts.push({ text: "今回のメッセージに添付された参照ファイル:" });
      parts.push(...currentAttachmentParts);
    }

    parts.push({
      text: `今回の画像作成リクエスト:\n${body.prompt.trim()}`,
    });

    const userContents = [{ role: "user", parts }];

    const apiKey = process.env.VERTEX_AI_API_KEY;
    let result: GenerateContentResponse;
    if (apiKey) {
      const ai = new GoogleGenAI({ vertexai: true, apiKey, project, location: "global" });
      result = await ai.models.generateContent({
        model: selectedModel,
        contents: userContents,
        config: {
          responseModalities: [Modality.TEXT, Modality.IMAGE],
          candidateCount: 1,
          abortSignal: request.signal,
        },
      }) as GenerateContentResponse;
    } else {
      const auth = await getGoogleCloudAuthClient();
      const token = await auth.getAccessToken();
      if (!token.token) throw new Error("Google Cloud access token is unavailable");
      const response = await fetch(
        `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(project)}/locations/global/publishers/google/models/${encodeURIComponent(selectedModel)}:generateContent`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token.token}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: userContents,
            generationConfig: { responseModalities: ["TEXT", "IMAGE"], candidateCount: 1 },
          }),
          cache: "no-store",
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]),
        },
      );

      if (!response.ok) {
        const providerError = await readProviderError(response, selectedModel);
        return NextResponse.json({ error: providerError }, { status: 502 });
      }
      result = await response.json() as GenerateContentResponse;
    }

    if (request.signal.aborted) return new Response(null, { status: 499 });

    const candidateParts = result.candidates?.[0]?.content?.parts ?? [];
    const imagePart = candidateParts.find((part) => part.inlineData?.data);
    const encoded = imagePart?.inlineData?.data;
    if (!encoded) {
      return NextResponse.json({ error: "画像を生成できませんでした。説明を変えてもう一度お試しください。" }, { status: 502 });
    }

    const replyText = candidateParts
      .map((part) => (typeof part.text === "string" ? part.text.trim() : ""))
      .filter(Boolean)
      .join("\n")
      .trim();

    const mimeType = imagePart.inlineData?.mimeType || "image/png";
    const extension = mimeType === "image/jpeg" ? "jpg" : "png";
    const bytes = Buffer.from(encoded, "base64");
    const file = new File([bytes], `vertex-image-${Date.now()}.${extension}`, { type: mimeType });
    const attachment = await uploadDriveAttachment(driveToken, file);
    return NextResponse.json(
      { attachment, model: selectedModel, ...(replyText ? { reply: replyText } : {}) },
      { headers: { "Cache-Control": "no-store, private" } },
    );
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    if (error instanceof ChatAttachmentError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    const detail = error instanceof Error ? error.message : "原因を取得できませんでした。";
    return NextResponse.json({ error: readableProviderError(detail, selectedModel) }, { status: 502 });
  }
}

async function readProviderError(response: Response, targetModel: string) {
  let message = "";
  try {
    const payload = await response.json() as { error?: { message?: string; status?: string } };
    message = payload.error?.message || payload.error?.status || "";
  } catch {
    // Keep a useful status even if Google returned a non-JSON response.
  }
  return readableProviderError(`${response.status} ${message}`.trim(), targetModel);
}

function readableProviderError(detail: string, targetModel: string) {
  const normalized = detail.toLowerCase();
  if (normalized.includes("permission_denied") || normalized.includes("403")) {
    return "Vertex AIの画像生成権限がありません。Google CloudでVERTEX_AI_API_KEYに紐づく認証主体へ roles/aiplatform.user を付与してください。";
  }
  if (normalized.includes("service_disabled") || normalized.includes("has not been used") || normalized.includes("disabled")) {
    return "Vertex AI APIが無効です。Google Cloud ConsoleのAPIとサービスでVertex AI APIを有効にしてください。";
  }
  if (normalized.includes("api key") && (normalized.includes("invalid") || normalized.includes("401"))) {
    return "VERTEX_AI_API_KEYが無効か、このGoogle Cloudプロジェクトで利用できません。APIキーとプロジェクトの組み合わせを確認してください。";
  }
  if (normalized.includes("429") || normalized.includes("resource_exhausted") || normalized.includes("quota")) {
    return "Vertex AIの利用上限または割り当てに達しました。Google Cloudの割り当てと請求設定を確認してください。";
  }
  if (normalized.includes("404") || normalized.includes("not found")) {
    return `画像モデル ${targetModel} をglobalで利用できません。Vertex AI APIとモデルの利用可能状態を確認してください。`;
  }
  return `Vertex AIの画像生成に失敗しました（${detail.slice(0, 240)}）。APIキー、Vertex AI API、モデル権限を確認してください。`;
}
