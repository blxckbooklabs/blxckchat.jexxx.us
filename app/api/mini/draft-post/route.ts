import { NextResponse } from "next/server";
import { generateText } from "ai";
import { getServerUserIdFromRequest } from "@/lib/serverAuth";
import { resolveNativeBlxckchatPlan } from "@/lib/devotee-entitlement";
import { miniCorsHeaders, miniOptionsResponse } from "@/lib/mini-cors";
import { createKingdomModel } from "@/lib/kingdom-agent/providers";

export const runtime = "nodejs";
export const maxDuration = 60;

const DRAFT_POST_SYSTEM_PROMPT = [
  "You are BLXCKCHAT, drafting an authentic, engaging social feed post for a user on BLXCKBOOK (part of the JEXXXUS ecosystem).",
  "If an image or media description is provided, observe its actual visual details, mood, lighting, setting, or subject and craft a natural, magnetic caption around what it contains.",
  "If the user already started typing a draft, refine or expand it naturally in their voice.",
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
    textParts.push(`Current draft/idea:\n${body.draft.trim().slice(0, 1500)}`);
  }
  if (body.mediaKind) {
    textParts.push(
      `Attached Vault ${body.mediaKind}${body.mediaTitle ? ` ("${body.mediaTitle}")` : ""}.`,
    );
  }
  if (textParts.length === 0) {
    textParts.push("Write a fresh, authentic update for my feed.");
  }

  const attempts = [nativePlan.primary, ...(nativePlan.fallback ? [nativePlan.fallback] : [])];
  for (const attempt of attempts) {
    try {
      const targetModel =
        body.mediaKind === "photo" &&
        body.mediaUrl &&
        attempt.provider === "grok" &&
        !/vision|grok-4/i.test(attempt.model)
          ? "grok-2-vision-1212"
          : attempt.model;

      const { model } = createKingdomModel(attempt.provider, attempt.apiKey, targetModel);

      if (body.mediaKind === "photo" && body.mediaUrl) {
        const result = await generateText({
          model,
          system: DRAFT_POST_SYSTEM_PROMPT,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: textParts.join("\n") },
                { type: "image", image: new URL(body.mediaUrl) },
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
