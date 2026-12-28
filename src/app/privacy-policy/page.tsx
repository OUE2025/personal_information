import type { Metadata } from "next";
import { LogoutButton } from "@/components/logout-button";
import { ReturnToPreviousPage, SiteFooterLinks } from "@/components/site-footer-links";

export const metadata: Metadata = {
  title: "プライバシーポリシー | 個人情報をAIで",
  description: "個人情報をAIでアプリにおける情報の取得、利用、保存、外部サービスへの送信について説明します。",
};

export default function PrivacyPolicyPage() {
  return (
    <main className="legal-shell">
      <div className="legal-wrap">
        <header className="legal-topbar">
          <a className="legal-brand" href="/">個人情報をAIで</a>
          <nav className="legal-toplinks" aria-label="関連ページ">
            <a href="/terms-of-service?returnTo=%2Fprivacy-policy">利用規約</a>
            <a href="/login">ログイン</a>
            <LogoutButton />
          </nav>
        </header>
        <div className="legal-heading">
          <p>PRIVACY / DATA HANDLING</p>
          <h1>プライバシーポリシー</h1>
          <p className="legal-updated">制定日：2026年12月26日</p>
        </div>

        <aside className="legal-placeholder">
          <strong>公開前に運営者情報を記入してください。</strong><br />
          運営者名と問い合わせ先が未設定です。ページ末尾の「運営者・お問い合わせ先」を実際の情報に更新してから公開してください。
        </aside>

        <article className="legal-body">
          <section>
            <h2>1. 本ポリシーについて</h2>
            <p>「個人情報をAIで」（以下「本アプリ」）は、入力した文章やファイルの個人情報を検出・マスキングし、AIによる記録書草案の作成などを行うサンプルアプリです。本ポリシーは、本アプリが取り扱う情報、その利用目的、保存先および外部サービスへの送信について説明します。</p>
          </section>
          <section>
            <h2>2. 取り扱う情報</h2>
            <ul>
              <li><strong>入力情報：</strong>マスキング対象の文章、アップロードされたファイル、AIへのチャットメッセージ、添付ファイル、AIが生成した文章。</li>
              <li><strong>登録氏名：</strong>氏名登録機能に入力した姓・名。登録内容は利用中のブラウザーのローカルストレージに保存され、マスキング時に入力文章と一緒に処理サーバーへ送信されます。</li>
              <li><strong>Google認証情報：</strong>Google OAuthによる認証結果と、Google Driveへのアクセスに必要なトークン。本アプリはGoogle Driveのメールやファイル一覧全体を読み取る目的で利用しません。</li>
              <li><strong>技術情報：</strong>接続日時、IPアドレス、ブラウザー情報、リクエストの状態など。ホスティング事業者が運用・安全管理のために記録する場合があります。</li>
            </ul>
          </section>
          <section>
            <h2>3. 利用目的</h2>
            <ul>
              <li>ログイン、本人のGoogle Driveとの接続、チャット履歴の保存・表示・削除。</li>
              <li>入力内容から個人情報を検出し、マスキングまたは復元する処理。</li>
              <li>マスキング後の文章や添付ファイルをVertex AIへ送信し、回答や記録書草案を作成する処理。</li>
              <li>本アプリの保守、不正利用の防止、障害の調査および安全性の向上。</li>
            </ul>
          </section>
          <section>
            <h2>4. 外部サービスへの送信</h2>
            <p>本アプリは、機能を提供するため、次のサービスに情報を送信します。送信先での処理は各サービスの契約、規約およびプライバシーに関する説明に従います。</p>
            <ul>
              <li><strong>Google Cloud Sensitive Data Protection：</strong>マスキング、検出、トークンの復元に必要な文章・ファイルの内容と、登録氏名を送信します。</li>
              <li><strong>Google Cloud Vertex AI：</strong>チャット画面では入力した文章と添付ファイルを送信します。記録書作成画面では、マスキング後の文章を送信します。</li>
              <li><strong>Google Drive API：</strong>Googleでログインした場合、チャット履歴とチャットに添付したファイルを、本人のDrive内に作成する「Vertex AI チャット履歴」フォルダへ保存します。権限は本アプリが作成・利用するファイルに限定する `drive.file` を要求します。</li>
              <li><strong>Vercel：</strong>本アプリの配信とサーバー処理に利用します。入力内容は処理のためアプリサーバーを通過します。</li>
            </ul>
            <p>Google Cloudの処理時の保存、ログ、処理地域などは、利用するGoogle Cloudサービスとプロジェクト設定に適用される条件に従います。本アプリ運営者がGoogle Cloud内部の保持や処理地域を一律に保証するものではありません。</p>
          </section>
          <section>
            <h2>5. 保存期間と削除</h2>
            <ul>
              <li>マスキング画面で処理した原文・ファイルは、本アプリのデータベースには保存しません。処理中はサーバー上で一時的に取り扱い、応答後に本アプリ側で保持しません。</li>
              <li>登録氏名は、登録したブラウザーのローカルストレージに残ります。設定画面で削除するか、ブラウザーのサイトデータを消去してください。</li>
              <li>チャット履歴と添付ファイルは、本人が削除するまで本人のGoogle Driveに保存されます。チャット画面から履歴を削除すると、履歴とその添付ファイルをDrive APIで完全削除します。</li>
              <li>ログインセッションは3時間で失効します。Driveの認証情報は暗号化したHttpOnly Cookieで扱い、ログアウト時にCookieを削除します。</li>
              <li>VercelおよびGoogle Cloudの運用ログ等は、各事業者の設定・規約に基づく期間保存される場合があります。</li>
            </ul>
          </section>
          <section>
            <h2>6. 安全管理</h2>
            <p>本アプリは、通信の保護、アクセス制御、認証情報の暗号化など、実装された安全管理策を用います。ただし、インターネット通信や外部サービスを含むため、情報の漏えい・消失が起きないことを保証するものではありません。実在する患者・利用者の情報を扱う場合は、所属組織の承認と安全管理手順を確認してください。</p>
          </section>
          <section>
            <h2>7. 開示・訂正・削除等のお問い合わせ</h2>
            <p>本アプリが保有する情報についての開示、訂正、利用停止その他の相談は、下記の運営者・お問い合わせ先へご連絡ください。Google Drive内のチャット履歴は、アプリまたはGoogle Driveから本人が削除できます。</p>
          </section>
          <section>
            <h2>8. 改定</h2>
            <p>本アプリの機能、利用する外部サービスまたは法令等の変更に応じて、本ポリシーを改定することがあります。重要な変更は本ページに掲載します。</p>
          </section>
          <section>
            <h2>運営者・お問い合わせ先</h2>
            <p>運営者：<strong>［運営者名を記入］</strong></p>
            <p>お問い合わせ先：<strong>［連絡用メールアドレスまたは問い合わせ窓口を記入］</strong></p>
          </section>
        </article>
        <footer className="legal-footer"><span>© 個人情報をAIで</span><SiteFooterLinks /><ReturnToPreviousPage /></footer>
      </div>
    </main>
  );
}
