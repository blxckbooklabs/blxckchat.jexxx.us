// @ts-nocheck -- Node's built-in runner (--experimental-strip-types) needs the .ts import
// extension, which the app's tsconfig rejects. Run with:
//   node --experimental-strip-types --test lib/kingdom-agent/connection-context.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildConnectionContext,
  resolveConnection,
  chunkMarkdown,
  formatChunks,
  queryTerms,
  scoreChunk,
  selectChunks,
  type ContextChunk,
} from "./connection-context.ts";

const chunk = (label: string, text: string): ContextChunk => ({ source: "context file", label, text });

test("chunkMarkdown splits on headings and labels each section", () => {
  const md = "intro line\n## Background\nGrew up in Nashville.\n## Work\nDesigns boats.\n";
  const chunks = chunkMarkdown("context file", "Profile", md);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[1].label, "Profile / Background");
  assert.match(chunks[2].text, /Designs boats/);
});

test("queryTerms keeps words of 3+ characters and drops duplicates", () => {
  assert.deepEqual(queryTerms("Where is the boat, boat?"), ["where", "the", "boat"]);
  assert.deepEqual(queryTerms(""), []);
});

test("scoreChunk counts label hits double", () => {
  const c = chunk("Boats", "She loves boats and sailing.");
  assert.equal(scoreChunk(c, ["boats"]), 3);
  assert.equal(scoreChunk(c, []), 0);
});

test("with a query, the most relevant chunk comes first", () => {
  const chunks = [chunk("Music", "Plays guitar."), chunk("Sailing", "Sailing every weekend, sailing gear.")];
  const picked = selectChunks(chunks, "sailing");
  assert.equal(picked[0].label, "Sailing");
});

test("with a query, chunks that match nothing are excluded", () => {
  const chunks = [chunk("Music", "Plays guitar."), chunk("Sailing", "Sails often.")];
  const picked = selectChunks(chunks, "sailing");
  assert.deepEqual(picked.map((c) => c.label), ["Sailing"]);
});

test("without a query, input order is kept", () => {
  const chunks = [chunk("Pinned", "first"), chunk("Recent", "second")];
  assert.deepEqual(selectChunks(chunks, undefined).map((c) => c.label), ["Pinned", "Recent"]);
});

test("selection respects the character budget", () => {
  const big = "x".repeat(500);
  const chunks = [chunk("A", big), chunk("B", big), chunk("C", "small")];
  const picked = selectChunks(chunks, undefined, 700);
  assert.ok(picked.length < chunks.length);
  assert.ok(picked.map((c) => c.label).includes("A"));
});

test("formatChunks cites source and label", () => {
  const out = formatChunks([chunk("Profile", "Hello")]);
  assert.equal(out, "[context file: Profile]\nHello");
});

// ---- Isolation: owner scoping, with a fake client that applies eq/ilike filters ----

type Row = Record<string, unknown>;
type EqCall = { table: string; column: string; value: unknown };

const USER_A = "user_alice";
const USER_B = "user_bob";
const CONTACT_A = "11111111-1111-4111-8111-111111111111";
const CONTACT_B = "22222222-2222-4222-8222-222222222222";

const tables: Record<string, Row[]> = {
  contacts: [
    { id: CONTACT_A, user_id: USER_A, name: "Sam Rivers", notes: "Loves sailing and boats", relationship_status: "Friend", tags: ["sailing"] },
    { id: CONTACT_B, user_id: USER_B, name: "Sam Rivers", notes: "Bob's private note", relationship_status: null, tags: [] },
  ],
  contact_markdown_files: [
    { user_id: USER_A, contact_id: CONTACT_A, title: "Sailing trips", content: "## Trips\nSailed to Maine in June.", is_pinned: true, updated_at: "2026-12-01" },
    { user_id: USER_B, contact_id: CONTACT_B, title: "Bob secret", content: "Bob-only file contents", is_pinned: false, updated_at: "2026-12-01" },
  ],
  timeline_events: [
    { user_id: USER_A, contact_id: CONTACT_A, title: "Sail day", kind: "call", happens_at: "2026-11-02T10:00:00Z" },
    { user_id: USER_B, contact_id: CONTACT_B, title: "Bob event", kind: "call", happens_at: "2026-11-02T10:00:00Z" },
  ],
  vault_assets: [
    { user_id: USER_A, contact_id: CONTACT_A, title: "Harbor", caption: "Sailboat at the harbor", kind: "photo", created_at: "2026-11-03" },
    { user_id: USER_B, contact_id: CONTACT_B, title: "Bob photo", caption: "Bob-only caption", kind: "photo", created_at: "2026-11-03" },
  ],
};

