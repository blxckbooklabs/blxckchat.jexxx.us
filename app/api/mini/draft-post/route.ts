import { NextResponse } from "next/server";
import { generateText } from "ai";
import { getServerUserIdFromRequest } from "@/lib/serverAuth";
import { resolveNativeBlxckchatPlan } from "@/lib/devotee-entitlement";
import { miniCorsHeaders, miniOptionsResponse } from "@/lib/mini-cors";
import { createKingdomModel } from "@/lib/kingdom-agent/providers";
import { assertSafeExternalUrl } from "@/lib/url-safety";
import { checkRateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

const DRAFT_POST_SYSTEM_PROMPT = [
  "You are BLXCKCHAT, drafting an authentic, engaging social feed post for a user on BLXCKBOOK (part of the JEXXXUS ecosystem).",
  "MODE 1 — ENHANCE EXISTING DRAFT: If the user already wrote text in their draft box, enhance, sharpen, and elevate what they already wrote while preserving their core message and voice (and weaving in any attached image/video context if present).",
  "MODE 2 — CREATE FROM MEDIA / SCRATCH: If the draft box is empty, get creative and generate an organic, magnetic post from scratch based on the attached image/video's actual visual details, mood, lighting, setting, or subject.",
  "Keep it concise (1-3 sentences), natural, and engaging. Avoid cringe hashtags or generic filler.",
  "Return ONLY the post text, with no quotes or preamble.",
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

  const rl = checkRateLimit(`mini-draft-post:${userId}`, 20, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "Too many draft requests. Please try again shortly." },
      { status: 429, headers: { ...cors, "Retry-After": String(rl.retryAfterSeconds) } },
    );
  }

  let body: {
    draft?: string;
    mediaUrl?: string;
    mediaKind?: "photo" | "video" | null;
    mediaTitle?: string;
    authorName?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400, headers: cors });
  }

  const nativePlan = await resolveNativeBlxckchatPlan(userId);
  if (!nativePlan) {
    return NextResponse.json(
      { error: "DEVOTEE_REQUIRED", message: "AI post drafting is included with Devotee ($27/mo)." },
      { status: 403, headers: cors },
    );
  }

  const textParts: string[] = [];
  if (body.authorName) textParts.push(`Author: ${body.authorName}`);
  if (body.draft?.trim()) {
    textParts.push(
      `MODE: ENHANCE EXISTING DRAFT.\nExisting draft text to enhance:\n${body.draft.trim().slice(0, 1500)}`,
    );
  } else {
    textParts.push(
      "MODE: CREATE FROM SCRATCH (no existing text in draft box — get creative based on the attached media or generate an organic update).",
    );
  }
  if (body.mediaKind) {
    textParts.push(
      `Attached Vault ${body.mediaKind}${body.mediaTitle ? ` ("${body.mediaTitle}")` : ""}.`,
    );
  }

  let validatedMediaUrl: URL | null = null;
  if (body.mediaKind === "photo" && body.mediaUrl) {
    try {
      validatedMediaUrl = await assertSafeExternalUrl(body.mediaUrl, {
        requireHttps: true,
        allowLocalhostInDev: false,
      });
    } catch {
      return NextResponse.json(
        { error: "INVALID_MEDIA_URL", message: "Media URL must be a valid public HTTPS image URL." },
        { status: 400, headers: cors },
      );
    }
  }

  const attempts = [nativePlan.primary, ...(nativePlan.fallback ? [nativePlan.fallback] : [])];
  for (const attempt of attempts) {
    try {
      const targetModel =
        body.mediaKind === "photo" &&
        validatedMediaUrl &&
        attempt.provider === "grok" &&
        !/vision|grok-4/i.test(attempt.model)
          ? "grok-2-vision-1212"
          : attempt.model;

      const { model } = createKingdomModel(attempt.provider, attempt.apiKey, targetModel);

      if (body.mediaKind === "photo" && validatedMediaUrl) {
        const result = await generateText({
          model,
          system: DRAFT_POST_SYSTEM_PROMPT,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: textParts.join("\n") },
                { type: "image", image: validatedMediaUrl },
              ],
            },
          ],
          maxOutputTokens: 300,
          temperature: 0.75,
        });
        const text = result.text.trim();
        if (!text) throw new Error("Empty draft");
        return NextResponse.json({ draft: text, model: targetModel }, { headers: cors });
      }

      const result = await generateText({
        model,
        system: DRAFT_POST_SYSTEM_PROMPT,
        prompt: textParts.join("\n"),
        maxOutputTokens: 300,
        temperature: 0.75,
      });
      const text = result.text.trim();
      if (!text) throw new Error("Empty draft");
      return NextResponse.json({ draft: text, model: targetModel }, { headers: cors });
    } catch (error) {
      console.warn(
        `[Draft Post] ${attempt.provider} failed:`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  return NextResponse.json(
    { error: "DRAFT_FAILED", message: "Could not generate a post draft right now." },
    { status: 502, headers: cors },
  );
}
