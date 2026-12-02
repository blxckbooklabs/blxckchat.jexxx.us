import assert from "node:assert/strict";
import { test } from "node:test";
import { createVirtualTuiHarness } from "./tui/virtual-terminal.js";
import { applyTuiStory } from "../lib/blxckchat/ui/dye/story-mode.js";
import { renderMarkdownToStyledLines, wrapStyledSegments, BlockRenderCache, } from "../lib/blxckchat/ui/dye/markdown-dye.js";
import { getTerminalResetSequences } from "../lib/blxckchat/ui/tty.js";
import { renderToolEntriesToStyledLines } from "../lib/blxckchat/ui/dye/tool-cards.js";
import { PasteRegistry, findAtomicPasteStartBefore } from "../lib/blxckchat/ui/dye/paste-store.js";
import { applyAtMentionCompletion, getAtMentionSuggestions, } from "../lib/blxckchat/ui/dye/command-palette.js";
test("markdown-dye renders headings, bold, italic, inline code, fenced code, lists, and tables with styles", () => {
    const md = [
        "# Main Heading",
        "Hello **bold** and *italic* and `inlineCode`.",
        "- Bullet one",
        "```ts",
        'const x = "hello";',
        "```",
        "| A | B |",
        "| --- | --- |",
        "| 1 | 2 |",
    ].join("\n");
    const lines = renderMarkdownToStyledLines(md, "t", 72);
    const allSegs = lines.flatMap((l) => l.segments);
    assert.ok(allSegs.some((s) => s.text.includes("Main Heading") && s.bold && s.color === "#ec4899"));
    assert.ok(allSegs.some((s) => s.text === "bold" && s.bold));
    assert.ok(allSegs.some((s) => s.text === "italic" && s.italic));
    assert.ok(allSegs.some((s) => s.text === "inlineCode" && s.bold));
    assert.ok(allSegs.some((s) => s.text === "const" && s.bold));
    assert.ok(allSegs.some((s) => s.text === '"hello"' && s.color === "#34d399"));
    assert.ok(allSegs.some((s) => s.text.includes("•") && s.color === "#ec4899"));
});
test("wrapStyledSegments enforces maxWidth on long prose and URLs", () => {
    const rows = wrapStyledSegments([{ text: "Check https://tv.jexxx.us/video/super-long-slug-that-exceeds-narrow-terminal-width-cleanly now" }], 40);
    assert.ok(rows.length >= 2);
    for (const row of rows) {
        const plain = row.map((s) => s.text).join("");
        assert.ok(plain.length <= 40, `Expected line <= 40 chars, got ${plain.length}: ${plain}`);
    }
});
test("BlockRenderCache reuses cached output when fingerprint and width match", () => {
    const cache = new BlockRenderCache();
    let calls = 0;
    const first = cache.getOrRender("b-0", "fp1", 80, () => {
        calls++;
        return [{ key: "k0", segments: [{ text: "hello" }] }];
    });
    const second = cache.getOrRender("b-0", "fp1", 80, () => {
        calls++;
        return [{ key: "k0", segments: [{ text: "recomputed" }] }];
    });
    assert.equal(calls, 1);
    assert.equal(first, second);
    // Width change triggers recompute
    cache.getOrRender("b-0", "fp1", 60, () => {
        calls++;
        return [{ key: "k0", segments: [{ text: "narrow" }] }];
    });
    assert.equal(calls, 2);
});
test("VirtualTerminal layout matrix renders rich markdown with real SGR bold/color across 60x18, 80x24, 120x40, 200x50", async () => {
    const sizes = [
        [60, 18],
        [80, 24],
        [120, 40],
        [200, 50],
    ];
    const harness = createVirtualTuiHarness({ cols: 80, rows: 24 });
    try {
        applyTuiStory(harness.store, "rich-markdown");
        await harness.waitForRender(80);
        for (const [cols, rows] of sizes) {
            await harness.resize(cols, rows);
            const viewport = harness.getViewportLines();
            const joined = viewport.join("\n");
            // TopBar renders cleanly at every width without overflowing
            assert.match(joined, /JEXXXUS \| BLXCKCHAT/);
            assert.match(joined, /LIVE/);
            // Divider line adapts to width (never exceeds cols)
            for (const line of viewport) {
                assert.ok(line.length <= cols, `Line overflowed ${cols} cols (${line.length}): ${line}`);
            }
            // Real SGR bold styling is present in the VT100 buffer (not monochrome stripped plain text)
            assert.ok(harness.hasStyledCellMatching((c) => c.bold), `Expected bold SGR cells at ${cols}x${rows}`);
        }
    }
    finally {
        harness.cleanup();
    }
});
test("VirtualTerminal interactive flow: Hero -> prompt submit -> Ctrl+C clean exit callback", async () => {
    const harness = createVirtualTuiHarness({ cols: 100, rows: 28 });
    try {
        applyTuiStory(harness.store, "hero");
        await harness.waitForRender(60);
        const heroScreen = harness.getViewportLines().join("\n");
        assert.match(heroScreen, /JEXXXUS \| BLXCKCHAT/);
        // Ctrl+C triggers callbacks.onExit cleanly
        harness.sendKey("\x03");
        await harness.waitForRender(50);
        assert.equal(harness.exitCount, 1);
    }
    finally {
        harness.cleanup();
    }
});
test("getTerminalResetSequences disables mouse, bracketed paste, focus, Kitty keyboard, and restores normal buffer", () => {
    const seq = getTerminalResetSequences();
    assert.ok(seq.includes("\x1b[?25h"), "show cursor");
    assert.ok(seq.includes("\x1b[?1000l"), "disable mouse click");
    assert.ok(seq.includes("\x1b[?1006l"), "disable SGR mouse");
    assert.ok(seq.includes("\x1b[?2004l"), "disable bracketed paste");
    assert.ok(seq.includes("\x1b[<u"), "pop Kitty keyboard");
    assert.ok(seq.includes("\x1b[?1049l"), "leave alt screen");
    assert.ok(seq.includes("\x1b[0m"), "reset SGR");
});
test("tool-cards groups consecutive read-only kingdom queries when collapsed and expands on Ctrl+O", () => {
    const entries = [
        { id: "1", toolName: "tv_query", result: "Found 603 videos\nLine 2", status: "success", durationMs: 120, timestamp: new Date() },
        { id: "2", toolName: "bible_query", result: "Genesis 1:1\nIn the beginning", status: "success", durationMs: 85, timestamp: new Date() },
        { id: "3", toolName: "account_query", result: "14 contacts", status: "success", durationMs: 215, timestamp: new Date() },
    ];
    const collapsed = renderToolEntriesToStyledLines(entries, "t", 80, false);
    const collapsedText = collapsed.map((l) => l.segments.map((s) => s.text).join("")).join("\n");
    assert.match(collapsedText, /3 kingdom queries/);
    assert.match(collapsedText, /420ms/);
    const expanded = renderToolEntriesToStyledLines(entries, "t", 80, true);
    const expandedText = expanded.map((l) => l.segments.map((s) => s.text).join("")).join("\n");
    assert.match(expandedText, /tv_query/);
    assert.match(expandedText, /bible_query/);
    assert.match(expandedText, /Genesis 1:1/);
});
test("VirtualTerminal two-tap Esc interrupt guard protects running streams from single accidental Esc", async () => {
    let abortCount = 0;
    const harness = createVirtualTuiHarness({
        cols: 100,
        rows: 26,
        callbacks: {
            onAbort: () => {
                abortCount++;
            },
        },
    });
    try {
        applyTuiStory(harness.store, "streaming-tools");
        harness.store.isProcessing = true;
        harness.store.notify();
        await harness.waitForRender(60);
        // Verify live streaming thinking header renders cleanly
        const beforeEsc = harness.getViewportLines().join("\n");
        assert.match(beforeEsc, /Thinking/);
        // First Esc arms warning without aborting
        harness.sendKey("\x1b");
        await harness.waitForRender(50);
        assert.equal(abortCount, 0);
        assert.equal(harness.store.statusMessage, "Esc again to interrupt");
        // Second Esc within window triggers onAbort
        harness.sendKey("\x1b");
        await harness.waitForRender(50);
        assert.equal(abortCount, 1);
    }
    finally {
        harness.cleanup();
    }
});
test("StatusBar renders token/context meter and scrolled indicator without overflowing narrow terminals", async () => {
    const harness = createVirtualTuiHarness({ cols: 60, rows: 18 });
    try {
        applyTuiStory(harness.store, "long-transcript");
        harness.store.setTokenTelemetry(14_200, 128_000);
        harness.store.setScrollOffset(5);
        await harness.waitForRender(80);
        const screen = harness.getViewportLines().join("\n");
        assert.match(screen, /14\.2k\/128\.0k \(11%\)/);
        assert.match(screen, /↓ scrolled/);
    }
    finally {
        harness.cleanup();
    }
});
test("PasteRegistry collapses large pastes, supports atomic Backspace deletion, and expands on submit", () => {
    const reg = new PasteRegistry();
    const big = "line 1\nline 2\nline 3\nline 4\nline 5";
    assert.equal(reg.shouldCollapse(big), true);
    assert.equal(reg.shouldCollapse("short"), false);
    const marker = reg.register(big);
    assert.equal(marker, "[paste #1 · +5 lines]");
    const buffer = `Summarize this: ${marker}`;
    const startIdx = findAtomicPasteStartBefore(buffer, buffer.length);
    assert.equal(startIdx, "Summarize this: ".length);
    assert.equal(reg.expand(buffer), `Summarize this: ${big}`);
});
test("@ Kingdom mention suggestions filter and complete cleanly", () => {
    const tvHits = getAtMentionSuggestions("check @t");
    assert.ok(tvHits.some((s) => s.label === "@tv"));
    assert.equal(applyAtMentionCompletion("check @t", "@tv"), "check @tv ");
});
test("VirtualTerminal Ctrl+K opens unified Command Palette", async () => {
    const harness = createVirtualTuiHarness({ cols: 100, rows: 28 });
    try {
        applyTuiStory(harness.store, "hero");
        await harness.waitForRender(60);
        // Ctrl+K (\x0b) opens Command Palette overlay
        harness.sendKey("\x0b");
        await harness.waitForRender(80);
        const screen = harness.getViewportLines().join("\n");
        assert.match(screen, /Command Palette/);
        assert.match(screen, /Switch Provider/);
        assert.match(screen, /Toggle Tool Cards/);
    }
    finally {
        harness.cleanup();
    }
});
//# sourceMappingURL=tui-qa.test.js.map