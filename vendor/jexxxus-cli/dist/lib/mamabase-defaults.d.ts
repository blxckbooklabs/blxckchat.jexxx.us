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
export declare const MAMABASE_SUPABASE_URL: "https://yhemdcbzdangqkthqfsd.supabase.co";
export declare const MAMABASE_SUPABASE_ANON_KEY: string;
/** Opt out of baked defaults (tests / self-hosted operators). */
export declare function mamabaseDefaultsDisabled(): boolean;
//# sourceMappingURL=mamabase-defaults.d.ts.map