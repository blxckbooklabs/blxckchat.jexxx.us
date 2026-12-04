import { NextResponse } from "next/server";
import { resolveWebAccountSession } from "@/lib/kingdom-agent/web-session";
import { getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";

/** The signed-in user's connections, for the chat's connection picker. Owner-scoped. */
export async function GET() {
  const session = await resolveWebAccountSession();
  const s = session as { userId?: string } | null;
  if (!s?.userId) {
    return NextResponse.json({ error: "Authentication Required" }, { status: 401 });
  }
  const admin = getSupabaseAdmin();
  const { data, error } = await admin
    .schema("api")
    .from("contacts")
    .select("id, name")
    .eq("user_id", s.userId)
    .order("name", { ascending: true })
    .limit(500);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ connections: data ?? [] });
}
