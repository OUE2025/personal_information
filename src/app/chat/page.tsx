"use client";

import { type CSSProperties, type FormEvent, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { RegisteredNamesMenu } from "@/components/registered-names-menu";
import { LogoutButton } from "@/components/logout-button";
import { SiteFooterLinks } from "@/components/site-footer-links";
import type { VertexChatModel } from "@/lib/vertex-chat";
import type { DriveAttachment, DriveChat } from "@/lib/google-drive";
import styles from "./chat.module.css";

type Message = { role: "user" | "model"; text: string; modelName?: string; attachments?: DriveAttachment[] };
type ModelList = { configured?: boolean; models?: VertexChatModel[]; defaultModel?: string; error?: string };

const DEFAULT_SIDEBAR_WIDTH = 280;
const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 520;

const IMAGE_MODELS = [
  { id: "gemini-3.1-flash-lite-image", name: "Flash Lite Image（低コスト）" },
  { id: "gemini-nano-banana-2.1", name: "Nano Banana 2.1（標準）" },
  { id: "gemini-nano-banana-3", name: "Nano Banana 3（高精度）" },
] as const;

const starters = [
  "訪問看護記録の書き方で、観察と評価を分けるコツを教えて",
  "この文章を読みやすく整える時の観点を3つ挙げて",
  "AIとのチャットで個人情報を扱う時の注意点を教えて",
];

function isTouchMobileDevice() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(pointer: coarse)").matches ||
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
  );
}

