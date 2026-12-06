import assert from "node:assert/strict";
import { test } from "node:test";
import { describeMissingUserEnv, loadUserEnv } from "../lib/env.js";
import { MAMABASE_SUPABASE_ANON_KEY, MAMABASE_SUPABASE_URL, } from "../lib/mamabase-defaults.js";
test("loadUserEnv accepts SUPABASE_ANON_KEY alias names", () => {
    const original = { ...process.env };
    try {
        process.env.SUPABASE_URL = "https://example.supabase.co";
        process.env.SUPABASE_ANON_KEY = "";
        process.env.VITE_SUPABASE_ANON_KEY = "anon-test-key";
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "";
        delete process.env.JEXXXUS_DISABLE_MAMABASE_DEFAULTS;
        const env = loadUserEnv("/nonexistent-path-so-dotenv-no-op");
        assert.ok(env);
        assert.equal(env?.supabaseAnonKey, "anon-test-key");
        assert.equal(env?.supabaseUrl, "https://example.supabase.co");
        assert.equal(env?.fromDefaults, false);
    }
    finally {
        process.env = original;
    }
});
test("loadUserEnv falls back to baked MAMAbase defaults for end users", () => {
    const original = { ...process.env };
    try {
        delete process.env.SUPABASE_URL;
        delete process.env.VITE_SUPABASE_URL;
        delete process.env.NEXT_PUBLIC_SUPABASE_URL;
        delete process.env.SUPABASE_ANON_KEY;
        delete process.env.VITE_SUPABASE_ANON_KEY;
        delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
        delete process.env.JEXXXUS_DISABLE_MAMABASE_DEFAULTS;
        const env = loadUserEnv("/nonexistent-path-so-dotenv-no-op");
        assert.ok(env);
        assert.equal(env?.supabaseUrl, MAMABASE_SUPABASE_URL);
        assert.equal(env?.supabaseAnonKey, MAMABASE_SUPABASE_ANON_KEY);
        assert.equal(env?.fromDefaults, true);
    }
    finally {
        process.env = original;
    }
});
test("loadUserEnv returns null when defaults are explicitly disabled", () => {
    const original = { ...process.env };
    try {
        delete process.env.SUPABASE_URL;
        delete process.env.VITE_SUPABASE_URL;
        delete process.env.NEXT_PUBLIC_SUPABASE_URL;
        delete process.env.SUPABASE_ANON_KEY;
        delete process.env.VITE_SUPABASE_ANON_KEY;
        delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
        process.env.JEXXXUS_DISABLE_MAMABASE_DEFAULTS = "1";
        const env = loadUserEnv("/nonexistent-path-so-dotenv-no-op");
        assert.equal(env, null);
    }
    finally {
        process.env = original;
    }
});
test("describeMissingUserEnv mentions anon key when URL is set and defaults disabled", () => {
    const original = { ...process.env };
    try {
        process.env.SUPABASE_URL = "https://example.supabase.co";
        process.env.SUPABASE_ANON_KEY = "";
        process.env.VITE_SUPABASE_ANON_KEY = "";
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "";
        process.env.JEXXXUS_DISABLE_MAMABASE_DEFAULTS = "1";
        const msg = describeMissingUserEnv();
        assert.match(msg, /SUPABASE_ANON_KEY/i);
        assert.match(msg, /VITE_SUPABASE_ANON_KEY/i);
    }
    finally {
        process.env = original;
    }
});
//# sourceMappingURL=user-env.test.js.map