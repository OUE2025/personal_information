import { GoogleGenAI, Modality } from "@google/genai";
import { NextResponse, type NextRequest } from "next/server";
import { driveAccessToken, getDriveAttachment, uploadDriveAttachment, type DriveAttachment } from "@/lib/google-drive";
import { attachmentParts, CHAT_FILE_MIMES, ChatAttachmentError, type AttachmentBudget } from "@/lib/chat-attachments";
import { getGoogleCloudAuthClient } from "@/lib/google-cloud-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const model = process.env.VERTEX_AI_IMAGE_MODEL?.trim() || "gemini-nano-banana-3";

type GenerateContentResponse = {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        inlineData?: { data?: string; mimeType?: string };
      }>;
    };
  }>;
};

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { prompt?: unknown; attachments?: unknown };
    if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 2_000) {
      return NextResponse.json({ error: "画像の説明を1〜2,000文字で入力してください。" }, { status: 400 });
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

    const project = process.env.GOOGLE_CLOUD_PROJECT;
    if (!project) {
      return NextResponse.json({ error: "GOOGLE_CLOUD_PROJECTを設定してください。" }, { status: 503 });
    }

    const driveToken = await driveAccessToken(request.cookies.get("visit_report_drive")?.value);
    const referenceParts: Awaited<ReturnType<typeof attachmentParts>> = [];
    const budget: AttachmentBudget = { bytes: 0, files: 0 };
    for (const attachment of attachments) {
      const bytes = await getDriveAttachment(driveToken, attachment);
      if (bytes.byteLength > 15 * 1024 * 1024) {
        throw new ChatAttachmentError("添付ファイルは1件15MB以内にしてください。");
      }
      referenceParts.push(...await attachmentParts(attachment.name, attachment.mimeType, bytes, budget));
    }
    const userContents = [
      {
        role: "user",
        parts: [...referenceParts, { text: body.prompt.trim() }],
      },
    ];

    // This image model is currently served from the global Vertex AI endpoint.
    // Keep this independent from GOOGLE_CLOUD_LOCATION, which is also used by DLP.
    const apiKey = process.env.VERTEX_AI_API_KEY;
    let result: GenerateContentResponse;
    if (apiKey) {
      // Match text chat's API-key authentication so image generation works with
      // the same credentials already configured in local development and Vercel.
      const ai = new GoogleGenAI({ vertexai: true, apiKey, project, location: "global" });
      result = await ai.models.generateContent({
        model,
        contents: userContents,
        config: { responseModalities: [Modality.TEXT, Modality.IMAGE], candidateCount: 1 },
      }) as GenerateContentResponse;
    } else {
      // Keep ADC / Vercel Workload Identity as a supported fallback.
      const auth = await getGoogleCloudAuthClient();
      const token = await auth.getAccessToken();
      if (!token.token) throw new Error("Google Cloud access token is unavailable");
      const response = await fetch(
        `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(project)}/locations/global/publishers/google/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token.token}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: userContents,
            generationConfig: { responseModalities: ["TEXT", "IMAGE"], candidateCount: 1 },
          }),
          cache: "no-store",
          signal: AbortSignal.timeout(90_000),
        },
      );

      if (!response.ok) {
        const providerError = await readProviderError(response);
        return NextResponse.json({ error: providerError }, { status: 502 });
      }
      result = await response.json() as GenerateContentResponse;
    }

    const imagePart = result.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data);
    const encoded = imagePart?.inlineData?.data;
    if (!encoded) {
      return NextResponse.json({ error: "画像を生成できませんでした。説明を変えてもう一度お試しください。" }, { status: 502 });
    }

    const mimeType = imagePart.inlineData?.mimeType || "image/png";
    const extension = mimeType === "image/jpeg" ? "jpg" : "png";
    const bytes = Buffer.from(encoded, "base64");
    const file = new File([bytes], `vertex-image-${Date.now()}.${extension}`, { type: mimeType });
    const attachment = await uploadDriveAttachment(driveToken, file);
    return NextResponse.json({ attachment, model }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    if (error instanceof ChatAttachmentError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    const detail = error instanceof Error ? error.message : "原因を取得できませんでした。";
    return NextResponse.json({ error: readableProviderError(detail) }, { status: 502 });
  }
}

async function readProviderError(response: Response) {
  let message = "";
  try {
    const payload = await response.json() as { error?: { message?: string; status?: string } };
    message = payload.error?.message || payload.error?.status || "";
  } catch {
    // Keep a useful status even if Google returned a non-JSON response.
  }
  return readableProviderError(`${response.status} ${message}`.trim());
}

function readableProviderError(detail: string) {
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
    return `画像モデル ${model} をglobalで利用できません。Vertex AI APIとモデルの利用可能状態を確認してください。`;
  }
  return `Vertex AIの画像生成に失敗しました（${detail.slice(0, 240)}）。APIキー、Vertex AI API、モデル権限を確認してください。`;
}
