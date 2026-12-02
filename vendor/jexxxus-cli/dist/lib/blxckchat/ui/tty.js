const MIN_COLS = 40;
/** Blessed requires both stdin and stdout attached to a real terminal. */
export function canRunBlessedTui() {
    if (!process.stdin.isTTY) {
        return { ok: false, reason: "stdin is not a TTY (try a real terminal, not a pipe)" };
    }
    if (!process.stdout.isTTY) {
        return { ok: false, reason: "stdout is not a TTY" };
    }
    const cols = process.stdout.columns ?? 0;
    if (cols > 0 && cols < MIN_COLS) {
        return { ok: false, reason: `terminal too narrow (${cols} cols, need ${MIN_COLS}+)` };
    }
    return { ok: true };
}
function parseMouseEnv() {
    return process.env.BLXCKCHAT_MOUSE?.trim().toLowerCase() ?? "";
}
/**
 * Mouse for chat scrollbar drag, wheel scroll, and overlays.
 * On by default (accessibility). Set BLXCKCHAT_MOUSE=0 to disable all tracking.
 */
export function isBlessedMouseEnabled() {
    return isSlashPopupMouseEnabled();
}
/** Alias — slash popup and chat history share the same mouse policy. */
export function isSlashPopupMouseEnabled() {
    const raw = parseMouseEnv();
    if (raw === "0" || raw === "false" || raw === "no")
        return false;
    return true;
}
/**
 * Blessed's Screen._listenMouse() calls program.enableMouse(), which for
 * plain xterm-like TERM values (the common case: xterm-256color, screen,
 * or anything with a terminfo key_mouse string — i.e. what iTerm2, Terminal.app,
 * Warp, Kitty, and VS Code's integrated terminal all report) picks legacy
 * UTF-8 mouse mode (`\x1b[?1005h`), not SGR extended mode (`\x1b[?1006h`).
 * UTF-8 mouse mode's coordinate encoding is fragile and most modern terminal
 * emulators don't reliably deliver motion (drag) reports under it — clicks
 * limp through but click-drag text selection silently never fires
 * `mousemove`, so nothing highlights and nothing copies. SGR mode has none
 * of these limits and is universally supported. Call this once, right after
 * screen construction, to override blessed's default choice.
 */
export function forceSgrMouseMode(screen) {
    const program = screen.program;
    program.setMouse({ vt200Mouse: true, cellMotion: true, allMotion: true, sgrMouse: true, utfMouse: false }, true);
}
export function prepareStdinForTui() {
    if (!process.stdin.isTTY)
        return;
    process.stdin.setEncoding("utf8");
    process.stdin.resume();
}
function blessedProgram(screen) {
    return screen.program;
}
/**
 * Release the alternate screen and cooked TTY so console.log / readline can run.
 * Returns a function that restores the blessed session (call in finally).
 */
export function pauseBlessedForConsole(screen) {
    const program = blessedProgram(screen);
    program.disableMouse?.();
    const resume = program.pause?.();
    return () => {
        if (typeof resume === "function") {
            resume();
            return;
        }
        program.resume?.();
    };
}
/** Ctrl+Z style suspend — uses blessed program.sigtstp when available. */
export function suspendBlessedToShell(screen, onResume) {
    const program = blessedProgram(screen);
    if (typeof program.sigtstp === "function") {
        program.sigtstp(onResume);
        return;
    }
    const resume = pauseBlessedForConsole(screen);
    process.kill(process.pid, "SIGTSTP");
    process.once("SIGCONT", () => {
        resume();
        onResume?.();
    });
}
/**
 * Exhaustive ANSI terminal reset (Kilo Code / Pi Agent pattern).
 * Disables all mouse modes, bracketed paste, focus reporting, Kitty keyboard
 * protocol, restores cursor & normal screen buffer, and resets SGR attributes.
 */
export function getTerminalResetSequences() {
    return ("\x1b[?25h" + // show cursor
        "\x1b[?1000l" + // disable mouse click tracking
        "\x1b[?1002l" + // disable cell motion tracking
        "\x1b[?1003l" + // disable all motion tracking
        "\x1b[?1004l" + // disable focus in/out events
        "\x1b[?1005l" + // disable legacy UTF-8 mouse mode
        "\x1b[?1006l" + // disable SGR extended mouse mode
        "\x1b[?2004l" + // disable bracketed paste mode
        "\x1b[<u" + // pop Kitty keyboard protocol if active
        "\x1b[?1049l" + // leave alternate screen
        "\x1b[0m" // reset SGR styling
    );
}
/** ANSI belt-and-suspenders when TUI teardown is partial or unavailable. */
export function writeTerminalResetSequences() {
    if (!process.stdout.isTTY)
        return;
    process.stdout.write(getTerminalResetSequences());
}
/** Tear down a blessed screen and restore a normal cooked TTY for readline / shell. */
export function teardownBlessedScreen(screen) {
    if (screen) {
        try {
            const program = blessedProgram(screen);
            program.disableMouse?.();
            program.clear();
            program.showCursor();
            program.normalBuffer();
        }
        catch {
            // Terminal may already be torn down
        }
        try {
            screen.destroy();
        }
        catch {
            // ignore
        }
    }
    writeTerminalResetSequences();
    if (process.stdin.isTTY) {
        process.stdin.setEncoding("utf8");
        if (typeof process.stdin.setRawMode === "function") {
            try {
                process.stdin.setRawMode(false);
            }
            catch {
                // ignore
            }
        }
        process.stdin.resume();
    }
}
/** Prepare stdin/stdout after a failed or skipped blessed session. */
export function restoreTerminalForReadline(screen) {
    teardownBlessedScreen(screen);
}
/**
 * Clear the visible viewport AND scrollback buffer (equivalent to `clear` / Cmd+K)
 * so the BLXCKCHAT TUI does not linger in the terminal after exit.
 */
export function clearTerminalCompletely() {
    if (!process.stdout.isTTY)
        return;
    process.stdout.write("\x1b[2J\x1b[3J\x1b[H");
}
/**
 * Tear down TUI escape modes, clear the terminal screen + scrollback,
 * and print a minimal OpenCode-style JEXXXUS session summary.
 */
export function renderCleanExitScreen(options = {}) {
    writeTerminalResetSequences();
    clearTerminalCompletely();
    const pink = "\x1b[38;2;255;105;180m";
    const bold = "\x1b[1m";
    const dim = "\x1b[2m";
    const reset = "\x1b[0m";
    const versionTag = options.version ? ` ${dim}v${options.version}${reset}` : "";
    const lines = [
        "",
        `  ${pink}${bold}JEXXXUS${reset} ${dim}│${reset} BLXCKCHAT ${dim}· session closed${reset}${versionTag}`,
    ];
    const metaParts = [];
    if (options.providerLabel)
        metaParts.push(options.providerLabel);
    if (typeof options.messageCount === "number" && options.messageCount > 0) {
        metaParts.push(`${options.messageCount} ${options.messageCount === 1 ? "message" : "messages"} saved`);
    }
    if (metaParts.length > 0) {
        lines.push(`  ${dim}${metaParts.join(" · ")}${reset}`);
    }
    if (options.resumable) {
        lines.push(`  ${dim}Resume:${reset} jexxxus --resume  ${dim}·  Help:${reset} jexxxus --help`);
    }
    else {
        lines.push(`  ${dim}Start again:${reset} jexxxus  ${dim}·  Help:${reset} jexxxus --help`);
    }
    lines.push("");
    process.stdout.write(lines.join("\n") + "\n");
}
//# sourceMappingURL=tty.js.map