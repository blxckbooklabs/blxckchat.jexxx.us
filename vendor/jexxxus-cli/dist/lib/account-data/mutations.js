import { resolveTvClient, resolveVaultClient } from "./session.js";
import { fuzzyMatchContact, normalizeName } from "./account-query.js";
/**
 * Vault write path — mirrors account-query.ts's read path exactly:
 * resolveVaultClient()/resolveTvClient() with NO asUserId. Mutations never
 * accept asUserId, even for super-admins — reading another user's data is
 * one thing, writing to it on their behalf is a different risk class this
 * tool surface deliberately does not take on. Every mutation re-checks
 * `.eq("user_id", userId)` alongside RLS, same defense-in-depth rationale
 * as the export fetchers.
 */
/** Matches dxsh.blxckbook.jexxx.us + dxsh.nxt.jexxx.us editable contact/vessel columns. */
export const CONTACT_UPDATABLE_FIELDS = [
    "name",
    "photo",
    "notes",
    "tags",
    "phone",
    "email",
    "social_links",
    "relationship_status",
    "visibility",
    "is_discoverable",
    "linked_ecosystem_id",
    "priority_level",
    "primary_platform",
    "personality_traits",
    "urls",
    "vibe",
    "engagement_style",
    "chemistry_notes",
    "last_interaction_date",
    "metadata",
];
const CONTACT_FIELD_ALIASES = {
    phoneNumber: "phone",
    phone_number: "phone",
    emailAddress: "email",
    email_address: "email",
    relationshipStatus: "relationship_status",
    isDiscoverable: "is_discoverable",
    linkedEcosystemId: "linked_ecosystem_id",
    socialLinks: "social_links",
    photoUrl: "photo",
    priorityLevel: "priority_level",
    primaryPlatform: "primary_platform",
    personalityTraits: "personality_traits",
    engagementStyle: "engagement_style",
    chemistryNotes: "chemistry_notes",
    lastInteractionDate: "last_interaction_date",
};
const CONTACT_UPDATABLE_SET = new Set(CONTACT_UPDATABLE_FIELDS);
/** Map camelCase / model aliases to live Postgres column names. */
export function normalizeContactUpdates(updates) {
    const normalized = {};
    for (const [key, value] of Object.entries(updates)) {
        const dbKey = CONTACT_FIELD_ALIASES[key] ?? key;
        normalized[dbKey] = value;
    }
    return normalized;
}
/** NXT vessels have no fixed schema (see nxt-export.ts) — allow the same
 * shape BLXCKBOOK contacts use since dxsh.blxckbook.jexxx.us/dxsh.nxt sync
 * triggers keep both in the same column shape for shared fields, but never
 * accept id/user_id/created_at regardless of target. */
const PROTECTED_FIELDS = new Set(["id", "user_id", "created_at"]);
function sanitizeContactUpdates(updates) {
    const fields = {};
    const rejected = [];
    for (const [key, value] of Object.entries(updates)) {
        if (PROTECTED_FIELDS.has(key)) {
            rejected.push(key);
            continue;
        }
        if (!CONTACT_UPDATABLE_SET.has(key)) {
            rejected.push(key);
            continue;
        }
        fields[key] = value;
    }
    return { fields, rejected };
}
/**
 * Create a brand-new contact. Always inserts into `api.contacts`
 * (BLXCKBOOK) only — `public.vessels` (NXT) is NOT written to separately.
 * `trg_sync_contact_to_vessel` (Postgres trigger, confirmed live: insert /
 * update / delete on api.contacts) mirrors the row into public.vessels
 * automatically, same id, in both directions. Writing to both tables from
 * here would race the trigger and risk two divergent rows — the exact bug
 * class this session already fixed once (a manual-merge bug that left two
 * rows for one person). One insert, one schema, the trigger keeps both
 * dashboards synchronized — hence "very synchronistic" without doing
 * anything explicit for NXT at all.
 */
export async function addContact(session, name, options) {
    const vault = resolveVaultClient(session, "blxckbook");
    const { data: existingRows } = await vault.client
        .from("contacts")
        .select("*")
        .eq("user_id", vault.effectiveUserId);
    const existing = fuzzyMatchContact((existingRows ?? []), name);
    if (existing) {
        return {
            ok: false,
            message: `A contact matching "${name}" already exists ("${existing.name}") — ` +
                `use update_contact to edit it instead of creating a duplicate.`,
        };
    }
    const { data: inserted, error } = await vault.client
        .from("contacts")
        .insert({
        user_id: vault.effectiveUserId,
        name,
        notes: options?.notes ?? "",
        tags: options?.tags ?? [],
        relationship_status: options?.relationshipStatus ?? null,
        visibility: options?.visibility ?? "private",
        phone: options?.phone ?? null,
        email: options?.email ?? null,
        photo: options?.photo ?? null,
        social_links: options?.socialLinks ?? [],
    })
        .select("id")
        .single();
    if (error || !inserted) {
        return { ok: false, message: `Failed to add contact: ${error?.message ?? "unknown error"}` };
    }
    return {
        ok: true,
        contactId: inserted.id,
        message: `Added "${name}" — synced automatically to both BLXCKBOOK and NXT (shared trigger).`,
    };
}
/**
 * Update one BLXCKBOOK contact or NXT vessel by fuzzy name match.
 * `target` must be "blxckbook" or "nxt" — no "auto" here, since the same
 * name could exist as a contact on one side and a vessel on the other and
 * silently updating the wrong one is worse than requiring the caller to
 * be explicit (the read-only account_query tool can disambiguate first).
 */
