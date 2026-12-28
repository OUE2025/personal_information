import { OAuth2Client } from "google-auth-library";
import { decryptDriveTokens } from "@/lib/auth";

const folderName = "Vertex AI チャット履歴";
const api = "https://www.googleapis.com/drive/v3";
const uploadApi = "https://www.googleapis.com/upload/drive/v3";

export type DriveChat = { id: string; title: string; updatedAt: string; messages: Array<{ role: "user" | "model"; text: string; modelName?: string; attachments?: DriveAttachment[] }> };
export type DriveAttachment = { id: string; name: string; mimeType: string; size: number };

export async function driveAccessToken(cookie: string | undefined) {
  const secret = decryptDriveTokens(cookie);
  if (!secret) throw new Error("Google Driveに接続してください。");
  const tokenData = JSON.parse(secret) as { refreshToken?: string; accessToken?: string; accessTokenExpiresAt?: number | null };
  if (!tokenData.refreshToken) {
    if (tokenData.accessToken && typeof tokenData.accessTokenExpiresAt === "number" && tokenData.accessTokenExpiresAt > Date.now() + 30_000) return tokenData.accessToken;
    throw new Error("Google Driveの認証期限が切れました。Googleアカウントでログインし直してください。");
  }
  const oauth = new OAuth2Client(process.env.GOOGLE_OAUTH_CLIENT_ID, process.env.GOOGLE_OAUTH_CLIENT_SECRET, process.env.GOOGLE_OAUTH_REDIRECT_URI);
  oauth.setCredentials({ refresh_token: tokenData.refreshToken });
  const access = await oauth.getAccessToken();
  if (!access.token) throw new Error("Google Driveの認証を更新できませんでした。");
  return access.token;
}

async function driveRequest(token: string, url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...init?.headers }, cache: "no-store" });
  if (!response.ok) throw new Error(`Google Drive API error (${response.status})`);
  return response;
}

export async function ensureChatFolder(token: string) {
  const query = encodeURIComponent(`name='${folderName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const listed = await driveRequest(token, `${api}/files?q=${query}&spaces=drive&fields=files(id,name)&pageSize=100`);
  const existing = (await listed.json() as { files?: Array<{ id: string }> }).files?.[0];
  if (existing?.id) return existing.id;
  const created = await driveRequest(token, `${api}/files?fields=id`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: folderName, mimeType: "application/vnd.google-apps.folder" }) });
  return (await created.json() as { id: string }).id;
}

async function assertChatFolderFile(token: string, id: string, requiredPrefix: "chat-" | "attachment-") {
  const folderId = await ensureChatFolder(token);
  const response = await driveRequest(token, `${api}/files/${encodeURIComponent(id)}?fields=id,name,mimeType,parents,trashed`);
  const file = await response.json() as { name?: string; parents?: string[]; trashed?: boolean };
  if (file.trashed || !file.name?.startsWith(requiredPrefix) || !file.parents?.includes(folderId)) {
    throw new Error("Drive内の保存ファイルを確認できませんでした。");
  }
}

export async function listDriveChats(token: string): Promise<DriveChat[]> {
  const folderId = await ensureChatFolder(token);
  const query = encodeURIComponent(`'${folderId}' in parents and name contains 'chat-' and trashed=false`);
  const listed = await driveRequest(token, `${api}/files?q=${query}&spaces=drive&orderBy=modifiedTime desc&pageSize=100&fields=files(id,name,modifiedTime)`);
  const files = (await listed.json() as { files?: Array<{ id: string; name: string; modifiedTime: string }> }).files ?? [];
  const chats = await Promise.all(files.map(async (file) => {
    try {
      const response = await driveRequest(token, `${api}/files/${encodeURIComponent(file.id)}?alt=media`);
      const value = await response.json() as Omit<DriveChat, "id">;
      return { ...value, id: file.id };
    } catch { return null; }
  }));
  return chats.filter((chat): chat is DriveChat => Boolean(chat)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

async function upload(token: string, folderId: string, metadata: Record<string, unknown>, content: Uint8Array, mimeType: string, fileId?: string) {
  const boundary = `codex_${crypto.randomUUID()}`;
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ ...metadata, ...(fileId ? {} : { parents: [folderId] }) })}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`),
    Buffer.from(content),
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  const url = fileId ? `${uploadApi}/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=id,name,mimeType,size` : `${uploadApi}/files?uploadType=multipart&fields=id,name,mimeType,size`;
  const response = await driveRequest(token, url, { method: fileId ? "PATCH" : "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body });
  return response.json() as Promise<{ id: string; name: string; mimeType: string; size?: string }>;
}

export async function saveDriveChat(token: string, chat: Omit<DriveChat, "id"> & { id?: string }) {
  const folderId = await ensureChatFolder(token);
  if (chat.id) await assertChatFolderFile(token, chat.id, "chat-");
  return upload(token, folderId, { name: chat.id ? `chat-${chat.id}.json` : `chat-${crypto.randomUUID()}.json`, mimeType: "application/json" }, new TextEncoder().encode(JSON.stringify(chat)), "application/json", chat.id);
}

export async function uploadDriveAttachment(token: string, file: File): Promise<DriveAttachment> {
  const folderId = await ensureChatFolder(token);
  const result = await upload(token, folderId, { name: `attachment-${crypto.randomUUID()}-${file.name}`, mimeType: file.type || "application/octet-stream" }, new Uint8Array(await file.arrayBuffer()), file.type || "application/octet-stream");
  return { id: result.id, name: file.name, mimeType: result.mimeType, size: Number(result.size ?? file.size) };
}

export async function getDriveAttachment(token: string, attachment: DriveAttachment) {
  await assertChatFolderFile(token, attachment.id, "attachment-");
  const response = await driveRequest(token, `${api}/files/${encodeURIComponent(attachment.id)}?alt=media`);
  return new Uint8Array(await response.arrayBuffer());
}

export async function deleteDriveAttachment(token: string, id: string) {
  try {
    await assertChatFolderFile(token, id, "attachment-");
    await driveRequest(token, `${api}/files/${encodeURIComponent(id)}`, { method: "DELETE" });
  } catch (error) {
    // Treat already-removed attachments as deleted. A stale attachment must not
    // prevent its saved chat from being removed.
    if (error instanceof Error && error.message.includes("(404)")) return;
    throw error;
  }
}

export async function deleteDriveChat(token: string, id: string) {
  try {
    await assertChatFolderFile(token, id, "chat-");
  } catch (error) {
    if (error instanceof Error && error.message.includes("(404)")) return { attachmentCleanupFailed: 0 };
    throw error;
  }
  const response = await driveRequest(token, `${api}/files/${encodeURIComponent(id)}?alt=media`);
  const chat = await response.json() as Partial<DriveChat>;
  const messages = Array.isArray(chat.messages) ? chat.messages : [];
  const attachmentIds = [...new Set(messages.flatMap((message) => message.attachments?.map((file) => file.id) ?? []))];
  const attachmentResults = await Promise.allSettled(attachmentIds.map((attachmentId) => deleteDriveAttachment(token, attachmentId)));
  await driveRequest(token, `${api}/files/${encodeURIComponent(id)}`, { method: "DELETE" });
  return { attachmentCleanupFailed: attachmentResults.filter((result) => result.status === "rejected").length };
}
