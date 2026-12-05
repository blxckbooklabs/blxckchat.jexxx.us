export type SidebarExpandedState = {
  divinityFolders: string[];
  projectIds: string[];
};

/** On load/refresh: Biblical + Male/Female open; Agents always start collapsed. */
export const DEFAULT_DIVINITY_FOLDERS = [
  "Biblical",
  "Biblical/Male",
  "Biblical/Female",
] as const;

/** Agents (+ subfolders) never restore expanded across a full page refresh. */
export function stripAgentsDivinityFolders(keys: string[]): string[] {
  return keys.filter((k) => k !== "Agents" && !k.startsWith("Agents/"));
}

/** Ensure Biblical nest is expanded after hydrate (Male/Female visible). */
export function withBiblicalFoldersExpanded(keys: string[]): string[] {
  const next = new Set(stripAgentsDivinityFolders(keys));
  for (const k of DEFAULT_DIVINITY_FOLDERS) next.add(k);
  return [...next];
}

export function sidebarExpandedStorageKey(userId: string): string {
  return `blxckchat-sidebar-expanded-${userId}`;
}

export function loadSidebarExpanded(
  userId: string | null | undefined,
): SidebarExpandedState | null {
  if (!userId || typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(sidebarExpandedStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SidebarExpandedState>;
    return {
      divinityFolders: Array.isArray(parsed.divinityFolders)
        ? parsed.divinityFolders.filter((k) => typeof k === "string")
        : [],
      projectIds: Array.isArray(parsed.projectIds)
        ? parsed.projectIds.filter((k) => typeof k === "string")
        : [],
    };
  } catch {
    return null;
  }
}

export function saveSidebarExpanded(
  userId: string,
  state: SidebarExpandedState,
): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(sidebarExpandedStorageKey(userId), JSON.stringify(state));
}