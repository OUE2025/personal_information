import { GoogleGenAI } from "@google/genai";
import { NextResponse, type NextRequest } from "next/server";
import { driveAccessToken, uploadDriveAttachment } from "@/lib/google-drive";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { prompt?: unknown };
    if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 2_000) {
      return NextResponse.json({ error: "画像の説明を1〜2,000文字で入力してください。" }, { status: 400 });
    }
    const apiKey = process.env.VERTEX_AI_API_KEY;
    const project = process.env.GOOGLE_CLOUD_PROJECT;
    if (!apiKey || !project) return NextResponse.json({ error: "Vertex AIの環境変数を設定してください。" }, { status: 503 });
    const ai = new GoogleGenAI({ vertexai: true, apiKey, project, location: process.env.GOOGLE_CLOUD_LOCATION || "asia-northeast1" });
    const result = await ai.models.generateImages({
      model: process.env.VERTEX_AI_IMAGE_MODEL || "imagen-4.0-generate-001",
      prompt: body.prompt.trim(),
      config: { numberOfImages: 1, outputMimeType: "image/png" },
    });
    const encoded = result.generatedImages?.[0]?.image?.imageBytes;
    if (!encoded) return NextResponse.json({ error: "画像を生成できませんでした。説明を変えてお試しください。" }, { status: 502 });
    const bytes = Buffer.from(encoded, "base64");
    const file = new File([bytes], `vertex-image-${Date.now()}.png`, { type: "image/png" });
    const attachment = await uploadDriveAttachment(await driveAccessToken(request.cookies.get("visit_report_drive")?.value), file);
    return NextResponse.json({ attachment }, { headers: { "Cache-Control": "no-store, private" } });
  } catch {
    return NextResponse.json({ error: "画像を作成できませんでした。Vertex AIのモデル利用権限とAPI設定を確認してください。" }, { status: 502 });
  }
}
