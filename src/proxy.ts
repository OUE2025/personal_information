import { NextResponse, type NextRequest } from "next/server";
import { isLoginConfigured, isValidSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth";

const OPEN_PATHS = new Set(["/login", "/privacy-policy", "/terms-of-service", "/api/auth/login", "/api/auth/logout", "/api/auth/google", "/api/auth/google/callback"]);

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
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
