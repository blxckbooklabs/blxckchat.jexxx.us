import { renderJexxxusHeroPlain } from "../components/jexxxus-hero.js";
/**
 * Built-in TUI Story Mode (inspired by OpenCode's OPENCODE_STORY).
 * Populates a MessageStore with deterministic fixtures for visual & automated QA
 * without spending LLM credits.
 */
export function applyTuiStory(store, story) {
    store.clearChat();
    store.setSubtitle("xai/grok-4 · story-mode");
    switch (story) {
        case "hero": {
            store.showHero(renderJexxxusHeroPlain(80, {
                providerLabel: "xai/grok-4",
                authLabel: "dylan@jexxx.us",
                toolCount: 18,
            }));
            return;
        }
        case "rich-markdown": {
            store.appendUser("Summarize the live TV sync architecture with a code snippet and table.");
            const idx = store.appendAssistantStart();
            const md = [
                "# Live TV Sync Architecture",
                "",
                "All **603+ approved videos** stream live from `api.jexxx.us/api/v1/tv/videos` with *DevotionRank v2* signals.",
                "",
                "## Key Surfaces",
                "- **JEXXXUS | API**: 60s TTL cache + `POST /api/v1/tv/revalidate`",
                "- **BLXCKCHAT & Mini**: Unified `AsyncLocalStorage` session isolation",
                "- **JEXXXUS | CLI**: Live-first fetch with graceful RSS fallback",
                "",
                "```ts",
                "// Live DevotionRank v2 fetch",
                'const res = await fetch("https://api.jexxx.us/api/v1/tv/videos");',
                "const { total, videos } = await res.json();",
                "```",
                "",
                "| Surface | Latency | Cache |",
                "| --- | --- | --- |",
                "| API | 60s | Instant via webhook |",
                "| CLI | 120s | In-memory |",
                "",
                "> Your life, your vault; your memories, secured; your data, private.",
            ].join("\n");
            store.finalizeAssistant(idx, md, [
                {
                    id: "story-think-1",
                    content: "Checking live API schema and verifying DevotionRank v2 fields.",
                    collapsed: true,
                },
            ]);
            return;
        }
        case "streaming-tools": {
            store.appendUser("Show me top trending JEXXXUS | TV rituals.");
            store.appendTools([
                {
                    id: "tool-1",
                    toolName: "tv_query",
                    result: "JEXXXUS | TV videos (3 shown):\n1. Midnight Altar\n   https://tv.jexxx.us/video/midnight-altar",
                    status: "success",
                    timestamp: new Date(),
                },
            ]);
            const idx = store.appendAssistantStart();
            store.updateAssistantStream(idx, "Streaming top trending rituals from **tv.jexxx.us**...", "Streaming top trending rituals from **tv.jexxx.us**...", "Ranking by live views and saves...");
            return;
        }
        case "error-quota": {
            store.appendUser("Are you connected to my account?");
            store.appendError("xAI billing/quota limit reached (HTTP 403). Top up credits or run /provider to switch models.");
            return;
        }
        case "long-transcript": {
            for (let i = 1; i <= 18; i++) {
                store.appendUser(`Question #${i}: Tell me about verse ${i} and how soft-wrapping behaves on narrow viewports with long URLs like https://tv.jexxx.us/video/very-long-slug-for-wrapping-verification-${i}.`);
                const idx = store.appendAssistantStart();
                store.finalizeAssistant(idx, `### Response ${i}\nThis is a multi-sentence response designed to verify **width-aware soft wrapping** and pixel-accurate scroll clamping across \`60x18\`, \`80x24\`, \`120x40\`, and \`200x50\` terminal sizes.`, []);
            }
            return;
        }
    }
}
//# sourceMappingURL=story-mode.js.map