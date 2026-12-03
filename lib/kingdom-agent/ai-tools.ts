import { jsonSchema, tool, type ToolSet } from "ai";
import { loadCliModule } from "@/lib/kingdom-agent/cli-loader";
import { resolveWebAccountSession } from "@/lib/kingdom-agent/web-session";
import { getSupabaseAdmin } from "@/lib/supabase";

/** Never hard-fail add_contact at schema validation — execute() returns a retry hint. */
function permissiveObjectSchema(parameters: Record<string, unknown>) {
  return jsonSchema(parameters as never, {
    validate: (value) => ({
      success: true,
      value:
        typeof value === "object" && value !== null
          ? (value as Record<string, unknown>)
          : {},
    }),
  });
}

type BlxckchatTool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  requiresConfirmation: boolean;
  execute(args: Record<string, unknown>): Promise<string>;
};

let sessionResolverInstalled = false;

async function ensureWebSessionResolver(): Promise<void> {
  if (sessionResolverInstalled) return;

  const sessionMod = await loadCliModule<{
    setAccountSessionResolver: (
      resolver: (() => Promise<unknown>) | null,
    ) => void;
  }>("lib/account-data/session.js");

  sessionMod.setAccountSessionResolver(() => resolveWebAccountSession());
  sessionResolverInstalled = true;
}

/**
 * Map jexxx.us-cli tool registry → Vercel AI SDK ToolSet (signed-in vault CRUD enabled).
 */
