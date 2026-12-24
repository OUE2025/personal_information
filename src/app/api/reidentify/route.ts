import { NextResponse } from "next/server";
import { DlpRequestError, DlpTokenRestoreError, reidentify, reidentifyDemo, retainKnownSurrogateTokens, type DemoReplacement } from "@/lib/pii";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await request.json() as {
      recordI?: unknown; recordII?: unknown; approved?: unknown; mode?: unknown; demoReplacements?: unknown; sourceText?: unknown;
    };
    if (body.approved !== true) return NextResponse.json({ error: "個人情報を復元する確認が必要です。" }, { status: 400 });
    if (typeof body.recordI !== "string" || typeof body.recordII !== "string" || body.recordI.length > 30_000 || body.recordII.length > 30_000) {
      return NextResponse.json({ error: "復元する記録書の内容を確認してください。" }, { status: 400 });
    }
    if (body.mode === "demo") {
      const replacements = Array.isArray(body.demoReplacements) ? body.demoReplacements as DemoReplacement[] : [];
      const safe = replacements.every((entry) => entry && typeof entry.token === "string" && typeof entry.value === "string" && entry.token.startsWith("[DEMO_") && entry.token.length < 100 && entry.value.length < 500);
      if (!safe || replacements.length > 250) return NextResponse.json({ error: "デモ用の復元情報が不正です。" }, { status: 400 });
      return NextResponse.json({ recordI: reidentifyDemo(body.recordI, replacements), recordII: reidentifyDemo(body.recordII, replacements), mode: "demo" }, { headers: { "Cache-Control": "no-store, private" } });
    }
    if (body.mode !== "vertex-ai") return NextResponse.json({ error: "作成モードを確認できません。" }, { status: 400 });
    if (typeof body.sourceText !== "string" || body.sourceText.length > 20_000) {
      return NextResponse.json({ error: "復元元のマスキング済みメモを確認できません。最初からやり直してください。" }, { status: 400 });
    }
    const safeRecordI = retainKnownSurrogateTokens(body.recordI, body.sourceText);
    const safeRecordII = retainKnownSurrogateTokens(body.recordII, body.sourceText);
    const restoredRecordI = await reidentify(safeRecordI);
    const restoredRecordII = await reidentify(safeRecordII);
    const recordI = retainKnownSurrogateTokens(restoredRecordI, body.sourceText);
    const recordII = retainKnownSurrogateTokens(restoredRecordII, body.sourceText);
    return NextResponse.json({ recordI, recordII, mode: "google-cloud" }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    if (error instanceof DlpTokenRestoreError) {
      return NextResponse.json({ error: `Sensitive Data Protectionが${error.infoType}トークンを認識できませんでした。トークンを編集せず、生成からやり直してください。` }, { status: 502, headers: { "Cache-Control": "no-store, private" } });
    }
    if (error instanceof DlpRequestError) {
      return NextResponse.json(
        { error: `Sensitive Data Protectionの復元に失敗しました（${error.httpStatus} / ${error.reason}）。Cloud KMS権限と鍵設定を確認してください。` },
        { status: 502, headers: { "Cache-Control": "no-store, private" } },
      );
    }
    return NextResponse.json({ error: "Sensitive Data Protectionで復元できませんでした。Cloud KMS鍵と認証設定を確認してください。" }, { status: 502, headers: { "Cache-Control": "no-store, private" } });
  }
}
