"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { RegisteredNamesMenu } from "@/components/registered-names-menu";
import type { VertexChatModel } from "@/lib/vertex-chat";

type Message = { role: "user" | "model"; text: string; modelName?: string };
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
  const selectedModel = modelList?.models?.find(({ id }) => id === modelId);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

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

  function reloadModels() {
    setModelList(null);
    setModelLoadAttempt((attempt) => attempt + 1);
  }

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, sending]);

  async function send(event?: FormEvent, preset?: string) {
    event?.preventDefault();
    const text = (preset ?? input).trim();
    if (!text || sending || !selectedModel) return;
    const nextMessages: Message[] = [...messages, { role: "user", text }];
    if (nextMessages.length > 40) {
      setError("この会話の上限です。「新しい会話」から続けてください。");
      return;
    }
    setMessages(nextMessages);
    setInput("");
    setError("");
    setSending(true);
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: nextMessages, model: selectedModel.id }),
      });
      const result = await response.json() as { reply?: string; error?: string };
      if (!response.ok || !result.reply) throw new Error(result.error || "返答を受け取れませんでした。");
      setMessages([...nextMessages, { role: "model", text: result.reply, modelName: selectedModel.name }]);
    } catch (cause) {
      setMessages(messages);
      setInput(text);
      setError(cause instanceof Error ? cause.message : "Vertex AIへ接続できませんでした。");
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  function startNewChat() {
    setMessages([]);
    setError("");
    setInput("");
    inputRef.current?.focus();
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
              placeholder="メッセージを入力…（Enterで送信、Shift + Enterで改行）"
              aria-label="Vertex AIへのメッセージ"
              maxLength={12_000}
              rows={2}
              disabled={sending}
            />
            <div className="chat-compose-foot"><span>{input.length.toLocaleString("ja-JP")} / 12,000</span><div>
              {messages.length > 0 && <button className="chat-clear" type="button" onClick={startNewChat} disabled={sending}>新しい会話</button>}
              <button className="button button-primary chat-send" type="submit" disabled={sending || !input.trim() || !selectedModel}>{sending ? <><span className="spinner" />送信中</> : <>送信 <span aria-hidden="true">↑</span></>}</button>
            </div></div>
          </form>
          <p className="chat-footnote">会話はこの画面を開いている間だけ保持されます。Vertex AIの利用条件・データ取扱いはGoogle Cloudの設定に従います。</p>
        </div>
      </section>
      <footer className="page-footer chat-footer"><div><span className="footer-rule" /><span>VERTEX AI ONLY · NO DLP · NO FILE UPLOAD</span></div><p>生成内容は参考情報です。必要に応じて内容を確認してください。</p></footer>
    </main>
  );
}
