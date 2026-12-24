import { NextResponse } from "next/server";
import { credentialsMatch, createSessionToken, isLoginConfigured, SESSION_COOKIE_NAME, SESSION_MAX_AGE_SECONDS } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isLoginConfigured()) {
    return NextResponse.json({ error: "ログイン設定が未完了です。管理者に連絡してください。" }, { status: 503 });
  }

  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(request.url).host) {
    return NextResponse.json({ error: "このリクエストは許可されていません。" }, { status: 403 });
  }

  let body: { id?: unknown; password?: unknown };
  try {
    body = (await request.json()) as { id?: unknown; password?: unknown };
  } catch {
    return NextResponse.json({ error: "IDとパスワードを入力してください。" }, { status: 400 });
  }

  if (typeof body.id !== "string" || typeof body.password !== "string" || !credentialsMatch(body.id, body.password)) {
    return NextResponse.json({ error: "IDまたはパスワードが正しくありません。" }, { status: 401 });
  }

  const response = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  response.cookies.set(SESSION_COOKIE_NAME, createSessionToken(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  return response;
}

