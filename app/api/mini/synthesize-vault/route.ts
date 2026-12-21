import { NextResponse } from "next/server";
import { generateText } from "ai";
import { getServerUserIdFromRequest } from "@/lib/serverAuth";
import { resolveNativeBlxckchatPlan } from "@/lib/devotee-entitlement";
import { miniCorsHeaders, miniOptionsResponse } from "@/lib/mini-cors";
import { createKingdomModel } from "@/lib/kingdom-agent/providers";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

const SYNTHESIZE_SYSTEM_PROMPT = [
  "You are the BLXCKCHAT Master Context Vault synthesizer for JEXXXUS / BLXCKBOOK.",
  "Given a contact's existing Master Context notes, uploaded Markdown files (such as Granola notes or personal dossiers), and recent call summaries, produce a clean, unified, high-signal Master Context File.",
  "Preserve every concrete fact written by the user. Never invent details.",
  "Return GitHub-flavored Markdown with this exact structure:",
  "# <Contact Name> — Context Vault",
  "",
  "## Personality & Vibe",
  "- ...",
  "",
  "## Preferences & Favorites",
  "- ...",
  "",
  "## Communication Style",
  "- ...",
  "",
  "## Key Memories & Boundaries",
  "- ...",
  "",
  "## BLXCKCHAT Agent Notes",
  "- [AI] ...",
  "",
  "Rules:",
  "- Prefix any newly synthesized or inferred bullet (from uploaded files or call transcripts) with `[AI] ` so the UI can display an AI highlight badge.",
  "- Keep user-written bullets intact without `[AI] ` if they already existed in the master notes.",
  "- Be concise, scannable, and under 550 words.",
].join("\n");

export async function OPTIONS(req: Request) {
  return miniOptionsResponse(req);
}

export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  const cors = miniCorsHeaders(origin);

  const userId = await getServerUserIdFromRequest(req);
  if (!userId) {
    return NextResponse.json(
      { error: "Unauthorized", message: "Sign in with the same Clerk account as BLXCKCHAT." },
      { status: 401, headers: cors },
    );
  }

  const rl = checkRateLimit(`mini-synthesize-vault:${userId}`, 10, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "Too many synthesis requests. Please try again shortly." },
      { status: 429, headers: { ...cors, "Retry-After": String(rl.retryAfterSeconds) } },
    );
  }

  let body: {
    contactName?: string;
    existingNotes?: string;
    files?: Array<{ title?: string; filename?: string; isPinned?: boolean; content?: string }>;
    callSummaries?: Array<{ date?: string; summary?: string }>;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400, headers: cors });
  }

  const contactName = (body.contactName ?? "Contact").trim() || "Contact";
  const files = Array.isArray(body.files) ? body.files : [];
  const callSummaries = Array.isArray(body.callSummaries) ? body.callSummaries : [];
  const existingNotes = (body.existingNotes ?? "").trim();

  if (!existingNotes && files.length === 0 && callSummaries.length === 0) {
    return NextResponse.json(
      { error: "EMPTY_VAULT", message: "Upload at least one Markdown file or add notes first." },
      { status: 400, headers: cors },
    );
  }

  const nativePlan = await resolveNativeBlxckchatPlan(userId);
  if (!nativePlan) {
    return NextResponse.json(
      {
        error: "DEVOTEE_REQUIRED",
        message: "AI Master Context Vault synthesis is included with Devotee ($27/mo).",
      },
      { status: 403, headers: cors },
    );
  }

  const sections: string[] = [`Contact Name: ${contactName}`];
  if (existingNotes) {
    sections.push(`=== EXISTING MASTER NOTES ===\n${existingNotes.slice(0, 10000)}`);
  }
  if (files.length > 0) {
    const fileText = files
      .slice(0, 15)
      .map(
        (f, i) =>
          `--- File ${i + 1}: ${f.title || f.filename || "Untitled"}${f.isPinned ? " [PINNED]" : ""} ---\n${(f.content ?? "").slice(0, 4000)}`,
      )
      .join("\n\n");
    sections.push(`=== UPLOADED MARKDOWN FILES ===\n${fileText.slice(0, 18000)}`);
  }
  if (callSummaries.length > 0) {
    const callText = callSummaries
      .slice(0, 10)
      .map((c) => `--- Call (${c.date || "recent"}) ---\n${(c.summary ?? "").slice(0, 1500)}`)
      .join("\n\n");
    sections.push(`=== RECENT CALL SUMMARIES ===\n${callText.slice(0, 8000)}`);
  }

  const attempts = [nativePlan.primary, ...(nativePlan.fallback ? [nativePlan.fallback] : [])];

  for (const attempt of attempts) {
    try {
      const { model } = createKingdomModel(
        attempt.provider,
        attempt.apiKey,
        attempt.model,
      );
      const result = await generateText({
        model,
        system: SYNTHESIZE_SYSTEM_PROMPT,
        prompt: sections.join("\n\n"),
        maxOutputTokens: 1200,
        temperature: 0.3,
      });
      const masterMarkdown = result.text.trim();
      if (!masterMarkdown) throw new Error("Empty synthesis returned");
      return NextResponse.json(
        {
          masterMarkdown,
          provider: attempt.provider,
          model: attempt.model,
        },
        { headers: cors },
      );
    } catch (error) {
      console.warn(
        `[Synthesize Vault] ${attempt.provider} failed:`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  return NextResponse.json(
    {
      error: "SYNTHESIS_FAILED",
      message: "Master Context Vault synthesis failed. Please try again.",
    },
    { status: 502, headers: cors },
  );
}
