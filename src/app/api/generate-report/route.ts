import { GoogleGenAI } from "@google/genai";
import { NextResponse } from "next/server";
import { DlpRequestError, maskBeforeGeneration, protectSurrogateTokensForModel } from "@/lib/pii";
import type { ReportDrafts } from "@/lib/sample";
import { validateRegisteredNames } from "@/lib/registered-names";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function readField(text: string, pattern: RegExp): string {
  return text.match(pattern)?.[0] ?? "未記載";
}

function makeDemoReports(text: string): Omit<ReportDrafts, "mode"> {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const basicLines = lines.filter((line) =>
    /訪問|利用者|生|電話|メール|主病名|高血圧|要介護|同居|普段|ADL|利用中|サービス/.test(line),
  );
  const visitLines = lines.filter((line) =>
    /訪問|体温|BP|P\d|SpO2|「|見守|服薬|歩|全体|次回/.test(line),
  );
  const name = readField(text, /\[(?:PERSON_NAME)\]/);
  const recordI = [
    "訪問看護記録書 I（デモ草案）",
    "",
    `利用者識別子：${name}`,
    "基本情報・療養状況",
    basicLines.length ? basicLines.join("\n") : "メモから基本情報を確認できません。未記載の欄は担当者が確認してください。",
    "",
    "確認事項：このデモ草案は入力メモの抜粋です。正式な記録に使う前に内容を整えてください。",
  ].join("\n");
  const recordII = [
    "訪問看護記録書 II（デモ草案）",
    "",
    "訪問時の状態・実施内容",
    visitLines.length ? visitLines.join("\n") : text,
    "",
    "確認事項：入力メモにない診療上の判断は加えていません。担当者が内容を確認してください。",
  ].join("\n");
  return { recordI, recordII };
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { text?: unknown; humanReviewed?: unknown; registeredNames?: unknown };
    const registeredNames = validateRegisteredNames(body.registeredNames);
    if (!registeredNames) return NextResponse.json({ error: "登録氏名の内容を確認してください。" }, { status: 400 });
    if (typeof body.text !== "string" || body.text.trim().length === 0) {
      return NextResponse.json({ error: "確認済みのメモを入力してください。" }, { status: 400 });
    }
    if (body.humanReviewed !== true) {
      return NextResponse.json({ error: "作業者によるマスキング後の目視確認が必要です。" }, { status: 400 });
    }
    if (body.text.length > 20_000) {
      return NextResponse.json({ error: "メモは20,000文字以内で入力してください。" }, { status: 413 });
    }

    const finalMasking = await maskBeforeGeneration(body.text, registeredNames);
    const protectedText = finalMasking.maskedText;
    const apiKey = process.env.VERTEX_AI_API_KEY;
    if (!apiKey) {
      if (process.env.DLP_KMS_WRAPPED_KEY_B64 && process.env.DLP_KMS_KEY_NAME) {
        return NextResponse.json({ error: "Sensitive Data Protectionは設定済みですが、Vertex AI用APIキーがありません。" }, { status: 503 });
      }
      return NextResponse.json(
        { ...makeDemoReports(protectedText), mode: "demo", sourceText: protectedText, demoReplacements: finalMasking.demoReplacements } satisfies ReportDrafts,
        { headers: { "Cache-Control": "no-store, private" } },
      );
    }
    if (!process.env.DLP_KMS_WRAPPED_KEY_B64 || !process.env.DLP_KMS_KEY_NAME) {
      return NextResponse.json(
        { error: "Vertex AIへ送信するには、Sensitive Data ProtectionのCloud KMS鍵設定が必要です。" },
        { status: 503 },
      );
    }
    if (!process.env.GOOGLE_CLOUD_PROJECT) {
      return NextResponse.json({ error: "Google CloudプロジェクトIDが設定されていません。" }, { status: 503 });
    }

    const ai = new GoogleGenAI({
      vertexai: true,
      apiKey,
      project: process.env.GOOGLE_CLOUD_PROJECT,
      location: process.env.GOOGLE_CLOUD_LOCATION || "asia-northeast1",
    });
    const protectedSurrogates = protectSurrogateTokensForModel(protectedText);
    const prompt = `あなたは訪問看護の記録草案を整える補助者です。以下のマスキング済み作業者メモだけを根拠に、訪問看護記録書 I と II の2つの草案を作ってください。

守ること:
- メモにない住所、年齢、病名、介護度、関係者、観察、評価、予定を作らない。
- 不足情報は「未記載」と記す。
- [[DLP_TOKEN_0001]]形式の識別子は、内容を変えず必要な欄へそのまま記載する。形式を変えたり、新しい識別子を作ったりしない。
- 識別子は後でサーバー側が元のマスキングトークンに戻す。個人情報を推測で復元しない。
- 診断や治療方針を新しく判断しない。
- recordIは利用者基本情報、病状・療養状況、家族・支援体制、ADL、サービス利用を整理する。
- recordIIは当日の訪問日時、バイタル、本人の訴え、観察、実施内容、評価、今後の計画、連携、次回予定を整理する。
- 日本語で、簡潔な記録文にする。
- JSON以外の文章は出力しない。形式は{"recordI":"...","recordII":"..."}。

マスキング済み作業者メモ:
${protectedSurrogates.modelText}`;
    const response = await ai.models.generateContent({
      model: process.env.VERTEX_AI_MODEL || "gemini-3.8-flash",
      contents: prompt,
      config: { responseMimeType: "application/json", maxOutputTokens: 8192 },
    });
    if (response.candidates?.some((candidate) => candidate.finishReason === "MAX_TOKENS")) {
      return NextResponse.json(
        { error: "Vertex AIの出力上限に達し、2種類の記録書を完成できませんでした。メモを短くして、もう一度生成してください。" },
        { status: 502, headers: { "Cache-Control": "no-store, private" } },
      );
    }
    const raw = response.text?.trim();
    if (!raw) throw new Error("Empty model response");
    const parsed = JSON.parse(raw) as { recordI?: unknown; recordII?: unknown };
    if (typeof parsed.recordI !== "string" || typeof parsed.recordII !== "string") {
      throw new Error("Invalid model response");
    }
    const recordI = protectedSurrogates.restore(parsed.recordI);
    const recordII = protectedSurrogates.restore(parsed.recordII);
    return NextResponse.json(
      { recordI, recordII, mode: "vertex-ai", sourceText: protectedText } satisfies ReportDrafts,
      { headers: { "Cache-Control": "no-store, private" } },
    );
  } catch (error) {
    if (error instanceof DlpRequestError) {
      return NextResponse.json(
        { error: `Vertex AI送信前のSensitive Data Protection再検査に失敗しました（${error.httpStatus} / ${error.reason}）。DLP設定とCloud KMS権限を確認してください。` },
        { status: 502, headers: { "Cache-Control": "no-store, private" } },
      );
    }
    if (error instanceof Error && (error.message.startsWith("DLP_") || error.message.startsWith("DLP location"))) {
      return NextResponse.json(
        { error: "Vertex AI送信前のDLP設定を確認できません。Cloud KMS鍵名、ラップ済み鍵、DLPロケーションを確認してください。" },
        { status: 503, headers: { "Cache-Control": "no-store, private" } },
      );
    }
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "AIの返答を記録書の形式に整えられませんでした。もう一度生成してください。" }, { status: 502 });
    }
    return NextResponse.json(
      { error: "報告書草案を作成できませんでした。設定と接続を確認して、もう一度お試しください。" },
      { status: 502, headers: { "Cache-Control": "no-store, private" } },
    );
  }
}
