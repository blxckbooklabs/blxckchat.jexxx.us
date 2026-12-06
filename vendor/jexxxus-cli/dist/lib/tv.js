import * as fs from "fs";
import * as path from "path";
import { resolveTvRepoPath } from "./path-resolver.js";
import { getJexxxusApiBaseUrl } from "./account-data/jexxxus-api-client.js";
import { assertAllowedTvPublicBaseUrl, readPublicJsonCatalog, readPublicLlmsFile, } from "./tv-security.js";
/**
 * Read-only access to **public** JEXXXUS | TV videos — synced live with
 * JEXXXUS | API (`GET /api/v1/tv/videos` backed by Supabase `api.videos`)
 * with automatic fallback to tv.jexxx.us live edge `llms-full.txt` / RSS.
 * Never reads internal Obsidian TV docs or raw stream/embed URLs.
 */
export const TV_DEFAULT_BASE_URL = "https://tv.jexxx.us";
let remoteCache = null;
const REMOTE_CACHE_MS = 2 * 60 * 1000;
function getRepoRootPath() {
    const explicit = process.env.TV_CONTENT_PATH?.trim();
    if (explicit && fs.existsSync(explicit))
        return explicit;
    return resolveTvRepoPath();
}
export function getTvPublicBaseUrl() {
    const raw = process.env.TV_PUBLIC_BASE_URL?.trim();
    const candidate = raw && raw.startsWith("http") ? raw : TV_DEFAULT_BASE_URL;
    return assertAllowedTvPublicBaseUrl(candidate);
}
export function getTvPublicEndpoints(baseUrl = getTvPublicBaseUrl()) {
    return {
        site: baseUrl,
        feed: `${baseUrl}/feed.xml`,
        sitemap: `${baseUrl}/sitemap.xml`,
        sitemapVideo: `${baseUrl}/sitemap-video.xml`,
        robots: `${baseUrl}/robots.txt`,
        llms: `${baseUrl}/llms.txt`,
        llmsFull: `${baseUrl}/llms-full.txt`,
        playlists: `${baseUrl}/playlists`,
        subscription: `${baseUrl}/subscription`,
    };
}
export function slugifyTv(text) {
    return text
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .trim()
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, "");
}
function videoUrl(slug, baseUrl) {
    return `${baseUrl}/video/${slug}`;
}
function normalizeCategories(value) {
    if (!value)
        return [];
    return Array.isArray(value) ? value.filter(Boolean) : [value];
}
/** Mirrors tv.jexxx.us/src/lib/algorithm.ts's parseViewCount (K/M suffixes). */
function parseViewCount(value) {
    if (value === undefined || value === null)
        return undefined;
    if (typeof value === "number")
        return Number.isFinite(value) ? Math.round(value) : undefined;
    const str = value.trim();
    const num = Number.parseFloat(str.replace(/,/g, ""));
    if (Number.isNaN(num))
        return undefined;
    if (str.toLowerCase().endsWith("m"))
        return Math.round(num * 1_000_000);
    if (str.toLowerCase().endsWith("k"))
        return Math.round(num * 1_000);
    return Math.round(num);
}
function rowToMeta(row, baseUrl, source) {
    const slug = row.slug ? slugifyTv(row.slug) : row.id ? slugifyTv(row.id) : "";
    const title = row.title?.trim();
    if (!slug || !title)
        return null;
    const meta = {
        slug,
        title,
        description: row.description?.trim() || title,
        url: videoUrl(slug, baseUrl),
        categories: normalizeCategories(row.category),
        tags: row.tags ?? [],
        source,
    };
    if (row.duration)
        meta.duration = row.duration;
    if (row.uploadDate)
        meta.uploadDate = row.uploadDate;
    if (row.channel)
        meta.channel = row.channel;
    if (row.thumbnail)
        meta.thumbnail = row.thumbnail;
    if (row.id)
        meta.id = row.id;
    const views = parseViewCount(row.views);
    if (views !== undefined)
        meta.views = views;
    if (row.interactions) {
        meta.interactions = {
            likes: row.interactions.likes ?? 0,
            saves: row.interactions.saves ?? 0,
            shares: row.interactions.shares ?? 0,
        };
    }
    return meta;
}
function resolveLocalVideosJsonPath() {
    const root = getRepoRootPath();
    if (!root)
        return null;
    const jsonPath = path.join(root, "src", "data", "videos.json");
    return fs.existsSync(jsonPath) ? jsonPath : null;
}
function resolveLocalLlmsFullPath() {
    const root = getRepoRootPath();
    if (!root)
        return null;
    const llmsPath = path.join(root, "public", "llms-full.txt");
    return fs.existsSync(llmsPath) ? llmsPath : null;
}
function loadLocalVideosJson() {
    const jsonPath = resolveLocalVideosJsonPath();
    if (!jsonPath)
        return null;
    const baseUrl = getTvPublicBaseUrl();
    const raw = JSON.parse(readPublicJsonCatalog(jsonPath));
    if (!Array.isArray(raw))
        return null;
    const videos = [];
    for (const row of raw) {
        const meta = rowToMeta(row, baseUrl, "local");
        if (!meta)
            continue;
        videos.push({ ...meta, body: meta.description });
    }
    videos.sort((a, b) => new Date(b.uploadDate || 0).getTime() - new Date(a.uploadDate || 0).getTime());
    return videos;
}
function loadLocalLlmsFull() {
    const root = getRepoRootPath();
    if (!root)
        return null;
    const publicDir = path.join(root, "public");
    const llmsPath = path.join(publicDir, "llms-full.txt");
    if (!fs.existsSync(llmsPath))
        return null;
    const text = readPublicLlmsFile(publicDir, "llms-full.txt");
    return parseTvLlmsFullText(text, getTvPublicBaseUrl(), "llms-full");
}
/** Parse public llms-full.txt (prebuild artifact on tv.jexxx.us). */
export function parseTvLlmsFullText(text, baseUrl = getTvPublicBaseUrl(), source = "llms-full") {
    const videos = [];
    const blocks = text.includes("\n### ")
        ? text.split(/\n### /).slice(1)
        : text.trimStart().startsWith("### ")
            ? [text.trimStart().slice(4)]
            : [];
    for (const block of blocks) {
        const lines = block.split("\n");
        const title = lines[0]?.trim();
        if (!title)
            continue;
        let url = "";
        let duration = "";
        let uploadDate = "";
        let description = title;
        const categories = [];
        const tags = [];
        for (const line of lines.slice(1)) {
            const trimmed = line.trim();
            if (trimmed.startsWith("- URL:")) {
                url = trimmed.slice(6).trim();
            }
            else if (trimmed.startsWith("- Duration:")) {
                duration = trimmed.slice(11).trim();
            }
            else if (trimmed.startsWith("- Upload Date:")) {
                uploadDate = trimmed.slice(14).trim();
            }
            else if (trimmed.startsWith("- Categories:")) {
                categories.push(...trimmed
                    .slice(13)
                    .split(",")
                    .map((c) => c.trim())
                    .filter(Boolean));
            }
            else if (trimmed.startsWith("- Tags:")) {
                tags.push(...trimmed
                    .slice(7)
                    .split(",")
                    .map((t) => t.trim())
                    .filter(Boolean));
            }
            else if (trimmed.startsWith("- Description:")) {
                description = trimmed.slice(14).trim();
            }
        }
        const slug = slugFromVideoUrl(url, baseUrl) ?? slugifyTv(title);
        if (!slug)
            continue;
        const meta = {
            slug,
            title,
            description,
            url: url || videoUrl(slug, baseUrl),
            categories,
            tags,
            source,
        };
        if (duration)
            meta.duration = duration;
        if (uploadDate)
            meta.uploadDate = uploadDate;
        videos.push({ ...meta, body: description });
    }
    return videos;
}
/** Parse compact llms.txt (edge or static prebuild). */
export function parseTvLlmsText(text, baseUrl = getTvPublicBaseUrl()) {
    const videos = [];
    const lines = text.split("\n");
    let pending = null;
    for (const line of lines) {
        const trimmed = line.trim();
        const bullet = trimmed.match(/^- (.+): (https?:\/\/.+)$/);
        if (bullet) {
            if (pending)
                videos.push(pending);
            const titlePart = bullet[1];
            const url = bullet[2];
            const bracket = titlePart.match(/^(.+?) \[(.+)\]$/);
            const title = bracket ? bracket[1].trim() : titlePart.trim();
            const categories = bracket ? [bracket[2].trim()] : [];
            const slug = slugFromVideoUrl(url, baseUrl) ?? slugifyTv(title);
            pending = {
                slug,
                title,
                description: title,
                url,
                categories,
                tags: [],
                source: "llms",
                body: title,
            };
            continue;
        }
        if (pending) {
            if (trimmed.startsWith("- Categories:")) {
                pending.categories = trimmed
                    .slice(13)
                    .split(",")
                    .map((c) => c.trim())
                    .filter(Boolean);
            }
            else if (trimmed.startsWith("- Tags:")) {
                pending.tags = trimmed
                    .slice(7)
                    .split(",")
                    .map((t) => t.trim())
                    .filter(Boolean);
            }
        }
    }
    if (pending)
        videos.push(pending);
    return videos;
}
function decodeXmlEntities(value) {
    return value
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'");
}
function extractXmlTag(block, tag) {
    const patterns = [
        new RegExp(`<${tag}[^>]*><!\\[CDATA\\[([\\s\\S]*?)\\]\\]><\\/${tag}>`, "i"),
        new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"),
    ];
    for (const pattern of patterns) {
        const match = block.match(pattern);
        if (match?.[1])
            return decodeXmlEntities(match[1].trim());
    }
    return undefined;
}
function slugFromVideoUrl(url, baseUrl) {
    const prefix = `${baseUrl.replace(/\/$/, "")}/video/`;
    if (url.startsWith(prefix)) {
        return url.slice(prefix.length).replace(/\/$/, "");
    }
    const parts = url.split("/").filter(Boolean);
    const last = parts[parts.length - 1];
    return last ? slugifyTv(last) : undefined;
}
/** Parse public TV RSS feed (latest videos). */
export function parseTvRssFeed(xml, baseUrl = getTvPublicBaseUrl()) {
    const items = xml.match(/<item>[\s\S]*?<\/item>/gi) ?? [];
    const videos = [];
    for (const item of items) {
        const title = extractXmlTag(item, "title");
        const link = extractXmlTag(item, "link");
        if (!title || !link)
            continue;
        const slug = slugFromVideoUrl(link, baseUrl) ?? slugifyTv(title);
        const description = extractXmlTag(item, "description") ?? title;
        const pubDate = extractXmlTag(item, "pubDate") ?? "";
        videos.push({
            slug,
            title,
            description,
            url: link,
            uploadDate: pubDate,
            categories: [],
            tags: [],
            source: "rss",
            body: description,
        });
    }
    return videos;
}
async function fetchRemoteText(url) {
    const response = await fetch(url, {
        headers: { Accept: "text/plain, application/xml, application/rss+xml, */*" },
    });
    if (!response.ok) {
        throw new Error(`[TV] Failed to fetch ${url} (${response.status})`);
    }
    return response.text();
}
async function fetchLiveApiVideos(baseUrl) {
    const apiBase = getJexxxusApiBaseUrl();
    if (!apiBase)
        return null;
    const url = `${apiBase.replace(/\/$/, "")}/api/v1/tv/videos?limit=2000`;
    const response = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok)
        return null;
    const payload = (await response.json());
    if (!Array.isArray(payload.videos) || payload.videos.length === 0)
        return null;
    const videos = [];
    for (const row of payload.videos) {
        const slug = row.slug ? slugifyTv(row.slug) : row.id ? slugifyTv(row.id) : "";
        const title = row.title?.trim();
        if (!slug || !title)
            continue;
        const description = row.description?.trim() || title;
        const meta = {
            slug,
            title,
            description,
            url: row.url?.trim() || videoUrl(slug, baseUrl),
            categories: Array.isArray(row.categories) ? row.categories.filter(Boolean) : [],
            tags: Array.isArray(row.tags) ? row.tags.filter(Boolean) : [],
            source: "api",
        };
        if (row.id)
            meta.id = row.id;
        if (row.channel)
            meta.channel = row.channel;
        if (row.duration)
            meta.duration = row.duration;
        if (row.thumbnail)
            meta.thumbnail = row.thumbnail;
        if (row.uploadDate)
            meta.uploadDate = row.uploadDate;
        if (typeof row.views === "number" && Number.isFinite(row.views)) {
            meta.views = row.views;
        }
        if (row.interactions) {
            meta.interactions = {
                likes: row.interactions.likes ?? 0,
                saves: row.interactions.saves ?? 0,
                shares: row.interactions.shares ?? 0,
            };
        }
        if (typeof row.rankingScore === "number" && Number.isFinite(row.rankingScore)) {
            meta.rankingScore = row.rankingScore;
        }
        if (typeof row.trendingScore === "number" && Number.isFinite(row.trendingScore)) {
            meta.trendingScore = row.trendingScore;
        }
        videos.push({ ...meta, body: description });
    }
    return videos.length > 0 ? videos : null;
}
async function fetchPublicRemoteVideos(force = false) {
    const now = Date.now();
    if (!force && remoteCache && now - remoteCache.fetchedAt < REMOTE_CACHE_MS) {
        return remoteCache.videos;
    }
    const baseUrl = getTvPublicBaseUrl();
    const endpoints = getTvPublicEndpoints(baseUrl);
    // 1. Live JEXXXUS | API (full Supabase api.videos + live views/engagement/DevotionRank v2)
    try {
        const apiVideos = await fetchLiveApiVideos(baseUrl);
        if (apiVideos && apiVideos.length > 0) {
            remoteCache = { fetchedAt: now, videos: apiVideos };
            return apiVideos;
        }
    }
    catch {
        // fall through to tv.jexxx.us live edge endpoints
    }
    // 2. Live edge llms-full.txt on tv.jexxx.us
    try {
        const full = await fetchRemoteText(endpoints.llmsFull);
        const parsed = parseTvLlmsFullText(full, baseUrl, "llms-full");
        if (parsed.length > 0) {
            remoteCache = { fetchedAt: now, videos: parsed };
            return parsed;
        }
    }
    catch {
        // fall through
    }
    // 3. Live edge llms.txt on tv.jexxx.us
    try {
        const llms = await fetchRemoteText(endpoints.llms);
        const parsed = parseTvLlmsText(llms, baseUrl);
        if (parsed.length > 0) {
            remoteCache = { fetchedAt: now, videos: parsed };
            return parsed;
        }
    }
    catch {
        // fall through
    }
    // 4. RSS feed fallback
    const xml = await fetchRemoteText(endpoints.feed);
    const parsed = parseTvRssFeed(xml, baseUrl);
    remoteCache = { fetchedAt: now, videos: parsed };
    return parsed;
}
export function getTvContentSourceInfo() {
    if (process.env.TV_CONTENT_PATH?.trim()) {
        if (resolveLocalVideosJsonPath()) {
            return {
                source: "tv-repo",
                detail: `${resolveLocalVideosJsonPath()} (explicit TV_CONTENT_PATH override)`,
            };
        }
        if (resolveLocalLlmsFullPath()) {
            return {
                source: "tv-llms-full",
                detail: `${resolveLocalLlmsFullPath()} (explicit TV_CONTENT_PATH override)`,
            };
        }
    }
    const apiBase = getJexxxusApiBaseUrl();
    if (apiBase) {
        return {
            source: "live-api",
            detail: `${apiBase.replace(/\/$/, "")}/api/v1/tv/videos (live Supabase api.videos catalog)`,
        };
    }
    return {
        source: "public-llms-full",
        detail: `${getTvPublicEndpoints().llmsFull} (remote public catalog)`,
    };
}
async function loadAllVideos() {
    // Explicit local override (unit tests or offline operator override)
    if (process.env.TV_CONTENT_PATH?.trim()) {
        const local = loadLocalVideosJson();
        if (local && local.length > 0)
            return local;
        const localLlms = loadLocalLlmsFull();
        if (localLlms && localLlms.length > 0)
            return localLlms;
    }
    // Live-first: always sync against live JEXXXUS | API → tv.jexxx.us edge
    try {
        const remote = await fetchPublicRemoteVideos();
        if (remote.length > 0)
            return remote;
    }
    catch {
        // offline fallback to local repo clone if available
    }
    const local = loadLocalVideosJson();
    if (local && local.length > 0)
        return local;
    const localLlms = loadLocalLlmsFull();
    if (localLlms && localLlms.length > 0)
        return localLlms;
    return [];
}
/** Load all public TV videos (local catalog when available, else public llms/RSS). */
export async function listTvVideos() {
    const videos = await loadAllVideos();
    return videos.map(({ body: _body, ...meta }) => meta);
}
function normalizeSearchText(value) {
    return value.toLowerCase().replace(/[^a-z0-9]+/g, " ");
}
function videoMatchesQuery(video, query) {
    const needle = normalizeSearchText(query);
    const haystack = normalizeSearchText([
        video.title,
        video.description,
        video.slug,
        video.channel,
        ...video.categories,
        ...video.tags,
    ]
        .filter(Boolean)
        .join(" "));
    return haystack.includes(needle);
}
export function searchTvVideos(videos, query, limit = 10) {
    const trimmed = query.trim();
    if (!trimmed)
        return videos.slice(0, limit);
    const exactSlug = slugifyTv(trimmed);
    const exact = videos.find((v) => v.slug === exactSlug);
    if (exact)
        return [exact];
    return videos.filter((v) => videoMatchesQuery(v, trimmed)).slice(0, limit);
}
export async function getTvVideo(slugOrQuery) {
    const videos = await loadAllVideos();
    const slug = slugifyTv(slugOrQuery);
    const direct = videos.find((v) => v.slug === slug);
    if (direct)
        return direct;
    const matches = searchTvVideos(videos, slugOrQuery, 1);
    if (!matches[0])
        return null;
    return videos.find((v) => v.slug === matches[0].slug) ?? null;
}
export async function getTvVideoMeta(slugOrQuery) {
    const video = await getTvVideo(slugOrQuery);
    if (!video)
        return null;
    const { body: _body, ...meta } = video;
    return meta;
}
/** List distinct categories across the catalog. */
export function listTvCategories(videos) {
    const set = new Set();
    for (const video of videos) {
        for (const cat of video.categories)
            set.add(cat);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
}
function vttToPlainText(vtt) {
    return vtt
        .replace(/^WEBVTT[^\n]*\n*/i, "")
        .replace(/^\d+\s*$/gm, "")
        .replace(/^\d{2}:\d{2}:\d{2}\.\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}\.\d{3}[^\n]*$/gm, "")
        .replace(/<[^>]+>/g, "")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
}
function readLocalTvTranscriptVtt(slug) {
    const safeSlug = slug.replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeSlug)
        return null;
    const tvRepo = resolveTvRepoPath();
    if (!tvRepo)
        return null;
    const vttPath = path.join(tvRepo, "public", "transcripts", `${safeSlug}.vtt`);
    try {
        if (fs.existsSync(vttPath)) {
            const content = fs.readFileSync(vttPath, "utf8");
            if (content.trim().startsWith("WEBVTT"))
                return content;
        }
    }
    catch {
        // ignore
    }
    return null;
}
/**
 * Fetch the public transcript for a JEXXXUS | TV video (host-locked to tv.jexxx.us).
 * Prefers live `/api/v1/transcript?slug=...` → `/transcripts/{slug}.vtt`, with local fallback.
 */
