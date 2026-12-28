"use client";

import { useEffect, useMemo, useState } from "react";
import { sampleMemo, type DeidentifyResult, type ReportDrafts } from "@/lib/sample";
import { RegisteredNamesMenu } from "@/components/registered-names-menu";
import { LogoutButton } from "@/components/logout-button";
import { SiteFooterLinks } from "@/components/site-footer-links";
import { readRegisteredNamesFromBrowser } from "@/lib/registered-names";

const steps = [
  { number: 1, label: "メモを入力", short: "入力" },
  { number: 2, label: "個人情報をトークン化", short: "Sensitive Data Protection" },
  { number: 3, label: "文章を目視確認", short: "Vertex AIへ送る前" },
  { number: 4, label: "2種類の記録書を作成", short: "Vertex AI" },
  { number: 5, label: "個人情報を復元", short: "Sensitive Data Protection" },
];

const stepCopy: Record<number, { eyebrow: string; title: string; description: string }> = {
  1: {
    eyebrow: "入力 / ブラウザー",
    title: "訪問後のメモを入力",
    description: "文章や箇条書きのメモを、記録書 I・II の草案へ整理します。",
  },
  2: {
    eyebrow: "Sensitive Data Protection",
    title: "Sensitive Data Protectionで個人情報をトークン化",
    description: "暗号化した置換トークンに変換します。鍵を使えば、後で元の値へ戻せます。",
  },
  3: {
    eyebrow: "作業者による確認 / Vertex AI送信前",
    title: "マスキング後の文章を人の目で確認",
    description: "個人情報の置換漏れや内容を確認します。送信時は復元用トークンを一時識別子に置き換え、Vertex AIの応答後にサーバーで元へ戻します。",
  },
  4: {
    eyebrow: "Vertex AI / 生成結果",
    title: "Vertex AIで2種類の記録書を作成",
    description: "Vertex AIは個人情報を含まないトークン付き草案を作成します。内容を確認・編集してから復元へ進みます。",
  },
  5: {
    eyebrow: "Sensitive Data Protection / 復元結果",
    title: "Sensitive Data Protectionで個人情報を復元",
    description: "確認・承認された草案のトークンを元の値に戻し、記録書 I・II の完成版を作成します。",
  },
};

type ApiError = { error?: string };
type ApiStatus = { dlpConfigured: boolean; vertexConfigured: boolean };
type ReviewSelection = { start: number; end: number };
type ReviewSegment = { displayStart: number; displayEnd: number; sourceStart: number; sourceEnd: number; token: boolean };
function makeHumanReviewText(sourceText: string): { text: string; segments: ReviewSegment[] } {
  const tokenPattern = /[A-Z][A-Z0-9_]*_TOKEN\(\d+\):[A-Za-z0-9+/=]+?(?=[A-Z][A-Z0-9_]*_TOKEN\(\d+\):|[^A-Za-z0-9+/=]|$)|\[DEMO_[A-Z0-9_]+_\d+\]/g;
  const segments: ReviewSegment[] = [];
  let text = "";
  let sourceCursor = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenPattern.exec(sourceText)) !== null) {
    const tokenStart = match.index;
    if (tokenStart > sourceCursor) {
      const plain = sourceText.slice(sourceCursor, tokenStart);
      const displayStart = text.length;
      text += plain;
      segments.push({ displayStart, displayEnd: text.length, sourceStart: sourceCursor, sourceEnd: tokenStart, token: false });
    }
    const displayStart = text.length;
    text += "●●●";
    segments.push({ displayStart, displayEnd: text.length, sourceStart: tokenStart, sourceEnd: tokenStart + match[0].length, token: true });
    sourceCursor = tokenStart + match[0].length;
  }
  if (sourceCursor < sourceText.length) {
    const displayStart = text.length;
    text += sourceText.slice(sourceCursor);
    segments.push({ displayStart, displayEnd: text.length, sourceStart: sourceCursor, sourceEnd: sourceText.length, token: false });
  }
  return { text, segments };
}

