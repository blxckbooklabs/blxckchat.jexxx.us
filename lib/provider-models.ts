/**
 * Live model discovery for BYOK cloud providers.
 * Endpoints aligned with jexxx.us-cli catalog, Bolt DIY, and Open WebUI.
 */
import { assertSafeOllamaUrl } from '@/lib/url-safety';

export type ModelsProvider =
  | 'openai'
  | 'anthropic'
  | 'grok'
  | 'gemini'
  | 'kimi'
  | 'groq'
  | 'openrouter'
  | 'ollama'
  | 'kingdom';

const FETCH_TIMEOUT_MS = 12_000;

/** HF Inference Providers — OpenAI-compatible router (canonical BYOK surface). */
export const HF_INFERENCE_ROUTER_BASE = 'https://router.huggingface.co/v1';

/** Legacy JEXXXUS dedicated Inference Endpoint — merge if deployed models exist. */
const HF_KINGDOM_DEDICATED_ENDPOINT =
  'https://kcx3mijtq0pfkvtc.us-east-1.aws.endpoints.huggingface.cloud/v1';

const STATIC_FALLBACKS: Partial<Record<ModelsProvider, string[]>> = {
  openai: [
    'gpt-5.2',
    'gpt-5.1',
    'gpt-5',
    'gpt-4.1',
    'gpt-4.1-mini',
    'o3',
    'o4-mini',
    'gpt-4o',
  ],
  anthropic: [
    'claude-sonnet-4-6',
    'claude-opus-4-6',
    'claude-sonnet-4-5',
    'claude-haiku-4-5',
    'claude-3-7-sonnet-20250219',
  ],
  gemini: [
    'gemini-2.5-pro',
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash',
  ],
  grok: [
    'grok-4',
    'grok-4-fast-reasoning',
    'grok-4-fast-non-reasoning',
    'grok-3',
    'grok-3-mini',
  ],
  kimi: [
    'kimi-k2.5',
    'kimi-k2-turbo-preview',
    'kimi-k2-0711-preview',
    'moonshot-v1-128k',
  ],
  groq: [
    'llama-3.3-70b-versatile',
    'openai/gpt-oss-120b',
    'qwen/qwen3-32b',
    'llama-3.1-8b-instant',
  ],
};

const CHAT_MODEL_EXCLUDE =
  /embed|embedding|tts|whisper|dall-e|davinci|babbage|moderation|realtime|audio|transcribe|search|sora|image|vision-preview|computer-use/i;

export function resolveModelsEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/$/, '');
  if (trimmed.endsWith('/v1')) return `${trimmed}/models`;
  return `${trimmed}/v1/models`;
}

