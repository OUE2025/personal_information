import { NextResponse, type NextRequest } from "next/server";
import { driveAccessToken, uploadDriveAttachment } from "@/lib/google-drive";
import { getGoogleCloudAuthClient } from "@/lib/google-cloud-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    const body = await request.json() as { prompt?: unknown };
    if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 2_000) {
      return NextResponse.json({ error: "画像の説明を1〜2,000文字で入力してください。" }, { status: 400 });
    }

    const project = process.env.GOOGLE_CLOUD_PROJECT;
    if (!project) {
      return NextResponse.json({ error: "GOOGLE_CLOUD_PROJECTを設定してください。" }, { status: 503 });
    }

    // This image model is currently served from the global Vertex AI endpoint.
    // Keep this independent from GOOGLE_CLOUD_LOCATION, which is also used by DLP.
    const location = "global";
    const model = "gemini-3.1-flash-lite-image";
    const auth = await getGoogleCloudAuthClient();
    const token = await auth.getAccessToken();
    if (!token.token) throw new Error("Google Cloud access token is unavailable");

    const endpoint = location === "global"
      ? "https://aiplatform.googleapis.com"
      : `https://${location}-aiplatform.googleapis.com`;
    const response = await fetch(
      `${endpoint}/v1/projects/${encodeURIComponent(project)}/locations/${encodeURIComponent(location)}/publishers/google/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: body.prompt.trim() }] }],
          generationConfig: { responseModalities: ["TEXT", "IMAGE"], candidateCount: 1 },
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(90_000),
      },
    );

    if (!response.ok) {
      return NextResponse.json({ error: "Vertex AIで画像を作成できませんでした。モデルの利用権限とAPI設定を確認してください。" }, { status: 502 });
    }

    const result = await response.json() as GenerateContentResponse;
    const imagePart = result.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data);
    const encoded = imagePart?.inlineData?.data;
    if (!encoded) {
      return NextResponse.json({ error: "画像を生成できませんでした。説明を変えてもう一度お試しください。" }, { status: 502 });
    }

    const mimeType = imagePart.inlineData?.mimeType || "image/png";
    const extension = mimeType === "image/jpeg" ? "jpg" : "png";
    const bytes = Buffer.from(encoded, "base64");
    const file = new File([bytes], `vertex-image-${Date.now()}.${extension}`, { type: mimeType });
    const attachment = await uploadDriveAttachment(
      await driveAccessToken(request.cookies.get("visit_report_drive")?.value),
      file,
    );
    return NextResponse.json({ attachment }, { headers: { "Cache-Control": "no-store, private" } });
  } catch {
    return NextResponse.json({ error: "画像を作成できませんでした。Google Cloud認証、Vertex AI API、モデル利用権限を確認してください。" }, { status: 502 });
  }
}
