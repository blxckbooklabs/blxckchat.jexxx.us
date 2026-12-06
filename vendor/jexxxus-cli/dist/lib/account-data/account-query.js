import { mapContactRow, } from "./blxckbook-export.js";
import { fetchBlxckbookExport } from "./blxckbook-export.js";
import { fetchNxtExport } from "./nxt-export.js";
import { fetchPlaylistDetail, fetchTvPlaylistSummary, fetchUserPlaylists, } from "./tv-playlists.js";
import { resolveTvClient, resolveVaultClient } from "./session.js";
import { formatCredentialsDisplayName } from "../operator-identity.js";
import { executeAccountQueryViaApi, fetchAccountSummaryViaApi, getJexxxusApiBaseUrl, } from "./jexxxus-api-client.js";
export function normalizeName(value) {
    return value.trim().toLowerCase();
}
export function fuzzyMatchContact(rows, contactName) {
    const needle = normalizeName(contactName);
    return (rows.find((r) => normalizeName(r.name) === needle) ??
        rows.find((r) => normalizeName(r.name).includes(needle)));
}
function truncateNotes(notes, max = 240) {
    const trimmed = notes.trim();
    if (trimmed.length <= max)
        return trimmed;
    return `${trimmed.slice(0, max - 1)}…`;
}
function vesselName(row) {
    return typeof row.name === "string" ? row.name : "Unnamed";
}
function vesselStatus(row) {
    const status = row.relationship_status;
    return typeof status === "string" ? status : null;
}
export async function fetchAccountSummary(session, asUserId) {
    if (getJexxxusApiBaseUrl()) {
        try {
            return await fetchAccountSummaryViaApi(session, asUserId);
        }
        catch (err) {
            console.warn("[account] JEXXXUS | API summary failed — falling back to direct Supabase:", err instanceof Error ? err.message : err);
        }
    }
    const bbVault = resolveVaultClient(session, "blxckbook", asUserId);
    const nxtVault = resolveVaultClient(session, "nxt", asUserId);
    const tvVault = resolveTvClient(session, asUserId);
    const [bb, nxt, tv] = await Promise.all([
        fetchBlxckbookExport(bbVault.client, bbVault.effectiveUserId, session.creds.email),
        fetchNxtExport(nxtVault.client, nxtVault.effectiveUserId),
        fetchTvPlaylistSummary(tvVault.client, tvVault.effectiveUserId),
    ]);
    return {
        signedInAs: formatCredentialsDisplayName(session.creds),
        userId: bbVault.effectiveUserId,
        isSuperAdmin: session.isSuperAdmin,
        elevated: bbVault.elevated || nxtVault.elevated || tvVault.elevated,
        tv: {
            playlists: tv.playlistCount,
            savedVideos: tv.savedVideoCount,
        },
        blxckbook: {
            contacts: bb._statistics.total_contacts,
            journalEntries: bb._statistics.total_journal_entries,
            timelineEvents: bb._statistics.total_timeline_events,
            relationshipStatusDistribution: bb._statistics.relationship_status_distribution,
            recentContacts: bb.contacts.slice(0, 5).map((c) => ({
                name: c.name,
                status: c.relationshipStatus,
            })),
        },
        nxt: {
            profiles: nxt.contacts.length,
            events: nxt.events.length,
            recentProfiles: nxt.contacts.slice(0, 5).map((row) => ({
                name: vesselName(row),
                status: vesselStatus(row),
            })),
        },
    };
}
async function fetchBlxckbookContacts(client, userId, opts) {
    let query = client
        .from("contacts")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(opts.limit);
    if (opts.relationshipStatus) {
        query = query.eq("relationship_status", opts.relationshipStatus);
    }
    const { data, error } = await query;
    if (error) {
        throw new Error(`Failed to fetch contacts: ${error.message}`);
    }
    return (data ?? []).map((c) => mapContactRow(c));
}
async function fetchBlxckbookJournal(client, userId, contactName, limit) {
    const exportData = await fetchBlxckbookExport(client, userId, "");
    let entries = exportData.journal_entries;
    if (contactName) {
        const contact = fuzzyMatchContact(exportData.contacts, contactName);
        if (!contact) {
            return [];
        }
        entries = entries.filter((j) => j.linkedContacts.includes(contact.id));
    }
    return entries.slice(0, limit);
}
async function fetchBlxckbookTimeline(client, userId, contactName, limit) {
    const exportData = await fetchBlxckbookExport(client, userId, "");
    let events = exportData.timeline_events;
    if (contactName) {
        const contact = fuzzyMatchContact(exportData.contacts, contactName);
        if (!contact) {
            return [];
        }
        events = events.filter((e) => e.contactId === contact.id);
    }
    return events.slice(-limit).reverse();
}
export async function executeAccountQuery(session, args) {
    if (getJexxxusApiBaseUrl()) {
        try {
            return await executeAccountQueryViaApi(session, args);
        }
        catch (err) {
            console.warn("[account] JEXXXUS | API query failed — falling back to direct Supabase:", err instanceof Error ? err.message : err);
        }
    }
    const action = args.action;
    const target = args.target ?? "auto";
    const limit = Math.min(Math.max(args.limit ?? 10, 1), 50);
    const contactName = args.contactName?.trim();
    const playlistName = args.playlistName?.trim();
    const asUserId = args.asUserId?.trim();
    let bbVault;
    let nxtVault;
    let tvVault;
    try {
        bbVault = resolveVaultClient(session, "blxckbook", asUserId);
        nxtVault = resolveVaultClient(session, "nxt", asUserId);
        tvVault = resolveTvClient(session, asUserId);
    }
    catch (err) {
        return `Error: ${err instanceof Error ? err.message : String(err)}`;
    }
    const userId = bbVault.effectiveUserId;
    const scopeLabel = bbVault.elevated ? ` (elevated read for ${userId})` : "";
    switch (action) {
        case "summary": {
            const summary = await fetchAccountSummary(session, asUserId);
            return JSON.stringify(summary, null, 2);
        }
        case "self_card": {
            const { data: card, error } = await nxtVault.client
                .from("self_cards")
                .select("*")
                .eq("user_id", userId)
                .maybeSingle();
            if (error) {
                return `Could not read your Self-Contact Card: ${error.message}`;
            }
            if (!card) {
                return "You haven't created your Personal BLXCKBOOK Card yet. Open My Profile in BLXCKBOOK (https://dxsh.blxckbook.jexxx.us/#my-profile) or NXT (https://dxsh.nxt.jexxx.us/profile) to set it up.";
            }
            const { data: grantRows } = await nxtVault.client
                .from("self_card_field_grants")
                .select("recipient_user_id, field_key")
                .eq("owner_user_id", userId)
                .is("revoked_at", null);
            return JSON.stringify({
                self_card: card,
                active_grants_count: grantRows?.length ?? 0,
            }, null, 2);
        }
        case "shared_card": {
            if (!contactName) {
                return "Error: contactName is required for action=shared_card.";
            }
            const contacts = await fetchBlxckbookContacts(bbVault.client, userId, {
                limit: 100,
            });
            const contact = fuzzyMatchContact(contacts, contactName);
            if (!contact) {
                return `No BLXCKBOOK contact matching "${contactName}".`;
            }
            if (!contact.linkedEcosystemId) {
                return `${contact.name} is an off-platform contact (no JEXXXUS Self-Contact Card).`;
            }
            const { data: shared, error } = await nxtVault.client.rpc("get_shared_self_card", { p_owner_user_id: contact.linkedEcosystemId });
            if (error) {
                return `Could not load ${contact.name}'s shared card: ${error.message}`;
            }
            if (!shared) {
                return `${contact.name} has not created a Personal BLXCKBOOK Card yet.`;
            }
            return JSON.stringify({
                contact: contact.name,
                privacy_note: "ONLY fields explicitly granted to you by this user are returned below. Never infer or reveal ungranted fields.",
                shared_card: shared,
            }, null, 2);
        }
        case "vault": {
            const { data: assets, error } = await nxtVault.client
                .from("vault_assets")
                .select("id, kind, title, visibility, created_at")
                .eq("user_id", userId)
                .order("created_at", { ascending: false })
                .limit(limit);
            if (error) {
                return `Could not read Personal Vault: ${error.message}`;
            }
            if (!assets || assets.length === 0) {
                return "Your Personal Vault is empty. Upload photos or reels in BLXCKBOOK Vault (https://dxsh.blxckbook.jexxx.us/#vault).";
            }
            const lines = assets.map((a) => `• [${String(a.kind).toUpperCase()}] ${String(a.title || "Untitled")} · ${String(a.visibility)} (${String(a.created_at).slice(0, 10)})`);
            return `Personal Vault (${assets.length} items):\n${lines.join("\n")}`;
        }
        case "export_preview": {
            const payload = {
                exported_at: new Date().toISOString(),
                user: { id: userId, email: session.creds.email },
                elevated: bbVault.elevated,
            };
            const includeBlxckbook = target !== "nxt";
            const includeNxt = target !== "blxckbook";
            if (includeBlxckbook) {
                payload.blxckbook = await fetchBlxckbookExport(bbVault.client, userId, session.creds.email);
            }
            if (includeNxt) {
                payload.nxt = await fetchNxtExport(nxtVault.client, userId);
            }
            return JSON.stringify(payload, null, 2);
        }
        case "contacts": {
            const contactOpts = { limit };
            if (args.relationshipStatus) {
                contactOpts.relationshipStatus = args.relationshipStatus;
            }
            const contacts = await fetchBlxckbookContacts(bbVault.client, userId, contactOpts);
            const lines = contacts.map((c) => `• ${c.name}${c.relationshipStatus ? ` (${c.relationshipStatus})` : ""}` +
                `${c.tags.length ? ` · tags: ${c.tags.join(", ")}` : ""}`);
            return lines.length
                ? `BLXCKBOOK contacts (${contacts.length})${scopeLabel}:\n${lines.join("\n")}`
                : `No contacts in BLXCKBOOK vault${scopeLabel}.`;
        }
        case "contact": {
            if (!contactName) {
                return "Error: contactName is required for action=contact.";
            }
            if (target === "nxt") {
                const nxt = await fetchNxtExport(nxtVault.client, userId);
                const hit = fuzzyMatchContact(nxt.contacts.map((row) => ({ name: vesselName(row) })), contactName);
                const row = hit
                    ? nxt.contacts.find((r) => vesselName(r) === hit.name)
                    : undefined;
                if (!row) {
                    return `No NXT profile matching "${contactName}".`;
                }
                return JSON.stringify(row, null, 2);
            }
            const contacts = await fetchBlxckbookContacts(bbVault.client, userId, {
                limit: 100,
            });
            const contact = fuzzyMatchContact(contacts, contactName);
            if (!contact) {
                return `No BLXCKBOOK contact matching "${contactName}".`;
            }
            // Also include recent call transcripts & AI summaries from public.contact_call_transcripts
            let callTranscriptSection = "";
            try {
                const { data: callRows } = await nxtVault.client
                    .from("contact_call_transcripts")
                    .select("call_type, started_at, duration_sec, word_count, ai_summary, transcript")
                    .eq("user_id", userId)
                    .eq("contact_id", contact.id)
                    .order("started_at", { ascending: false })
                    .limit(5);
                if (callRows && callRows.length > 0) {
                    const formattedCalls = callRows.map((c) => {
                        const when = typeof c.started_at === "string" ? c.started_at.slice(0, 16).replace("T", " ") : "?";
                        const type = c.call_type === "audio" ? "Audio" : "Video";
                        const summary = typeof c.ai_summary === "string" && c.ai_summary.trim()
                            ? `\n  AI Summary: ${c.ai_summary.trim().slice(0, 600)}`
                            : `\n  Transcript excerpt: ${truncateNotes(String(c.transcript ?? ""), 350)}`;
                        return `• ${when} (${type} call, ${c.word_count ?? 0} words)${summary}`;
                    });
                    callTranscriptSection = `\n\nRecent Call Transcripts (${callRows.length}):\n${formattedCalls.join("\n")}`;
                }
            }
            catch {
                /* table optional until migration applied */
            }
            // Also include uploaded & pinned Markdown files from public.contact_markdown_files
            let markdownFilesSection = "";
            try {
                const { data: mdRows } = await nxtVault.client
                    .from("contact_markdown_files")
                    .select("title, filename, source, is_pinned, word_count, content")
                    .eq("user_id", userId)
                    .eq("contact_id", contact.id)
                    .order("is_pinned", { ascending: false })
                    .order("updated_at", { ascending: false })
                    .limit(10);
                if (mdRows && mdRows.length > 0) {
                    const formattedFiles = mdRows.map((f) => {
                        const pin = f.is_pinned ? "[PINNED] " : "";
                        const excerpt = truncateNotes(String(f.content ?? ""), 700);
                        return `• ${pin}${String(f.title ?? f.filename ?? "Untitled")} (${String(f.source ?? "upload")}, ${f.word_count ?? 0} words)\n  ${excerpt}`;
                    });
                    markdownFilesSection = `\n\nUploaded Vault Markdown Files (${mdRows.length}):\n${formattedFiles.join("\n")}`;
                }
            }
            catch {
                /* table optional until migration applied */
            }
            const vaultMd = (contact.notes ?? "").trim();
            const vaultText = vaultMd
                ? vaultMd.length > 6000
                    ? `${vaultMd.slice(0, 6000)}…`
                    : vaultMd
                : "(empty)";
            return [
                `Contact: ${contact.name}`,
                `Status: ${contact.relationshipStatus ?? "unset"}`,
                `Phone: ${contact.phone ?? "(none)"}`,
                `Email: ${contact.email ?? "(none)"}`,
                `Tags: ${contact.tags.length ? contact.tags.join(", ") : "(none)"}`,
                `Last active: ${contact.lastActive}`,
                `Open in BLXCKBOOK: https://dxsh.blxckbook.jexxx.us/#connections/${contact.id}`,
                `Open in NXT: https://dxsh.nxt.jexxx.us/contacts/${contact.id}`,
                `Master Context Vault:\n${vaultText}${markdownFilesSection}${callTranscriptSection}`,
            ].join("\n");
        }
        case "transcripts": {
            let contactIdFilter = null;
            if (contactName) {
                const contacts = await fetchBlxckbookContacts(bbVault.client, userId, { limit: 100 });
                const matched = fuzzyMatchContact(contacts, contactName);
                if (!matched) {
                    return `No BLXCKBOOK contact matching "${contactName}" for call transcript lookup.`;
                }
                contactIdFilter = matched.id;
            }
            let q = nxtVault.client
                .from("contact_call_transcripts")
                .select("*")
                .eq("user_id", userId)
                .order("started_at", { ascending: false })
                .limit(Math.min(limit, 15));
            if (contactIdFilter) {
                q = q.eq("contact_id", contactIdFilter);
            }
            const { data: rows, error } = await q;
            if (error) {
                return `Could not load call transcripts: ${error.message}`;
            }
            if (!rows || rows.length === 0) {
                return contactName
                    ? `No saved call transcripts found for "${contactName}".`
                    : "No saved call transcripts in your vault yet.";
            }
            const formatted = rows.map((r) => {
                const when = typeof r.started_at === "string" ? r.started_at.slice(0, 16).replace("T", " ") : "?";
                const who = typeof r.contact_name === "string" ? r.contact_name : "Contact";
                const type = r.call_type === "audio" ? "Audio" : "Video";
                const summary = typeof r.ai_summary === "string" && r.ai_summary.trim()
                    ? `AI Summary:\n${r.ai_summary.trim()}`
                    : "AI Summary: (not generated yet)";
                const body = truncateNotes(String(r.transcript ?? ""), 1400);
                return `### ${who} — ${type} Call (${when}, ${r.word_count ?? 0} words)\n${summary}\n\nTranscript:\n${body}`;
            });
            return `Call Transcripts (${rows.length}):\n\n${formatted.join("\n\n---\n\n")}`;
        }
        case "journal": {
            const entries = await fetchBlxckbookJournal(bbVault.client, userId, contactName, limit);
            if (entries.length === 0) {
                return contactName
                    ? `No journal entries linked to "${contactName}".`
                    : "No journal entries in your vault.";
            }
            const lines = entries.map((j) => `• ${j.date} — ${j.title}` +
                `${j.tags.length ? ` [${j.tags.join(", ")}]` : ""}` +
                `\n  ${truncateNotes(j.content, 160)}`);
            return `Journal entries (${entries.length}):\n${lines.join("\n\n")}`;
        }
        case "timeline": {
            const events = await fetchBlxckbookTimeline(bbVault.client, userId, contactName, limit);
            if (events.length === 0) {
                return contactName
                    ? `No timeline events for "${contactName}".`
                    : "No timeline events in your vault.";
            }
            const lines = events.map((e) => `• ${e.date} — ${e.title} (${e.kind})`);
            return `Timeline (${events.length}):\n${lines.join("\n")}`;
        }
        case "profiles": {
            const nxt = await fetchNxtExport(nxtVault.client, userId);
            const rows = nxt.contacts.slice(0, limit);
            if (rows.length === 0) {
                return "No relationship profiles in NXT.";
            }
            const lines = rows.map((row) => {
                const name = vesselName(row);
                const status = vesselStatus(row);
                return `• ${name}${status ? ` (${status})` : ""}`;
            });
            return `NXT profiles (${rows.length}):\n${lines.join("\n")}`;
        }
        case "events": {
            const nxt = await fetchNxtExport(nxtVault.client, userId);
            let events = nxt.events;
            if (contactName) {
                const profile = fuzzyMatchContact(nxt.contacts.map((row) => ({ name: vesselName(row) })), contactName);
                const vesselId = profile
                    ? nxt.contacts.find((r) => vesselName(r) === profile.name)?.id
                    : undefined;
                if (!vesselId) {
                    return `No NXT profile matching "${contactName}" for event lookup.`;
                }
                events = events.filter((e) => e.vessel_id === vesselId);
            }
            events = events.slice(0, limit);
            if (events.length === 0) {
                return "No logged dates/events in NXT.";
            }
            const lines = events.map((e) => {
                const date = typeof e.event_date === "string" ? e.event_date : "?";
                const title = typeof e.title === "string" ? e.title : "";
                const type = typeof e.event_type === "string" ? e.event_type : "event";
                return `• ${date} — ${title || type}`;
            });
            return `NXT events (${events.length}):\n${lines.join("\n")}`;
        }
        case "playlists": {
            const playlists = await fetchUserPlaylists(tvVault.client, userId, { limit });
            if (playlists.length === 0) {
                return `No JEXXXUS | TV custom playlists${scopeLabel}.`;
            }
            const lines = playlists.map((p) => `• ${p.name} — ${p.videoCount} video${p.videoCount === 1 ? "" : "s"}` +
                `${p.isPrivate ? " (private)" : " (public)"}`);
            return `TV playlists (${playlists.length})${scopeLabel}:\n${lines.join("\n")}`;
        }
        case "playlist": {
            if (!playlistName) {
                return "Error: playlistName is required for action=playlist.";
            }
            const detail = await fetchPlaylistDetail(tvVault.client, userId, playlistName, limit);
            if (!detail) {
                return `No TV playlist matching "${playlistName}"${scopeLabel}.`;
            }
            const { playlist, videos } = detail;
            const lines = videos.map((v) => `• ${v.order}. ${v.title} (${v.videoId})`);
            return [
                `Playlist: ${playlist.name}${playlist.isPrivate ? " (private)" : " (public)"}${scopeLabel}`,
                `Videos (${videos.length}):`,
                lines.length ? lines.join("\n") : "(empty playlist)",
            ].join("\n");
        }
        default:
            return `Error: unknown action "${action}".`;
    }
}
//# sourceMappingURL=account-query.js.map