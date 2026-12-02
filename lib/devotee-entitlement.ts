import { clerkClient } from "@clerk/nextjs/server";

export type JexxxusPlan = "free" | "devotee";

export const DEVOTEE_PRICE_USD = 27;
export const NATIVE_BLXCKCHAT_PROVIDER = "grok" as const;
export const NATIVE_BLXCKCHAT_MODEL =
  process.env.BLXCKCHAT_NATIVE_MODEL?.trim() || "grok-4";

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

/**
 * Resolves whether a Clerk user has an active Devotee all-inclusive plan
 * (including grandfathered legacy Mistress / Concu-bae-bae / Mid-Wife tiers).
 */
export async function resolveUserPlan(userId: string): Promise<JexxxusPlan> {
  try {
    const client = await clerkClient();
    const user = await client.users.getUser(userId);
    const pub = (user.publicMetadata ?? {}) as Record<string, unknown>;
    const raw = String(pub.plan ?? pub.tier ?? pub.subscriptionTier ?? "")
      .trim()
      .toLowerCase();
    if (GRANDFATHERED_PLANS.has(raw) || pub.devotee === true || pub.isAdmin === true) {
      return "devotee";
    }
  } catch (err) {
    console.warn("[Devotee] Could not resolve Clerk plan:", err);
  }
  return "free";
}

/**
 * Returns server-side platform-native BLXCKCHAT inference credentials (xAI Grok)
 * when XAI_API_KEY is configured and the user is entitled to Devotee.
 */
export async function resolveNativeBlxckchatCredentials(userId: string): Promise<{
  provider: typeof NATIVE_BLXCKCHAT_PROVIDER;
  model: string;
  apiKey: string;
} | null> {
  const serverKey = process.env.XAI_API_KEY?.trim();
  if (!serverKey) return null;

  const plan = await resolveUserPlan(userId);
  if (plan !== "devotee") return null;

  return {
    provider: NATIVE_BLXCKCHAT_PROVIDER,
    model: NATIVE_BLXCKCHAT_MODEL,
    apiKey: serverKey,
  };
}
