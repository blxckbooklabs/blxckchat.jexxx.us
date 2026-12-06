import { resolveAuthenticatedAccountSession, } from "../../account-data/session.js";
function extractClient(session) {
    if (!session.blxckbook)
        return null;
    return { blxckbook: session.blxckbook, userId: session.creds.userId };
}
export const getContactMessageHistoryTool = {
    name: "get_contact_message_history",
    description: "Pull message history with any BLXCKBOOK contact — both official Clerk-linked users (chat_messages) and simulated / AI persona conversations (simulated_chat_messages).",
    parameters: {
        type: "object",
        properties: {
            contactName: { type: "string", description: "Contact or persona display name." },
            contactId: { type: "string", description: "Optional contact UUID." },
            roomId: { type: "string", description: "Optional chat_rooms UUID." },
            limit: { type: "number", description: "Max messages per thread (default 40)." },
        },
    },
    requiresConfirmation: false,
    async execute(args) {
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        const ctx = extractClient(resolved.session);
        if (!ctx) {
            return ("Error: Vault client unavailable. Sign in with /auth login — end users need no Supabase keys. " +
                "If you just upgraded the CLI, run `jexxxus update` then retry.");
        }
        const { blxckbook, userId } = ctx;
        const limit = Math.min(80, Math.max(1, Number(args.limit) || 40));
        const contactNameQ = String(args.contactName || "").trim();
        const contactIdQ = String(args.contactId || "").trim();
        const roomIdQ = String(args.roomId || "").trim();
        const { data: contactsData } = await blxckbook
            .from("contacts")
            .select("id, name, linked_ecosystem_id")
            .eq("user_id", userId);
        const allContacts = (contactsData ?? []);
        const matchedContacts = allContacts.filter((c) => {
            if (contactIdQ && c.id === contactIdQ)
                return true;
            if (contactNameQ && c.name.toLowerCase().includes(contactNameQ.toLowerCase()))
                return true;
            return !contactIdQ && !contactNameQ;
        });
        const { data: myMemberships } = await blxckbook
            .from("chat_room_members")
            .select("room_id")
            .eq("user_id", userId);
        const myRoomIds = (myMemberships ?? []).map((m) => m.room_id);
        let targetRoomIds = roomIdQ ? [roomIdQ] : myRoomIds;
        if (!roomIdQ && myRoomIds.length > 0 && (contactNameQ || contactIdQ)) {
            const ecoIds = new Set(matchedContacts
                .map((c) => c.linked_ecosystem_id)
                .filter((x) => Boolean(x)));
            const { data: peerMembers } = await blxckbook
                .from("chat_room_members")
                .select("room_id, user_id, display_name")
                .in("room_id", myRoomIds)
                .neq("user_id", userId);
            targetRoomIds = Array.from(new Set((peerMembers ?? [])
                .filter((m) => ecoIds.has(m.user_id) ||
                (contactNameQ &&
                    (m.display_name || "")
                        .toLowerCase()
                        .includes(contactNameQ.toLowerCase())))
                .map((m) => m.room_id)));
        }
        let realMessages = [];
        if (targetRoomIds.length > 0) {
            const { data: msgs } = await blxckbook
                .from("chat_messages")
                .select("id, room_id, sender_id, sender_name, body, created_at")
                .in("room_id", targetRoomIds.slice(0, 10))
                .order("created_at", { ascending: false })
                .limit(limit);
            realMessages = (msgs ?? []).reverse();
        }
        let simQuery = blxckbook
            .from("simulated_chat_messages")
            .select("id, contact_id, contact_name, role, content, created_at")
            .eq("user_id", userId)
            .order("created_at", { ascending: false })
            .limit(limit);
        if (contactIdQ)
            simQuery = simQuery.eq("contact_id", contactIdQ);
        else if (contactNameQ)
            simQuery = simQuery.ilike("contact_name", `%${contactNameQ}%`);
        const { data: simRows } = await simQuery;
        return JSON.stringify({
            matchedContacts,
            realMessages,
            simulatedMessages: (simRows ?? []).reverse(),
        });
    },
};
export const sendContactMessageTool = {
    name: "send_contact_message",
    description: "Send a message to any BLXCKBOOK contact on the user's behalf, automatically prefixed with `[BLXCKCHAT]`.",
    parameters: {
        type: "object",
        properties: {
            contactName: { type: "string", description: "Contact or persona display name." },
            contactId: { type: "string", description: "Optional contact UUID." },
            roomId: { type: "string", description: "Optional chat_rooms UUID." },
            message: { type: "string", description: "Message body to send." },
        },
        required: ["message"],
    },
    requiresConfirmation: true,
    async execute(args) {
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        const ctx = extractClient(resolved.session);
        if (!ctx) {
            return ("Error: Vault client unavailable. Sign in with /auth login — end users need no Supabase keys. " +
                "If you just upgraded the CLI, run `jexxxus update` then retry.");
        }
        const { blxckbook, userId } = ctx;
        const rawMsg = String(args.message || "").trim();
        if (!rawMsg)
            return "Error: message is required.";
        const finalBody = rawMsg.startsWith("[BLXCKCHAT]")
            ? rawMsg
            : `[BLXCKCHAT] ${rawMsg}`;
        const contactIdQ = String(args.contactId || "").trim();
        const contactNameQ = String(args.contactName || "").trim();
        let targetRoomId = String(args.roomId || "").trim() || null;
        let matchedContact = null;
        if (!targetRoomId && (contactIdQ || contactNameQ)) {
            const { data: contactsData } = await blxckbook
                .from("contacts")
                .select("id, name, linked_ecosystem_id")
                .eq("user_id", userId);
            const list = (contactsData ?? []);
            matchedContact =
                list.find((c) => contactIdQ
                    ? c.id === contactIdQ
                    : c.name.toLowerCase() === contactNameQ.toLowerCase()) ??
                    list.find((c) => contactNameQ
                        ? c.name.toLowerCase().includes(contactNameQ.toLowerCase())
                        : false) ??
                    null;
            if (!matchedContact) {
                return `Error: No contact found matching "${contactNameQ || contactIdQ}".`;
            }
        }
        if (targetRoomId || matchedContact?.linked_ecosystem_id) {
            if (!targetRoomId && matchedContact?.linked_ecosystem_id) {
                const peerId = matchedContact.linked_ecosystem_id;
                const { data: myMems } = await blxckbook
                    .from("chat_room_members")
                    .select("room_id")
                    .eq("user_id", userId);
                const myRoomIds = (myMems ?? []).map((m) => m.room_id);
                if (myRoomIds.length > 0) {
                    const { data: shared } = await blxckbook
                        .from("chat_room_members")
                        .select("room_id")
                        .in("room_id", myRoomIds)
                        .eq("user_id", peerId);
                    if (shared && shared.length > 0) {
                        targetRoomId = shared[0].room_id;
                    }
                }
                if (!targetRoomId) {
                    const { data: created, error: roomErr } = await blxckbook
                        .from("chat_rooms")
                        .insert({ kind: "direct", created_by: userId })
                        .select("id")
                        .single();
                    if (roomErr || !created) {
                        return `Error creating chat room: ${roomErr?.message || "unknown"}`;
                    }
                    targetRoomId = created.id;
                    await blxckbook.from("chat_room_members").insert([
                        { room_id: targetRoomId, user_id: userId, display_name: "You", role: "owner" },
                        { room_id: targetRoomId, user_id: peerId, display_name: matchedContact.name, role: "member" },
                    ]);
                }
            }
            if (targetRoomId) {
                const { data: sent, error: msgErr } = await blxckbook
                    .from("chat_messages")
                    .insert({ room_id: targetRoomId, sender_id: userId, sender_name: "You", body: finalBody })
                    .select("id, room_id, body, created_at")
                    .single();
                if (msgErr)
                    return `Error sending message: ${msgErr.message}`;
                return JSON.stringify({ ok: true, channel: "real", message: sent });
            }
        }
        if (matchedContact) {
            const id = `sim-u-${Date.now()}`;
            const nowIso = new Date().toISOString();
            const { error: simErr } = await blxckbook
                .from("simulated_chat_messages")
                .insert({
                id,
                user_id: userId,
                contact_id: matchedContact.id,
                contact_name: matchedContact.name,
                role: "user",
                content: finalBody,
                created_at: nowIso,
            });
            if (simErr)
                return `Error sending simulated message: ${simErr.message}`;
            return JSON.stringify({ ok: true, channel: "simulated", message: { id, content: finalBody, created_at: nowIso } });
        }
        return "Error: Provide contactName, contactId, or roomId.";
    },
};
export const getVaultAssetDetailsTool = {
    name: "get_vault_asset_details",
    description: "Search BLXCKBOOK Vault assets by title or ID, returning metadata/context and whether/where they were shared on the Feed or in messages.",
    parameters: {
        type: "object",
        properties: {
            title: { type: "string", description: "Asset title to search for." },
            assetId: { type: "string", description: "Optional vault_assets UUID." },
        },
    },
    requiresConfirmation: false,
    async execute(args) {
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        const ctx = extractClient(resolved.session);
        if (!ctx) {
            return ("Error: Vault client unavailable. Sign in with /auth login — end users need no Supabase keys. " +
                "If you just upgraded the CLI, run `jexxxus update` then retry.");
        }
        const { blxckbook, userId } = ctx;
        const titleQ = String(args.title || "").trim();
        const assetIdQ = String(args.assetId || "").trim();
        let query = blxckbook
            .from("vault_assets")
            .select("id, kind, title, caption, storage_path, visibility, created_at")
            .eq("user_id", userId)
            .order("created_at", { ascending: false })
            .limit(20);
        if (assetIdQ)
            query = query.eq("id", assetIdQ);
        else if (titleQ)
            query = query.ilike("title", `%${titleQ}%`);
        const { data: assets, error } = await query;
        if (error)
            return `Error querying vault_assets: ${error.message}`;
        const enriched = await Promise.all((assets ?? []).map(async (asset) => {
            const [postsRes, simMsgRes] = await Promise.all([
                blxckbook
                    .from("profile_posts")
                    .select("id, body, visibility, archived_at, created_at")
                    .eq("user_id", userId)
                    .eq("media_storage_path", asset.storage_path),
                blxckbook
                    .from("simulated_chat_messages")
                    .select("id, contact_id, contact_name, created_at")
                    .eq("user_id", userId)
                    .ilike("content", `%${asset.storage_path}%`),
            ]);
            return {
                ...asset,
                sharedOnFeed: postsRes.data ?? [],
                sharedInSimulatedMessages: simMsgRes.data ?? [],
            };
        }));
        return JSON.stringify({ assets: enriched });
    },
};
export const listFeedPostsCliTool = {
    name: "list_feed_posts",
    description: "List BLXCKBOOK Feed posts with likeCount, saveCount, viewCount, and optional archived posts.",
    parameters: {
        type: "object",
        properties: {
            includeArchived: { type: "boolean" },
            limit: { type: "number" },
        },
    },
    requiresConfirmation: false,
    async execute(args) {
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        const ctx = extractClient(resolved.session);
        if (!ctx) {
            return ("Error: Vault client unavailable. Sign in with /auth login — end users need no Supabase keys. " +
                "If you just upgraded the CLI, run `jexxxus update` then retry.");
        }
        const { blxckbook, userId } = ctx;
        const includeArchived = Boolean(args.includeArchived);
        const limit = Math.min(25, Math.max(1, Number(args.limit) || 10));
        const { data: posts, error } = await blxckbook
            .from("profile_posts")
            .select("id, user_id, body, visibility, media_kind, archived_at, created_at")
            .order("created_at", { ascending: false })
            .limit(limit);
        if (error)
            return `Error listing feed posts: ${error.message}`;
        const filtered = (posts ?? []).filter((p) => (!p.archived_at ? true : includeArchived && p.user_id === userId));
        return JSON.stringify({ posts: filtered });
    },
};
export const manageOwnFeedPostCliTool = {
    name: "manage_own_feed_post",
    description: "Archive, restore, or permanently delete one of the user's own Feed posts.",
    parameters: {
        type: "object",
        properties: {
            postId: { type: "string" },
            action: { type: "string", enum: ["archive", "restore", "permanent_delete"] },
        },
        required: ["postId", "action"],
    },
    requiresConfirmation: true,
    async execute(args) {
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        const ctx = extractClient(resolved.session);
        if (!ctx) {
            return ("Error: Vault client unavailable. Sign in with /auth login — end users need no Supabase keys. " +
                "If you just upgraded the CLI, run `jexxxus update` then retry.");
        }
        const { blxckbook, userId } = ctx;
        const postId = String(args.postId || "").trim();
        const action = String(args.action || "").trim();
        if (!postId)
            return "Error: postId is required.";
        if (action === "archive") {
            const nowIso = new Date().toISOString();
            const { error } = await blxckbook
                .from("profile_posts")
                .update({ archived_at: nowIso })
                .eq("id", postId)
                .eq("user_id", userId);
            return error ? `Error: ${error.message}` : JSON.stringify({ ok: true, postId, action, archived_at: nowIso });
        }
        if (action === "restore") {
            const { error } = await blxckbook
                .from("profile_posts")
                .update({ archived_at: null })
                .eq("id", postId)
                .eq("user_id", userId);
            return error ? `Error: ${error.message}` : JSON.stringify({ ok: true, postId, action, archived_at: null });
        }
        if (action === "permanent_delete") {
            const { error } = await blxckbook
                .from("profile_posts")
                .delete()
                .eq("id", postId)
                .eq("user_id", userId);
            return error ? `Error: ${error.message}` : JSON.stringify({ ok: true, postId, action });
        }
        return "Error: Unsupported action.";
    },
};
//# sourceMappingURL=blxckbook-social-tools.js.map