export async function updateContact(session, target, contactName, updates) {
    const normalized = normalizeContactUpdates(updates);
    const { fields, rejected } = sanitizeContactUpdates(normalized);
    if (rejected.length > 0) {
        const protectedOnly = rejected.every((k) => PROTECTED_FIELDS.has(k));
        return {
            ok: false,
            message: protectedOnly
                ? `Refused to update protected field(s): ${rejected.join(", ")}.`
                : `Refused unknown or protected field(s): ${rejected.join(", ")}. ` +
                    `Allowed: ${CONTACT_UPDATABLE_FIELDS.join(", ")}. ` +
                    "Use the dedicated phone/email columns — never stash phone numbers in notes.",
        };
    }
    if (Object.keys(fields).length === 0) {
        return { ok: false, message: "No updatable fields provided." };
    }
    let vault;
    try {
        vault = resolveVaultClient(session, target);
    }
    catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    const table = target === "blxckbook" ? "contacts" : "vessels";
    const { data: rows, error: findError } = await vault.client
        .from(table)
        .select("*")
        .eq("user_id", vault.effectiveUserId);
    if (findError) {
        return { ok: false, message: `Lookup failed: ${findError.message}` };
    }
    const match = fuzzyMatchContact((rows ?? []), contactName);
    if (!match) {
        return { ok: false, message: `No ${target} contact matching "${contactName}" found.` };
    }
    const row = match;
    const updatePayload = target === "nxt"
        ? Object.fromEntries(Object.entries(fields).map(([k, v]) => {
            if (k === "photo")
                return ["avatar_url", v];
            if (k === "notes")
                return ["personal_notes", v];
            if (k === "tags")
                return ["interests_and_kinks", v];
            return [k, v];
        }))
        : fields;
    const { error: updateError } = await vault.client
        .from(table)
        .update(updatePayload)
        .eq("id", row.id)
        .eq("user_id", vault.effectiveUserId);
    if (updateError) {
        return { ok: false, message: `Update failed: ${updateError.message}` };
    }
    const changedKeys = Object.keys(fields).join(", ");
    return {
        ok: true,
        message: `Updated ${target} contact "${row.name}" (${changedKeys}).`,
    };
}
/**
 * Append or replace Markdown context in a contact's BLXCKBOOK Context Vault
 * (`api.contacts.notes`, which auto-syncs to NXT `public.vessels.personal_notes`
 * via the shared Postgres trigger). Works for both on-platform Clerk contacts
 * and off-platform contacts.
 */
