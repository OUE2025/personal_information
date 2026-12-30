import { NextResponse, type NextRequest } from "next/server";
import { deleteDriveAttachment, driveAccessToken, getDriveAttachment, uploadDriveAttachment, type DriveAttachment } from "@/lib/google-drive";

import { attachmentParts, CHAT_FILE_MIMES, ChatAttachmentError } from "@/lib/chat-attachments";
import { ALLOWED_DOWNLOAD_MIMES, sanitizeDownloadFileName } from "@/lib/chat-generated-files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TEXT_DOWNLOAD_MIMES = new Set(["text/plain", "text/markdown", "text/csv"]);

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  const mimeType = request.nextUrl.searchParams.get("type");
  const requestedName = request.nextUrl.searchParams.get("name");
  const isDownload = request.nextUrl.searchParams.get("download") === "1";

  if (!id || !mimeType || !ALLOWED_DOWNLOAD_MIMES.has(mimeType)) {
    return NextResponse.json({ error: "ファイルを確認できません。" }, { status: 400 });
  }
  const isImage = mimeType.startsWith("image/");
  try {
    const token = await driveAccessToken(request.cookies.get("visit_report_drive")?.value);
    const bytes = await getDriveAttachment(token, { id, name: "preview", mimeType, size: 0 } satisfies DriveAttachment);
    const contentType = TEXT_DOWNLOAD_MIMES.has(mimeType) ? `${mimeType}; charset=utf-8` : mimeType;
    const responseHeaders: Record<string, string> = {
      "Content-Type": contentType,
      "Cache-Control": "no-store, private",
      "X-Content-Type-Options": "nosniff",
    };
    if (isDownload || !isImage) {
      const safeName = sanitizeDownloadFileName(requestedName, mimeType);
      const fallbackExt = safeName.split(".").at(-1) || "bin";
      responseHeaders["Content-Disposition"] = `attachment; filename="download.${fallbackExt}"; filename*=UTF-8''${encodeURIComponent(safeName)}`;
    }
    return new Response(bytes as BodyInit, { headers: responseHeaders });
  } catch {
    return NextResponse.json({ error: "Driveからファイルを読み込めませんでした。" }, { status: 502 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > 16 * 1024 * 1024) return NextResponse.json({ error: "ファイルは15MB以内にしてください。" }, { status: 413 });
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return NextResponse.json({ error: "添付ファイルを受信できませんでした。15MB以内のファイルを選択し直してください。開発環境ではサーバーを再起動してお試しください。" }, { status: 400 });
    }
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "添付するファイルを選択してください。" }, { status: 400 });
    if (file.size > 15 * 1024 * 1024) return NextResponse.json({ error: "ファイルは15MB以内にしてください。" }, { status: 413 });
    const extension = file.name.split(".").at(-1)?.toLowerCase() ?? "";
    const mimeType = CHAT_FILE_MIMES[extension];
    if (!mimeType) return NextResponse.json({ error: "PDF、TXT、MD、PNG、JPG、WEBP、ZIPに対応しています。" }, { status: 415 });
    const bytes = new Uint8Array(await file.arrayBuffer());
    await attachmentParts(file.name, mimeType, bytes, { bytes: 0, files: 0 });
    const normalizedFile = new File([bytes], file.name, { type: mimeType });
    const attachment = await uploadDriveAttachment(await driveAccessToken(request.cookies.get("visit_report_drive")?.value), normalizedFile);
    return NextResponse.json({ attachment }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    if (error instanceof ChatAttachmentError) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Driveへファイルを保存できませんでした。" }, { status: 502, headers: { "Cache-Control": "no-store, private" } });
  }
}

export async function DELETE(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  if (!id || !/^[\w-]{10,}$/.test(id)) return NextResponse.json({ error: "削除する添付ファイルを確認してください。" }, { status: 400 });
  try {
    await deleteDriveAttachment(await driveAccessToken(request.cookies.get("visit_report_drive")?.value), id);
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Driveから添付ファイルを削除できませんでした。" }, { status: 502, headers: { "Cache-Control": "no-store, private" } });
  }
}
