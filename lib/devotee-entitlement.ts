import { clerkClient } from "@clerk/nextjs/server";
import {
  resolveLatestNativeModel,
  type NativeProviderId,
} from "@/lib/native-model-resolver";
import {
  isSuperAdminClerkUser,
  XDMIN_CLERK_USER_ID,
} from "@/lib/super-admin";

export type JexxxusPlan = "free" | "devotee";

export const DEVOTEE_PRICE_USD = 27;

/**
 * Keep in sync with tv usePremiumStatus + dxsh chat-limits.
 * Canonical stack-wide signal: Clerk publicMetadata.plan = "devotee".
 */
const DEVOTEE_BETA_TESTER_USER_IDS = new Set([
  "user_3MtguWd5QBmJmlfMrlXFsfiwptn", // Justine Morris
]);

const GRANDFATHERED_PLANS = new Set([
  "devotee",
  "mistress",
  "concu-bae-bae",
  "concubaebae",
  "mid-wife",
  "midwife",
  "pro",
  "premium",
]);

export interface NativeCredentialEntry {
  provider: NativeProviderId;
  model: string;
  apiKey: string;
}

export interface NativeBlxckchatRoutePlan {
  primary: NativeCredentialEntry;
  fallback: NativeCredentialEntry | null;
}

function firstEnv(...names: string[]): string {
  for (const name of names) {
    const value = (process.env[name] ?? "").trim();
    if (value) return value;
  }
  return "";
}

/** Server-only xAI key. Accepts shared-org and project secret names. */
export function getXaiServerKey(): string {
  return firstEnv(
    "XAI_API",
    "XAI_API_KEY",
    "X_AI_API_KEY",
    "GROK_API_KEY",
    "xai_api",
    "xai_api_key",
  );
}

/** Server-only Venice key. Accepts shared-org and project secret names. */
export function getVeniceServerKey(): string {
  return firstEnv(
    "VENICE_AI_API",
    "VENICE_API_KEY",
    "VENICE_API",
    "venice_ai_api",
    "venice_api_key",
  );
}

/** Server-only Abliteration key. Accepts shared-org and project secret names. */
export function getAbliterationServerKey(): string {
  return firstEnv(
    "ABLITERATION_API",
    "ABLITERATION_API_KEY",
    "ABLIT_KEY",
    "abliteration_api",
    "abliteration_api_key",
  );
}

export function hasNativeServerKeys(): boolean {
  return Boolean(
    getXaiServerKey() || getVeniceServerKey() || getAbliterationServerKey(),
  );
}

/** Safe diagnostics — never returns secret values. */
export function nativeKeyPresence(): {
  xai: boolean;
  venice: boolean;
  abliteration: boolean;
  any: boolean;
} {
  const xai = Boolean(getXaiServerKey());
  const venice = Boolean(getVeniceServerKey());
  const abliteration = Boolean(getAbliterationServerKey());
  return { xai, venice, abliteration, any: xai || venice || abliteration };
}

/**
 * Strict Devotee gating by default so Free Forever users never consume
 * platform-native xAI / Venice inference credits. Only unlocks early access
 * when JEXXXUS_EARLY_ACCESS="true" is explicitly set in environment variables.
 */
function isEarlyAccessOpen(): boolean {
  const raw = (process.env.JEXXXUS_EARLY_ACCESS ?? "false").trim().toLowerCase();
  return raw === "true" || raw === "1" || raw === "on";
}

/**
 * Resolves whether a Clerk user has an active Devotee all-inclusive plan
 * (including grandfathered legacy Mistress / Concu-bae-bae / Mid-Wife tiers).
 * Super-admins and early-access signed-in users also resolve as devotee.
 */
export async function resolveUserPlan(userId: string): Promise<JexxxusPlan> {
  if (
    userId === XDMIN_CLERK_USER_ID ||
    isSuperAdminClerkUser(userId) ||
    DEVOTEE_BETA_TESTER_USER_IDS.has(userId) ||
    isEarlyAccessOpen()
  ) {
    return "devotee";
  }
  try {
    const client = await clerkClient();
    const user = await client.users.getUser(userId);
    const pub = (user.publicMetadata ?? {}) as Record<string, unknown>;
    const raw = String(pub.plan ?? pub.tier ?? pub.subscriptionTier ?? "")
      .trim()
      .toLowerCase();
    if (
      GRANDFATHERED_PLANS.has(raw) ||
      pub.devotee === true ||
      pub.isAdmin === true
    ) {
      return "devotee";
    }
  } catch (err) {
    console.warn("[Devotee] Could not resolve Clerk plan:", err);
  }
  return "free";
}

/**
 * Resolves platform-native BLXCKCHAT inference credentials:
 * - Primary: xAI Grok (`XAI_API` / `XAI_API_KEY`) — auto-pulled latest fast model
 * - Safe Fallback: Venice AI (`VENICE_AI_API` / `VENICE_API_KEY`) — auto-pulled latest GLM/open model
 *
 * When `allowSimulatedOverride` is true (e.g. off-platform contact simulation),
 * allows Devotee users (or server-configured native fallback) seamlessly.
 */
export async function resolveNativeBlxckchatPlan(
  userId: string,
  preferredProvider?: NativeProviderId | null,
): Promise<NativeBlxckchatRoutePlan | null> {
  const xaiKey = getXaiServerKey();
  const veniceKey = getVeniceServerKey();
  const abliterationKey = getAbliterationServerKey();
  if (!xaiKey && !veniceKey && !abliterationKey) return null;

  const plan = await resolveUserPlan(userId);
  if (plan !== "devotee") return null;

  const [grokModel, veniceModel, abliterationModel] = await Promise.all([
    xaiKey ? resolveLatestNativeModel("grok", xaiKey) : Promise.resolve(""),
    veniceKey
      ? resolveLatestNativeModel("venice", veniceKey)
      : Promise.resolve(""),
    abliterationKey
      ? resolveLatestNativeModel("abliteration", abliterationKey)
      : Promise.resolve(""),
  ]);

  const entries: Partial<Record<NativeProviderId, NativeCredentialEntry>> = {};
  if (xaiKey) entries.grok = { provider: "grok", model: grokModel, apiKey: xaiKey };
  if (veniceKey) entries.venice = { provider: "venice", model: veniceModel, apiKey: veniceKey };
  if (abliterationKey) {
    entries.abliteration = {
      provider: "abliteration",
      model: abliterationModel,
      apiKey: abliterationKey,
    };
  }

  const order: NativeProviderId[] =
    preferredProvider === "abliteration"
      ? ["abliteration", "grok", "venice"]
      : preferredProvider === "venice"
        ? ["venice", "grok", "abliteration"]
        : ["grok", "venice", "abliteration"];

  const available = order
    .map((id) => entries[id])
    .filter((entry): entry is NativeCredentialEntry => Boolean(entry));

  if (available.length === 0) return null;
  return {
    primary: available[0],
    fallback: available[1] ?? null,
  };
}

/** Backwards-compatible helper returning the primary native credential. */
export async function resolveNativeBlxckchatCredentials(
  userId: string,
): Promise<NativeCredentialEntry | null> {
  const routePlan = await resolveNativeBlxckchatPlan(userId);
  return routePlan?.primary ?? null;
}