export async function updateContactContext(session, contactName, markdown, options) {
    const cleanMarkdown = markdown.trim();
    if (!cleanMarkdown) {
        return { ok: false, message: "Context markdown cannot be empty." };
    }
    let vault;
    try {
        vault = resolveVaultClient(session, "blxckbook");
    }
    catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    const { data: rows, error: findError } = await vault.client
        .from("contacts")
        .select("id, name, notes, linked_ecosystem_id")
        .eq("user_id", vault.effectiveUserId);
    if (findError) {
        return { ok: false, message: `Lookup failed: ${findError.message}` };
    }
    const match = fuzzyMatchContact((rows ?? []), contactName);
    if (!match) {
        return {
            ok: false,
            message: `No contact matching "${contactName}" found in BLXCKBOOK. Use add_contact first if they are new.`,
        };
    }
    const mode = options?.mode ?? "append";
    const existing = (match.notes ?? "").trim();
    let nextNotes;
    if (mode === "replace") {
        nextNotes = cleanMarkdown;
    }
    else {
        const today = new Date().toISOString().slice(0, 10);
        const heading = (options?.sectionHeading ?? "BLXCKCHAT Agent Notes").trim();
        const taggedMarkdown = cleanMarkdown
            .split("\n")
            .map((line) => {
            const t = line.trim();
            if ((t.startsWith("- ") || t.startsWith("* ")) && !/^[-*]\s+\[AI\]/i.test(t)) {
                return `- [AI] ${t.slice(2).trim()}`;
            }
            return line;
        })
            .join("\n");
        const block = `## ${heading} (${today})\n${taggedMarkdown}`;
        nextNotes = existing ? `${existing}\n\n${block}` : `# ${match.name} — Context Vault\n\n${block}`;
    }
    const { error: updateError } = await vault.client
        .from("contacts")
        .update({ notes: nextNotes })
        .eq("id", match.id)
        .eq("user_id", vault.effectiveUserId);
    if (updateError) {
        return { ok: false, message: `Failed to save contact context: ${updateError.message}` };
    }
    const contactUrl = `https://dxsh.blxckbook.jexxx.us/#connections/${match.id}`;
    const kindLabel = match.linked_ecosystem_id ? "on-platform connection" : "off-platform contact";
    return {
        ok: true,
        contactId: match.id,
        contactName: match.name,
        message: `${mode === "replace" ? "Replaced" : "Appended"} Markdown Context Vault for "${match.name}" ` +
            `(${kindLabel}; synced to BLXCKBOOK, NXT, and simulated chat memory).\n` +
            `Open dossier: ${contactUrl}`,
    };
}
export async function uploadContactMarkdownFile(session, contactName, title, content, options) {
    const cleanContent = content.trim();
    if (!cleanContent) {
        return { ok: false, message: "Markdown file content cannot be empty." };
    }
    let bbVault;
    let nxtVault;
    try {
        bbVault = resolveVaultClient(session, "blxckbook");
        nxtVault = resolveVaultClient(session, "nxt");
    }
    catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    const { data: rows, error: findError } = await bbVault.client
        .from("contacts")
        .select("id, name")
        .eq("user_id", bbVault.effectiveUserId);
    if (findError) {
        return { ok: false, message: `Lookup failed: ${findError.message}` };
    }
    const match = fuzzyMatchContact((rows ?? []), contactName);
    if (!match) {
        return {
            ok: false,
            message: `No contact matching "${contactName}" found in BLXCKBOOK.`,
        };
    }
    const cleanTitle = title.trim() || "BLXCKCHAT Markdown Note";
    const slug = cleanTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "");
    const filename = options?.filename?.trim() || `${slug || "note"}.md`;
    const source = options?.source ??
        (/granola/i.test(filename + cleanTitle + cleanContent.slice(0, 300))
            ? "granola"
            : "blxckchat");
    const wordCount = cleanContent.split(/\s+/).filter(Boolean).length;
    const { error: insertErr } = await nxtVault.client
        .from("contact_markdown_files")
        .insert({
        user_id: nxtVault.effectiveUserId,
        contact_id: match.id,
        title: cleanTitle,
        filename,
        content: cleanContent.slice(0, 60000),
        source,
        is_pinned: Boolean(options?.isPinned),
        word_count: wordCount,
    });
    if (insertErr) {
        return {
            ok: false,
            message: `Failed to save Markdown file: ${insertErr.message}`,
        };
    }
    return {
        ok: true,
        contactId: match.id,
        contactName: match.name,
        message: `Saved Markdown file "${cleanTitle}" (${wordCount} words${options?.isPinned ? ", pinned" : ""}) ` +
            `to ${match.name}'s Vault.\n` +
            `BLXCKBOOK: https://dxsh.blxckbook.jexxx.us/#connections/${match.id}\n` +
            `NXT: https://dxsh.nxt.jexxx.us/contacts/${match.id}`,
    };
}
/**
 * Create a BLXCKBOOK journal entry, optionally linked to existing contacts
 * by name (fuzzy-matched, same as updateContact). NXT has no journal
 * concept today — journal entries are BLXCKBOOK-only.
 */
