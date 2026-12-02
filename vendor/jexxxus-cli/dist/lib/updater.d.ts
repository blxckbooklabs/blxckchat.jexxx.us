export type InstallMethod = "git-clone" | "homebrew" | "npm-global";
export interface UpdateCheckResult {
    currentVersion: string;
    latestVersion: string | null;
    updateAvailable: boolean;
    releaseUrl: string;
    installMethod: InstallMethod;
    checkedAt: number;
}
export declare function getCurrentVersion(): string;
export declare function detectInstallMethod(): InstallMethod;
export declare function isNewerVersion(latest: string, current: string): boolean;
export declare function clearUpdateCache(): void;
export declare function checkForUpdate(options?: {
    force?: boolean;
}): Promise<UpdateCheckResult>;
/**
 * Zero-latency startup check: prints a crisp update toast immediately if a newer
 * version is already cached, and triggers a silent background refresh if stale.
 */
export declare function notifyAndRefreshUpdateInBackground(): void;
export declare function runSelfUpdate(options?: {
    checkOnly?: boolean;
    force?: boolean;
}): Promise<void>;
//# sourceMappingURL=updater.d.ts.map