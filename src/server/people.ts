import * as members from "@argentic/chest-sdk/members";
import type { Member } from "@argentic/chest-sdk/member";
import type { Mood, Person } from "../shared/types.js";
import { memberId } from "../shared/rules.js";
import { db } from "./db.js";
import { context, open } from "./sealing.js";

// People are named by the Chest when shown, never copied into the tool's
// data: ids in, names out (the SDK keeps lookups a minute). What Chat adds
// — a status, away set by hand, paused notices — is its own, the text
// sealed.

export function person(m: Member): Person {
  return { id: m.id, name: m.name, photo: m.photo, status: "member", timeZone: m.timeZone };
}

type StatusRow = { member_id: string; emoji: string | null; text: string | null; until: Date | null; away: boolean; paused_until: Date | null; updated_at: Date };

// moods are these members' statuses now (expired parts left out), their
// texts opened for the member of the request.
export async function moods(request: Request, ids: string[]): Promise<Map<string, Mood>> {
  if (!ids.length) return new Map();
  const rows = await db()<StatusRow[]>`select * from statuses where member_id = any(${ids}::text[])`;
  const now = Date.now();
  const live = rows.map(r => ({ r, set: r.until === null || r.until.getTime() > now }));
  const texts = await open(request, live.map(({ r, set }) => ({ sealed: set && r.text ? r.text : "", context: context.status(r.member_id) })));
  return new Map(live.map(({ r, set }, i) => [r.member_id, {
    emoji: set ? r.emoji : null,
    text: set ? texts[i] || null : null,
    until: set ? r.until?.toISOString() ?? null : null,
    away: r.away,
    pausedUntil: r.paused_until && r.paused_until.getTime() > now ? r.paused_until.toISOString() : null,
    updatedAt: r.updated_at.toISOString(),
  }]));
}

// people names these ids: members who have the tool, those it had (with
// their status), and the ids it never had; with a request, their moods.
export async function people(ids: Iterable<string>, request?: Request): Promise<Person[]> {
  const wanted = [...new Set([...ids].filter(id => memberId.test(id)))];
  if (wanted.length === 0) return [];
  const found = await members.lookup(wanted);
  const named: Person[] = [
    ...found.members.map(person),
    ...found.former.map(f => ({ id: f.id, name: f.name ?? "", photo: null, status: f.status })),
    ...found.unknown.map(id => ({ id, name: "", photo: null, status: "unknown" as const })),
  ];
  if (!request) return named;
  const shown = await moods(request, found.members.map(m => m.id));
  return named.map(p => (shown.has(p.id) ? { ...p, mood: shown.get(p.id)! } : p));
}

// current keeps the ids of members who have the tool now: those a
// conversation may be given.
export async function current(ids: Iterable<string>): Promise<Member[]> {
  const wanted = [...new Set([...ids].filter(id => memberId.test(id)))];
  return wanted.length ? (await members.lookup(wanted)).members : [];
}

// groupMembers lists the members of a group who have the tool, page after
// page.
export async function groupMembers(group: string): Promise<string[]> {
  const ids: string[] = [];
  let after: string | undefined;
  do {
    const page = await members.list({ group, limit: 500, ...(after ? { after } : {}) });
    ids.push(...page.members.map(m => m.id));
    after = page.next ?? undefined;
  } while (after);
  return ids;
}

// groups lists every group the tool sees, page after page.
export async function groups(): Promise<members.Group[]> {
  const all: members.Group[] = [];
  let after: string | undefined;
  do {
    const page = await members.groups.list({ limit: 500, ...(after ? { after } : {}) });
    all.push(...page.groups);
    after = page.next ?? undefined;
  } while (after);
  return all;
}

// search finds members by the start of their names.
export async function search(q: string): Promise<Person[]> {
  return (await members.list({ q, limit: 20 })).members.map(person);
}

// directory is a page of every member who has the tool, by name, those
// whose names start with q when given; with their moods.
export async function directory(request: Request, q: string, after?: string): Promise<{ people: Person[]; next: string | null }> {
  const page = await members.list({ limit: 100, ...(q ? { q } : {}), ...(after ? { after } : {}) });
  const shown = await moods(request, page.members.map(m => m.id));
  return { people: page.members.map(m => ({ ...person(m), ...(shown.has(m.id) ? { mood: shown.get(m.id)! } : {}) })), next: page.next };
}

// groupsOf is a member's groups: from their request, or asked of the Chest
// when too many travelled with it (groups overage).
export async function groupsOf(m: Member): Promise<string[]> {
  if (m.groups !== null) return m.groups;
  return (await members.get(m.id))?.groups ?? [];
}
