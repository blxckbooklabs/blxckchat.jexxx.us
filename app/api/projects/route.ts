import { NextResponse } from 'next/server';
import { getServerUserIdFromRequest } from '@/lib/serverAuth';
import { getSupabaseAdmin } from '@/lib/supabase';

const ALLOWED_ORIGINS = new Set([
  'https://mini.blxckchat.jexxx.us',
  'https://blxckchat.jexxx.us',
]);

function corsHeaders(origin: string | null) {
  const allowedOrigin = origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://blxckchat.jexxx.us';
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Credentials': 'true',
    'Vary': 'Origin',
  };
}

export async function OPTIONS(req: Request) {
  const origin = req.headers.get('origin');
  return new NextResponse(null, { status: 204, headers: corsHeaders(origin) });
}

export async function GET(req: Request) {
  const origin = req.headers.get('origin');
  const userId = await getServerUserIdFromRequest(req);
  if (!userId) {
    return new NextResponse('Unauthorized', { status: 401, headers: corsHeaders(origin) });
  }

  const supabase = getSupabaseAdmin();
  try {
    const { data, error } = await supabase
      .from('blxckchat_projects')
      .select('*, chats:blxckchat_chats(*)')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });
      
    if (error) {
      if (process.env.NODE_ENV === 'development') {
        const mockProject = { id: 'mock_project_0', user_id: userId, title: 'Sovereign Lab', custom_instructions: '', created_at: new Date().toISOString(), updated_at: new Date().toISOString(), chats: [] };
        return NextResponse.json([mockProject], { headers: corsHeaders(origin) });
      }
      console.error('[Projects API] GET error:', error);
      return NextResponse.json({ error: 'Failed to load projects' }, { status: 500, headers: corsHeaders(origin) });
    }
    return NextResponse.json(data, { headers: corsHeaders(origin) });
  } catch (e) {
    if (process.env.NODE_ENV === 'development') {
       const mockProject = { id: 'mock_project_0', user_id: userId, title: 'Sovereign Lab', custom_instructions: '', created_at: new Date().toISOString(), updated_at: new Date().toISOString(), chats: [] };
       return NextResponse.json([mockProject], { headers: corsHeaders(origin) });
    }
    console.error('[Projects API] GET exception:', e);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders(origin) });
  }
}

export async function POST(req: Request) {
  const origin = req.headers.get('origin');
  const userId = await getServerUserIdFromRequest(req);
  if (!userId) {
    return new NextResponse('Unauthorized', { status: 401, headers: corsHeaders(origin) });
  }
  
  const body = await req.json();
  const { title = 'New Project', custom_instructions = '' } = body;

  const supabase = getSupabaseAdmin();
  try {
    const { data, error } = await supabase
      .from('blxckchat_projects')
      .insert([{ user_id: userId, title, custom_instructions }])
      .select()
      .single();

    if (error) {
      if (process.env.NODE_ENV === 'development') {
        const mockProject = { id: `mock_${Date.now()}`, user_id: userId, title, custom_instructions, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
        return NextResponse.json(mockProject, { headers: corsHeaders(origin) });
      }
      console.error('[Projects API] POST error:', error);
      return NextResponse.json({ error: 'Failed to create project' }, { status: 500, headers: corsHeaders(origin) });
    }
    return NextResponse.json(data, { headers: corsHeaders(origin) });
  } catch (e) {
    if (process.env.NODE_ENV === 'development') {
       const mockProject = { id: `mock_${Date.now()}`, user_id: userId, title, custom_instructions, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
       return NextResponse.json(mockProject, { headers: corsHeaders(origin) });
    }
    console.error('[Projects API] POST exception:', e);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders(origin) });
  }
}

export async function PUT(req: Request) {
  const origin = req.headers.get('origin');
  const userId = await getServerUserIdFromRequest(req);
  if (!userId) {
    return new NextResponse('Unauthorized', { status: 401, headers: corsHeaders(origin) });
  }
  
  const body = await req.json();
  const { id, title, custom_instructions, context_json } = body;
  
  if (!id) return new NextResponse('Missing project ID', { status: 400, headers: corsHeaders(origin) });

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (title !== undefined) updates.title = title;
  if (custom_instructions !== undefined) updates.custom_instructions = custom_instructions;
  if (context_json !== undefined) updates.context_json = context_json;

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('blxckchat_projects')
    .update(updates)
    .eq('id', id)
    .eq('user_id', userId)
    .select()
    .single();

  if (error) {
    console.error('[Projects API] PUT error:', error);
    return NextResponse.json({ error: 'Failed to update project' }, { status: 500, headers: corsHeaders(origin) });
  }
  return NextResponse.json(data, { headers: corsHeaders(origin) });
}

export async function DELETE(req: Request) {
  const origin = req.headers.get('origin');
  const userId = await getServerUserIdFromRequest(req);
  if (!userId) {
    return new NextResponse('Unauthorized', { status: 401, headers: corsHeaders(origin) });
  }
  
  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  
  if (!id) return new NextResponse('Missing project ID', { status: 400, headers: corsHeaders(origin) });

  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('blxckchat_projects')
    .delete()
    .eq('id', id)
    .eq('user_id', userId);

  if (error) {
    console.error('[Projects API] DELETE error:', error);
    return NextResponse.json({ error: 'Failed to delete project' }, { status: 500, headers: corsHeaders(origin) });
  }
  return NextResponse.json({ success: true }, { headers: corsHeaders(origin) });
}