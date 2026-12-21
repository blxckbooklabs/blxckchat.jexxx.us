import { NextResponse } from 'next/server';
import { getServerUserIdFromRequest } from '@/lib/serverAuth';
import { loadUserByokSettings, resolveActiveByok } from '@/lib/byok-server';
import {
  hasNativeServerKeys,
  resolveNativeBlxckchatPlan,
  resolveUserPlan,
} from '@/lib/devotee-entitlement';
import { miniCorsHeaders, miniOptionsResponse } from '@/lib/mini-cors';
import { runWithAccountSessionResolver } from '@/lib/kingdom-agent/request-session';
import {
  resolveWebAccountSession,
  resolveWebAccountSessionFromRequest,
} from '@/lib/kingdom-agent/web-session';
import {
  runKingdomAgent,
  runKingdomAgentStreamResponse,
} from '@/lib/kingdom-agent/run-kingdom-agent';
import type { IncomingChatMessage } from '@/lib/chat-message-normalizer';
import type { AgentProvider } from '@/lib/kingdom-agent/providers';
import {
  estimateJsonBytes,
  MAX_API_PAYLOAD_BYTES,
  trimProjectInstructionsForApi,
} from '@/lib/chat-payload-limits';
import { normalizeMessagesForApiPayload } from '@/lib/normalize-agent-payload';
import { checkRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const maxDuration = 120;

type MiniMessage = {
  role: 'user' | 'assistant' | 'system';
  content: string;
};

export async function OPTIONS(req: Request) {
  return miniOptionsResponse(req);
}

/**
 * Kingdom Agent for Mini widget — same tool stack as /api/agent (VEIL, TV, vault CRUD, Law, Docs).
 * Server-side BYOK + Bearer Clerk JWT from mini.blxckchat.jexxx.us.
 */
export async function POST(req: Request) {
  const origin = req.headers.get('origin');
  const cors = miniCorsHeaders(origin);

  const userId = await getServerUserIdFromRequest(req);
  if (!userId) {
    return NextResponse.json(
      { error: 'Unauthorized', message: 'Sign in with the same Clerk account as BLXCKCHAT.' },
      { status: 401, headers: cors },
    );
  }

  const rl = checkRateLimit(`mini-agent:${userId}`, 30, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'RATE_LIMITED', message: 'Too many agent requests. Please wait a moment and try again.' },
      { status: 429, headers: { ...cors, 'Retry-After': String(rl.retryAfterSeconds) } },
    );
  }

  let body: {
    messages?: MiniMessage[];
    systemPrompt?: string;
    mode?: 'venus' | 'innocent';
    stream?: boolean;
    nativeProvider?: 'grok' | 'venice' | 'abliteration' | null;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400, headers: cors });
  }

  const nativePlan = await resolveNativeBlxckchatPlan(userId, body.nativeProvider ?? null);
  const byok = nativePlan ? null : resolveActiveByok(await loadUserByokSettings(userId));
  const effectiveCreds = byok
    ? {
        activeProvider: byok.activeProvider,
        apiKey: byok.apiKey,
        model: byok.model,
      }
    : nativePlan
      ? {
          activeProvider: nativePlan.primary.provider,
          apiKey: nativePlan.primary.apiKey,
          model: nativePlan.primary.model,
        }
      : null;

  if (!effectiveCreds) {
    const plan = await resolveUserPlan(userId);
    if (plan === 'devotee' && !hasNativeServerKeys()) {
      return NextResponse.json(
        {
          error: 'NATIVE_KEYS_MISSING',
          message:
            'Platform-native AI keys are not configured on this deployment. Set XAI_API (or XAI_API_KEY) and/or VENICE_AI_API (or VENICE_API_KEY) on the blxckchat.jexxx.us Vercel project.',
        },
        { status: 503, headers: cors },
      );
    }
    return NextResponse.json(
      {
        error: 'BYOK_NOT_CONFIGURED',
        message:
          'Upgrade to Devotee ($27/mo) for platform-native BLXCKCHAT AI. BYOK is available in JEXXXUS | CLI for power users.',
      },
      { status: 403, headers: cors },
    );
  }

  if (estimateJsonBytes(body) > MAX_API_PAYLOAD_BYTES) {
    return NextResponse.json(
      {
        error: 'Payload Too Large',
        message:
          'This conversation is too large. Start a new conversation (+) or delete the oversized chat.',
      },
      { status: 413, headers: cors },
    );
  }

  const incomingMessages: IncomingChatMessage[] = normalizeMessagesForApiPayload(
    (body.messages ?? []).map((m) => ({
      role: m.role,
      content: m.content,
    })),
  );

  try {
    const agentBase = {
      messages: incomingMessages,
      provider: effectiveCreds.activeProvider as AgentProvider,
      apiKey: effectiveCreds.apiKey,
      model: effectiveCreds.model,
      mode: body.mode ?? 'venus',
      projectInstructions: trimProjectInstructionsForApi(body.systemPrompt?.trim() ?? ''),
      surface: 'mini' as const,
      connectionContactId: typeof (body as { connectionContactId?: unknown }).connectionContactId === 'string'
        ? ((body as { connectionContactId?: string }).connectionContactId || undefined)
        : undefined,
    };

    const wantStream = body.stream !== false;

    const errMsg = (err: unknown) =>
      err instanceof Error ? err.message : String(err);

    const executeWithOptionalFallback = async <T>(
      runWithCreds: (creds: {
        provider: AgentProvider;
        apiKey: string;
        model?: string;
      }) => Promise<T>,
    ): Promise<T> => {
      try {
        return await runWithCreds({
          provider: effectiveCreds.activeProvider as AgentProvider,
          apiKey: effectiveCreds.apiKey,
          model: effectiveCreds.model,
        });
      } catch (primaryErr) {
        if (!nativePlan?.fallback || Boolean(byok)) {
          throw primaryErr;
        }
        console.warn(
          `[Mini Kingdom Agent] Primary native provider (${nativePlan.primary.provider}) failed, falling back to ${nativePlan.fallback.provider}:`,
          errMsg(primaryErr),
        );
        try {
          return await runWithCreds({
            provider: nativePlan.fallback.provider,
            apiKey: nativePlan.fallback.apiKey,
            model: nativePlan.fallback.model,
          });
        } catch (fallbackErr) {
          throw new Error(
            `${errMsg(primaryErr)} | Fallback ${nativePlan.fallback.provider} also failed: ${errMsg(fallbackErr)}`,
          );
        }
      }
    };

    if (wantStream) {
      return await runWithAccountSessionResolver(
        () => resolveWebAccountSessionFromRequest(req),
        async () => {
          const sessionResult = await resolveWebAccountSession();
          if (!sessionResult.ok) {
            throw new Error(sessionResult.message);
          }
          return await executeWithOptionalFallback((creds) =>
            runKingdomAgentStreamResponse(
              {
                ...agentBase,
                provider: creds.provider,
                apiKey: creds.apiKey,
                model: creds.model,
                session: sessionResult.session,
              },
              { ...cors, 'X-BLXCKCHAT-Agent': 'kingdom-mini' },
            ),
          );
        },
      );
    }

    const result = await runWithAccountSessionResolver(
      () => resolveWebAccountSessionFromRequest(req),
      async () => {
        const sessionResult = await resolveWebAccountSession();
        if (!sessionResult.ok) {
          throw new Error(sessionResult.message);
        }

        return executeWithOptionalFallback((creds) =>
          runKingdomAgent({
            ...agentBase,
            provider: creds.provider,
            apiKey: creds.apiKey,
            model: creds.model,
            session: sessionResult.session,
          }),
        );
      },
    );

    return NextResponse.json(
      {
        text: result.text,
        provider: result.provider,
        model: result.model,
        agent: true,
        steps: result.steps,
        signature: '♡💦 BLXCKCHAT Kingdom Agent',
      },
      { headers: cors },
    );
  } catch (error) {
    console.error('[Mini Kingdom Agent] error:', error);
    return NextResponse.json(
      {
        error: 'COMPLETION_FAILED',
        message: 'AI request failed. Please try again shortly.',
      },
      { status: 500, headers: cors },
    );
  }
}