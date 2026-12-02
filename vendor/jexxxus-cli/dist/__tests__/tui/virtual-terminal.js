import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import React from "react";
import { render } from "@sauerapple/dye";
import xtermHeadless from "@xterm/headless";
import { DyeApp } from "../../lib/blxckchat/ui/dye/DyeApp.js";
import { MessageStore } from "../../lib/blxckchat/ui/dye/message-store.js";
const { Terminal } = xtermHeadless;
class VirtualStdout extends EventEmitter {
    columns;
    rows;
    isTTY = true;
    term;
    pendingWrites = [];
    constructor(cols, rows, term) {
        super();
        this.columns = cols;
        this.rows = rows;
        this.term = term;
    }
    write(chunk) {
        const str = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
        this.pendingWrites.push(new Promise((resolve) => {
            this.term.write(str, resolve);
        }));
        return true;
    }
    resize(cols, rows) {
        this.columns = cols;
        this.rows = rows;
        this.term.resize(cols, rows);
        this.emit("resize");
    }
    async flush() {
        while (this.pendingWrites.length > 0) {
            const batch = this.pendingWrites.splice(0, this.pendingWrites.length);
            await Promise.all(batch);
        }
    }
}
class VirtualStdin extends PassThrough {
    isTTY = true;
    isRaw = false;
    setRawMode(flag) {
        this.isRaw = flag;
        return this;
    }
    ref() {
        return this;
    }
    unref() {
        return this;
    }
}
/**
 * Mount DyeApp into a real @xterm/headless VT100 terminal buffer (Pi Agent pattern)
 * for deterministic layout, SGR styling, resize, and keyboard QA.
 */
export function createVirtualTuiHarness(options = {}) {
    const cols = options.cols ?? 100;
    const rows = options.rows ?? 30;
    const term = new Terminal({ cols, rows, convertEol: true, allowProposedApi: true });
    const stdout = new VirtualStdout(cols, rows, term);
    const stdin = new VirtualStdin();
    const store = options.store ?? new MessageStore();
    const submitted = [];
    let exitCount = 0;
    const callbacks = {
        onSubmit: (text) => {
            submitted.push(text);
        },
        onEscape: () => { },
        onAbort: () => { },
        onExit: () => {
            exitCount++;
        },
        onConfirmTool: async () => true,
        onExportSession: async () => null,
        onNewSession: () => { },
        onToggleHotkeys: () => store.setHotkeysVisible(!store.hotkeysVisible),
        onOpenSearch: () => store.setSearchVisible(true),
        onCycleModelNext: () => { },
        onCycleModelPrev: () => { },
        onBranchUndo: () => { },
        onCopySnapshot: () => { },
        onCopyChrome: () => { },
        onCopyLastReply: () => { },
        onToggleThinking: () => store.toggleAllThinking(),
        onScrollUp: () => store.scrollUp(),
        onScrollDown: () => store.scrollDown(),
        onScrollPageUp: () => store.scrollPageUp(rows),
        onScrollPageDown: () => store.scrollPageDown(rows),
        onScrollHalfUp: () => store.setScrollOffset(store.scrollOffset + Math.floor(rows / 2)),
        onScrollHalfDown: () => store.setScrollOffset(Math.max(0, store.scrollOffset - Math.floor(rows / 2))),
        onScrollToTop: () => store.scrollToTop(),
        onScrollToBottom: () => store.setScrollOffset(0),
        onFocusInput: () => { },
        onOpenSlashPopup: () => { },
        onOpenExternalEditor: async (initial) => initial,
        onOpenModelPicker: () => { },
        onOpenProviderPicker: () => { },
        onSetupProvider: () => { },
        onOpenDivinityPicker: () => { },
        onOpenAuthPicker: () => { },
        ...options.callbacks,
    };
    const overlayRef = { current: null };
    const app = React.createElement(DyeApp, {
        store,
        callbacks,
        initialInputValue: "",
        overlayRef,
    });
    const instance = render(app, {
        stdout: stdout,
        stdin: stdin,
        exitOnCtrlC: false,
        patchConsole: false,
    });
    const waitForRender = async (ms = 40) => {
        await new Promise((r) => setTimeout(r, ms));
        await stdout.flush();
    };
    const getViewportLines = () => {
        const buf = term.buffer.active;
        const out = [];
        for (let r = 0; r < term.rows; r++) {
            const line = buf.getLine(buf.viewportY + r);
            out.push(line ? line.translateToString(true) : "");
        }
        return out;
    };
    const getCellStyle = (row, col) => {
        const buf = term.buffer.active;
        const line = buf.getLine(buf.viewportY + row);
        const cell = line?.getCell(col);
        if (!cell)
            return null;
        return {
            char: cell.getChars(),
            bold: Boolean(cell.isBold()),
            italic: Boolean(cell.isItalic()),
            dim: Boolean(cell.isDim()),
            fgColor: cell.getFgColor(),
            fgMode: cell.getFgColorMode(),
        };
    };
    const hasStyledCellMatching = (predicate) => {
        for (let r = 0; r < term.rows; r++) {
            for (let c = 0; c < term.cols; c++) {
                const style = getCellStyle(r, c);
                if (style && style.char.trim().length > 0 && predicate(style)) {
                    return true;
                }
            }
        }
        return false;
    };
    return {
        store,
        stdout,
        stdin,
        term,
        submitted,
        get exitCount() {
            return exitCount;
        },
        sendKey: (seq) => {
            stdin.write(seq);
        },
        sendPaste: (text) => {
            stdin.write(`\x1b[200~${text}\x1b[201~`);
        },
        resize: async (c, r) => {
            stdout.resize(c, r);
            await waitForRender(60);
        },
        waitForRender,
        getViewportLines,
        getCellStyle,
        hasStyledCellMatching,
        cleanup: () => {
            try {
                instance.unmount();
            }
            catch {
                // ignore
            }
            term.dispose();
        },
    };
}
//# sourceMappingURL=virtual-terminal.js.map