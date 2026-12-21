import { NextResponse } from "next/server";
import { generateText } from "ai";
import { getServerUserIdFromRequest } from "@/lib/serverAuth";
import { resolveNativeBlxckchatPlan } from "@/lib/devotee-entitlement";
import { miniCorsHeaders, miniOptionsResponse } from "@/lib/mini-cors";
import { createKingdomModel } from "@/lib/kingdom-agent/providers";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

const SUMMARY_SYSTEM_PROMPT = [
  "You are the private BLXCKBOOK call-notes engine for a Devotee's relationship vault.",
  "Summarize the supplied call transcript from the vault owner's perspective.",
  "Return concise GitHub-flavored Markdown with exactly these sections:",
  "### Highlights",
  "### Decisions & commitments",
  "### Follow-ups",
  "### Tone & sentiment",
  "Use only facts present in the transcript. Never invent names, dates, or promises.",
  "Keep the whole summary under 220 words. Do not include a title or preamble.",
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

  const rl = checkRateLimit(`mini-call-summary:${userId}`, 15, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "Too many summary requests. Please try again shortly." },
      { status: 429, headers: { ...cors, "Retry-After": String(rl.retryAfterSeconds) } },
    );
  }

  let body: {
    transcript?: string;
    contactNames?: string[];
    durationSec?: number;
    callType?: "audio" | "video";
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400, headers: cors });
  }

  const transcript = (body.transcript ?? "").trim();
  if (!transcript) {
    return NextResponse.json(
      { error: "EMPTY_TRANSCRIPT", message: "No transcript was captured for this call." },
      { status: 400, headers: cors },
    );
  }

  const nativePlan = await resolveNativeBlxckchatPlan(userId);
  if (!nativePlan) {
    return NextResponse.json(
      {
        error: "DEVOTEE_REQUIRED",
        message: "Call transcripts and AI notes are included with Devotee ($27/mo).",
      },
      { status: 403, headers: cors },
    );
  }

  const participants =
    body.contactNames?.filter((name) => name && name.trim()).slice(0, 12).join(", ") ||
    "Unknown participant";
  const durationLabel =
    typeof body.durationSec === "number" && body.durationSec > 0
      ? `${Math.floor(body.durationSec / 60)}m ${body.durationSec % 60}s`
      : "unknown duration";

  const prompt = [
    `Call type: ${body.callType ?? "audio"}`,
    `Duration: ${durationLabel}`,
    `Participants: ${participants}`,
    "Transcript:",
    transcript.slice(0, 24000),
  ].join("\n");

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
        system: SUMMARY_SYSTEM_PROMPT,
        prompt,
        maxOutputTokens: 800,
        temperature: 0.3,
      });
      const summary = result.text.trim();
      if (!summary) throw new Error("Empty summary returned");
      return NextResponse.json(
        {
          summary,
          provider: attempt.provider,
          model: attempt.model,
        },
        { headers: cors },
      );
    } catch (error) {
      console.warn(
        `[Call Summary] ${attempt.provider} failed:`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  return NextResponse.json(
    {
      error: "SUMMARY_FAILED",
      message: "Call notes summary could not be generated. The raw transcript is still saved.",
    },
    { status: 502, headers: cors },
  );
}
