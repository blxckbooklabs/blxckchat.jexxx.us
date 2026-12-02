import { wrapStyledSegments } from "./markdown-dye.js";
const PINK = "#ec4899";
const EMERALD = "#34d399";
const ERROR = "#f87171";
const TEXT = "#f5f5f5";
const TEXT_MUTED = "#a3a3a3";
const READ_ONLY_KINGDOM_TOOLS = new Set([
    "tv_query",
    "bible_query",
    "veil_query",
    "music_query",
    "law_query",
    "docs_query",
    "account_query",
    "list_contacts",
    "search_contacts",
    "get_contact",
    "read_local_file",
]);
function formatDuration(ms) {
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0)
        return "";
    if (ms < 1000)
        return `${Math.round(ms)}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
}
function statusBadge(status) {
    switch (status) {
        case "pending":
            return { icon: "◐", color: PINK, label: "running" };
        case "error":
            return { icon: "✗", color: ERROR, label: "failed" };
        default:
            return { icon: "✓", color: EMERALD, label: "done" };
    }
}
/**
 * Render tool execution entries as OpenCode/Pi-grade cards:
 * - Consecutive settled read-only kingdom queries collapse into a single summary row
 *   when `expanded === false` (OpenCode group-view.tsx pattern).
 * - Individual cards show semantic status badge (◐/✓/✗), duration, and wrapped preview
 *   (up to 10 lines when expanded via Ctrl+O, 1 clean line when collapsed).
 */
export function renderToolEntriesToStyledLines(entries, keyPrefix, contentWidth, expanded) {
    if (entries.length === 0)
        return [];
    const width = Math.max(24, contentWidth);
    const out = [];
    const allReadOnlySettled = entries.length >= 2 &&
        entries.every((e) => READ_ONLY_KINGDOM_TOOLS.has(e.toolName) && e.status === "success");
    if (allReadOnlySettled && !expanded) {
        const uniqueNames = [...new Set(entries.map((e) => e.toolName))];
        const totalMs = entries.reduce((sum, e) => sum + (e.durationMs ?? 0), 0);
        const durTag = totalMs > 0 ? ` · ${formatDuration(totalMs)}` : "";
        const summaryText = `${entries.length} kingdom queries (${uniqueNames.join(", ")})${durTag}`;
        const wrapped = wrapStyledSegments([
            { text: "  ▸ ", color: EMERALD, bold: true },
            { text: summaryText, color: TEXT_MUTED },
            { text: "  [Ctrl+O]", color: "gray", dim: true },
        ], width, { text: "    ", color: "gray", dim: true });
        wrapped.forEach((row, idx) => {
            out.push({ key: `${keyPrefix}-grp-${idx}`, segments: row });
        });
        return out;
    }
    for (let i = 0; i < entries.length; i++) {
        const te = entries[i];
        const badge = statusBadge(te.status);
        const dur = formatDuration(te.durationMs);
        const headerSegs = [
            { text: `  ${badge.icon} `, color: badge.color, bold: true },
            { text: te.toolName, color: TEXT, bold: true },
        ];
        if (dur) {
            headerSegs.push({ text: ` · ${dur}`, color: "gray", dim: true });
        }
        if (te.status === "pending") {
            headerSegs.push({ text: " · running…", color: PINK, italic: true });
        }
        const resultLines = te.result
            .replace(/\r\n/g, "\n")
            .split("\n")
            .map((l) => l.trimEnd())
            .filter((l) => l.length > 0);
        if (!expanded) {
            const firstLine = resultLines[0] ?? "";
            const maxPreview = Math.max(16, width - te.toolName.length - 18);
            if (firstLine && te.status !== "pending") {
                const truncated = firstLine.length > maxPreview
                    ? `${firstLine.slice(0, Math.max(8, maxPreview - 1))}…`
                    : firstLine;
                headerSegs.push({ text: ` — ${truncated}`, color: TEXT_MUTED, dim: true });
            }
            const wrapped = wrapStyledSegments(headerSegs, width, { text: "    ", color: "gray" });
            wrapped.forEach((row, ri) => {
                out.push({ key: `${keyPrefix}-${i}-h-${ri}`, segments: row });
            });
        }
        else {
            out.push({ key: `${keyPrefix}-${i}-h`, segments: headerSegs });
            const previewLines = resultLines.slice(0, 10);
            const prefix = { text: "    │ ", color: "gray", dim: true };
            let li = 0;
            for (const rl of previewLines) {
                for (const row of wrapStyledSegments([prefix, { text: rl, color: te.status === "error" ? ERROR : TEXT_MUTED }], width, prefix)) {
                    out.push({ key: `${keyPrefix}-${i}-b-${li++}`, segments: row });
                }
            }
            if (resultLines.length > 10) {
                out.push({
                    key: `${keyPrefix}-${i}-more`,
                    segments: [
                        {
                            text: `    ╰ +${resultLines.length - 10} more lines`,
                            color: "gray",
                            dim: true,
                            italic: true,
                        },
                    ],
                    dim: true,
                });
            }
        }
    }
    return out;
}
//# sourceMappingURL=tool-cards.js.map