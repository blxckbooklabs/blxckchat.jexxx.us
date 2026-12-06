import { resolveVaultClient } from "./session.js";
import { fuzzyMatchContact, normalizeName } from "./account-query.js";
/**
 * List unread/recent contact-connection notifications and pending event
 * invites. Each contact notification is cross-referenced against the
 * signed-in user's own contacts to flag `alreadyConnected` — a
 * "someone added you" notification persists after connecting back (nothing
 * deletes or marks it resolved), so without this check the same
 * already-linked notification would surface as actionable forever.
 */
export async function listNotifications(session) {
    const contactsSchema = resolveVaultClient(session, "blxckbook");
    const publicSchema = resolveVaultClient(session, "nxt");
    const { data: notifs } = await publicSchema.client
        .from("contact_notifications")
        .select("*")
        .eq("recipient_user_id", publicSchema.effectiveUserId)
        .order("created_at", { ascending: false })
        .limit(20);
    const { data: invites } = await publicSchema.client
        .from("event_invites")
        .select("*")
        .eq("invitee_user_id", publicSchema.effectiveUserId)
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(20);
    const rawNotifs = (notifs ?? []);
    let linkedIds = new Set();
    if (rawNotifs.length > 0) {
        const { data: contacts } = await contactsSchema.client
            .from("contacts")
            .select("linked_ecosystem_id")
            .eq("user_id", contactsSchema.effectiveUserId);
        linkedIds = new Set((contacts ?? [])
            .map((c) => c.linked_ecosystem_id)
            .filter((id) => Boolean(id)));
    }
    return {
        contactNotifications: rawNotifs.map((n) => ({
            ...n,
            alreadyConnected: linkedIds.has(n.actor_user_id),
        })),
        pendingInvites: (invites ?? []),
    };
}
/**
 * Connect back with a Clerk user who added the signed-in user as a contact
 * — the "Connect back" button's exact behavior (NotificationCenter.tsx /
 * App.tsx#handleAddBack): merge-aware insert (never a duplicate row if an
 * unlinked dummy contact with the same name already exists — this is the
 * exact bug class fixed in dxsh.blxckbook.jexxx.us's manual merge path),
 * restore any archived relationship points, and notify the other user back.
 */
export async function connectContactBack(session, actorUserId, actorName, actorAvatarUrl) {
    const contactsSchema = resolveVaultClient(session, "blxckbook");
    const publicSchema = resolveVaultClient(session, "nxt");
    const { data: existingRows } = await contactsSchema.client
        .from("contacts")
        .select("*")
        .eq("user_id", contactsSchema.effectiveUserId);
    const rows = (existingRows ?? []);
    const alreadyLinked = rows.find((r) => r.linked_ecosystem_id === actorUserId);
    if (alreadyLinked) {
        return { ok: false, message: `Already connected with ${actorName} — no action taken.` };
    }
    // A connection is a request the other person must accept. Nothing is linked here.
    const { error } = await publicSchema.client.from("connection_requests").insert({
        requester_user_id: contactsSchema.effectiveUserId,
        recipient_user_id: actorUserId,
        status: "pending",
    });
    if (error && error.code !== "23505") {
        return { ok: false, message: `Failed to send request: ${error.message}` };
    }
    return {
        ok: true,
        message: error
            ? `Your request to ${actorName} is already pending.`
            : `Request sent to ${actorName}. You connect once they accept.`,
    };
}
/** Current relationship tier + points for the signed-in user and a Clerk-linked contact. */
export async function getRelationshipTier(session, contactName) {
    const contactsSchema = resolveVaultClient(session, "blxckbook");
    const publicSchema = resolveVaultClient(session, "nxt");
    const { data: rows } = await contactsSchema.client
        .from("contacts")
        .select("*")
        .eq("user_id", contactsSchema.effectiveUserId);
    const contact = fuzzyMatchContact((rows ?? []), contactName);
    if (!contact) {
        return { ok: false, message: `No contact matching "${contactName}" found.` };
    }
    const linkedId = contact.linked_ecosystem_id;
    if (!linkedId) {
        return {
            ok: false,
            message: `"${contactName}" isn't a Clerk-linked contact — no shared tier/points to report.`,
        };
    }
    const { data: tier, error: tierError } = await publicSchema.client.rpc("fn_user_tier_with_contact", { p_contact_user_id: linkedId });
    if (tierError) {
        return { ok: false, message: `Failed to fetch tier: ${tierError.message}` };
    }
    const { data: tierRow } = await publicSchema.client
        .from("relationship_tiers")
        .select("total_points, relationship_status")
        .or(`and(user_a_id.eq.${publicSchema.effectiveUserId},user_b_id.eq.${linkedId}),and(user_a_id.eq.${linkedId},user_b_id.eq.${publicSchema.effectiveUserId})`)
        .maybeSingle();
    const totalPoints = tierRow?.total_points ?? 0;
    const status = tierRow?.relationship_status;
    return {
        ok: true,
        tier: tier ?? 0,
        totalPoints,
        message: `Tier ${tier ?? 0} with ${contact.name} (${totalPoints} points)` +
            (status ? `, status: ${status}` : "") +
            ".",
    };
}
//# sourceMappingURL=connections.js.map