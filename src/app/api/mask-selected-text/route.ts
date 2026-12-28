import { NextResponse } from "next/server";
import { fileMaskError } from "@/lib/file-masking";
import { DlpRequestError, DlpSelectedTextNotFoundError, redactSelectedText } from "@/lib/pii";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "選択した文字列を読み取れませんでした。" },
        { status: 400, headers: { "Cache-Control": "no-store, private, max-age=0" } },
      );
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: "選択した文字列を確認してください。" },
        { status: 400, headers: { "Cache-Control": "no-store, private, max-age=0" } },
      );
    }

    const selected = (body as Record<string, unknown>).selected;
    if (typeof selected !== "string") {
      return NextResponse.json(
        { error: "マスキングする文字列を選択してください。" },
        { status: 400, headers: { "Cache-Control": "no-store, private, max-age=0" } },
      );
    }
    if (!selected.trim() || selected.length > 400 || /[\r\n]/.test(selected) || selected.includes("●")) {
      return NextResponse.json(
        { error: "400文字以内の未マスキング文字列を1行で選択してください。" },
        { status: 400, headers: { "Cache-Control": "no-store, private, max-age=0" } },
      );
    }

    const replacement = await redactSelectedText(selected);
    return NextResponse.json(
      { replacement },
      { headers: { "Cache-Control": "no-store, private, max-age=0", Pragma: "no-cache" } },
    );
  } catch (error) {
    if (error instanceof DlpSelectedTextNotFoundError) {
      return NextResponse.json(
        { error: "選択範囲をマスキングできませんでした。範囲を選び直してください。" },
        { status: 422, headers: { "Cache-Control": "no-store, private, max-age=0" } },
      );
    }
    if (error instanceof DlpRequestError) {
      return NextResponse.json(
        { error: `Sensitive Data Protectionの選択範囲マスキングが ${error.httpStatus} / ${error.reason} を返しました。` },
        { status: 502, headers: { "Cache-Control": "no-store, private, max-age=0", Pragma: "no-cache" } },
      );
    }
    const safeError = fileMaskError(error);
    return NextResponse.json(
      { error: safeError.message },
      { status: safeError.status, headers: { "Cache-Control": "no-store, private, max-age=0", Pragma: "no-cache" } },
    );
  }
}
