import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import xtermHeadless from "@xterm/headless";
import { MessageStore } from "../../lib/blxckchat/ui/dye/message-store.js";
import type { DyeActionCallbacks } from "../../lib/blxckchat/ui/dye/dye-types.js";
declare const Terminal: typeof xtermHeadless.Terminal;
export interface CellStyleInfo {
    char: string;
    bold: boolean;
    italic: boolean;
    dim: boolean;
    fgColor: number;
    fgMode: number;
}
declare class VirtualStdout extends EventEmitter {
    columns: number;
    rows: number;
    isTTY: boolean;
    private term;
    private pendingWrites;
    constructor(cols: number, rows: number, term: InstanceType<typeof Terminal>);
    write(chunk: string | Uint8Array): boolean;
    resize(cols: number, rows: number): void;
    flush(): Promise<void>;
}
declare class VirtualStdin extends PassThrough {
    isTTY: boolean;
    isRaw: boolean;
    setRawMode(flag: boolean): this;
    ref(): this;
    unref(): this;
}
export interface VirtualTuiHarness {
    store: MessageStore;
    stdout: VirtualStdout;
    stdin: VirtualStdin;
    term: InstanceType<typeof Terminal>;
    submitted: string[];
    exitCount: number;
    sendKey: (seq: string) => void;
    sendPaste: (text: string) => void;
    resize: (cols: number, rows: number) => Promise<void>;
    waitForRender: (ms?: number) => Promise<void>;
    getViewportLines: () => string[];
    getCellStyle: (row: number, col: number) => CellStyleInfo | null;
    hasStyledCellMatching: (predicate: (style: CellStyleInfo) => boolean) => boolean;
    cleanup: () => void;
}
/**
 * Mount DyeApp into a real @xterm/headless VT100 terminal buffer (Pi Agent pattern)
 * for deterministic layout, SGR styling, resize, and keyboard QA.
 */
export declare function createVirtualTuiHarness(options?: {
    cols?: number;
    rows?: number;
    store?: MessageStore;
    callbacks?: Partial<DyeActionCallbacks>;
}): VirtualTuiHarness;
export {};
//# sourceMappingURL=virtual-terminal.d.ts.map