export async function addJournalEntry(session, title, content, options) {
    const vault = resolveVaultClient(session, "blxckbook");
    const { data: inserted, error: insertError } = await vault.client
        .from("journal_entries")
        .insert({
        user_id: vault.effectiveUserId,
        title,
        content,
        tags: options?.tags ?? [],
    })
        .select("id")
        .single();
    if (insertError || !inserted) {
        return {
            ok: false,
            message: `Failed to create journal entry: ${insertError?.message ?? "unknown error"}`,
        };
    }
    const entryId = inserted.id;
    if (options?.linkedContactNames?.length) {
        const { data: contacts } = await vault.client
            .from("contacts")
            .select("id, name")
            .eq("user_id", vault.effectiveUserId);
        const linkRows = options.linkedContactNames
            .map((name) => fuzzyMatchContact((contacts ?? []), name))
            .filter((c) => Boolean(c))
            .map((c) => ({
            user_id: vault.effectiveUserId,
            journal_id: entryId,
            contact_id: c.id,
        }));
        if (linkRows.length > 0) {
            await vault.client.from("journal_contact_links").insert(linkRows);
        }
    }
    return {
        ok: true,
        message: `Created journal entry "${title}" (id ${entryId}).`,
        entryId,
    };
}
async function findJournalEntry(vault, entryIdOrTitle) {
    const { data } = await vault.client
        .from("journal_entries")
        .select("id, title")
        .eq("user_id", vault.effectiveUserId);
    const rows = (data ?? []);
    const direct = rows.find((r) => r.id === entryIdOrTitle);
    if (direct)
        return direct;
    const needle = normalizeName(entryIdOrTitle);
    return (rows.find((r) => normalizeName(r.title ?? "") === needle) ??
        rows.find((r) => normalizeName(r.title ?? "").includes(needle)) ??
        null);
}
/** Update an existing BLXCKBOOK journal entry's title/content/tags/contact links, matched by id or title. */
export async function updateJournalEntry(session, entryIdOrTitle, updates) {
    const vault = resolveVaultClient(session, "blxckbook");
    const entry = await findJournalEntry(vault, entryIdOrTitle);
    if (!entry) {
        return { ok: false, message: `No journal entry matching "${entryIdOrTitle}" found.` };
    }
    const fields = {};
    if (updates.title !== undefined)
        fields.title = updates.title;
    if (updates.content !== undefined)
        fields.content = updates.content;
    if (updates.tags !== undefined)
        fields.tags = updates.tags;
    if (Object.keys(fields).length === 0 && updates.linkedContactNames === undefined) {
        return {
            ok: false,
            message: "No updatable fields provided (title, content, tags, linkedContactNames).",
        };
    }
    if (Object.keys(fields).length > 0) {
        const { error } = await vault.client
            .from("journal_entries")
            .update(fields)
            .eq("id", entry.id)
            .eq("user_id", vault.effectiveUserId);
        if (error)
            return { ok: false, message: `Update failed: ${error.message}` };
    }
    if (updates.linkedContactNames !== undefined) {
        await vault.client
            .from("journal_contact_links")
            .delete()
            .eq("journal_id", entry.id)
            .eq("user_id", vault.effectiveUserId);
        if (updates.linkedContactNames.length > 0) {
            const { data: contacts } = await vault.client
                .from("contacts")
                .select("id, name")
                .eq("user_id", vault.effectiveUserId);
            const matchedIds = updates.linkedContactNames
                .map((n) => fuzzyMatchContact((contacts ?? []), n)?.id)
                .filter((id) => Boolean(id));
            if (matchedIds.length > 0) {
                await vault.client.from("journal_contact_links").insert(matchedIds.map((contact_id) => ({
                    journal_id: entry.id,
                    contact_id,
                    user_id: vault.effectiveUserId,
                })));
            }
        }
    }
    return { ok: true, message: `Updated journal entry "${entry.title}".` };
}
/** Add a non-date BLXCKBOOK timeline event / milestone directly in api.timeline_events. */
export async function addTimelineEvent(session, fields) {
    const vault = resolveVaultClient(session, "blxckbook");
    let contactId = null;
    if (fields.contactName) {
        const { data: contacts } = await vault.client
            .from("contacts")
            .select("id, name")
            .eq("user_id", vault.effectiveUserId);
        const matched = fuzzyMatchContact((contacts ?? []), fields.contactName);
        if (matched)
            contactId = matched.id;
    }
    const { data: inserted, error } = await vault.client
        .from("timeline_events")
        .insert({
        user_id: vault.effectiveUserId,
        title: fields.title,
        kind: fields.kind ?? "milestone",
        happens_at: fields.happensAt ?? new Date().toISOString(),
        ...(contactId ? { contact_id: contactId } : {}),
    })
        .select("id")
        .single();
    if (error || !inserted) {
        return {
            ok: false,
            message: `Failed to add timeline milestone: ${error?.message ?? "unknown error"}`,
        };
    }
    return {
        ok: true,
        eventId: inserted.id,
        message: `Added BLXCKBOOK timeline ${fields.kind ?? "milestone"} "${fields.title}" (id: ${inserted.id}).` +
            `\n- Open in BLXCKBOOK Timeline: https://dxsh.blxckbook.jexxx.us/#timeline`,
    };
}
/** Mark unread contact_notifications and system_notifications as read. */
export async function markNotificationsRead(session, notificationIds) {
    const vault = resolveVaultClient(session, "nxt");
    if (notificationIds && notificationIds.length > 0) {
        await vault.client
            .from("contact_notifications")
            .update({ read: true })
            .eq("recipient_user_id", vault.effectiveUserId)
            .in("id", notificationIds);
        await vault.client
            .from("system_notifications")
            .update({ read: true })
            .eq("user_id", vault.effectiveUserId)
            .in("id", notificationIds);
        return {
            ok: true,
            message: `Marked ${notificationIds.length} notification(s) as read.`,
        };
    }
    await vault.client
        .from("contact_notifications")
        .update({ read: true })
        .eq("recipient_user_id", vault.effectiveUserId)
        .eq("read", false);
    await vault.client
        .from("system_notifications")
        .update({ read: true })
        .eq("user_id", vault.effectiveUserId)
        .eq("read", false);
    return { ok: true, message: "Marked all unread notifications as read." };
}
/** Query Relationship Points tiers & recent point_transactions ledger. */
export async function getPointLedgerSummary(session, limit = 15) {
    const vault = resolveVaultClient(session, "nxt");
    const uid = vault.effectiveUserId;
    const [tiersRes, txRes] = await Promise.all([
        vault.client
            .from("relationship_tiers")
            .select("user_a_id, user_b_id, total_points, current_tier")
            .or(`user_a_id.eq.${uid},user_b_id.eq.${uid}`)
            .order("total_points", { ascending: false }),
        vault.client
            .from("point_transactions")
            .select("action_type, points, created_at")
            .or(`user_a_id.eq.${uid},user_b_id.eq.${uid}`)
            .order("created_at", { ascending: false })
            .limit(limit),
    ]);
    const tiers = (tiersRes.data ?? []);
    const txs = (txRes.data ?? []);
    const letters = ["J", "E", "X₁", "X₂", "X₃", "U", "S", "★"];
    const totalPts = tiers.reduce((s, r) => s + (r.total_points ?? 0), 0);
    const lines = [
        `Relationship Points Summary: ${totalPts} total pts across ${tiers.length} linked connection(s).`,
    ];
    if (tiers.length > 0) {
        lines.push("Tiers:");
        for (const r of tiers.slice(0, 10)) {
            const other = r.user_a_id === uid ? r.user_b_id : r.user_a_id;
            const letter = letters[r.current_tier] ?? "J";
            lines.push(`  • ${other}: Tier ${letter} (${r.total_points} pts)`);
        }
    }
    if (txs.length > 0) {
        lines.push("Recent Point Ledger:");
        for (const tx of txs) {
            lines.push(`  • +${tx.points} pts — ${tx.action_type} (${tx.created_at})`);
        }
    }
    return { ok: true, message: lines.join("\n") };
}
/** Delete a BLXCKBOOK journal entry (and its contact links), matched by id or title. */
export async function deleteJournalEntry(session, entryIdOrTitle) {
    const vault = resolveVaultClient(session, "blxckbook");
    const entry = await findJournalEntry(vault, entryIdOrTitle);
    if (!entry) {
        return { ok: false, message: `No journal entry matching "${entryIdOrTitle}" found.` };
    }
    await vault.client
        .from("journal_contact_links")
        .delete()
        .eq("journal_id", entry.id)
        .eq("user_id", vault.effectiveUserId);
    const { error } = await vault.client
        .from("journal_entries")
        .delete()
        .eq("id", entry.id)
        .eq("user_id", vault.effectiveUserId);
    if (error)
        return { ok: false, message: `Delete failed: ${error.message}` };
    return { ok: true, message: `Deleted journal entry "${entry.title}".` };
}
/** Delete a BLXCKBOOK contact or NXT vessel by fuzzy name match. */
export async function deleteContact(session, target, contactName) {
    let vault;
    try {
        vault = resolveVaultClient(session, target);
    }
    catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    const table = target === "blxckbook" ? "contacts" : "vessels";
    const { data: rows } = await vault.client
        .from(table)
        .select("*")
        .eq("user_id", vault.effectiveUserId);
    const match = fuzzyMatchContact((rows ?? []), contactName);
    if (!match) {
        return { ok: false, message: `No ${target} contact matching "${contactName}" found.` };
    }
    const row = match;
    const { error } = await vault.client
        .from(table)
        .delete()
        .eq("id", row.id)
        .eq("user_id", vault.effectiveUserId);
    if (error)
        return { ok: false, message: `Delete failed: ${error.message}` };
    return { ok: true, message: `Deleted ${target} contact "${row.name}".` };
}
function formatIsoDateOnly(eventDate) {
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(eventDate.trim());
    if (m && m[1])
        return m[1];
    const parsed = new Date(eventDate);
    if (!Number.isNaN(parsed.getTime())) {
        return parsed.toISOString().slice(0, 10);
    }
    return new Date().toISOString().slice(0, 10);
}
export function buildEventDashboardLinks(eventDate) {
    const dateOnly = formatIsoDateOnly(eventDate);
    return {
        calendarUrl: `https://dxsh.nxt.jexxx.us/dates?layout=calendar&date=${dateOnly}`,
        timelineUrl: "https://dxsh.blxckbook.jexxx.us/#timeline",
    };
}
/**
 * Create an NXT contact_events row (a logged date/event), linked to a
 * vessel by name. Column names verified live against a real (throwaway
 * test) row after the schema (public.contact_events: id, user_id,
 * vessel_id, event_date, event_type, title, location, notes, created_at,
 * updated_at — see supabase/supabase/migrations/20260708223504_remote_schema.sql
 * line ~1289) turned out to differ from the initial assumption (vessel_id,
 * not contact_id; event_type, not kind).
 */
