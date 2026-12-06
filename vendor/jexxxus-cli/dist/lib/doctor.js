import { loadOperatorEnv, loadUserEnv } from "./env.js";
import { createOperatorClient, createEcosystemClient } from "./supabase.js";
import { getJexxxusApiBaseUrl } from "./account-data/jexxxus-api-client.js";
import { loadCredentials } from "./auth.js";
export async function probeMamabase(supabase, schema) {
    const { error } = await supabase
        .from("contacts")
        .select("id", { head: true, count: "exact" });
    if (!error) {
        return {
            name: `mamabase.${schema}.contacts`,
            ok: true,
            detail: `${schema}.contacts is reachable (read-only probe).`,
        };
    }
    return {
        name: `mamabase.${schema}.contacts`,
        ok: false,
        detail: `Could not reach ${schema}.contacts. Verify project URL, operator key, and network.`,
    };
}
export async function probeNxtVessels(supabase) {
    const { error } = await supabase
        .from("vessels")
        .select("id", { head: true, count: "exact" });
    if (!error) {
        return {
            name: "mamabase.public.vessels",
            ok: true,
            detail: "public.vessels (NXT) is reachable (read-only probe).",
        };
    }
    return {
        name: "mamabase.public.vessels",
        ok: false,
        detail: "Could not reach public.vessels (NXT). Verify project URL, operator key, and network.",
    };
}
export async function probeNxtEvents(supabase) {
    const { error } = await supabase
        .from("contact_events")
        .select("id", { head: true, count: "exact" });
    if (!error) {
        return {
            name: "mamabase.public.contact_events",
            ok: true,
            detail: "public.contact_events (NXT) is reachable (read-only probe).",
        };
    }
    return {
        name: "mamabase.public.contact_events",
        ok: false,
        detail: "Could not reach public.contact_events (NXT). Verify project URL, operator key, and network.",
    };
}
async function probeJexxxusApi() {
    const base = getJexxxusApiBaseUrl();
    if (!base) {
        return {
            name: "api.jexxx.us",
            ok: true,
            detail: "JEXXXUS | API routing disabled (JEXXXUS_ACCOUNT_API=off).",
        };
    }
    try {
        const res = await fetch(`${base}/health`, {
            signal: AbortSignal.timeout(8_000),
        });
        const text = await res.text();
        if (!res.ok) {
            return {
                name: "api.jexxx.us",
                ok: false,
                detail: `Health check HTTP ${res.status}: ${text.slice(0, 120)}`,
            };
        }
        return {
            name: "api.jexxx.us",
            ok: true,
            detail: `Reachable at ${base} (${text.slice(0, 80)}).`,
        };
    }
    catch (err) {
        return {
            name: "api.jexxx.us",
            ok: false,
            detail: `Unreachable: ${err instanceof Error ? err.message : String(err)}`,
        };
    }
}
/**
 * End-user / signed-in doctor: Clerk session + public MAMAbase + API gateway.
 * Does not require SUPABASE_KEY (operator service role).
 */
export async function runEndUserDoctor() {
    const checks = [];
    const creds = loadCredentials({ quiet: true });
    checks.push({
        name: "clerk.session",
        ok: Boolean(creds),
        detail: creds
            ? `Signed in as ${creds.email || creds.userId}`
            : "Not signed in. Run: jexxxus auth login",
    });
    const userEnv = loadUserEnv();
    checks.push({
        name: "mamabase.public",
        ok: Boolean(userEnv),
        detail: userEnv
            ? userEnv.fromDefaults
                ? `Public MAMAbase defaults loaded (${userEnv.supabaseUrl})`
                : `Local public credentials loaded (${userEnv.supabaseUrl})`
            : "No public MAMAbase credentials (defaults disabled?)",
    });
    checks.push(await probeJexxxusApi());
    const ok = checks.find((c) => c.name === "clerk.session")?.ok === true &&
        (checks.find((c) => c.name === "mamabase.public")?.ok === true ||
            checks.find((c) => c.name === "api.jexxx.us")?.ok === true);
    return { ok, checks };
}
export async function runDoctorFromEnv(target) {
    const checks = [];
    const env = loadOperatorEnv();
    // End users / non-operators: never require SUPABASE_KEY
    if (!env) {
        const endUser = await runEndUserDoctor();
        checks.push({
            name: "credentials",
            ok: endUser.ok,
            detail: endUser.ok
                ? "End-user mode OK (Clerk + public MAMAbase / API). Operator SUPABASE_KEY not required."
                : "End-user checks failed. Sign in with `jexxxus auth login` — no operator .env needed.",
        });
        checks.push(...endUser.checks);
        return { ok: endUser.ok, checks };
    }
    checks.push({
        name: "credentials",
        ok: true,
        detail: "SUPABASE_URL and SUPABASE_KEY are configured locally (operator mode).",
    });
    if (target) {
        const supabase = createOperatorClient(env, target);
        if (target === "nxt") {
            checks.push(await probeNxtVessels(supabase));
            checks.push(await probeNxtEvents(supabase));
        }
        else {
            checks.push(await probeMamabase(supabase, "api"));
        }
    }
    else {
        const clients = createEcosystemClient(env);
        checks.push(await probeMamabase(clients.blxckbook, "api"));
        checks.push(await probeNxtVessels(clients.nxt));
        checks.push(await probeNxtEvents(clients.nxt));
    }
    checks.push(await probeJexxxusApi());
    return { ok: checks.every((check) => check.ok), checks };
}
//# sourceMappingURL=doctor.js.map