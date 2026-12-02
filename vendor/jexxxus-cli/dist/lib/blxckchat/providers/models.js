import { getCatalogEntry, listCatalogEntries, normalizeProviderId, resolveBaseUrl, } from "./catalog.js";
import { listProvidersRedacted, } from "../config.js";
import { getCachedModelsDevForProvider, getModelsDevForProvider, } from "./models-dev.js";
const DEFAULT_OLLAMA_BASE = "http://localhost:11434";
const DEFAULT_OPENAI_BASE = "https://api.openai.com/v1";
const MODELS_FETCH_TIMEOUT_MS = 5000;
function ollamaRootUrl(baseUrl) {
    const raw = baseUrl?.trim() || `${DEFAULT_OLLAMA_BASE}/v1`;
    return raw.replace(/\/v1\/?$/, "");
}
/** Normalize catalog base URL to an OpenAI-compatible `/models` endpoint. */
export function resolveModelsEndpoint(baseUrl) {
    const trimmed = baseUrl.trim().replace(/\/$/, "");
    if (trimmed.endsWith("/v1"))
        return `${trimmed}/models`;
    return `${trimmed}/v1/models`;
}
/** Whether live model discovery is supported for this catalog entry. */
export function supportsLiveModelDiscovery(entry) {
    if (entry.adapter === "ollama")
        return true;
    if (entry.adapter !== "openai")
        return false;
    if (entry.id === "azure-openai")
        return false;
    if (entry.requiresBaseUrl)
        return true;
    return Boolean(entry.baseUrl) || entry.id === "openai";
}
function resolveDiscoveryBaseUrl(entry, override) {
    const resolved = resolveBaseUrl(entry, override);
    if (resolved)
        return resolved;
    if (entry.id === "openai")
        return DEFAULT_OPENAI_BASE;
    return undefined;
}
function isFreeTierModel(id) {
    const lower = id.toLowerCase();
    return lower.includes("-free") || lower.endsWith("-free") || lower === "big-pickle";
}
function sortModelIds(ids, catalogId) {
    const unique = [...new Set(ids.filter(Boolean))];
    if (catalogId === "opencode-zen") {
        return unique.sort((a, b) => {
            const aFree = isFreeTierModel(a);
            const bFree = isFreeTierModel(b);
            if (aFree !== bFree)
                return aFree ? -1 : 1;
            return a.localeCompare(b);
        });
    }
    return unique.sort((a, b) => a.localeCompare(b));
}
function mergeModelIds(staticModels, liveModels, catalogId) {
    return sortModelIds([...staticModels, ...liveModels], catalogId);
}
/** Fetch model ids from an OpenAI-compatible `GET /v1/models` endpoint. */
export async function fetchOpenAiCompatibleModels(baseUrl, apiKey) {
    try {
        const headers = { Accept: "application/json" };
        if (apiKey?.trim()) {
            headers.Authorization = `Bearer ${apiKey.trim()}`;
        }
        const res = await fetch(resolveModelsEndpoint(baseUrl), {
            headers,
            signal: AbortSignal.timeout(MODELS_FETCH_TIMEOUT_MS),
        });
        if (!res.ok)
            return [];
        const data = (await res.json());
        const fromData = (data.data ?? []).map((m) => m.id).filter(Boolean);
        if (fromData.length > 0)
            return fromData;
        const fromModels = (data.models ?? [])
            .map((m) => m.id ?? m.name)
            .filter(Boolean);
        return fromModels;
    }
    catch {
        return [];
    }
}
/** Fetch locally installed Ollama model tags (best-effort). */
export async function listOllamaModels(baseUrl) {
    try {
        const root = ollamaRootUrl(baseUrl);
        const res = await fetch(`${root}/api/tags`, {
            signal: AbortSignal.timeout(MODELS_FETCH_TIMEOUT_MS),
        });
        if (!res.ok)
            return [];
        const data = (await res.json());
        return (data.models ?? []).map((m) => m.name).filter(Boolean);
    }
    catch {
        return [];
    }
}
/** Live + static model ids for a catalog provider (used in setup and /model). */
export async function listModelsForProvider(catalogId, opts) {
    const normalized = normalizeProviderId(catalogId);
    const entry = getCatalogEntry(normalized);
    if (!entry)
        return [];
    if (entry.adapter === "ollama") {
        const live = await listOllamaModels(opts?.baseUrl ?? entry.baseUrl);
        return mergeModelIds(entry.suggestedModels, live, normalized);
    }
    if (!supportsLiveModelDiscovery(entry)) {
        return [...entry.suggestedModels];
    }
    const discoveryBase = resolveDiscoveryBaseUrl(entry, opts?.baseUrl);
    const apiKey = opts?.apiKey?.trim() || undefined;
    const [live, fromModelsDev] = await Promise.all([
        discoveryBase ? fetchOpenAiCompatibleModels(discoveryBase, apiKey) : Promise.resolve([]),
        getModelsDevForProvider(normalized),
    ]);
    return mergeModelIds(fromModelsDev.length > 0 ? [...fromModelsDev, ...entry.suggestedModels] : entry.suggestedModels, live, normalized);
}
/** Build deduplicated model suggestions for autocomplete and /model. */
export async function listModelOptions(activeConfig) {
    const seen = new Set();
    const options = [];
    const push = (id, provider, source, label) => {
        const key = `${provider}/${id}`;
        if (seen.has(key))
            return;
        seen.add(key);
        options.push({
            id,
            label: label ?? `${provider}/${id}`,
            provider,
            source,
        });
    };
    for (const p of listProvidersRedacted()) {
        push(p.model, p.provider, "configured", `${p.name}: ${p.provider}/${p.model}`);
    }
    if (activeConfig) {
        const catalogId = normalizeProviderId(activeConfig.provider);
        const entry = getCatalogEntry(catalogId);
        if (entry) {
            const discoveryOpts = {};
            if (activeConfig.apiKey?.trim()) {
                discoveryOpts.apiKey = activeConfig.apiKey.trim();
            }
            if (activeConfig.baseUrl?.trim()) {
                discoveryOpts.baseUrl = activeConfig.baseUrl.trim();
            }
            const modelIds = await listModelsForProvider(catalogId, discoveryOpts);
            const hasLive = supportsLiveModelDiscovery(entry);
            for (const id of modelIds) {
                const inStatic = entry.suggestedModels.includes(id);
                const source = hasLive && !inStatic ? "live" : "suggested";
                push(id, catalogId, source, `${entry.label} · ${id}`);
            }
        }
    }
    for (const entry of listCatalogEntries()) {
        const dynamicModels = getCachedModelsDevForProvider(entry.id);
        const topModels = (dynamicModels.length > 0 ? dynamicModels : entry.suggestedModels).slice(0, 3);
        for (const id of topModels) {
            push(id, entry.id, dynamicModels.length > 0 ? "live" : "catalog", `${entry.label} · ${id}`);
        }
    }
    return options;
}
export function findModelMatch(query, options) {
    const q = query.trim().toLowerCase();
    if (!q)
        return null;
    const exact = options.find((o) => o.id.toLowerCase() === q ||
        o.label.toLowerCase() === q ||
        `${o.provider}/${o.id}`.toLowerCase() === q);
    if (exact)
        return exact;
    const partial = options.filter((o) => o.id.toLowerCase().includes(q) ||
        o.label.toLowerCase().includes(q) ||
        `${o.provider}/${o.id}`.toLowerCase().includes(q));
    return partial.length === 1 ? (partial[0] ?? null) : null;
}
/** Cycle to next/previous model within the active provider's option list. */
export function cycleModelOption(options, current, direction) {
    const catalogId = normalizeProviderId(current.provider);
    const forProvider = options.filter((o) => o.provider === catalogId);
    if (forProvider.length === 0)
        return null;
    const idx = forProvider.findIndex((o) => o.id === current.model);
    const nextIdx = idx === -1
        ? direction === 1
            ? 0
            : forProvider.length - 1
        : (idx + direction + forProvider.length) % forProvider.length;
    return forProvider[nextIdx] ?? null;
}
//# sourceMappingURL=models.js.map