import { jsxs as _jsxs, jsx as _jsx } from "react/jsx-runtime";
import React from "react";
import { Box, Text } from "@sauerapple/dye";
const PINK = "#ec4899";
const TEXT = "#f5f5f5";
const TEXT_MUTED = "#a3a3a3";
const BG = "#050505";
export const TopBar = ({ subtitle, terminalWidth = 80, }) => {
    const safeWidth = Math.max(40, terminalWidth);
    // Reserve space for " JEXXXUS | BLXCKCHAT · " (23) + "  ● LIVE" (8) + 2 padding
    const maxModelLen = Math.max(10, safeWidth - 34);
    const model = subtitle.length > maxModelLen
        ? `${subtitle.slice(0, Math.max(4, maxModelLen - 1))}…`
        : subtitle;
    const divider = "─".repeat(Math.max(20, safeWidth - 2));
    return (_jsxs(Box, { flexDirection: "column", height: 2, marginTop: 1, backgroundColor: BG, children: [_jsxs(Text, { bold: true, color: TEXT, children: [_jsxs(Text, { bold: true, color: PINK, children: [" ", "JEXXXUS | BLXCKCHAT"] }), _jsx(Text, { color: "gray", children: " \u00B7 " }), _jsx(Text, { color: TEXT_MUTED, children: model }), _jsx(Text, { color: PINK, children: "  \u25CF LIVE" })] }), _jsxs(Text, { color: "gray", children: [" ", divider] })] }));
};
//# sourceMappingURL=TopBar.js.map