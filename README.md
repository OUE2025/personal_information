# 訪問看護記録書 作成サンプル

作業者のテキストメモから訪問看護記録書 I・II を作る Next.js + TypeScript のサンプルです。OCRは使いません。Sensitive Data Protectionで個人情報を可逆トークン化し、Vertex AIへ送る直前にトークンを一時識別子へ置き換えます。Vertex AIの草案を確認した後、Sensitive Data Protectionで元の値へ戻します。

## 処理の流れ

1. 作業者が自由記述メモを入力します。サンプルには架空データだけを使います。
2. **Sensitive Data Protection** が検出した氏名、住所、電話番号などをCloud KMSでラップしたAES鍵による決定論的暗号化トークンへ変換します。検出結果とマスキング後の文章を画面で確認します。
3. 作業者がVertex AIへ送る文章を目視確認します。上段には実際のトークン付き文章、下段にはトークンを`●●●`に置き換えた確認用文章を表示します。置換漏れがあれば下段で該当箇所を選択して種類を指定し、その範囲だけをSensitive Data Protectionで再マスキングできます。再マスキングできない場合は削除して「未記載」にします。削除した値は復元しません。下段は表示用で、AIには送信しません。生成直前にもサーバーがマスキング処理を行います。
4. サーバーがDLPトークンをリクエスト内だけで使う一時識別子に置き換えてから **Vertex AI** へ送ります。Vertex AIはJSON形式で記録書 I・II を作ります。サーバーは応答中の一時識別子を対応するDLPトークンに戻し、草案を画面に返します。
5. 作業者が草案を確認・編集し、個人情報の復元を承認します。サーバーが草案中の有効なDLPトークンだけを **Sensitive Data Protection** へ渡し、元の値へ戻して完成版を作ります。

復元にはトークン作成時と同じCloud KMS鍵、ラップ済みAES鍵、サロゲート情報が必要です。DLPが検出してトークン化した値は、Vertex AIへ送る前に一時識別子へ置き換えます。DLPが検出できなかった個人情報は文章に残る可能性があるため、AIへ送信する前に作業者が確認します。一時識別子が変形・欠落した場合は対応表にない値として復元せず、要確認表示にします。暗号部分が同じで型名だけが変形した場合は、元の入力にある暗号部分と照合して正式なトークンへ戻します。完成版には個人情報が含まれるため、保存・共有先に注意してください。

## 実装方法

### 共有ログイン

アプリ画面とAPIは共有ID・パスワードで保護されます。`APP_LOGIN_ID`、`APP_LOGIN_PASSWORD`、32文字以上の`APP_SESSION_SECRET`を環境変数へ設定してください。ログインセッションは署名付きHttpOnly Cookieで管理し、7日後に失効します。Production環境の設定手順は[VERCEL_SETUP.md](./VERCEL_SETUP.md)を参照してください。

### アプリ内の処理

| 段階 | 実装 | 内容 |
| --- | --- | --- |
| 状態表示 | `GET /api/status` | APIキー・プロジェクトID・DLP鍵設定の有無を返します。Google APIへの疎通成功を保証するものではありません。 |
| 検査・マスキング | `POST /api/deidentify`、`src/lib/pii.ts` | ADCでSensitive Data Protection APIを呼び、Inspectで検出内容を集計してから、CryptoDeterministicConfigで置換します。 |
| 置換漏れの再マスキング | `POST /api/remask-selection` | 人が選択した範囲だけを再検査し、対応する情報種別のDLPトークンに置換します。既存トークンはAPIへ送り直しません。種類を判定できない情報は削除して「未記載」にします。 |
| 生成前の再マスキング | `POST /api/generate-report` | Vertex AI呼び出しの直前に未マスキング箇所をもう一度DLP変換します。既存トークンは一時保護文字列に置き換えてから再検査し、完全一致で元へ戻します。 |
| AI用一時識別子 | `protectSurrogateTokensForModel` | 暗号化トークンを連番の一時識別子へ置換します。対応表はサーバーのリクエスト中だけ保持し、API応答やログには含めません。 |
| 記録書生成 | `POST /api/generate-report` | `@google/genai`のVertex AI接続でJSON形式の記録書 I・II を生成します。出力上限は8,192トークンです。 |
| 草案の確認 | `src/app/page.tsx` | 2種類の草案を人が確認・編集します。AI生成結果は医療記録の完成品として自動採用しません。 |
| 個人情報復元 | `POST /api/reidentify` | 承認後にDLPのSurrogate検査と同じ暗号設定で復元します。入力前後で未知・変形トークンを除外し、復元後にも残存トークンを検査します。 |

