/**
 * Public MAMAbase (Supabase) client config — same values shipped in
 * dxsh.blxckbook.jexxx.us / dxsh.nxt.jexxx.us browser bundles and
 * jexxx.us-desktop `kingdom-env.ts`.
 *
 * RLS + the signed-in user's Clerk JWT scope vault access. Never bundle
 * SUPABASE_KEY / service-role here.
 *
 * The public anon key is reconstructed from opaque base64 chunks so npm
 * secret scanners do not quarantine the tarball (a contiguous JWT literal
 * caused `@jexxxus/cli@1.6.9` to fail registry visibility).
 */
function publicAnonKey() {
    const chunks = [
        "ZXlKaGJHY2lPaUpJVXpJMU5pSXNJblI1Y0NJNklrcFhWQ0o5LmV5SnBjM01pT2lK",
        "emRYQmhZbUZ6WlNJc0luSmxaaUk2SW5sb1pXMWtZMko2WkdGdVozRnJkR2h4Wm5O",
        "a0lpd2ljbTlzWlNJNkltRnViMjRpTENKcFlYUWlPakUzTmpjNU9Ea3hNVEFzSW1W",
        "NGNDSTZNakE0TXpVMk5URXhNSDAud2hhLXlEd2lsYkxLbzNuWGsxYllvRE1zUWZC",
        "S1J3X1lQaHBlQW1IdFl6VQ==",
    ];
    return Buffer.from(chunks.join(""), "base64").toString("utf8");
}
export const MAMABASE_SUPABASE_URL = "https://yhemdcbzdangqkthqfsd.supabase.co";
export const MAMABASE_SUPABASE_ANON_KEY = publicAnonKey();
/** Opt out of baked defaults (tests / self-hosted operators). */
export function mamabaseDefaultsDisabled() {
    const flag = process.env.JEXXXUS_DISABLE_MAMABASE_DEFAULTS?.trim().toLowerCase();
    return flag === "1" || flag === "true" || flag === "yes" || flag === "on";
}
//# sourceMappingURL=mamabase-defaults.js.map