function mapHumanReviewSelection(display: { text: string; segments: ReviewSegment[] }, selection: ReviewSelection): ReviewSelection | null {
  if (selection.start < 0 || selection.end <= selection.start || selection.end > display.text.length) return null;
  const affected = display.segments.filter((segment) => selection.start < segment.displayEnd && selection.end > segment.displayStart);
  if (affected.length === 0 || affected.some((segment) => segment.token)) return null;
  const first = affected[0];
  const last = affected[affected.length - 1];
  return {
    start: first.sourceStart + Math.max(0, selection.start - first.displayStart),
    end: last.sourceStart + Math.min(last.displayEnd - last.displayStart, selection.end - last.displayStart),
  };
}

const reviewInfoTypes = [
  { name: "PERSON_NAME", label: "氏名", guidance: "氏名として選択範囲だけを再マスキングします。ふりがなや呼び名も対象として選べます。" },
  { name: "STREET_ADDRESS", label: "住所・場所", guidance: "住所や、住所を特定できる書き方として選択範囲だけを再マスキングします。" },
  { name: "PHONE_NUMBER", label: "電話番号", guidance: "数字以外の表記や口頭で聞いた番号も、選択範囲をそのまま再マスキングします。" },
  { name: "DATE_OF_BIRTH", label: "生年月日・日付", guidance: "生年月日や個人を特定しうる日付として選択範囲を再マスキングします。" },
  { name: "EMAIL_ADDRESS", label: "メールアドレス", guidance: "選択範囲をメールアドレスとして再マスキングします。" },
  { name: "ORGANIZATION_NAME", label: "勤務先・施設名", guidance: "病院、施設、勤務先などの名称として再マスキングします。" },
  { name: "JAPAN_BANK_ACCOUNT", label: "銀行口座番号", guidance: "選択範囲を日本の銀行口座番号として再マスキングします。" },
  { name: "JAPAN_INDIVIDUAL_NUMBER", label: "マイナンバー", guidance: "選択範囲をマイナンバーとして再マスキングします。" },
  { name: "CREDIT_CARD_NUMBER", label: "クレジットカード番号", guidance: "選択範囲をクレジットカード番号として再マスキングします。" },
  { name: "OTHER", label: "その他", guidance: "分類できない情報は、DLPでの再マスキングではなく削除して「未記載」にしてください。" },
];

async function readError(response: Response, fallback: string): Promise<string> {
  try {
    const data = (await response.json()) as ApiError;
    return data.error || fallback;
  } catch {
    return fallback;
  }
}

