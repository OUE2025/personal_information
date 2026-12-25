import { ExternalAccountClient, GoogleAuth } from "google-auth-library";
import { getVercelOidcToken } from "@vercel/oidc";
import type { Finding } from "@/lib/sample";

export const infoTypeNames = [
  "PERSON_NAME", "DATE_OF_BIRTH", "PHONE_NUMBER", "EMAIL_ADDRESS", "STREET_ADDRESS", "ORGANIZATION_NAME",
  "JAPAN_BANK_ACCOUNT", "JAPAN_INDIVIDUAL_NUMBER", "CREDIT_CARD_NUMBER",
] as const;
const customInfoTypeNames = [
  "JP_PHONE_CUSTOM", "JP_POSTAL_CODE", "JP_WAREKI_DATE", "JP_BANK_7DIGITS", "JP_NAME_HONORIFIC", "REGISTERED_NAMES",
] as const;
const REQUIRED_INFO_TYPES = ["JAPAN_BANK_ACCOUNT", "JAPAN_INDIVIDUAL_NUMBER", "CREDIT_CARD_NUMBER"] as const;
const SURROGATE_NAMES: Record<string, string> = {
  JP_PHONE_CUSTOM: "PHONE_NUMBER_TOKEN",
  JP_POSTAL_CODE: "STREET_ADDRESS_TOKEN",
  JP_WAREKI_DATE: "DATE_OF_BIRTH_TOKEN",
  JP_BANK_7DIGITS: "BANK_ACCOUNT_TOKEN",
  JAPAN_BANK_ACCOUNT: "BANK_ACCOUNT_TOKEN",
  JP_NAME_HONORIFIC: "PERSON_NAME_TOKEN",
  REGISTERED_NAMES: "PERSON_NAME_TOKEN",
  REGISTERED_SINGLE_CHARACTER_NAMES: "PERSON_NAME_TOKEN",
  JAPAN_INDIVIDUAL_NUMBER: "JAPAN_INDIVIDUAL_NUMBER_TOKEN",
  CREDIT_CARD_NUMBER: "CREDIT_CARD_NUMBER_TOKEN",
};
type CustomInfoTypeConfig = {
  infoType: { name: string };
  likelihood: string;
  regex?: { pattern: string; groupIndexes?: number[] };
  dictionary?: { wordList: { words: string[] } };
};
export type DemoReplacement = { token: string; value: string };

type InspectResponse = { result?: { findings?: Array<{ infoType?: { name?: string }; likelihood?: string }> } };
type ItemResponse = { item?: { value?: string } };
export class DlpRequestError extends Error {
  constructor(readonly httpStatus: number, readonly reason: string) { super("Sensitive Data Protection request failed"); }
}
export class DlpTokenRestoreError extends Error {
  constructor(readonly infoType: string) { super("Sensitive Data Protection did not restore a surrogate token"); }
}

function demoMask(text: string): { maskedText: string; findings: Finding[]; demoReplacements: DemoReplacement[] } {
  const patterns: Array<{ infoType: string; pattern: RegExp }> = [
    { infoType: "EMAIL_ADDRESS", pattern: /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g },
    { infoType: "PHONE_NUMBER", pattern: /\b0\d{1,4}-\d{1,4}-\d{3,4}\b/g },
    { infoType: "DATE_OF_BIRTH", pattern: /\d{4}年\d{1,2}月\d{1,2}日生/g },
    { infoType: "STREET_ADDRESS", pattern: /東京都テスト市見本町\d+-\d+-\d+/g },
    { infoType: "PERSON_NAME", pattern: /佐藤花子|佐藤美咲|田中由美|山田太郎|鈴木恵/g },
    { infoType: "ORGANIZATION_NAME", pattern: /見本総合病院/g },
  ];
  let maskedText = text;
  const counts = new Map<string, number>();
  const demoReplacements: DemoReplacement[] = [];
  for (const { infoType, pattern } of patterns) {
    maskedText = maskedText.replace(pattern, (value) => {
      const index = (counts.get(infoType) ?? 0) + 1;
      counts.set(infoType, index);
      const token = `[DEMO_${infoType}_${index}]`;
      demoReplacements.push({ token, value });
      return token;
    });
  }
  return {
    maskedText,
    demoReplacements,
    findings: [...counts.entries()].map(([infoType, count]) => ({ infoType, count, likelihood: "DEMO" })),
  };
}

