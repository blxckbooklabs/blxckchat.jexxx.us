import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "169.254.169.254",
  "0.0.0.0",
]);

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let out = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    out = (out << 8) | n;
  }
  return out >>> 0;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const version = isIP(ip);
  if (version === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return true;
    const a = (n >>> 24) & 0xff;
    const b = (n >>> 16) & 0xff;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 192 && b === 0) return true; // 192.0.0.0/16 IETF/TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (version === 6) {
    if (ip === "::" || ip === "::1") return true;
    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
    const v4Mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (v4Mapped) return isPrivateOrReservedIp(v4Mapped[1]);
    if (ip.startsWith("::ffff:")) return true;
    if (ip.startsWith("fc") || ip.startsWith("fd")) return true; // ULA fc00::/7
    if (
      ip.startsWith("fe8") ||
      ip.startsWith("fe9") ||
      ip.startsWith("fea") ||
      ip.startsWith("feb")
    ) {
      return true; // link-local fe80::/10
    }
    if (ip.startsWith("ff")) return true; // multicast
    return false;
  }

  return true;
}

function isLocalHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return (
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "::1" ||
    h.endsWith(".localhost")
  );
}

function isBlockedHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return true;
  if (BLOCKED_HOSTNAMES.has(h)) return true;
  if (
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.endsWith(".arpa")
  ) {
    return true;
  }
  if (isIP(h) !== 0) {
    return isPrivateOrReservedIp(h);
  }
  return false;
}

export interface SafeUrlOptions {
  requireHttps?: boolean;
  allowLocalhostInDev?: boolean;
  allowedHosts?: Set<string> | null;
}

export function assertSafeExternalUrlSync(
  rawUrl: string,
  opts: SafeUrlOptions = {},
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid URL");
  }

  const isDev = process.env.NODE_ENV === "development";
  const allowLocal = Boolean(opts.allowLocalhostInDev && isDev);
  const hostname = parsed.hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");

  if (parsed.username || parsed.password) {
    throw new Error("URLs with embedded credentials are not allowed");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Only http(s) URLs are allowed");
  }

  if (opts.requireHttps && parsed.protocol !== "https:") {
    if (!(allowLocal && isLocalHostname(hostname))) {
      throw new Error("HTTPS is required");
    }
  }

  if (opts.allowedHosts && opts.allowedHosts.size > 0) {
    if (!opts.allowedHosts.has(hostname)) {
      throw new Error("Host is not in the allowed list");
    }
  }

  if (allowLocal && isLocalHostname(hostname)) {
    return parsed;
  }

  if (isBlockedHostname(hostname)) {
    throw new Error("Target host is not allowed");
  }

  return parsed;
}

export async function assertSafeExternalUrl(
  rawUrl: string,
  opts: SafeUrlOptions = {},
): Promise<URL> {
  const parsed = assertSafeExternalUrlSync(rawUrl, opts);
  const isDev = process.env.NODE_ENV === "development";
  const hostname = parsed.hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");

  if (opts.allowLocalhostInDev && isDev && isLocalHostname(hostname)) {
    return parsed;
  }

  if (isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error("Target IP is not allowed");
    }
    return parsed;
  }

  let records: Array<{ address: string }>;
  try {
    records = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error("Could not resolve target host");
  }

  if (!records.length) {
    throw new Error("Could not resolve target host");
  }

  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error("Target host resolves to a restricted IP address");
    }
  }

  return parsed;
}

function getAllowedOllamaHosts(): Set<string> | null {
  const raw = process.env.OLLAMA_ALLOWED_HOSTS?.trim();
  if (!raw) return null;
  return new Set(
    raw
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function assertSafeOllamaUrlSync(rawUrl: string): string {
  const candidate = rawUrl.trim() || (process.env.NODE_ENV === "development" ? "http://localhost:11434" : "");
  if (!candidate) {
    throw new Error("A public HTTPS Ollama URL is required");
  }
  const parsed = assertSafeExternalUrlSync(candidate, {
    requireHttps: true,
    allowLocalhostInDev: true,
    allowedHosts: getAllowedOllamaHosts(),
  });
  return parsed.toString().replace(/\/$/, "");
}

export async function assertSafeOllamaUrl(rawUrl: string): Promise<string> {
  const candidate = rawUrl.trim() || (process.env.NODE_ENV === "development" ? "http://localhost:11434" : "");
  if (!candidate) {
    throw new Error("A public HTTPS Ollama URL is required");
  }
  const parsed = await assertSafeExternalUrl(candidate, {
    requireHttps: true,
    allowLocalhostInDev: true,
    allowedHosts: getAllowedOllamaHosts(),
  });
  return parsed.toString().replace(/\/$/, "");
}

export async function safeFetchBuffer(
  rawUrl: string,
  maxBytes = 15 * 1024 * 1024,
  timeoutMs = 15_000,
): Promise<{ buffer: Buffer; contentType: string }> {
  let currentUrl = rawUrl;
  const maxRedirects = 3;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validated = await assertSafeExternalUrl(currentUrl, {
      requireHttps: true,
      allowLocalhostInDev: false,
    });

    const resp = await fetch(validated.toString(), {
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get("location");
      if (!location || hop === maxRedirects) {
        throw new Error("Too many redirects");
      }
      currentUrl = new URL(location, validated).toString();
      continue;
    }

    if (!resp.ok) {
      throw new Error(`Remote fetch failed (${resp.status})`);
    }

    const contentLengthHeader = resp.headers.get("content-length");
    if (contentLengthHeader) {
      const len = Number(contentLengthHeader);
      if (Number.isFinite(len) && len > maxBytes) {
        throw new Error(`Remote file exceeds maximum allowed size (${maxBytes} bytes)`);
      }
    }

    const contentType = resp.headers.get("content-type") || "application/octet-stream";
    if (!resp.body) {
      const ab = await resp.arrayBuffer();
      if (ab.byteLength > maxBytes) {
        throw new Error(`Remote file exceeds maximum allowed size (${maxBytes} bytes)`);
      }
      return { buffer: Buffer.from(ab), contentType };
    }

    const reader = resp.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Remote file exceeds maximum allowed size (${maxBytes} bytes)`);
        }
        chunks.push(value);
      }
    }
    return { buffer: Buffer.concat(chunks), contentType };
  }

  throw new Error("Redirect limit exceeded");
}
