import assert from "node:assert/strict";
import { test } from "node:test";
import { promptYesNo } from "../lib/auth.js";
import { confirmToolCall } from "../lib/blxckchat/confirm.js";
/**
 * With piped or closed input there is nobody to answer. The prompts must say no and return,
 * not wait forever. This keeps scripts and screen-reader setups from hanging.
 */
async function withoutTerminal(run) {
    const original = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
    Object.defineProperty(process.stdin, "isTTY", { value: false, configurable: true });
    try {
        return await run();
    }
    finally {
        if (original)
            Object.defineProperty(process.stdin, "isTTY", original);
        else
            delete process.stdin.isTTY;
    }
}
test("promptYesNo answers no without a terminal instead of hanging", async () => {
    const answer = await withoutTerminal(() => promptYesNo("Continue?"));
    assert.equal(answer, false);
});
test("confirmToolCall denies the action without a terminal instead of hanging", async () => {
    const allowed = await withoutTerminal(() => confirmToolCall("add_contact", { name: "Test" }));
    assert.equal(allowed, false);
});
//# sourceMappingURL=prompts-non-tty.test.js.map