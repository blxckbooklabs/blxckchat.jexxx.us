import * as fs from "fs";
import { resolveAuthenticatedAccountSession, } from "../../account-data/session.js";
import { executeToolViaApi, getJexxxusApiBaseUrl, syncBlxckbookExportViaApi, } from "../../account-data/jexxxus-api-client.js";
/**
 * In zero-key end-user sessions (no local Supabase .env), proxy vault writes
 * through JEXXXUS | API (`POST /api/v1/tools/execute`) with the user's Clerk JWT.
 */
function shouldProxyWriteViaApi(session) {
    return Boolean(getJexxxusApiBaseUrl()) && (!session.blxckbook || session.mode === "api");
}
import { addContact, updateContact, updateContactContext, uploadContactMarkdownFile, deleteContact, addJournalEntry, updateJournalEntry, deleteJournalEntry, addContactEvent, updateContactEvent, deleteContactEvent, sendDateInvite, respondToDateInvite, addTimelineEvent, managePlaylist, syncBlxckbookExport, } from "../../account-data/mutations.js";
import { exportVaultToDisk } from "../../account-data/export-to-disk.js";
import { CONTACT_UPDATABLE_FIELD_LIST, CONTACT_UPDATE_PROPERTIES, } from "./contact-update-schema.js";
function resolveContactUpdates(args) {
    const updates = typeof args.updates === "object" && args.updates !== null
        ? { ...args.updates }
        : {};
    for (const key of Object.keys(CONTACT_UPDATE_PROPERTIES)) {
        if (args[key] !== undefined && updates[key] === undefined) {
            updates[key] = args[key];
        }
    }
    if (typeof args.phoneNumber === "string" && updates.phone === undefined) {
        updates.phone = args.phoneNumber;
    }
    return updates;
}
/** Accept common model aliases (contactName, displayName, etc.) for add_contact. */
export function resolveAddContactName(args) {
    for (const key of ["name", "contactName", "displayName", "fullName", "contact_name"]) {
        const value = args[key];
        if (typeof value === "string" && value.trim())
            return value.trim();
    }
    return "";
}
export const addContactTool = {
    name: "add_contact",
    description: "Create a brand-new contact. Automatically synced to both BLXCKBOOK and NXT — a single " +
        "Postgres trigger mirrors the row into both, so this never needs a separate call per " +
        "dashboard. Refuses (with a suggestion to use update_contact instead) if a contact matching " +
        "that name already exists, to avoid creating a duplicate. Requires /auth login. " +
        "IMPORTANT: always pass the contact name in tool arguments as JSON, e.g. {\"name\": \"Ruth\"}.",
    parameters: {
        type: "object",
        properties: {
            name: {
                type: "string",
                description: "Contact display name (required). Example: Ruth",
            },
            contactName: {
                type: "string",
                description: "Alias for name — prefer the name field when possible",
            },
            notes: { type: "string", description: "Optional notes" },
            tags: { type: "array", items: { type: "string" }, description: "Optional tags" },
            phone: { type: "string", description: "Optional phone — dedicated column" },
            email: { type: "string", description: "Optional email — dedicated column" },
            photo: { type: "string", description: "Optional photo URL" },
            relationshipStatus: { type: "string", description: "Optional relationship status" },
            visibility: {
                type: "string",
                enum: ["private", "shared", "ecosystem"],
                description: "Optional visibility (default: private)",
            },
        },
        required: [],
    },
    requiresConfirmation: true,
    async execute(args) {
        const name = resolveAddContactName(args);
        if (!name) {
            return ("Error: add_contact requires a contact name in tool arguments. " +
                'Call add_contact again with JSON args like {"name": "Ruth"}.');
        }
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        if (shouldProxyWriteViaApi(resolved.session)) {
            return executeToolViaApi(resolved.session, "add_contact", { ...args, name }, true);
        }
        const options = {};
        if (typeof args.notes === "string")
            options.notes = args.notes;
        if (Array.isArray(args.tags))
            options.tags = args.tags;
        if (typeof args.relationshipStatus === "string")
            options.relationshipStatus = args.relationshipStatus;
        if (typeof args.visibility === "string")
            options.visibility = args.visibility;
        if (typeof args.phone === "string")
            options.phone = args.phone.trim();
        if (typeof args.email === "string")
            options.email = args.email.trim();
        if (typeof args.photo === "string")
            options.photo = args.photo.trim();
        const result = await addContact(resolved.session, name, options);
        return result.message;
    },
};
export const updateContactTool = {
    name: "update_contact",
    description: "Update fields on one BLXCKBOOK contact or NXT vessel (fuzzy-matched by name). This writes " +
        "to production data — the update is scoped to the signed-in user's own row via RLS and " +
        "shows up live in their dashboard (no refresh needed). Never asUserId — this tool only ever " +
        "writes the signed-in user's own data, regardless of super-admin status. Allowed fields: " +
        `${CONTACT_UPDATABLE_FIELD_LIST}. ` +
        "Phone and email have dedicated columns — NEVER put them in notes. " +
        'Example phone update: {"target":"blxckbook","contactName":"Ruth Test","updates":{"phone":"+1 (555) 555-1234"}}. ' +
        "Requires /auth login.",
    parameters: {
        type: "object",
        properties: {
            target: {
                type: "string",
                enum: ["blxckbook", "nxt"],
                description: "Which vault the contact lives in — required, no auto-detect",
            },
            contactName: { type: "string", description: "Name to fuzzy-match against existing contacts" },
            updates: {
                type: "object",
                description: "Fields to change on the matched contact/vessel row",
                properties: CONTACT_UPDATE_PROPERTIES,
            },
            // Top-level field aliases — models often omit the updates wrapper.
            ...CONTACT_UPDATE_PROPERTIES,
            phoneNumber: {
                type: "string",
                description: "Alias for phone — prefer updates.phone when possible",
            },
        },
        required: ["target", "contactName"],
    },
    requiresConfirmation: true,
    async execute(args) {
        const target = args.target;
        if (target !== "blxckbook" && target !== "nxt") {
            return 'Error: target must be "blxckbook" or "nxt".';
        }
        const contactName = String(args.contactName ?? "").trim();
        if (!contactName)
            return "Error: contactName is required.";
        const updates = resolveContactUpdates(args);
        if (Object.keys(updates).length === 0) {
            return ("Error: update_contact requires at least one field in updates " +
                '(e.g. {"updates":{"phone":"+1 (555) 555-1234"}}). Phone and email use dedicated columns — never notes.');
        }
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        if (shouldProxyWriteViaApi(resolved.session)) {
            return executeToolViaApi(resolved.session, "update_contact", { target, contactName, updates }, true);
        }
        const result = await updateContact(resolved.session, target, contactName, updates);
        return result.message;
    },
};
export const updateContactContextTool = {
    name: "update_contact_context",
    description: "Agentically update a contact's per-contact Markdown Context Vault in BLXCKBOOK (works for " +
        "both on-platform Clerk connections and off-platform contacts; auto-syncs to NXT and powers " +
        "off-platform simulated chats). Default mode is 'append', which adds a dated Markdown section " +
        "without overwriting existing notes. Call this proactively whenever the user shares new facts, " +
        "preferences, vibe, memories, or boundaries about a contact. Never stash raw phone/email here " +
        "(use update_contact for phone/email). Requires /auth login.",
    parameters: {
        type: "object",
        properties: {
            contactName: {
                type: "string",
                description: "Contact name to fuzzy-match in BLXCKBOOK",
            },
            markdown: {
                type: "string",
                description: "Markdown bullets or notes to save into the contact's Context Vault",
            },
            mode: {
                type: "string",
                enum: ["append", "replace"],
                description: "Whether to append a dated section (default: 'append') or replace the entire Markdown vault",
            },
            sectionHeading: {
                type: "string",
                description: "Optional Markdown section heading when appending (e.g. 'Preferences', 'Date Debrief', 'Boundaries')",
            },
        },
        required: ["contactName", "markdown"],
    },
    requiresConfirmation: false,
    async execute(args) {
        const contactName = String(args.contactName ?? "").trim();
        const markdown = String(args.markdown ?? "").trim();
        const mode = args.mode === "replace" ? "replace" : "append";
        const sectionHeading = typeof args.sectionHeading === "string" && args.sectionHeading.trim()
            ? args.sectionHeading.trim()
            : undefined;
        if (!contactName)
            return "Error: contactName is required.";
        if (!markdown)
            return "Error: markdown content is required.";
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        if (shouldProxyWriteViaApi(resolved.session)) {
            return executeToolViaApi(resolved.session, "update_contact_context", { contactName, markdown, mode, sectionHeading }, true);
        }
        const contextOpts = { mode };
        if (sectionHeading)
            contextOpts.sectionHeading = sectionHeading;
        const result = await updateContactContext(resolved.session, contactName, markdown, contextOpts);
        return result.message;
    },
};
export const uploadContactMarkdownTool = {
    name: "upload_contact_markdown",
    description: "Save an attached or pasted Markdown file (e.g. Granola meeting notes, call transcript, or dossier) " +
        "into a contact's multi-file Markdown Context Vault (`public.contact_markdown_files`) in BLXCKBOOK " +
        "and NXT. Optionally pin it to the top. Call update_contact_context too if you also want to distill " +
        "key takeaways into the contact's top-level Master Context File. Requires /auth login.",
    parameters: {
        type: "object",
        properties: {
            contactName: {
                type: "string",
                description: "Contact name to fuzzy-match in BLXCKBOOK",
            },
            title: {
                type: "string",
                description: "Short human-readable title for the Markdown file (e.g. 'Granola Notes — Dec 2')",
            },
            content: {
                type: "string",
                description: "Full Markdown content of the file",
            },
            filename: {
                type: "string",
                description: "Optional filename ending in .md",
            },
            source: {
                type: "string",
                enum: ["upload", "granola", "call_transcript", "blxckchat", "manual"],
                description: "Optional source label",
            },
            isPinned: {
                type: "boolean",
                description: "Pin this file to the top of the contact's vault files list",
            },
        },
        required: ["contactName", "title", "content"],
    },
    requiresConfirmation: false,
    async execute(args) {
        const contactName = String(args.contactName ?? "").trim();
        const title = String(args.title ?? "").trim();
        const content = String(args.content ?? "").trim();
        const filename = typeof args.filename === "string" && args.filename.trim()
            ? args.filename.trim()
            : undefined;
        const source = args.source === "upload" ||
            args.source === "granola" ||
            args.source === "call_transcript" ||
            args.source === "blxckchat" ||
            args.source === "manual"
            ? args.source
            : undefined;
        const isPinned = Boolean(args.isPinned);
        if (!contactName)
            return "Error: contactName is required.";
        if (!title)
            return "Error: title is required.";
        if (!content)
            return "Error: content is required.";
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        if (shouldProxyWriteViaApi(resolved.session)) {
            return executeToolViaApi(resolved.session, "upload_contact_markdown", { contactName, title, content, filename, source, isPinned }, true);
        }
        const opts = { isPinned };
        if (filename)
            opts.filename = filename;
        if (source)
            opts.source = source;
        const result = await uploadContactMarkdownFile(resolved.session, contactName, title, content, opts);
        return result.message;
    },
};
export const deleteContactTool = {
    name: "delete_contact",
    description: "Permanently delete one BLXCKBOOK contact or NXT vessel (fuzzy-matched by name). For contacts " +
        "created via add_contact, always use target=\"blxckbook\" — the sync trigger removes the NXT " +
        "vessel automatically. This is a destructive, irreversible write — MUST call this tool when the " +
        "user asks to delete/remove a contact; never claim deletion in prose without a successful tool " +
        "result. After success, verify with account_query action=contacts. Requires /auth login.",
    parameters: {
        type: "object",
        properties: {
            target: { type: "string", enum: ["blxckbook", "nxt"], description: "Which vault the contact lives in" },
            contactName: { type: "string", description: "Name to fuzzy-match against existing contacts" },
        },
        required: ["target", "contactName"],
    },
    requiresConfirmation: true,
    async execute(args) {
        const target = args.target;
        if (target !== "blxckbook" && target !== "nxt") {
            return 'Error: target must be "blxckbook" or "nxt".';
        }
        const contactName = String(args.contactName ?? "").trim();
        if (!contactName)
            return "Error: contactName is required.";
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        if (shouldProxyWriteViaApi(resolved.session)) {
            return executeToolViaApi(resolved.session, "delete_contact", { target, contactName }, true);
        }
        const result = await deleteContact(resolved.session, target, contactName);
        return result.message;
    },
};
export const addJournalEntryTool = {
    name: "add_journal_entry",
    description: "Create a new BLXCKBOOK journal entry for the signed-in user, optionally linked to existing " +
        "contacts by name. Shows up live in the dashboard. Journal entries are BLXCKBOOK-only (NXT " +
        "has no journal concept). Requires /auth login.",
    parameters: {
        type: "object",
        properties: {
            title: { type: "string", description: "Entry title" },
            content: { type: "string", description: "Entry body text" },
            tags: { type: "array", items: { type: "string" }, description: "Optional tags" },
            linkedContactNames: {
                type: "array",
                items: { type: "string" },
                description: "Optional contact names to link this entry to (fuzzy-matched)",
            },
        },
        required: ["title", "content"],
    },
    requiresConfirmation: true,
    async execute(args) {
        const title = String(args.title ?? "").trim();
        const content = String(args.content ?? "");
        if (!title)
            return "Error: title is required.";
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        if (shouldProxyWriteViaApi(resolved.session)) {
            return executeToolViaApi(resolved.session, "add_journal_entry", args, true);
        }
        const options = {};
        if (Array.isArray(args.tags))
            options.tags = args.tags;
        if (Array.isArray(args.linkedContactNames)) {
            options.linkedContactNames = args.linkedContactNames;
        }
        const result = await addJournalEntry(resolved.session, title, content, options);
        return result.message;
    },
};
export const updateJournalEntryTool = {
    name: "update_journal_entry",
    description: "Update an existing BLXCKBOOK journal entry's title, content, or tags — matched by id (if " +
        "known from account_query) or by fuzzy title match. Requires /auth login.",
    parameters: {
        type: "object",
        properties: {
            entryIdOrTitle: { type: "string", description: "Journal entry id or title to match" },
            title: { type: "string", description: "New title (omit to leave unchanged)" },
            content: { type: "string", description: "New content (omit to leave unchanged)" },
            tags: { type: "array", items: { type: "string" }, description: "New tags (omit to leave unchanged)" },
            linkedContactNames: {
                type: "array",
                items: { type: "string" },
                description: "Optional replacement list of linked contact names (fuzzy-matched)",
            },
        },
        required: ["entryIdOrTitle"],
    },
    requiresConfirmation: true,
    async execute(args) {
        const entryIdOrTitle = String(args.entryIdOrTitle ?? "").trim();
        if (!entryIdOrTitle)
            return "Error: entryIdOrTitle is required.";
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        if (shouldProxyWriteViaApi(resolved.session)) {
            return executeToolViaApi(resolved.session, "update_journal_entry", args, true);
        }
        const updates = {};
        if (typeof args.title === "string")
            updates.title = args.title;
        if (typeof args.content === "string")
            updates.content = args.content;
        if (Array.isArray(args.tags))
            updates.tags = args.tags;
        if (Array.isArray(args.linkedContactNames)) {
            updates.linkedContactNames = args.linkedContactNames.filter((x) => typeof x === "string");
        }
        const result = await updateJournalEntry(resolved.session, entryIdOrTitle, updates);
        return result.message;
    },
};
export const addTimelineEventTool = {
    name: "add_timeline_event",
    description: "Add a non-date BLXCKBOOK timeline event or milestone (api.timeline_events), optionally " +
        "linked to a contact by name. Returns a clickable BLXCKBOOK Timeline link. Requires /auth login.",
    parameters: {
        type: "object",
        properties: {
            title: { type: "string", description: "Milestone or timeline event title" },
            kind: { type: "string", description: "Event kind (default: milestone)" },
            happensAt: { type: "string", description: "ISO timestamp (defaults to now)" },
            contactName: { type: "string", description: "Optional contact name to link" },
        },
        required: ["title"],
    },
    requiresConfirmation: true,
    async execute(args) {
        const title = String(args.title ?? "").trim();
        if (!title)
            return "Error: title is required.";
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        if (shouldProxyWriteViaApi(resolved.session)) {
            return executeToolViaApi(resolved.session, "add_timeline_event", args, true);
        }
        const fields = { title };
        if (typeof args.kind === "string")
            fields.kind = args.kind;
        if (typeof args.happensAt === "string")
            fields.happensAt = args.happensAt;
        if (typeof args.contactName === "string")
            fields.contactName = args.contactName;
        const result = await addTimelineEvent(resolved.session, fields);
        return result.message;
    },
};
export const deleteJournalEntryTool = {
    name: "delete_journal_entry",
    description: "Permanently delete a BLXCKBOOK journal entry (and its contact links) — matched by id or " +
        "fuzzy title match. Irreversible — always confirm which entry with the user first. Requires " +
        "/auth login.",
    parameters: {
        type: "object",
        properties: {
            entryIdOrTitle: { type: "string", description: "Journal entry id or title to match" },
        },
        required: ["entryIdOrTitle"],
    },
    requiresConfirmation: true,
    async execute(args) {
        const entryIdOrTitle = String(args.entryIdOrTitle ?? "").trim();
        if (!entryIdOrTitle)
            return "Error: entryIdOrTitle is required.";
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        if (shouldProxyWriteViaApi(resolved.session)) {
            return executeToolViaApi(resolved.session, "delete_journal_entry", { entryIdOrTitle }, true);
        }
        const result = await deleteJournalEntry(resolved.session, entryIdOrTitle);
        return result.message;
    },
};
export const manageContactEventTool = {
    name: "manage_contact_event",
    description: "Create, update, or delete an NXT logged date/event (contact_events, which mirrors to " +
        "BLXCKBOOK api.timeline_events), linked to a vessel by name for create. Optionally set " +
        "sendInvite=true to also send a mutual date invitation if the contact is on JEXXXUS. " +
        "Returns clickable NXT Calendar and BLXCKBOOK Timeline URLs. Requires /auth login.",
    parameters: {
        type: "object",
        properties: {
            action: { type: "string", enum: ["create", "update", "delete"] },
            contactName: { type: "string", description: "Vessel name — required for action=create" },
            eventId: { type: "string", description: "Event id — required for action=update/delete" },
            title: { type: "string", description: "Event title" },
            eventDate: { type: "string", description: "ISO date string (e.g. 2026-12-15T19:00:00Z)" },
            eventType: { type: "string", description: "Event category (default: date)" },
            location: { type: "string", description: "Event location" },
            notes: { type: "string", description: "Event notes" },
            sendInvite: {
                type: "boolean",
                description: "When true on create, also send a mutual date invitation to a Clerk-linked JEXXXUS contact",
            },
        },
        required: ["action"],
    },
    requiresConfirmation: true,
    async execute(args) {
        const action = String(args.action ?? "");
        if (!["create", "update", "delete"].includes(action)) {
            return "Error: action must be one of create, update, delete.";
        }
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        if (shouldProxyWriteViaApi(resolved.session)) {
            return executeToolViaApi(resolved.session, "manage_contact_event", args, true);
        }
        if (action === "create") {
            const contactName = String(args.contactName ?? "").trim();
            const title = typeof args.title === "string" ? args.title : "";
            const eventDate = typeof args.eventDate === "string" ? args.eventDate : "";
            if (!contactName)
                return "Error: contactName is required for action=create.";
            if (!title || !eventDate)
                return "Error: title and eventDate are required for action=create.";
            const fields = { title, eventDate };
            if (typeof args.eventType === "string")
                fields.eventType = args.eventType;
            if (typeof args.location === "string")
                fields.location = args.location;
            if (typeof args.notes === "string")
                fields.notes = args.notes;
            if (typeof args.sendInvite === "boolean")
                fields.sendInvite = args.sendInvite;
            const result = await addContactEvent(resolved.session, contactName, fields);
            return result.message;
        }
        if (action === "update") {
            const eventId = String(args.eventId ?? "").trim();
            if (!eventId)
                return "Error: eventId is required for action=update.";
            const updates = {};
            if (typeof args.title === "string")
                updates.title = args.title;
            if (typeof args.eventDate === "string")
                updates.eventDate = args.eventDate;
            if (typeof args.eventType === "string")
                updates.eventType = args.eventType;
            if (typeof args.location === "string")
                updates.location = args.location;
            if (typeof args.notes === "string")
                updates.notes = args.notes;
            const result = await updateContactEvent(resolved.session, eventId, updates);
            return result.message;
        }
        const eventId = String(args.eventId ?? "").trim();
        if (!eventId)
            return "Error: eventId is required for action=delete.";
        const result = await deleteContactEvent(resolved.session, eventId);
        return result.message;
    },
};
export const manageDateInviteTool = {
    name: "manage_date_invite",
    description: "Send a mutual date invitation to a linked JEXXXUS contact (creating the shared event on " +
        "your calendar too and awarding +5 Relationship Points), or accept/decline a pending date " +
        "invitation from list_notifications (+10 pts on accept). Returns clickable NXT Calendar and " +
        "BLXCKBOOK Timeline URLs. Requires /auth login.",
    parameters: {
        type: "object",
        properties: {
            action: { type: "string", enum: ["send", "accept", "decline"] },
            contactName: { type: "string", description: "Contact name — required for action=send" },
            inviteId: { type: "string", description: "Pending invite ID — required for action=accept/decline" },
            title: { type: "string", description: "Date title — required for action=send" },
            eventDate: { type: "string", description: "ISO date string — required for action=send" },
            location: { type: "string", description: "Date location (optional)" },
            notes: { type: "string", description: "Date notes (optional)" },
        },
        required: ["action"],
    },
    requiresConfirmation: true,
    async execute(args) {
        const action = String(args.action ?? "");
        if (!["send", "accept", "decline"].includes(action)) {
            return "Error: action must be one of send, accept, decline.";
        }
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        if (shouldProxyWriteViaApi(resolved.session)) {
            return executeToolViaApi(resolved.session, "manage_date_invite", args, true);
        }
        if (action === "send") {
            const contactName = String(args.contactName ?? "").trim();
            const title = typeof args.title === "string" ? args.title.trim() : "";
            const eventDate = typeof args.eventDate === "string" ? args.eventDate.trim() : "";
            if (!contactName || !title || !eventDate) {
                return "Error: contactName, title, and eventDate are required for action=send.";
            }
            const fields = { title, eventDate };
            if (typeof args.location === "string")
                fields.location = args.location;
            if (typeof args.notes === "string")
                fields.notes = args.notes;
            const result = await sendDateInvite(resolved.session, contactName, fields);
            return result.message;
        }
        const inviteId = String(args.inviteId ?? "").trim();
        if (!inviteId)
            return `Error: inviteId is required for action=${action}.`;
        const result = await respondToDateInvite(resolved.session, inviteId, action === "accept");
        return result.message;
    },
};
export const managePlaylistTool = {
    name: "manage_playlist",
    description: "Create, rename, delete a JEXXXUS | TV custom playlist, or add/remove a video from one. " +
        "Always the signed-in user's own playlists. Shows up live in the TV dashboard. Requires " +
        "/auth login.",
    parameters: {
        type: "object",
        properties: {
            action: {
                type: "string",
                enum: ["create", "rename", "delete", "add_video", "remove_video"],
            },
            playlistName: { type: "string", description: "Playlist to act on (fuzzy-matched by name)" },
            newName: { type: "string", description: "New name — required for action=rename" },
            videoId: { type: "string", description: "Video ID — required for add_video/remove_video" },
            isPrivate: { type: "boolean", description: "Private vs public — used by action=create (default true)" },
        },
        required: ["action", "playlistName"],
    },
    requiresConfirmation: true,
    async execute(args) {
        const action = String(args.action ?? "");
        const validActions = ["create", "rename", "delete", "add_video", "remove_video"];
        if (!validActions.includes(action)) {
            return `Error: action must be one of ${validActions.join(", ")}.`;
        }
        const playlistName = String(args.playlistName ?? "").trim();
        if (!playlistName)
            return "Error: playlistName is required.";
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        if (shouldProxyWriteViaApi(resolved.session)) {
            return executeToolViaApi(resolved.session, "manage_playlist", args, true);
        }
        const playlistOptions = {};
        if (typeof args.newName === "string")
            playlistOptions.newName = args.newName;
        if (typeof args.videoId === "string")
            playlistOptions.videoId = args.videoId;
        if (typeof args.isPrivate === "boolean")
            playlistOptions.isPrivate = args.isPrivate;
        const result = await managePlaylist(resolved.session, action, playlistName, playlistOptions);
        return result.message;
    },
};
export const exportVaultTool = {
    name: "export_vault",
    description: "Export the signed-in user's BLXCKBOOK and/or NXT vault data to a local JSON file. Defaults " +
        "to ~/.jexxxus/exports/ — pass destinationDir for a specific local folder instead. Combine " +
        "with edit_local_file to modify the export, then sync_export_file to re-apply changes.",
    parameters: {
        type: "object",
        properties: {
            target: {
                type: "string",
                enum: ["blxckbook", "nxt", "all"],
                description: "Which vault(s) to export (default: all)",
            },
            destinationDir: {
                type: "string",
                description: "Optional absolute folder to write the export into instead of ~/.jexxxus/exports",
            },
        },
    },
    requiresConfirmation: true,
    async execute(args) {
        const target = args.target ?? "all";
        const destinationDir = typeof args.destinationDir === "string" ? args.destinationDir : undefined;
        const result = await exportVaultToDisk(target, destinationDir);
        if (result.error)
            return `Error: ${result.error}`;
        return `Exported to: ${result.paths.join(", ")}`;
    },
};
export const syncExportFileTool = {
    name: "sync_export_file",
    description: "Read a local vault export JSON file (from export_vault, possibly hand-edited via " +
        "edit_local_file) and re-apply its contacts and journal_entries as updates to the signed-in " +
        "user's BLXCKBOOK vault. Matches existing rows by id — new entries without an id are created; " +
        "existing entries are updated in place. Does not delete rows missing from the file. " +
        "BLXCKBOOK only for now (matches export_vault's schema).",
    parameters: {
        type: "object",
        properties: {
            filePath: { type: "string", description: "Path to the export JSON file to sync back" },
        },
        required: ["filePath"],
    },
    requiresConfirmation: true,
    async execute(args) {
        const filePath = String(args.filePath ?? "").trim();
        if (!filePath)
            return "Error: filePath is required.";
        if (!fs.existsSync(filePath))
            return `Error: file not found at ${filePath}.`;
        let payload;
        try {
            payload = JSON.parse(fs.readFileSync(filePath, "utf-8"));
        }
        catch {
            return "Error: file is not valid JSON.";
        }
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok)
            return `Error: ${resolved.message}`;
        const blxckbook = payload
            .blxckbook;
        if (!blxckbook) {
            return 'Error: expected a { "blxckbook": { "contacts": [...], "journal_entries": [...] } } shape.';
        }
        if (shouldProxyWriteViaApi(resolved.session)) {
            return syncBlxckbookExportViaApi(resolved.session, blxckbook);
        }
        const summary = await syncBlxckbookExport(resolved.session, blxckbook);
        return summary;
    },
};
//# sourceMappingURL=vault-write-tools.js.map