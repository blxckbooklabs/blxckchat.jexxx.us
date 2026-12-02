import blessed from "blessed";
import { buildStatusBarPlain } from "../renderer/plain-text.js";
import { THEME, TAG } from "../theme.js";
export function createStatusBar(screen, options = {}) {
    let message = "? hotkeys · / commands · esc abort";
    const bar = blessed.box({
        parent: screen,
        bottom: 3,
        left: 0,
        width: "100%",
        height: 1,
        tags: true,
        style: {
            fg: THEME.textMuted,
            bg: THEME.bg,
        },
        content: "",
    });
    const render = () => {
        bar.setContent(` ${TAG.pink}●${TAG.pinkEnd} ${TAG.muted}${message}${TAG.mutedEnd}`);
        screen.render();
        options.onUpdate?.();
    };
    render();
    return {
        element: bar,
        setMessage(text) {
            message = text;
            render();
        },
        getMessage() {
            return message;
        },
        getPlainText() {
            return buildStatusBarPlain(screen.width || 80, message);
        },
    };
}
//# sourceMappingURL=status-bar.js.map