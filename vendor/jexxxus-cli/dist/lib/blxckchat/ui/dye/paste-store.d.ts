/**
 * Atomic large-paste collapse & expansion (Pi Agent / OpenCode pattern).
 * Large multi-line or long clipboard pastes collapse into indivisible
 * `[paste #1 · +N lines]` chips in the input editor, delete cleanly with a
 * single Backspace, and expand faithfully on submit.
 */
export declare const PASTE_MARKER_REGEX: RegExp;
export declare class PasteRegistry {
    private nextId;
    private entries;
    shouldCollapse(text: string): boolean;
    register(text: string): string;
    expand(text: string): string;
    clear(): void;
}
/**
 * If `cursorPos` sits immediately after a `[paste #N · ...]` marker,
 * returns the start index of that marker so Backspace deletes it atomically.
 */
export declare function findAtomicPasteStartBefore(text: string, cursorPos: number): number | null;
//# sourceMappingURL=paste-store.d.ts.map