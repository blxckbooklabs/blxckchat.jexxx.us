import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Owner-scoped, per-connection context for the Kingdom Agent. Every query filters on
 * the signed-in user's id, which the caller takes from the session, never from the model.
 * Content is retrieved per turn and never stored in a model.
 *
 * Selection logic (chunking, ranking, budget) is pure and tested in
 * connection-context.test.ts.
 */


export type ContextChunk = {
  /** Where the text came from, e.g. "context file", "media caption". */
  source: string;
  /** Short human label shown to the model, e.g. a file title. */
  label: string;
  text: string;
};

export const DEFAULT_CONTEXT_BUDGET_CHARS = 12_000;
const MAX_CHUNK_CHARS = 1_500;

/** Split a markdown document on headings, then cap long sections on paragraph breaks. */
export function chunkMarkdown(source: string, title: string, content: string): ContextChunk[] {
  const sections: Array<{ label: string; body: string }> = [];
  let current = { label: title, body: "" };
  for (const line of content.split("\n")) {
    const heading = /^#{1,3}\s+(.+)$/.exec(line);
    if (heading) {
      if (current.body.trim()) sections.push(current);
      current = { label: `${title} / ${heading[1].trim()}`, body: "" };
    } else {
      current.body += line + "\n";
    }
  }
  if (current.body.trim()) sections.push(current);

  const chunks: ContextChunk[] = [];
  for (const section of sections) {
    for (const piece of capSection(section.body)) {
      chunks.push({ source, label: section.label, text: piece.trim() });
    }
  }
  return chunks;
}

function capSection(body: string): string[] {
  if (body.length <= MAX_CHUNK_CHARS) return [body];
  const out: string[] = [];
  let buf = "";
  for (const para of body.split(/\n\s*\n/)) {
    if (buf && buf.length + para.length > MAX_CHUNK_CHARS) {
      out.push(buf);
      buf = "";
    }
    buf += para + "\n\n";
  }
  if (buf.trim()) out.push(buf);
  return out;
}

