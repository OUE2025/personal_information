import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE_NAME = "visit_report_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 3;
export const PERSISTENT_SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
export const DRIVE_COOKIE_NAME = "visit_report_drive";

export function isLoginConfigured(): boolean {
  const sharedLogin = Boolean(process.env.APP_LOGIN_ID?.trim() && process.env.APP_LOGIN_PASSWORD);
  const googleLogin = Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID?.trim() && process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim());
  return Boolean(
      (sharedLogin || googleLogin) &&
      process.env.APP_SESSION_SECRET &&
      process.env.APP_SESSION_SECRET.length >= 32,
  );
}

function encryptionKey() {
  return createHmac("sha256", process.env.APP_SESSION_SECRET ?? "").update("drive-token-cookie-v1").digest();
}

export function encryptDriveTokens(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url")).join(".");
}

export function decryptDriveTokens(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const [ivPart, tagPart, ciphertextPart, extra] = value.split(".");
    if (!ivPart || !tagPart || !ciphertextPart || extra !== undefined) return null;
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivPart, "base64url"));
    decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertextPart, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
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
  // Version the payload so sessions created with the previous 7-day lifetime
  // are rejected after this change is deployed.
  const payload = `v2.${expiresAt}`;
  const signature = digest(payload).toString("base64url");
  return `${payload}.${signature}`;
}

function configuredPersistentGoogleEmails(): string[] {
  const raw = process.env.GOOGLE_PERSISTENT_LOGIN_EMAILS ?? "";
  return raw
    .split(/[,;\s]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

export function isPersistentGoogleEmail(email: string | undefined | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  return configuredPersistentGoogleEmails().includes(normalized);
}

function persistentEmailTag(email: string): string {
  return digest(`persistent-email:${email.trim().toLowerCase()}`).toString("base64url").slice(0, 22);
}

export function createPersistentSessionToken(email: string, now = Date.now()): string {
  const expiresAt = Math.floor(now / 1000) + PERSISTENT_SESSION_MAX_AGE_SECONDS;
  const tag = persistentEmailTag(email);
  const payload = `v2p.${expiresAt}.${tag}`;
  const signature = digest(payload).toString("base64url");
  return `${payload}.${signature}`;
}

export function refreshPersistentSessionTokenFromTag(emailTag: string, now = Date.now()): string {
  const expiresAt = Math.floor(now / 1000) + PERSISTENT_SESSION_MAX_AGE_SECONDS;
  const payload = `v2p.${expiresAt}.${emailTag}`;
  const signature = digest(payload).toString("base64url");
  return `${payload}.${signature}`;
}

export type SessionInspection = {
  valid: boolean;
  persistent: boolean;
  shouldRefresh: boolean;
  emailTag?: string;
};

export function inspectSessionToken(token: string | undefined, now = Date.now()): SessionInspection {
  if (!token || !isLoginConfigured()) {
    return { valid: false, persistent: false, shouldRefresh: false };
  }

  const parts = token.split(".");
  const nowSeconds = Math.floor(now / 1000);

  if (parts[0] === "v2" && parts.length === 3) {
    const [, expiry, signature] = parts;
    if (!expiry || !signature || !/^\d+$/.test(expiry)) {
      return { valid: false, persistent: false, shouldRefresh: false };
    }
    const expiresAt = Number(expiry);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= nowSeconds) {
      return { valid: false, persistent: false, shouldRefresh: false };
    }
    const payload = `v2.${expiry}`;
    const expected = digest(payload);
    let received: Buffer;
    try {
      received = Buffer.from(signature, "base64url");
    } catch {
      return { valid: false, persistent: false, shouldRefresh: false };
    }
    const valid = received.length === expected.length && timingSafeEqual(received, expected);
    return { valid, persistent: false, shouldRefresh: false };
  }

  if (parts[0] === "v2p" && parts.length === 4) {
    const [, expiry, emailTag, signature] = parts;
    if (!expiry || !emailTag || !signature || !/^\d+$/.test(expiry) || !/^[A-Za-z0-9_-]{16,32}$/.test(emailTag)) {
      return { valid: false, persistent: false, shouldRefresh: false };
    }
    const expiresAt = Number(expiry);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= nowSeconds) {
      return { valid: false, persistent: false, shouldRefresh: false };
    }
    const payload = `v2p.${expiry}.${emailTag}`;
    const expected = digest(payload);
    let received: Buffer;
    try {
      received = Buffer.from(signature, "base64url");
    } catch {
      return { valid: false, persistent: false, shouldRefresh: false };
    }
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
      return { valid: false, persistent: false, shouldRefresh: false };
    }

    const allowedTags = configuredPersistentGoogleEmails().map(persistentEmailTag);
    const receivedTagBuf = Buffer.from(emailTag, "utf8");
    const tagAllowed = allowedTags.some((allowed) => {
      const allowedBuf = Buffer.from(allowed, "utf8");
      return allowedBuf.length === receivedTagBuf.length && timingSafeEqual(allowedBuf, receivedTagBuf);
    });
    if (!tagAllowed) {
      return { valid: false, persistent: false, shouldRefresh: false };
    }

    const remainingSeconds = expiresAt - nowSeconds;
    const shouldRefresh = remainingSeconds < PERSISTENT_SESSION_MAX_AGE_SECONDS - 60 * 60 * 24;
    return { valid: true, persistent: true, shouldRefresh, emailTag };
  }

  return { valid: false, persistent: false, shouldRefresh: false };
}

export function isValidSessionToken(token: string | undefined, now = Date.now()): boolean {
  return inspectSessionToken(token, now).valid;
}

export function isMaskingBasicAuthConfigured(): boolean {
  return Boolean(process.env.MASKING_BASIC_AUTH_ID?.trim() && process.env.MASKING_BASIC_AUTH_PASSWORD);
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function isValidMaskingBasicAuth(authorizationHeader: string | null): boolean {
  if (!isMaskingBasicAuthConfigured() || !authorizationHeader) return false;
  const match = authorizationHeader.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i);
  if (!match) return false;

  let decoded: string;
  try {
    decoded = Buffer.from(match[1], "base64").toString("utf8");
  } catch {
    return false;
  }

  const separatorIndex = decoded.indexOf(":");
  if (separatorIndex === -1) return false;

  const id = decoded.slice(0, separatorIndex);
  const password = decoded.slice(separatorIndex + 1);
  const expectedId = process.env.MASKING_BASIC_AUTH_ID ?? "";
  const expectedPassword = process.env.MASKING_BASIC_AUTH_PASSWORD ?? "";

  const idMatches = timingSafeEqual(sha256(id), sha256(expectedId));
  const passwordMatches = timingSafeEqual(sha256(password), sha256(expectedPassword));
  return idMatches && passwordMatches;
}
