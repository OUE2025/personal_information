# Vercel 初期設定・デプロイ手順

このアプリをVercelの`personal_information`プロジェクトで動かすための手順です。Google Cloud連携を入れる前に、まずアクセス制限を有効にします。

## 1. GitHubリポジトリをVercelへ取り込む

1. Vercelにサインインし、利用するアカウント／Teamを選びます。
2. Team SettingsでDeployment Protectionを`All Deployments`、方式を`Vercel Authentication`にします。Hobbyを含む全プランで利用でき、Production URLもVercelアカウントでアクセス制限できます。
3. Dashboardの`Add New…` → `Project`を開き、GitHubから`OUE2025/personal_information`をImportします。GitHub連携にリポジトリアクセス許可が出たら、このリポジトリだけを許可します。
4. Project Nameを`personal_information`にします。
5. 設定を次のとおり確認します。

| 項目 | 値 |
| --- | --- |
| Framework Preset | Next.js（自動検出） |
| Root Directory | `./` |
| Install Command | 自動検出（`npm install`） |
| Build Command | 自動検出（`npm run build`） |
| Output Directory | 空欄（Next.jsの既定値） |
| Node.js Version | `22.x` |
| Function Region | Tokyo `hnd1`（リポジトリの`vercel.json`で指定） |

初回デプロイ後、Projectの`Settings` → `Security` → `Secure Backend Access with OIDC Federation`も有効にします。ここを有効にしないと、実行時にVercel OIDCトークンを取得できません。

この時点では環境変数をまだ登録せず、`Deploy`します。未設定状態はデモモードです。初回デプロイ後、`Settings` → `Deployment Protection`でProductionを含む`All Deployments`が有効か確認します。保護を確認してからGoogle Cloudの値を登録してください。

## 2. Google CloudからVercelへのDLP認証（Workload Identity Federation）

