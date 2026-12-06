import { getTvContentSourceInfo, getTvPublicEndpoints, getTvTranscript, getTvVideo, getTvVideoMeta, listTvCategories, listTvTranscripts, listTvVideos, searchTvVideos, } from "../../tv.js";
import { recommendTvVideos } from "../../tv-algorithm.js";
import { formatTvDiscover, formatTvVideoFull, formatTvVideoList, formatTvVideoMeta, } from "./tv-format.js";
function resolveTvAction(raw) {
    const action = raw.toLowerCase().trim();
    if (action === "list")
        return "list";
    if (action === "get")
        return "get";
    if (action === "search")
        return "search";
    if (action === "meta")
        return "meta";
    if (action === "discover" || action === "feed" || action === "rss")
        return "discover";
    if (action === "transcript" || action === "captions" || action === "subtitles")
        return "transcript";
    if (action === "transcripts" || action === "list_transcripts")
        return "transcripts";
    return null;
}
/**
 * Read-only access to public JEXXXUS | TV videos on tv.jexxx.us — titles,
 * descriptions, spoken transcripts, canonical watch URLs, and AEO discovery endpoints.
 * Does not expose stream/embed URLs, Supabase, or internal operator documentation.
 */
export const tvTool = {
    name: "tv_query",
    description: "Query public JEXXXUS | TV videos and spoken transcripts on tv.jexxx.us (official videos.json, /api/v1/transcript, or public llms-full/RSS only). " +
        "Use for watch recommendations, spoken dialogue/transcripts, and anything on TV — channels/series/tags like 'Forgive Me Father', " +
        "'Mormon Girlz', 'Deviante', category names (Nuns, Pastor/Priest), or video titles. " +
        "action=list — titles+watch URLs (default limit 10; includes RSS/sitemap links in footer). " +
        "action=search — find by title, channel, tag, category, or description. " +
        "action=get — full video description (requires slug). " +
        "action=meta — canonical URL + SEO (requires slug). " +
        "action=transcript — fetch full spoken WebVTT/plain-text transcript for a video (requires slug or query). " +
        "action=transcripts — list all JEXXXUS | TV videos that currently have transcripts available. " +
        "action=discover — feed/sitemap/llms endpoints only (skip if list already answered). " +
        "Never call discover and list for the same user question.",
    parameters: {
        type: "object",
        properties: {
            action: {
                type: "string",
                enum: ["list", "get", "search", "meta", "discover", "transcript", "transcripts"],
                description: "Which TV lookup to perform",
            },
            slug: {
                type: "string",
                description: "Video slug from list/search (required for get/meta/transcript)",
            },
            query: {
                type: "string",
                description: "Search text (search), category name, or title/slug alias for get/meta/transcript",
            },
            limit: {
                type: "number",
                description: "Max results for list/search/transcripts (default 10, max 25)",
            },
        },
        required: ["action"],
    },
    requiresConfirmation: false,
    async execute(args) {
        const action = resolveTvAction(String(args.action ?? ""));
        const slug = typeof args.slug === "string" ? args.slug.trim() : "";
        const query = typeof args.query === "string" ? args.query.trim() : "";
        const limit = typeof args.limit === "number"
            ? Math.min(Math.max(1, args.limit), 25)
            : 10;
        if (!action) {
            return `Error: unknown action "${String(args.action)}". Use list, get, search, meta, or discover.`;
        }
        const allVideos = await listTvVideos();
        const sourceInfo = getTvContentSourceInfo();
        const endpoints = getTvPublicEndpoints();
        const categories = listTvCategories(allVideos);
        switch (action) {
            case "discover": {
                return formatTvDiscover(endpoints, allVideos.length, allVideos.slice(0, 5), categories, sourceInfo);
            }
            case "list": {
                // No query = a bare "recommend me some videos" ask, not a lookup
                // for something specific — run the same DevotionRank shuffle the
                // live site's homepage feed uses instead of always returning
                // whatever sorts first in the source catalog (previously a static
                // `allVideos.slice(0, limit)`, which meant every "recommend" turn
                // surfaced the identical top-of-catalog videos).
                const filtered = query
                    ? searchTvVideos(allVideos, query, limit)
                    : recommendTvVideos(allVideos, limit);
                const body = formatTvVideoList(filtered, allVideos.length, sourceInfo);
                return `${body}\n\nPublic discovery:\nRSS: ${endpoints.feed}\nVideo sitemap: ${endpoints.sitemapVideo}\nllms-full.txt: ${endpoints.llmsFull}`;
            }
            case "search": {
                if (!query)
                    return "Error: 'query' is required for search.";
                const hits = searchTvVideos(allVideos, query, limit);
                return formatTvVideoList(hits, allVideos.length, sourceInfo);
            }
            case "meta": {
                const key = slug || query;
                if (!key) {
                    return ("Error: 'slug' or 'query' is required for meta. " +
                        "Run action=list or action=search first, then pass the video slug.");
                }
                const meta = await getTvVideoMeta(key);
                if (!meta)
                    return `No JEXXXUS | TV video found matching "${key}".`;
                return formatTvVideoMeta(meta, endpoints);
            }
            case "get": {
                const key = slug || query;
                if (!key) {
                    return ("Error: 'slug' or 'query' is required for get. " +
                        "Run action=list or action=search first, then pass the video slug.");
                }
                const video = await getTvVideo(key);
                if (!video)
                    return `No JEXXXUS | TV video found matching "${key}".`;
                return formatTvVideoFull(video);
            }
            case "transcript": {
                const key = slug || query;
                if (!key) {
                    return ("Error: 'slug' or 'query' is required for transcript. " +
                        "Run action=search or action=transcripts first, then pass the video slug.");
                }
                const tr = await getTvTranscript(key);
                if (!tr) {
                    return `No transcript is available yet for "${key}" on JEXXXUS | TV. Run action=transcripts to see videos with transcripts.`;
                }
                const maxChars = 12000;
                const body = tr.plainText.length > maxChars
                    ? `${tr.plainText.slice(0, maxChars)}\n\n...(truncated — full VTT at ${tr.vttUrl})`
                    : tr.plainText;
                return [
                    `# Transcript: ${tr.title}`,
                    `Watch: ${tr.watchUrl}`,
                    `WebVTT: ${tr.vttUrl}`,
                    `SRT: ${tr.srtUrl}`,
                    `API: ${tr.apiUrl}`,
                    `Cues: ${tr.cueCount} | Source: ${tr.source}`,
                    "",
                    body,
                ].join("\n");
            }
            case "transcripts": {
                const items = await listTvTranscripts();
                if (items.length === 0) {
                    return "No JEXXXUS | TV video transcripts are published yet.";
                }
                const shown = items.slice(0, limit);
                const lines = shown.map((item, i) => `${i + 1}. ${item.title}${item.channel ? ` (${item.channel})` : ""}\n   Watch: ${item.watchUrl}\n   VTT: ${item.vttUrl}\n   SRT: ${item.srtUrl}`);
                return `JEXXXUS | TV transcripts (${items.length} available, showing ${shown.length}):\n\n${lines.join("\n\n")}`;
            }
            default:
                return `Error: unsupported action "${action}".`;
        }
    },
};
//# sourceMappingURL=tv-tools.js.map