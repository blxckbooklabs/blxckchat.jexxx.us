/**
 * Dynamic source-provider model resolver (6h in-memory cache).
 * Automatically pulls the latest cost-efficient chat models from xAI (Grok) and
 * Venice AI so BLXCKCHAT never relies on stale hardcoded model lists.
 */

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

const DEFAULT_XAI_CHAT_MODEL = "grok-4-fast";
const DEFAULT_VENICE_CHAT_MODEL = "zai-org-glm-5-2";
const DEFAULT_ABLITERATION_CHAT_MODEL = "abliterated-model-large-flash";

export type NativeProviderId = "grok" | "venice" | "abliteration";

interface CachedModel {
  model: string;
  models: string[];
  fetchedAt: number;
}

const cache = new Map<NativeProviderId, CachedModel>();

/** Non-chat modalities that must never be sent to /v1/chat/completions. */
const NON_CHAT_RE =
  /image|imagine|video|audio|tts|whisper|embed|realtime|voice|flux|sdxl|upscale|vision-only|edit|transcri/i;

function isXaiChatModel(id: string): boolean {
  if (!/^grok-/i.test(id)) return false;
  if (NON_CHAT_RE.test(id)) return false;
  return true;
}

function xaiChatRank(id: string): number {
  const lower = id.toLowerCase();
  // Higher is better
  if (/grok-4.*fast(?!.*non-reasoning)/i.test(lower)) return 900;
  if (/grok-4.*fast/i.test(lower)) return 880;
  if (/grok-4(?!.*fast)/i.test(lower) && !/non-reasoning/i.test(lower)) return 850;
  if (/grok-4/i.test(lower)) return 820;
  if (/grok-3.*fast/i.test(lower)) return 700;
  if (/grok-3.*mini/i.test(lower)) return 650;
  if (/grok-3/i.test(lower)) return 600;
  if (/fast/i.test(lower)) return 500;
  if (/mini/i.test(lower)) return 400;
  return 100;
}

function pickBestXaiModel(ids: string[]): string {
  const chatModels = ids.filter(isXaiChatModel);
  if (chatModels.length === 0) return DEFAULT_XAI_CHAT_MODEL;

  const preferred = [...chatModels].sort((a, b) => {
    const rankDiff = xaiChatRank(b) - xaiChatRank(a);
    if (rankDiff !== 0) return rankDiff;
    return b.localeCompare(a);
  });

  return preferred[0] || DEFAULT_XAI_CHAT_MODEL;
}

function isVeniceChatModel(id: string): boolean {
  if (NON_CHAT_RE.test(id)) return false;
  return true;
}

function pickBestVeniceModel(ids: string[]): string {
  const textModels = ids.filter(isVeniceChatModel);
  if (textModels.length === 0) return DEFAULT_VENICE_CHAT_MODEL;

  const glm = textModels
    .filter((id) => /glm-5|zai-org-glm/i.test(id))
    .sort()
    .reverse();
  if (glm.length > 0) return glm[0];

  const qwenOrLlama = textModels
    .filter((id) => /qwen|llama-3\.3/i.test(id))
    .sort()
    .reverse();
  if (qwenOrLlama.length > 0) return qwenOrLlama[0];

  return textModels[0] || DEFAULT_VENICE_CHAT_MODEL;
}

function pickBestAbliterationModel(ids: string[]): string {
  const textModels = ids.filter((id) => !NON_CHAT_RE.test(id));
  if (textModels.length === 0) return DEFAULT_ABLITERATION_CHAT_MODEL;
  if (textModels.includes("abliterated-model-large-flash")) {
    return "abliterated-model-large-flash";
  }
  if (textModels.includes("abliterated-model")) {
    return "abliterated-model";
  }
  if (textModels.includes("abliterated-model-large-v2")) {
    return "abliterated-model-large-v2";
  }
  return textModels[0] || DEFAULT_ABLITERATION_CHAT_MODEL;
}

function defaultModelForProvider(provider: NativeProviderId): string {
  if (provider === "grok") return DEFAULT_XAI_CHAT_MODEL;
  if (provider === "venice") return DEFAULT_VENICE_CHAT_MODEL;
  return DEFAULT_ABLITERATION_CHAT_MODEL;
}

function sanitizeResolvedModel(
  provider: NativeProviderId,
  model: string,
): string {
  const trimmed = model.trim();
  if (!trimmed) {
    return defaultModelForProvider(provider);
  }
  if (provider === "grok" && !isXaiChatModel(trimmed)) {
    return DEFAULT_XAI_CHAT_MODEL;
  }
  if (provider === "venice" && !isVeniceChatModel(trimmed)) {
    return DEFAULT_VENICE_CHAT_MODEL;
  }
  if (provider === "abliteration" && NON_CHAT_RE.test(trimmed)) {
    return DEFAULT_ABLITERATION_CHAT_MODEL;
  }
  return trimmed;
}

export async function resolveLatestNativeModel(
  provider: NativeProviderId,
  apiKey: string,
): Promise<string> {
  const override =
    provider === "grok"
      ? process.env.BLXCKCHAT_NATIVE_MODEL?.trim()
      : provider === "venice"
        ? process.env.BLXCKCHAT_VENICE_MODEL?.trim()
        : process.env.BLXCKCHAT_ABLITERATION_MODEL?.trim();
  if (override) return sanitizeResolvedModel(provider, override);

  const hit = cache.get(provider);
  if (hit && Date.now() - hit.fetchedAt < CACHE_TTL_MS) {
    const safe = sanitizeResolvedModel(provider, hit.model);
    if (safe !== hit.model) {
      cache.set(provider, { ...hit, model: safe });
    }
    return safe;
  }

  const endpoint =
    provider === "grok"
      ? "https://api.x.ai/v1/models"
      : provider === "venice"
        ? "https://api.venice.ai/api/v1/models"
        : "https://api.abliteration.ai/v1/models";

  try {
    const res = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: Array<{ id?: string }> };
      const ids = (json.data ?? [])
        .map((m) => m.id)
        .filter((id): id is string => typeof id === "string" && id.length > 0);
      if (ids.length > 0) {
        const picked =
          provider === "grok"
            ? pickBestXaiModel(ids)
            : provider === "venice"
              ? pickBestVeniceModel(ids)
              : pickBestAbliterationModel(ids);
        const safe = sanitizeResolvedModel(provider, picked);
        cache.set(provider, {
          model: safe,
          models: ids,
          fetchedAt: Date.now(),
        });
        return safe;
      }
    }
  } catch (err) {
    console.warn(`[NativeModelResolver] ${provider} model discovery failed:`, err);
  }

  return defaultModelForProvider(provider);
}

/** Test helper — clear in-memory cache (e.g. after bad model cache). */
export function clearNativeModelCache(): void {
  cache.clear();
}