### DLPトークンの保護と復元

1. DLPのサロゲート形式は`INFO_TYPE_TOKEN(文字数):暗号文字列`です。日本語の氏名や住所も暗号文字列として置換されます。
2. サーバーはVertex AI送信前に各トークンを`[[DLP_TOKEN_0001]]`のような一時識別子へ変えます。Vertex AIは元の暗号文字列を見ません。
3. Vertex AIの応答を受け取ると、リクエスト内の対応表に完全一致する識別子だけを元のDLPトークンへ戻します。存在しない・壊れた識別子は復元しません。
4. DLPトークンが文章中で区切りなしに連結されても、次の`*_TOKEN(数字):`を境界として分割します。
5. AIが型名を変えても暗号文字列が元の入力と完全一致する場合は、元の正式なDLPトークンに正規化します。暗号文字列も変わっている場合は、推測して復元せず要確認表示にします。
6. Sensitive Data Protectionの復元後に、元の入力で確認できないトークン風文字列が残っていないか最終確認します。
7. Vertex AI直前の再検査では、既存のDLPトークンを一時保護文字列に置き換えます。検査後に保護文字列を完全一致で戻し、既存トークンの一部が再検出・変形されるのを防ぎます。

この処理は生成AIによる識別子の改変を技術的に抑え、誤ったDLPリクエストを防ぎます。AIが既知の一時識別子を文中の別の位置に複製する可能性までは排除できないため、復元前の人による確認を残しています。

### APIの役割

- `src/app/api/deidentify/route.ts`: 入力検証、DLP検査・マスキング、デモモードの選択。
- `src/app/api/remask-selection/route.ts`: 作業者が指定した文字列だけを、種類別の可逆DLPトークンに置換。
- `src/app/api/generate-report/route.ts`: 再マスキング、一時識別子化、Vertex AI呼び出し、JSON検証、トークン正規化。
- `src/app/api/reidentify/route.ts`: 承認確認、未知トークン除去、DLP復元、復元後の最終確認。
- `src/app/api/chat/route.ts`: Vertex AI単体のチャット。DLPマスキングは行いません。
- `src/lib/pii.ts`: DLP REST API、ADC/WIF認証、暗号変換、トークン境界処理。

## Google Cloudとローカル環境の設定

### 1. Google CloudプロジェクトとAPI

利用するプロジェクトで次のAPIを有効にします。

- Vertex AI API
- Sensitive Data Protection API (`dlp.googleapis.com`)
- Cloud KMS API (`cloudkms.googleapis.com`)

APIを有効にしたプロジェクトIDと`GOOGLE_CLOUD_PROJECT`を一致させます。DLPリクエストにはクォータプロジェクトを明示する`x-goog-user-project`ヘッダーも付けています。APIを有効にしたのに`SERVICE_DISABLED`となる場合は、APIを有効にしたプロジェクトと実行時のプロジェクトIDが同じか確認してください。

### 2. Cloud KMS鍵とラップ済みAES鍵

