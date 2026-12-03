export interface StreamProgressEvent {
  label: string;
  detail?: string;
}

/**
 * Consume a plain-text streaming HTTP response (AI SDK toTextStreamResponse),
 * extracting optional `\x1e{"type":"progress",...}\n` control frames emitted
 * by the Kingdom Agent as it computes steps.
 */
export async function consumeTextStream(
  response: Response,
  onPartial: (text: string) => void,
  onProgress?: (event: StreamProgressEvent) => void,
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error("No response stream available");
  }

  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";

  const flushBuffer = (final: boolean) => {
    while (true) {
      const idx = buffer.indexOf("\x1e");
      if (idx === -1) {
        if (final && buffer) {
          full += buffer;
          buffer = "";
          onPartial(full);
        } else if (buffer && !buffer.endsWith("\x1e")) {
          full += buffer;
          buffer = "";
          onPartial(full);
        }
        break;
      }
      if (idx > 0) {
        full += buffer.slice(0, idx);
        buffer = buffer.slice(idx);
        onPartial(full);
      }
      const nl = buffer.indexOf("\n");
      if (nl === -1) {
        if (final) {
          buffer = "";
        }
        break;
      }
      const frame = buffer.slice(1, nl);
      buffer = buffer.slice(nl + 1);
      try {
        const parsed = JSON.parse(frame) as {
          type?: string;
          label?: string;
          detail?: string;
        };
        if (parsed.type === "progress" && parsed.label && onProgress) {
          onProgress({ label: parsed.label, detail: parsed.detail });
        }
      } catch {
        /* ignore malformed frame */
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    flushBuffer(false);
  }

  buffer += decoder.decode();
  flushBuffer(true);
  return full;
}

/** Parse JSON error bodies when a stream request failed before streaming. */
export async function parseAgentErrorResponse(
  response: Response,
): Promise<never> {
  const raw = await response.text();
  let message = raw || `Request failed (${response.status})`;
  try {
    const data = JSON.parse(raw) as { message?: string; error?: string };
    message = data.message || data.error || message;
  } catch {
    // keep raw text
  }
  throw new Error(message);
}