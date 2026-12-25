import { NextResponse } from "next/server";
import { DlpRequestError, inspectAndDeidentify } from "@/lib/pii";
import { validateRegisteredNames } from "@/lib/registered-names";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { text?: unknown; registeredNames?: unknown };
    const registeredNames = validateRegisteredNames(body.registeredNames);
    if (!registeredNames) return NextResponse.json({ error: "登録氏名の内容を確認してください。" }, { status: 400 });
    if (typeof body.text !== "string" || body.text.trim().length === 0) {
      return NextResponse.json({ error: "メモを入力してください。" }, { status: 400 });
    }
    if (body.text.length > 20_000) {
      return NextResponse.json({ error: "メモは20,000文字以内で入力してください。" }, { status: 413 });
    }

    const result = await inspectAndDeidentify(body.text, registeredNames);
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store, private" },
    });
  } catch (error) {
    if (error instanceof DlpRequestError) {
      if (error.httpStatus === 401) {
        return NextResponse.json({ error: "Google CloudのOAuth認証に失敗しました。ローカルでは gcloud auth application-default login を実行し、VercelではWorkload Identity Federationを確認してください。" }, { status: 502 });
      }
      if (error.httpStatus === 403) {
        if (error.reason === "SERVICE_DISABLED") {
          return NextResponse.json({ error: "Sensitive Data Protection APIがこのGoogle Cloudプロジェクトで無効です。Google Cloud ConsoleのAPIライブラリで Sensitive Data Protection API（dlp.googleapis.com）を有効にしてください。" }, { status: 502 });
        }
        if (error.reason === "USER_PROJECT_DENIED") {
          return NextResponse.json({ error: "ADCのクォータプロジェクトを利用できません。serviceusage.services.use権限と、設定したGOOGLE_CLOUD_PROJECTを確認してください。" }, { status: 502 });
        }
        return NextResponse.json({ error: `Google Cloudから ${error.httpStatus} ${error.reason} が返りました。実行ユーザーにSensitive Data Protectionの利用権限と、指定Cloud KMS鍵の利用権限があるか確認してください。` }, { status: 502 });
      }
      if (error.httpStatus === 400) {
        return NextResponse.json({ error: `Sensitive Data Protectionが ${error.httpStatus} ${error.reason} を返しました。Cloud KMS鍵名、鍵とDLPのロケーション、ラップ済み鍵、infoType設定を確認してください。` }, { status: 502 });
      }
      return NextResponse.json({ error: `Sensitive Data Protection APIが ${error.httpStatus} ${error.reason} を返しました。API有効化、プロジェクト、ロケーション、権限を確認してください。` }, { status: 502 });
    }
    if (error instanceof Error && (error.message.startsWith("DLP_") || error.message.startsWith("DLP location"))) {
      return NextResponse.json({ error: "DLP_KMS_KEY_NAMEには projects/.../locations/.../keyRings/.../cryptoKeys/... の完全なCloud KMS鍵名を指定してください。DLP_LOCATIONと鍵のロケーションも一致させてください。" }, { status: 503 });
    }
    const diagnostic = error instanceof Error ? error as Error & { code?: unknown; status?: unknown } : undefined;
    const safeMessage = diagnostic?.message
      ?.replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
      .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_JWT]")
      .slice(0, 300);
    console.error("[api/deidentify] Sensitive Data Protection request failed", {
      name: diagnostic?.name ?? "UnknownError",
      code: typeof diagnostic?.code === "string" ? diagnostic.code : undefined,
      status: typeof diagnostic?.status === "number" ? diagnostic.status : undefined,
      message: safeMessage,
    });
    return NextResponse.json(
      { error: "Sensitive Data ProtectionのOAuth認証または接続に失敗しました。ローカルでは gcloud auth application-default login、VercelではWorkload Identity Federationの設定を確認してください。" },
      { status: 502, headers: { "Cache-Control": "no-store, private" } },
    );
  }
}

