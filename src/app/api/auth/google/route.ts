import { randomBytes, createHmac } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { OAuth2Client } from "google-auth-library";
import { DRIVE_COOKIE_NAME, decryptDriveTokens } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function client() {
  const id = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const secret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const redirect = process.env.GOOGLE_OAUTH_REDIRECT_URI;
  if (!id || !secret || !redirect) throw new Error("Google OAuth is not configured");
  return new OAuth2Client(id, secret, redirect);
}

function stateSignature(state: string) {
  return createHmac("sha256", process.env.APP_SESSION_SECRET ?? "").update(`google-oauth:${state}`).digest("base64url");
}

function hasSavedRefreshToken(cookieValue: string | undefined): boolean {
  if (!cookieValue) return false;
  try {
    const parsed = JSON.parse(decryptDriveTokens(cookieValue) ?? "null") as { refreshToken?: unknown } | null;
    return typeof parsed?.refreshToken === "string" && parsed.refreshToken.length > 0;
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest) {
  try {
    if (!process.env.APP_SESSION_SECRET || process.env.APP_SESSION_SECRET.length < 32) throw new Error("APP_SESSION_SECRET is not configured");
    const oauth = client();
    const state = randomBytes(24).toString("base64url");
    const forceConsent = request.nextUrl.searchParams.get("consent") === "1";
    const needsConsent = forceConsent || !hasSavedRefreshToken(request.cookies.get(DRIVE_COOKIE_NAME)?.value);

    const response = NextResponse.redirect(oauth.generateAuthUrl({
      access_type: "offline",
      ...(needsConsent ? { prompt: "consent" } : {}),
      include_granted_scopes: true,
      scope: ["openid", "email", "profile", "https://www.googleapis.com/auth/drive.file"],
      state: `${state}.${stateSignature(state)}`,
    }));
    response.cookies.set("google_oauth_state", state, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/auth/google/callback", maxAge: 600 });
    return response;
  } catch {
    return NextResponse.redirect(new URL("/login?error=google-config", request.url));
  }
}
