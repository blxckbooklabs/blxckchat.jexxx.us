import React from "react";
interface ToastViewProps {
    message: string | null;
    variant: "info" | "error";
    onDismiss: () => void;
    onClick?: (() => void) | undefined;
    durationMs?: number | undefined;
}
export declare const ToastView: React.FC<ToastViewProps>;
export {};
//# sourceMappingURL=ToastView.d.ts.map