import { NextResponse, type NextRequest } from "next/server";
import { deleteDriveChat, driveAccessToken, listDriveChats, saveDriveChat, type DriveChat } from "@/lib/google-drive";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, private, max-age=0" };

export async function GET(request: NextRequest) {
  try {
    return NextResponse.json({ chats: await listDriveChats(await driveAccessToken(request.cookies.get("visit_report_drive")?.value)) }, { headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Driveの履歴を読み込めませんでした。" }, { status: 502, headers });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as Partial<DriveChat>;
    if (typeof body.title !== "string" || !body.title.trim() || !Array.isArray(body.messages) || body.messages.length > 100) {
      return NextResponse.json({ error: "チャットの内容を確認してください。" }, { status: 400, headers });
    }
    const result = await saveDriveChat(await driveAccessToken(request.cookies.get("visit_report_drive")?.value), { id: typeof body.id === "string" ? body.id : undefined, title: body.title.slice(0, 120), updatedAt: new Date().toISOString(), messages: body.messages as DriveChat["messages"] });
    return NextResponse.json({ id: result.id }, { headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Driveへ保存できませんでした。" }, { status: 502, headers });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const id = request.nextUrl.searchParams.get("id");
    if (!id || !/^[\w-]{10,}$/.test(id)) return NextResponse.json({ error: "削除するチャットを確認してください。" }, { status: 400, headers });
    const result = await deleteDriveChat(await driveAccessToken(request.cookies.get("visit_report_drive")?.value), id);
    return NextResponse.json({ ok: true, attachmentCleanupFailed: result.attachmentCleanupFailed }, { headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Driveから完全削除できませんでした。" }, { status: 502, headers });
  }
}
