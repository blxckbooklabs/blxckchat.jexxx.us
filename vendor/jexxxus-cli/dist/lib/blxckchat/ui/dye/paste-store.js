/**
 * Atomic large-paste collapse & expansion (Pi Agent / OpenCode pattern).
 * Large multi-line or long clipboard pastes collapse into indivisible
 * `[paste #1 · +N lines]` chips in the input editor, delete cleanly with a
 * single Backspace, and expand faithfully on submit.
 */
export const PASTE_MARKER_REGEX = /\[paste #(\d+) · (\+\d+ lines|\d+ chars)\]/g;
export class PasteRegistry {
    nextId = 1;
    entries = new Map();
    shouldCollapse(text) {
        const normalized = text.replace(/\r\n/g, "\n");
        const lineCount = normalized.split("\n").length;
        return lineCount >= 3 || normalized.length >= 240;
    }
    register(text) {
        const normalized = text.replace(/\r\n/g, "\n");
        const id = this.nextId++;
        this.entries.set(id, normalized);
        const lines = normalized.split("\n").length;
        const summary = lines >= 3 ? `+${lines} lines` : `${normalized.length} chars`;
        return `[paste #${id} · ${summary}]`;
    }
    expand(text) {
        return text.replace(PASTE_MARKER_REGEX, (full, rawId) => {
            const id = Number(rawId);
            return this.entries.get(id) ?? full;
        });
    }
    clear() {
        this.entries.clear();
        this.nextId = 1;
    }
}
/**
 * If `cursorPos` sits immediately after a `[paste #N · ...]` marker,
 * returns the start index of that marker so Backspace deletes it atomically.
 */
export function findAtomicPasteStartBefore(text, cursorPos) {
    const before = text.slice(0, cursorPos);
    const match = before.match(/\[paste #\d+ · (?:\+\d+ lines|\d+ chars)\]$/);
    if (!match || match.index === undefined)
        return null;
    return match.index;
}
//# sourceMappingURL=paste-store.js.map