/**
 * Kingdom Agent — JEXXXUS | CLI parity for blxckchat.jexxx.us
 * Clerk-scoped vault CRUD + VEIL/TV/Bible/Law tools via jexxxus-cli registry.
 */
export const runtime = "nodejs";
export const maxDuration = 120;

import type { IncomingChatMessage } from "@/lib/chat-message-normalizer";
import { KINGDOM_PROVIDERS, type AgentProvider } from "@/lib/kingdom-agent/providers";
import {
  hasNativeServerKeys,
  resolveNativeBlxckchatPlan,
  resolveUserPlan,
  type NativeCredentialEntry,
} from "@/lib/devotee-entitlement";
import {
  runKingdomAgent,
  runKingdomAgentStreamResponse,
} from "@/lib/kingdom-agent/run-kingdom-agent";
import { resolveWebAccountSession } from "@/lib/kingdom-agent/web-session";
import {
  estimateJsonBytes,
  MAX_API_PAYLOAD_BYTES,
  trimProjectInstructionsForApi,
} from "@/lib/chat-payload-limits";
import { normalizeMessagesForApiPayload } from "@/lib/normalize-agent-payload";
import { miniCorsHeaders } from "@/lib/mini-cors";
import { assertSafeOllamaUrl } from "@/lib/url-safety";
import { checkRateLimit } from "@/lib/rate-limit";

function getAgentCorsHeaders(origin: string | null) {
  return {
    ...miniCorsHeaders(origin),
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, X-Provider, x-openai-key, x-grok-key, x-venice-key, x-abliteration-key, x-gemini-key, x-kimi-key, x-groq-key, x-openrouter-key, x-kingdom-key, x-anthropic-key, x-ollama-url",
  };
}

export async function OPTIONS(req: Request) {
  return new Response(null, {
    status: 204,
    headers: getAgentCorsHeaders(req.headers.get("origin")),
  });
}

