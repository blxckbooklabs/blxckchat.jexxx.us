import { getProviderByName, loadCredentials, listProvidersRedacted, saveLastUsedProvider, upsertProvider, } from "../../config.js";
import { getCatalogEntry } from "../../providers/catalog.js";
import { resolveProvider } from "../../providers/registry.js";
import { findModelMatch, listModelOptions } from "../../providers/models.js";
import { exportSessionToFile } from "../session/session-store.js";
import { activateDivinityPersona, clearActiveDivinity, formatDivinityActivationMessage, formatDivinityClearedMessage, } from "../../divinities/session.js";
import { findDivinityPersona, listDivinityPersonas, } from "../../divinities/source.js";
import { formatSlashHelp, resolveSlashCommandName, } from "./registry.js";
import { deleteCredentials, formatAuthStatusLines, loadCredentials as loadAuthCredentials, promptYesNo, refreshAccessTokenViaServer, runInteractiveDeviceLogin, saveCredentials, } from "../../../auth.js";
import { formatHeroHint, formatHeroSubtitle } from "../components/jexxxus-hero.js";
import { buildChromeDigestPlain } from "../renderer/plain-text.js";
import { copyToClipboard, writeChromeDigest } from "../session/tui-snapshot.js";
import { handleAccount } from "./account-handler.js";
import { checkForUpdate } from "../../../updater.js";
function findProviderConfig(name) {
    const file = loadCredentials();
    return (file.providers.find((p) => p.name.toLowerCase() === name.toLowerCase()) ?? null);
}
export function parseSlashInput(line) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("/")) {
        return { command: null, args: "" };
    }
    const body = trimmed.slice(1);
    const space = body.indexOf(" ");
    if (space === -1) {
        return { command: resolveSlashCommandName(body), args: "" };
    }
    return {
        command: resolveSlashCommandName(body.slice(0, space)),
        args: body.slice(space + 1).trim(),
    };
}
export function isSlashCommand(line) {
    return parseSlashInput(line).command !== null;
}
async function handleModel(args, state) {
    const options = await listModelOptions(state.activeConfig);
    const lines = [];
    if (!args) {
        if (state.openModelPicker) {
            await state.openModelPicker();
            return { handled: true, messages: [], deferInputFocus: true };
        }
        lines.push(`Current model: ${state.activeConfig.provider}/${state.activeConfig.model}`, "", "Available models (use /model <name>):");
        for (const opt of options.slice(0, 20)) {
            const marker = opt.id === state.activeConfig.model &&
                opt.provider === state.activeConfig.provider
                ? "▸ "
                : "  ";
            lines.push(`${marker}${opt.label}`);
        }
        if (options.length > 20) {
            lines.push(`  … and ${options.length - 20} more (type to filter with /model <term>)`);
        }
        return { handled: true, messages: lines };
    }
    const match = findModelMatch(args, options);
    if (!match) {
        return {
            handled: true,
            messages: [
                `No model match for "${args}".`,
                "Try /model to list options, or /model provider/model-id",
            ],
        };
    }
    const updated = {
        ...state.activeConfig,
        model: match.id,
        provider: match.provider,
    };
    upsertProvider(updated);
    saveLastUsedProvider(updated);
    const provider = resolveProvider(updated);
    state.setActiveConfig(updated, provider);
    lines.push(`Model set to ${updated.provider}/${updated.model}`);
    return { handled: true, messages: lines };
}
async function handleProvider(args, state) {
    const providers = listProvidersRedacted();
    const lines = [];
    if (!args) {
        if (state.openProviderPicker) {
            state.openProviderPicker();
            return { handled: true, messages: [], deferInputFocus: true };
        }
        lines.push("Use /provider to open picker — saved profiles + catalog (API key flow)");
        for (const p of providers) {
            const active = p.name === state.activeConfig.name ? "▸ " : "  ";
            const def = p.isDefault ? " (default)" : "";
            lines.push(`${active}${p.name}: ${p.provider}/${p.model}${def}`);
        }
        return { handled: true, messages: lines };
    }
    const catalogId = args.trim().toLowerCase();
    const catalogEntry = getCatalogEntry(catalogId);
    if (catalogEntry && state.setupProvider) {
        await state.setupProvider(catalogId);
        return { handled: true, messages: [], deferInputFocus: true };
    }
    const resolved = findProviderConfig(args) ?? getProviderByName(args);
    if (!resolved) {
        return {
            handled: true,
            messages: [
                `Unknown profile "${args}".`,
                "Use /provider to browse catalog, or /provider <catalog-id> (e.g. google, openai).",
            ],
        };
    }
    const provider = resolveProvider(resolved);
    state.setActiveConfig(resolved, provider);
    lines.push(`Switched to "${resolved.name}" (${resolved.provider}/${resolved.model})`);
    return { handled: true, messages: lines };
}
function handleSession(state) {
    const { session, activeConfig, toolCount } = state;
    const divinity = session.activeDivinity;
    const lines = [
        `Provider: ${activeConfig.name} (${activeConfig.provider}/${activeConfig.model})`,
        `Messages: ${session.messages.length}`,
        `Tool results: ${session.toolResults.length}`,
        `History turns: ${session.conversationHistory.length}`,
        `Tools loaded: ${toolCount}`,
    ];
    if (divinity) {
        const role = divinity.role ? ` · ${divinity.role}` : "";
        const pillar = divinity.pillar ? ` · ${divinity.pillar}` : "";
        lines.push(`Divinity: ${divinity.name}${role}${pillar}`);
    }
    else {
        lines.push("Divinity: (none — BLXCKCHAT default)");
    }
    return { handled: true, messages: lines };
}
async function handleAuth(args, state) {
    const sub = args.trim().toLowerCase();
    if (!sub) {
        if (state.openAuthPicker) {
            state.openAuthPicker();
            return { handled: true, messages: [], deferInputFocus: true };
        }
    }
    const resolvedSub = sub || "status";
    if (state.authActions) {
        switch (resolvedSub) {
            case "status":
                return { handled: true, messages: await state.authActions.status() };
            case "login":
                return {
                    handled: true,
                    messages: await state.authActions.login(),
                    deferInputFocus: true,
                };
            case "logout":
                return { handled: true, messages: await state.authActions.logout() };
            case "refresh":
                return { handled: true, messages: await state.authActions.refresh() };
            default:
                return {
                    handled: true,
                    messages: [
                        "Usage: /auth · /auth login · /auth logout · /auth refresh",
                        "Same device flow as: jexxxus auth login",
                    ],
                };
        }
    }
    switch (resolvedSub) {
        case "status":
            return {
                handled: true,
                messages: formatAuthStatusLines(loadAuthCredentials({ quiet: true })),
            };
        case "login": {
            try {
                const creds = await runInteractiveDeviceLogin();
                saveCredentials(creds);
                return {
                    handled: true,
                    messages: [`Signed in as ${creds.email}`, "Gateway: secure.jexxx.us"],
                };
            }
            catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                return { handled: true, messages: [`Login failed: ${msg}`] };
            }
        }
        case "logout": {
            const creds = loadAuthCredentials({ quiet: true });
            if (!creds) {
                return { handled: true, messages: ["Not signed in to JEXXXUS."] };
            }
            const ok = await promptYesNo("Revoke CLI access and delete stored credentials?");
            if (!ok) {
                return { handled: true, messages: ["Logout cancelled."] };
            }
            deleteCredentials();
            return {
                handled: true,
                messages: ["Signed out. Run /auth login or jexxxus auth login."],
            };
        }
        case "refresh": {
            const creds = loadAuthCredentials({ quiet: true });
            if (!creds) {
                return { handled: true, messages: ["Not signed in. Use /auth login first."] };
            }
            try {
                const refreshed = await refreshAccessTokenViaServer(creds.refreshToken);
                saveCredentials(refreshed);
                return { handled: true, messages: [`Token refreshed for ${refreshed.email}.`] };
            }
            catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                return { handled: true, messages: [`Refresh failed: ${msg}`, "Try /auth login."] };
            }
        }
        default:
            return {
                handled: true,
                messages: [
                    "Usage: /auth · /auth login · /auth logout · /auth refresh",
                    "Same device flow as: jexxxus auth login",
                ],
            };
    }
}
async function handleDivinities(args, state) {
    const trimmed = args.trim().toLowerCase();
    if (!args) {
        if (state.openDivinityPicker) {
            state.openDivinityPicker();
            return { handled: true, messages: [], deferInputFocus: true };
        }
        const personas = listDivinityPersonas();
        if (personas.length === 0) {
            return {
                handled: true,
                messages: [
                    "No Divinities vault found.",
                    "Set JEXXXUS_OBSIDIAN_PERSONAS_PATH (or DIVINITIES_VAULT_PATH) to jexxx.us-obsidian/Divinities",
                ],
            };
        }
        const lines = [
            `Divinities loaded: ${personas.length} personas`,
            "Use /divinities to open picker, or /divinities <name>",
            "",
        ];
        for (const p of personas.slice(0, 16)) {
            const role = p.role ? ` — ${p.role}` : "";
            lines.push(`  ${p.name}${role}`);
        }
        if (personas.length > 16) {
            lines.push(`  … and ${personas.length - 16} more`);
        }
        return { handled: true, messages: lines };
    }
    if (trimmed === "clear" || trimmed === "off" || trimmed === "none") {
        clearActiveDivinity(state.session);
        state.onDivinityActivated?.();
        return { handled: true, messages: [formatDivinityClearedMessage()] };
    }
    const match = findDivinityPersona(args);
    if (!match) {
        return {
            handled: true,
            messages: [
                `No divinity match for "${args}".`,
                "Try /divinities to browse, or /divinities clear to reset.",
            ],
        };
    }
    activateDivinityPersona(state.session, match);
    state.onDivinityActivated?.();
    return { handled: true, messages: [formatDivinityActivationMessage(match)] };
}
export async function dispatchSlashCommand(line, state) {
    const { command, args } = parseSlashInput(line);
    if (!command) {
        return {
            handled: true,
            messages: [`Unknown command. ${formatSlashHelp()}`],
        };
    }
    switch (command) {
        case "help":
            return { handled: true, messages: [formatSlashHelp()] };
        case "exit":
            return { handled: true, messages: ["Goodbye."], exit: true };
        case "reset":
            state.session.conversationHistory = [];
            state.session.messages = [];
            state.session.toolResults = [];
            state.session.thinkingBlocks = [];
            return { handled: true, messages: ["Conversation history cleared."] };
        case "chrome": {
            if (state.copyChromeDigest) {
                const { path, copied } = await state.copyChromeDigest();
                return {
                    handled: true,
                    messages: [
                        copied
                            ? `Chrome digest copied (${path})`
                            : `Chrome digest written to ${path}`,
                    ],
                };
            }
            const liveCreds = loadAuthCredentials({ quiet: true });
            const liveAuth = liveCreds?.email ?? "not authenticated";
            const providerLabel = `${state.activeConfig.provider}/${state.activeConfig.model}`;
            const chrome = buildChromeDigestPlain({
                topBarModel: providerLabel,
                authEmail: liveAuth,
                toolCount: state.toolCount,
                heroSubtitle: formatHeroSubtitle({
                    authLabel: liveCreds?.fullName?.trim() || liveAuth,
                    toolCount: state.toolCount,
                    providerLabel,
                }),
                heroHint: formatHeroHint(),
                statusBar: "(readline mode)",
                inputValue: "",
                divinity: state.session.activeDivinity?.name ?? null,
            });
            const path = writeChromeDigest(chrome);
            const copied = await copyToClipboard(chrome);
            return {
                handled: true,
                messages: [
                    copied ? `Chrome digest copied (${path})` : `Chrome digest written to ${path}`,
                    "",
                    chrome,
                ],
            };
        }
        case "copy": {
            const { path, copied } = await state.copySnapshot();
            return {
                handled: true,
                messages: [
                    copied
                        ? `TUI copied to clipboard (${path})`
                        : `TUI snapshot written to ${path}`,
                ],
            };
        }
        case "save": {
            const path = exportSessionToFile(state.session);
            return { handled: true, messages: [`Session exported to ${path}`] };
        }
        case "model":
            return handleModel(args, state);
        case "provider":
            return handleProvider(args, state);
        case "session":
            return handleSession(state);
        case "auth":
            return handleAuth(args, state);
        case "account":
            return handleAccount(args);
        case "divinities":
            return handleDivinities(args, state);
        case "update": {
            const info = await checkForUpdate({ force: true });
            if (!info.latestVersion) {
                return {
                    handled: true,
                    messages: [
                        `Current version: v${info.currentVersion} (${info.installMethod}).`,
                        "Could not reach GitHub to check for updates right now.",
                    ],
                };
            }
            if (!info.updateAvailable) {
                return {
                    handled: true,
                    messages: [`✓ JEXXXUS CLI v${info.currentVersion} is up to date.`],
                };
            }
            return {
                handled: true,
                messages: [
                    `✦ Update available: v${info.currentVersion} → v${info.latestVersion}`,
                    `Exit BLXCKCHAT (/exit) and run \`jexxxus update\` to upgrade cleanly.`,
                    `Release: ${info.releaseUrl}`,
                ],
            };
        }
        default:
            return {
                handled: true,
                messages: [`Unknown command "/${command}". Type /help for commands.`],
            };
    }
}
//# sourceMappingURL=handler.js.map