import { NextResponse } from "next/server";
import { generateText } from "ai";
import { getServerUserIdFromRequest } from "@/lib/serverAuth";
import { resolveNativeBlxckchatPlan } from "@/lib/devotee-entitlement";
import { miniCorsHeaders, miniOptionsResponse } from "@/lib/mini-cors";
import { createKingdomModel } from "@/lib/kingdom-agent/providers";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

const BIO_SYSTEM_PROMPT = [
  "You write short, warm, first-person profile bios for a private relationship app (BLXCKBOOK).",
  "Use ONLY the facts supplied about the user. Never invent names, jobs, locations, or details.",
  "Write 2-4 sentences in Markdown, confident and natural, no hashtags, no emojis unless the user's own text uses them.",
  "Never include phone numbers or email addresses.",
  "Return only the bio text, no preamble.",
].join("\n");

export async function OPTIONS(req: Request) {
  return miniOptionsResponse(req);
}

export async function POST(req: Request) {
  const cors = miniCorsHeaders(req.headers.get("origin"));

  const userId = await getServerUserIdFromRequest(req);
  if (!userId) {
    return NextResponse.json(
      { error: "Unauthorized", message: "Sign in with the same Clerk account as BLXCKCHAT." },
      { status: 401, headers: cors },
    );
  }

  const rl = checkRateLimit(`mini-generate-bio:${userId}`, 15, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "Too many bio requests. Please try again shortly." },
      { status: 429, headers: { ...cors, "Retry-After": String(rl.retryAfterSeconds) } },
    );
  }

  let body: {
    displayName?: string;
    pronouns?: string;
    vibe?: string;
    datingPreferences?: string;
    relationshipStatus?: string;
    interests?: string[];
    socialPlatforms?: string[];
    existingBio?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400, headers: cors });
  }

  const facts: string[] = [];
  if (body.displayName) facts.push(`Name: ${body.displayName}`);
  if (body.pronouns) facts.push(`Pronouns: ${body.pronouns}`);
  if (body.vibe) facts.push(`Vibe: ${body.vibe}`);
  if (body.relationshipStatus) facts.push(`Relationship status: ${body.relationshipStatus}`);
  if (body.datingPreferences) facts.push(`Dating preferences: ${body.datingPreferences}`);
  if (body.interests?.length) facts.push(`Interests: ${body.interests.slice(0, 20).join(", ")}`);
  if (body.socialPlatforms?.length) facts.push(`Active on: ${body.socialPlatforms.slice(0, 10).join(", ")}`);
  if (body.existingBio?.trim()) facts.push(`Existing bio draft to improve:\n${body.existingBio.slice(0, 1500)}`);

  if (facts.length < 2) {
    return NextResponse.json(
      { error: "NOT_ENOUGH_INFO", message: "Add a few details to your card first (vibe, interests, etc.)." },
      { status: 400, headers: cors },
    );
  }

  const nativePlan = await resolveNativeBlxckchatPlan(userId);
  if (!nativePlan) {
    return NextResponse.json(
      { error: "DEVOTEE_REQUIRED", message: "AI bio generation is included with Devotee ($27/mo)." },
      { status: 403, headers: cors },
    );
  }

  const attempts = [nativePlan.primary, ...(nativePlan.fallback ? [nativePlan.fallback] : [])];
  for (const attempt of attempts) {
    try {
      const { model } = createKingdomModel(attempt.provider, attempt.apiKey, attempt.model);
      const result = await generateText({
        model,
        system: BIO_SYSTEM_PROMPT,
        prompt: facts.join("\n"),
        maxOutputTokens: 400,
        temperature: 0.7,
      });
      const bio = result.text.trim();
      if (!bio) throw new Error("Empty bio");
      return NextResponse.json({ bio }, { headers: cors });
    } catch (error) {
      console.warn(`[Generate Bio] ${attempt.provider} failed:`, error instanceof Error ? error.message : error);
    }
  }

  return NextResponse.json(
    { error: "BIO_FAILED", message: "Could not generate a bio right now. Please try again." },
    { status: 502, headers: cors },
  );
}
