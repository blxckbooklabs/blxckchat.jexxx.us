import { jsxs as _jsxs, jsx as _jsx } from "react/jsx-runtime";
import React from "react";
import { Box, Text } from "@sauerapple/dye";
const PINK = "#ec4899";
const AMBER = "#fbbf24";
const ROSE = "#f87171";
const TEXT_MUTED = "#a3a3a3";
const BG = "#050505";
function formatCompactTokens(n) {
    if (n >= 1_000_000)
        return `${(n / 1_000_000).toFixed(1)}m`;
    if (n >= 1_000)
        return `${(n / 1_000).toFixed(1)}k`;
    return String(n);
}
export const StatusBar = ({ message, messageFocus, terminalWidth = 80, scrollOffset = 0, usedTokens = 0, contextWindow = 128_000, }) => {
    const safeWidth = Math.max(40, terminalWidth);
    const pct = contextWindow > 0 ? Math.min(100, Math.round((usedTokens / contextWindow) * 100)) : 0;
    const meterColor = pct >= 90 ? ROSE : pct >= 70 ? AMBER : TEXT_MUTED;
    const meterText = usedTokens > 0
        ? `${formatCompactTokens(usedTokens)}/${formatCompactTokens(contextWindow)} (${pct}%)`
        : "";
    const scrollText = scrollOffset > 0 ? "↓ scrolled" : "";
    const rightParts = [scrollText, meterText].filter(Boolean);
    const rightCombined = rightParts.join(" · ");
    const prefixLen = messageFocus ? 11 : 3;
    const reserveRight = rightCombined.length > 0 ? rightCombined.length + 3 : 2;
    const maxLeftLen = Math.max(12, safeWidth - prefixLen - reserveRight);
    const displayMsg = message.length > maxLeftLen
        ? `${message.slice(0, Math.max(4, maxLeftLen - 1))}…`
        : message;
    const isWarning = message.toLowerCase().includes("esc again");
    return (_jsxs(Box, { height: 1, width: safeWidth, backgroundColor: BG, justifyContent: "space-between", paddingRight: 1, children: [_jsxs(Text, { color: isWarning ? AMBER : TEXT_MUTED, bold: isWarning, children: [messageFocus ? (_jsxs(Text, { bold: true, color: PINK, children: [" ", "\u25CF FOCUS \u00B7", " "] })) : (_jsx(Text, { color: isWarning ? AMBER : PINK, children: " \u25CF " })), displayMsg] }), rightCombined.length > 0 && (_jsxs(Text, { children: [scrollText ? (_jsx(Text, { color: PINK, bold: true, children: scrollText })) : null, scrollText && meterText ? _jsx(Text, { color: "gray", children: " \u00B7 " }) : null, meterText ? _jsx(Text, { color: meterColor, children: meterText }) : null] }))] }));
};
//# sourceMappingURL=StatusBar.js.map