function fakeAdmin(calls: EqCall[]) {
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    const b: Record<string, unknown> = {};
    const chain = (fn: () => void) => { fn(); return b; };
    b.select = () => b;
    b.order = () => b;
    b.eq = (column: string, value: unknown) =>
      chain(() => {
        calls.push({ table, column, value });
        rows = rows.filter((r) => r[column] === value);
      });
    b.ilike = (column: string, pattern: string) =>
      chain(() => {
        const needle = pattern.replace(/%/g, "").toLowerCase();
        rows = rows.filter((r) => String(r[column]).toLowerCase().includes(needle));
      });
    b.limit = (n: number) => chain(() => { rows = rows.slice(0, n); });
    b.maybeSingle = () => Promise.resolve({ data: rows[0] ?? null, error: null });
    b.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    return b;
  };
  const admin = { from, schema: () => admin };
  return admin as never;
}

test("a user can read their own connection's context", async () => {
  const admin = fakeAdmin([]);
  const result = await buildConnectionContext(admin, USER_A, CONTACT_A, "sailing");
  assert.ok(result);
  assert.equal(result.contactName, "Sam Rivers");
  assert.match(result.text, /Sailed to Maine|Loves sailing/);
});

test("another user cannot read a connection by id", async () => {
  const admin = fakeAdmin([]);
  assert.equal(await buildConnectionContext(admin, USER_B, CONTACT_A, undefined), null);
  assert.deepEqual(await resolveConnection(admin, USER_B, { contactId: CONTACT_A }), { kind: "none" });
});

test("name lookup only sees the signed-in user's connections", async () => {
  const admin = fakeAdmin([]);
  const lookupB = await resolveConnection(admin, USER_B, { contactName: "Sam" });
  assert.deepEqual(lookupB, { kind: "found", contactId: CONTACT_B, contactName: "Sam Rivers" });
  const lookupA = await resolveConnection(admin, USER_A, { contactName: "Sam" });
  assert.deepEqual(lookupA, { kind: "found", contactId: CONTACT_A, contactName: "Sam Rivers" });
});

test("every query is filtered on the owner's user_id", async () => {
  const calls: EqCall[] = [];
  await buildConnectionContext(fakeAdmin(calls), USER_A, CONTACT_A, undefined);
  const tablesQueried = [...new Set(calls.map((c) => c.table))];
  assert.deepEqual(tablesQueried.sort(), ["contact_markdown_files", "contacts", "timeline_events", "vault_assets"]);
  for (const table of tablesQueried) {
    assert.ok(
      calls.some((c) => c.table === table && c.column === "user_id" && c.value === USER_A),
      `${table} is missing a user_id filter`,
    );
  }
});

test("bob's private files, events, and captions never appear in alice's context", async () => {
  const result = await buildConnectionContext(fakeAdmin([]), USER_A, CONTACT_A, undefined);
  assert.ok(result);
  assert.doesNotMatch(result.text, /Bob/);
});

test("ambiguous names return candidates for the owner", async () => {
  const admin = fakeAdmin([]);
  tables.contacts.push({ id: "33333333-3333-4333-8333-333333333333", user_id: USER_A, name: "Sam Lee", notes: "", relationship_status: null, tags: [] });
  const lookup = await resolveConnection(admin, USER_A, { contactName: "Sam" });
  tables.contacts.pop();
  assert.equal(lookup.kind, "ambiguous");
});

test("a non-UUID contact id is rejected before any query", async () => {
  const calls: EqCall[] = [];
  const lookup = await resolveConnection(fakeAdmin(calls), USER_A, { contactId: "x' or 1=1 --" });
  assert.deepEqual(lookup, { kind: "none" });
  assert.equal(calls.length, 0);
});
