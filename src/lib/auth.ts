import { createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE_NAME = "visit_report_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

export function isLoginConfigured(): boolean {
  return Boolean(
    process.env.APP_LOGIN_ID?.trim() &&
      process.env.APP_LOGIN_PASSWORD &&
      process.env.APP_SESSION_SECRET &&
      process.env.APP_SESSION_SECRET.length >= 32,
  );
}

function digest(value: string): Buffer {
  return createHmac("sha256", process.env.APP_SESSION_SECRET ?? "")
    .update(value)
    .digest();
}

export function credentialsMatch(id: string, password: string): boolean {
  const expectedId = process.env.APP_LOGIN_ID ?? "";
  const expectedPassword = process.env.APP_LOGIN_PASSWORD ?? "";
  if (!isLoginConfigured()) return false;

  const idMatches = timingSafeEqual(digest(id), digest(expectedId));
  const passwordMatches = timingSafeEqual(digest(password), digest(expectedPassword));
  return idMatches && passwordMatches;
}

export function createSessionToken(now = Date.now()): string {
  const expiresAt = Math.floor(now / 1000) + SESSION_MAX_AGE_SECONDS;
  const payload = String(expiresAt);
  const signature = digest(payload).toString("base64url");
  return `${payload}.${signature}`;
}

export function isValidSessionToken(token: string | undefined, now = Date.now()): boolean {
  if (!token || !isLoginConfigured()) return false;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined || !/^\d+$/.test(payload)) return false;

  const expiresAt = Number(payload);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(now / 1000)) return false;

  const expected = digest(payload);
  let received: Buffer;
  try {
    received = Buffer.from(signature, "base64url");
  } catch {
    return false;
  }
  return received.length === expected.length && timingSafeEqual(received, expected);
}

