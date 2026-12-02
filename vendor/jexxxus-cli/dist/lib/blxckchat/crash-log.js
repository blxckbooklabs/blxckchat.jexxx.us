import * as fs from "fs";
import * as path from "path";
import { getCredentialsDir } from "../auth.js";
const CRASH_LOG_PATH = path.join(getCredentialsDir(), "crash.log");
/**
 * Append a full stack trace (not just err.message) to ~/.jexxxus/crash.log.
 * The TUI's top-level catch only ever showed err.message to the user —
 * useful for expected errors, but it silently discards the stack for
 * anything unexpected (e.g. a genuine bug like a stack overflow), making
 * those effectively undiagnosable after the fact. Call this alongside
 * (not instead of) the existing user-facing error message.
 */
export function logCrash(context, err) {
    try {
        const dir = getCredentialsDir();
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        }
        const stack = err instanceof Error ? (err.stack ?? err.message) : String(err);
        const entry = `[${new Date().toISOString()}] ${context}\n${stack}\n\n`;
        fs.appendFileSync(CRASH_LOG_PATH, entry, { mode: 0o600 });
    }
    catch {
        // Logging must never itself throw and mask the original error.
    }
}
export function getCrashLogPath() {
    return CRASH_LOG_PATH;
}
const CRASH_ACK_PATH = path.join(getCredentialsDir(), ".crash-ack");
/**
 * Pi Agent startup crash-recovery notice: if ~/.jexxxus/crash.log was written
 * recently and hasn't been acknowledged yet, returns a concise one-line notice
 * and marks it acknowledged so it only surfaces once.
 */
export function consumeRecentCrashNotice(maxAgeMs = 15 * 60 * 1000) {
    try {
        if (!fs.existsSync(CRASH_LOG_PATH))
            return null;
        const stat = fs.statSync(CRASH_LOG_PATH);
        if (stat.size === 0)
            return null;
        const mtimeMs = Math.floor(stat.mtimeMs);
        if (Date.now() - mtimeMs > maxAgeMs)
            return null;
        if (fs.existsSync(CRASH_ACK_PATH)) {
            const acked = Number(fs.readFileSync(CRASH_ACK_PATH, "utf8").trim());
            if (Number.isFinite(acked) && acked >= mtimeMs)
                return null;
        }
        fs.writeFileSync(CRASH_ACK_PATH, String(mtimeMs), { mode: 0o600 });
        return "Previous session logged an error — check ~/.jexxxus/crash.log or run jexxxus doctor";
    }
    catch {
        return null;
    }
}
//# sourceMappingURL=crash-log.js.map