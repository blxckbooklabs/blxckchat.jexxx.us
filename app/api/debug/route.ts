/**
 * Development-only debug endpoint — disabled in production (404) and restricted to admins.
 */
import { NextResponse } from 'next/server';
import { getServerAuthContext } from '@/lib/serverAuth';

export const runtime = 'nodejs';

export async function GET() {
  if (process.env.NODE_ENV !== 'development') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const { userId, isAdmin } = await getServerAuthContext();
  if (!userId || !isAdmin) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  return NextResponse.json({
    authenticated: true,
    isAdmin: true,
    env: process.env.NODE_ENV,
  });
}
