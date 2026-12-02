import type { AccountQueryArgs, AccountSummary } from "./account-query.js";
import type { AuthenticatedAccountSession } from "./session.js";
export type AccountExportTarget = "blxckbook" | "nxt" | "all";
export interface AccountExportPayload {
    exported_at?: string;
    live?: boolean;
    source?: string;
    user?: {
        id: string;
        email: string;
    };
    elevated?: boolean;
    blxckbook?: unknown;
    nxt?: unknown;
    tv?: unknown;
}
export declare function getJexxxusApiBaseUrl(): string | null;
export declare function fetchAccountSummaryViaApi(session: AuthenticatedAccountSession, asUserId?: string): Promise<AccountSummary>;
export declare function executeAccountQueryViaApi(session: AuthenticatedAccountSession, args: AccountQueryArgs): Promise<string>;
export declare function fetchAccountExportViaApi(session: AuthenticatedAccountSession, options: {
    target: AccountExportTarget;
    includeTv?: boolean;
    asUserId?: string;
}): Promise<AccountExportPayload>;
/**
 * Execute an authenticated BLXCKCHAT/vault write tool remotely via JEXXXUS | API
 * (`POST /api/v1/tools/execute`) using only the user's Clerk Bearer JWT — no
 * local Supabase keys or `.env` required on the end-user machine.
 */
export declare function executeToolViaApi(session: AuthenticatedAccountSession, tool: string, args: Record<string, unknown>, confirm?: boolean): Promise<string>;
/**
 * Sync a local BLXCKBOOK export payload through JEXXXUS | API (`POST /api/v1/account/sync`)
 * using only the user's Clerk Bearer JWT (zero local Supabase keys).
 */
export declare function syncBlxckbookExportViaApi(session: AuthenticatedAccountSession, blxckbook: {
    contacts?: unknown[];
    journal_entries?: unknown[];
}): Promise<string>;
//# sourceMappingURL=jexxxus-api-client.d.ts.map