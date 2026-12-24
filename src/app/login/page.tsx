"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const router = useRouter();
  const [id, setId] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, password }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "ログインできませんでした。");
        return;
      }
      const next = new URLSearchParams(window.location.search).get("next");
      router.replace(next?.startsWith("/") && !next.startsWith("//") ? next : "/");
      router.refresh();
    } catch {
      setError("通信に失敗しました。時間をおいて再度お試しください。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="login-card" aria-labelledby="login-title">
        <p className="login-eyebrow">VISIT NURSING / PRIVATE ACCESS</p>
        <h1 id="login-title">ログイン</h1>
        <p className="login-intro">利用するには、共有IDとパスワードを入力してください。</p>
        <form className="login-form" onSubmit={submit}>
          <label htmlFor="login-id">ID</label>
          <input id="login-id" name="id" autoComplete="username" required value={id} onChange={(event) => setId(event.target.value)} />
          <label htmlFor="login-password">パスワード</label>
          <input id="login-password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
          {error && <p className="login-error" role="alert">{error}</p>}
          <button className="button button-primary login-submit" type="submit" disabled={busy}>
            {busy ? "確認しています…" : "ログインする"}
            {!busy && <span aria-hidden="true">→</span>}
          </button>
        </form>
        <p className="login-footnote">認証後のセッションは7日間有効です。</p>
      </section>
    </main>
  );
}

