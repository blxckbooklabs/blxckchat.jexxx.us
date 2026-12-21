import { NextResponse } from 'next/server';
import {
  fetchProviderModels,
  type ModelsProvider,
} from '@/lib/provider-models';
import { getServerUserIdFromRequest } from '@/lib/serverAuth';
import { miniCorsHeaders } from '@/lib/mini-cors';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';

export const runtime = 'nodejs';

function getModelsCorsHeaders(origin: string | null) {
  return {
    ...miniCorsHeaders(origin),
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, x-openai-key, x-grok-key, x-gemini-key, x-kimi-key, x-groq-key, x-openrouter-key, x-anthropic-key, x-kingdom-key, x-ollama-url',
  };
}

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: getModelsCorsHeaders(req.headers.get('origin')) });
}

export async function POST(req: Request) {
  const corsHeaders = getModelsCorsHeaders(req.headers.get('origin'));
  try {
    const rl = checkRateLimit(`models:${getClientIp(req)}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again shortly.' },
        { status: 429, headers: { ...corsHeaders, 'Retry-After': String(rl.retryAfterSeconds) } },
      );
    }

    const body = await req.json();
    const provider = body.provider as ModelsProvider;

    if (provider === 'ollama') {
      const userId = await getServerUserIdFromRequest(req);
      if (!userId) {
        return NextResponse.json(
          { error: 'Authentication required for custom Ollama endpoints' },
          { status: 401, headers: corsHeaders },
        );
      }
    }

    const models = await fetchProviderModels({
      provider,
      openaiKey: req.headers.get('x-openai-key'),
      anthropicKey: req.headers.get('x-anthropic-key'),
      grokKey: req.headers.get('x-grok-key'),
      geminiKey: req.headers.get('x-gemini-key'),
      kimiKey: req.headers.get('x-kimi-key'),
      groqKey: req.headers.get('x-groq-key'),
      openrouterKey: req.headers.get('x-openrouter-key'),
      kingdomKey: req.headers.get('x-kingdom-key'),
      ollamaUrl: req.headers.get('x-ollama-url'),
    });

    if (!models.length) {
      return NextResponse.json(
        { error: 'No models found — verify your API key and try again' },
        { status: 400, headers: corsHeaders },
      );
    }

    return NextResponse.json({ models }, { headers: corsHeaders });
  } catch (error) {
    console.error('Models fetch error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch models — verify your provider configuration and API key.' },
      { status: 400, headers: corsHeaders },
    );
  }
}