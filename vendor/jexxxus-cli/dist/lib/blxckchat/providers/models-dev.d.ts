interface ModelsDevCache {
    fetchedAt: number;
    byProvider: Record<string, string[]>;
}
/**
 * Fetch the official open-source models.dev LLM database (same source OpenCode uses)
 * and cache the newest models per provider locally for 24 hours.
 */
export declare function refreshModelsDevCatalog(force?: boolean): Promise<ModelsDevCache | null>;
/**
 * Get the latest models.dev model list for a JEXXXUS provider ID.
 * Uses local cache when fresh; refreshes automatically when stale.
 */
export declare function getModelsDevForProvider(providerId: string): Promise<string[]>;
/** Synchronous cache lookup (never blocks) + kicks off silent background refresh if stale. */
export declare function getCachedModelsDevForProvider(providerId: string): string[];
export {};
//# sourceMappingURL=models-dev.d.ts.map