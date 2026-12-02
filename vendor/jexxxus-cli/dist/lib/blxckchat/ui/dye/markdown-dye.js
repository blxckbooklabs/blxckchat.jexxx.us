/**
 * Native Dye/ANSI Markdown renderer with width-aware grapheme soft-wrapping
 * and incremental per-block caching (Pi Agent MarkdownSlot pattern).
 *
 * Replaces the legacy `markdownToBlessed() -> stripBlessedTags()` pipeline so
 * assistant responses render with full bold, italic, headings, inline code,
 * syntax-tinted fenced code blocks, lists, blockquotes, and accurate scroll
 * line counts at every terminal width.
 */
const PINK = "#ec4899";
const PINK_SOFT = "#f472b6";
const TEXT = "#f5f5f5";
const TEXT_MUTED = "#a3a3a3";
const CODE_FG = "#f9a8d4";
const CODE_KEYWORD = "#c084fc";
const CODE_STRING = "#34d399";
const CODE_COMMENT = "#737373";
const CODE_NUMBER = "#fbbf24";
const LINK_COLOR = "#38bdf8";
const graphemeSegmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
/** Split text into grapheme clusters (handles emojis & combining marks safely). */
export function splitGraphemes(text) {
    const out = [];
    for (const { segment } of graphemeSegmenter.segment(text)) {
        out.push(segment);
    }
    return out;
}
/**
 * Soft-wrap an array of styled segments to fit within `maxWidth` columns,
 * preserving styles across line breaks and breaking on word boundaries where possible.
 */
export function wrapStyledSegments(segments, maxWidth, continuationPrefix) {
    const width = Math.max(16, maxWidth);
    const rows = [];
    let currentRow = [];
    let currentLen = 0;
    const pushSegment = (seg) => {
        if (!seg.text)
            return;
        const prev = currentRow[currentRow.length - 1];
        if (prev &&
            prev.color === seg.color &&
            Boolean(prev.bold) === Boolean(seg.bold) &&
            Boolean(prev.italic) === Boolean(seg.italic) &&
            Boolean(prev.dim) === Boolean(seg.dim)) {
            prev.text += seg.text;
        }
        else {
            currentRow.push({ ...seg });
        }
        currentLen += splitGraphemes(seg.text).length;
    };
    const flushRow = () => {
        rows.push(currentRow.length > 0 ? currentRow : [{ text: "", color: TEXT }]);
        currentRow = [];
        currentLen = 0;
        if (continuationPrefix && continuationPrefix.text.length > 0) {
            pushSegment(continuationPrefix);
        }
    };
    for (const seg of segments) {
        // Split on whitespace while keeping whitespace tokens intact
        const tokens = seg.text.split(/(\s+)/);
        for (const token of tokens) {
            if (!token)
                continue;
            const tokenLen = splitGraphemes(token).length;
            const isSpace = /^\s+$/.test(token);
            if (currentLen + tokenLen <= width) {
                pushSegment({ ...seg, text: token });
                continue;
            }
            if (isSpace) {
                // Wrap at whitespace rather than leaving trailing spaces
                flushRow();
                continue;
            }
            if (currentLen > (continuationPrefix ? splitGraphemes(continuationPrefix.text).length : 0)) {
                flushRow();
            }
            // If the single token itself is wider than `width` (e.g. long URL), hard-wrap graphemes
            const prefixLen = continuationPrefix
                ? splitGraphemes(continuationPrefix.text).length
                : 0;
            const avail = Math.max(8, width - prefixLen);
            if (tokenLen > avail) {
                const chars = splitGraphemes(token);
                let idx = 0;
                while (idx < chars.length) {
                    const remaining = width - currentLen;
                    const take = Math.max(1, remaining);
                    pushSegment({ ...seg, text: chars.slice(idx, idx + take).join("") });
                    idx += take;
                    if (idx < chars.length)
                        flushRow();
                }
            }
            else {
                pushSegment({ ...seg, text: token });
            }
        }
    }
    if (currentRow.length > 0 || rows.length === 0) {
        rows.push(currentRow.length > 0 ? currentRow : [{ text: "", color: TEXT }]);
    }
    return rows;
}
/** Parse inline markdown (**bold**, *italic*, `code`, [label](url)) into StyledSegments. */
export function parseInlineMarkdown(line, baseColor = TEXT) {
    const segments = [];
    // Matches: `code` | **bold** | *italic* | [text](url)
    const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*|\[[^\]]+\]\([^)]+\))/g;
    let lastIdx = 0;
    let match;
    while ((match = tokenRe.exec(line)) !== null) {
        if (match.index > lastIdx) {
            segments.push({ text: line.slice(lastIdx, match.index), color: baseColor });
        }
        const raw = match[0];
        if (raw.startsWith("`") && raw.endsWith("`")) {
            segments.push({ text: raw.slice(1, -1), color: CODE_FG, bold: true });
        }
        else if (raw.startsWith("**") && raw.endsWith("**")) {
            segments.push({ text: raw.slice(2, -2), color: TEXT, bold: true });
        }
        else if (raw.startsWith("*") && raw.endsWith("*")) {
            segments.push({ text: raw.slice(1, -1), color: baseColor, italic: true });
        }
        else if (raw.startsWith("[")) {
            const linkMatch = raw.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
            if (linkMatch) {
                segments.push({ text: linkMatch[1] ?? "", color: LINK_COLOR, bold: true });
                segments.push({ text: ` (${linkMatch[2] ?? ""})`, color: TEXT_MUTED, dim: true });
            }
            else {
                segments.push({ text: raw, color: baseColor });
            }
        }
        lastIdx = match.index + raw.length;
    }
    if (lastIdx < line.length) {
        segments.push({ text: line.slice(lastIdx), color: baseColor });
    }
    return segments.length > 0 ? segments : [{ text: "", color: baseColor }];
}
const CODE_KEYWORDS = new Set([
    "const", "let", "var", "function", "return", "async", "await", "import", "export",
    "from", "type", "interface", "class", "if", "else", "for", "while", "try", "catch",
    "throw", "new", "true", "false", "null", "undefined", "def", "elif", "SELECT",
    "FROM", "WHERE", "INSERT", "UPDATE", "DELETE", "CREATE", "TABLE",
]);
/** Lightweight syntax-tinting for fenced code block lines. */
function tintCodeLine(line) {
    const trimmed = line.trimStart();
    if (trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("--")) {
        return [{ text: line, color: CODE_COMMENT, italic: true }];
    }
    const segments = [];
    const tokenRe = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
    let lastIdx = 0;
    let match;
    while ((match = tokenRe.exec(line)) !== null) {
        if (match.index > lastIdx) {
            segments.push({ text: line.slice(lastIdx, match.index), color: TEXT });
        }
        const tok = match[0];
        if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) {
            segments.push({ text: tok, color: CODE_STRING });
        }
        else if (/^\d/.test(tok)) {
            segments.push({ text: tok, color: CODE_NUMBER });
        }
        else if (CODE_KEYWORDS.has(tok)) {
            segments.push({ text: tok, color: CODE_KEYWORD, bold: true });
        }
        else {
            segments.push({ text: tok, color: TEXT });
        }
        lastIdx = match.index + tok.length;
    }
    if (lastIdx < line.length) {
        segments.push({ text: line.slice(lastIdx), color: TEXT });
    }
    return segments.length > 0 ? segments : [{ text: "", color: TEXT }];
}
/**
 * Render markdown text into width-wrapped StyledRenderLine[] ready for Dye <Text>.
 */
