import { track } from "@vercel/analytics";

/**
 * BLXCKCHAT — Vercel Web Analytics custom events + flag tracking.
 * Events are snake_case and never include PII or message content.
 */

type KnownEvent = "chat_message_sent";

const FLAGS = ["blxckchat-new-navigation"] as const;

export function trackEvent(
  event: KnownEvent,
  props: Record<string, string | number | undefined> = {},
): void {
  try {
    track(event, props, { flags: [...FLAGS] });
  } catch {
    // Analytics must never break chat.
  }
}
