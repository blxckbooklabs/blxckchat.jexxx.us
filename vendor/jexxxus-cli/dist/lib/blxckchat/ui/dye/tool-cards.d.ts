import type { ToolResult } from "../session/session-store.js";
import { type StyledRenderLine } from "./markdown-dye.js";
/**
 * Render tool execution entries as OpenCode/Pi-grade cards:
 * - Consecutive settled read-only kingdom queries collapse into a single summary row
 *   when `expanded === false` (OpenCode group-view.tsx pattern).
 * - Individual cards show semantic status badge (◐/✓/✗), duration, and wrapped preview
 *   (up to 10 lines when expanded via Ctrl+O, 1 clean line when collapsed).
 */
export declare function renderToolEntriesToStyledLines(entries: ToolResult[], keyPrefix: string, contentWidth: number, expanded: boolean): StyledRenderLine[];
//# sourceMappingURL=tool-cards.d.ts.map