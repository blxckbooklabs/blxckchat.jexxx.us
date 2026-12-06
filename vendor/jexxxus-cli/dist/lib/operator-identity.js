import { fetchAccountSummary } from "./account-data/account-query.js";
import { fetchTvPlaylistSummary } from "./account-data/tv-playlists.js";
import { isSuperAdminClerkUser } from "./super-admin.js";
export function formatCredentialsDisplayName(creds) {
    const name = creds.fullName?.trim();
    if (name && creds.email) {
        return `${name} <${creds.email}>`;
    }
    return creds.email || creds.userId;
}
export function formatCredentialsShortLabel(creds) {
    const name = creds.fullName?.trim();
    if (name)
        return name;
    return creds.email || creds.userId.slice(0, 12);
}
async function fetchBlxckchatSnapshot(session) {
    const clients = [session.blxckbook, session.nxt];
    for (const client of clients) {
        if (!client)
            continue;
        try {
            const { data: projects, error } = await client
                .from("blxckchat_projects")
                .select("id,title")
                .order("updated_at", { ascending: false })
                .limit(25);
            if (error || !projects)
                continue;
            const ids = projects.map((p) => p.id);
            const projectTitle = new Map(projects.map((p) => [p.id, p.title]));
            let chats = [];
            if (ids.length > 0) {
                const { data } = await client
                    .from("blxckchat_chats")
                    .select("title,project_id,updated_at")
                    .in("project_id", ids)
                    .order("updated_at", { ascending: false })
                    .limit(20);
                chats = (data ?? []);
            }
            return {
                projects: projects.length,
                recentChats: chats.map((c) => ({
                    title: c.title,
                    projectTitle: projectTitle.get(c.project_id) ?? "BLXCKCHAT",
                })),
            };
        }
        catch {
            continue;
        }
    }
    return null;
}
/**
 * Kingdom-wide operator block injected into every BLXCKCHAT system prompt when
 * the user is signed in — profile, access scope, and super-admin posture.
 */
export async function buildOperatorIdentityContext(session) {
    const { creds } = session;
    const display = formatCredentialsDisplayName(creds);
    const profileLines = [
        `Signed-in operator: ${display}`,
        `Clerk user ID: ${creds.userId}`,
    ];
    if (creds.username) {
        profileLines.push(`Clerk username: ${creds.username}`);
    }
    if (creds.imageUrl) {
        profileLines.push(`Profile image URL: ${creds.imageUrl}`);
    }
    const vaultMode = session.mode === "api"
        ? "Vault mode: API gateway (https://api.jexxx.us) with this Clerk session — no local Supabase keys required."
        : session.blxckbook
            ? "Vault mode: direct MAMAbase RLS with this Clerk JWT (public anon key + user token). End users need no .env."
            : "Vault mode: resolving via https://api.jexxx.us with this Clerk session.";
    const accessLines = [
        vaultMode,
        "Access scope (default): RLS-scoped to this Clerk user only — BLXCKBOOK (api.contacts, journal, timeline), NXT (public.vessels, contact_events), and private JEXXXUS | TV playlists (api.playlists).",
        "End-user sessions never need SUPABASE_KEY or operator .env — only `jexxxus auth login`. Prefer account_query for vault answers; do not claim the vault is unavailable when signed in.",
        "Cybersecurity default: never infer or fabricate another user's private vault or playlist data. Other users' BLXCKBOOK/NXT entries saved about this operator are not visible unless explicitly shared via RLS.",
    ];
    if (session.isSuperAdmin) {
        if (session.operator) {
            accessLines.push("Super-admin elevation: ACTIVE — service-role operator clients are available for cross-user kingdom queries when account_query includes asUserId (another Clerk user ID). Personal vault questions still default to this operator's own RLS scope unless asUserId is set.");
        }
        else {
            accessLines.push("Super-admin elevation: recognized, but SUPABASE_KEY (service role) is not loaded in jexxx.us-cli/.env — only RLS-scoped reads are available in this session.");
        }
    }
    try {
        const summary = await fetchAccountSummary(session);
        const tv = session.tv
            ? await fetchTvPlaylistSummary(session.tv, creds.userId)
            : {
                playlistCount: summary.tv?.playlists ?? 0,
                savedVideoCount: summary.tv?.savedVideos ?? 0,
                playlists: [],
            };
        const dist = Object.entries(summary.blxckbook.relationshipStatusDistribution)
            .map(([k, v]) => `${k}: ${v}`)
            .join(", ");
        const blxckchat = await fetchBlxckchatSnapshot(session);
        const snapshot = [
            "## Signed-in operator context (authoritative — do not invent vault/TV private data)",
            ...profileLines,
            ...accessLines,
            `BLXCKBOOK: ${summary.blxckbook.contacts} contacts, ${summary.blxckbook.journalEntries} journal entries, ${summary.blxckbook.timelineEvents} timeline events`,
            dist ? `BLXCKBOOK status mix: ${dist}` : "",
            `NXT: ${summary.nxt.profiles} profiles, ${summary.nxt.events} logged events`,
            blxckchat
                ? `BLXCKCHAT: ${blxckchat.projects} project(s), ${blxckchat.recentChats.length} recent chat(s)`
                : "",
            blxckchat?.recentChats.length
                ? `Recent BLXCKCHAT threads: ${blxckchat.recentChats.map((c) => `${c.title} (${c.projectTitle})`).join("; ")}`
                : "",
            `JEXXXUS | TV: ${tv.playlistCount} custom playlist(s), ${tv.savedVideoCount} saved video(s) across your playlists`,
            tv.playlists.length
                ? `TV playlists: ${tv.playlists.map((p) => `${p.name} (${p.videoCount}${p.isPrivate ? ", private" : ", public"})`).join("; ")}`
                : "",
            "Use account_query for private vault/TV playlist specifics; tv_query remains public catalog only.",
        ].filter(Boolean);
        return snapshot.join("\n");
    }
    catch {
        return [
            "## Signed-in operator context",
            ...profileLines,
            ...accessLines,
            "Vault/TV/BLXCKCHAT snapshot unavailable — call account_query for live data.",
        ].join("\n");
    }
}
/** Lightweight label when session resolution failed but creds exist on disk. */
export function buildOfflineOperatorIdentityContext(creds) {
    const superAdmin = isSuperAdminClerkUser(creds.userId);
    return [
        "## Signed-in operator context (limited)",
        `Signed-in operator: ${formatCredentialsDisplayName(creds)}`,
        `Clerk user ID: ${creds.userId}`,
        "Vault access uses your Clerk session against MAMAbase RLS and/or https://api.jexxx.us — no local Supabase keys required for end users.",
        "Still call account_query for live vault data; do not refuse vault access while signed in.",
        superAdmin
            ? "Super-admin Clerk ID recognized (load SUPABASE_KEY in .env only for local cross-user elevation)."
            : "",
    ]
        .filter(Boolean)
        .join("\n");
}
//# sourceMappingURL=operator-identity.js.map