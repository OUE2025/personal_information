import { NextResponse } from "next/server";
import { availableVertexChatModels, createVertexChatClient, preferredVertexChatModel } from "@/lib/vertex-chat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ChatMessage = { role: "user" | "model"; text: string };

const headers = { "Cache-Control": "no-store, private" };
const configurationError = "VERTEX_AI_API_KEYとGOOGLE_CLOUD_PROJECTを設定してください。";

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

export async function POST(request: Request) {
  try {
    const body = await request.json() as { messages?: unknown; model?: unknown };
    if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 40) {
      return NextResponse.json({ error: "会話の内容を確認してください（1〜40件）。" }, { status: 400 });
    }
    const messages: ChatMessage[] = [];
    let totalLength = 0;
    for (const entry of body.messages) {
      if (!entry || typeof entry !== "object" || !("role" in entry) || !("text" in entry)) {
        return NextResponse.json({ error: "メッセージの形式を確認してください。" }, { status: 400 });
      }
      const message = entry as Record<string, unknown>;
      if ((message.role !== "user" && message.role !== "model") || typeof message.text !== "string" || !message.text.trim()) {
        return NextResponse.json({ error: "メッセージの内容を確認してください。" }, { status: 400 });
      }
      totalLength += message.text.length;
      if (message.text.length > 12_000 || totalLength > 40_000) {
        return NextResponse.json({ error: "会話は1件12,000文字、合計40,000文字以内にしてください。" }, { status: 413 });
      }
      messages.push({ role: message.role, text: message.text });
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
    const response = await ai.models.generateContent({
      model,
      contents: messages.map(({ role, text }) => ({ role, parts: [{ text }] })),
      config: { maxOutputTokens: 4096 },
    });
    const reply = response.text?.trim();
    if (!reply) throw new Error("Empty model response");
    return NextResponse.json({ reply }, { headers: { "Cache-Control": "no-store, private" } });
  } catch {
    return NextResponse.json(
      { error: "Vertex AIから返答を取得できませんでした。モデル、リージョン、APIキーの設定を確認してください。" },
      { status: 502, headers: { "Cache-Control": "no-store, private" } },
    );
  }
}
