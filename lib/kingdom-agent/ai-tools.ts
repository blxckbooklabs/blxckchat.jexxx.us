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

  tools.save_feed_draft = tool({
    description:
      "Save one or multiple (bulk) feed post drafts into the user's BLXCKBOOK Feed Drafts (`public.feed_drafts`). Use when the user asks to save post ideas or drafts.",
    inputSchema: permissiveObjectSchema({
      type: "object",
      properties: {
        drafts: {
          type: "array",
          items: {
            type: "object",
            properties: {
              body: { type: "string" },
              visibility: { type: "string", enum: ["public", "connections", "exclusive"] },
              mediaStoragePath: { type: "string" },
              mediaKind: { type: "string", enum: ["photo", "video"] },
              mediaTitle: { type: "string" },
            },
            required: ["body"],
          },
          description: "One or more drafts to save.",
        },
      },
      required: ["drafts"],
    }) as never,
    execute: async (args: Record<string, unknown>) => {
      try {
        const session = await resolveWebAccountSession();
        const userId = (session as { userId?: string } | null)?.userId;
        if (!userId) return "Error: User must be signed in.";
        const rawList = Array.isArray(args.drafts) ? args.drafts : [];
        if (rawList.length === 0) return "Error: drafts array is required.";
        const admin = getSupabaseAdmin();
        const rows = rawList.map((d: any) => ({
          user_id: userId,
          body: String(d?.body || "").trim(),
          visibility:
            d?.visibility === "public" || d?.visibility === "exclusive"
              ? d.visibility
              : "connections",
          media_storage_path: d?.mediaStoragePath ? String(d.mediaStoragePath) : null,
          media_kind: d?.mediaKind === "video" ? "video" : d?.mediaKind === "photo" ? "photo" : null,
          media_title: d?.mediaTitle ? String(d.mediaTitle) : null,
        }));
        const { data, error } = await admin
          .from("feed_drafts")
          .insert(rows)
          .select("id, body, visibility, created_at");
        if (error) return `Error saving drafts: ${error.message}`;
        return JSON.stringify({ ok: true, count: data?.length ?? 0, drafts: data });
      } catch (err) {
        return `Error saving drafts: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  });

  tools.list_feed_posts = tool({
    description:
      "Pull up recent posts from the BLXCKBOOK Feed (For You public posts and Connections posts), optionally filtered by author name or userId, returning post IDs, bodies, and direct links.",
    inputSchema: permissiveObjectSchema({
      type: "object",
      properties: {
        authorName: { type: "string", description: "Optional author display name filter." },
        limit: { type: "number", description: "Max posts to return (default 10)." },
      },
    }) as never,
    execute: async (args: Record<string, unknown>) => {
      try {
        const session = await resolveWebAccountSession();
        const userId = (session as { userId?: string } | null)?.userId;
        if (!userId) return "Error: User must be signed in.";
        const admin = getSupabaseAdmin();
        const limit = Math.min(25, Math.max(1, Number(args.limit) || 10));
        const { data: posts, error } = await admin
          .from("profile_posts")
          .select("id, user_id, body, visibility, media_kind, created_at")
          .order("created_at", { ascending: false })
          .limit(40);
        if (error) return `Error listing feed posts: ${error.message}`;
        const list = (posts ?? []) as Array<{
          id: string;
          user_id: string;
          body: string;
          visibility: string;
          media_kind: string | null;
          created_at: string;
        }>;
        const authorIds = Array.from(new Set(list.map((p) => p.user_id)));
        const nameMap = new Map<string, string>();
        if (authorIds.length > 0) {
          const { data: cards } = await admin
            .from("self_cards")
            .select("user_id, display_name")
            .in("user_id", authorIds);
          for (const c of (cards ?? []) as Array<{ user_id: string; display_name: string | null }>) {
            if (c.display_name) nameMap.set(c.user_id, c.display_name);
          }
        }
        const filterQ = String(args.authorName || "").trim().toLowerCase();
        const enriched = list
          .map((p) => ({
            ...p,
            authorName: nameMap.get(p.user_id) || "JEXXXUS Member",
            url: `https://dxsh.blxckbook.jexxx.us/#feed`,
          }))
          .filter((p) =>
            !filterQ ? true : p.authorName.toLowerCase().includes(filterQ),
          )
          .slice(0, limit);
        return JSON.stringify({ posts: enriched });
      } catch (err) {
        return `Error listing feed posts: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  });

  tools.interact_with_feed_post = tool({
    description:
      "Like, unlike, save, or unsave a BLXCKBOOK feed post on the user's behalf, sending a post_like notification if liking another user's post.",
    inputSchema: permissiveObjectSchema({
      type: "object",
      properties: {
        postId: { type: "string", description: "UUID of the profile_posts row." },
        action: { type: "string", enum: ["like", "unlike", "save", "unsave"] },
      },
      required: ["postId", "action"],
    }) as never,
    execute: async (args: Record<string, unknown>) => {
      try {
        const session = await resolveWebAccountSession();
        const s = session as { userId?: string; displayName?: string; avatarUrl?: string } | null;
        if (!s?.userId) return "Error: User must be signed in.";
        const postId = String(args.postId || "").trim();
        const action = String(args.action || "").trim();
        if (!postId) return "Error: postId is required.";
        const admin = getSupabaseAdmin();

        if (action === "like") {
          await admin.from("feed_post_likes").upsert(
            {
              post_id: postId,
              user_id: s.userId,
              actor_name: s.displayName || "Someone on JEXXXUS",
              actor_avatar_url: s.avatarUrl || null,
            },
            { onConflict: "post_id,user_id" },
          );
          const { data: post } = await admin
            .from("profile_posts")
            .select("user_id")
            .eq("id", postId)
            .maybeSingle();
          if (post?.user_id && post.user_id !== s.userId) {
            await admin.from("contact_notifications").insert({
              recipient_user_id: post.user_id,
              actor_user_id: s.userId,
              actor_name: s.displayName || "Someone on JEXXXUS",
              actor_avatar_url: s.avatarUrl || null,
              kind: "post_like",
              post_id: postId,
            });
          }
        } else if (action === "unlike") {
          await admin
            .from("feed_post_likes")
            .delete()
            .eq("post_id", postId)
            .eq("user_id", s.userId);
        } else if (action === "save") {
          await admin
            .from("feed_post_saves")
            .upsert({ post_id: postId, user_id: s.userId }, { onConflict: "post_id,user_id" });
        } else if (action === "unsave") {
          await admin
            .from("feed_post_saves")
            .delete()
            .eq("post_id", postId)
            .eq("user_id", s.userId);
        }
        return JSON.stringify({ ok: true, postId, action });
      } catch (err) {
        return `Error interacting with post: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  });

  tools.connect_from_feed_or_create_contact = tool({
    description:
      "Create a new private internal connection OR connect with a JEXXXUS member (sending a connection notification) and save Vault context notes for them.",
    inputSchema: permissiveObjectSchema({
      type: "object",
      properties: {
        name: { type: "string" },
        linkedEcosystemId: { type: "string", description: "Optional Clerk user_id if they are on JEXXXUS." },
        notes: { type: "string", description: "Markdown Vault context notes from their feed/profile." },
        tags: { type: "array", items: { type: "string" } },
        relationshipStatus: { type: "string" },
      },
      required: ["name"],
    }) as never,
    execute: async (args: Record<string, unknown>) => {
      try {
        const session = await resolveWebAccountSession();
        const s = session as { userId?: string; displayName?: string; avatarUrl?: string } | null;
        if (!s?.userId) return "Error: User must be signed in.";
        const name = String(args.name || "").trim();
        if (!name) return "Error: name is required.";
        const linkedId = args.linkedEcosystemId ? String(args.linkedEcosystemId).trim() : null;
        const admin = getSupabaseAdmin();
        const { data, error } = await admin
          .schema("api")
          .from("contacts")
          .insert({
            user_id: s.userId,
            name,
            notes: String(args.notes || ""),
            tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
            linked_ecosystem_id: linkedId,
            visibility: linkedId ? "ecosystem" : "private",
            relationship_status: args.relationshipStatus ? String(args.relationshipStatus) : "Talking",
            last_active: "Just now",
          })
          .select("id, name, linked_ecosystem_id")
          .single();
        if (error) return `Error creating contact: ${error.message}`;
        if (linkedId) {
          await admin.from("contact_notifications").insert({
            recipient_user_id: linkedId,
            actor_user_id: s.userId,
            actor_name: s.displayName || "Someone on JEXXXUS",
            actor_avatar_url: s.avatarUrl || null,
            kind: "contact_added",
          });
        }
        return JSON.stringify({ ok: true, contact: data });
      } catch (err) {
        return `Error creating contact: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  });

  return tools;
}