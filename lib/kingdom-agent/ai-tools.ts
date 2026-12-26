import { jsonSchema, tool, type ToolSet } from "ai";
import { loadCliModule } from "@/lib/kingdom-agent/cli-loader";
import { resolveWebAccountSession } from "@/lib/kingdom-agent/web-session";
import type { AuthenticatedAccountSession } from "@/lib/kingdom-agent/types";
import { getSupabaseAdmin } from "@/lib/supabase";
import { buildConnectionContext, resolveConnection } from "@/lib/kingdom-agent/connection-context";
import { safeFetchBuffer } from "@/lib/url-safety";

/**
 * CLI-only tools that access the host filesystem or operator-level credentials
 * must never be exposed on the multi-tenant web agent surface.
 */
const WEB_BLOCKED_CLI_TOOLS = new Set([
  "read_local_file",
  "write_local_file",
  "edit_local_file",
  "export_vault",
  "sync_export_file",
  "import_contacts",
  "send_notification",
  "run_doctor",
  "shell_exec",
]);

async function resolveSignedInToolUser(
  sessionOverride?: AuthenticatedAccountSession,
): Promise<{ userId: string; displayName?: string; avatarUrl?: string } | null> {
  if (sessionOverride?.creds?.userId) {
    return {
      userId: sessionOverride.creds.userId,
      displayName:
        sessionOverride.creds.fullName ||
        sessionOverride.creds.username ||
        undefined,
      avatarUrl: sessionOverride.creds.imageUrl || undefined,
    };
  }
  const result = await resolveWebAccountSession();
  if (!result.ok || !result.session?.creds?.userId) return null;
  return {
    userId: result.session.creds.userId,
    displayName:
      result.session.creds.fullName ||
      result.session.creds.username ||
      undefined,
    avatarUrl: result.session.creds.imageUrl || undefined,
  };
}