Google公式の[ラップ済み鍵の作成手順](https://docs.cloud.google.com/sensitive-data-protection/docs/create-wrapped-key)に沿って進めます。

1. `GOOGLE_CLOUD_PROJECT`のプロジェクトにCloud KMS鍵リングと対称暗号鍵を作成します。
2. DLP用のランダムなAES鍵を生成します。実際のAES鍵そのものは`.env.local`やリポジトリに保存しません。
3. AES鍵をBase64にし、Cloud KMSの`encrypt`操作でラップします。
4. KMSの応答に含まれる`ciphertext`を`DLP_KMS_WRAPPED_KEY_B64`へ設定します。
5. 完全な鍵リソース名を`DLP_KMS_KEY_NAME`へ設定します。
6. `DLP_LOCATION`はDLP APIのロケーションにし、Cloud KMS鍵も`global`または同じロケーションにします。このサンプルではKMS鍵のプロジェクトも`GOOGLE_CLOUD_PROJECT`と同じであることを検証します。

Sensitive Data Protectionの[決定論的暗号化](https://docs.cloud.google.com/sensitive-data-protection/docs/transformations-reference)は、同じ鍵と入力値から同じトークンを作り、サロゲート注釈を使って復元できます。鍵やラップ済み鍵を変更すると、以前のトークンを復元できなくなります。

### 3. ローカルのOAuth認証

Sensitive Data ProtectionとCloud KMSには、Vertex AI APIキーではなくGoogle Cloud OAuth認証を使います。Google Cloud CLIをインストールした後、PowerShellでApplication Default Credentials (ADC) を設定します。

```powershell
gcloud auth application-default login
gcloud auth application-default set-quota-project YOUR_PROJECT_ID
```

PowerShellで`gcloud.ps1`が実行ポリシーによりブロックされる場合は、実行ポリシーを変更せず、Cloud SDKの`gcloud.cmd`を直接実行します。

```powershell
& "$env:LOCALAPPDATA\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd" auth application-default login
& "$env:LOCALAPPDATA\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd" auth application-default set-quota-project YOUR_PROJECT_ID
```

実行サービスアカウントにはSensitive Data Protectionの利用権限と、指定したCloud KMS鍵で復号する権限を付けます。権限不足の場合はKMSの`PERMISSION_DENIED`になります。

### 4. Vertex AIのAPIキーと環境変数

Vertex AI用APIキーはDLPのOAuth認証とは別です。`.env.local`の次の値を設定します。APIキーはサーバー専用の`VERTEX_AI_API_KEY`に置き、`NEXT_PUBLIC_`を付けません。

```dotenv
GOOGLE_CLOUD_PROJECT=your-project-id
GOOGLE_CLOUD_LOCATION=asia-northeast1
VERTEX_AI_MODEL=利用可能なGeminiモデルID
VERTEX_AI_API_KEY=Vertex AI用APIキー
DLP_LOCATION=asia-northeast1
DLP_KMS_KEY_NAME=projects/your-project-id/locations/asia-northeast1/keyRings/your-ring/cryptoKeys/your-key
DLP_KMS_WRAPPED_KEY_B64=Cloud KMSでラップしたAES鍵のciphertextをBase64で設定
DLP_INFO_TYPES=PERSON_NAME,DATE_OF_BIRTH,PHONE_NUMBER,EMAIL_ADDRESS,STREET_ADDRESS,ORGANIZATION_NAME
DLP_MIN_LIKELIHOOD=POSSIBLE
```

設定名と空の初期値は[`.env.example`](./.env.example)を参照してください。`.env.local`はGitへ登録しません。設定後にNext.jsを再起動します。

### 5. Vercelで動かす場合

VercelではローカルADCを使えないため、Workload Identity Federation (WIF) を使います。Google CloudにWorkload Identity Pool/Providerと専用サービスアカウントを作り、VercelのOIDCトークンによる偽装を許可します。Pool/Provider IDなどの変数は`.env.example`を参照してください。WIFの具体的な設定は[Google Cloud向けVercel OIDC手順](https://vercel.com/docs/oidc/gcp)に従います。

`.env.local`の秘密値はVercel Environment VariablesのSecretとして設定し、変更後に再デプロイします。Preview環境はアクセス保護を有効にしてください。

## ここまでに修正した不具合

| 症状 | 原因 | 対応 |
| --- | --- | --- |
| PowerShellで`gcloud auth application-default login`が実行できない | `gcloud.ps1`がPowerShell実行ポリシーでブロックされた | SDKの`gcloud.cmd`を直接呼ぶ方法を追加。実行ポリシーは変更しません。 |
| DLP APIを有効にしても`SERVICE_DISABLED`になる | API有効化プロジェクトとクォータプロジェクトの不一致・指定漏れ | `GOOGLE_CLOUD_PROJECT`確認と`x-goog-user-project`ヘッダーを追加。ADCのクォータプロジェクト設定も案内。 |
| DLPのdeidentifyが`INVALID_ARGUMENT`になる | deidentifyリクエストで受け付けられない`maxFindingsPerRequest`をinspect設定に含めていた | inspect専用の制限とdeidentify用のinspect設定を分離。 |
| 復元時にトークンを認識しない | 生成時と復元時のサロゲートInfoType名が不一致 | `*_TOKEN`名と同じ名前を復元時の検出・暗号設定に使う。 |
| Vertex AIの記録書作成が失敗する | 4,096トークンでJSON出力が`MAX_TOKENS`終了 | 上限を8,192に増やし、上限到達時は原因の分かるエラーを返す。 |
| Vertex AIの生成後に復元が`400 INVALID_ARGUMENT`になる | AIがDLPトークンを変形・追加し、不正なトークンがDLPへ渡った | Vertex AIへ送る前にトークンを一時識別子化し、対応表にあるものだけ戻す。API前後でも未知トークンを除去。 |
| 手動マスキング後に複数トークンの復元が`400 INVALID_ARGUMENT`になる | Vertex AI直前の再検査が既存DLPトークンの一部を再検出し、トークンを変形させていた | 再検査の前に既存トークンを一時保護し、検査後に完全一致で戻す。保護文字列が変わった場合はVertex AIへ送信しない。 |
| 住所トークンが`要確認`のまま残る、連結トークンを誤認する | DLPトークンが区切りなしで並び、正規表現が後続トークンまで暗号文字列として読んでいた | 次の`*_TOKEN(数字):`を境界として分割。型名が変わっても暗号部分が完全一致する場合、元の正規トークンへ戻す。 |

古い草案はブラウザーの画面状態に残ることがあります。トークン処理を変更した後は、画面を再読み込みし「最初からやり直す」からマスキング、生成、復元をやり直してください。暗号文字列自体が変わっている場合は安全のため自動復元しません。

## ローカル起動

Node.js 22以降とnpmを使います。

```powershell
npm install
Copy-Item .env.example .env.local
npm run dev
```

`http://localhost:3000` を開きます。Google Cloudの設定前は、デモ用置換と草案を使います。画面にデモ処理と表示され、Google APIは呼びません。デモの復元もローカル置換表によるシミュレーションです。

初期メモの「確認テスト用の書き残し」には、ふりがな、口頭表記の電話番号、説明的な住所を意図的に残しています。マスキング後の確認画面で該当箇所だけを選択し、種類を選んで再マスキングする操作、または「未記載」にして復元対象外にする操作を試せます。デモモードでは架空の置換表で、DLP設定時はSensitive Data Protectionで処理します。

### Vertex AIチャットだけを試す

`http://localhost:3000/chat` を開くと、Vertex AIと会話するデモを利用できます。記録書作成フローやSensitive Data Protectionは呼び出さず、`.env.local`に設定した`VERTEX_AI_API_KEY`、`GOOGLE_CLOUD_PROJECT`、`GOOGLE_CLOUD_LOCATION`、`VERTEX_AI_MODEL`を共用します。APIキーまたはプロジェクトIDが未設定の場合は、画面にエラーを表示します。

このチャットでは文章をマスキングせず、そのままVertex AIへ送ります。実在する患者・家族・職員の個人情報や機密情報を入力しないでください。会話はブラウザーを開いている間だけ画面のメモリーに保持し、保存機能はありません。

## 重要な制約

- すべてのサンプル情報は架空です。実在する患者・家族・職員の情報を入力しないでください。
- DLPが日本語の氏名や住所などを検出しないことがあります。Vertex AIへ送信する前に人が確認します。
- DLPトークンはAI用一時識別子に置き換えますが、AIが既知の識別子を別の箇所に複製する可能性まではなくせません。復元前に草案を確認してください。
- AIが識別子を削除したり、暗号文字列を変えたりすると自動復元できません。その場合は要確認表示を残し、元の情報を推測して補いません。
- DLPやVertex AIへの本文、APIキーはアプリのデータベースへ保存しません。エラー応答に本文や秘密値を含めません。
- 生成物は草案であり、医療上の判断や正式記録への転記は担当者が確認します。
- 実データ運用に必要な組織承認、契約、アクセス制御、監査、地域要件は別途整備が必要です。

## 開発コマンド

```powershell
npm run dev
npm run lint
npm run build
```

## 参考

- [Sensitive Data Protectionでテキストをトークン化・復元](https://docs.cloud.google.com/sensitive-data-protection/docs/inspect-sensitive-text-deidentify)
- [Sensitive Data Protectionの認証](https://docs.cloud.google.com/sensitive-data-protection/docs/auth)
- [VercelからGoogle CloudへOIDC接続](https://vercel.com/docs/oidc/gcp)
- [Google Gen AI SDK](https://docs.cloud.google.com/gemini/platform/models/sdks)
- [仕様案](./仕様案.md)
- [実装計画](./実装計画.md)

Vercelプロジェクトの初期設定、環境変数、Deployment Protectionの手順は[VERCEL_SETUP.md](./VERCEL_SETUP.md)を参照してください。

