import { NextResponse } from "next/server";
import { DlpRequestError, remaskSelectedText } from "@/lib/pii";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await request.json() as { text?: unknown; start?: unknown; end?: unknown; infoType?: unknown };
    if (typeof body.text !== "string" || body.text.length > 20_000 || typeof body.start !== "number" || typeof body.end !== "number" || typeof body.infoType !== "string") {
      return NextResponse.json({ error: "文章、選択範囲、個人情報の種類を確認してください。" }, { status: 400 });
    }
    const result = await remaskSelectedText(body.text, body.start, body.end, body.infoType);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    if (error instanceof DlpRequestError) {
      return NextResponse.json({ error: `Sensitive Data Protectionの再マスキングに失敗しました（${error.httpStatus} / ${error.reason}）。設定と権限を確認してください。` }, { status: 502, headers: { "Cache-Control": "no-store, private" } });
    }
    return NextResponse.json({ error: error instanceof Error ? error.message : "選択箇所をマスキングできませんでした。" }, { status: 400, headers: { "Cache-Control": "no-store, private" } });
  }
}
