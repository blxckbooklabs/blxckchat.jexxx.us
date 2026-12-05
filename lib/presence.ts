import { createClient } from "@supabase/supabase-js";

/** Platform name from the hostname, e.g. tv.jexxx.us → TV, mini.blxckchat.jexxx.us → MINI. */
export function platformLabel(hostname: string): string {
  const host = hostname.toLowerCase();
  if (host.startsWith("mini.")) return "MINI";
  if (host.includes("blxckchat")) return "BLXCKCHAT";
  if (host.includes("blxckbook")) return "BLXCKBOOK";
  if (host.includes("nxt")) return "NXT";
  if (host.startsWith("tv.") || host.includes(".tv.")) return "TV";
  if (host.startsWith("veil.") || host.includes(".veil.")) return "VEIL";
  return "JEXXXUS";
}

/**
 * Records a heartbeat for this platform while the tab is visible. Returns a stop function.
 * The server keeps the latest time per platform, so profiles can show where someone was last
 * active. Only jexxx.us hosts report, so an embed on another site doesn't log under the wrong name.
 * Uses the same report_presence function as BLXCKBOOK and NXT.
 */
export function startPresence(opts: {
  url: string;
  anonKey: string;
  getToken: () => Promise<string | null>;
  hostname: string;
}): () => void {
  if (typeof window === "undefined" || !opts.url || !opts.anonKey) return () => {};
  if (!opts.hostname.toLowerCase().endsWith("jexxx.us")) return () => {};
  const client = createClient(opts.url, opts.anonKey, {
    db: { schema: "public" },
    accessToken: opts.getToken,
  });
  const platform = platformLabel(opts.hostname);
  const beat = () => {
    if (document.visibilityState !== "visible") return;
    // supabase-js sends nothing until the request is awaited or .then()-ed, so this must not be `void`.
    client.rpc("report_presence", { p_platform: platform }).then(({ error }) => {
      if (error) console.warn("[presence] could not record activity:", error.message);
    });
  };
  beat();
  const interval = window.setInterval(beat, 120_000);
  document.addEventListener("visibilitychange", beat);
  return () => {
    window.clearInterval(interval);
    document.removeEventListener("visibilitychange", beat);
  };
}
