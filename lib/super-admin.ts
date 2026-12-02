/** XDMIN + optional env allowlist. XDMIN is always Devotee / super-admin. */
export const XDMIN_CLERK_USER_ID = "user_3AH8ufbCQvjfxL0RkA75RDDGYsy";

const DEFAULT_SUPER_ADMIN_CLERK_IDS: string[] = [XDMIN_CLERK_USER_ID];

function parseEnvSuperAdminIds(): string[] {
  const raw = process.env.JEXXXUS_SUPER_ADMIN_CLERK_IDS?.trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

/** True when this Clerk user is a JEXXXUS super-admin / XDMIN. */
export function isSuperAdminClerkUser(userId: string): boolean {
  if (!userId) return false;
  const allowlist = new Set<string>([
    ...DEFAULT_SUPER_ADMIN_CLERK_IDS,
    ...parseEnvSuperAdminIds(),
  ]);
  return allowlist.has(userId);
}
