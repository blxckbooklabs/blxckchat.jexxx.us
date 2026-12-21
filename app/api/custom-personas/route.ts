import { NextResponse } from 'next/server';
import { getServerUserId } from '@/lib/serverAuth';
import { getSupabase, getSupabaseAdmin } from '@/lib/supabase';

export const runtime = 'nodejs';

export async function GET() {
  const userId = await getServerUserId();
  if (!userId) return new NextResponse('Unauthorized', { status: 401 });

  // Use admin client because the anon key won't have the user's JWT context server-side
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('custom_personas')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });

  if (error) {
    console.error('[Custom Personas API] GET error:', error);
    return NextResponse.json({ error: 'Failed to load custom personas' }, { status: 500 });
  }
  return NextResponse.json(data ?? []);
}

const MAX_NAME_LEN = 120;
const MAX_ICON_LEN = 32;
const MAX_TAGLINE_LEN = 240;
const MAX_CONTENT_LEN = 50_000;
const MAX_VOICE_LEN = 80;

export async function POST(req: Request) {
  const userId = await getServerUserId();
  if (!userId) return new NextResponse('Unauthorized', { status: 401 });

  const body = await req.json();
  const { name, icon = '🪽', tagline = '', safe_content = '', spicy_content = '', tts_voice } = body ?? {};

  if (typeof name !== 'string' || name.trim().length < 3 || name.length > MAX_NAME_LEN) {
    return NextResponse.json({ error: `Name must be between 3 and ${MAX_NAME_LEN} characters.` }, { status: 400 });
  }
  if (typeof safe_content !== 'string' || safe_content.trim().length < 50 || safe_content.length > MAX_CONTENT_LEN) {
    return NextResponse.json({ error: `Safe content must be between 50 and ${MAX_CONTENT_LEN} characters.` }, { status: 400 });
  }
  if (typeof icon !== 'string' || icon.length > MAX_ICON_LEN) {
    return NextResponse.json({ error: 'Invalid icon.' }, { status: 400 });
  }
  if (typeof tagline !== 'string' || tagline.length > MAX_TAGLINE_LEN) {
    return NextResponse.json({ error: 'Invalid tagline.' }, { status: 400 });
  }
  if (typeof spicy_content !== 'string' || spicy_content.length > MAX_CONTENT_LEN) {
    return NextResponse.json({ error: 'Invalid spicy content.' }, { status: 400 });
  }
  if (tts_voice !== undefined && tts_voice !== null && (typeof tts_voice !== 'string' || tts_voice.length > MAX_VOICE_LEN)) {
    return NextResponse.json({ error: 'Invalid tts_voice.' }, { status: 400 });
  }

  const header = `<!-- CUSTOM PERSONA: ${name} – Created by user ${userId} on ${new Date().toISOString().split('T')[0]} -->\n\n`;

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('custom_personas')
    .insert([{
      user_id: userId,
      name,
      icon,
      tagline,
      safe_content: header + safe_content,
      spicy_content,
      tts_voice,
    }])
    .select()
    .single();

  if (error) {
    console.error('[Custom Personas API] POST error:', error);
    return NextResponse.json({ error: 'Failed to create custom persona' }, { status: 500 });
  }
  return NextResponse.json(data);
}

export async function PUT(req: Request) {
  const userId = await getServerUserId();
  if (!userId) return new NextResponse('Unauthorized', { status: 401 });

  const body = await req.json();
  const { id, name, icon, tagline, safe_content, spicy_content, tts_voice } = body ?? {};

  if (typeof id !== 'string' || !id.trim()) return new NextResponse('Missing id', { status: 400 });

  const updates: Record<string, unknown> = {};
  if (name !== undefined) {
    if (typeof name !== 'string' || name.trim().length < 3 || name.length > MAX_NAME_LEN) {
      return NextResponse.json({ error: `Name must be between 3 and ${MAX_NAME_LEN} characters.` }, { status: 400 });
    }
    updates.name = name;
  }
  if (icon !== undefined) {
    if (typeof icon !== 'string' || icon.length > MAX_ICON_LEN) {
      return NextResponse.json({ error: 'Invalid icon.' }, { status: 400 });
    }
    updates.icon = icon;
  }
  if (tagline !== undefined) {
    if (typeof tagline !== 'string' || tagline.length > MAX_TAGLINE_LEN) {
      return NextResponse.json({ error: 'Invalid tagline.' }, { status: 400 });
    }
    updates.tagline = tagline;
  }
  if (safe_content !== undefined) {
    if (typeof safe_content !== 'string' || safe_content.trim().length < 50 || safe_content.length > MAX_CONTENT_LEN) {
      return NextResponse.json({ error: `Safe content must be between 50 and ${MAX_CONTENT_LEN} characters.` }, { status: 400 });
    }
    updates.safe_content = safe_content;
  }
  if (spicy_content !== undefined) {
    if (typeof spicy_content !== 'string' || spicy_content.length > MAX_CONTENT_LEN) {
      return NextResponse.json({ error: 'Invalid spicy content.' }, { status: 400 });
    }
    updates.spicy_content = spicy_content;
  }
  if (tts_voice !== undefined) {
    if (tts_voice !== null && (typeof tts_voice !== 'string' || tts_voice.length > MAX_VOICE_LEN)) {
      return NextResponse.json({ error: 'Invalid tts_voice.' }, { status: 400 });
    }
    updates.tts_voice = tts_voice;
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('custom_personas')
    .update(updates)
    .eq('id', id)
    .eq('user_id', userId)
    .select()
    .single();

  if (error) {
    console.error('[Custom Personas API] PUT error:', error);
    return NextResponse.json({ error: 'Failed to update custom persona' }, { status: 500 });
  }
  return NextResponse.json(data);
}

export async function DELETE(req: Request) {
  const userId = await getServerUserId();
  if (!userId) return new NextResponse('Unauthorized', { status: 401 });

  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  if (!id) return new NextResponse('Missing id', { status: 400 });

  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('custom_personas')
    .delete()
    .eq('id', id)
    .eq('user_id', userId);

  if (error) {
    console.error('[Custom Personas API] DELETE error:', error);
    return NextResponse.json({ error: 'Failed to delete custom persona' }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}