export async function getTvTranscript(slugOrQuery, baseUrl) {
    const origin = assertAllowedTvPublicBaseUrl(baseUrl ?? process.env.TV_PUBLIC_BASE_URL ?? TV_DEFAULT_BASE_URL);
    const video = await getTvVideo(slugOrQuery);
    const resolvedSlug = video?.slug || slugifyTv(slugOrQuery);
    if (!resolvedSlug)
        return null;
    const title = video?.title || resolvedSlug;
    const channel = video?.channel || "";
    const watchUrl = `${origin}/video/${resolvedSlug}`;
    const vttUrl = `${origin}/transcripts/${resolvedSlug}.vtt`;
    const apiUrl = `${origin}/api/v1/transcript?slug=${encodeURIComponent(resolvedSlug)}`;
    const srtUrl = `${apiUrl}&format=srt`;
    // 1. Live TV transcript JSON API
    try {
        const res = await fetch(apiUrl, { signal: AbortSignal.timeout(8000) });
        if (res.ok) {
            const data = (await res.json());
            const plainText = (data.plain_text || (data.vtt ? vttToPlainText(data.vtt) : "")).trim();
            if (plainText) {
                return {
                    slug: data.slug || resolvedSlug,
                    title: data.title || title,
                    channel: data.channel || channel,
                    watchUrl,
                    vttUrl,
                    srtUrl,
                    apiUrl,
                    cueCount: typeof data.cue_count === "number" ? data.cue_count : 0,
                    plainText,
                    source: "remote-api",
                };
            }
        }
    }
    catch {
        // fall through
    }
    // 2. Live static WebVTT file
    try {
        const res = await fetch(vttUrl, { signal: AbortSignal.timeout(8000) });
        if (res.ok) {
            const vtt = await res.text();
            if (vtt.trim().startsWith("WEBVTT")) {
                return {
                    slug: resolvedSlug,
                    title,
                    channel,
                    watchUrl,
                    vttUrl,
                    srtUrl,
                    apiUrl,
                    cueCount: (vtt.match(/-->/g) || []).length,
                    plainText: vttToPlainText(vtt),
                    source: "remote-vtt",
                };
            }
        }
    }
    catch {
        // fall through
    }
    // 3. Local repo fallback
    const localVtt = readLocalTvTranscriptVtt(resolvedSlug);
    if (localVtt) {
        return {
            slug: resolvedSlug,
            title,
            channel,
            watchUrl,
            vttUrl,
            srtUrl,
            apiUrl,
            cueCount: (localVtt.match(/-->/g) || []).length,
            plainText: vttToPlainText(localVtt),
            source: "local-vtt",
        };
    }
    return null;
}
/** List all JEXXXUS | TV videos that currently have public transcripts available. */
export async function listTvTranscripts(baseUrl) {
    const origin = assertAllowedTvPublicBaseUrl(baseUrl ?? process.env.TV_PUBLIC_BASE_URL ?? TV_DEFAULT_BASE_URL);
    const items = [];
    const seen = new Set();
    try {
        const res = await fetch(`${origin}/api/v1/transcript?list=1`, {
            signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
            const data = (await res.json());
            for (const row of data.transcripts || []) {
                if (!row.slug || seen.has(row.slug))
                    continue;
                seen.add(row.slug);
                items.push({
                    slug: row.slug,
                    title: row.title || row.slug,
                    channel: row.channel || "",
                    watchUrl: row.watch_url || `${origin}/video/${row.slug}`,
                    vttUrl: row.vtt_url || `${origin}/transcripts/${row.slug}.vtt`,
                    srtUrl: row.srt_url ||
                        `${origin}/api/v1/transcript?slug=${encodeURIComponent(row.slug)}&format=srt`,
                    apiUrl: row.api_url || `${origin}/api/v1/transcript?slug=${encodeURIComponent(row.slug)}`,
                });
            }
        }
    }
    catch {
        // fall through to local scan
    }
    const tvRepo = resolveTvRepoPath();
    if (tvRepo) {
        const dir = path.join(tvRepo, "public", "transcripts");
        try {
            if (fs.existsSync(dir)) {
                const allVideos = await listTvVideos();
                const bySlug = new Map(allVideos.map((v) => [v.slug, v]));
                for (const f of fs.readdirSync(dir)) {
                    if (!f.endsWith(".vtt"))
                        continue;
                    const slug = f.slice(0, -4);
                    if (seen.has(slug))
                        continue;
                    seen.add(slug);
                    const v = bySlug.get(slug);
                    items.push({
                        slug,
                        title: v?.title || slug,
                        channel: v?.channel || "",
                        watchUrl: `${origin}/video/${slug}`,
                        vttUrl: `${origin}/transcripts/${slug}.vtt`,
                        srtUrl: `${origin}/api/v1/transcript?slug=${encodeURIComponent(slug)}&format=srt`,
                        apiUrl: `${origin}/api/v1/transcript?slug=${encodeURIComponent(slug)}`,
                    });
                }
            }
        }
        catch {
            // ignore
        }
    }
    return items;
}
/** Reset remote cache — for tests only. */
export function resetTvRemoteCacheForTests() {
    remoteCache = null;
}
//# sourceMappingURL=tv.js.map