export async function addContactEvent(session, contactName, fields) {
    const vault = resolveVaultClient(session, "nxt");
    const { data: vessels } = await vault.client
        .from("vessels")
        .select("*")
        .eq("user_id", vault.effectiveUserId);
    const vessel = fuzzyMatchContact((vessels ?? []), contactName);
    if (!vessel) {
        return { ok: false, message: `No NXT contact matching "${contactName}" found.` };
    }
    const row = {
        user_id: vault.effectiveUserId,
        vessel_id: vessel.id,
        title: fields.title,
        event_date: fields.eventDate,
        event_type: fields.eventType ?? "date",
    };
    if (fields.location !== undefined)
        row.location = fields.location;
    if (fields.notes !== undefined)
        row.notes = fields.notes;
    const { data: inserted, error } = await vault.client
        .from("contact_events")
        .insert(row)
        .select("id")
        .single();
    if (error || !inserted) {
        return { ok: false, message: `Failed to add event: ${error?.message ?? "unknown error"}` };
    }
    const links = buildEventDashboardLinks(fields.eventDate);
    let inviteNote = "";
    if (fields.sendInvite && vessel.linked_ecosystem_id) {
        const { error: inviteErr } = await vault.client.from("event_invites").insert({
            organizer_user_id: vault.effectiveUserId,
            invitee_user_id: vessel.linked_ecosystem_id,
            organizer_name: "Someone on JEXXXUS",
            organizer_avatar_url: null,
            title: fields.title,
            event_date: fields.eventDate,
            event_type: fields.eventType ?? "date",
            location: fields.location ?? null,
            notes: fields.notes ?? null,
        });
        inviteNote = inviteErr
            ? `\nNote: Could not send mutual invite (${inviteErr.message}).`
            : `\nMutual date invitation sent to ${vessel.name} (+5 Relationship Points).`;
    }
    else if (fields.sendInvite && !vessel.linked_ecosystem_id) {
        inviteNote = `\nNote: ${vessel.name} is not linked to a JEXXXUS member account yet, so the date was logged privately on your calendar.`;
    }
    return {
        ok: true,
        message: `Added event "${fields.title}" with ${vessel.name} on ${formatIsoDateOnly(fields.eventDate)} (id: ${inserted.id}).` +
            inviteNote +
            `\n- Open in NXT Calendar: ${links.calendarUrl}` +
            `\n- Open in BLXCKBOOK Timeline: ${links.timelineUrl}`,
        eventId: inserted.id,
    };
}
/**
 * Send a mutual date invite to a Clerk-linked contact AND log the organizer's
 * own contact_events row so both parties see the shared experience.
 */
