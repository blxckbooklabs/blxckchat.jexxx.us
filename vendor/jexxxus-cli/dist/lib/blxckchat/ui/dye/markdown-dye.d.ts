/**
 * Native Dye/ANSI Markdown renderer with width-aware grapheme soft-wrapping
 * and incremental per-block caching (Pi Agent MarkdownSlot pattern).
 *
 * Replaces the legacy `markdownToBlessed() -> stripBlessedTags()` pipeline so
 * assistant responses render with full bold, italic, headings, inline code,
 * syntax-tinted fenced code blocks, lists, blockquotes, and accurate scroll
 * line counts at every terminal width.
 */
export interface StyledSegment {
    text: string;
    color?: string;
    bold?: boolean;
    italic?: boolean;
    dim?: boolean;
}
export interface StyledRenderLine {
    key: string;
    segments: StyledSegment[];
    dim?: boolean;
}
/** Split text into grapheme clusters (handles emojis & combining marks safely). */
export declare function splitGraphemes(text: string): string[];
/**
 * Soft-wrap an array of styled segments to fit within `maxWidth` columns,
 * preserving styles across line breaks and breaking on word boundaries where possible.
 */
export declare function wrapStyledSegments(segments: StyledSegment[], maxWidth: number, continuationPrefix?: StyledSegment): StyledSegment[][];
/** Parse inline markdown (**bold**, *italic*, `code`, [label](url)) into StyledSegments. */
export declare function parseInlineMarkdown(line: string, baseColor?: string): StyledSegment[];
/**
 * Render markdown text into width-wrapped StyledRenderLine[] ready for Dye <Text>.
 */
export declare function renderMarkdownToStyledLines(markdown: string, keyPrefix: string, contentWidth: number): StyledRenderLine[];
/**
 * Per-block incremental render cache (Pi Agent MarkdownSlot pattern).
 * Only re-renders blocks whose content or terminal width actually changed.
 */
export declare class BlockRenderCache {
    private cache;
    getOrRender(cacheKey: string, fingerprint: string, width: number, render: () => StyledRenderLine[]): StyledRenderLine[];
    clear(): void;
}
//# sourceMappingURL=markdown-dye.d.ts.map