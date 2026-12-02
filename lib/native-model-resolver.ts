/**
 * Dynamic source-provider model resolver (6h in-memory cache).
 * Automatically pulls the latest cost-efficient models from xAI (Grok) and
 * Venice AI so BLXCKCHAT never relies on stale hardcoded model lists.
 */

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

interface CachedModel {
  model: string;
  models: string[];
  fetchedAt: number;
}

const cache = new Map<"grok" | "venice", CachedModel>();

function pickBestXaiModel(ids: string[]): string {
  // Prefer latest fast/cost-efficient grok chat models (skip image/vision-only/beta-deprecated)
  const chatModels = ids.filter(
    (id) =>
      /^grok-/i.test(id) &&
      !/image|vision-only|embed|tts|whisper/i.test(id),
  );
  if (chatModels.length === 0) return "grok-4-fast";

  // Rank: grok-*-fast (highest version) > grok-*-mini > grok-4* > newest lexicographically
  const fast = chatModels
    .filter((id) => /fast/i.test(id) && !/non-reasoning/i.test(id))
    .sort()
    .reverse();
  if (fast.length > 0) return fast[0];

  const mini = chatModels
    .filter((id) => /mini/i.test(id))
    .sort()
    .reverse();
  if (mini.length > 0) return mini[0];

  const latest = [...chatModels].sort().reverse();
  return latest[0] || "grok-4-fast";
}

function pickBestVeniceModel(ids: string[]): string {
  const textModels = ids.filter(
    (id) => !/image|flux|sdxl|whisper|tts|embed|upscale/i.test(id),
  );
  if (textModels.length === 0) return "zai-org-glm-5-2";

  // Prefer latest GLM 5.x (e.g. zai-org-glm-5-2), then llama-3.3 / qwen3 / venice-uncensored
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

  return textModels[0] || "zai-org-glm-5-2";
}

export async function resolveLatestNativeModel(
  provider: "grok" | "venice",
  apiKey: string,
): Promise<string> {
  const override =
    provider === "grok"
      ? process.env.BLXCKCHAT_NATIVE_MODEL?.trim()
      : process.env.BLXCKCHAT_VENICE_MODEL?.trim();
  if (override) return override;

  const hit = cache.get(provider);
  if (hit && Date.now() - hit.fetchedAt < CACHE_TTL_MS) {
    return hit.model;
  }

  const endpoint =
    provider === "grok"
      ? "https://api.x.ai/v1/models"
      : "https://api.venice.ai/api/v1/models";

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
            : pickBestVeniceModel(ids);
        cache.set(provider, {
          model: picked,
          models: ids,
          fetchedAt: Date.now(),
        });
        return picked;
      }
    }
  } catch (err) {
    console.warn(`[NativeModelResolver] ${provider} model discovery failed:`, err);
  }

  return provider === "grok" ? "grok-4-fast" : "zai-org-glm-5-2";
}
