import { NextRequest, NextResponse } from "next/server";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 30;

const DEFAULT_VOICE = "en-US-JennyNeural";
const MAX_TEXT = 5000;

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function speedToEdgeRate(speed: number): string {
  const clamped = Math.min(2, Math.max(0.5, Number.isFinite(speed) ? speed : 1));
  const pct = Math.round((clamped - 1) * 100);
  return pct >= 0 ? `+${pct}%` : `${pct}%`;
}

function resolveVoice(voice?: unknown): string {
  const trimmed = typeof voice === "string" ? voice.trim() : "";
  if (/^[a-z]{2}-[A-Z]{2}-[A-Za-z0-9]+Neural$/u.test(trimmed)) return trimmed;
  return DEFAULT_VOICE;
}

export async function POST(req: NextRequest) {
  try {
    const rl = checkRateLimit(`tts:${getClientIp(req)}`, 20, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many audio requests. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } },
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      text?: unknown;
      voice?: unknown;
      speed?: unknown;
    };
    const rawText = typeof body.text === "string" ? body.text.trim() : "";
    if (!rawText) {
      return NextResponse.json({ error: "Missing text" }, { status: 400 });
    }
    const text = rawText.slice(0, MAX_TEXT);
    const voice = resolveVoice(body.voice);
    const rate = speedToEdgeRate(Number(body.speed ?? 1));

    const tts = new MsEdgeTTS();
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(escapeXml(text), { rate });

    const chunks: Buffer[] = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const buf = Buffer.concat(chunks);
    if (buf.length === 0) {
      return NextResponse.json({ error: "Empty audio stream" }, { status: 502 });
    }

    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Length": String(buf.length),
        "Cache-Control": "public, max-age=86400",
        "X-TTS-Voice": voice,
      },
    });
  } catch (err) {
    console.error("[TTS API] Failed to generate audio:", err);
    return NextResponse.json(
      { error: "Failed to generate audio" },
      { status: 500 },
    );
  }
}
