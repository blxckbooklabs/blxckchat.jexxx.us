/**
 * XDMIN is always super-admin / Devotee. Additional IDs via
 * JEXXXUS_SUPER_ADMIN_CLERK_IDS (comma-separated).
 */
export const XDMIN_CLERK_USER_ID = "user_3AH8ufbCQvjfxL0RkA75RDDGYsy";
const DEFAULT_SUPER_ADMIN_CLERK_IDS = [XDMIN_CLERK_USER_ID];
function parseEnvSuperAdminIds() {
    const raw = process.env.JEXXXUS_SUPER_ADMIN_CLERK_IDS?.trim();
    if (!raw)
        return [];
    return raw
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
}
/** True when this Clerk user is a JEXXXUS super-admin (elevated operator DB access). */
export function isSuperAdminClerkUser(userId) {
    if (!userId)
        return false;
    const allowlist = new Set([
        ...DEFAULT_SUPER_ADMIN_CLERK_IDS,
        ...parseEnvSuperAdminIds(),
    ]);
    return allowlist.has(userId);
}
//# sourceMappingURL=super-admin.js.map