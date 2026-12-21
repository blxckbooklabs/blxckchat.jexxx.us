import { NextResponse } from 'next/server';
import { getServerAuthContext, getServerUserId } from '@/lib/serverAuth';
import { emitPersonaEvent, fetchAnalyticsOverview, fetchDivinityLeaderboard, fetchDivinityWeekly, type PersonaEventType } from '@/lib/analytics';
import { checkRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';

const VALID_EVENT_TYPES = new Set<PersonaEventType>([
  'persona_selected',
  'message_sent',
  'image_attached',
  'file_attached',
  'branch_switch',
  'tts_play',
  'persona_creation',
  'vision_pattern_executed',
  'subscription_signal',
]);

const MAX_METADATA_BYTES = 4096;

/**
 * POST /api/admin/divinity-analytics
 * Emit a persona event. Called from client-side useChatStore (fire-and-forget).
 */
export async function POST(req: Request) {
  try {
    const userId = await getServerUserId();
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rl = checkRateLimit(`analytics:${userId}`, 60, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many requests' },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } },
      );
    }

    const body = await req.json();
    const { personaId, projectId, eventType, metadata } = body ?? {};

    if (typeof personaId !== 'string' || !personaId.trim() || personaId.length > 120) {
      return NextResponse.json({ error: 'Invalid personaId' }, { status: 400 });
    }
    if (typeof eventType !== 'string' || !VALID_EVENT_TYPES.has(eventType as PersonaEventType)) {
      return NextResponse.json({ error: 'Invalid eventType' }, { status: 400 });
    }
    if (projectId !== undefined && projectId !== null && (typeof projectId !== 'string' || projectId.length > 120)) {
      return NextResponse.json({ error: 'Invalid projectId' }, { status: 400 });
    }

    let safeMetadata: Record<string, unknown> = {};
    if (metadata !== undefined && metadata !== null) {
      if (typeof metadata !== 'object' || Array.isArray(metadata)) {
        return NextResponse.json({ error: 'Invalid metadata' }, { status: 400 });
      }
      if (Buffer.byteLength(JSON.stringify(metadata), 'utf8') > MAX_METADATA_BYTES) {
        return NextResponse.json({ error: 'Metadata too large' }, { status: 400 });
      }
      safeMetadata = metadata as Record<string, unknown>;
    }

    await emitPersonaEvent({
      userId,
      projectId: projectId ?? null,
      personaId: personaId.trim(),
      eventType: eventType as PersonaEventType,
      metadata: safeMetadata,
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (process.env.NODE_ENV === 'development') {
      console.warn('[Analytics API Bypass]', error);
      return NextResponse.json({ ok: true });
    }
    console.error('[Analytics API] POST error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

/**
 * GET /api/admin/divinity-analytics
 * Fetch the leaderboard + weekly data. Admin-only.
 */
export async function GET() {
  try {
    const { userId, isAdmin } = await getServerAuthContext();
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const [leaderboard, weekly, overview] = await Promise.all([
      fetchDivinityLeaderboard(),
      fetchDivinityWeekly(),
      fetchAnalyticsOverview(30),
    ]);

    return NextResponse.json({ leaderboard, weekly, overview });
  } catch (error) {
    console.error('[Analytics API] GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