export async function sendDateInvite(session, contactName, fields) {
    return addContactEvent(session, contactName, { ...fields, sendInvite: true });
}
/**
 * Accept or decline a pending mutual date invite (public.event_invites).
 * On accept: finds/creates linked vessel, logs contact_events (which mirrors to
 * api.timeline_events), marks invite accepted (+10 pts), and restores any
 * archived relationship tier.
 */
export async function respondToDateInvite(session, inviteId, accept) {
    const vault = resolveVaultClient(session, "nxt");
    const { data: invite, error: fetchErr } = await vault.client
        .from("event_invites")
        .select("*")
        .eq("id", inviteId)
        .eq("invitee_user_id", vault.effectiveUserId)
        .maybeSingle();
    if (fetchErr || !invite) {
        return {
            ok: false,
            message: `No pending date invite matching "${inviteId}" found for your account.`,
        };
    }
    if (!accept) {
        const { error } = await vault.client
            .from("event_invites")
            .update({ status: "declined", updated_at: new Date().toISOString() })
            .eq("id", inviteId);
        if (error) {
            return { ok: false, message: `Failed to decline invite: ${error.message}` };
        }
        return {
            ok: true,
            message: `Declined date invitation "${invite.title}" from ${invite.organizer_name}.`,
        };
    }
    const { data: existing } = await vault.client
        .from("vessels")
        .select("id")
        .eq("user_id", vault.effectiveUserId)
        .eq("linked_ecosystem_id", invite.organizer_user_id)
        .maybeSingle();
    let vesselId = existing?.id;
    if (!vesselId) {
        const { data: created, error: vesselErr } = await vault.client
            .from("vessels")
            .insert({
            user_id: vault.effectiveUserId,
            name: invite.organizer_name,
            avatar_url: invite.organizer_avatar_url ?? null,
            linked_ecosystem_id: invite.organizer_user_id,
        })
            .select("id")
            .single();
        if (vesselErr || !created) {
            return {
                ok: false,
                message: `Failed to link organizer contact: ${vesselErr?.message ?? "unknown error"}`,
            };
        }
        vesselId = created.id;
        await vault.client.rpc("record_contact_added", {
            p_contact_user_id: invite.organizer_user_id,
        });
    }
    const { data: insertedEvent, error: eventErr } = await vault.client
        .from("contact_events")
        .insert({
        user_id: vault.effectiveUserId,
        vessel_id: vesselId,
        event_date: invite.event_date,
        event_type: invite.event_type ?? "date",
        title: invite.title,
        location: invite.location ?? null,
        notes: invite.notes ?? null,
    })
        .select("id")
        .single();
    if (eventErr) {
        return { ok: false, message: `Failed to log accepted date: ${eventErr.message}` };
    }
    const { error: statusErr } = await vault.client
        .from("event_invites")
        .update({ status: "accepted", updated_at: new Date().toISOString() })
        .eq("id", inviteId);
    if (statusErr) {
        return { ok: false, message: `Failed to mark invite accepted: ${statusErr.message}` };
    }
    await vault.client.rpc("restore_relationship", {
        p_contact_user_id: invite.organizer_user_id,
    });
    const links = buildEventDashboardLinks(String(invite.event_date));
    const eventId = typeof insertedEvent?.id === "string" ? insertedEvent.id : undefined;
    return {
        ok: true,
        ...(eventId ? { eventId } : {}),
        message: `Accepted date invitation "${invite.title}" from ${invite.organizer_name} (+10 Relationship Points) and added to your calendar.` +
            `\n- Open in NXT Calendar: ${links.calendarUrl}` +
            `\n- Open in BLXCKBOOK Timeline: ${links.timelineUrl}`,
    };
}
/** Update an NXT contact_events row, matched by id. */
export async function updateContactEvent(session, eventId, updates) {
    const vault = resolveVaultClient(session, "nxt");
    const fields = {};
    if (updates.title !== undefined)
        fields.title = updates.title;
    if (updates.eventDate !== undefined)
        fields.event_date = updates.eventDate;
    if (updates.eventType !== undefined)
        fields.event_type = updates.eventType;
    if (updates.location !== undefined)
        fields.location = updates.location;
    if (updates.notes !== undefined)
        fields.notes = updates.notes;
    if (Object.keys(fields).length === 0) {
        return { ok: false, message: "No updatable fields provided (title, eventDate, eventType, location, notes)." };
    }
    const { error } = await vault.client
        .from("contact_events")
        .update(fields)
        .eq("id", eventId)
        .eq("user_id", vault.effectiveUserId);
    if (error)
        return { ok: false, message: `Update failed: ${error.message}` };
    return { ok: true, message: `Updated event ${eventId}.` };
}
/** Delete an NXT contact_events row, matched by id. */
export async function deleteContactEvent(session, eventId) {
    const vault = resolveVaultClient(session, "nxt");
    const { error } = await vault.client
        .from("contact_events")
        .delete()
        .eq("id", eventId)
        .eq("user_id", vault.effectiveUserId);
    if (error)
        return { ok: false, message: `Delete failed: ${error.message}` };
    return { ok: true, message: `Deleted event ${eventId}.` };
}
/** JEXXXUS | TV custom playlist mutations — always the signed-in user's own. */
export async function managePlaylist(session, action, playlistName, options) {
    const tv = resolveTvClient(session);
    const findPlaylist = async () => {
        const { data } = await tv.client
            .from("playlists")
            .select("id, name")
            .eq("user_id", tv.effectiveUserId);
        const rows = (data ?? []);
        const needle = normalizeName(playlistName);
        return (rows.find((r) => normalizeName(r.name) === needle) ??
            rows.find((r) => normalizeName(r.name).includes(needle)) ??
            null);
    };
    switch (action) {
        case "create": {
            const { error } = await tv.client.from("playlists").insert({
                user_id: tv.effectiveUserId,
                name: playlistName,
                is_private: options?.isPrivate ?? true,
            });
            if (error)
                return { ok: false, message: `Failed to create playlist: ${error.message}` };
            return { ok: true, message: `Created playlist "${playlistName}".` };
        }
        case "rename": {
            if (!options?.newName) {
                return { ok: false, message: "newName is required for action=rename." };
            }
            const playlist = await findPlaylist();
            if (!playlist)
                return { ok: false, message: `No playlist matching "${playlistName}" found.` };
            const { error } = await tv.client
                .from("playlists")
                .update({ name: options.newName })
                .eq("id", playlist.id)
                .eq("user_id", tv.effectiveUserId);
            if (error)
                return { ok: false, message: `Rename failed: ${error.message}` };
            return { ok: true, message: `Renamed playlist "${playlist.name}" to "${options.newName}".` };
        }
        case "delete": {
            const playlist = await findPlaylist();
            if (!playlist)
                return { ok: false, message: `No playlist matching "${playlistName}" found.` };
            const { error } = await tv.client
                .from("playlists")
                .delete()
                .eq("id", playlist.id)
                .eq("user_id", tv.effectiveUserId);
            if (error)
                return { ok: false, message: `Delete failed: ${error.message}` };
            return { ok: true, message: `Deleted playlist "${playlist.name}".` };
        }
        case "add_video": {
            if (!options?.videoId) {
                return { ok: false, message: "videoId is required for action=add_video." };
            }
            const playlist = await findPlaylist();
            if (!playlist)
                return { ok: false, message: `No playlist matching "${playlistName}" found.` };
            const { error } = await tv.client.from("playlist_items").insert({
                playlist_id: playlist.id,
                video_id: options.videoId,
            });
            if (error)
                return { ok: false, message: `Failed to add video: ${error.message}` };
            return { ok: true, message: `Added video ${options.videoId} to "${playlist.name}".` };
        }
        case "remove_video": {
            if (!options?.videoId) {
                return { ok: false, message: "videoId is required for action=remove_video." };
            }
            const playlist = await findPlaylist();
            if (!playlist)
                return { ok: false, message: `No playlist matching "${playlistName}" found.` };
            const { error } = await tv.client
                .from("playlist_items")
                .delete()
                .eq("playlist_id", playlist.id)
                .eq("video_id", options.videoId);
            if (error)
                return { ok: false, message: `Failed to remove video: ${error.message}` };
            return { ok: true, message: `Removed video ${options.videoId} from "${playlist.name}".` };
        }
    }
}
/**
 * Re-apply a (possibly hand-edited) BLXCKBOOK export back to Supabase.
 * Rows with an `id` matching an existing row are updated; rows without an
 * `id` (or whose `id` doesn't match anything) are treated as new and
 * inserted. Never deletes — a row missing from the file is left untouched,
 * since inferring "the user deleted this" from absence is too easy to get
 * wrong (e.g. a truncated/partial export).
 */
