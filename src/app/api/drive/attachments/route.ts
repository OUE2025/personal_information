import { NextResponse, type NextRequest } from "next/server";
import { deleteDriveAttachment, driveAccessToken, uploadDriveAttachment } from "@/lib/google-drive";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "添付するファイルを選択してください。" }, { status: 400 });
    if (file.size > 15 * 1024 * 1024) return NextResponse.json({ error: "ファイルは15MB以内にしてください。" }, { status: 413 });
    const extensionMimeTypes: Record<string, string> = { pdf: "application/pdf", txt: "text/plain", md: "text/markdown", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
    const extension = file.name.split(".").at(-1)?.toLowerCase() ?? "";
    const mimeType = file.type || extensionMimeTypes[extension] || "";
    const allowed = new Set(["application/pdf", "text/plain", "text/markdown", "image/png", "image/jpeg", "image/webp"]);
    if (!allowed.has(mimeType)) return NextResponse.json({ error: "PDF、TXT、MD、PNG、JPG、WEBPに対応しています。" }, { status: 415 });
    const normalizedFile = new File([await file.arrayBuffer()], file.name, { type: mimeType });
    const attachment = await uploadDriveAttachment(await driveAccessToken(request.cookies.get("visit_report_drive")?.value), normalizedFile);
    return NextResponse.json({ attachment }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (error) {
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
