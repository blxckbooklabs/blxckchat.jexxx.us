import { jsx as _jsx } from "react/jsx-runtime";
import React from "react";
import { Box, Text } from "@sauerapple/dye";
const DEFAULT_TOAST_MS = 4000;
export const ToastView = ({ message, variant, onDismiss, onClick, durationMs, }) => {
    const onDismissRef = React.useRef(onDismiss);
    onDismissRef.current = onDismiss;
    React.useEffect(() => {
        if (!message)
            return;
        const timer = setTimeout(() => onDismissRef.current(), durationMs ?? DEFAULT_TOAST_MS);
        return () => clearTimeout(timer);
    }, [message, durationMs]);
    if (!message)
        return null;
    const borderColor = variant === "error" ? "#f87171" : "#ec4899";
    const boxWidth = onClick ? 56 : Math.min(54, Math.max(32, message.length + 6));
    return (_jsx(Box, { position: "absolute", top: 2, right: 2, width: boxWidth, height: 3, borderStyle: "round", borderColor: borderColor, paddingLeft: 1, paddingRight: 1, onClick: () => {
            if (onClick) {
                onDismissRef.current();
                onClick();
            }
        }, children: _jsx(Text, { color: borderColor, bold: Boolean(onClick), children: message.length > 120 ? `${message.slice(0, 117)}…` : message }) }));
};
//# sourceMappingURL=ToastView.js.map