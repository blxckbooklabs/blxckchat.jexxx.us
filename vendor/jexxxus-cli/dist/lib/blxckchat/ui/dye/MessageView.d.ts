import React from "react";
import type { MessageStore } from "./message-store.js";
interface MessageViewProps {
    store: MessageStore;
    scrollOffset: number;
    onScroll: (offset: number) => void;
    terminalWidth: number;
    terminalHeight: number;
    viewportHeight?: number | undefined;
}
export declare const MessageView: React.FC<MessageViewProps>;
export {};
//# sourceMappingURL=MessageView.d.ts.map