function projectId(): string {
  const project = process.env.GOOGLE_CLOUD_PROJECT?.trim();
  if (!project) throw new Error("GOOGLE_CLOUD_PROJECT is not configured");
  return project;
}

function location(): string { return process.env.DLP_LOCATION?.trim() || "global"; }
function dlpEndpoint(): string {
  const loc = location();
  const host = loc === "global" ? "https://dlp.googleapis.com" : `https://dlp.${loc}.rep.googleapis.com`;
  return `${host}/v2/projects/${encodeURIComponent(projectId())}/locations/${encodeURIComponent(loc)}`;
}

async function dlpPost<T>(method: string, body: unknown): Promise<T> {
  const client = await getDlpAuthClient();
  const token = await client.getAccessToken();
  if (!token.token) throw new Error("Google Cloud OAuth access token is unavailable");
  const response = await fetch(`${dlpEndpoint()}/content:${method}`, {
    method: "POST", headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token.token}`,
      "x-goog-user-project": projectId(),
    },
    body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) {
    let reason = "UNKNOWN";
    try {
      const payload = await response.json() as { error?: { status?: unknown; details?: Array<{ reason?: unknown }> } };
      if (typeof payload.error?.status === "string" && /^[A-Z_]+$/.test(payload.error.status)) reason = payload.error.status;
      const detailReason = payload.error?.details?.find((detail) => typeof detail.reason === "string" && /^[A-Z_]+$/.test(detail.reason))?.reason;
      if (typeof detailReason === "string") reason = detailReason;
    } catch { /* The response body can be empty; don't expose it to the caller. */ }
    throw new DlpRequestError(response.status, reason);
  }
  return await response.json() as T;
}

async function getDlpAuthClient() {
  const projectNumber = process.env.GCP_PROJECT_NUMBER;
  const serviceAccount = process.env.GCP_SERVICE_ACCOUNT_EMAIL;
  const poolId = process.env.GCP_WORKLOAD_IDENTITY_POOL_ID;
  const providerId = process.env.GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID;
  if (projectNumber && serviceAccount && poolId && providerId && process.env.VERCEL) {
    const audience = process.env.GCP_AUDIENCE || `//iam.googleapis.com/projects/${projectNumber}/locations/global/workloadIdentityPools/${poolId}/providers/${providerId}`;
    const client = ExternalAccountClient.fromJSON({
      type: "external_account", audience, subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
      token_url: "https://sts.googleapis.com/v1/token",
      service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${serviceAccount}:generateAccessToken`,
      subject_token_supplier: { getSubjectToken: () => getVercelOidcToken(process.env.GCP_AUDIENCE ? { audience } : undefined) },
    });
    if (!client) throw new Error("Vercel workload identity configuration is invalid");
    return client;
  }
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] });
  return await auth.getClient();
}

function infoTypes() {
  const configured = (process.env.DLP_INFO_TYPES ?? infoTypeNames.join(",")).split(",").map((name) => name.trim()).filter(Boolean);
  return [...new Set([...configured, ...REQUIRED_INFO_TYPES])].filter((name) => !customInfoTypeNames.includes(name as typeof customInfoTypeNames[number]));
}
function detectorNames(registeredNames: string[]) {
  return [...new Set([...infoTypes(), ...customInfoTypes(registeredNames).map(({ infoType }) => infoType.name)])];
}
function surrogateName(infoType: string) {
  return SURROGATE_NAMES[infoType] ?? `${infoType}_TOKEN`;
}
function customInfoTypes(registeredNames: string[]) {
  const dictionaryNames = registeredNames.filter((name) => name.replace(/[^\p{L}\p{N}]/gu, "").length >= 2);
  const singleCharacterNames = registeredNames.filter((name) => name.replace(/[^\p{L}\p{N}]/gu, "").length === 1);
  const custom: CustomInfoTypeConfig[] = [
    {
      infoType: { name: "JP_PHONE_CUSTOM" },
      regex: { pattern: "0[789]0-?\\d{4}-?\\d{4}|0\\d{1,4}-\\d{1,4}-\\d{3,4}" },
      likelihood: "VERY_LIKELY",
    },
    { infoType: { name: "JP_POSTAL_CODE" }, regex: { pattern: "〒?\\d{3}-\\d{4}" }, likelihood: "LIKELY" },
    {
      infoType: { name: "JP_WAREKI_DATE" },
      regex: { pattern: "(?:明治|大正|昭和|平成|令和|[MTSHR])\\s*(?:元|\\d{1,2})[年./-]\\s*\\d{1,2}[月./-]\\s*\\d{1,2}日?" },
      likelihood: "UNLIKELY",
    },
    { infoType: { name: "JP_BANK_7DIGITS" }, regex: { pattern: "\\b\\d{7}\\b" }, likelihood: "UNLIKELY" },
    {
      infoType: { name: "JP_NAME_HONORIFIC" },
      regex: { pattern: "([ァ-ヶー]{2,10}|[一-龥]{1,4})(?:様|さん)", groupIndexes: [1] },
      likelihood: "LIKELY",
    },
  ];
  if (dictionaryNames.length) {
    custom.push({
      infoType: { name: "REGISTERED_NAMES" },
      dictionary: { wordList: { words: dictionaryNames } },
      likelihood: "VERY_LIKELY",
    });
  }
  if (singleCharacterNames.length) {
    const alternatives = singleCharacterNames.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    custom.push({
      infoType: { name: "REGISTERED_SINGLE_CHARACTER_NAMES" },
      regex: {
        pattern: `(?:氏名|利用者|担当者|看護師|家族|主介護者|主治医)\\s*[:：]?\\s*(${alternatives})(?:さん|様)?(?:$|[\\s　、。，．;；:：])|(?:^|[\\s　、。，．;；:：])(${alternatives})(?:さん|様)`,
        groupIndexes: [1, 2],
      },
      likelihood: "VERY_LIKELY",
    });
  }
  return custom;
}
function inspectionRuleSet() {
  return [
    {
      infoTypes: [{ name: "JP_WAREKI_DATE" }],
      rules: [{ hotwordRule: { hotwordRegex: { pattern: "生年月日|誕生|生まれ|DOB" }, proximity: { windowBefore: 20, windowAfter: 10 }, likelihoodAdjustment: { fixedLikelihood: "VERY_LIKELY" } } }],
    },
    {
      infoTypes: [{ name: "JP_BANK_7DIGITS" }],
      rules: [{ hotwordRule: { hotwordRegex: { pattern: "口座|普通|当座|貯蓄|支店|銀行|信用金庫" }, proximity: { windowBefore: 30, windowAfter: 10 }, likelihoodAdjustment: { fixedLikelihood: "VERY_LIKELY" } } }],
    },
    {
      infoTypes: [{ name: "JP_NAME_HONORIFIC" }],
      rules: [{ exclusionRule: { matchingType: "MATCHING_TYPE_FULL_MATCH", regex: { pattern: "^(皆|奥|客|苦労|医者|看護師)$" } } }],
    },
  ];
}
function cryptoKey() {
  const wrappedKey = process.env.DLP_KMS_WRAPPED_KEY_B64?.trim();
  const cryptoKeyName = process.env.DLP_KMS_KEY_NAME?.trim();
  if (!wrappedKey || !cryptoKeyName) throw new Error("DLP_KMS_WRAPPED_KEY_B64 and DLP_KMS_KEY_NAME are required for reversible masking");
  if (!/^projects\/[^/]+\/locations\/[^/]+\/keyRings\/[^/]+\/cryptoKeys\/[^/]+$/.test(cryptoKeyName)) {
    throw new Error("DLP_KMS_KEY_NAME must be a full Cloud KMS CryptoKey resource name");
  }
  if (projectIdFromKeyName(cryptoKeyName) !== projectId()) throw new Error("DLP_KMS_KEY_NAME project must match GOOGLE_CLOUD_PROJECT");
  if (locationFromKeyName(cryptoKeyName) !== "global" && locationFromKeyName(cryptoKeyName) !== location()) {
    throw new Error("DLP location must match the Cloud KMS key location");
  }
  try {
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(wrappedKey) || Buffer.from(wrappedKey, "base64").length === 0) throw new Error();
  }
  catch { throw new Error("DLP_KMS_WRAPPED_KEY_B64 must be valid base64"); }
  return { kmsWrapped: { wrappedKey, cryptoKeyName } };
}
function projectIdFromKeyName(keyName: string): string { return keyName.split("/")[1]; }
function locationFromKeyName(keyName: string): string { return keyName.split("/")[3]; }
function reversibleDlpConfigured(): boolean {
  const hasWrappedKey = Boolean(process.env.DLP_KMS_WRAPPED_KEY_B64?.trim());
  const hasKeyName = Boolean(process.env.DLP_KMS_KEY_NAME?.trim());
  if (hasWrappedKey !== hasKeyName) throw new Error("Both DLP_KMS_WRAPPED_KEY_B64 and DLP_KMS_KEY_NAME must be configured");
  return hasWrappedKey && hasKeyName;
}
function inspectConfig(registeredNames: string[], withFindingsLimit = true) {
  const config = {
    infoTypes: infoTypes().map((name) => ({ name })),
    customInfoTypes: customInfoTypes(registeredNames),
    ruleSet: inspectionRuleSet(),
    minLikelihood: process.env.DLP_MIN_LIKELIHOOD || "POSSIBLE",
    includeQuote: false,
  };
  return withFindingsLimit ? { ...config, limits: { maxFindingsPerRequest: 250 } } : config;
}
function deidentifyInspectConfig(registeredNames: string[]) {
  return inspectConfig(registeredNames, false);
}
function cryptoTransformations(names: string[]) {
  const infoTypesBySurrogate = new Map<string, string[]>();
  for (const name of new Set(names)) {
    const surrogate = surrogateName(name);
    infoTypesBySurrogate.set(surrogate, [...(infoTypesBySurrogate.get(surrogate) ?? []), name]);
  }
  const key = cryptoKey();
  return { infoTypeTransformations: { transformations: [...infoTypesBySurrogate.entries()].map(([surrogate, infoTypeNames]) => ({
    infoTypes: infoTypeNames.map((name) => ({ name })),
    primitiveTransformation: { cryptoDeterministicConfig: { cryptoKey: key, surrogateInfoType: { name: surrogate } } },
  })) } };
}

export async function inspectAndDeidentify(text: string, registeredNames: string[] = []): Promise<{
  maskedText: string; findings: Finding[]; mode: "demo" | "google-cloud"; demoReplacements?: DemoReplacement[];
}> {
  if (!reversibleDlpConfigured()) {
    const demo = demoMask(text);
    return { ...demo, mode: "demo" };
  }
  cryptoKey();
  const config = inspectConfig(registeredNames);
  const inspected = await dlpPost<InspectResponse>("inspect", { item: { value: text }, inspectConfig: config });
  const counts = new Map<string, { count: number; likelihood?: string }>();
  for (const finding of inspected.result?.findings ?? []) {
    const name = finding.infoType?.name;
    if (!name) continue;
    const current = counts.get(name) ?? { count: 0, likelihood: finding.likelihood };
    current.count += 1; current.likelihood = finding.likelihood ?? current.likelihood; counts.set(name, current);
  }
  const names = detectorNames(registeredNames);
  const result = await dlpPost<ItemResponse>("deidentify", { item: { value: text }, inspectConfig: deidentifyInspectConfig(registeredNames), deidentifyConfig: cryptoTransformations(names) });
  return { maskedText: result.item?.value ?? text, findings: [...counts.entries()].map(([infoType, value]) => ({ infoType, ...value })), mode: "google-cloud" };
}

export async function remaskSelectedText(text: string, start: number, end: number, infoType: string): Promise<{
  maskedText: string;
  infoType: string;
  mode: "demo" | "google-cloud";
  demoReplacement?: DemoReplacement;
}> {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > text.length) {
    throw new Error("選択範囲を確認してください。");
  }
  if (!detectorNames([]).includes(infoType)) throw new Error("選択した個人情報の種類はDLP_INFO_TYPESまたはカスタム検出器に登録されていません。");
  const selected = text.slice(start, end);
  if (!selected.trim() || selected.length > 500 || /[\r\n]/.test(selected)) {
    throw new Error("個人情報の値だけを選択してください（500文字以内・改行なし）。");
  }
  if (surrogateTokenPattern.test(selected)) {
    surrogateTokenPattern.lastIndex = 0;
    throw new Error("既存のDLPトークンは選択せず、残っている値だけを選択してください。");
  }
  surrogateTokenPattern.lastIndex = 0;

  if (!reversibleDlpConfigured()) {
    const count = text.match(new RegExp(`\\[DEMO_${infoType}_\\d+\\]`, "g"))?.length ?? 0;
    const demoReplacement = { token: `[DEMO_${infoType}_${count + 1}]`, value: selected };
    return { maskedText: `${text.slice(0, start)}${demoReplacement.token}${text.slice(end)}`, infoType, mode: "demo", demoReplacement };
  }

  cryptoKey();
  const escaped = selected.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const inspectConfig = {
    infoTypes: [{ name: infoType }],
    customInfoTypes: [{ infoType: { name: infoType }, regex: { pattern: `^${escaped}$` }, likelihood: "VERY_LIKELY" }],
    minLikelihood: "POSSIBLE",
    includeQuote: false,
  };
  const result = await dlpPost<ItemResponse>("deidentify", {
    item: { value: selected },
    inspectConfig,
    deidentifyConfig: cryptoTransformations([infoType]),
  });
  const maskedSelection = result.item?.value;
  if (!maskedSelection || maskedSelection === selected) {
    throw new Error("選択箇所をマスキングできませんでした。削除して進むか、種類を見直してください。");
  }
  return { maskedText: `${text.slice(0, start)}${maskedSelection}${text.slice(end)}`, infoType, mode: "google-cloud" };
}

export async function maskBeforeGeneration(text: string, registeredNames: string[] = []): Promise<{ maskedText: string; demoReplacements?: DemoReplacement[] }> {
  const protectedText = protectExistingTokensForDlp(text);
  if (!reversibleDlpConfigured()) {
    const demo = demoMask(protectedText.text);
    return { maskedText: protectedText.restore(demo.maskedText), demoReplacements: demo.demoReplacements };
  }
  const result = await dlpPost<ItemResponse>("deidentify", { item: { value: protectedText.text }, inspectConfig: deidentifyInspectConfig(registeredNames), deidentifyConfig: cryptoTransformations(detectorNames(registeredNames)) });
  return { maskedText: protectedText.restore(result.item?.value ?? protectedText.text) };
}

export async function reidentify(text: string): Promise<string> {
  const names = detectorNames([]);
  const surrogateNames = [...new Set(names.map(surrogateName))];
  const reidentifyConfig = { infoTypeTransformations: { transformations: surrogateNames.map((name) => ({
    infoTypes: [{ name }],
    primitiveTransformation: { cryptoDeterministicConfig: { cryptoKey: cryptoKey(), surrogateInfoType: { name } } },
  })) } };
  const inspectConfig = { customInfoTypes: surrogateNames.map((name) => ({ infoType: { name }, surrogateType: {} })) };
  try {
    const result = await dlpPost<ItemResponse>("reidentify", { item: { value: text }, inspectConfig, reidentifyConfig });
    return result.item?.value ?? text;
  } catch (error) {
    const tokens = text.match(surrogateTokenPattern) ?? [];
    if (!(error instanceof DlpRequestError) || error.reason !== "INVALID_ARGUMENT" || tokens.length < 2) throw error;

    // DLP can reject a long mixed-token string even when each surrogate is valid. Retry per token.
    const tokenValues = [...new Set(tokens)];
    const restored = new Map<string, string>();
    for (const token of tokenValues) {
      const result = await dlpPost<ItemResponse>("reidentify", {
        item: { value: token }, inspectConfig, reidentifyConfig,
      });
      const value = result.item?.value;
      if (!value || value === token) throw new DlpTokenRestoreError(token.slice(0, token.indexOf("_TOKEN")));
      restored.set(token, value);
    }
    return text.replace(surrogateTokenPattern, (token) => restored.get(token) ?? token);
  }
}

const surrogateTokenPattern = /[A-Z][A-Z0-9_]*_TOKEN\(\d+\):[A-Za-z0-9+/=]+?(?=[A-Z][A-Z0-9_]*_TOKEN\(\d+\):|[^A-Za-z0-9+/=]|$)/g;
const generatedSurrogateTokenPattern = /\\?[A-Z][A-Z0-9_]*_TOKEN\(\d+\):[A-Za-z0-9+/=]+?(?=[A-Z][A-Z0-9_]*_TOKEN\(\d+\):|[^A-Za-z0-9+/=]|$)/g;
const protectedTokenPattern = /[A-Z][A-Z0-9_]*_TOKEN\(\d+\):[A-Za-z0-9+/=]+?(?=[A-Z][A-Z0-9_]*_TOKEN\(\d+\):|[^A-Za-z0-9+/=]|$)|\[DEMO_[A-Z0-9_]+_\d+\]/g;
function protectExistingTokensForDlp(text: string): { text: string; restore: (maskedText: string) => string } {
  const protectedTokens = new Map<string, string>();
  let nextToken = 1;
  const protectedText = text.replace(protectedTokenPattern, (token) => {
    let placeholder: string;
    do {
      placeholder = `⟦DLP_KEEP_${String(nextToken++).padStart(6, "0")}⟧`;
    } while (text.includes(placeholder));
    protectedTokens.set(placeholder, token);
    return placeholder;
  });
  return {
    text: protectedText,
    restore(maskedText) {
      let restored = maskedText;
      for (const [placeholder, token] of protectedTokens) {
        if (restored.split(placeholder).length - 1 !== 1) {
          throw new Error("Existing surrogate token was changed during pre-generation inspection");
        }
        restored = restored.replace(placeholder, token);
      }
      return restored;
    },
  };
}
export function protectSurrogateTokensForModel(text: string): { modelText: string; restore: (generatedText: string) => string } {
  const tokenToPlaceholder = new Map<string, string>();
  const placeholderToToken = new Map<string, string>();
  const modelText = text.replace(surrogateTokenPattern, (token) => {
    let placeholder = tokenToPlaceholder.get(token);
    if (!placeholder) {
      placeholder = `[[DLP_TOKEN_${String(tokenToPlaceholder.size + 1).padStart(4, "0")}]]`;
      tokenToPlaceholder.set(token, placeholder);
      placeholderToToken.set(placeholder, token);
    }
    return placeholder;
  });
  const placeholderPattern = /\[\[DLP_TOKEN_\d{4}\]\]/g;
  const malformedPlaceholderPattern = /\[\[DLP_TOKEN_[^\]\r\n]{1,64}\]\]/g;
  return {
    modelText,
    restore(generatedText) {
      const restored = generatedText
        .replace(placeholderPattern, (placeholder) => placeholderToToken.get(placeholder) ?? "【復元できないマスキングトークン・要確認】")
        .replace(malformedPlaceholderPattern, "【復元できないマスキングトークン・要確認】");
      return retainKnownSurrogateTokens(restored, text);
    },
  };
}

export function retainKnownSurrogateTokens(text: string, sourceText: string): string {
  const knownTokens = sourceText.match(surrogateTokenPattern) ?? [];
  const knownTokenSet = new Set(knownTokens);
  const tokensByCiphertext = new Map(knownTokens.map((token) => [token.slice(token.indexOf(":") + 1), token]));
  const sanitized = text.replace(generatedSurrogateTokenPattern, (candidate) => {
    const token = candidate.startsWith("\\") ? candidate.slice(1) : candidate;
    if (knownTokenSet.has(token)) return token;
    return tokensByCiphertext.get(token.slice(token.indexOf(":") + 1)) ?? "【復元できないマスキングトークン・要確認】";
  });
  return sanitized.replace(
    /(?:【復元できないマスキングトークン・要確認】\s*)+(?=[A-Z][A-Z0-9_]*_TOKEN\(\d+\):[A-Za-z0-9+/=]+)/g,
    "",
  );
}

export function getDemoFindings(text: string): Finding[] { return demoMask(text).findings; }
export function reidentifyDemo(text: string, replacements: DemoReplacement[]): string {
  return replacements.reduce((current, { token, value }) => current.split(token).join(value), text);
}