export function renderMarkdownToStyledLines(markdown, keyPrefix, contentWidth) {
    const width = Math.max(20, contentWidth);
    const out = [];
    const rawLines = markdown.replace(/\r\n/g, "\n").split("\n");
    let inFence = false;
    let fenceLang = "";
    let lineCounter = 0;
    const pushWrapped = (segments, continuationPrefix, dim = false) => {
        const wrapped = wrapStyledSegments(segments, width, continuationPrefix);
        for (const row of wrapped) {
            out.push({
                key: `${keyPrefix}-${lineCounter++}`,
                segments: row,
                dim,
            });
        }
    };
    for (let i = 0; i < rawLines.length; i++) {
        const raw = rawLines[i] ?? "";
        const trimmed = raw.trim();
        // Fenced code blocks
        if (trimmed.startsWith("```")) {
            if (!inFence) {
                inFence = true;
                fenceLang = trimmed.slice(3).trim() || "code";
                const barWidth = Math.max(4, width - fenceLang.length - 6);
                out.push({
                    key: `${keyPrefix}-${lineCounter++}`,
                    segments: [
                        { text: `  ╭─ `, color: "gray", dim: true },
                        { text: fenceLang, color: PINK_SOFT, bold: true },
                        { text: ` ${"─".repeat(barWidth)}`, color: "gray", dim: true },
                    ],
                });
            }
            else {
                inFence = false;
                fenceLang = "";
                out.push({
                    key: `${keyPrefix}-${lineCounter++}`,
                    segments: [
                        { text: `  ╰${"─".repeat(Math.max(8, width - 4))}`, color: "gray", dim: true },
                    ],
                });
            }
            continue;
        }
        if (inFence) {
            const codePrefix = { text: "  │ ", color: "gray", dim: true };
            const tinted = [codePrefix, ...tintCodeLine(raw)];
            pushWrapped(tinted, codePrefix);
            continue;
        }
        // Blank line
        if (!trimmed) {
            out.push({
                key: `${keyPrefix}-${lineCounter++}`,
                segments: [{ text: "", color: TEXT }],
            });
            continue;
        }
        // Horizontal rule
        if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
            out.push({
                key: `${keyPrefix}-${lineCounter++}`,
                segments: [{ text: "─".repeat(Math.max(12, width - 2)), color: "gray", dim: true }],
                dim: true,
            });
            continue;
        }
        // Headings (# / ## / ###)
        const headingMatch = raw.match(/^(#{1,3})\s+(.+)$/);
        if (headingMatch) {
            const level = headingMatch[1]?.length ?? 1;
            const titleText = headingMatch[2] ?? "";
            const color = level === 1 ? PINK : level === 2 ? PINK_SOFT : TEXT;
            pushWrapped([
                { text: level === 1 ? "▎ " : level === 2 ? "▸ " : "· ", color: PINK, bold: true },
                { text: titleText, color, bold: true },
            ]);
            continue;
        }
        // Blockquotes (> ...)
        const quoteMatch = raw.match(/^>\s?(.*)$/);
        if (quoteMatch) {
            const qPrefix = { text: "  ┃ ", color: PINK, dim: true };
            pushWrapped([qPrefix, ...parseInlineMarkdown(quoteMatch[1] ?? "", TEXT_MUTED)], qPrefix);
            continue;
        }
        // Unordered list (- / * / •)
        const bulletMatch = raw.match(/^(\s*)[-*•]\s+(.+)$/);
        if (bulletMatch) {
            const indent = " ".repeat(Math.min(6, bulletMatch[1]?.length ?? 0));
            const contPrefix = { text: `${indent}    `, color: TEXT };
            pushWrapped([
                { text: `${indent}  • `, color: PINK, bold: true },
                ...parseInlineMarkdown(bulletMatch[2] ?? "", TEXT),
            ], contPrefix);
            continue;
        }
        // Ordered list (1. ...)
        const numMatch = raw.match(/^(\s*)(\d+)\.\s+(.+)$/);
        if (numMatch) {
            const indent = " ".repeat(Math.min(6, numMatch[1]?.length ?? 0));
            const num = numMatch[2] ?? "1";
            const contPrefix = {
                text: `${indent}${" ".repeat(num.length + 4)}`,
                color: TEXT,
            };
            pushWrapped([
                { text: `${indent}  ${num}. `, color: PINK_SOFT, bold: true },
                ...parseInlineMarkdown(numMatch[3] ?? "", TEXT),
            ], contPrefix);
            continue;
        }
        // Markdown table row (| a | b |)
        if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
            const isSeparator = /^\|[\s:|-]+\|$/.test(trimmed);
            if (isSeparator) {
                out.push({
                    key: `${keyPrefix}-${lineCounter++}`,
                    segments: [{ text: "  " + "─".repeat(Math.max(12, Math.min(width - 4, trimmed.length))), color: "gray", dim: true }],
                    dim: true,
                });
            }
            else {
                const cells = trimmed
                    .slice(1, -1)
                    .split("|")
                    .map((c) => c.trim());
                const segs = [{ text: "  ", color: TEXT }];
                cells.forEach((cell, ci) => {
                    if (ci > 0)
                        segs.push({ text: " │ ", color: "gray", dim: true });
                    segs.push(...parseInlineMarkdown(cell, TEXT));
                });
                pushWrapped(segs);
            }
            continue;
        }
        // Regular prose line
        pushWrapped(parseInlineMarkdown(raw, TEXT));
    }
    return out;
}
/**
 * Per-block incremental render cache (Pi Agent MarkdownSlot pattern).
 * Only re-renders blocks whose content or terminal width actually changed.
 */
export class BlockRenderCache {
    cache = new Map();
    getOrRender(cacheKey, fingerprint, width, render) {
        const existing = this.cache.get(cacheKey);
        if (existing && existing.fingerprint === fingerprint && existing.width === width) {
            return existing.lines;
        }
        const lines = render();
        this.cache.set(cacheKey, { fingerprint, width, lines });
        // Prevent unbounded growth across very long sessions
        if (this.cache.size > 400) {
            const firstKey = this.cache.keys().next().value;
            if (firstKey !== undefined)
                this.cache.delete(firstKey);
        }
        return lines;
    }
    clear() {
        this.cache.clear();
    }
}
//# sourceMappingURL=markdown-dye.js.map