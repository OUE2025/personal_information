import type { Metadata } from "next";
import { LogoutButton } from "@/components/logout-button";
import { ReturnToPreviousPage, SiteFooterLinks } from "@/components/site-footer-links";

export const metadata: Metadata = {
  title: "利用規約 | 個人情報をAIで",
  description: "個人情報をAIでアプリの利用条件を定めます。",
};

export default function TermsOfServicePage() {
  return (
    <main className="legal-shell">
      <div className="legal-wrap">
        <header className="legal-topbar">
          <a className="legal-brand" href="/">個人情報をAIで</a>
          <nav className="legal-toplinks" aria-label="関連ページ">
            <a href="/privacy-policy?returnTo=%2Fterms-of-service">プライバシーポリシー</a>
            <a href="/login">ログイン</a>
            <LogoutButton />
          </nav>
        </header>
        <div className="legal-heading">
          <p>TERMS / SERVICE USE</p>
          <h1>利用規約</h1>
          <p className="legal-updated">制定日：2026年12月26日</p>
        </div>

        <aside className="legal-placeholder">
          <strong>公開前に運営者情報を記入してください。</strong><br />
          ページ末尾の運営者名・問い合わせ先を実際の情報に更新してください。内容が実際の運用と一致することも確認してください。
        </aside>

        <article className="legal-body">
          <section>
            <h2>1. 本規約について</h2>
            <p>この利用規約（以下「本規約」）は、「個人情報をAIで」（以下「本アプリ」）の利用条件を定めます。利用者は、本規約およびプライバシーポリシーを確認したうえで本アプリを利用してください。</p>
          </section>
          <section>
            <h2>2. 本アプリの位置づけ</h2>
            <p>本アプリは、個人情報の検出・マスキング、AIによる文章や記録書草案の作成を試すためのサンプルです。医療・介護の判断、診断、看護記録の正式作成、法令・組織基準への適合を保証するサービスではありません。</p>
            <p>生成文、検出結果およびマスキング結果には誤りや漏れが含まれる場合があります。利用者は、結果を必ず確認し、業務で使う前に所属組織の責任者や手順に照らして判断してください。</p>
          </section>
          <section>
            <h2>3. アカウントとGoogle Drive</h2>
            <p>本アプリは共有ID・パスワード、またはGoogleアカウントによるログインを提供します。ログイン情報を適切に管理し、第三者と共有しないでください。</p>
            <p>Googleログインでは、利用者が許可した範囲でGoogle Drive APIを使用します。チャット履歴および添付ファイルは、利用者自身のDriveに作成する専用フォルダへ保存されます。利用者は本アプリのチャット画面から履歴を削除でき、Google Drive上でも管理できます。</p>
          </section>
          <section>
            <h2>4. 入力情報と外部サービス</h2>
            <p>入力内容は機能に応じてGoogle Cloud Sensitive Data Protection、Google Cloud Vertex AI、Google Driveおよび本アプリのホスティング事業者へ送信されます。チャット画面の文章と添付ファイルはVertex AIへ送信され、チャットの内容はDriveに保存されます。記録書作成画面では、マスキング処理後の文章をVertex AIへ送ります。</p>
            <p>利用者は、入力内容を送信する権限を有し、必要な本人同意や組織内承認を得ていることを確認してください。実在する個人の情報や機密情報を入力する場合は、所属組織が本アプリ、Google Cloud、Google DriveおよびVercelの利用を承認していることを事前に確認してください。</p>
          </section>
          <section>
            <h2>5. 禁止事項</h2>
            <ul>
              <li>法令、本規約または所属組織の規程に違反する目的で利用すること。</li>
              <li>本人の同意や必要な権限なく、第三者の個人情報・機密情報を送信すること。</li>
              <li>本アプリ、外部サービスまたは他の利用者の運用を妨害し、脆弱性を悪用すること。</li>
              <li>認証情報を不正に取得・使用し、または本アプリを使って第三者のDriveデータへ不正にアクセスすること。</li>
              <li>本アプリの画面や生成結果を、運営者の承諾なく本アプリの公式見解であるかのように表示すること。</li>
            </ul>
          </section>
          <section>
            <h2>6. 知的財産権</h2>
            <p>本アプリのプログラム、画面、説明文等に関する権利は、運営者または正当な権利者に帰属します。利用者が入力した情報についての権利は、利用者または正当な権利者に留保されます。利用者は本アプリの機能提供に必要な範囲で、入力内容が外部サービスへ送信されることを了承するものとします。</p>
          </section>
          <section>
            <h2>7. 提供の変更・停止</h2>
            <p>運営者は、保守、障害、外部サービスの変更、安全上の理由その他必要がある場合、本アプリの全部または一部を変更・停止することがあります。</p>
          </section>
          <section>
            <h2>8. 免責と責任</h2>
            <p>本アプリはサンプルとして提供され、正確性、完全性、継続利用、特定目的への適合性を保証しません。AIの出力やマスキング結果を確認せずに利用したことによる損害について、運営者は責任を負いません。ただし、適用法令上免責が認められない場合、または運営者の故意・重過失による場合はこの限りではありません。</p>
            <p>Google Cloud、Google Drive、Vercel等の外部サービスの停止、仕様変更、利用条件およびデータ処理については、各サービス提供者の規約が適用されます。</p>
          </section>
          <section>
            <h2>9. 本規約の変更</h2>
            <p>運営者は、必要に応じて本規約を変更できます。変更後の規約は本ページに掲載した時点から適用します。</p>
          </section>
          <section>
            <h2>10. 準拠法・管轄</h2>
            <p>本規約は日本法に準拠します。本アプリの利用に関して紛争が生じた場合、法令上認められる範囲で、運営者所在地を管轄する裁判所を第一審の合意管轄裁判所とします。</p>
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