export async function buildKingdomAiTools(): Promise<ToolSet> {
  await ensureWebSessionResolver();

  const registryMod = await loadCliModule<{
    buildToolRegistry: (options?: {
      allowShell?: boolean;
      includeAccountQuery?: boolean;
    }) => BlxckchatTool[];
  }>("lib/blxckchat/tools/registry.js");

  const registry = registryMod.buildToolRegistry({
    includeAccountQuery: true,
    allowShell: false,
  });

  const tools: ToolSet = {};

  for (const t of registry) {
    const inputSchema =
      t.name === "add_contact" ||
      t.name === "update_contact" ||
      t.name === "delete_contact"
        ? permissiveObjectSchema(t.parameters)
        : jsonSchema(t.parameters as never);

    tools[t.name] = tool({
      description: t.description,
      inputSchema: inputSchema as never,
      execute: async (args: Record<string, unknown>) => {
        try {
          return await t.execute(args);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.error(`[Kingdom Tool] ${t.name} failed:`, msg);
          return `Error executing ${t.name}: ${msg}`;
        }
      },
    });
  }

  tools.save_media_to_vault = tool({
    description:
      "Save an attached or referenced photo or video URL/dataURL into the user's BLXCKBOOK Vault (`vault-media` storage + `vault_assets` table).",
    inputSchema: permissiveObjectSchema({
      type: "object",
      properties: {
        mediaUrl: { type: "string", description: "HTTP(S) URL or data: URL of the photo/video." },
        title: { type: "string", description: "Short title for the Vault asset." },
        kind: { type: "string", enum: ["photo", "video"], description: "Asset type." },
        visibility: { type: "string", enum: ["public", "connections", "exclusive"] },
      },
      required: ["mediaUrl"],
    }) as never,
    execute: async (args: Record<string, unknown>) => {
      try {
        const session = await resolveWebAccountSession();
        const userId = (session as { userId?: string } | null)?.userId;
        if (!userId) return "Error: User must be signed in to save media to Vault.";
        const mediaUrl = String(args.mediaUrl || "").trim();
        if (!mediaUrl) return "Error: mediaUrl is required.";
        const kind = args.kind === "video" ? "video" : "photo";
        const visibility =
          args.visibility === "public" || args.visibility === "exclusive"
            ? args.visibility
            : "connections";
        const title = String(args.title || (kind === "video" ? "BLXCKCHAT Video" : "BLXCKCHAT Photo")).slice(0, 120);

        let buffer: Buffer;
        let contentType = kind === "video" ? "video/mp4" : "image/jpeg";
        if (mediaUrl.startsWith("data:")) {
          const match = mediaUrl.match(/^data:([^;]+);base64,(.+)$/);
          if (!match) return "Error: Invalid data URL.";
          contentType = match[1];
          buffer = Buffer.from(match[2], "base64");
        } else {
          const resp = await fetch(mediaUrl);
          if (!resp.ok) return `Error fetching media (${resp.status}).`;
          contentType = resp.headers.get("content-type") || contentType;
          buffer = Buffer.from(await resp.arrayBuffer());
        }

        const ext = contentType.includes("png")
          ? "png"
          : contentType.includes("webp")
            ? "webp"
            : contentType.includes("mp4")
              ? "mp4"
              : kind === "video"
                ? "mp4"
                : "jpg";
        const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const admin = getSupabaseAdmin();
        const { error: upErr } = await admin.storage
          .from("vault-media")
          .upload(path, buffer, { contentType, upsert: false });
        if (upErr) return `Error uploading to vault-media: ${upErr.message}`;

        const { data, error: dbErr } = await admin
          .from("vault_assets")
          .insert({
            user_id: userId,
            storage_path: path,
            kind,
            title,
            visibility,
          })
          .select("id, title, kind, visibility, storage_path")
          .single();
        if (dbErr) return `Error saving vault_assets row: ${dbErr.message}`;
        return JSON.stringify({ ok: true, asset: data });
      } catch (err) {
        return `Error saving media to Vault: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  });

  tools.get_feed_post_context = tool({
    description:
      "Retrieve the user's recent Vault assets, connections, and timeline milestones so BLXCKCHAT can generate hyper-relevant BLXCKBOOK feed post ideas.",
    inputSchema: permissiveObjectSchema({ type: "object", properties: {} }) as never,
    execute: async () => {
      try {
        const session = await resolveWebAccountSession();
        const userId = (session as { userId?: string } | null)?.userId;
        if (!userId) return "Error: User must be signed in.";
        const admin = getSupabaseAdmin();
        const [assetsRes, contactsRes, eventsRes] = await Promise.all([
          admin
            .from("vault_assets")
            .select("id, title, kind, visibility, storage_path, created_at")
            .eq("user_id", userId)
            .order("created_at", { ascending: false })
            .limit(8),
          admin
            .schema("api")
            .from("contacts")
            .select("name, relationship_status")
            .eq("user_id", userId)
            .order("created_at", { ascending: false })
            .limit(10),
          admin
            .schema("api")
            .from("timeline_events")
            .select("title, kind, happens_at")
            .eq("user_id", userId)
            .order("happens_at", { ascending: false })
            .limit(8),
        ]);
        return JSON.stringify({
          vaultAssets: assetsRes.data ?? [],
          recentConnections: contactsRes.data ?? [],
          recentTimeline: eventsRes.data ?? [],
        });
      } catch (err) {
        return `Error fetching feed context: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  });

  tools.create_feed_post = tool({
    description:
      "Auto-post directly to the user's BLXCKBOOK feed (`profile_posts`). Only call when the user asks BLXCKCHAT to post or publish for them.",
    inputSchema: permissiveObjectSchema({
      type: "object",
      properties: {
        body: { type: "string", description: "The feed post text." },
        visibility: { type: "string", enum: ["public", "connections", "exclusive"] },
        mediaStoragePath: { type: "string", description: "Optional vault_assets.storage_path." },
        mediaKind: { type: "string", enum: ["photo", "video"] },
      },
      required: ["body"],
    }) as never,
    execute: async (args: Record<string, unknown>) => {
      try {
        const session = await resolveWebAccountSession();
        const userId = (session as { userId?: string } | null)?.userId;
        if (!userId) return "Error: User must be signed in.";
        const body = String(args.body || "").trim();
        if (!body && !args.mediaStoragePath) {
          return "Error: Post body or mediaStoragePath is required.";
        }
        const visibility =
          args.visibility === "public" || args.visibility === "exclusive"
            ? args.visibility
            : "connections";
        const admin = getSupabaseAdmin();
        const { data, error } = await admin
          .from("profile_posts")
          .insert({
            user_id: userId,
            body,
            visibility,
            media_storage_path: args.mediaStoragePath ? String(args.mediaStoragePath) : null,
            media_kind: args.mediaKind === "video" ? "video" : args.mediaKind === "photo" ? "photo" : null,
          })
          .select("id, body, visibility, created_at")
          .single();
        if (error) return `Error creating feed post: ${error.message}`;
        return JSON.stringify({ ok: true, post: data });
      } catch (err) {
        return `Error creating feed post: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  });

  return tools;
}