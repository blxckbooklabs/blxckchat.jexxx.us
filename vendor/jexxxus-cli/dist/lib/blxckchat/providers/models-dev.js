import * as fs from "fs";
import * as os from "os";
import * as path from "path";
const MODELS_DEV_URL = "https://models.dev/api.json";
const CACHE_DIR = path.join(os.homedir(), ".jexxxus");
const CACHE_FILE = path.join(CACHE_DIR, "models-dev-cache.json");
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const FETCH_TIMEOUT_MS = 4_000;
/** Map JEXXXUS catalog provider ids → models.dev provider keys. */
const PROVIDER_KEY_MAP = {
    xai: "xai",
    anthropic: "anthropic",
    openai: "openai",
    google: "google",
    openrouter: "openrouter",
    groq: "groq",
    deepseek: "deepseek",
    mistral: "mistral",
    together: "togetherai",
    fireworks: "fireworks-ai",
    cerebras: "cerebras",
    "alibaba-cloud": "alibaba",
    "github-copilot": "github-copilot",
    "venice-ai": "venice",
    "opencode-zen": "opencode",
};
let memoryCache = null;
let refreshInFlight = null;
function readDiskCache() {
    if (memoryCache)
        return memoryCache;
    try {
        if (!fs.existsSync(CACHE_FILE))
            return null;
        const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
        if (!parsed || typeof parsed.fetchedAt !== "number" || !parsed.byProvider) {
            return null;
        }
        memoryCache = parsed;
        return parsed;
    }
    catch {
        return null;
    }
}
function writeDiskCache(cache) {
    memoryCache = cache;
    try {
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        fs.writeFileSync(CACHE_FILE, JSON.stringify(cache), "utf8");
    }
    catch {
        // non-fatal
    }
}
/**
 * Fetch the official open-source models.dev LLM database (same source OpenCode uses)
 * and cache the newest models per provider locally for 24 hours.
 */
export async function refreshModelsDevCatalog(force = false) {
    if (process.env.JEXXXUS_NO_MODELS_DEV === "1" && !force)
        return null;
    const existing = readDiskCache();
    if (!force && existing && Date.now() - existing.fetchedAt < CACHE_TTL_MS) {
        return existing;
    }
    if (refreshInFlight)
        return refreshInFlight;
    refreshInFlight = (async () => {
        try {
            const res = await fetch(MODELS_DEV_URL, {
                headers: {
                    Accept: "application/json",
                    "User-Agent": "jexxxus-cli-models-sync",
                },
                signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            });
            if (!res.ok)
                return existing;
            const raw = (await res.json());
            const byProvider = {};
            for (const [jexxxusId, modelsDevKey] of Object.entries(PROVIDER_KEY_MAP)) {
                const provider = raw[modelsDevKey];
                if (!provider?.models)
                    continue;
                const sorted = Object.entries(provider.models)
                    .map(([key, m]) => ({
                    id: m.id || key,
                    releaseDate: m.release_date || "0000-00-00",
                    toolCall: m.tool_call !== false,
                }))
                    .filter((m) => Boolean(m.id))
                    .sort((a, b) => {
                    // Prefer tool-calling models, then newest release_date first
                    if (a.toolCall !== b.toolCall)
                        return a.toolCall ? -1 : 1;
                    return b.releaseDate.localeCompare(a.releaseDate);
                })
                    .map((m) => m.id)
                    .slice(0, 25);
                if (sorted.length > 0) {
                    byProvider[jexxxusId] = sorted;
                }
            }
            const next = { fetchedAt: Date.now(), byProvider };
            writeDiskCache(next);
            return next;
        }
        catch {
            return existing;
        }
        finally {
            refreshInFlight = null;
        }
    })();
    return refreshInFlight;
}
/**
 * Get the latest models.dev model list for a JEXXXUS provider ID.
 * Uses local cache when fresh; refreshes automatically when stale.
 */
export async function getModelsDevForProvider(providerId) {
    const cache = await refreshModelsDevCatalog(false);
    return cache?.byProvider[providerId] ?? [];
}
/** Synchronous cache lookup (never blocks) + kicks off silent background refresh if stale. */
export function getCachedModelsDevForProvider(providerId) {
    const existing = readDiskCache();
    if (!existing || Date.now() - existing.fetchedAt >= CACHE_TTL_MS) {
        void refreshModelsDevCatalog(false).catch(() => { });
    }
    return existing?.byProvider[providerId] ?? [];
}
//# sourceMappingURL=models-dev.js.map