export default function Home() {
  const [step, setStep] = useState(1);
  const [memo, setMemo] = useState(sampleMemo);
  const [masking, setMasking] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [maskError, setMaskError] = useState("");
  const [generateError, setGenerateError] = useState("");
  const [maskResult, setMaskResult] = useState<DeidentifyResult | null>(null);
  const [drafts, setDrafts] = useState<ReportDrafts | null>(null);
  const [finalDrafts, setFinalDrafts] = useState<ReportDrafts | null>(null);
  const [restoreApproved, setRestoreApproved] = useState(false);
  const [restoreError, setRestoreError] = useState("");
  const [activeDocument, setActiveDocument] = useState<"recordI" | "recordII">("recordI");
  const [copied, setCopied] = useState(false);
  const [apiStatus, setApiStatus] = useState<ApiStatus>({ dlpConfigured: false, vertexConfigured: false });
  const [humanReviewed, setHumanReviewed] = useState(false);
  const [reviewSelection, setReviewSelection] = useState<ReviewSelection | null>(null);
  const [reviewInfoType, setReviewInfoType] = useState("PERSON_NAME");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [removedCount, setRemovedCount] = useState(0);

  useEffect(() => {
    let active = true;
    fetch("/api/status", { cache: "no-store" })
      .then((response) => response.json() as Promise<ApiStatus>)
      .then((status) => { if (active) setApiStatus(status); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  const copyText = useMemo(() => {
    const documents = step === 5 ? finalDrafts : drafts;
    if (!documents) return "";
    return `${documents.recordI}\n\n${"—".repeat(24)}\n\n${documents.recordII}`;
  }, [drafts, finalDrafts, step]);

  async function processMasking() {
    const currentRegisteredNames = readRegisteredNamesFromBrowser();
    setMasking(true);
    setMaskError("");
    setDrafts(null);
    setFinalDrafts(null);
    setRestoreApproved(false);
    setRestoreError("");
    setHumanReviewed(false);
    try {
      const response = await fetch("/api/deidentify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: memo, registeredNames: currentRegisteredNames }),
      });
      if (!response.ok) throw new Error(await readError(response, "マスキングに失敗しました。"));
      const result = (await response.json()) as DeidentifyResult;
      setMaskResult(result);
      setStep(2);
    } catch (error) {
      setMaskError(error instanceof Error ? error.message : "マスキングに失敗しました。");
    } finally {
      setMasking(false);
    }
  }

  async function restorePersonalInformation() {
    if (!drafts || !restoreApproved) return;
    setRestoring(true);
    setRestoreError("");
    try {
      const response = await fetch("/api/reidentify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recordI: drafts.recordI, recordII: drafts.recordII, mode: drafts.mode, approved: true,
          demoReplacements: maskResult?.demoReplacements,
          sourceText: maskResult?.maskedText,
        }),
      });
      if (!response.ok) throw new Error(await readError(response, "個人情報を復元できませんでした。"));
      setFinalDrafts(await response.json() as ReportDrafts);
      setStep(5);
    } catch (error) {
      setRestoreError(error instanceof Error ? error.message : "個人情報を復元できませんでした。");
    } finally { setRestoring(false); }
  }

  async function generate() {
    if (!maskResult || !humanReviewed || reviewSelection) return;
    const currentRegisteredNames = readRegisteredNamesFromBrowser();
    setGenerating(true);
    setGenerateError("");
    try {
      const response = await fetch("/api/generate-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: maskResult.maskedText, humanReviewed: true, registeredNames: currentRegisteredNames }),
      });
      if (!response.ok) throw new Error(await readError(response, "草案を作成できませんでした。"));
      const result = (await response.json()) as ReportDrafts;
      if (result.sourceText) {
        setMaskResult((current) => current ? {
          ...current,
          maskedText: result.sourceText as string,
          demoReplacements: result.demoReplacements?.length
            ? [...(current.demoReplacements ?? []), ...result.demoReplacements]
            : current.demoReplacements,
        } : current);
      }
      setDrafts(result);
      setActiveDocument("recordI");
      setStep(4);
    } catch (error) {
      setGenerateError(error instanceof Error ? error.message : "草案を作成できませんでした。");
    } finally {
      setGenerating(false);
    }
  }

  async function remaskSelected() {
    if (!maskResult || !reviewSelection || !sourceReviewSelection || reviewInfoType === "OTHER") return;
    setReviewBusy(true);
    setReviewError("");
    setHumanReviewed(false);
    try {
      const response = await fetch("/api/remask-selection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: maskResult.maskedText, ...sourceReviewSelection, infoType: reviewInfoType }),
      });
      if (!response.ok) throw new Error(await readError(response, "選択箇所を再マスキングできませんでした。"));
      const result = await response.json() as { maskedText: string; infoType: string; mode: "demo" | "google-cloud"; demoReplacement?: { token: string; value: string } };
      const findings = [...maskResult.findings];
      const existing = findings.find((finding) => finding.infoType === result.infoType);
      if (existing) existing.count += 1;
      else findings.push({ infoType: result.infoType, count: 1, likelihood: result.mode === "demo" ? "DEMO" : "VERY_LIKELY" });
      setMaskResult({
        ...maskResult,
        maskedText: result.maskedText,
        findings,
        demoReplacements: result.demoReplacement ? [...(maskResult.demoReplacements ?? []), result.demoReplacement] : maskResult.demoReplacements,
      });
      setReviewSelection(null);
      setDrafts(null);
      setFinalDrafts(null);
    } catch (error) {
      setReviewError(error instanceof Error ? error.message : "選択箇所を再マスキングできませんでした。");
    } finally {
      setReviewBusy(false);
    }
  }

  function removeSelected() {
    if (!maskResult || !reviewSelection || !sourceReviewSelection) return;
    const { start, end } = sourceReviewSelection;
    setMaskResult({ ...maskResult, maskedText: `${maskResult.maskedText.slice(0, start)}（未記載）${maskResult.maskedText.slice(end)}` });
    setRemovedCount((count) => count + 1);
    setReviewSelection(null);
    setReviewError("");
    setHumanReviewed(false);
    setDrafts(null);
    setFinalDrafts(null);
  }

  function updateDraft(value: string) {
    if (step === 5) {
      if (!finalDrafts) return;
      setFinalDrafts({ ...finalDrafts, [activeDocument]: value });
      return;
    }
    if (!drafts) return;
    setDrafts({ ...drafts, [activeDocument]: value });
  }

  async function copyDrafts() {
    if (!drafts) return;
    await navigator.clipboard.writeText(copyText);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  function downloadDrafts() {
    if (!drafts) return;
    const blob = new Blob([copyText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = step === 5 ? "訪問看護記録書_完成版.txt" : "訪問看護記録書_草案.txt";
    link.click();
    URL.revokeObjectURL(url);
  }

  function restart() {
    setStep(1);
    setMemo(sampleMemo);
    setMaskResult(null);
    setDrafts(null);
    setFinalDrafts(null);
    setRestoreApproved(false);
    setHumanReviewed(false);
    setMaskError("");
    setGenerateError("");
    setRestoreError("");
    setReviewSelection(null);
    setReviewError("");
    setRemovedCount(0);
  }

  const copy = step === 4 && drafts?.mode === "demo"
    ? { ...stepCopy[4], eyebrow: "デモ処理 / 生成結果", description: "API未設定のためデモ草案を表示しています。実際のVertex AI生成結果ではありません。" }
    : step === 5 && finalDrafts?.mode === "demo"
      ? { ...stepCopy[5], eyebrow: "デモ処理 / 復元結果", description: "ローカルのデモ置換表で復元した表示です。Sensitive Data Protectionの実処理ではありません。" }
    : stepCopy[step];
  const visibleDrafts = step === 5 ? finalDrafts : drafts;
  const currentDraft = visibleDrafts?.[activeDocument] ?? "";
  const humanDraftText = useMemo(() => makeHumanReviewText(currentDraft), [currentDraft]);
  const humanReviewText = useMemo(() => makeHumanReviewText(maskResult?.maskedText ?? ""), [maskResult?.maskedText]);
  const sourceReviewSelection = reviewSelection ? mapHumanReviewSelection(humanReviewText, reviewSelection) : null;
  return (
    <main className="page-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="訪問看護記録 下書き支援 ホーム">
          <span className="brand-mark" aria-hidden="true"><span /></span>
          <span className="brand-text"><strong>訪問看護</strong><small>記録の下書き支援</small></span>
        </a>
        <div className="topbar-meta">
          <RegisteredNamesMenu />
          <a className="chat-demo-link" href="/file-mask">ファイルをマスキング <span aria-hidden="true">↗</span></a>
          <a className="chat-demo-link" href="/chat">Vertex AIチャット <span aria-hidden="true">↗</span></a>
          <span className="privacy-chip"><span className="privacy-dot" />架空データの検証用</span>
          <span className="version-note">TEXT → MASK → DRAFT</span>
          <LogoutButton />
        </div>
      </header>

      <section className="intro" id="top">
        <div className="intro-copy">
          <p className="overline">FIELD NOTE / VISIT NURSING</p>
          <h1>個人情報をAIで</h1>
          <p className="intro-lede">作業者メモをマスキングし、訪問看護記録書 I・II の草案に整理する検証用サンプルです。</p>
        </div>
        <div className="intro-stamp" aria-label="5段階の作業">
          <div className="stamp-ring"><span>5</span><small>STEPS</small></div>
          <div className="stamp-caption">入力から<br />復元まで</div>
        </div>
      </section>

      <section className="privacy-flow" aria-labelledby="privacy-flow-title">
        <div className="privacy-flow-heading">
          <div>
            <p className="privacy-flow-kicker">HOW YOUR TEXT IS HANDLED</p>
            <h2 id="privacy-flow-title">データの流れ</h2>
            <p>原文はDLPでトークン化してからVertex AIへ。人が確認・承認した後に、必要な情報を復元します。</p>
          </div>
          <a href="https://docs.cloud.google.com/sensitive-data-protection/docs/data-security" target="_blank" rel="noreferrer noopener">
            Google Cloud 公式のデータ保護説明 <span aria-hidden="true">↗</span>
          </a>
        </div>
        <img
          className="privacy-flow-illustration"
          src="/privacy-flow-illustration.png"
          alt="作業者メモをSensitive Data Protectionで保護し、Vertex AIで記録書を作成。人の確認後に完成する流れ"
        />
        <ol className="privacy-flow-steps">
          <li><span>01</span><strong>作業者メモ</strong><small>個人情報を含む原文</small></li>
          <li><span>02</span><strong>Sensitive Data Protection</strong><small>個人情報を検出してトークンに置換（マーキング）</small></li>
          <li><span>03</span><strong>Vertex AI</strong><small>置換後の文章で記録書を作成</small></li>
          <li><span>04</span><strong>人が確認・承認</strong><small>承認後にトークンを復元</small></li>
        </ol>
        <div className="privacy-flow-notes">
          <p><strong>保存について</strong> DLP側で本文が保存・キャッシュされないため、保存リスクを抑えられる仕組みです。Googleはcontent APIの設定と本文をメモリー上で同期処理すると説明しています。</p>
          <p><strong>確認しておきたい点</strong> 原文はDLPへ送信されます。Vertex AIには個人情報を置き換えた文章を送りますが、病状や生活状況などは残ることがあります。この説明はDLP APIについてです。Vercelなどアプリ運用環境のログ設定は別途確認が必要です。マスキング結果を目で確認してから進めてください。</p>
        </div>
      </section>

      <div className="workspace">
        <nav className="step-rail" aria-label="作業の進行状況">
          <p className="rail-heading">作業の流れ</p>
          <ol>
            {steps.map((item) => {
              const state = item.number === step ? "current" : item.number < step ? "done" : "upcoming";
              const available = item.number < step || item.number === 1 || (item.number === 2 && !!maskResult) || (item.number === 3 && !!maskResult) || (item.number === 4 && !!drafts) || (item.number === 5 && !!finalDrafts);
              return (
                <li key={item.number} className={`rail-step ${state}`}>
                  <button
                    type="button"
                    onClick={() => available && setStep(item.number)}
                    disabled={!available}
                    aria-current={item.number === step ? "step" : undefined}
                  >
                    <span className="step-node">{item.number < step ? "✓" : `0${item.number}`}</span>
                    <span className="step-label"><strong>{item.label}</strong><small>{item.short}</small></span>
                    {item.number === step && <span className="step-pointer" aria-hidden="true">現在</span>}
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="rail-note">
            <span className="rail-note-icon" aria-hidden="true">i</span>
            <p>入力データはこの画面を閉じると消えます。</p>
          </div>
        </nav>

        <section className="work-card" aria-labelledby="stage-title">
          <div className="card-heading">
            <div>
              <p className="card-eyebrow"><span>{copy.eyebrow}</span><span className="eyebrow-line" /></p>
              <h2 id="stage-title">{copy.title}</h2>
              <p className="stage-description">{copy.description}</p>
            </div>
            <span className="stage-count">{String(step).padStart(2, "0")} <i>/ 05</i></span>
          </div>

          {step === 1 && (
            <div className="stage-content">
              <div className="notice notice-demo">
                <span className="notice-symbol" aria-hidden="true">!</span>
                <p><strong>すべて架空の検証用データです。</strong>メモには、DLPで拾いにくい表記の個人情報を数か所残しています。実在する患者・家族・職員の情報は入力しないでください。</p>
              </div>
              <div className="field-heading">
                <label htmlFor="memo">作業者メモ</label>
                <span>{memo.length.toLocaleString("ja-JP")} / 20,000文字</span>
              </div>
              <textarea
                id="memo"
                className="memo-input"
                value={memo}
                onChange={(event) => {
                  setMemo(event.target.value);
                  setMaskResult(null);
                  setDrafts(null);
                  setFinalDrafts(null);
                }}
                maxLength={20_000}
                spellCheck={false}
              />
              <div className="field-footnote"><span className="tiny-lock" aria-hidden="true">⌑</span>画像・PDFは使わず、テキストメモだけを処理します。</div>
              {maskError && <p className="error-message" role="alert">{maskError}</p>}
              <div className="action-row">
                <span className="action-hint">次の画面で変換結果を確認できます</span>
                <button className="button button-primary" type="button" onClick={processMasking} disabled={masking || !memo.trim()}>
                  {masking
                    ? <><span className="spinner" />{apiStatus.dlpConfigured ? "Sensitive Data Protectionで検査・置換中" : "デモルールで検査・置換中"}</>
                    : <>{apiStatus.dlpConfigured ? "Sensitive Data Protectionで検査する" : "デモルールでマスキングを確認"} <span aria-hidden="true">→</span></>}
                </button>
              </div>
            </div>
          )}

          {step === 2 && maskResult && (
            <div className="stage-content">
              <div className={`connection-bar ${maskResult.mode}`}>
                <span className="connection-indicator" />
                <span>{maskResult.mode === "google-cloud" ? "Sensitive Data Protection で変換" : "ローカルのデモルールで変換"}</span>
                <strong>{maskResult.mode === "google-cloud" ? "API接続" : "API未設定"}</strong>
              </div>
              <div className="finding-summary">
                <div><span className="summary-label">検出の種類</span><strong>{maskResult.findings.length}</strong><small>種類</small></div>
                <div><span className="summary-label">検出件数</span><strong>{maskResult.findings.reduce((sum, finding) => sum + finding.count, 0)}</strong><small>件</small></div>
                <div className="finding-chips">
                  {maskResult.findings.length ? maskResult.findings.map((finding) => (
                    <span className="finding-chip" key={finding.infoType}>{finding.infoType}<b>{finding.count}</b></span>
                  )) : <span className="no-findings">検出はありません。置換漏れがないか文章を確認してください。</span>}
                </div>
              </div>
              <div className="compare-grid">
                <div className="compare-pane original-pane">
                  <div className="pane-heading"><span className="pane-dot original-dot" />入力メモ <small>原文</small></div>
                  <pre>{memo}</pre>
                </div>
                <div className="compare-pane masked-pane">
                  <div className="pane-heading"><span className="pane-dot masked-dot" />変換後 <small>AI送信前</small></div>
                  <pre>{maskResult.maskedText}</pre>
                </div>
              </div>
              <div className="notice notice-caution">
                <span className="notice-symbol" aria-hidden="true">!</span>
                <p>日本語の氏名・住所などは検出されない場合があります。次の画面で置換漏れを確認してください。</p>
              </div>
              <div className="action-row">
                <button className="button button-quiet" type="button" onClick={() => setStep(1)}>← メモを修正</button>
                <button className="button button-primary" type="button" onClick={() => { setHumanReviewed(false); setStep(3); }}>目視確認へ進む <span aria-hidden="true">→</span></button>
              </div>
            </div>
          )}

          {step === 3 && maskResult && (
            <div className="stage-content">
              <div className="handoff-banner">
                <div className="handoff-icon" aria-hidden="true">⇢</div>
                <div><strong>次に使う機能：Vertex AI（生成AI）</strong><p>この画面ではまだ送信しません。生成を始める直前にも、サーバー側で個人情報を再検査します。</p></div>
              </div>
              <div className="field-heading"><label htmlFor="masked-text">マスキング済みの文章</label><span>DLPトークン表示・AI送信時は一時識別子に変換</span></div>
              <textarea
                id="masked-text"
                className="memo-input send-input"
                value={maskResult.maskedText}
                readOnly
                spellCheck={false}
              />
              <div className="field-heading human-review-field-heading"><label htmlFor="human-review-text">人の目で確認する文章</label><span>トークンは「●●●」と表示</span></div>
              <textarea
                id="human-review-text"
                className="memo-input send-input human-review-input"
                value={humanReviewText.text}
                readOnly
                onSelect={(event) => {
                  const start = event.currentTarget.selectionStart;
                  const end = event.currentTarget.selectionEnd;
                  setReviewSelection(end > start ? { start, end } : null);
                  if (end > start) setHumanReviewed(false);
                  setReviewError("");
                }}
                spellCheck={false}
              />
              <section className="residual-review" aria-label="残った個人情報の対応">
                <div className="residual-review-heading">
                  <strong>個人情報の置換漏れを見つけた場合</strong>
                  <span>文章内の該当箇所を選択してください</span>
                </div>
                {reviewSelection ? (
                  <>
                    <div className="selected-sensitive-value">
                      <span>選択中の箇所</span>
                      <code>{sourceReviewSelection ? humanReviewText.text.slice(reviewSelection.start, reviewSelection.end) : "●●●（すでにマスキング済み）"}</code>
                    </div>
                    <label className="residual-type-label" htmlFor="residual-info-type">個人情報の種類</label>
                    <select id="residual-info-type" value={reviewInfoType} onChange={(event) => setReviewInfoType(event.target.value)}>
                      {reviewInfoTypes.map((item) => <option key={item.name} value={item.name}>{item.label}</option>)}
                    </select>
                    <p className="residual-guidance">{reviewInfoTypes.find((item) => item.name === reviewInfoType)?.guidance}</p>
                    <div className="residual-actions">
                      <button className="button button-secondary" type="button" onClick={remaskSelected} disabled={reviewBusy || !sourceReviewSelection || reviewInfoType === "OTHER"}>
                        {reviewBusy ? <><span className="spinner" />Sensitive Data Protectionで再マスキング中</> : "選択箇所を再マスキング"}
                      </button>
                      <button className="button button-quiet" type="button" onClick={removeSelected} disabled={reviewBusy || !sourceReviewSelection}>削除して「未記載」にする</button>
                    </div>
                    {!sourceReviewSelection && <p className="residual-guidance" role="status">「●●●」はすでにマスキング済みです。個人情報の残りだけを選択してください。</p>}
                  </>
                ) : (
                  <p className="residual-guidance">見つけた文字列だけを選択すると、種類を指定して再マスキングできます。選択した文字列を削除する場合は「未記載」となり、完成後も復元されません。</p>
                )}
                {removedCount > 0 && <p className="residual-removed">{removedCount}か所を「未記載」にしました。削除した情報は完成書類に復元されません。</p>}
                {reviewError && <p className="error-message" role="alert">{reviewError}</p>}
              </section>
              <div className="send-target">
                <span>生成する資料</span>
                <strong>訪問看護記録書 I</strong><b>+</b><strong>訪問看護記録書 II</strong>
              </div>
              <label className="review-check">
                <input type="checkbox" checked={humanReviewed} disabled={!!reviewSelection || reviewBusy} onChange={(event) => setHumanReviewed(event.target.checked)} />
                <span><strong>作業者として目視確認しました</strong><small>{reviewSelection ? "選択中の箇所を再マスキングするか、削除してから確認してください。" : "氏名・住所などの置換漏れがないか確認しました。削除した情報は復元されません。"}</small></span>
              </label>
              <div className="notice notice-caution">
                <span className="notice-symbol" aria-hidden="true">!</span>
                <p>マスキング後の文章を再確認してください。入力にない情報は補わず、未記載の欄は「未記載」とする指示で生成します。</p>
              </div>
              {generateError && <p className="error-message" role="alert">{generateError}</p>}
              <div className="action-row">
                <button className="button button-quiet" type="button" onClick={() => setStep(2)}>← 比較に戻る</button>
                <button className="button button-primary" type="button" onClick={generate} disabled={generating || !humanReviewed || !!reviewSelection || !maskResult.maskedText.trim()}>
                  {generating
                    ? <><span className="spinner" />{apiStatus.dlpConfigured && apiStatus.vertexConfigured ? "Vertex AIで記録書を生成中" : "デモ草案を作成中"}</>
                    : <>{apiStatus.dlpConfigured && apiStatus.vertexConfigured ? "確認してVertex AIで作成" : apiStatus.vertexConfigured ? "DLPキー設定後にVertex AIで作成" : "確認してデモ草案を作成"} <span aria-hidden="true">→</span></>}
                </button>
              </div>
            </div>
          )}

          {((step === 4 && drafts) || (step === 5 && finalDrafts)) && visibleDrafts && (
            <div className="stage-content">
              <div className={`connection-bar ${step === 5 ? (finalDrafts?.mode === "google-cloud" ? "google-cloud" : "demo") : (drafts?.mode === "vertex-ai" ? "google-cloud" : "demo")}`}>
                <span className="connection-indicator" />
                <span>{step === 5 ? (finalDrafts?.mode === "google-cloud" ? "Sensitive Data Protectionで復元" : "デモ置換表で復元") : (drafts?.mode === "vertex-ai" ? "Vertex AI の生成結果" : "ローカルのデモ草案")}</span>
                <strong>{step === 5 ? (finalDrafts?.mode === "google-cloud" ? "Sensitive Data Protection" : "デモ") : (drafts?.mode === "vertex-ai" ? "Vertex AI" : "API未設定")}</strong>
              </div>
              <div className="document-tabs" role="tablist" aria-label="生成した記録書">
                <button type="button" role="tab" aria-selected={activeDocument === "recordI"} onClick={() => setActiveDocument("recordI")}>
                  <span className="tab-index">I</span><span>訪問看護記録書 I<small>基本情報・療養状況</small></span>
                </button>
                <button type="button" role="tab" aria-selected={activeDocument === "recordII"} onClick={() => setActiveDocument("recordII")}>
                  <span className="tab-index">II</span><span>訪問看護記録書 II<small>訪問内容・評価・計画</small></span>
                </button>
              </div>
              <div className="draft-wrap">
                <div className="draft-heading"><span>{step === 5 ? "完成版" : "草案"} <i>{step === 5 ? "PERSONAL DATA RESTORED" : "EDITABLE"}</i></span><span>内容を確認してからご利用ください</span></div>
                <textarea
                  aria-label={activeDocument === "recordI" ? `訪問看護記録書 I ${step === 5 ? "完成版" : "草案"}` : `訪問看護記録書 II ${step === 5 ? "完成版" : "草案"}`}
                  className="draft-editor"
                  value={currentDraft}
                  onChange={(event) => updateDraft(event.target.value)}
                />
              </div>
              {step === 4 && <div className="draft-human-review">
                <div className="draft-review-heading">
                  <label htmlFor="human-draft-review">人の目で確認する表示</label>
                  <span>トークンは「●●●」で表示 · 確認専用</span>
                </div>
                <textarea
                  id="human-draft-review"
                  aria-label={activeDocument === "recordI" ? "訪問看護記録書 I 人の目で確認する表示" : "訪問看護記録書 II 人の目で確認する表示"}
                  className="draft-editor human-review-input draft-human-review-input"
                  value={humanDraftText.text}
                  readOnly
                  spellCheck={false}
                />
              </div>}
              {step === 4 && <>
                <div className="notice notice-demo">
                  <span className="notice-symbol" aria-hidden="true">i</span>
                  <p>AIが作成した草案です。トークンが保たれているか、記録内容に誤りがないか確認してください。</p>
                </div>
                <label className="review-check">
                  <input type="checkbox" checked={restoreApproved} onChange={(event) => setRestoreApproved(event.target.checked)} />
                  <span><strong>個人情報を含む完成版の作成を承認します</strong><small>次へ進むと、Sensitive Data Protectionで記録書 I・II のトークンを元の値へ復元します。完成版には個人情報が含まれます。</small></span>
                </label>
                {restoreError && <p className="error-message" role="alert">{restoreError}</p>}
              </>}
              {step === 5 && <div className="notice notice-caution">
                <span className="notice-symbol" aria-hidden="true">!</span>
                <p>完成版には個人情報が含まれます。保存先と共有先を確認し、組織の手順に従って取り扱ってください。</p>
              </div>}
              <div className="action-row result-actions">
                <button className="button button-quiet" type="button" onClick={restart}>最初からやり直す</button>
                <div className="button-group">
                  <button className="button button-secondary" type="button" onClick={copyDrafts}>{copied ? "コピーしました" : "2種類をコピー"}</button>
                  {step === 4
                    ? <button className="button button-primary" type="button" onClick={restorePersonalInformation} disabled={!restoreApproved || restoring}>{restoring ? <><span className="spinner" />復元中</> : <>個人情報を復元して完成版を作成 <span aria-hidden="true">→</span></>}</button>
                    : <button className="button button-primary" type="button" onClick={downloadDrafts}>完成版をテキスト保存 <span aria-hidden="true">↓</span></button>}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      <footer className="page-footer">
        <div><span className="footer-rule" /><span>TEST WORKFLOW · NO FILE UPLOAD</span></div>
        <p>生成結果は草案です。実在の個人情報を使わず、すべての内容を確認してください。</p>
        <SiteFooterLinks />
      </footer>
    </main>
  );
}