/** Lowercase words of 3+ characters, with duplicates removed. */
export function queryTerms(query: string | undefined | null): string[] {
  if (!query) return [];
  const words = query.toLowerCase().match(/[a-z0-9']{3,}/g) ?? [];
  return [...new Set(words)];
}

/** Count term occurrences in a chunk's label and text. Labels count double. */
export function scoreChunk(chunk: ContextChunk, terms: string[]): number {
  if (terms.length === 0) return 0;
  const label = chunk.label.toLowerCase();
  const text = chunk.text.toLowerCase();
  let score = 0;
  for (const term of terms) {
    score += 2 * label.split(term).length - 2;
    score += text.split(term).length - 1;
  }
  return score;
}

/**
 * Pick chunks within a character budget. With a query, relevant chunks come first
 * (highest score, ties keep input order). Without one, input order is kept, so
 * callers can put pinned and recent items first.
 */
export function selectChunks(
  chunks: ContextChunk[],
  query: string | undefined | null,
  budgetChars = DEFAULT_CONTEXT_BUDGET_CHARS,
): ContextChunk[] {
  const terms = queryTerms(query);
  const ranked = chunks
    .map((chunk, index) => ({ chunk, index, score: scoreChunk(chunk, terms) }))
    .sort((a, b) => (terms.length ? b.score - a.score : 0) || a.index - b.index);

  const picked: ContextChunk[] = [];
  let used = 0;
  for (const { chunk, score } of ranked) {
    if (terms.length && score === 0) break;
    const size = chunk.text.length + chunk.label.length + 40;
    if (used + size > budgetChars) continue;
    picked.push(chunk);
    used += size;
  }
  return picked;
}

/** Render chunks as one block the model can cite by label. */
export function formatChunks(chunks: ContextChunk[]): string {
  return chunks
    .map((c) => `[${c.source}: ${c.label}]\n${c.text}`)
    .join("\n\n---\n\n");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ConnectionLookup =
  | { kind: "found"; contactId: string; contactName: string }
  | { kind: "ambiguous"; names: string[] }
  | { kind: "none" };

export type ConnectionContextResult = {
  contactName: string;
  text: string;
  counts: { profile: number; files: number; events: number; media: number };
};

/** Find the connection by id, or by name when no id is given. */
export async function resolveConnection(
  admin: SupabaseClient,
  userId: string,
  args: { contactId?: string; contactName?: string },
): Promise<ConnectionLookup> {
  const contactId = (args.contactId ?? "").trim();
  if (contactId) {
    if (!UUID.test(contactId)) return { kind: "none" };
    const { data } = await admin
      .schema("api")
      .from("contacts")
      .select("id, name")
      .eq("user_id", userId)
      .eq("id", contactId)
      .maybeSingle();
    const row = data as { id: string; name: string } | null;
    return row ? { kind: "found", contactId: row.id, contactName: row.name } : { kind: "none" };
  }

  const name = (args.contactName ?? "").trim();
  if (!name) return { kind: "none" };
  const { data } = await admin
    .schema("api")
    .from("contacts")
    .select("id, name")
    .eq("user_id", userId)
    .ilike("name", `%${name.replace(/[%_]/g, "")}%`)
    .limit(6);
  const rows = (data ?? []) as Array<{ id: string; name: string }>;
  if (rows.length === 0) return { kind: "none" };
  if (rows.length === 1) return { kind: "found", contactId: rows[0].id, contactName: rows[0].name };
  return { kind: "ambiguous", names: rows.map((r) => r.name) };
}

/** Gather one connection's context and select the parts that fit the budget. */
export async function buildConnectionContext(
  admin: SupabaseClient,
  userId: string,
  contactId: string,
  query: string | undefined,
  budgetChars = DEFAULT_CONTEXT_BUDGET_CHARS,
): Promise<ConnectionContextResult | null> {
  const { data: contactData } = await admin
    .schema("api")
    .from("contacts")
    .select("name, notes, relationship_status, tags")
    .eq("user_id", userId)
    .eq("id", contactId)
    .maybeSingle();
  const contact = contactData as {
    name: string;
    notes: string | null;
    relationship_status: string | null;
    tags: string[] | null;
  } | null;
  if (!contact) return null;

  const [filesRes, eventsRes, assetsRes] = await Promise.all([
    admin
      .from("contact_markdown_files")
      .select("title, content, is_pinned, updated_at")
      .eq("user_id", userId)
      .eq("contact_id", contactId)
      .order("is_pinned", { ascending: false })
      .order("updated_at", { ascending: false })
      .limit(30),
    admin
      .schema("api")
      .from("timeline_events")
      .select("title, kind, happens_at")
      .eq("user_id", userId)
      .eq("contact_id", contactId)
      .order("happens_at", { ascending: false })
      .limit(50),
    admin
      .from("vault_assets")
      .select("title, caption, kind, created_at")
      .eq("user_id", userId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  const files = (filesRes.data ?? []) as Array<{ title: string; content: string }>;
  const events = (eventsRes.data ?? []) as Array<{ title: string; kind: string | null; happens_at: string | null }>;
  const assets = (assetsRes.data ?? []) as Array<{ title: string | null; caption: string | null; kind: string }>;

  const profileText = [
    contact.relationship_status ? `Relationship: ${contact.relationship_status}` : "",
    contact.tags?.length ? `Tags: ${contact.tags.join(", ")}` : "",
    contact.notes ? `Notes: ${contact.notes}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const chunks: ContextChunk[] = [];
  if (profileText) {
    chunks.push({ source: "connection profile", label: contact.name, text: profileText });
  }
  for (const f of files) {
    chunks.push(...chunkMarkdown("context file", f.title, f.content));
  }
  for (const e of events) {
    const when = e.happens_at ? new Date(e.happens_at).toISOString().slice(0, 10) : "undated";
    chunks.push({
      source: "timeline event",
      label: e.title,
      text: `${e.kind ?? "event"} on ${when}: ${e.title}`,
    });
  }
  for (const a of assets) {
    const label = a.title || "Untitled media";
    chunks.push({
      source: "media caption",
      label,
      text: `${a.kind}: ${a.caption?.trim() || "(no caption)"}`,
    });
  }

  const selected = selectChunks(chunks, query, budgetChars);
  const counts = {
    profile: selected.filter((c) => c.source === "connection profile").length,
    files: selected.filter((c) => c.source === "context file").length,
    events: selected.filter((c) => c.source === "timeline event").length,
    media: selected.filter((c) => c.source === "media caption").length,
  };

  // Audit: counts only. Never log the query text or the content itself.
  console.info(
    JSON.stringify({ event: "connection_context", userId, contactId, counts, hasQuery: Boolean(query?.trim()) }),
  );

  return {
    contactName: contact.name,
    text: selected.length ? formatChunks(selected) : "(No recorded context for this connection yet.)",
    counts,
  };
}
