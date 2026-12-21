/** Unwrap AI SDK / provider errors into a safe user-visible message without leaking raw upstream bodies. */
export function formatKingdomAgentError(
  err: unknown,
  provider?: string,
  model?: string,
): string {
  const prefix =
    provider && model ? `${provider} (${model}): ` : "";

  if (err instanceof Error) {
    const extended = err as Error & {
      statusCode?: number;
      responseBody?: string;
      data?: { error?: { message?: string } };
    };
    const rawMessage = extended.data?.error?.message || extended.message || "AI request failed";
    const status =
      typeof extended.statusCode === "number" ? extended.statusCode : undefined;

    if (
      /generate_content_free_tier_requests|RESOURCE_EXHAUSTED|quota exceeded/i.test(
        rawMessage,
      ) &&
      (provider?.toLowerCase().includes("gemini") || /gemini/i.test(model ?? ""))
    ) {
      return `${prefix}Your BYOK Google AI Studio API key hit its Free Tier daily request limit for this model (preview models are capped at 20 req/day on Free Tier, separate from Antigravity/Workspace credits). Switch to gemini-2.5-flash in the header model picker or link a paid billing account in Google AI Studio.`;
    }

    if (status === 401 || status === 403) {
      return `${prefix}Provider authentication failed [HTTP ${status}].`;
    }
    if (status === 429) {
      return `${prefix}Provider rate limit reached [HTTP 429]. Please try again shortly.`;
    }
    if (status && status >= 500) {
      return `${prefix}Upstream provider is temporarily unavailable [HTTP ${status}].`;
    }
    return `${prefix}AI request failed${status ? ` [HTTP ${status}]` : ""}. Please try again.`;
  }

  return `${prefix}AI request failed. Please try again.`;
}