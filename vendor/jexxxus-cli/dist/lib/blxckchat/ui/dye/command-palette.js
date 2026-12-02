export const KINGDOM_MENTIONS = [
    { handle: "@tv", description: "Search live JEXXXUS | TV video catalog (tv.jexxx.us)" },
    { handle: "@veil", description: "Search live VEIL written erotica articles (veil.jexxx.us)" },
    { handle: "@bible", description: "Query the 131-book Super-Canon Bible (bible.jexxx.us)" },
    { handle: "@vault", description: "Query your private BLXCKBOOK contacts, journal & playlists" },
    { handle: "@music", description: "Search Crucifly Records beats, kits & releases (music.jexxx.us)" },
    { handle: "@law", description: "Inspect JEXXXUS legal policies & terms (law.jexxx.us)" },
    { handle: "@docs", description: "Search JEXXXUS ecosystem documentation (docs.jexxx.us)" },
    { handle: "@contacts", description: "List or search your BLXCKBOOK contacts" },
];
/**
 * Match trailing `@token` at the end of the input buffer into SlashPopup-compatible suggestions.
 */
export function getAtMentionSuggestions(inputValue) {
    const match = inputValue.match(/(?:^|\s)(@[a-z]*)$/i);
    if (!match?.[1])
        return [];
    const prefix = match[1].toLowerCase();
    return KINGDOM_MENTIONS.filter((m) => m.handle.startsWith(prefix) ||
        m.description.toLowerCase().includes(prefix.slice(1))).map((m) => ({
        value: m.handle,
        label: m.handle,
        description: m.description,
    }));
}
/** Replace trailing `@token` in `inputValue` with the chosen `@mention ` handle. */
export function applyAtMentionCompletion(inputValue, handle) {
    return inputValue.replace(/(^|\s)@[a-z]*$/i, `$1${handle} `);
}
/**
 * Unified Ctrl+K Command Palette (OpenCode CommandPaletteDialog pattern).
 * Merges provider/model/divinity pickers, tool/thinking toggles, search, and session actions.
 */
export function buildCommandPaletteActions(callbacks, toggleTools) {
    return [
        {
            id: "provider",
            item: { id: "provider", label: "Switch Provider", description: "Configure or change BYOK LLM provider (/provider)" },
            run: () => callbacks.onOpenProviderPicker(),
        },
        {
            id: "model",
            item: { id: "model", label: "Switch Model", description: "Pick a live models.dev model for current provider (/model)" },
            run: () => callbacks.onOpenModelPicker(),
        },
        {
            id: "divinity",
            item: { id: "divinity", label: "Switch Divinity", description: "Choose active persona (/divinity)" },
            run: () => callbacks.onOpenDivinityPicker(),
        },
        {
            id: "auth",
            item: { id: "auth", label: "Account & Auth", description: "Check JEXXXUS session status or sign in (/auth)" },
            run: () => callbacks.onOpenAuthPicker(),
        },
        {
            id: "toggle-tools",
            item: { id: "toggle-tools", label: "Toggle Tool Cards", description: "Expand or collapse tool call outputs (Ctrl+O)" },
            run: () => toggleTools(),
        },
        {
            id: "toggle-thinking",
            item: { id: "toggle-thinking", label: "Toggle Thinking Blocks", description: "Expand or collapse reasoning blocks (Ctrl+T)" },
            run: () => callbacks.onToggleThinking(),
        },
        {
            id: "search",
            item: { id: "search", label: "Search Transcript", description: "Filter messages in this session (Ctrl+F)" },
            run: () => callbacks.onOpenSearch(),
        },
        {
            id: "export",
            item: { id: "export", label: "Export Session", description: "Save conversation transcript to markdown (Ctrl+E)" },
            run: () => void callbacks.onExportSession(),
        },
        {
            id: "new-session",
            item: { id: "new-session", label: "New Session", description: "Clear transcript and start fresh (Ctrl+N)" },
            run: () => callbacks.onNewSession(),
        },
        {
            id: "hotkeys",
            item: { id: "hotkeys", label: "Keyboard Shortcuts", description: "Open full hotkeys reference (?)" },
            run: () => callbacks.onToggleHotkeys(),
        },
    ];
}
//# sourceMappingURL=command-palette.js.map