export async function POST(req: Request) {
  const corsHeaders = getAgentCorsHeaders(req.headers.get("origin"));
  try {
    const sessionResult = await resolveWebAccountSession();
    if (!sessionResult.ok) {
      return new Response(
        JSON.stringify({
          error: "Authentication Required",
          message: sessionResult.message,
          signature: "♡ BLXCKCHAT Kingdom Agent",
        }),
        { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    }

    const rl = checkRateLimit(`agent:${sessionResult.session.creds.userId}`, 30, 60_000);
    if (!rl.allowed) {
      return new Response(
        JSON.stringify({
          error: "Rate Limited",
          message: "Too many agent requests. Please wait a moment and try again.",
          signature: "♡ BLXCKCHAT Kingdom Agent",
        }),
        {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": String(rl.retryAfterSeconds),
            ...corsHeaders,
          },
        },
      );
    }

    const rawBody = await req.json();
    if (estimateJsonBytes(rawBody) > MAX_API_PAYLOAD_BYTES) {
      return new Response(
        JSON.stringify({
          error: "Payload Too Large",
          message:
            "This chat history is too large to send. Start a new chat in the sidebar (+) or delete oversized messages from a prior streaming glitch.",
          signature: "♡ BLXCKCHAT Kingdom Agent",
        }),
        { status: 413, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    }

    const {
      messages = [],
      provider = "grok",
      nativeProvider = null,
      model,
      mode = "venus",
      projectInstructions = "",
      globalInstructions = "",
      stream = true,
      connectionContactId = "",
    } = rawBody;

    const providerKey = provider as AgentProvider;
    const providerConfig = KINGDOM_PROVIDERS[providerKey];
    if (!providerConfig) {
      return new Response(
        JSON.stringify({ error: "Invalid provider", message: `Unknown provider: ${provider}` }),
        { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    }

    let resolvedProvider: AgentProvider = providerKey;
    let resolvedModel = model || providerConfig.defaultModel;
    let apiKey = req.headers.get(providerConfig.keyHeader);
    let nativeFallback: NativeCredentialEntry | null = null;

    if (providerKey === "ollama") {
      try {
        apiKey = await assertSafeOllamaUrl(apiKey ?? "");
      } catch (urlErr) {
        return new Response(
          JSON.stringify({
            error: "Invalid Ollama URL",
            message: urlErr instanceof Error ? urlErr.message : "Invalid Ollama URL",
            signature: "♡ BLXCKCHAT Kingdom Agent",
          }),
          { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } },
        );
      }
    }

    if (!apiKey && providerKey !== "bonsai" && providerKey !== "ollama") {
      const preferredNative =
        nativeProvider === "grok" ||
        nativeProvider === "venice" ||
        nativeProvider === "abliteration"
          ? nativeProvider
          : providerKey === "grok" ||
              providerKey === "venice" ||
              providerKey === "abliteration"
            ? providerKey
            : null;
      const nativePlan = await resolveNativeBlxckchatPlan(
        sessionResult.session.creds.userId,
        preferredNative,
      );
      if (nativePlan) {
        resolvedProvider = nativePlan.primary.provider;
        const requestedChatModel =
          typeof model === "string" &&
          model.trim() &&
          providerKey === nativePlan.primary.provider &&
          !/(imagine|image|video|audio|tts|whisper|embed|realtime|moderation|transcribe)/i.test(model)
            ? model.trim()
            : "";
        resolvedModel = requestedChatModel || nativePlan.primary.model;
        apiKey = nativePlan.primary.apiKey;
        nativeFallback = nativePlan.fallback;
      } else {
        const plan = await resolveUserPlan(sessionResult.session.creds.userId);
        const keysPresent = hasNativeServerKeys();
        if (plan === "devotee" && !keysPresent) {
          return new Response(
            JSON.stringify({
              error: "Native Keys Missing",
              message:
                "Platform-native AI keys are not configured on this deployment. Set XAI_API (or XAI_API_KEY) and/or VENICE_AI_API (or VENICE_API_KEY) on the blxckchat.jexxx.us Vercel project.",
            }),
            { status: 503, headers: { "Content-Type": "application/json", ...corsHeaders } },
          );
        }
        return new Response(
          JSON.stringify({
            error: "Devotee Plan or API Key Required",
            message:
              "Upgrade to Devotee ($27/mo) for platform-native BLXCKCHAT AI. BYOK is available in JEXXXUS | CLI for power users.",
          }),
          { status: 401, headers: { "Content-Type": "application/json", ...corsHeaders } },
        );
      }
    }

    const buildInput = (p: AgentProvider, key: string, m: string) => ({
      session: sessionResult.session,
      messages: normalizeMessagesForApiPayload(messages as IncomingChatMessage[]),
      provider: p,
      apiKey: key,
      model: m,
      mode,
      projectInstructions: trimProjectInstructionsForApi(projectInstructions),
      globalInstructions: trimProjectInstructionsForApi(globalInstructions),
      connectionContactId: typeof connectionContactId === "string" && connectionContactId ? connectionContactId : undefined,
    });

    const agentInput = buildInput(resolvedProvider, apiKey ?? "", resolvedModel);

    const primaryErrMsg = (err: unknown) =>
      err instanceof Error ? err.message : String(err);

    if (stream) {
      try {
        return await runKingdomAgentStreamResponse(agentInput, corsHeaders);
      } catch (primaryErr) {
        if (nativeFallback) {
          console.warn(
            `[BLXCKCHAT] Primary ${resolvedProvider} failed, falling back to ${nativeFallback.provider}:`,
            primaryErr,
          );
          try {
            return await runKingdomAgentStreamResponse(
              buildInput(
                nativeFallback.provider,
                nativeFallback.apiKey,
                nativeFallback.model,
              ),
              corsHeaders,
            );
          } catch (fallbackErr) {
            throw new Error(
              `${primaryErrMsg(primaryErr)} | Fallback ${nativeFallback.provider} also failed: ${primaryErrMsg(fallbackErr)}`,
            );
          }
        }
        throw primaryErr;
      }
    }

    let result;
    try {
      result = await runKingdomAgent(agentInput);
    } catch (primaryErr) {
      if (nativeFallback) {
        console.warn(
          `[BLXCKCHAT] Primary ${resolvedProvider} failed, falling back to ${nativeFallback.provider}:`,
          primaryErr,
        );
        try {
          result = await runKingdomAgent(
            buildInput(
              nativeFallback.provider,
              nativeFallback.apiKey,
              nativeFallback.model,
            ),
          );
        } catch (fallbackErr) {
          throw new Error(
            `${primaryErrMsg(primaryErr)} | Fallback ${nativeFallback.provider} also failed: ${primaryErrMsg(fallbackErr)}`,
          );
        }
      } else {
        throw primaryErr;
      }
    }

    return new Response(
      JSON.stringify({
        text: result.text,
        provider: result.provider,
        model: result.model,
        agent: true,
        steps: result.steps,
        signature: "♡💦 BLXCKCHAT Kingdom Agent",
      }),
      { headers: { "Content-Type": "application/json", ...corsHeaders } },
    );
  } catch (error) {
    console.error("[Kingdom Agent] Error:", error);
    return new Response(
      JSON.stringify({
        error: "Agent Failed",
        message: "The Kingdom Agent encountered an error while processing your request. Please try again.",
        signature: "♡ BLXCKCHAT Kingdom Agent",
      }),
      { status: 500, headers: { "Content-Type": "application/json", ...corsHeaders } },
    );
  }
}