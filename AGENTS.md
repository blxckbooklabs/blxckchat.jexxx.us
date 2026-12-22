# DOX framework - blxckchat.jexxx.us

## 1. Purpose

Encrypted and theme-harmonized AI Chat Interface for the JEXXXUS Ecosystem (`blxckchat.jexxx.us`). It serves as the gateway for devotees interacting with Luna Verde and Xena Azul AI personas, providing pricing tier upgrades and multi-model AI routing.

## 2. Ownership

Owned by the JEXXXUS Ecosystem team (Supreme Authority).

## 3. Local Contracts

- **Framework**: Built on Next.js 16.1.6, React 19.2.4, Motion 12.34.3, and Tailwind CSS v4.2.0.
- **AI Providers & Models**: Platform-native AI is the default for signed-in users: **xAI Grok** (`XAI_API` / `XAI_API_KEY`, default `grok-4-fast`), **Venice AI** (`VENICE_AI_API` / `VENICE_API_KEY`, default `zai-org-glm-5-2`), and **Abliteration** (`ABLITERATION_API`, `https://api.abliteration.ai/v1`, default `abliterated-model-large-flash`). Server keys only; users never enter one. BYOK (25+ models across 10+ providers) remains available in JEXXXUS | CLI for power users, not in the signed-in web UI.
- **Authentication**: Clerk OAuth with Vercel Edge runtime compatibility. Sharing session cookies automatically across `*.jexxx.us` subdomains.
- **Database Schema**: Chat history and project domains are stored in public schema tables:
  - `public.blxckchat_projects`
  - `public.blxckchat_chats`
  - `public.blxckchat_user_settings` (for BYOK settings persistence)
- **Monetization**: Unified 2-tier JEXXXUS model: **Free Forever (\$0)** → **Devotee (\$27/mo, all-inclusive stack)** with platform-native xAI Grok + Venice AI inference via `lib/devotee-entitlement.ts` (`DEVOTEE_PRICE_USD = 27`; grandfathers legacy Mistress/Concu-bae-bae/Mid-Wife tiers; BYOK is CLI-only). Signed-in web/Mini never ask for an API key — native keys resolve server-side (`XAI_API`/`XAI_API_KEY`, `VENICE_AI_API`/`VENICE_API_KEY`). `JEXXXUS_EARLY_ACCESS` defaults to open (all signed-in users get native Devotee AI until billing launches; set `false`/`0`/`off` to re-enable the paywall). **XDMIN** Clerk ID `user_3AH8ufbCQvjfxL0RkA75RDDGYsy` is always Devotee/super-admin (hardcoded in `lib/super-admin.ts`); additional IDs via `JEXXXUS_SUPER_ADMIN_CLERK_IDS`. If plan is devotee but server keys are missing, APIs return 503 with a keys-missing message (not a fake upgrade wall).
- **Ecosystem Integration**: Vendors `jexxxus-cli` under `vendor/jexxxus-cli` for runtime imports inside `/api/agent` and `/api/mini/agent` (Kingdom Agent: VEIL, TV, Bible, Law, Docs, signed-in vault CRUD). Run `scripts/sync-vendor-cli.sh` to keep CLI runtime in parity. Mini and full chat both resolve native server credentials first and fall back to BYOK only when no native plan exists; BYOK key headers remain accepted for CLI/legacy clients.
- **Call Notes Endpoint**: `/api/mini/call-summary` (Devotee-only, CORS allowlisted for `dxsh.blxckbook.jexxx.us`) turns raw call transcripts into Markdown notes for BLXCKBOOK contact vaults. No tools, `maxOutputTokens: 800`.
- **Account CRUD**: The Kingdom Agent (`lib/kingdom-agent/`) provides Clerk account-level CRUD for BLXCKBOOK/NXT via the CLI tool registry (`buildToolRegistry({includeAccountQuery: true})`). Two session paths:
  - **Cookie path** (`resolveWebAccountSession`): Reads `__session` cookie, refreshes on each Supabase call via `getServerSessionToken()`
  - **Bearer path** (`resolveWebAccountSessionFromRequest`): Re-verifies the stored JWT via `verifyToken()` on each Supabase call; returns `null` if expired to force re-auth
- **Session type** (`AuthenticatedAccountSession`): Three RLS-scoped Supabase clients (`blxckbook`→api schema, `nxt`→public schema, `tv`→api schema), matching CLI and API exactly
- **Operator Snapshot**: The vendored CLI operator identity includes BLXCKCHAT project/recent-chat context. It queries `blxckbook` (api schema) first, then falls back to `nxt` (public schema) because the web app writes `public.blxckchat_*` while the monorepo migration also defines `api.blxckchat_*`.
- **Aesthetic**: Strictly adheres to the JEXXXUS visual identity system. Accent colors must utilize the brand pink (#ec4899/#db2777), Syncopate for headings/nav, IBM Plex Sans for body text, and VT323/Pinyon Script for specific branding accents. Orange, green, or purple accents are forbidden. Theme toggling cookie `jexxxus-theme` must sync real-time across the ecosystem.
- **SEO & AEO**: Configured with dynamic `robots.ts` and `sitemap.ts` under `/app`. Meta description and structured JSON-LD data are kept optimized.
- **Vercel Analytics + flags**: `<Analytics />` (`@vercel/analytics/next`) and `<FlagValues />` (`flags/react`) mounted in `app/layout.tsx`; flag `blxckchat-new-navigation` declared in `flags.ts` (default off). Signed-in chat sends `chat_message_sent` (provider + attachment count only, no message content/PII) via `lib/web-analytics.ts`; `lib/analytics.ts` remains the Supabase Divinity Analytics module.

## 4. Work Guidance

- Refer to the global `AGENTS.md` in the root repository for all spelling rules and branding constraints (e.g. `JEXXXUS`, `BLXCKBOOK`, `wing6` lowercase).
- Master style hub: Obsidian `JEXXXUS/08-branding/JEXXXUS Style Guide Index.md`
- **Auto-Git Policy (binding)**: After every work session, update Obsidian docs in `jexxx.us-obsidian/` and push ALL touched repositories to GitHub.
- **Dependency Auto-Update Policy (binding, hyper-secure)**: Fail-closed patch/minor within existing ranges only (no majors, no `audit fix --force`, no new direct deps, no major-forcing overrides; lockfile diff-gate + typecheck required). See `jexxx.us-obsidian/JEXXXUS/00-root/Dependency-Auto-Update-Policy.md`.

## 5. Verification

- Run `pnpm run build` to verify Next.js compilations build successfully.
- Check Clerk authentication and Supabase database interactions before finalizing changes.

## 6. Child DOX Index

- (None)
