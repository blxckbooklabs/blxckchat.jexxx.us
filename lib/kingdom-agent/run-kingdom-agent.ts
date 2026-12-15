import { ToolLoopAgent, stepCountIs } from "ai";
import {
  normalizeMessagesForAiSdk,
  type IncomingChatMessage,
} from "@/lib/chat-message-normalizer";
import { buildKingdomAiTools } from "@/lib/kingdom-agent/ai-tools";
import {
  buildKingdomSystemPrompt,
  extractHistoryContext,
} from "@/lib/kingdom-agent/build-prompt";
import { formatKingdomAgentError } from "@/lib/kingdom-agent/format-agent-error";
import { loadCliModule } from "@/lib/kingdom-agent/cli-loader";
import { createKingdomModel, type AgentProvider } from "@/lib/kingdom-agent/providers";
import type { AuthenticatedAccountSession } from "@/lib/kingdom-agent/types";
import { repairKingdomToolCall } from "@/lib/kingdom-agent/repair-tool-call";
import { stripSpicyCanon } from "@/lib/spicy-mode";

export interface KingdomAgentProgressEvent {
  label: string;
  detail?: string;
}

export interface RunKingdomAgentInput {
  session: AuthenticatedAccountSession;
  messages: IncomingChatMessage[];
  provider: AgentProvider;
  apiKey: string;
  model?: string;
  mode?: "venus" | "innocent";
  projectInstructions?: string;
  globalInstructions?: string;
  /** Mini embed — tighter step budget and instant response stream. */
  surface?: "web" | "mini";
  /** Connection the user selected for this message, if any. */
  connectionContactId?: string;
  onProgress?: (event: KingdomAgentProgressEvent) => void;
}

export interface RunKingdomAgentResult {
  text: string;
  provider: string;
  model: string;
  steps: number;
}

const TYPEWRITER_CHUNK = 4;
const TYPEWRITER_DELAY_MS = 6;

function lastUserText(messages: IncomingChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role !== "user") continue;
    const c = messages[i].content;
    if (typeof c === "string") return c;
    if (Array.isArray(c)) {
      return c
        .filter((p) => p.type === "text")
        .map((p) => p.text)
        .join(" ");
    }
  }
  return "";
}

async function createKingdomToolLoopAgent(input: RunKingdomAgentInput) {
  const {
    session,
    messages,
    provider,
    apiKey,
    model,
    mode = "venus",
    projectInstructions = "",
    globalInstructions = "",
    surface = "web",
  } = input;
  const isMini = surface === "mini";

  const { model: aiModel, providerName, selectedModel } = createKingdomModel(
    provider,
    apiKey,
    model ?? "",
  );

  let personaPrompt = projectInstructions;
  if (mode === "innocent") {
    personaPrompt = stripSpicyCanon(personaPrompt);
  }
  if (globalInstructions) {
    personaPrompt = `[GLOBAL EMPIRE RULES]\n${globalInstructions}\n\n${personaPrompt}`;
  }

  const userPrompt = lastUserText(messages);

  const systemPrompt = await buildKingdomSystemPrompt({
    userPrompt,
    personaSystemPrompt: personaPrompt || undefined,
    conversationHistory: isMini ? "" : await extractHistoryContext(messages),
    session,
    surface,
    connectionContactId: input.connectionContactId,
  });

  const aiMessages = normalizeMessagesForAiSdk(messages, provider, selectedModel);
  const tools = await buildKingdomAiTools(session);

  const agent = new ToolLoopAgent({
    model: aiModel,
    tools: tools ?? {},
    instructions: systemPrompt,
    maxRetries: providerName.toLowerCase().includes("gemini") ? 0 : 1,
    stopWhen: stepCountIs(isMini ? 4 : 8),
    experimental_repairToolCall: repairKingdomToolCall,
    onStepFinish: (step) => {
      if (!input.onProgress) return;
      const toolCalls = (step as { toolCalls?: Array<{ toolName?: string }> }).toolCalls ?? [];
      if (toolCalls.length > 0) {
        for (const tc of toolCalls) {
          const name = (tc.toolName || "tool").replace(/_/g, " ");
          input.onProgress({
            label: `Used ${name}`,
            detail: `${providerName} · ${selectedModel}`,
          });
        }
      } else {
        const reasoning = (step as { reasoningText?: string }).reasoningText;
        input.onProgress({
          label: reasoning ? "Synthesizing reasoning" : "Formulating response",
          detail: reasoning ? reasoning.slice(0, 120) : `${providerName} · ${selectedModel}`,
        });
      }
    },
  });

  return {
    mode: "tool-loop" as const,
    agent,
    aiMessages,
    providerName,
    selectedModel,
  };
}

