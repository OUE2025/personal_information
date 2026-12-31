import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { OAuth2Client } from "google-auth-library";
import {
  DRIVE_COOKIE_NAME,
  PERSISTENT_SESSION_MAX_AGE_SECONDS,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  createPersistentSessionToken,
  createSessionToken,
  decryptDriveTokens,
  encryptDriveTokens,
  isPersistentGoogleEmail,
} from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function resolveVerifiedGoogleEmail(
  oauth: OAuth2Client,
  idToken: string | null | undefined,
  accessToken: string | null | undefined,
): Promise<string> {
  if (idToken) {
    try {
      const ticket = await oauth.verifyIdToken({
        idToken,
        audience: process.env.GOOGLE_OAUTH_CLIENT_ID,
      });
      const payload = ticket.getPayload();
      if (payload?.email && payload.email_verified) {
        return payload.email.trim().toLowerCase();
      }
    } catch {
      // Fall back to userinfo below if id_token verification fails.
    }
  }
  if (accessToken) {
    try {
      const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });
      if (infoRes.ok) {
        const info = (await infoRes.json()) as { email?: unknown; email_verified?: unknown };
        if (typeof info.email === "string" && info.email_verified === true) {
          return info.email.trim().toLowerCase();
        }
      }
    } catch {
      // Ignore userinfo failure and treat as non-persistent login.
    }
  }
  return "";
}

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
    const verifiedEmail = await resolveVerifiedGoogleEmail(oauth, tokens.id_token, tokens.access_token);

    let refreshToken = tokens.refresh_token;
    if (!refreshToken) {
      try {
        const previous = JSON.parse(decryptDriveTokens(request.cookies.get(DRIVE_COOKIE_NAME)?.value) ?? "null") as {
          refreshToken?: string;
          email?: string;
        } | null;
        const sameAccount = !previous?.email || !verifiedEmail || previous.email === verifiedEmail;
        if (sameAccount) {
          refreshToken = previous?.refreshToken;
        }
      } catch { /* A missing or invalid previous cookie can request consent or use the short-lived access token below. */ }
    }

    if (!refreshToken && verifiedEmail) {
      // The user switched Google accounts while consent prompt was skipped; request consent once to obtain a fresh refresh token.
      const retry = NextResponse.redirect(new URL("/api/auth/google?consent=1", request.url));
      retry.cookies.set(DRIVE_COOKIE_NAME, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
      retry.cookies.set("google_oauth_state", "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/auth/google/callback", maxAge: 0 });
      return retry;
    }

    if (!refreshToken && !tokens.access_token) throw new Error("Google did not return an access token");

    const persistent = Boolean(verifiedEmail && isPersistentGoogleEmail(verifiedEmail));
    const sessionToken = persistent ? createPersistentSessionToken(verifiedEmail) : createSessionToken();
    const sessionMaxAge = persistent ? PERSISTENT_SESSION_MAX_AGE_SECONDS : SESSION_MAX_AGE_SECONDS;
    const driveMaxAge = persistent ? PERSISTENT_SESSION_MAX_AGE_SECONDS : 60 * 60 * 24 * 90;

    const response = NextResponse.redirect(new URL("/chat", request.url));
    // Google returns here through a cross-site top-level navigation. Lax cookies
    // are sent on the immediate same-origin GET redirect to /chat; Strict cookies
    // can be withheld for that redirect chain and cause the proxy to send users
    // back to /login.
    response.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: sessionMaxAge,
    });
    response.cookies.set(
      DRIVE_COOKIE_NAME,
      encryptDriveTokens(
        JSON.stringify({
          refreshToken,
          accessToken: tokens.access_token,
          accessTokenExpiresAt: tokens.expiry_date,
          ...(verifiedEmail ? { email: verifiedEmail } : {}),
        }),
      ),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: driveMaxAge,
      },
    );
    response.cookies.set("google_oauth_state", "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/auth/google/callback", maxAge: 0 });
    return response;
  } catch (error) {
    console.error("Google OAuth callback failed:", error instanceof Error ? error.message : "Unknown OAuth error");
    return NextResponse.redirect(new URL("/login?error=google-token", request.url));
  }
}
