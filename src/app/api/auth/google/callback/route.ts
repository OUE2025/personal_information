import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { OAuth2Client } from "google-auth-library";
import { DRIVE_COOKIE_NAME, SESSION_COOKIE_NAME, SESSION_MAX_AGE_SECONDS, createSessionToken, decryptDriveTokens, encryptDriveTokens } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const state = request.nextUrl.searchParams.get("state") ?? "";
  const code = request.nextUrl.searchParams.get("code");
  const [random, signature, extra] = state.split(".");
  const cookieState = request.cookies.get("google_oauth_state")?.value;
  const expected = createHmac("sha256", process.env.APP_SESSION_SECRET ?? "").update(`google-oauth:${random ?? ""}`).digest();
  let supplied = Buffer.alloc(0);
  try { supplied = Buffer.from(signature ?? "", "base64url"); } catch { /* Invalid state. */ }
  const valid = Boolean(code && random && signature && extra === undefined && cookieState === random && supplied.length === expected.length && timingSafeEqual(supplied, expected));
  if (!valid) return NextResponse.redirect(new URL("/login?error=google-state", request.url));

  try {
    const oauth = new OAuth2Client(process.env.GOOGLE_OAUTH_CLIENT_ID, process.env.GOOGLE_OAUTH_CLIENT_SECRET, process.env.GOOGLE_OAUTH_REDIRECT_URI);
    const { tokens } = await oauth.getToken(code!);
    let refreshToken = tokens.refresh_token;
    if (!refreshToken) {
      try {
        const previous = JSON.parse(decryptDriveTokens(request.cookies.get(DRIVE_COOKIE_NAME)?.value) ?? "null") as { refreshToken?: string } | null;
        refreshToken = previous?.refreshToken;
      } catch { /* A missing or invalid previous cookie can use the short-lived access token below. */ }
    }
    if (!refreshToken && !tokens.access_token) throw new Error("Google did not return an access token");
    const response = NextResponse.redirect(new URL("/chat", request.url));
    // Google returns here through a cross-site top-level navigation. Lax cookies
    // are sent on the immediate same-origin GET redirect to /chat; Strict cookies
    // can be withheld for that redirect chain and cause the proxy to send users
    // back to /login.
    response.cookies.set(SESSION_COOKIE_NAME, createSessionToken(), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: SESSION_MAX_AGE_SECONDS });
    response.cookies.set(DRIVE_COOKIE_NAME, encryptDriveTokens(JSON.stringify({ refreshToken, accessToken: tokens.access_token, accessTokenExpiresAt: tokens.expiry_date })), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 90 });
    response.cookies.set("google_oauth_state", "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/auth/google/callback", maxAge: 0 });
    return response;
  } catch (error) {
    console.error("Google OAuth callback failed:", error instanceof Error ? error.message : "Unknown OAuth error");
    return NextResponse.redirect(new URL("/login?error=google-token", request.url));
  }
}
