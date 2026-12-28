"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { RegisteredNamesMenu } from "@/components/registered-names-menu";
import { LogoutButton } from "@/components/logout-button";
import { SiteFooterLinks } from "@/components/site-footer-links";
import { readRegisteredNamesFromBrowser } from "@/lib/registered-names";

type Finding = { infoType: string; count: number; likelihood?: string };
type ApiError = { error?: string };
type SelectionMenuState = { x: number; y: number; start: number; end: number };

const allowedExtensions = [".txt", ".md", ".docx", ".xlsx", ".xls"];

export default function FileMaskPage({ standalone = false }: { standalone?: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const resultTextRef = useRef<HTMLTextAreaElement>(null);
  const selectionMenuRef = useRef<HTMLDivElement>(null);
  const [activeMode, setActiveMode] = useState<"file" | "text">("text");
  const [sourceText, setSourceText] = useState("");
  const [maskedText, setMaskedText] = useState("");
  const [textBusy, setTextBusy] = useState(false);
  const [textError, setTextError] = useState("");
  const [textFindings, setTextFindings] = useState<Finding[] | null>(null);
  const [copied, setCopied] = useState(false);
  const [selectionMaskBusy, setSelectionMaskBusy] = useState(false);
  const [selectionMaskMessage, setSelectionMaskMessage] = useState("");
  const [selectionMenu, setSelectionMenu] = useState<SelectionMenuState | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [maskedFiles, setMaskedFiles] = useState<Array<{ blob: Blob; fileName: string; findings: Finding[] }>>([]);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!selectionMenu) return;
    const closeOutside = (event: PointerEvent) => {
      if (!selectionMenuRef.current?.contains(event.target as Node)) setSelectionMenu(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectionMenu(null);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [selectionMenu]);

  function updateSourceText(value: string) {
    setSourceText(value);
    setMaskedText("");
    setTextFindings(null);
    setTextError("");
    setCopied(false);
    setSelectionMaskMessage("");
    setSelectionMenu(null);
  }

  function clearText() {
    if (textBusy || selectionMaskBusy) return;
    setSourceText("");
    setMaskedText("");
    setTextFindings(null);
    setTextError("");
    setCopied(false);
    setSelectionMaskMessage("");
    setSelectionMenu(null);
  }

  function clearFiles() {
    if (busy) return;
    setFiles([]);
    setMaskedFiles([]);
    setError("");
    setProgress("");
    setDragging(false);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function maskText() {
    if (!sourceText.trim() || textBusy || selectionMaskBusy) return;
    setTextBusy(true);
    setTextError("");
    setMaskedText("");
    setTextFindings(null);
    setCopied(false);
    setSelectionMaskMessage("");
    setSelectionMenu(null);
    try {
      const response = await fetch("/api/mask-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ text: sourceText, registeredNames: readRegisteredNamesFromBrowser() }),
      });
      const payload = await response.json() as { error?: string; maskedText?: string; findings?: Finding[] };
      if (!response.ok || typeof payload.maskedText !== "string") throw new Error(payload.error || "Sensitive Data Protectionでマスキングできませんでした。");
      setMaskedText(payload.maskedText);
      setTextFindings(payload.findings ?? []);
    } catch (cause) {
      setTextError(cause instanceof Error ? cause.message : "文章をマスキングできませんでした。");
    } finally {
      setTextBusy(false);
    }
  }

  async function copyMaskedText() {
    if (!maskedText) return;
    try {
      await navigator.clipboard.writeText(maskedText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setTextError("コピーできませんでした。ブラウザーのクリップボード利用設定を確認してください。");
    }
  }

  function openSelectionMenu(event: MouseEvent<HTMLTextAreaElement>) {
    const start = event.currentTarget.selectionStart;
    const end = event.currentTarget.selectionEnd;
    if (start === end) {
      setSelectionMenu(null);
      return;
    }
    event.preventDefault();
    setSelectionMaskMessage("");
    setSelectionMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 220)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 54)),
      start,
      end,
    });
  }

  async function maskSelectedText() {
    if (!selectionMenu || selectionMaskBusy || !maskedText) return;
    const { start, end } = selectionMenu;
    const selected = maskedText.slice(start, end);
    if (!selected.trim()) return;
    setSelectionMenu(null);
    setSelectionMaskBusy(true);
    setTextError("");
    setSelectionMaskMessage("");
    try {
      const response = await fetch("/api/mask-selected-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ selected }),
      });
      const payload = await response.json() as { error?: string; replacement?: string };
      if (!response.ok || typeof payload.replacement !== "string" || !payload.replacement) {
        throw new Error(payload.error || "選択した箇所をマスキングできませんでした。");
      }
      setMaskedText((current) => current.slice(0, start) + payload.replacement + current.slice(end));
      setCopied(false);
      setSelectionMaskMessage("選択範囲を追加でマスキングしました。コピーすると更新後の文章を取得できます。");
      window.requestAnimationFrame(() => {
        const caret = start + payload.replacement!.length;
        resultTextRef.current?.focus();
        resultTextRef.current?.setSelectionRange(caret, caret);
      });
    } catch (cause) {
      setTextError(cause instanceof Error ? cause.message : "選択範囲をマスキングできませんでした。");
    } finally {
      setSelectionMaskBusy(false);
    }
  }

  function selectFiles(next: FileList | File[], append = false) {
    const chosen = Array.from(next);
    const accepted = chosen.filter((candidate) => allowedExtensions.some((extension) => candidate.name.toLowerCase().endsWith(extension)));
    const rejected = chosen.length - accepted.length;
    setFiles(append ? [...files, ...accepted] : accepted);
    setError("");
    setMaskedFiles([]);
    if (rejected) setError(`${rejected}件のファイルは対象外の形式です。TXT・MD・DOCX・XLSX・XLSを選択してください。`);
  }

  async function maskFiles() {
    if (!files.length || busy) return;
    const filesToMask = files;
    const currentRegisteredNames = readRegisteredNamesFromBrowser();
    setBusy(true);
    setError("");
    setMaskedFiles([]);
    const completed: Array<{ blob: Blob; fileName: string; findings: Finding[] }> = [];
    const failed: string[] = [];
    for (const [index, file] of filesToMask.entries()) {
      setProgress(`${index + 1} / ${filesToMask.length}件を処理中：${file.name}`);
      try {
        const form = new FormData();
        form.set("file", file);
        form.set("registeredNames", JSON.stringify(currentRegisteredNames));
        const response = await fetch("/api/mask-file", { method: "POST", body: form, cache: "no-store" });
        if (!response.ok) {
          let message = "Sensitive Data Protectionでマスキングできませんでした。設定とファイルを確認してください。";
          try {
            const payload = await response.json() as ApiError;
            if (payload.error) message = payload.error;
          } catch { /* Keep the safe fallback message. */ }
          throw new Error(message);
        }
        const rawFindings = response.headers.get("x-dlp-findings");
        const parsedFindings = rawFindings ? JSON.parse(decodeURIComponent(rawFindings)) as Finding[] : [];
        const encodedName = response.headers.get("content-disposition")?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
        const fileName = encodedName ? decodeURIComponent(encodedName) : `${file.name.replace(/\.[^.]+$/, "")}_masked${file.name.match(/\.[^.]+$/)?.[0] ?? ""}`;
        completed.push({ blob: await response.blob(), fileName, findings: parsedFindings });
        setMaskedFiles([...completed]);
      } catch (cause) {
        failed.push(`${file.name}: ${cause instanceof Error ? cause.message : "マスキングできませんでした。"}`);
      }
    }
    setFiles([]);
    setError(failed.join("\n"));
    if (inputRef.current) inputRef.current.value = "";
    setProgress("");
    setBusy(false);
  }

  function downloadFile(download: { blob: Blob; fileName: string }) {
    const url = URL.createObjectURL(download.blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = download.fileName;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <main className="file-mask-shell">
      <header className="topbar file-mask-topbar">
        {standalone ? <div className="brand" aria-label="訪問看護記録 下書き支援">
          <span className="brand-mark" aria-hidden="true"><span /></span>
          <span className="brand-text"><strong>訪問看護</strong><small>記録の下書き支援</small></span>
        </div> : <Link className="brand" href="/" aria-label="訪問看護記録 下書き支援へ戻る">
          <span className="brand-mark" aria-hidden="true"><span /></span>
          <span className="brand-text"><strong>訪問看護</strong><small>記録の下書き支援</small></span>
        </Link>}
        <nav className="file-mask-nav" aria-label="ページ">
          <span>ファイルの個人情報マスキング</span>
          {!standalone && <RegisteredNamesMenu />}
          {!standalone && <Link href="/">記録書作成デモへ ↗</Link>}
          <LogoutButton />
        </nav>
      </header>

      <section className="file-mask-intro">
        <p className="overline">SENSITIVE DATA PROTECTION / FILE MASKING</p>
        <h1>ファイル内の個人情報をマスキング</h1>
        <p>資料を選ぶとSensitive Data Protectionが個人情報を検出し、ファイル内の該当箇所を「●●●」に置き換えます。</p>
      </section>

      <div className="mask-mode-tabs" role="group" aria-label="マスキング方法">
        <button type="button" aria-pressed={activeMode === "text"} className={activeMode === "text" ? "active" : ""} onClick={() => setActiveMode("text")}>テキストを貼り付け</button>
        <button type="button" aria-pressed={activeMode === "file"} className={activeMode === "file" ? "active" : ""} onClick={() => setActiveMode("file")}>ファイルをアップロード</button>
      </div>

      {activeMode === "file" ? <>
      <section className="file-mask-card" aria-labelledby="upload-heading">
        <div className="file-mask-card-heading">
          <span className="file-mask-step">01</span>
          <div>
            <p className="file-mask-eyebrow">ファイルを選択</p>
            <h2 id="upload-heading">マスキングする資料</h2>
          </div>
        </div>

        <input
          ref={inputRef}
          className="file-mask-input"
          type="file"
          multiple
          accept=".txt,.md,.docx,.xlsx,.xls,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
          onChange={(event) => { if (event.target.files) selectFiles(event.target.files); }}
        />
        <div className={`file-dropzone${files.length ? " selected" : ""}${dragging ? " dragging" : ""}`} role="button" tabIndex={busy ? -1 : 0} aria-label="複数ファイルを選択またはここにドラッグ＆ドロップ" onClick={() => !busy && inputRef.current?.click()} onKeyDown={(event) => { if (!busy && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); inputRef.current?.click(); } }} onDragEnter={(event) => { event.preventDefault(); if (!busy) setDragging(true); }} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }} onDragLeave={(event) => { const nextTarget = event.relatedTarget; if (!(nextTarget instanceof Node) || !event.currentTarget.contains(nextTarget)) setDragging(false); }} onDrop={(event) => { event.preventDefault(); setDragging(false); if (!busy && event.dataTransfer.files.length) selectFiles(event.dataTransfer.files, true); }}>
          <span className="file-drop-icon" aria-hidden="true">↥</span>
          <strong>{files.length ? `${files.length}件のファイルを選択中` : "複数ファイルをまとめて選択、またはここへドラッグ＆ドロップ"}</strong>
          <small>{files.length ? files.map((selected) => selected.name).join("・") : allowedExtensions.join(" / ")}</small>
        </div>
        <div className="file-mask-limits">
          <span>対応形式：TXT・MD・DOCX・XLSX・XLS</span>
          <span>上限：3.5 MB / テキスト20,000文字</span>
        </div>

        {error && <div className="file-mask-alert error" role="alert">{error}</div>}
        {busy && <div className="file-mask-progress" role="status">{progress}</div>}
        {maskedFiles.length > 0 && <div className="file-mask-results" role="status"><strong>{maskedFiles.length}件のファイルをマスキングしました。</strong>{maskedFiles.map((item, index) => <div className="file-mask-result-row" key={`${item.fileName}-${index}`}><span><b>{item.fileName}</b><small>{item.findings.length ? item.findings.map((finding) => `${finding.infoType}: ${finding.count}件`).join("・") : "検出された個人情報はありませんでした。"}</small></span><button className="file-download-button" type="button" onClick={() => downloadFile(item)}>ダウンロード ↓</button></div>)}</div>}

        <div className="file-mask-actions">
          <span>この処理ではVertex AIを使用しません。</span>
          <div className="file-mask-action-buttons">
            <button className="button button-secondary" type="button" onClick={clearFiles} disabled={busy || (!files.length && !maskedFiles.length && !error)}>クリア</button>
            <button className="button button-primary" type="button" onClick={() => void maskFiles()} disabled={!files.length || busy}>
              {busy ? <><span className="spinner" />Sensitive Data Protectionでマスキング中</> : `Sensitive Data Protectionで${files.length > 1 ? `${files.length}件を` : ""}マスキング`}
              {!busy && <span aria-hidden="true"> →</span>}
            </button>
          </div>
        </div>
      </section>

      <section className="file-mask-info" aria-label="ファイル処理の説明">
        <div><span>01</span><strong>ファイル内の文字情報を抽出</strong><p>TXT・MD・Word・Excelをサーバー上で一時的に読み取ります。Excelは非表示シート、コメント、リンクも処理対象です。</p></div>
        <div><span>02</span><strong>Sensitive Data Protectionで検出・トークン化</strong><p>個人情報を検出してトークンへ変換し、そのトークンはダウンロードファイル内で「●●●」に置き換えます。</p></div>
        <div><span>03</span><strong>マスキング済みファイルを作成</strong><p>元と同じ拡張子で書き出します。Wordや複雑なExcelの書式・機能が一部変化する場合があります。画像内の文字はOCRしないため、処理されません。</p></div>
      </section>
      </> : <section className="file-mask-card text-mask-card" aria-labelledby="text-mask-heading">
        <div className="file-mask-card-heading">
          <span className="file-mask-step">01</span>
          <div><p className="file-mask-eyebrow">TEXT MASKING</p><h2 id="text-mask-heading">マスキングする文章</h2></div>
        </div>
        <label className="text-mask-label" htmlFor="source-text">元の文章</label>
        <textarea id="source-text" className="text-mask-area" value={sourceText} onChange={(event) => updateSourceText(event.target.value)} maxLength={20_000} placeholder="個人情報を含む文章をここに貼り付けてください。" disabled={textBusy || selectionMaskBusy} />
        <div className="text-mask-meta"><span>最大20,000文字</span><span>{sourceText.length.toLocaleString("ja-JP")} / 20,000文字</span></div>
        <p className="text-mask-privacy">入力内容はマスキング処理のためGoogle Cloudへ送信され処理されますが、内容を保存・キャッシュすることはありません。安全・安心にご利用できます。</p>
        {textError && <div className="file-mask-alert error" role="alert">{textError}</div>}
        {maskedText !== "" && <div className="text-mask-result" aria-live="polite">
          <div className="text-mask-result-heading"><div><h3>マスキング済みテキスト</h3><p>{textFindings?.length ? `検出した種類: ${textFindings.map((finding) => `${finding.infoType} ${finding.count}件`).join("、")}` : "検出された個人情報はありませんでした。"}</p></div><button className="button button-secondary" type="button" onClick={() => void copyMaskedText()}>{copied ? "コピーしました" : "変換された内容をコピー"}</button></div>
          <textarea ref={resultTextRef} className="text-mask-area result" aria-label="マスキング済みテキスト。文字列を選択して右クリックすると追加でマスキングできます。" value={maskedText} onContextMenu={openSelectionMenu} readOnly />
          {selectionMaskBusy && <p className="text-mask-selection-status" role="status">選択範囲をSensitive Data Protectionでマスキングしています…</p>}
          {selectionMaskMessage && <p className="text-mask-selection-status success" role="status">{selectionMaskMessage}</p>}
          {selectionMenu && <div ref={selectionMenuRef} className="text-mask-context-menu" role="group" aria-label="選択範囲の操作" style={{ left: selectionMenu.x, top: selectionMenu.y }}>
            <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => void maskSelectedText()} disabled={selectionMaskBusy}>選択範囲をマスキング</button>
          </div>}
          <small>この欄は直接入力・編集できません。マスキング漏れは文字列を選択して右クリックし、「選択範囲をマスキング」を使ってください。元文章と結果を消す場合は、下の「クリア」を押してください。検出箇所は「●●●」に置き換えて表示します。</small>
        </div>}
        <div className="file-mask-actions"><span>この処理ではVertex AIを使用しません。</span><div className="file-mask-action-buttons"><button className="button button-secondary" type="button" onClick={clearText} disabled={textBusy || selectionMaskBusy || (!sourceText && !maskedText && !textError)}>クリア</button><button className="button button-primary" type="button" onClick={() => void maskText()} disabled={!sourceText.trim() || textBusy || selectionMaskBusy}>{textBusy ? <><span className="spinner" />Sensitive Data Protectionでマスキング中</> : "Sensitive Data Protectionでマスキング"}{!textBusy && <span aria-hidden="true"> →</span>}</button></div></div>
      </section>}
      <footer className="file-mask-footer"><span>訪問看護記録 下書き支援</span>{!standalone && <Link href="/chat">Vertex AIチャット ↗</Link>}<SiteFooterLinks standalone={standalone} /></footer>
    </main>
  );
}