/** Strip null values on optional args (common with Venice GLM / Abliteration DeepSeek tool calls). */
function stripNullArgs(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== null && v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

/** Never hard-fail tool calls on null optionals — execute() validates and returns retry hints. */
function permissiveObjectSchema(parameters: Record<string, unknown>) {
  return jsonSchema(parameters as never, {
    validate: (value) => ({
      success: true,
      value: stripNullArgs(value),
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
export async function buildKingdomAiTools(
  activeSession?: AuthenticatedAccountSession,
): Promise<ToolSet> {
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
    if (WEB_BLOCKED_CLI_TOOLS.has(t.name)) continue;
    // Use null-stripping permissive object validation for all CLI tools so
    // Grok, Venice (GLM/Llama), and Abliteration (DeepSeek/GLM) never crash
    // when emitting `null` for omitted optional parameters.
    const inputSchema = permissiveObjectSchema(t.parameters);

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
        const user = await resolveSignedInToolUser(activeSession);
        const userId = user?.userId;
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
        const MAX_VAULT_MEDIA_BYTES = 15 * 1024 * 1024;
        if (mediaUrl.startsWith("data:")) {
          const match = mediaUrl.match(/^data:([^;]+);base64,(.+)$/);
          if (!match) return "Error: Invalid data URL.";
          contentType = match[1];
          buffer = Buffer.from(match[2], "base64");
          if (buffer.byteLength > MAX_VAULT_MEDIA_BYTES) {
            return "Error: Media file exceeds maximum allowed size (15 MB).";
          }
        } else {
          const fetched = await safeFetchBuffer(mediaUrl, MAX_VAULT_MEDIA_BYTES);
          contentType = fetched.contentType || contentType;
          buffer = fetched.buffer;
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
        const user = await resolveSignedInToolUser(activeSession);
        const userId = user?.userId;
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
        const user = await resolveSignedInToolUser(activeSession);
        const userId = user?.userId;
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
        const mediaStoragePath = args.mediaStoragePath ? String(args.mediaStoragePath).trim() : null;
        if (mediaStoragePath) {
          const { data: ownedAsset } = await admin
            .from("vault_assets")
            .select("id")
            .eq("user_id", userId)
            .eq("storage_path", mediaStoragePath)
            .maybeSingle();
          if (!ownedAsset) {
            return "Error: mediaStoragePath does not belong to the signed-in user's Vault.";
          }
        }
        const { data, error } = await admin
          .from("profile_posts")
          .insert({
            user_id: userId,
            body,
            visibility,
            media_storage_path: mediaStoragePath,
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
        const user = await resolveSignedInToolUser(activeSession);
        const userId = user?.userId;
        if (!userId) return "Error: User must be signed in.";
        const rawList = Array.isArray(args.drafts) ? args.drafts : [];
        if (rawList.length === 0) return "Error: drafts array is required.";
        const admin = getSupabaseAdmin();
        const requestedPaths = Array.from(
          new Set(
            rawList
              .map((d: any) => (d?.mediaStoragePath ? String(d.mediaStoragePath).trim() : ""))
              .filter(Boolean),
          ),
        );
        if (requestedPaths.length > 0) {
          const { data: ownedAssets } = await admin
            .from("vault_assets")
            .select("storage_path")
            .eq("user_id", userId)
            .in("storage_path", requestedPaths);
          const ownedSet = new Set(
            ((ownedAssets ?? []) as Array<{ storage_path: string | null }>)
              .map((a) => a.storage_path)
              .filter((p): p is string => Boolean(p)),
          );
          const unowned = requestedPaths.filter((p) => !ownedSet.has(p));
          if (unowned.length > 0) {
            return "Error: One or more mediaStoragePath values do not belong to the signed-in user's Vault.";
          }
        }
        const rows = rawList.map((d: any) => ({
          user_id: userId,
          body: String(d?.body || "").trim(),
          visibility:
            d?.visibility === "public" || d?.visibility === "exclusive"
              ? d.visibility
              : "connections",
          media_storage_path: d?.mediaStoragePath ? String(d.mediaStoragePath).trim() : null,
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
      "Pull up recent posts from the BLXCKBOOK Feed (For You public posts, Connections posts, or user's archived posts), optionally filtered by author name, returning post IDs, bodies, likeCount, saveCount, viewCount, archived_at, and direct links.",
    inputSchema: permissiveObjectSchema({
      type: "object",
      properties: {
        authorName: { type: "string", description: "Optional author display name filter." },
        includeArchived: { type: "boolean", description: "Include the user's archived posts (default false)." },
        limit: { type: "number", description: "Max posts to return (default 10)." },
      },
    }) as never,
    execute: async (args: Record<string, unknown>) => {
      try {
        const user = await resolveSignedInToolUser(activeSession);
        const userId = user?.userId;
        if (!userId) return "Error: User must be signed in.";
        const admin = getSupabaseAdmin();
        const includeArchived = Boolean(args.includeArchived);
        const limit = Math.min(25, Math.max(1, Number(args.limit) || 10));
        const [postsRes, connectionsRes, grantsRes] = await Promise.all([
          admin
            .from("profile_posts")
            .select("id, user_id, body, visibility, media_kind, media_storage_path, archived_at, created_at")
            .order("created_at", { ascending: false })
            .limit(50),
          admin
            .schema("api")
            .from("contacts")
            .select("user_id")
            .eq("linked_ecosystem_id", userId),
          admin
            .from("vault_asset_grants")
            .select("asset_id")
            .eq("recipient_user_id", userId)
            .is("revoked_at", null),
        ]);
        if (postsRes.error) return `Error listing feed posts: ${postsRes.error.message}`;
        const posts = postsRes.data;
        // Require the AUTHOR to have linked this viewer as a connection so a
        // caller cannot unilaterally spoof linked_ecosystem_id to read private posts.
        const connectedUserIds = new Set(
          ((connectionsRes.data ?? []) as Array<{ user_id: string | null }>)
            .map((c) => c.user_id)
            .filter((id): id is string => Boolean(id)),
        );
        const grantedAssetIds = ((grantsRes.data ?? []) as Array<{ asset_id: string }>).map(
          (g) => g.asset_id,
        );
        const grantedStoragePaths = new Set<string>();
        if (grantedAssetIds.length > 0) {
          const { data: grantedAssets } = await admin
            .from("vault_assets")
            .select("storage_path")
            .in("id", grantedAssetIds);
          for (const a of (grantedAssets ?? []) as Array<{ storage_path: string | null }>) {
            if (a.storage_path) grantedStoragePaths.add(a.storage_path);
          }
        }
        const list = ((posts ?? []) as Array<{
          id: string;
          user_id: string;
          body: string;
          visibility: string;
          media_kind: string | null;
          media_storage_path: string | null;
          archived_at: string | null;
          created_at: string;
        }>).filter((p) => {
          if (p.archived_at) return includeArchived && p.user_id === userId;
          if (p.user_id === userId) return true;
          if (p.visibility === "public") return true;
          if (p.visibility === "connections") return connectedUserIds.has(p.user_id);
          if (p.visibility === "exclusive") {
            return Boolean(p.media_storage_path && grantedStoragePaths.has(p.media_storage_path));
          }
          return false;
        });
        const authorIds = Array.from(new Set(list.map((p) => p.user_id)));
        const postIds = list.map((p) => p.id);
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
        const likeCounts: Record<string, number> = {};
        const saveCounts: Record<string, number> = {};
        const viewCounts: Record<string, number> = {};
        if (postIds.length > 0) {
          const [likesRes, savesRes, viewsRes] = await Promise.all([
            admin.from("feed_post_likes").select("post_id").in("post_id", postIds),
            admin.from("feed_post_saves").select("post_id").in("post_id", postIds),
            admin.from("feed_post_views").select("post_id").in("post_id", postIds),
          ]);
          for (const r of (likesRes.data ?? []) as Array<{ post_id: string }>) {
            likeCounts[r.post_id] = (likeCounts[r.post_id] ?? 0) + 1;
          }
          for (const r of (savesRes.data ?? []) as Array<{ post_id: string }>) {
            saveCounts[r.post_id] = (saveCounts[r.post_id] ?? 0) + 1;
          }
          for (const r of (viewsRes.data ?? []) as Array<{ post_id: string }>) {
            viewCounts[r.post_id] = (viewCounts[r.post_id] ?? 0) + 1;
          }
        }
        const filterQ = String(args.authorName || "").trim().toLowerCase();
        const enriched = list
          .map((p) => ({
            ...p,
            authorName: nameMap.get(p.user_id) || "JEXXXUS Member",
            likeCount: likeCounts[p.id] ?? 0,
            saveCount: saveCounts[p.id] ?? 0,
            viewCount: viewCounts[p.id] ?? 0,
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
        const s = await resolveSignedInToolUser(activeSession);
        if (!s?.userId) return "Error: User must be signed in.";
        const postId = String(args.postId || "").trim();
        const action = String(args.action || "").trim();
        if (!postId) return "Error: postId is required.";
        const admin = getSupabaseAdmin();

        if (action === "like" || action === "save") {
          const { data: post } = await admin
            .from("profile_posts")
            .select("id, user_id, visibility, archived_at, tagged_user_ids")
            .eq("id", postId)
            .maybeSingle();
          if (!post || post.archived_at) {
            return "Error: Post not found or not accessible.";
          }
          let canView = post.user_id === s.userId || post.visibility === "public";
          if (!canView && post.visibility === "connections") {
            const { data: authorLink } = await admin
              .schema("api")
              .from("contacts")
              .select("id")
              .eq("user_id", post.user_id)
              .eq("linked_ecosystem_id", s.userId)
              .limit(1)
              .maybeSingle();
            canView = Boolean(authorLink);
          } else if (!canView && post.visibility === "exclusive") {
            canView = Array.isArray(post.tagged_user_ids) && post.tagged_user_ids.includes(s.userId);
          }
          if (!canView) {
            return "Error: You do not have permission to interact with this post.";
          }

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
            if (post.user_id && post.user_id !== s.userId) {
              await admin.from("contact_notifications").insert({
                recipient_user_id: post.user_id,
                actor_user_id: s.userId,
                actor_name: s.displayName || "Someone on JEXXXUS",
                actor_avatar_url: s.avatarUrl || null,
                kind: "post_like",
                post_id: postId,
              });
            }
          } else {
            await admin
              .from("feed_post_saves")
              .upsert({ post_id: postId, user_id: s.userId }, { onConflict: "post_id,user_id" });
          }
        } else if (action === "unlike") {
          await admin
            .from("feed_post_likes")
            .delete()
            .eq("post_id", postId)
            .eq("user_id", s.userId);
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
      "Create a new private contact OR send a connection request to a JEXXXUS member (they must accept before you are connected), and save Vault context notes for them.",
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
        const s = await resolveSignedInToolUser(activeSession);
        if (!s?.userId) return "Error: User must be signed in.";
        const name = String(args.name || "").trim();
        if (!name) return "Error: name is required.";
        const linkedId = args.linkedEcosystemId ? String(args.linkedEcosystemId).trim() : null;
        const admin = getSupabaseAdmin();
        // Linking to a JEXXXUS member is a request they must accept, never an immediate link.
        if (linkedId) {
          if (linkedId === s.userId) return "Error: you cannot send a connection request to yourself.";
          const { error: reqErr } = await admin.from("connection_requests").insert({
            requester_user_id: s.userId,
            recipient_user_id: linkedId,
            status: "pending",
          });
          if (reqErr && reqErr.code !== "23505") return `Error sending request: ${reqErr.message}`;
          return JSON.stringify({
            ok: true,
            requestSent: true,
            note: reqErr ? "A request to this person is already pending." : "Request sent. You connect once they accept.",
          });
        }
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
        return JSON.stringify({ ok: true, contact: data });
      } catch (err) {
        return `Error creating contact: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  });

  tools.get_contact_message_history = tool({
    description:
      "Pull message history with any BLXCKBOOK contact — both official Clerk-linked users (chat_messages) and simulated / AI persona conversations (simulated_chat_messages). Filter by contactName, contactId, or roomId.",
    inputSchema: permissiveObjectSchema({
      type: "object",
      properties: {
        contactName: { type: "string", description: "Contact or persona display name to search for." },
        contactId: { type: "string", description: "Optional BLXCKBOOK contact UUID." },
        roomId: { type: "string", description: "Optional chat_rooms UUID." },
        limit: { type: "number", description: "Max messages to return per thread (default 40)." },
      },
    }) as never,
    execute: async (args: Record<string, unknown>) => {
      try {
        const s = await resolveSignedInToolUser(activeSession);
        if (!s?.userId) return "Error: User must be signed in.";
        const admin = getSupabaseAdmin();
        const limit = Math.min(80, Math.max(1, Number(args.limit) || 40));
        const contactNameQ = String(args.contactName || "").trim();
        const contactIdQ = String(args.contactId || "").trim();
        const roomIdQ = String(args.roomId || "").trim();

        const { data: contactsData } = await admin
          .schema("api")
          .from("contacts")
          .select("id, name, linked_ecosystem_id")
          .eq("user_id", s.userId);
        const allContacts = (contactsData ?? []) as Array<{
          id: string;
          name: string;
          linked_ecosystem_id: string | null;
        }>;
        const matchedContacts = allContacts.filter((c) => {
          if (contactIdQ && c.id === contactIdQ) return true;
          if (contactNameQ && c.name.toLowerCase().includes(contactNameQ.toLowerCase())) return true;
          return !contactIdQ && !contactNameQ;
        });

        // 1) Real Clerk-linked rooms
        const { data: myMemberships } = await admin
          .from("chat_room_members")
          .select("room_id")
          .eq("user_id", s.userId);
        const myRoomIds = ((myMemberships ?? []) as Array<{ room_id: string }>).map(
          (m) => m.room_id,
        );
        if (roomIdQ && !myRoomIds.includes(roomIdQ)) {
          return "Error: You are not a member of that chat room.";
        }
        let targetRoomIds = roomIdQ ? [roomIdQ] : myRoomIds;

        if (!roomIdQ && myRoomIds.length > 0 && (contactNameQ || contactIdQ)) {
          const ecoIds = new Set(
            matchedContacts
              .map((c) => c.linked_ecosystem_id)
              .filter((x): x is string => Boolean(x)),
          );
          const { data: peerMembers } = await admin
            .from("chat_room_members")
            .select("room_id, user_id, display_name")
            .in("room_id", myRoomIds)
            .neq("user_id", s.userId);
          targetRoomIds = Array.from(
            new Set(
              ((peerMembers ?? []) as Array<{ room_id: string; user_id: string; display_name: string | null }>)
                .filter(
                  (m) =>
                    ecoIds.has(m.user_id) ||
                    (contactNameQ &&
                      (m.display_name || "")
                        .toLowerCase()
                        .includes(contactNameQ.toLowerCase())),
                )
                .map((m) => m.room_id),
            ),
          );
        }

        let realMessages: Array<Record<string, unknown>> = [];
        if (targetRoomIds.length > 0) {
          const { data: msgs } = await admin
            .from("chat_messages")
            .select("id, room_id, sender_id, sender_name, body, created_at")
            .in("room_id", targetRoomIds.slice(0, 10))
            .order("created_at", { ascending: false })
            .limit(limit);
          realMessages = ((msgs ?? []) as Array<Record<string, unknown>>).reverse();
        }

        // 2) Simulated / AI Persona messages
        let simQuery = admin
          .from("simulated_chat_messages")
          .select("id, contact_id, contact_name, role, content, created_at")
          .eq("user_id", s.userId)
          .order("created_at", { ascending: false })
          .limit(limit);
        if (contactIdQ) {
          simQuery = simQuery.eq("contact_id", contactIdQ);
        } else if (contactNameQ) {
          simQuery = simQuery.ilike("contact_name", `%${contactNameQ}%`);
        }
        const { data: simRows } = await simQuery;
        const simulatedMessages = ((simRows ?? []) as Array<Record<string, unknown>>).reverse();

        return JSON.stringify({
          matchedContacts,
          realMessages,
          simulatedMessages,
        });
      } catch (err) {
        return `Error pulling message history: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  });

  tools.get_vault_asset_details = tool({
    description:
      "Search BLXCKBOOK Vault assets (photos/videos) by title or ID, return their metadata/context, and check whether and where they have been shared on the Feed (profile_posts) or in messages (real & simulated, including recipients).",
    inputSchema: permissiveObjectSchema({
      type: "object",
      properties: {
        title: { type: "string", description: "Asset title/name to search for (case-insensitive)." },
        assetId: { type: "string", description: "Optional vault_assets UUID." },
      },
    }) as never,
    execute: async (args: Record<string, unknown>) => {
      try {
        const s = await resolveSignedInToolUser(activeSession);
        if (!s?.userId) return "Error: User must be signed in.";
        const admin = getSupabaseAdmin();
        const titleQ = String(args.title || "").trim();
        const assetIdQ = String(args.assetId || "").trim();

        let query = admin
          .from("vault_assets")
          .select("id, kind, title, caption, storage_path, visibility, created_at")
          .eq("user_id", s.userId)
          .order("created_at", { ascending: false })
          .limit(20);
        if (assetIdQ) query = query.eq("id", assetIdQ);
        else if (titleQ) query = query.ilike("title", `%${titleQ}%`);

        const { data: assets, error } = await query;
        if (error) return `Error querying vault_assets: ${error.message}`;
        const assetList = (assets ?? []) as Array<{
          id: string;
          kind: string;
          title: string;
          caption: string | null;
          storage_path: string;
          visibility: string;
          created_at: string;
        }>;

        const { data: myMemberships } = await admin
          .from("chat_room_members")
          .select("room_id")
          .eq("user_id", s.userId);
        const myRoomIds = ((myMemberships ?? []) as Array<{ room_id: string }>).map(
          (m) => m.room_id,
        );
        const roomPeersMap = new Map<string, string[]>();
        if (myRoomIds.length > 0) {
          const { data: peers } = await admin
            .from("chat_room_members")
            .select("room_id, user_id, display_name")
            .in("room_id", myRoomIds)
            .neq("user_id", s.userId);
          for (const p of (peers ?? []) as Array<{
            room_id: string;
            user_id: string;
            display_name: string | null;
          }>) {
            const label = p.display_name || p.user_id;
            roomPeersMap.set(p.room_id, [...(roomPeersMap.get(p.room_id) ?? []), label]);
          }
        }

        const enriched = await Promise.all(
          assetList.map(async (asset) => {
            const [postsRes, realMsgRes, simMsgRes, grantsRes] = await Promise.all([
              admin
                .from("profile_posts")
                .select("id, body, visibility, archived_at, created_at")
                .eq("user_id", s.userId)
                .eq("media_storage_path", asset.storage_path),
              myRoomIds.length > 0
                ? admin
                    .from("chat_messages")
                    .select("id, room_id, sender_name, created_at")
                    .in("room_id", myRoomIds)
                    .ilike("body", `%${asset.storage_path}%`)
                : Promise.resolve({ data: [] }),
              admin
                .from("simulated_chat_messages")
                .select("id, contact_id, contact_name, created_at")
                .eq("user_id", s.userId)
                .ilike("content", `%${asset.storage_path}%`),
              admin
                .from("vault_asset_grants")
                .select("recipient_user_id, granted_at")
                .eq("asset_id", asset.id)
                .is("revoked_at", null),
            ]);

            const sharedInRealMessages = ((realMsgRes.data ?? []) as Array<{
              id: string;
              room_id: string;
              sender_name: string | null;
              created_at: string;
            }>).map((m) => ({
              ...m,
              recipients: roomPeersMap.get(m.room_id) ?? [],
            }));

            return {
              ...asset,
              sharedOnFeed: postsRes.data ?? [],
              sharedInRealMessages,
              sharedInSimulatedMessages: simMsgRes.data ?? [],
              exclusiveGrants: grantsRes.data ?? [],
            };
          }),
        );

        return JSON.stringify({ assets: enriched });
      } catch (err) {
        return `Error fetching vault asset details: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  });

  tools.manage_own_feed_post = tool({
    description:
      "Archive, restore, or permanently delete one of the signed-in user's own BLXCKBOOK feed posts (`profile_posts`). Only call when the user explicitly asks to archive, restore, or permanently delete their own post.",
    inputSchema: permissiveObjectSchema({
      type: "object",
      properties: {
        postId: { type: "string", description: "UUID of the user's profile_posts row." },
        action: {
          type: "string",
          enum: ["archive", "restore", "permanent_delete"],
        },
      },
      required: ["postId", "action"],
    }) as never,
    execute: async (args: Record<string, unknown>) => {
      try {
        const s = await resolveSignedInToolUser(activeSession);
        if (!s?.userId) return "Error: User must be signed in.";
        const postId = String(args.postId || "").trim();
        const action = String(args.action || "").trim();
        if (!postId) return "Error: postId is required.";
        const admin = getSupabaseAdmin();

        const { data: post } = await admin
          .from("profile_posts")
          .select("id, user_id")
          .eq("id", postId)
          .maybeSingle();
        if (!post) return "Error: Post not found.";
        if ((post as { user_id: string }).user_id !== s.userId) {
          return "Error: You can only archive, restore, or delete your own posts.";
        }

        if (action === "archive") {
          const nowIso = new Date().toISOString();
          const { error } = await admin
            .from("profile_posts")
            .update({ archived_at: nowIso })
            .eq("id", postId)
            .eq("user_id", s.userId);
          if (error) return `Error archiving post: ${error.message}`;
          return JSON.stringify({ ok: true, postId, action, archived_at: nowIso });
        }
        if (action === "restore") {
          const { error } = await admin
            .from("profile_posts")
            .update({ archived_at: null })
            .eq("id", postId)
            .eq("user_id", s.userId);
          if (error) return `Error restoring post: ${error.message}`;
          return JSON.stringify({ ok: true, postId, action, archived_at: null });
        }
        if (action === "permanent_delete") {
          const { error } = await admin
            .from("profile_posts")
            .delete()
            .eq("id", postId)
            .eq("user_id", s.userId);
          if (error) return `Error deleting post: ${error.message}`;
          return JSON.stringify({ ok: true, postId, action });
        }
        return "Error: Unsupported action.";
      } catch (err) {
        return `Error managing post: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  });

  tools.send_contact_message = tool({
    description:
      "Send a message to any BLXCKBOOK contact on the user's behalf (real Clerk-linked chat room or simulated/AI persona thread). Automatically prefixes the message with `[BLXCKCHAT]`. Only call when the user explicitly asks BLXCKCHAT to message a contact.",
    inputSchema: permissiveObjectSchema({
      type: "object",
      properties: {
        contactName: { type: "string", description: "Contact or persona display name." },
        contactId: { type: "string", description: "Optional BLXCKBOOK contact UUID." },
        roomId: { type: "string", description: "Optional chat_rooms UUID." },
        message: { type: "string", description: "Message body to send." },
      },
      required: ["message"],
    }) as never,
    execute: async (args: Record<string, unknown>) => {
      try {
        const s = await resolveSignedInToolUser(activeSession);
        if (!s?.userId) return "Error: User must be signed in.";
        const rawMsg = String(args.message || "").trim();
        if (!rawMsg) return "Error: message is required.";
        const finalBody = rawMsg.startsWith("[BLXCKCHAT]")
          ? rawMsg
          : `[BLXCKCHAT] ${rawMsg}`;

        const admin = getSupabaseAdmin();
        let targetRoomId = String(args.roomId || "").trim() || null;
        const contactIdQ = String(args.contactId || "").trim();
        const contactNameQ = String(args.contactName || "").trim();

        let matchedContact: {
          id: string;
          name: string;
          linked_ecosystem_id: string | null;
        } | null = null;

        if (!targetRoomId && (contactIdQ || contactNameQ)) {
          const { data: contactsData } = await admin
            .schema("api")
            .from("contacts")
            .select("id, name, linked_ecosystem_id")
            .eq("user_id", s.userId);
          const list = (contactsData ?? []) as Array<{
            id: string;
            name: string;
            linked_ecosystem_id: string | null;
          }>;
          matchedContact =
            list.find((c) =>
              contactIdQ
                ? c.id === contactIdQ
                : c.name.toLowerCase() === contactNameQ.toLowerCase(),
            ) ??
            list.find((c) =>
              contactNameQ
                ? c.name.toLowerCase().includes(contactNameQ.toLowerCase())
                : false,
            ) ??
            null;
          if (!matchedContact) {
            return `Error: No contact found matching "${contactNameQ || contactIdQ}".`;
          }
        }

        if (targetRoomId || matchedContact?.linked_ecosystem_id) {
          if (!targetRoomId && matchedContact?.linked_ecosystem_id) {
            const peerId = matchedContact.linked_ecosystem_id;
            const { data: myMems } = await admin
              .from("chat_room_members")
              .select("room_id")
              .eq("user_id", s.userId);
            const myRoomIds = ((myMems ?? []) as Array<{ room_id: string }>).map(
              (m) => m.room_id,
            );
            if (myRoomIds.length > 0) {
              const { data: shared } = await admin
                .from("chat_room_members")
                .select("room_id")
                .in("room_id", myRoomIds)
                .eq("user_id", peerId);
              if (shared && shared.length > 0) {
                for (const row of shared as Array<{ room_id: string }>) {
                  const { data: room } = await admin
                    .from("chat_rooms")
                    .select("id, kind")
                    .eq("id", row.room_id)
                    .eq("kind", "direct")
                    .maybeSingle();
                  if (room) {
                    targetRoomId = (room as { id: string }).id;
                    break;
                  }
                }
              }
            }
            if (!targetRoomId) {
              // Require verified mutual connection before creating a direct chat room
              const [{ data: peerContact }, { data: peerVessel }] = await Promise.all([
                admin
                  .schema("api")
                  .from("contacts")
                  .select("id")
                  .eq("user_id", peerId)
                  .eq("linked_ecosystem_id", s.userId)
                  .limit(1)
                  .maybeSingle(),
                admin
                  .from("vessels")
                  .select("id")
                  .eq("user_id", peerId)
                  .eq("linked_ecosystem_id", s.userId)
                  .limit(1)
                  .maybeSingle(),
              ]);
              if (!peerContact && !peerVessel) {
                return "Error: Cannot start a direct chat room until this user has accepted your connection.";
              }
              const { data: created, error: roomErr } = await admin
                .from("chat_rooms")
                .insert({ kind: "direct", created_by: s.userId })
                .select("id")
                .single();
              if (roomErr || !created) {
                return `Error creating chat room: ${roomErr?.message || "unknown"}`;
              }
              targetRoomId = (created as { id: string }).id;
              await admin.from("chat_room_members").insert([
                {
                  room_id: targetRoomId,
                  user_id: s.userId,
                  display_name: s.displayName || "You",
                  role: "owner",
                },
                {
                  room_id: targetRoomId,
                  user_id: peerId,
                  display_name: matchedContact.name,
                  role: "member",
                },
              ]);
            }
          }

          if (targetRoomId) {
            const { data: membership } = await admin
              .from("chat_room_members")
              .select("room_id")
              .eq("room_id", targetRoomId)
              .eq("user_id", s.userId)
              .maybeSingle();
            if (!membership) {
              return "Error: You are not a member of that chat room.";
            }
            const { data: sent, error: msgErr } = await admin
              .from("chat_messages")
              .insert({
                room_id: targetRoomId,
                sender_id: s.userId,
                sender_name: s.displayName || "You",
                body: finalBody,
              })
              .select("id, room_id, body, created_at")
              .single();
            if (msgErr) return `Error sending message: ${msgErr.message}`;
            return JSON.stringify({
              ok: true,
              channel: "real",
              contactName: matchedContact?.name || null,
              message: sent,
            });
          }
        }

        if (matchedContact) {
          const id = `sim-u-${Date.now()}`;
          const nowIso = new Date().toISOString();
          const { error: simErr } = await admin
            .from("simulated_chat_messages")
            .insert({
              id,
              user_id: s.userId,
              contact_id: matchedContact.id,
              contact_name: matchedContact.name,
              role: "user",
              content: finalBody,
              created_at: nowIso,
            });
          if (simErr) return `Error sending simulated message: ${simErr.message}`;
          return JSON.stringify({
            ok: true,
            channel: "simulated",
            contactName: matchedContact.name,
            message: { id, content: finalBody, created_at: nowIso },
          });
        }

        return "Error: Provide contactName, contactId, or roomId.";
      } catch (err) {
        return `Error sending message: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  });

  tools.get_connection_context = tool({
    description:
      "Read what the signed-in user has recorded about ONE connection: profile notes, context-vault files, timeline events, and media captions. Use when the user asks about a specific person or wants context before writing about them. Pass contactId if known, otherwise contactName. Optional query narrows the results to what is relevant. Only the user's own data is returned.",
    inputSchema: permissiveObjectSchema({
      type: "object",
      properties: {
        contactId: { type: "string", description: "Connection UUID, if known." },
        contactName: { type: "string", description: "Connection name to look up when no id is given." },
        query: { type: "string", description: "Optional topic to focus the results on." },
      },
    }) as never,
    execute: async (args: Record<string, unknown>) => {
      try {
        const s = await resolveSignedInToolUser(activeSession);
        if (!s?.userId) return "Error: User must be signed in.";
        const admin = getSupabaseAdmin();
        const lookup = await resolveConnection(admin, s.userId, {
          contactId: String(args.contactId ?? ""),
          contactName: String(args.contactName ?? ""),
        });
        if (lookup.kind === "none") {
          return "No connection matched. Ask the user which connection they mean.";
        }
        if (lookup.kind === "ambiguous") {
          return `More than one connection matches: ${lookup.names.join(", ")}. Ask the user which one they mean.`;
        }
        const query = String(args.query ?? "").trim() || undefined;
        const result = await buildConnectionContext(admin, s.userId, lookup.contactId, query);
        if (!result) return "No connection matched. Ask the user which connection they mean.";
        return `Connection: ${result.contactName}\n\n${result.text}`;
      } catch (err) {
        return `Error fetching connection context: ${err instanceof Error ? err.message : String(err)}`;
      }
    },
  });

  return tools;
}