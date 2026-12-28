"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { MAX_REGISTERED_NAME_LENGTH, MAX_REGISTERED_NAMES, REGISTERED_NAMES_STORAGE_KEY, parseStoredRegisteredNames, type RegisteredNameEntry } from "@/lib/registered-names";
import { LogoutButton } from "@/components/logout-button";
import { SiteFooterLinks } from "@/components/site-footer-links";

export default function RegisteredNamesSettingsPage() {
  const [names, setNames] = useState<RegisteredNameEntry[]>([]);
  const [surname, setSurname] = useState("");
  const [givenName, setGivenName] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    try {
      const raw = localStorage.getItem(REGISTERED_NAMES_STORAGE_KEY);
      if (raw) {
        setNames(parseStoredRegisteredNames(JSON.parse(raw)));
      }
    } catch {
      setMessage("保存済みの登録氏名を読み込めませんでした。");
    } finally {
      setLoaded(true);
    }
  }, []);

  function save(nextNames: RegisteredNameEntry[]) {
    setNames(nextNames);
    localStorage.setItem(REGISTERED_NAMES_STORAGE_KEY, JSON.stringify(nextNames));
    setMessage(`${nextNames.length}組をこのブラウザーに保存しました。`);
  }

  function addName() {
    const nextSurname = surname.trim();
    const nextGivenName = givenName.trim();
    if (!nextSurname) {
      setMessage("姓を入力してください。名だけでは登録できません。");
      return;
    }
    if (nextSurname.length > MAX_REGISTERED_NAME_LENGTH || nextGivenName.length > MAX_REGISTERED_NAME_LENGTH) {
      setMessage(`姓と名はそれぞれ${MAX_REGISTERED_NAME_LENGTH}文字以内で入力してください。`);
      return;
    }
    const entry = { surname: nextSurname, givenName: nextGivenName };
    if (names.some((current) => current.surname === entry.surname && current.givenName === entry.givenName)) {
      setMessage("この氏名は登録済みです。");
      return;
    }
    const next = [...names, entry];
    if (next.length > MAX_REGISTERED_NAMES) {
      setMessage(`登録できるのは${MAX_REGISTERED_NAMES}件までです。`);
      return;
    }
    save(next);
    setSurname("");
    setGivenName("");
  }

  return (
    <main className="page-shell names-settings-shell">
      <header className="topbar">
        <Link className="brand" href="/" aria-label="記録書作成へ戻る">
          <span className="brand-mark" aria-hidden="true"><span /></span>
          <span className="brand-text"><strong>訪問看護</strong><small>記録の下書き支援</small></span>
        </Link>
        <nav className="topbar-meta" aria-label="ページ"><Link className="chat-demo-link" href="/file-mask">ファイルマスキングへ</Link><LogoutButton /></nav>
      </header>

      <section className="names-settings-card">
        <p className="overline">SETTINGS / LOCAL BROWSER STORAGE</p>
        <h1>登録氏名</h1>
        <p className="names-settings-lede">登録した氏名はこのブラウザーに保存され、記録書作成とファイルマスキングで使われます。</p>
        <div className="names-name-fields">
          <label><span>姓</span><input value={surname} onChange={(event) => setSurname(event.target.value)} maxLength={MAX_REGISTERED_NAME_LENGTH} placeholder="例：山田" /></label>
          <label><span>名（任意）</span><input value={givenName} onChange={(event) => setGivenName(event.target.value)} maxLength={MAX_REGISTERED_NAME_LENGTH} placeholder="例：太郎" /></label>
        </div>
        <p className="names-settings-note">姓は必須です。名だけでは登録できません。</p>
        <div className="names-settings-actions">
          <button className="button button-primary" type="button" onClick={addName} disabled={!loaded || !surname.trim()}>登録して保存</button>
          <span>{names.length} / {MAX_REGISTERED_NAMES} 組</span>
        </div>
        <div className="names-settings-privacy">
          <strong>保存と送信について</strong>
          <p>登録内容はこのブラウザーの保存領域に保存され、暗号化されません。マスキング時には検出用辞書としてアプリサーバー経由でSensitive Data Protectionへ送信されます。Vertex AIには登録リストを送りません。ブラウザーのサイトデータを消去すると登録も消えます。</p>
        </div>
        <div className="names-settings-list-heading"><h2>登録済み</h2><button type="button" className="names-clear-button" disabled={!loaded || names.length === 0} onClick={() => save([])}>すべて削除</button></div>
        {names.length ? <ul className="names-settings-list">{names.map((name, index) => <li key={`${name.surname}-${name.givenName}-${index}`}><span>{name.givenName ? `${name.surname} ${name.givenName}` : `${name.surname}${name.legacyUnsplit ? "（旧形式・要確認）" : "（姓のみ）"}`}</span><button type="button" aria-label={`${name.surname} ${name.givenName}を削除`} onClick={() => save(names.filter((_, currentIndex) => currentIndex !== index))}>削除</button></li>)}</ul> : <p className="names-empty">登録氏名はありません。</p>}
        {message && <p className="names-settings-message" role="status">{message}</p>}
        <p className="names-settings-note">姓だけでも登録できます。名を入力した場合は、姓と名の間がスペースなし・半角スペース・全角スペースの表記を自動で作ります。名だけの登録はできません。1文字の姓は、敬称や氏名ラベルが付いた場合に自動検出します。</p>
      </section>
      <footer className="page-footer settings-footer"><SiteFooterLinks /></footer>
    </main>
  );
}