function SparkleIcon({ pulsing = false, size = 26 }: { pulsing?: boolean; size?: number }) {
  const gradId = pulsing ? "gemini-sparkle-pulse" : "gemini-sparkle-static";
  return (
    <span className={`${styles.sparkleIcon}${pulsing ? ` ${styles.sparkleIconPulsing}` : ""}`} aria-hidden="true">
      <svg width={size} height={size} viewBox="0 0 28 28" fill="none">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="28" y2="28" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#4285F4" />
            <stop offset="50%" stopColor="#9B72CB" />
            <stop offset="100%" stopColor="#D96570" />
          </linearGradient>
        </defs>
        <path
          d="M14 2C14 8.627 19.373 14 26 14C19.373 14 14 19.373 14 26C14 19.373 8.627 14 2 14C8.627 14 14 8.627 14 2Z"
          fill={`url(#${gradId})`}
        />
      </svg>
    </span>
  );
}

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
  const [imageModelId, setImageModelId] = useState<string>(IMAGE_MODELS[0].id);
  const [includePreviousImage, setIncludePreviousImage] = useState(false);
  const [deletingChatId, setDeletingChatId] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(DEFAULT_SIDEBAR_WIDTH);
  const [resizingSidebar, setResizingSidebar] = useState(false);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const sendAbortRef = useRef<AbortController | null>(null);
  const selectedModel = modelList?.models?.find(({ id }) => id === modelId);
  const bottomRef = useRef<HTMLDivElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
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

  function scrollToBottom(behavior: ScrollBehavior = "smooth") {
    transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight, behavior });
  }

  useEffect(() => {
    if (messages.length === 0 && !sending) return;
    scrollToBottom("smooth");
  }, [messages, sending]);

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
      sendAbortRef.current?.abort();
    };
  }, []);

  function cancelSending() {
    sendAbortRef.current?.abort();
  }

  function startSidebarResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    resizeCleanupRef.current?.();

    const previousUserSelect = document.body.style.userSelect;
    const previousCursor = document.body.style.cursor;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    setResizingSidebar(true);

    const onPointerMove = (moveEvent: PointerEvent) => {
      const maxWidth = Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, window.innerWidth - 320));
      const nextWidth = Math.min(maxWidth, Math.max(MIN_SIDEBAR_WIDTH, Math.round(moveEvent.clientX)));
      setSidebarWidth(nextWidth);
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      document.body.style.userSelect = previousUserSelect;
      document.body.style.cursor = previousCursor;
      setResizingSidebar(false);
      resizeCleanupRef.current = null;
    };

    resizeCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
  }

  function toggleSidebar() {
    if (typeof window !== "undefined" && window.matchMedia("(max-width: 860px)").matches) {
      setMobileSidebarOpen((open) => !open);
    } else {
      setSidebarOpen((open) => !open);
    }
  }

  async function send(event?: FormEvent, preset?: string) {
    event?.preventDefault();
    const text = (preset ?? input).trim();
    if (imageMode) {
      if (!text || sending || uploading) return;
      const previousMessages = messages;
      const currentAttachments = attachments;
      const pendingMessages: Message[] = [
        ...previousMessages,
        { role: "user", text, ...(currentAttachments.length ? { attachments: currentAttachments } : {}) },
      ];
      if (pendingMessages.length + 1 > 100) {
        setError("この会話の上限です。「新しいチャット」から続けてください。");
        return;
      }
      const controller = new AbortController();
      sendAbortRef.current = controller;
      setMessages(pendingMessages);
      setInput("");
      setAttachments([]);
      setSending(true);
      setError("");
      let imageCompleted = false;
      try {
        const historyPayload = previousMessages.slice(-12).map((message) => ({
          role: message.role,
          text: message.text,
          ...(includePreviousImage && message.attachments?.length ? { attachments: message.attachments } : {}),
        }));
        const response = await fetch("/api/chat/image", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            prompt: text,
            model: imageModelId,
            includePreviousImage,
            ...(currentAttachments.length ? { attachments: currentAttachments } : {}),
            ...(historyPayload.length ? { history: historyPayload } : {}),
          }),
        });
        const result = await response.json() as { attachment?: DriveAttachment; model?: string; reply?: string; error?: string };
        if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
        if (!response.ok || !result.attachment) throw new Error(result.error || "画像を作成できませんでした。");
        imageCompleted = true;
        const selectedImageModelName = IMAGE_MODELS.find(({ id }) => id === (result.model || imageModelId))?.name ?? result.model ?? imageModelId;
        const completed: Message[] = [
          ...pendingMessages,
          {
            role: "model",
            text: result.reply || "画像を作成しました。",
            modelName: selectedImageModelName,
            attachments: [result.attachment],
          },
        ];
        const title = chatTitle || text.slice(0, 64);
        const saved = await fetch("/api/drive/chats", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ id: activeChatId || undefined, title, messages: completed }),
        });
        const savedResult = await saved.json() as { id?: string; error?: string };
        if (!saved.ok || !savedResult.id) {
          setMessages(completed);
          setChatTitle(title);
          throw new Error(savedResult.error || "画像はできましたが、Driveへの履歴保存に失敗しました。");
        }
        setMessages(completed);
        setChatTitle(title);
        setActiveChatId(savedResult.id);
        setChats((current) => [{ id: savedResult.id!, title, updatedAt: new Date().toISOString(), messages: completed }, ...current.filter((chat) => chat.id !== savedResult.id)]);
      } catch (cause) {
        const isAborted = controller.signal.aborted || (cause instanceof DOMException && cause.name === "AbortError");
        if (isAborted && !imageCompleted) {
          setMessages(previousMessages);
          setInput(text);
          setAttachments(currentAttachments);
          setError("");
        } else {
          if (!imageCompleted) {
            setMessages(previousMessages);
            setInput(text);
            setAttachments(currentAttachments);
          }
          setError(cause instanceof Error ? cause.message : "画像を作成できませんでした。");
        }
      } finally {
        if (sendAbortRef.current === controller) sendAbortRef.current = null;
        setSending(false);
        inputRef.current?.focus();
      }
      return;
    }
    if ((!text && !attachments.length) || sending || uploading || !selectedModel) return;
    const previousMessages = messages;
    const currentAttachments = attachments;
    const nextMessages: Message[] = [...previousMessages, { role: "user", text, ...(currentAttachments.length ? { attachments: currentAttachments } : {}) }];
    if (nextMessages.length > 100) {
      setError("この会話の上限です。「新しい会話」から続けてください。");
      return;
    }
    const controller = new AbortController();
    sendAbortRef.current = controller;
    setMessages(nextMessages);
    setInput("");
    setAttachments([]);
    setError("");
    setSending(true);
    let replyReceived = false;
    try {
      const normalizedMessages = nextMessages.map((message) =>
        message.role === "user"
          ? { role: message.role, text: message.text, ...(message.attachments?.length ? { attachments: message.attachments } : {}) }
          : { role: message.role, text: message.text },
      );
      const maxTotalChars = 380_000;
      const apiMessages: typeof normalizedMessages = [];
      let totalChars = 0;
      for (let i = normalizedMessages.length - 1; i >= 0; i -= 1) {
        const current = normalizedMessages[i];
        if (apiMessages.length > 0 && totalChars + current.text.length > maxTotalChars) break;
        apiMessages.unshift(current);
        totalChars += current.text.length;
      }
      while (apiMessages.length > 1 && apiMessages[0].role !== "user") {
        apiMessages.shift();
      }
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ messages: apiMessages, model: selectedModel.id }),
      });
      const result = await response.json() as { reply?: string; attachments?: DriveAttachment[]; error?: string };
      if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (!response.ok || !result.reply) throw new Error(result.error || "返答を受け取れませんでした。");
      replyReceived = true;
      const modelMessage: Message = {
        role: "model",
        text: result.reply,
        modelName: selectedModel.name,
        ...(result.attachments?.length ? { attachments: result.attachments } : {}),
      };
      const completed = [...nextMessages, modelMessage];
      const nextTitle = chatTitle || text.slice(0, 64) || currentAttachments[0]?.name || "添付ファイルの相談";
      setMessages(completed);
      setChatTitle(nextTitle);
      const saved = await fetch("/api/drive/chats", { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ id: activeChatId || undefined, title: nextTitle, messages: completed }) });
      const savedResult = await saved.json() as { id?: string; error?: string };
      if (!saved.ok || !savedResult.id) throw new Error(`Vertex AIの返答は届きましたが、Driveへの保存に失敗しました。${savedResult.error ?? ""}`);
      setActiveChatId(savedResult.id);
      setChats((current) => [{ id: savedResult.id!, title: nextTitle, updatedAt: new Date().toISOString(), messages: completed }, ...current.filter((chat) => chat.id !== savedResult.id)]);
    } catch (cause) {
      const isAborted = controller.signal.aborted || (cause instanceof DOMException && cause.name === "AbortError");
      if (isAborted && !replyReceived) {
        setMessages(previousMessages);
        setInput(text);
        setAttachments(currentAttachments);
        setError("");
      } else {
        if (!replyReceived) {
          setMessages(previousMessages);
          setInput(text);
          setAttachments(currentAttachments);
        }
        setError(cause instanceof Error ? cause.message : "Vertex AIへ接続できませんでした。");
      }
    } finally {
      if (sendAbortRef.current === controller) sendAbortRef.current = null;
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
    setIncludePreviousImage(false);
    setError("");
    setInput("");
    setMobileSidebarOpen(false);
    inputRef.current?.focus();
  }

  function openChat(chat: DriveChat) {
    if (sending) return;
    setActiveChatId(chat.id);
    setChatTitle(chat.title);
    setMessages(chat.messages);
    setAttachments([]);
    setIncludePreviousImage(false);
    setError("");
    setInput("");
    setMobileSidebarOpen(false);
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

  function renderAttachments(list: DriveAttachment[]) {
    return (
      <div className={styles.attachmentList}>
        {list.map((file) => {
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
            <a className={styles.attachmentLink} key={file.id} href={downloadUrl} download={file.name}>
              <span className={styles.attachmentBadge}>{ext}</span>
              <span className={styles.attachmentInfo}>
                <span className={styles.attachmentName}>{file.name}</span>
                {sizeLabel && <small>{sizeLabel}</small>}
              </span>
              <span className={styles.attachmentAction}>ダウンロード ↓</span>
            </a>
          );
        })}
      </div>
    );
  }

  return (
    <div
      className={styles.shell}
      style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
    >
      {mobileSidebarOpen && (
        <button
          type="button"
          className={styles.backdrop}
          aria-label="サイドバーを閉じる"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}

      <aside
        className={`${styles.sidebar}${!sidebarOpen ? ` ${styles.sidebarCollapsed}` : ""}${mobileSidebarOpen ? ` ${styles.sidebarMobileOpen}` : ""}${resizingSidebar ? ` ${styles.sidebarResizing}` : ""}`}
        aria-label="保存済みチャット"
      >
        <div className={styles.sidebarInner}>
          <div className={styles.sidebarTop}>
            <button
              type="button"
              className={styles.iconButton}
              onClick={toggleSidebar}
              aria-label="サイドバーを折りたたむ"
              title="メニュー"
            >
              ☰
            </button>
            <span className={styles.sidebarBrand}>
              <SparkleIcon size={20} />
              Vertex AI
            </span>
          </div>

          <button
            className={styles.newChatButton}
            type="button"
            onClick={startNewChat}
            disabled={sending}
          >
            <span className={styles.newChatPlus} aria-hidden="true">＋</span>
            <span>チャットを新規作成</span>
          </button>

          <div className={styles.historySection}>
            <p className={styles.historyLabel}>最近のチャット</p>
            {driveError && (
              <div className={styles.driveConnect}>
                <p>{driveError}</p>
                <a href="/api/auth/google">Google Driveに接続</a>
              </div>
            )}
            <div className={styles.historyList}>
              {chats.map((chat) => (
                <div
                  className={`${styles.historyItem}${chat.id === activeChatId ? ` ${styles.historyItemActive}` : ""}`}
                  key={chat.id}
                >
                  <button
                    className={styles.historyOpenButton}
                    type="button"
                    onClick={() => openChat(chat)}
                    disabled={sending || Boolean(deletingChatId)}
                  >
                    <strong>{chat.title}</strong>
                    <small>{new Date(chat.updatedAt).toLocaleDateString("ja-JP")}</small>
                  </button>
                  <button
                    className={styles.historyDeleteButton}
                    type="button"
                    aria-label={`${chat.title}をDriveから完全削除`}
                    onClick={() => void removeChat(chat)}
                    disabled={sending || Boolean(deletingChatId)}
                  >
                    {deletingChatId === chat.id ? "削除中…" : "削除"}
                  </button>
                </div>
              ))}
              {!driveError && chats.length === 0 && (
                <p className={styles.historyEmpty}>保存済みのチャットはありません。</p>
              )}
            </div>
          </div>

          <div className={styles.sidebarFooter}>
            <nav className={styles.sidebarLinks} aria-label="ページ">
              <RegisteredNamesMenu />
              <Link className={styles.sidebarLink} href="/file-mask">ファイルをマスキング ↗</Link>
              <Link className={styles.sidebarLink} href="/">記録書作成デモ ↗</Link>
            </nav>
            <div className={styles.sidebarLegal}>
              <SiteFooterLinks />
            </div>
            <div className={styles.sidebarLogout}>
              <LogoutButton />
            </div>
          </div>
        </div>
      </aside>

      {sidebarOpen && (
        <div
          className={`${styles.sidebarResizer}${resizingSidebar ? ` ${styles.sidebarResizerActive}` : ""}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="左メニューの幅を変更"
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={MAX_SIDEBAR_WIDTH}
          aria-valuenow={sidebarWidth}
          tabIndex={0}
          title="ドラッグして幅を調整（ダブルクリックで初期幅に戻す）"
          onPointerDown={startSidebarResize}
          onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              setSidebarWidth((current) => Math.max(MIN_SIDEBAR_WIDTH, current - 16));
            } else if (event.key === "ArrowRight") {
              event.preventDefault();
              const maxWidth = Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, window.innerWidth - 320));
              setSidebarWidth((current) => Math.min(maxWidth, current + 16));
            }
          }}
        />
      )}

      <main className={styles.main} aria-label="Vertex AIチャット">
        <header className={styles.topbar}>
          <div className={styles.topbarLeft}>
            <button
              type="button"
              className={styles.iconButton}
              onClick={toggleSidebar}
              aria-label="サイドバーを開閉"
              title="メニュー"
            >
              ☰
            </button>
            <span className={styles.topbarTitle}>Vertex AI</span>
            <div className={styles.modelPill}>
              {imageMode ? (
                <select
                  id="chat-image-model"
                  className={styles.modelSelect}
                  aria-label="画像作成モデル"
                  value={imageModelId}
                  onChange={(event) => setImageModelId(event.target.value)}
                  disabled={sending}
                >
                  {IMAGE_MODELS.map(({ id, name }) => (
                    <option key={id} value={id}>{name}</option>
                  ))}
                </select>
              ) : (
                <select
                  id="chat-model"
                  className={styles.modelSelect}
                  aria-label="使用モデル"
                  value={selectedModel?.id ?? ""}
                  onChange={(event) => setModelId(event.target.value)}
                  disabled={sending || !modelList?.models?.length}
                >
                  {!modelList?.models?.length && (
                    <option value="">{modelList ? "選択できるモデルなし" : "モデルを確認中…"}</option>
                  )}
                  {modelList?.models?.map(({ id, name }) => (
                    <option key={id} value={id}>{name}</option>
                  ))}
                </select>
              )}
            </div>
            {!imageMode && modelList && (
              <button
                className={styles.reloadButton}
                type="button"
                onClick={reloadModels}
                disabled={sending}
              >
                再読み込み
              </button>
            )}
          </div>
          <div className={styles.topbarRight}>
            <span className={styles.safetyBadge} title="Sensitive Data Protectionを使いません。実在の個人情報や機密情報は入力しないでください。">
              DLP不使用・個人情報入力不可
            </span>
          </div>
        </header>

        {modelList?.error && (
          <p className={styles.modelError} role="alert">{modelList.error}</p>
        )}

        <div ref={transcriptRef} className={styles.transcript} aria-live="polite">
          {messages.length === 0 ? (
            <div className={styles.empty}>
              <h1 className={styles.greeting}>こんにちは</h1>
              <p className={styles.emptySubtitle}>今日はどのようなお手伝いをしましょうか？</p>
              <div className={styles.starterGrid}>
                {starters.map((starter) => (
                  <button
                    className={styles.starterCard}
                    type="button"
                    key={starter}
                    onClick={() => void send(undefined, starter)}
                    disabled={sending || !selectedModel}
                  >
                    <span>{starter}</span>
                    <span className={styles.starterArrow} aria-hidden="true">→</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className={styles.messages}>
              {messages.map((message, index) =>
                message.role === "user" ? (
                  <article className={styles.messageUser} key={`user-${index}`}>
                    {message.text && <div className={styles.userBubble}>{message.text}</div>}
                    {message.attachments && message.attachments.length > 0 && renderAttachments(message.attachments)}
                  </article>
                ) : (
                  <article className={styles.messageModel} key={`model-${index}`}>
                    <SparkleIcon size={26} />
                    <div className={styles.modelBody}>
                      <p className={styles.modelName}>{message.modelName ?? "Vertex AI"}</p>
                      <div className={styles.modelText}>{message.text}</div>
                      {message.attachments && message.attachments.length > 0 && renderAttachments(message.attachments)}
                      {message.attachments
                        ?.filter((file) => file.mimeType.startsWith("image/"))
                        .map((file) => (
                          <img
                            className={styles.generatedImage}
                            key={`preview-${file.id}`}
                            src={`/api/drive/attachments?id=${encodeURIComponent(file.id)}&type=${encodeURIComponent(file.mimeType)}`}
                            alt={file.name}
                          />
                        ))}
                    </div>
                  </article>
                ),
              )}
              {sending && (
                <article className={styles.messageModel}>
                  <SparkleIcon pulsing size={26} />
                  <div className={styles.modelBody}>
                    <p className={styles.modelName}>
                      {imageMode
                        ? (IMAGE_MODELS.find(({ id }) => id === imageModelId)?.name ?? imageModelId)
                        : (selectedModel?.name ?? "Vertex AI")}
                    </p>
                    <div className={styles.typing}>
                      <span className={styles.typingDot} />
                      <span className={styles.typingDot} />
                      <span className={styles.typingDot} />
                      <span>{imageMode ? "画像を作成しています…" : "考えています…"}</span>
                    </div>
                  </div>
                </article>
              )}
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        <div className={styles.composerWrap}>
          {messages.length > 0 && (
            <button
              className={styles.scrollBottomButton}
              type="button"
              onClick={() => scrollToBottom("smooth")}
              aria-label="会話の一番下へ移動"
            >
              ↓ 一番下へ
            </button>
          )}
          {error && <p className={styles.composerError} role="alert">{error}</p>}
          <form className={styles.composerBox} onSubmit={(event) => void send(event)}>
            <textarea
              ref={inputRef}
              className={styles.composerTextarea}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey) return;
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (isTouchMobileDevice()) return;
                event.preventDefault();
                void send();
              }}
              placeholder={imageMode ? "作りたい画像を説明してください（添付ファイルの参照もできます）…" : "Vertex AIに相談する…"}
              aria-label="Vertex AIへのメッセージ"
              maxLength={50_000}
              rows={2}
              disabled={sending}
            />
            <input
              ref={fileRef}
              className={styles.fileInput}
              type="file"
              multiple
              accept="application/pdf,text/plain,text/markdown,image/png,image/jpeg,image/webp,application/zip,.zip,.pdf,.txt,.md,.png,.jpg,.jpeg,.webp"
              onChange={(event) => void attachFiles(event.target.files)}
            />
            {attachments.length > 0 && (
              <div className={styles.pendingFiles}>
                {attachments.map((file) => (
                  <span className={styles.pendingChip} key={file.id}>
                    📎 {file.name}
                    <button
                      type="button"
                      aria-label={`${file.name}を添付から外す`}
                      onClick={() => removePendingAttachment(file)}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className={styles.composerToolbar}>
              <div className={styles.composerToolsLeft}>
                <button
                  className={styles.toolButton}
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={sending || uploading}
                >
                  {uploading ? "保存中…" : "＋ ファイルを添付"}
                </button>
                <button
                  className={`${styles.toolButton}${imageMode ? ` ${styles.toolButtonActive}` : ""}`}
                  type="button"
                  onClick={() => setImageMode((current) => !current)}
                  disabled={sending || uploading}
                >
                  {imageMode ? "← テキストに戻る" : "✦ 画像を作成"}
                </button>
                {imageMode && (
                  <button
                    className={`${styles.toolButton}${includePreviousImage ? ` ${styles.toolButtonActive}` : ""}`}
                    type="button"
                    aria-pressed={includePreviousImage}
                    title="直前に作成した画像データを送って修正・踏襲します（OFFなら画像入力トークンを節約できます）"
                    onClick={() => setIncludePreviousImage((current) => !current)}
                    disabled={sending || uploading}
                  >
                    {includePreviousImage ? "✓ 前の画像を引き継ぐ" : "前の画像を引き継ぐ"}
                  </button>
                )}
                <span className={styles.charCount}>{input.length.toLocaleString("ja-JP")} / 50,000</span>
              </div>
              {sending ? (
                <button
                  className={styles.stopButton}
                  type="button"
                  onClick={cancelSending}
                  aria-label="回答の作成を停止"
                  title="停止"
                >
                  <span className={styles.stopRing} aria-hidden="true" />
                  <span className={styles.stopSquare} aria-hidden="true" />
                </button>
              ) : (
                <button
                  className={styles.sendButton}
                  type="submit"
                  aria-label={imageMode ? "画像を作成" : "送信"}
                  disabled={uploading || (!input.trim() && (imageMode || !attachments.length)) || (!imageMode && !selectedModel)}
                >
                  ↑
                </button>
              )}
            </div>
          </form>
          <p className={styles.disclaimer}>
            このページではDLPを使いません。実在の個人情報は入力しないでください。添付・生成ファイルと履歴はGoogle Driveへ保存されます（生成内容は参考情報です）。
          </p>
        </div>
      </main>
    </div>
  );
}
