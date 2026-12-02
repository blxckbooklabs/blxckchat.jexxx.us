import type { SlashSuggestion } from "../slash/autocomplete.js";
import type { DyeActionCallbacks, PickerItemDef } from "./dye-types.js";
export interface KingdomMention {
    handle: string;
    description: string;
}
export declare const KINGDOM_MENTIONS: readonly KingdomMention[];
/**
 * Match trailing `@token` at the end of the input buffer into SlashPopup-compatible suggestions.
 */
export declare function getAtMentionSuggestions(inputValue: string): SlashSuggestion[];
/** Replace trailing `@token` in `inputValue` with the chosen `@mention ` handle. */
export declare function applyAtMentionCompletion(inputValue: string, handle: string): string;
export interface CommandPaletteAction {
    id: string;
    item: PickerItemDef;
    run: () => void;
}
/**
 * Unified Ctrl+K Command Palette (OpenCode CommandPaletteDialog pattern).
 * Merges provider/model/divinity pickers, tool/thinking toggles, search, and session actions.
 */
export declare function buildCommandPaletteActions(callbacks: DyeActionCallbacks, toggleTools: () => void): CommandPaletteAction[];
//# sourceMappingURL=command-palette.d.ts.map