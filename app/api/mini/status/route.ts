import { NextResponse } from 'next/server';
import { getServerUserIdFromRequest } from '@/lib/serverAuth';
import { loadUserByokSettings, resolveActiveByok } from '@/lib/byok-server';
import {
  nativeKeyPresence,
  resolveNativeBlxckchatCredentials,
  resolveUserPlan,
} from '@/lib/devotee-entitlement';
import { miniCorsHeaders, miniOptionsResponse } from '@/lib/mini-cors';

export const runtime = 'nodejs';

export async function OPTIONS(req: Request) {
  return miniOptionsResponse(req);
}

/** Lightweight BYOK + auth probe for Mini widget (no API keys in response). */
export async function GET(req: Request) {
  const origin = req.headers.get('origin');
  const userId = await getServerUserIdFromRequest(req);
  if (!userId) {
    return NextResponse.json(
      { authenticated: false, byokConfigured: false },
      { status: 401, headers: miniCorsHeaders(origin) },
    );
  }

  const settings = await loadUserByokSettings(userId);
  const resolved = resolveActiveByok(settings);
  const nativeCreds = !resolved ? await resolveNativeBlxckchatCredentials(userId) : null;
  const keys = nativeKeyPresence();
  const plan = await resolveUserPlan(userId);

  return NextResponse.json(
    {
      authenticated: true,
      userId,
      plan,
      // booleans only — never secret values
      nativeKeys: keys,
      byokConfigured: !!resolved || !!nativeCreds,
      nativeMode: !resolved && !!nativeCreds,
      activeProvider:
        resolved?.activeProvider ??
        nativeCreds?.provider ??
        settings?.activeProvider ??
        null,
      model: resolved?.model ?? nativeCreds?.model ?? null,
    },
    {
      headers: {
        ...miniCorsHeaders(origin),
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    },
  );
}