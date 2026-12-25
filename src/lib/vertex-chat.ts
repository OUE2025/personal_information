import { GoogleGenAI } from "@google/genai";

const defaultModel = "gemini-3.8-flash";
// Also probe documented models when the credentials cannot list publisher models.
const knownModels = [
  defaultModel,
  "gemini-4-hydrogen",
  "gemini-4-neon",
  "gemini-4-argon",
  "gemini-4-carbon",
  "gemini-helium",
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
];
const textModelId = /^gemini-(?:\d+(?:\.\d+)?-(?:pro|flash(?:-lite)?|argon|hydrogen|neon|carbon)(?:-preview(?:-\d{2}-\d{2})?)?|helium)$/;

export function createVertexChatClient() {
  const apiKey = process.env.VERTEX_AI_API_KEY;
  const project = process.env.GOOGLE_CLOUD_PROJECT;
  if (!apiKey || !project) return null;
  return new GoogleGenAI({
    vertexai: true,
    apiKey,
    project,
    location: process.env.GOOGLE_CLOUD_LOCATION || "asia-northeast1",
  });
}

export function preferredVertexChatModel() {
  return process.env.VERTEX_AI_MODEL?.trim() || defaultModel;
}

export type VertexChatModel = { id: string; name: string };

async function discoverModels(ai: GoogleGenAI): Promise<VertexChatModel[]> {
  const candidates = new Map<string, string>();
  for (const id of [preferredVertexChatModel(), ...knownModels]) {
    if (textModelId.test(id)) candidates.set(id, id);
  }
  try {
    const catalog = await ai.models.list({
      config: { queryBase: true, pageSize: 100, abortSignal: AbortSignal.timeout(4_000) },
    });
    for await (const model of catalog) {
      if (candidates.size >= 20) break;
      const id = model.name?.match(/^publishers\/google\/models\/([^/]+)$/)?.[1];
      if (id && textModelId.test(id)) candidates.set(id, model.displayName || id);
    }
  } catch {
    // A catalog failure does not prevent checking documented candidates.
  }

  const checked = await Promise.allSettled([...candidates].map(async ([id, name]) => {
    await ai.models.countTokens({
      model: id,
      contents: "Hello",
      config: { abortSignal: AbortSignal.timeout(5_000) },
    });
    return { id, name };
  }));
  return checked.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
}

let cached: { models: VertexChatModel[]; expiresAt: number } | undefined;
let pending: Promise<VertexChatModel[]> | undefined;

export async function availableVertexChatModels(ai: GoogleGenAI, refresh = false) {
  if (!refresh && cached && cached.expiresAt > Date.now()) return cached.models;
  pending ??= discoverModels(ai).then((models) => {
    cached = models.length ? { models, expiresAt: Date.now() + 60_000 } : undefined;
    return models;
  }).finally(() => {
    pending = undefined;
  });
  return pending;
}
