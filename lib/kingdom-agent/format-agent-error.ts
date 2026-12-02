/** Unwrap AI SDK / provider errors into a user-visible message with HTTP context. */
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
    let message = extended.message || "AI request failed";
    if (extended.data?.error?.message) {
      message = extended.data.error.message;
    }
    const status =
      typeof extended.statusCode === "number" ? extended.statusCode : undefined;
    const body =
      typeof extended.responseBody === "string"
        ? extended.responseBody.slice(0, 280)
        : undefined;
    if (
      /generate_content_free_tier_requests|RESOURCE_EXHAUSTED|quota exceeded/i.test(
        message,
      ) &&
      (provider?.toLowerCase().includes("gemini") || /gemini/i.test(model ?? ""))
    ) {
      return `${prefix}Your BYOK Google AI Studio API key hit its Free Tier daily request limit for this model (preview models are capped at 20 req/day on Free Tier, separate from Antigravity/Workspace credits). Switch to gemini-2.5-flash in the header model picker or link a paid billing account in Google AI Studio.`;
    }
    if (status || body) {
      return `${prefix}${message}${status ? ` [HTTP ${status}]` : ""}${body ? ` — ${body}` : ""}`;
    }
    return `${prefix}${message}`;
  }

  return `${prefix}${String(err)}`;
}