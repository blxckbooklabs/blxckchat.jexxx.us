import { NextResponse } from "next/server";
import { getServerUserIdFromRequest } from "@/lib/serverAuth";
import { getSupabaseAdmin } from "@/lib/supabase";
import { miniCorsHeaders } from "@/lib/mini-cors";

export const runtime = "nodejs";

/** Browser preflight for the Mini embed, which calls this from another origin. */
export async function OPTIONS(req: Request) {
  return new Response(null, {
    status: 204,
    headers: {
      ...miniCorsHeaders(req.headers.get("origin")),
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    },
  });
}

/** The signed-in user's connections, for the chat's connection picker. Owner-scoped. */
export async function GET(req: Request) {
  const corsHeaders = miniCorsHeaders(req.headers.get("origin"));
  const userId = await getServerUserIdFromRequest(req);
  if (!userId) {
    return NextResponse.json(
      { error: "Authentication Required" },
      { status: 401, headers: corsHeaders },
    );
  }
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .schema("api")
    .from("contacts")
    .select("id, name, photo, linked_ecosystem_id")
    .eq("user_id", userId)
    .order("name", { ascending: true })
    .limit(500);
  if (error) {
    console.error("[Connections API] GET error:", error);
    return NextResponse.json({ error: "Failed to load connections" }, { status: 500, headers: corsHeaders });
  }

  const rows = (data ?? []) as Array<{
    id: string;
    name: string;
    photo: string | null;
    linked_ecosystem_id: string | null;
  }>;

  const ecosystemIds = Array.from(
    new Set(
      rows
        .map((r) => r.linked_ecosystem_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );

  const avatarByUserId = new Map<string, string>();
  if (ecosystemIds.length > 0) {
    const { data: avatars } = await admin
      .from("user_avatars")
      .select("user_id, avatar_url")
      .in("user_id", ecosystemIds);
    for (const a of (avatars ?? []) as Array<{ user_id: string; avatar_url: string }>) {
      if (a.user_id && a.avatar_url) {
        avatarByUserId.set(a.user_id, a.avatar_url);
      }
    }
  }

  const connections = rows.map((r) => ({
    id: r.id,
    name: r.name,
    avatar_url:
      (r.linked_ecosystem_id ? avatarByUserId.get(r.linked_ecosystem_id) : null) ||
      r.photo ||
      null,
  }));

  return NextResponse.json({ connections }, { headers: corsHeaders });
}
