import { NextResponse } from "next/server";
import { fileMaskError, maskUploadedFile } from "@/lib/file-masking";
import { validateRegisteredNames } from "@/lib/registered-names";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const upload = form.get("file");
    const rawNames = form.get("registeredNames");
    let parsedNames: unknown = [];
    if (typeof rawNames === "string") {
      try { parsedNames = JSON.parse(rawNames); } catch { parsedNames = null; }
    }
    const registeredNames = validateRegisteredNames(parsedNames);
    if (!registeredNames) return NextResponse.json({ error: "登録氏名の内容を確認してください。" }, { status: 400, headers: { "Cache-Control": "no-store, private" } });
    if (!(upload instanceof File)) {
      return NextResponse.json({ error: "マスキングするファイルを選択してください。" }, { status: 400, headers: { "Cache-Control": "no-store, private" } });
    }
    const bytes = new Uint8Array(await upload.arrayBuffer());
    const result = await maskUploadedFile(upload.name, bytes, registeredNames);
    const baseName = upload.name.replace(/\.[^.]+$/, "").replace(/[\r\n"\\/]/g, "_").slice(0, 100) || "masked-file";
    const fileName = `${baseName}_masked.${result.extension}`;
    return new Response(result.bytes as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": result.extension === "txt" || result.extension === "md"
          ? "text/plain; charset=utf-8"
          : result.extension === "docx"
            ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            : result.extension === "xlsx"
              ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              : "application/vnd.ms-excel",
        "Content-Disposition": `attachment; filename="masked.${result.extension}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Cache-Control": "no-store, private, max-age=0",
        "Pragma": "no-cache",
        "X-Content-Type-Options": "nosniff",
        "X-DLP-Findings": encodeURIComponent(JSON.stringify(result.findings)),
      },
    });
  } catch (error) {
    const safeError = fileMaskError(error);
    return NextResponse.json(
      { error: safeError.message },
      { status: safeError.status, headers: { "Cache-Control": "no-store, private, max-age=0" } },
    );
  }
}
