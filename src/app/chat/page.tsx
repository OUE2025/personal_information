"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { RegisteredNamesMenu } from "@/components/registered-names-menu";
import { LogoutButton } from "@/components/logout-button";
import { SiteFooterLinks } from "@/components/site-footer-links";
import type { VertexChatModel } from "@/lib/vertex-chat";
import type { DriveAttachment, DriveChat } from "@/lib/google-drive";

type Message = { role: "user" | "model"; text: string; modelName?: string; attachments?: DriveAttachment[] };
type ModelList = { configured?: boolean; models?: VertexChatModel[]; defaultModel?: string; error?: string };

const starters = [
  "訪問看護記録の書き方で、観察と評価を分けるコツを教えて",
  "この文章を読みやすく整える時の観点を3つ挙げて",
  "AIとのチャットで個人情報を扱う時の注意点を教えて",
];

export default function ChatPage() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [modelList, setModelList] = useState<ModelList | null>(null);
  const [modelId, setModelId] = useState("");
  const [modelLoadAttempt, setModelLoadAttempt] = useState(0);
  const [chats, setChats] = useState<DriveChat[]>([]);
  const [activeChatId, setActiveChatId] = useState("");
  const [chatTitle, setChatTitle] = useState("");
  const [attachments, setAttachments] = useState<DriveAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [driveError, setDriveError] = useState("");
  const [imageMode, setImageMode] = useState(false);
  const [deletingChatId, setDeletingChatId] = useState("");
  const selectedModel = modelList?.models?.find(({ id }) => id === modelId);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/chat", { cache: "no-store", signal: controller.signal })
      .then((response) => response.json() as Promise<ModelList>)
      .then((result) => {
        if (controller.signal.aborted) return;
        setModelList(result);
        setModelId((current) => result.models?.some(({ id }) => id === current) ? current : result.defaultModel ?? "");
      })
      .catch(() => {
        if (!controller.signal.aborted) setModelList({ error: "モデル一覧を取得できませんでした。" });
      });
    return () => controller.abort();
  }, [modelLoadAttempt]);

  useEffect(() => {
    fetch("/api/drive/chats", { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json() as { chats?: DriveChat[]; error?: string };
        if (!response.ok) throw new Error(result.error || "Driveへ接続してください。");
        setChats(result.chats ?? []);
      })
      .catch((cause) => setDriveError(cause instanceof Error ? cause.message : "Driveの履歴を読み込めませんでした。"));
  }, []);

  function reloadModels() {
    setModelList(null);
    setModelLoadAttempt((attempt) => attempt + 1);
  }

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, sending]);

  async function send(event?: FormEvent, preset?: string) {
    event?.preventDefault();
    const text = (preset ?? input).trim();
    if (imageMode) {
      if (!text || sending || uploading) return;
      setSending(true); setError("");
      try {
        const response = await fetch("/api/chat/image", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: text }) });
        const result = await response.json() as { attachment?: DriveAttachment; error?: string };
        if (!response.ok || !result.attachment) throw new Error(result.error || "画像を作成できませんでした。");
        const completed: Message[] = [...messages, { role: "user", text }, { role: "model", text: "画像を作成しました。", attachments: [result.attachment] }];
        if (completed.length > 40) throw new Error("この会話の上限です。「新しいチャット」から続けてください。");
        const title = chatTitle || text.slice(0, 64);
        const saved = await fetch("/api/drive/chats", { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ id: activeChatId || undefined, title, messages: completed }) });
        const savedResult = await saved.json() as { id?: string; error?: string };
        if (!saved.ok || !savedResult.id) throw new Error(savedResult.error || "画像はできましたが、Driveへの履歴保存に失敗しました。");
        setMessages(completed); setChatTitle(title); setActiveChatId(savedResult.id); setInput("");
        setChats((current) => [{ id: savedResult.id!, title, updatedAt: new Date().toISOString(), messages: completed }, ...current.filter((chat) => chat.id !== savedResult.id)]);
      } catch (cause) { setError(cause instanceof Error ? cause.message : "画像を作成できませんでした。"); }
      finally { setSending(false); inputRef.current?.focus(); }
      return;
    }
    if ((!text && !attachments.length) || sending || uploading || !selectedModel) return;
    const nextMessages: Message[] = [...messages, { role: "user", text, ...(attachments.length ? { attachments } : {}) }];
    if (nextMessages.length > 40) {
      setError("この会話の上限です。「新しい会話」から続けてください。");
      return;
    }
    setMessages(nextMessages);
    setInput("");
    setError("");
    setSending(true);
    let replyReceived = false;
    try {
      const apiMessages = nextMessages.map((message) =>
        message.role === "user"
          ? { role: message.role, text: message.text, ...(message.attachments?.length ? { attachments: message.attachments } : {}) }
          : { role: message.role, text: message.text },
      );
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: apiMessages, model: selectedModel.id }),
      });
      const result = await response.json() as { reply?: string; attachments?: DriveAttachment[]; error?: string };
      if (!response.ok || !result.reply) throw new Error(result.error || "返答を受け取れませんでした。");
      replyReceived = true;
      const modelMessage: Message = {
        role: "model",
        text: result.reply,
        modelName: selectedModel.name,
        ...(result.attachments?.length ? { attachments: result.attachments } : {}),
      };
      const completed = [...nextMessages, modelMessage];
      const nextTitle = chatTitle || text.slice(0, 64) || attachments[0]?.name || "添付ファイルの相談";
      setMessages(completed);
      setAttachments([]);
      setChatTitle(nextTitle);
      const saved = await fetch("/api/drive/chats", { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ id: activeChatId || undefined, title: nextTitle, messages: completed }) });
      const savedResult = await saved.json() as { id?: string; error?: string };
      if (!saved.ok || !savedResult.id) throw new Error(`Vertex AIの返答は届きましたが、Driveへの保存に失敗しました。${savedResult.error ?? ""}`);
      setActiveChatId(savedResult.id);
      setChats((current) => [{ id: savedResult.id!, title: nextTitle, updatedAt: new Date().toISOString(), messages: completed }, ...current.filter((chat) => chat.id !== savedResult.id)]);
    } catch (cause) {
      if (!replyReceived) {
        setMessages(messages);
        setInput(text);
      }
      setError(cause instanceof Error ? cause.message : "Vertex AIへ接続できませんでした。");
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  function startNewChat() {
    for (const file of attachments) void fetch(`/api/drive/attachments?id=${encodeURIComponent(file.id)}`, { method: "DELETE" });
    setMessages([]);
    setActiveChatId("");
    setChatTitle("");
    setAttachments([]);
    setError("");
    setInput("");
    inputRef.current?.focus();
  }

  function openChat(chat: DriveChat) {
    if (sending) return;
    setActiveChatId(chat.id);
    setChatTitle(chat.title);
    setMessages(chat.messages);
    setAttachments([]);
    setError("");
    setInput("");
  }

  async function removeChat(chat: DriveChat) {
    if (sending || !window.confirm(`「${chat.title}」をDriveから完全に削除しますか？`)) return;
    setDeletingChatId(chat.id);
    setError("");
    try {
      const response = await fetch(`/api/drive/chats?id=${encodeURIComponent(chat.id)}`, { method: "DELETE", cache: "no-store" });
      const result = await response.json() as { error?: string; attachmentCleanupFailed?: number };
      if (!response.ok) throw new Error(result.error || "Driveから削除できませんでした。");
      setChats((current) => current.filter((item) => item.id !== chat.id));
      if (activeChatId === chat.id) startNewChat();
      if (result.attachmentCleanupFailed) {
        setError("チャットは削除しました。一部の添付ファイルはDriveから削除できなかったため、Driveの「Vertex AI チャット履歴」フォルダで確認してください。");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Driveから削除できませんでした。接続を確認して、もう一度お試しください。");
    } finally {
      setDeletingChatId("");
    }
  }

  async function attachFiles(files: FileList | null) {
    if (!files?.length) return;
    if (Array.from(files).some((file) => file.size > 15 * 1024 * 1024)) {
      setError("ファイルは1件15MB以内にしてください。");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    const sentAttachmentCount = messages.reduce(
      (total, message) => total + (message.role === "user" ? (message.attachments?.length ?? 0) : 0),
      0,
    );
    if (sentAttachmentCount + attachments.length + files.length > 5) { setError("会話全体で添付できるのは5件までです。"); return; }
    setUploading(true);
    setError("");
    const uploaded: DriveAttachment[] = [];
    try {
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.set("file", file);
        const response = await fetch("/api/drive/attachments", { method: "POST", body: form, cache: "no-store" });
        const result = await response.json() as { attachment?: DriveAttachment; error?: string };
        if (!response.ok || !result.attachment) throw new Error(result.error || `${file.name}をDriveへ保存できませんでした。`);
        uploaded.push(result.attachment);
      }
      setAttachments((current) => [...current, ...uploaded]);
    } catch (cause) {
      await Promise.all(uploaded.map((file) => fetch(`/api/drive/attachments?id=${encodeURIComponent(file.id)}`, { method: "DELETE" }).catch(() => undefined)));
      setError(cause instanceof Error ? cause.message : "ファイルを添付できませんでした。");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function removePendingAttachment(file: DriveAttachment) {
    setAttachments((current) => current.filter((item) => item.id !== file.id));
    void fetch(`/api/drive/attachments?id=${encodeURIComponent(file.id)}`, { method: "DELETE" });
  }

  return (
    <main className="chat-shell">
      <header className="topbar chat-topbar">
        <Link className="brand" href="/" aria-label="訪問看護記録 下書き支援へ戻る">
          <span className="brand-mark" aria-hidden="true"><span /></span>
          <span className="brand-text"><strong>訪問看護</strong><small>記録の下書き支援</small></span>
        </Link>
        <nav className="chat-nav" aria-label="ページ">
          <span className="chat-nav-current">Vertex AI チャット</span>
          <RegisteredNamesMenu />
          <Link href="/file-mask">ファイルをマスキング ↗</Link>
          <Link href="/">記録書作成デモへ <span aria-hidden="true">↗</span></Link>
          <LogoutButton />
        </nav>
      </header>

      <section className="chat-intro">
        <p className="overline">VERTEX AI / CHAT DEMO</p>
        <div className="chat-intro-row">
          <div>
            <h1>Vertex AIとチャット</h1>
            <p className="intro-lede">メッセージを送り、会話の流れを確認するシンプルなデモです。</p>
          </div>
        </div>
      </section>

      <div className="chat-drive-layout">
      <aside className="chat-history" aria-label="保存済みチャット">
        <div className="chat-history-heading"><h2>チャット履歴</h2><button className="button button-secondary" type="button" onClick={startNewChat} disabled={sending}>新しいチャット</button></div>
        {driveError && <div className="chat-drive-connect"><p>{driveError}</p><a href="/api/auth/google">Google Driveに接続</a></div>}
        <div className="chat-history-list">{chats.map((chat) => <div className={`chat-history-item${chat.id === activeChatId ? " active" : ""}`} key={chat.id}><button type="button" onClick={() => openChat(chat)} disabled={sending || Boolean(deletingChatId)}><strong>{chat.title}</strong><small>{new Date(chat.updatedAt).toLocaleDateString("ja-JP")}</small></button><button className="chat-history-delete" type="button" aria-label={`${chat.title}をDriveから完全削除`} onClick={() => void removeChat(chat)} disabled={sending || Boolean(deletingChatId)}>{deletingChatId === chat.id ? "削除中…" : "削除"}</button></div>)}{!driveError && chats.length === 0 && <p className="chat-history-empty">保存済みのチャットはありません。</p>}</div>
      </aside>
      <section className="chat-workspace" aria-label="Vertex AIチャット">
        <div className="chat-model-picker">
          <label htmlFor="chat-model">使用モデル</label>
          <select id="chat-model" value={selectedModel?.id ?? ""} onChange={(event) => setModelId(event.target.value)} disabled={sending || !modelList?.models?.length}>
            {!modelList?.models?.length && <option value="">{modelList ? "選択できるモデルなし" : "モデルを確認中…"}</option>}
            {modelList?.models?.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
          {modelList && <button className="chat-clear" type="button" onClick={reloadModels} disabled={sending}>一覧を再読み込み</button>}
          {modelList?.error && <p className="error-message" role="alert">{modelList.error}</p>}
        </div>
        <div className="chat-transcript" aria-live="polite">
          {messages.length === 0 ? (
            <div className="chat-empty">
              <span className="chat-empty-icon" aria-hidden="true">＋</span>
              <h2>何を聞いてみますか？</h2>
              <p>下の入力欄からメッセージを送ると、Vertex AIが返答します。</p>
              <div className="chat-starters">
                {starters.map((starter) => <button type="button" key={starter} onClick={() => void send(undefined, starter)} disabled={sending || !selectedModel}>{starter}<span aria-hidden="true">→</span></button>)}
              </div>
            </div>
          ) : (
            <div className="chat-messages">
              {messages.map((message, index) => (
                <article className={`chat-message ${message.role}`} key={`${message.role}-${index}`}>
                  <div className="chat-avatar" aria-hidden="true">{message.role === "user" ? "作" : "AI"}</div>
                  <div className="chat-message-body">
                    <p className="chat-speaker">{message.role === "user" ? "あなた" : message.modelName ?? "Vertex AI"}</p>
                    <div className="chat-bubble">{message.text}</div>
                    {message.attachments && message.attachments.length > 0 && (
                      <div className="chat-attachment-list">
                        {message.attachments.map((file) => {
                          const ext = (file.name.split(".").at(-1) || "FILE").toUpperCase().slice(0, 6);
                          const sizeLabel = file.size >= 1024 * 1024
                            ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
                            : file.size >= 1024
                              ? `${Math.max(1, Math.round(file.size / 1024))} KB`
                              : file.size > 0
                                ? `${file.size} B`
                                : "";
                          const downloadUrl = `/api/drive/attachments?id=${encodeURIComponent(file.id)}&type=${encodeURIComponent(file.mimeType)}&name=${encodeURIComponent(file.name)}&download=1`;
                          return (
                            <a className="chat-attachment-link" key={file.id} href={downloadUrl} download={file.name}>
                              <span className="chat-attachment-badge">{ext}</span>
                              <span className="chat-attachment-info">
                                <span className="chat-attachment-name">{file.name}</span>
                                {sizeLabel && <small>{sizeLabel}</small>}
                              </span>
                              <span className="chat-attachment-action">ダウンロード ↓</span>
                            </a>
                          );
                        })}
                      </div>
                    )}
                    {message.attachments?.filter((file) => file.mimeType.startsWith("image/")).map((file) => <img className="chat-generated-image" key={`preview-${file.id}`} src={`/api/drive/attachments?id=${encodeURIComponent(file.id)}&type=${encodeURIComponent(file.mimeType)}`} alt={file.name} />)}
                  </div>
                </article>
              ))}
              {sending && <article className="chat-message model"><div className="chat-avatar" aria-hidden="true">AI</div><div className="chat-message-body"><p className="chat-speaker">Vertex AI</p><div className="chat-bubble chat-typing"><i /><i /><i /><span>考えています</span></div></div></article>}
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        <div className="chat-compose-area">
          <div className="chat-safety"><span aria-hidden="true">!</span><p><strong>このページではSensitive Data Protectionを使いません。</strong>入力した文章はそのままVertex AIへ送信されます。実在する患者・家族・職員の個人情報や機密情報は入力しないでください。</p></div>
          {error && <p className="error-message" role="alert">{error}</p>}
          <form className="chat-compose" onSubmit={(event) => void send(event)}>
            <textarea
              ref={inputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }}
              placeholder={imageMode ? "作りたい画像を説明してください…" : "メッセージを入力…（Enterで送信、Shift + Enterで改行）"}
              aria-label="Vertex AIへのメッセージ"
              maxLength={12_000}
              rows={2}
              disabled={sending}
            />
            <input ref={fileRef} className="chat-file-input" type="file" multiple accept="application/pdf,text/plain,text/markdown,image/png,image/jpeg,image/webp,application/zip,.zip,.pdf,.txt,.md,.png,.jpg,.jpeg,.webp" onChange={(event) => void attachFiles(event.target.files)} />
            {attachments.length > 0 && <div className="chat-pending-files">{attachments.map((file) => <span key={file.id}>📎 {file.name}<button type="button" aria-label={`${file.name}を添付から外す`} onClick={() => removePendingAttachment(file)}>×</button></span>)}</div>}
            <div className="chat-compose-foot"><span>{input.length.toLocaleString("ja-JP")} / 12,000</span><div>
              {!imageMode && <button className="chat-clear" type="button" onClick={() => fileRef.current?.click()} disabled={sending || uploading}>{uploading ? "Driveに保存中…" : "ファイルを添付"}</button>}
              <button className={`chat-clear chat-image-mode-toggle${imageMode ? " is-active" : ""}`} type="button" onClick={() => setImageMode((current) => !current)} disabled={sending || uploading}>{imageMode ? "テキスト入力に戻る" : "✦ 画像を作成"}</button>
              <button className="button button-primary chat-send" type="submit" disabled={sending || uploading || !input.trim() || (!imageMode && !selectedModel)}>{sending ? <><span className="spinner" />{imageMode ? "作成中" : "送信中"}</> : <>{imageMode ? "画像を作成" : "送信"} <span aria-hidden="true">↑</span></>}</button>
            </div></div>
          </form>
          <p className="chat-footnote">送信ボタンを押すと、文章と添付ファイルの内容をVertex AIへ送信します。ZIPは中のPDF・TXT・MD・PNG・JPG・WEBPを展開して送ります（入れ子・パスワード付きZIPは対象外）。添付は1件15MBまで、会話全体で5件、展開後は合計20MB・30ファイルまでです。チャット履歴と添付ファイルはGoogle Driveの「Vertex AI チャット履歴」フォルダに保存され、アプリから削除するとDriveから完全に削除します。</p>
        </div>
      </section>
      </div>
      <footer className="page-footer chat-footer"><div><span className="footer-rule" /><span>VERTEX AI ONLY · NO DLP</span></div><p>生成内容は参考情報です。必要に応じて内容を確認してください。</p><SiteFooterLinks /></footer>
    </main>
  );
}
