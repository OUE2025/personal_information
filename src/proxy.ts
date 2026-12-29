import { NextResponse, type NextRequest } from "next/server";
import {
  isLoginConfigured,
  isMaskingBasicAuthConfigured,
  isValidMaskingBasicAuth,
  isValidSessionToken,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";

const OPEN_PATHS = new Set(["/login", "/privacy-policy", "/terms-of-service", "/api/auth/login", "/api/auth/logout", "/api/auth/google", "/api/auth/google/callback"]);

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === "/masking" || pathname.startsWith("/masking/")) {
    const isMaskingApi = pathname.startsWith("/masking/api/");
    if (!isMaskingBasicAuthConfigured()) {
      if (isMaskingApi) {
        return NextResponse.json(
          { error: "Basic認証の設定が未完了です。管理者に連絡してください。" },
          { status: 503, headers: { "Cache-Control": "no-store" } },
        );
      }
      return new NextResponse("Basic認証の設定が未完了です。管理者に連絡してください。", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    if (isValidMaskingBasicAuth(request.headers.get("authorization"))) {
      return NextResponse.next();
    }

    const challengeHeaders = {
      "WWW-Authenticate": 'Basic realm="Masking", charset="UTF-8"',
      "Cache-Control": "no-store",
    };
    if (isMaskingApi) {
      return NextResponse.json({ error: "Basic認証が必要です。" }, { status: 401, headers: challengeHeaders });
    }
    return new NextResponse("認証が必要です。", {
      status: 401,
      headers: { ...challengeHeaders, "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  if (OPEN_PATHS.has(pathname)) {
    if (pathname === "/login" && isValidSessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value)) {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  const authenticated = isValidSessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (authenticated) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: isLoginConfigured() ? "ログインしてください。" : "ログイン設定が未完了です。管理者に連絡してください。" },
      { status: isLoginConfigured() ? 401 : 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const loginUrl = new URL("/login", request.url);
  if (isLoginConfigured()) loginUrl.searchParams.set("next", `${pathname}${request.nextUrl.search}`);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