export async function runKingdomAgent(
  input: RunKingdomAgentInput,
): Promise<RunKingdomAgentResult> {
  const sessionMod = await loadCliModule<{
    runWithAccountSession?: <T>(
      resolver: () => Promise<{ ok: true; session: AuthenticatedAccountSession }>,
      fn: () => Promise<T>,
    ) => Promise<T>;
  }>("lib/account-data/session.js");

  const execute = async (): Promise<RunKingdomAgentResult> => {
    const prepared = await createKingdomToolLoopAgent(input);
    const { providerName, selectedModel } = prepared;

    try {
      const result = await prepared.agent.generate({
        messages: prepared.aiMessages as never,
      });

      return {
        text: result.text || "♡ Task complete.",
        provider: providerName,
        model: selectedModel,
        steps: result.steps?.length ?? 0,
      };
    } catch (err) {
      throw new Error(formatKingdomAgentError(err, providerName, selectedModel));
    }
  };

  if (typeof sessionMod.runWithAccountSession === "function") {
    return sessionMod.runWithAccountSession(
      async () => ({ ok: true, session: input.session }),
      execute,
    );
  }
  return execute();
}

/**
 * Run the full tool loop (generate), then stream the answer to the client in
 * small chunks for a typewriter effect. ToolLoopAgent.stream() often yields an
 * empty textStream after tool steps — generate is authoritative.
 */
/** Single-chunk stream — no artificial typewriter delay (Mini / fast path). */
export function buildKingdomAgentInstantStream(text: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const body = text.trim() || "♡ Task complete.";
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(body));
      controller.close();
    },
  });
}

/** Emit incremental deltas — clients append chunks (consumeTextStream). */
export function buildKingdomAgentTypewriterStream(text: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const body = text.trim() || "♡ Task complete.";

  return new ReadableStream({
    async start(controller) {
      let cursor = 0;
      while (cursor < body.length) {
        const next = Math.min(cursor + TYPEWRITER_CHUNK, body.length);
        controller.enqueue(encoder.encode(body.slice(cursor, next)));
        cursor = next;
        if (cursor < body.length) {
          await new Promise((resolve) => setTimeout(resolve, TYPEWRITER_DELAY_MS));
        }
      }
      controller.close();
    },
  });
}

export async function runKingdomAgentStreamResponse(
  input: RunKingdomAgentInput,
  headers: Record<string, string> = {},
): Promise<Response> {
  if (input.surface === "mini") {
    const result = await runKingdomAgent(input);
    const streamBody = buildKingdomAgentInstantStream(result.text);
    return new Response(streamBody, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Provider": result.provider,
        "X-Model": result.model,
        "X-BLXCKCHAT-Agent": "kingdom",
        ...headers,
      },
    });
  }

  const encoder = new TextEncoder();
  const streamBody = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emitProgress = (event: KingdomAgentProgressEvent) => {
        try {
          controller.enqueue(
            encoder.encode(`\x1e${JSON.stringify({ type: "progress", ...event })}\n`),
          );
        } catch {
          /* ignore */
        }
      };

      emitProgress({
        label: `Computing with ${input.provider}${input.model ? ` (${input.model})` : ""}`,
      });

      try {
        const result = await runKingdomAgent({
          ...input,
          onProgress: emitProgress,
        });
        const body = result.text.trim() || "♡ Task complete.";
        let cursor = 0;
        while (cursor < body.length) {
          const next = Math.min(cursor + TYPEWRITER_CHUNK, body.length);
          controller.enqueue(encoder.encode(body.slice(cursor, next)));
          cursor = next;
          if (cursor < body.length) {
            await new Promise((resolve) => setTimeout(resolve, TYPEWRITER_DELAY_MS));
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Agent stream failed";
        controller.enqueue(encoder.encode(`💕 Oops: ${msg}`));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(streamBody, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Provider": input.provider,
      "X-Model": input.model || "",
      "X-BLXCKCHAT-Agent": "kingdom",
      ...headers,
    },
  });
}