export async function syncBlxckbookExport(session, payload) {
    const vault = resolveVaultClient(session, "blxckbook");
    const summary = [];
    if (payload.contacts?.length) {
        let updated = 0;
        let created = 0;
        let skipped = 0;
        for (const row of payload.contacts) {
            const { fields, rejected } = sanitizeContactUpdates(row);
            delete fields.id;
            if (rejected.length > 0)
                skipped++;
            if (row.id) {
                const { error } = await vault.client
                    .from("contacts")
                    .update(fields)
                    .eq("id", row.id)
                    .eq("user_id", vault.effectiveUserId);
                if (!error)
                    updated++;
                else
                    skipped++;
            }
            else if (row.name) {
                const { error } = await vault.client
                    .from("contacts")
                    .insert({ ...fields, user_id: vault.effectiveUserId });
                if (!error)
                    created++;
                else
                    skipped++;
            }
            else {
                skipped++;
            }
        }
        summary.push(`contacts: ${updated} updated, ${created} created, ${skipped} skipped`);
    }
    if (payload.journal_entries?.length) {
        let updated = 0;
        let created = 0;
        let skipped = 0;
        for (const row of payload.journal_entries) {
            const fields = {};
            if (row.title !== undefined)
                fields.title = row.title;
            if (row.content !== undefined)
                fields.content = row.content;
            if (row.tags !== undefined)
                fields.tags = row.tags;
            if (row.id) {
                const { error } = await vault.client
                    .from("journal_entries")
                    .update(fields)
                    .eq("id", row.id)
                    .eq("user_id", vault.effectiveUserId);
                if (!error)
                    updated++;
                else
                    skipped++;
            }
            else if (row.title || row.content) {
                const { error } = await vault.client
                    .from("journal_entries")
                    .insert({ ...fields, user_id: vault.effectiveUserId });
                if (!error)
                    created++;
                else
                    skipped++;
            }
            else {
                skipped++;
            }
        }
        summary.push(`journal_entries: ${updated} updated, ${created} created, ${skipped} skipped`);
    }
    return summary.length > 0 ? summary.join("; ") : "Nothing to sync — no contacts or journal_entries in file.";
}
//# sourceMappingURL=mutations.js.map