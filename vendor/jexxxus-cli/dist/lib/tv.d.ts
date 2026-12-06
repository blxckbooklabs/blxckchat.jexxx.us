/**
 * Read-only access to **public** JEXXXUS | TV videos — synced live with
 * JEXXXUS | API (`GET /api/v1/tv/videos` backed by Supabase `api.videos`)
 * with automatic fallback to tv.jexxx.us live edge `llms-full.txt` / RSS.
 * Never reads internal Obsidian TV docs or raw stream/embed URLs.
 */
export declare const TV_DEFAULT_BASE_URL = "https://tv.jexxx.us";
export interface TvPublicEndpoints {
    site: string;
    feed: string;
    sitemap: string;
    sitemapVideo: string;
    robots: string;
    llms: string;
    llmsFull: string;
    playlists: string;
    subscription: string;
}
export interface TvVideoInteractions {
    likes: number;
    saves: number;
    shares: number;
}
export interface TvVideoMeta {
    slug: string;
    title: string;
    description: string;
    url: string;
    duration?: string;
    uploadDate?: string;
    channel?: string;
    categories: string[];
    tags: string[];
    thumbnail?: string;
    source: "api" | "local" | "llms-full" | "llms" | "rss";
    /**
     * Live ranking signals for the DevotionRank v2 shuffle (see tv-algorithm.ts).
     * Populated from live `GET /api/v1/tv/videos` (Supabase `api.videos`) so
     * BLXCKCHAT, BLXCKCHAT Mini, and JEXXXUS | CLI stay algorithmically in-sync.
     */
    id?: string;
    views?: number;
    interactions?: TvVideoInteractions;
    rankingScore?: number;
    trendingScore?: number;
}
export interface TvVideo extends TvVideoMeta {
    body: string;
}
export type TvContentSource = "live-api" | "tv-repo" | "tv-llms-full" | "public-llms-full" | "public-llms" | "public-rss";
export interface TvContentSourceInfo {
    source: TvContentSource;
    detail: string;
}
export declare function getTvPublicBaseUrl(): string;
export declare function getTvPublicEndpoints(baseUrl?: string): TvPublicEndpoints;
export declare function slugifyTv(text: string): string;
/** Parse public llms-full.txt (prebuild artifact on tv.jexxx.us). */
export declare function parseTvLlmsFullText(text: string, baseUrl?: string, source?: TvVideoMeta["source"]): TvVideo[];
/** Parse compact llms.txt (edge or static prebuild). */
export declare function parseTvLlmsText(text: string, baseUrl?: string): TvVideo[];
/** Parse public TV RSS feed (latest videos). */
export declare function parseTvRssFeed(xml: string, baseUrl?: string): TvVideo[];
export declare function getTvContentSourceInfo(): TvContentSourceInfo;
/** Load all public TV videos (local catalog when available, else public llms/RSS). */
export declare function listTvVideos(): Promise<TvVideoMeta[]>;
export declare function searchTvVideos(videos: TvVideoMeta[], query: string, limit?: number): TvVideoMeta[];
export declare function getTvVideo(slugOrQuery: string): Promise<TvVideo | null>;
export declare function getTvVideoMeta(slugOrQuery: string): Promise<TvVideoMeta | null>;
/** List distinct categories across the catalog. */
export declare function listTvCategories(videos: TvVideoMeta[]): string[];
export interface TvTranscriptResult {
    slug: string;
    title: string;
    channel: string;
    watchUrl: string;
    vttUrl: string;
    srtUrl: string;
    apiUrl: string;
    cueCount: number;
    plainText: string;
    source: "remote-api" | "remote-vtt" | "local-vtt";
}
export interface TvTranscriptIndexItem {
    slug: string;
    title: string;
    channel: string;
    watchUrl: string;
    vttUrl: string;
    srtUrl: string;
    apiUrl: string;
}
/**
 * Fetch the public transcript for a JEXXXUS | TV video (host-locked to tv.jexxx.us).
 * Prefers live `/api/v1/transcript?slug=...` → `/transcripts/{slug}.vtt`, with local fallback.
 */
export declare function getTvTranscript(slugOrQuery: string, baseUrl?: string): Promise<TvTranscriptResult | null>;
/** List all JEXXXUS | TV videos that currently have public transcripts available. */
export declare function listTvTranscripts(baseUrl?: string): Promise<TvTranscriptIndexItem[]>;
/** Reset remote cache — for tests only. */
export declare function resetTvRemoteCacheForTests(): void;
//# sourceMappingURL=tv.d.ts.map