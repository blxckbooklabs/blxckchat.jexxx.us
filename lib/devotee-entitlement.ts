import { clerkClient } from "@clerk/nextjs/server";
import { resolveLatestNativeModel } from "@/lib/native-model-resolver";
import {
  isSuperAdminClerkUser,
  XDMIN_CLERK_USER_ID,
} from "@/lib/super-admin";

export type JexxxusPlan = "free" | "devotee";

export const DEVOTEE_PRICE_USD = 27;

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
  provider: "grok" | "venice";
  model: string;
  apiKey: string;
}

export interface NativeBlxckchatRoutePlan {
  primary: NativeCredentialEntry;
  fallback: NativeCredentialEntry | null;
}

export function getXaiServerKey(): string {
  return (process.env.XAI_API || process.env.XAI_API_KEY || "").trim();
}

export function getVeniceServerKey(): string {
  return (process.env.VENICE_AI_API || process.env.VENICE_API_KEY || "").trim();
}

export function hasNativeServerKeys(): boolean {
  return Boolean(getXaiServerKey() || getVeniceServerKey());
}

/** Early access: landing copy says every tier is free until billing launches. */
function isEarlyAccessOpen(): boolean {
  const raw = (process.env.JEXXXUS_EARLY_ACCESS ?? "true").trim().toLowerCase();
  return raw !== "false" && raw !== "0" && raw !== "off";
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
  preferredProvider?: "grok" | "venice" | null,
): Promise<NativeBlxckchatRoutePlan | null> {
  const xaiKey = getXaiServerKey();
  const veniceKey = getVeniceServerKey();
  if (!xaiKey && !veniceKey) return null;

  const plan = await resolveUserPlan(userId);
  if (plan !== "devotee") return null;

  const [grokModel, veniceModel] = await Promise.all([
    xaiKey ? resolveLatestNativeModel("grok", xaiKey) : Promise.resolve(""),
    veniceKey
      ? resolveLatestNativeModel("venice", veniceKey)
      : Promise.resolve(""),
  ]);

  const preferVenice = preferredProvider === "venice" && Boolean(veniceKey);

  if (!preferVenice && xaiKey) {
    return {
      primary: { provider: "grok", model: grokModel, apiKey: xaiKey },
      fallback: veniceKey
        ? { provider: "venice", model: veniceModel, apiKey: veniceKey }
        : null,
    };
  }

  return {
    primary: { provider: "venice", model: veniceModel, apiKey: veniceKey },
    fallback: xaiKey
      ? { provider: "grok", model: grokModel, apiKey: xaiKey }
      : null,
  };
}

/** Backwards-compatible helper returning the primary native credential. */
export async function resolveNativeBlxckchatCredentials(
  userId: string,
): Promise<NativeCredentialEntry | null> {
  const routePlan = await resolveNativeBlxckchatPlan(userId);
  return routePlan?.primary ?? null;
}