Sensitive Data Protection用の認証に長期サービスアカウントキーは使いません。VercelのOIDCトークンでWorkload Identity Federation (WIF) を設定します。公式手順は[VercelのGoogle Cloud接続ガイド](https://vercel.com/docs/oidc/gcp)を参照してください。

1. Google Cloud Consoleで`IAMと管理` → `Workload Identity Federation`からPoolとOIDC Providerを作成します。
2. ProviderのIssuer URLはVercel Teamに対応する`https://oidc.vercel.com/<TEAM_SLUG>`を指定し、属性マッピングに`google.subject = assertion.sub`を設定します。
3. Audienceはどちらか一方にそろえます。
   - Vercel標準Audienceを使う場合、ProviderのAllowed audiencesに`https://vercel.com/<TEAM_SLUG>`を設定し、Vercelの`GCP_AUDIENCE`は空欄にします。
   - Google推奨のProvider Default audienceを使う場合、Providerが発行するAudience URLをVercelの`GCP_AUDIENCE`にも設定します。
4. DLP用サービスアカウントを作り、WIFのPrincipalにそのサービスアカウントを偽装する`Workload Identity User`権限を与えます。Principalのsubjectは`owner:<TEAM_SLUG>:project:personal_information:environment:production`に限定します。
5. サービスアカウントにSensitive Data Protection利用権限を付けます。Cloud KMSでは、使用するCryptoKeyに対して復号権限だけを付けます。DLP APIのクォータプロジェクトを使うためのService Usage権限も確認します。
6. Google Cloud Consoleから次の値を控えます。値はGitHubへ登録しません。
   - Project Number
   - Service Account Email
   - Workload Identity Pool ID
   - Workload Identity Pool Provider ID
   - Provider Default audienceを選んだ場合は、そのAudience URL

ProviderのIssuer・Audienceと、Vercel側の設定が一致しないと認証できません。WIFの対象環境をPreviewにも広げる場合は、Preview用subjectを別途追加してください。最初はProductionだけに限定します。

## 3. Vercel Environment Variables

Projectの`Settings` → `Environment Variables`で、必要な項目を登録します。値をコードや`NEXT_PUBLIC_`変数に入れないでください。Google Cloudの環境変数ページにある`Sensitive`指定を使える場合、APIキーとラップ済み鍵はSensitiveとして登録します。

### Vertex AI（Production）

| 名前 | 設定内容 |
| --- | --- |
| `GOOGLE_CLOUD_PROJECT` | Vertex AIとDLPを使うGoogle Cloud Project ID |
| `GOOGLE_CLOUD_LOCATION` | Vertex AIのLocation。現在ローカルで使っている値 |
| `VERTEX_AI_MODEL` | 現在ローカルで使っているモデルID |
| `VERTEX_AI_API_KEY` | Vertex AI用APIキー。Secretとして登録 |

### Sensitive Data Protection（Production）

| 名前 | 設定内容 |
| --- | --- |
| `DLP_LOCATION` | DLPのLocation。KMS鍵のLocationと整合させる |
| `DLP_KMS_KEY_NAME` | Cloud KMS CryptoKeyの完全名 |
| `DLP_KMS_WRAPPED_KEY_B64` | Cloud KMSでラップしたAES鍵のBase64値。Secretとして登録 |
| `GCP_PROJECT_NUMBER` | WIFを作ったProject Number |
| `GCP_SERVICE_ACCOUNT_EMAIL` | DLP用サービスアカウントのメールアドレス |
| `GCP_WORKLOAD_IDENTITY_POOL_ID` | WIF Pool ID |
| `GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID` | WIF Provider ID |
| `GCP_AUDIENCE` | Provider Default audience使用時のみ設定。それ以外は空欄 |

次の2項目は任意です。未登録ならアプリの既定値を使います。

| 名前 | 既定値 |
| --- | --- |
| `DLP_INFO_TYPES` | `PERSON_NAME,DATE_OF_BIRTH,PHONE_NUMBER,EMAIL_ADDRESS,STREET_ADDRESS,ORGANIZATION_NAME` |
| `DLP_MIN_LIKELIHOOD` | `POSSIBLE` |

実際の値は、今の`.env.local`とGoogle Cloud Consoleの値からVercelの画面へ直接入力してください。`.env.local`のファイル自体をGitHubやVercelへアップロードしないでください。DLP認証はADCではなくVercel OIDC/WIFになります。

環境変数を保存した後、Productionを再デプロイします。既存のデプロイには追加した環境変数が反映されません。

### 共有ログイン（Production）

アプリ内ログインを使う場合、Projectの`Settings` → `Environment Variables`でProduction向けに次の3項目を追加します。

| 名前 | 設定内容 |
| --- | --- |
| `APP_LOGIN_ID` | 共有ログインID（例：`nursing-demo`） |
| `APP_LOGIN_PASSWORD` | 共有パスワード。十分に長く推測されにくい値を設定し、Secretとして登録 |
| `APP_SESSION_SECRET` | セッション署名用のランダム値。32文字以上。Secretとして登録 |

Windows PowerShellで署名用の値を作る場合は、次を1行ずつ実行します（PowerShell 5.1でも使える方法です）。最後に表示された文字列を`APP_SESSION_SECRET`へ設定します。

```powershell
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$bytes = New-Object byte[] 48
$rng.GetBytes($bytes)
[Convert]::ToBase64String($bytes)
$rng.Dispose()
```

3項目を保存したらProductionを再デプロイします。未設定・署名鍵が短い場合は、ログインを通さずAPIを利用できない状態になります。ログイン後のセッションCookieはHttpOnly・Secure（本番）・SameSite Strictで、7日後に失効します。IDとパスワードは1組を共有する方式です。共有パスワードは利用者間で個別管理できないため、変更した場合は全員に新しい値を安全な方法で案内してください。

## 4. 公開前の確認

1. ProjectのDeployment ProtectionがProductionを含む`All Deployments`になっていることを確認します。
2. `https://<deployment-domain>/api/status`を開き、`vertexConfigured`と`dlpConfigured`が`true`であることを確認します。レスポンスに秘密値は含まれません。
3. 架空メモだけを使ってマスキング、記録書生成、復元まで確認します。
4. VercelのFunctionsログで認証失敗・タイムアウトを確認します。入力本文やAPIキーをログへ貼らないでください。

VercelのDeployment Protectionも別途設定します。アプリ内ログインは共有ID・パスワードによるアクセス制限であり、個人単位の利用者識別や監査証跡を提供しません。実在する個人情報を扱う場合は組織の認証・監査要件も確認してください。

## 5. 以後の更新

`main`へpushすると、Git連携によりProductionの新しいDeploymentが始まります。Pull Requestや別ブランチはPreview Deploymentになります。Google CloudのWIF principalをProductionだけに絞ったままなら、Previewでは実API認証を行いません。

### 公式資料

- [VercelからGoogle CloudへOIDC接続](https://vercel.com/docs/oidc/gcp)
- [Vercel Environment Variables](https://vercel.com/docs/environment-variables/managing-environment-variables)
- [Vercel Deployment Protection](https://vercel.com/docs/deployment-protection)
- [VercelのNode.jsバージョン](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions)
- [Vercel Function Region](https://vercel.com/docs/functions/configuring-functions/region)