function uniqueSorted(ids: readonly string[]): string[] {
  return [...new Set(ids.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function mergeWithFallback(provider: ModelsProvider, live: string[]): string[] {
  const fallback = STATIC_FALLBACKS[provider] ?? [];
  return uniqueSorted([...live, ...fallback]);
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(url, {
    ...init,
    redirect: 'manual',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status >= 300 && res.status < 400) {
    throw new Error(`Unexpected redirect from provider (${res.status})`);
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Invalid response from provider (${res.status})`);
  }
  if (!res.ok) {
    throw new Error(`Provider request failed (${res.status})`);
  }
  return data;
}

/** OpenAI-compatible GET /v1/models */
export async function fetchOpenAiCompatibleModels(
  baseUrl: string,
  apiKey?: string,
): Promise<string[]> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey?.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }

  const data = (await fetchJson(resolveModelsEndpoint(baseUrl), {
    headers,
  })) as {
    data?: Array<{ id?: string }>;
    models?: Array<{ id?: string; name?: string }>;
  };

  const fromData = (data.data ?? [])
    .map((m) => m.id)
    .filter((id): id is string => Boolean(id));
  if (fromData.length > 0) return fromData;

  return (data.models ?? [])
    .map((m) => m.id ?? m.name)
    .filter((id): id is string => Boolean(id));
}

async function fetchOpenAiModels(key: string): Promise<string[]> {
  const data = (await fetchJson('https://api.openai.com/v1/models', {
    headers: { Authorization: `Bearer ${key}` },
  })) as { data?: Array<{ id?: string }> };

  const ids = (data.data ?? [])
    .map((m) => m.id)
    .filter((id): id is string => Boolean(id))
    .filter((id) => !CHAT_MODEL_EXCLUDE.test(id))
    .filter(
      (id) =>
        /^(gpt-|o[0-9]|chatgpt-)/i.test(id) ||
        id.startsWith('ft:') ||
        id.includes('gpt-4'),
    );

  return mergeWithFallback('openai', ids);
}

async function fetchAnthropicModels(key: string): Promise<string[]> {
  const data = (await fetchJson('https://api.anthropic.com/v1/models', {
    headers: {
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'models-2025-01-01',
    },
  })) as { data?: Array<{ id?: string; type?: string }> };

  const ids = (data.data ?? [])
    .filter((m) => !m.type || m.type === 'model')
    .map((m) => m.id)
    .filter((id): id is string => Boolean(id))
    .filter((id) => id.toLowerCase().includes('claude'));

  return mergeWithFallback('anthropic', ids);
}

async function fetchGrokModels(key: string): Promise<string[]> {
  try {
    const data = (await fetchJson('https://api.x.ai/v1/models', {
      headers: { Authorization: `Bearer ${key}` },
    })) as {
      data?: Array<{ id?: string }>;
      models?: Array<{ id?: string }>;
    };

    const list = data.data ?? data.models ?? [];
    const ids = list
      .map((m) => m.id)
      .filter((id): id is string => Boolean(id))
      .filter((id) => id.toLowerCase().includes('grok'));

    if (ids.length > 0) return uniqueSorted(ids);
  } catch {
    /* xAI model list may be unavailable — use static fallbacks */
  }
  return mergeWithFallback('grok', []);
}

async function fetchGeminiModels(key: string): Promise<string[]> {
  const collected: string[] = [];

  // OpenAI-compatible Gemini surface (often most current model IDs)
  try {
    const compatible = await fetchOpenAiCompatibleModels(
      'https://generativelanguage.googleapis.com/v1beta/openai',
      key,
    );
    collected.push(
      ...compatible.filter(
        (id) =>
          id.toLowerCase().includes('gemini') &&
          !CHAT_MODEL_EXCLUDE.test(id),
      ),
    );
  } catch {
    /* try native list */
  }

  // Native Gemini API
  try {
    const data = (await fetchJson(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`,
    )) as {
      models?: Array<{
        name?: string;
        supportedGenerationMethods?: string[];
      }>;
    };

    const native = (data.models ?? [])
      .filter((m) => {
        const name = (m.name ?? '').replace('models/', '');
        if (!/^gemini/i.test(name)) return false;
        if (CHAT_MODEL_EXCLUDE.test(name)) return false;
        if (m.supportedGenerationMethods?.length) {
          return m.supportedGenerationMethods.includes('generateContent');
        }
        return true;
      })
      .map((m) => (m.name ?? '').replace('models/', ''))
      .filter(Boolean);

    collected.push(...native);
  } catch {
    /* merge fallbacks below */
  }

  const merged = mergeWithFallback('gemini', collected);
  if (merged.length > 0) return merged;

  throw new Error('No Gemini models returned — check your API key at aistudio.google.com');
}

async function fetchKimiModels(key: string): Promise<string[]> {
  const bases = ['https://api.moonshot.ai/v1', 'https://api.moonshot.cn/v1'];
  let lastError = 'Moonshot API unreachable';

  for (const base of bases) {
    try {
      const ids = await fetchOpenAiCompatibleModels(base, key);
      if (ids.length > 0) return uniqueSorted(ids);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  const fallback = mergeWithFallback('kimi', []);
  if (fallback.length > 0) return fallback;
  throw new Error(lastError);
}

async function fetchGroqModels(key: string): Promise<string[]> {
  return uniqueSorted(
    await fetchOpenAiCompatibleModels('https://api.groq.com/openai/v1', key),
  );
}

async function fetchOpenRouterModels(key?: string): Promise<string[]> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (key && key.length > 5) {
    headers.Authorization = `Bearer ${key}`;
  }

  const data = (await fetchJson('https://openrouter.ai/api/v1/models', {
    headers,
  })) as { data?: Array<{ id?: string }> };

  const ids = (data.data ?? [])
    .map((m) => m.id)
    .filter((id): id is string => Boolean(id));

  return uniqueSorted(['openrouter/auto', ...ids]);
}

async function fetchOllamaModels(url: string): Promise<string[]> {
  const validated = await assertSafeOllamaUrl(url);
  const root = validated
    .replace(/\/api$/, '')
    .replace(/\/v1$/, '')
    .replace(/\/$/, '');

  const data = (await fetchJson(`${root}/api/tags`)) as {
    models?: Array<{ name?: string }>;
  };

  const names = (data.models ?? [])
    .map((m) => m.name)
    .filter((name): name is string => Boolean(name));

  if (names.length === 0) {
    throw new Error('Ollama returned no models — pull a model with `ollama pull`');
  }
  return uniqueSorted(names);
}

async function fetchHubWarmInferenceModels(
  key?: string,
): Promise<string[]> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (key && key.length > 5) {
    headers.Authorization = `Bearer ${key}`;
  }

  const hub = (await fetchJson(
    'https://huggingface.co/api/models?inference_provider=all&limit=500',
    { headers },
  )) as Array<{ id?: string; modelId?: string }>;

  if (!Array.isArray(hub) || hub.length === 0) return [];

  return uniqueSorted(
    hub.map((m) => m.id ?? m.modelId).filter((id): id is string => Boolean(id)),
  );
}

async function fetchKingdomModels(key?: string): Promise<string[]> {
  const collected: string[] = [];
  let routerError: string | null = null;

  // Primary: HF Inference Providers router (models that actually route to live providers)
  try {
    const routerModels = await fetchOpenAiCompatibleModels(
      HF_INFERENCE_ROUTER_BASE,
      key,
    );
    collected.push(...routerModels);
  } catch (err) {
    routerError = err instanceof Error ? err.message : String(err);
  }

  // Secondary: JEXXXUS dedicated endpoint deployments (if any)
  if (key && key.length > 5) {
    try {
      const endpointModels = await fetchOpenAiCompatibleModels(
        HF_KINGDOM_DEDICATED_ENDPOINT,
        key,
      );
      collected.push(...endpointModels);
    } catch {
      /* optional custom endpoint */
    }
  }

  if (collected.length > 0) {
    return uniqueSorted(collected);
  }

  // Fallback: Hub warm inference catalog (broader than router list)
  const hubModels = await fetchHubWarmInferenceModels(key);
  if (hubModels.length > 0) return hubModels;

  throw new Error(
    routerError ||
      'Hugging Face inference router unreachable — check network or HF token',
  );
}

export interface FetchProviderModelsInput {
  provider: ModelsProvider;
  openaiKey?: string | null;
  anthropicKey?: string | null;
  grokKey?: string | null;
  geminiKey?: string | null;
  kimiKey?: string | null;
  groqKey?: string | null;
  openrouterKey?: string | null;
  ollamaUrl?: string | null;
  kingdomKey?: string | null;
}

export async function fetchProviderModels(
  input: FetchProviderModelsInput,
): Promise<string[]> {
  const { provider } = input;

  switch (provider) {
    case 'openai': {
      const key = input.openaiKey?.trim();
      if (!key) throw new Error('Missing OpenAI API key');
      return fetchOpenAiModels(key);
    }
    case 'anthropic': {
      const key = input.anthropicKey?.trim();
      if (!key) throw new Error('Missing Anthropic API key');
      return fetchAnthropicModels(key);
    }
    case 'grok': {
      const key = input.grokKey?.trim();
      if (!key) throw new Error('Missing xAI API key');
      return fetchGrokModels(key);
    }
    case 'gemini': {
      const key = input.geminiKey?.trim();
      if (!key) throw new Error('Missing Gemini API key');
      return fetchGeminiModels(key);
    }
    case 'kimi': {
      const key = input.kimiKey?.trim();
      if (!key) throw new Error('Missing Kimi (Moonshot) API key');
      return fetchKimiModels(key);
    }
    case 'groq': {
      const key = input.groqKey?.trim();
      if (!key) throw new Error('Missing Groq API key');
      return fetchGroqModels(key);
    }
    case 'openrouter':
      return fetchOpenRouterModels(input.openrouterKey?.trim());
    case 'ollama':
      return fetchOllamaModels(input.ollamaUrl || 'http://localhost:11434');
    case 'kingdom':
      return fetchKingdomModels(input.kingdomKey?.trim());
    default:
      throw new Error(`Invalid provider: ${provider}`);
  }
}