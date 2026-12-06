import { fetchAccountSummary } from "../../../account-data/account-query.js";
import { exportVaultToDisk } from "../../../account-data/export-to-disk.js";
import { resolveAuthenticatedAccountSession } from "../../../account-data/session.js";
import { formatAuthStatusLines, loadCredentials } from "../../../auth.js";
export async function handleAccount(args) {
    const sub = args.trim().toLowerCase();
    const creds = loadCredentials({ quiet: true });
    if (!sub || sub === "status") {
        if (!creds) {
            return {
                handled: true,
                messages: [
                    "Vault: not available (not signed in)",
                    "Run /auth login to access BLXCKBOOK + NXT account data.",
                ],
            };
        }
        const resolved = await resolveAuthenticatedAccountSession();
        if (!resolved.ok) {
            return {
                handled: true,
                messages: [
                    resolved.reason === "not_signed_in"
                        ? "Vault: not available (not signed in). Run /auth login."
                        : "Signed in, but the vault session could not start:",
                    resolved.message,
                    "End users need no Supabase keys — try /auth refresh or /auth login again.",
                ],
            };
        }
        const session = resolved.session;
        const modeLabel = session.mode === "api"
            ? "via https://api.jexxx.us"
            : "via MAMAbase RLS (Clerk JWT)";
        try {
            const summary = await fetchAccountSummary(session);
            const bb = summary.blxckbook;
            const nxt = summary.nxt;
            const dist = Object.entries(bb.relationshipStatusDistribution)
                .map(([k, v]) => `${k}: ${v}`)
                .join(", ");
            return {
                handled: true,
                messages: [
                    ...formatAuthStatusLines(creds),
                    "",
                    `Vault summary (RLS-scoped ${modeLabel}):`,
                    `BLXCKBOOK — ${bb.contacts} contacts, ${bb.journalEntries} journals, ${bb.timelineEvents} timeline events`,
                    dist ? `  Status mix: ${dist}` : "  Status mix: (empty)",
                    `NXT — ${nxt.profiles} profiles, ${nxt.events} logged events`,
                    `JEXXXUS | TV — ${summary.tv.playlists} playlist(s), ${summary.tv.savedVideos} saved video(s)`,
                    "",
                    "Ask in chat: list my contacts · my journal · who am I dating · account summary",
                    "Export: /account export blxckbook · /account export nxt · /account export all",
                ],
            };
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
                handled: true,
                messages: [
                    `Vault fetch failed: ${msg}`,
                    "You are signed in. Try /auth refresh, then /account status again.",
                    "No Clerk/Supabase secret keys are required for end-user vault access.",
                ],
            };
        }
    }
    if (sub === "export" || sub.startsWith("export ")) {
        const targetArg = sub.replace(/^export\s*/, "").trim() || "all";
        const target = targetArg === "blxckbook" || targetArg === "nxt" || targetArg === "all"
            ? targetArg
            : "all";
        const result = await exportVaultToDisk(target);
        if (result.error) {
            return { handled: true, messages: [result.error] };
        }
        return {
            handled: true,
            messages: [
                `Vault export saved (${target}):`,
                ...result.paths.map((p) => `  ${p}`),
            ],
        };
    }
    return {
        handled: true,
        messages: [
            "Usage: /account · /account status · /account export [blxckbook|nxt|all]",
            "Requires /auth login. Session /save still exports chat history only.",
        ],
    };
}
//# sourceMappingURL=account-handler.js.map