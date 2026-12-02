import type { MessageStore } from "./message-store.js";
export type TuiStoryName = "hero" | "rich-markdown" | "streaming-tools" | "error-quota" | "long-transcript";
/**
 * Built-in TUI Story Mode (inspired by OpenCode's OPENCODE_STORY).
 * Populates a MessageStore with deterministic fixtures for visual & automated QA
 * without spending LLM credits.
 */
export declare function applyTuiStory(store: MessageStore, story: TuiStoryName): void;
//# sourceMappingURL=story-mode.d.ts.map