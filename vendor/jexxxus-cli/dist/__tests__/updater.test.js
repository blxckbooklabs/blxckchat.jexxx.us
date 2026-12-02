import { test } from "node:test";
import assert from "node:assert/strict";
import { isNewerVersion, getCurrentVersion } from "../lib/updater.js";
test("isNewerVersion compares semver correctly", () => {
    assert.equal(isNewerVersion("1.1.0", "1.0.0"), true);
    assert.equal(isNewerVersion("v2.0.0", "1.9.9"), true);
    assert.equal(isNewerVersion("1.0.1", "1.0.0"), true);
    assert.equal(isNewerVersion("1.1.0", "1.1.0"), false);
    assert.equal(isNewerVersion("1.0.0", "1.1.0"), false);
    assert.equal(isNewerVersion("0.9.9", "1.0.0"), false);
});
test("getCurrentVersion reads package.json version", () => {
    const v = getCurrentVersion();
    assert.match(v, /^\d+\.\d+\.\d+/);
});
//# sourceMappingURL=updater.test.js.map