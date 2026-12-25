import { NextResponse } from "next/server";
import { fileMaskError, maskTextForClipboard } from "@/lib/file-masking";
import { validateRegisteredNames } from "@/lib/registered-names";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "入力内容を読み取れませんでした。" }, { status: 400, headers: { "Cache-Control": "no-store, private" } });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "入力内容を確認してください。" }, { status: 400, headers: { "Cache-Control": "no-store, private" } });
    }
    const payload = body as Record<string, unknown>;
    if (typeof payload.text !== "string") {
      return NextResponse.json({ error: "マスキングする文章を入力してください。" }, { status: 400, headers: { "Cache-Control": "no-store, private" } });
    }
    const registeredNames = validateRegisteredNames(payload.registeredNames ?? []);
    if (!registeredNames) {
      return NextResponse.json({ error: "登録済み氏名の内容を確認してください。" }, { status: 400, headers: { "Cache-Control": "no-store, private" } });
    }
    const result = await maskTextForClipboard(payload.text, registeredNames);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store, private, max-age=0", Pragma: "no-cache" } });
  } catch (error) {
    const safeError = fileMaskError(error);
    return NextResponse.json({ error: safeError.message }, { status: safeError.status, headers: { "Cache-Control": "no-store, private, max-age=0" } });
  }
}
