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
export interface PendingUpdateRecord {
    version: string;
    detectedAt: number;
}
export declare function recordPendingUpdate(version: string): void;
export declare function getPendingUpdate(): PendingUpdateRecord | null;
export declare function clearPendingUpdate(): void;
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
/**
 * If a previous session detected a newer version, auto-update seamlessly on
 * startup (opt-out: JEXXXUS_NO_AUTO_UPDATE=1) and re-exec the new binary in-place.
 */
export declare function maybeAutoUpdateOnStartup(argv: string[]): Promise<boolean>;
/** Run self-update and immediately relaunch jexxxus in-place (--resume). */
export declare function updateAndRestartInPlace(resume?: boolean): Promise<never>;
//# sourceMappingURL=updater.d.ts.map