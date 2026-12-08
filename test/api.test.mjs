import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { connect } from "@argentic/chest-sdk/realtime/client";
import { startChest } from "./harness/chest.mjs";
import { camille, groups, hugo, lea, members, robin, sam } from "./harness/people.mjs";
import { visit } from "./harness/seed.mjs";

// The tool against a real PostgreSQL and the SDK's fake Chest, through a
// front that plays the Chest's: what each member may read and write, what
// stays sealed, who is told what, and what the Chest's calls do.

let local, settled;
before(async () => {
  local = await startChest({ members, groups });
  ({ settled } = await import("../dist/test/app.js"));
  for (const m of members) await visit(local, m);
});
after(() => local?.close());

// call asks the tool's API as a member: the status and the answer.
async function call(member, method, path, body, headers = {}) {
  const response = await fetch(local.url + "/chest/api" + path, {
    method, redirect: "manual",
    headers: { ...(member ? { cookie: `member=${member.id}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let json;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = text; }
  return { status: response.status, json, headers: response.headers };
}
const ok = async (...args) => {
  const r = await call(...args);
  assert.ok(r.status < 300, `${args[1]} ${args[2]}: ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
};
let n = 0;
const channel = (owner, kind, extra = {}) => ok(owner, "POST", "/conversations", { kind, name: `room-${++n}`, members: [], ...extra });
const say = (who, c, text, thread) => ok(who, "POST", `/conversations/${c}/messages`, { text, ...(thread ? { thread } : {}) });

test("the page: the member's frame under the tool's policy; nobody else", async () => {
  const page = await fetch(local.url + "/chest", { headers: { cookie: `member=${camille.id}` } });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<div id="app"><\/div>/u);
  assert.match(html, /<script type="application\/json" id="initial">\{/u);
  assert.match(page.headers.get("content-security-policy"), /script-src 'self' 'nonce-[^']+'; style-src 'self';/u);
  assert.doesNotMatch(page.headers.get("content-security-policy"), /unsafe-inline/u);
  assert.equal((await fetch(local.url + "/chest")).status, 401);
  assert.equal((await fetch(local.url + "/chest/nowhere", { headers: { cookie: `member=${camille.id}` } })).status, 404);
  assert.equal((await call(null, "GET", "/sidebar")).status, 401);
});

test("everyone joins #general at their first visit", async () => {
  for (const m of members) {
    const sidebar = await ok(m, "GET", "/sidebar");
    assert.ok(sidebar.conversations.some(c => c.name === "general" && c.joined && c.isDefault), m.name);
  }
  const general = (await ok(camille, "GET", "/sidebar")).conversations.find(c => c.name === "general");
  assert.equal((await call(camille, "POST", `/conversations/${general.id}/leave`, {})).status, 403, "the default channel is never left");
});

test("a message is sealed in the database and opened for those who may read it", async () => {
  const c = await channel(camille, "public");
  const sent = await say(camille, c.id, "The *secret* plan for Q4");
  assert.equal(sent.text, "The *secret* plan for Q4");
  const [row] = await local.sql`select body from messages where id = ${sent.id}`;
  assert.match(row.body, /^chest:sealed:1::/u);
  assert.doesNotMatch(row.body, /secret/u);
  const opens = local.chest.opens.length;
  await ok(sam, "POST", `/conversations/${c.id}/join`, {});
  const page = await ok(sam, "GET", `/conversations/${c.id}/messages`);
  assert.equal(page.messages.find(m => m.id === sent.id).text, "The *secret* plan for Q4");
  assert.ok(local.chest.opens.slice(opens).some(o => o.member === sam.id && o.opened >= 1), "the Chest journals the open for Sam");
  // A sealed body copied into another row opens nowhere.
  const other = await say(camille, c.id, "decoy");
  await local.sql`update messages set body = ${row.body} where id = ${other.id}`;
  const after = await ok(sam, "GET", `/messages?ids=${other.id}`);
  assert.equal(after[0].text, null);
});

test("a private channel is invisible to whoever is not in it", async () => {
  const c = await channel(camille, "private", { members: [sam.id] });
  const m = await say(camille, c.id, "board only");
  for (const [method, path, body] of [
    ["GET", `/conversations/${c.id}`], ["GET", `/conversations/${c.id}/messages`], ["GET", `/conversations/${c.id}/details`],
    ["GET", `/conversations/${c.id}/pinned`], ["GET", `/threads/${m.id}`], ["POST", `/conversations/${c.id}/messages`, { text: "hi" }],
    ["PUT", `/messages/${m.id}/reactions`, { emoji: "👍", on: true }], ["PUT", `/messages/${m.id}/saved`, { on: true }],
    ["PUT", `/messages/${m.id}/pin`, { on: true }], ["POST", `/conversations/${c.id}/join`, {}], ["POST", `/conversations/${c.id}/members`, { members: [robin.id] }],
    ["PUT", "/drafts", { conversation: c.id, text: "x" }], ["POST", "/uploads", { conversation: c.id, size: 10 }],
  ]) {
    assert.equal((await call(robin, method, path, body)).status, 404, `${method} ${path}`);
  }
  assert.deepEqual(await ok(robin, "GET", `/messages?ids=${m.id}`), []);
  assert.ok(!(await ok(robin, "GET", "/conversations")).some(x => x.id === c.id), "not in Browse");
  const found = await ok(robin, "GET", `/search?q=${encodeURIComponent("board only")}`);
  assert.equal(found.messages.length, 0);
  assert.equal((await ok(sam, "GET", `/search?q=${encodeURIComponent("board only")}`)).messages.length, 1);
});

test("a public channel is read by all, written by its members", async () => {
  const c = await channel(camille, "public");
  await say(camille, c.id, "hello");
  assert.equal((await ok(robin, "GET", `/conversations/${c.id}/messages`)).messages.length >= 1, true);
  assert.equal((await call(robin, "POST", `/conversations/${c.id}/messages`, { text: "me too" })).status, 403);
  await ok(robin, "POST", `/conversations/${c.id}/join`, {});
  await say(robin, c.id, "me too");
  await ok(camille, "PATCH", `/conversations/${c.id}`, { archived: true });
  assert.equal((await call(robin, "POST", `/conversations/${c.id}/messages`, { text: "late" })).status, 409, "archived: read only");
  assert.equal((await call(robin, "PATCH", `/conversations/${c.id}`, { archived: false })).status, 403, "only its creator or an admin");
});

test("direct conversations: one per set of people, closed to the others", async () => {
  const a = await ok(sam, "POST", "/direct", { members: [hugo.id] });
  const b = await ok(hugo, "POST", "/direct", { members: [sam.id] });
  assert.equal(a.id, b.id);
  assert.deepEqual(a.people.sort(), [hugo.id, sam.id].sort());
  await say(sam, a.id, "just us");
  assert.equal((await call(robin, "GET", `/conversations/${a.id}/messages`)).status, 404);
  assert.equal((await call(sam, "PATCH", `/conversations/${a.id}`, { name: "x" })).status, 403);
  const notes = await ok(robin, "POST", "/direct", { members: [] });
  assert.deepEqual(notes.people, [robin.id]);
});

test("mentions notify whoever is not watching the conversation, with a preview of the message", async () => {
  const c = await channel(camille, "public", { members: [sam.id, hugo.id, lea.id] });
  // Léa watches the channel: she sees it come. Sam has Chat open, but on
  // another conversation: he is told.
  const lea_ = await watch(lea, c.id);
  const general = (await ok(sam, "GET", "/sidebar")).conversations.find(x => x.name === "general");
  const sam_ = await watch(sam, general.id);
  const before = local.chest.notifications.length;
  const sent = await say(camille, c.id, `Budget numbers for <@${sam.id}> <@${lea.id}> and <@${robin.id}>`);
  await settled();
  const items = local.chest.notifications.slice(before);
  const toSam = items.find(i => i.member === sam.id);
  assert.ok(toSam, "Sam, on another conversation, is notified");
  assert.equal(toSam.title, `Camille Martin mentioned you in #${c.name}`);
  assert.equal(toSam.body, "Budget numbers for @Sam Taylor @Léa Dubois and @Robin Lee", "the words as they read, names in place of tokens");
  assert.equal(toSam.key, `c:${c.id}`);
  assert.equal(toSam.path, `/chest/c/${c.id}?m=${sent.id}`);
  assert.ok(!items.some(i => [i.member].includes(lea.id)), "Léa is looking: no notice");
  assert.ok(!items.some(i => [i.member].includes(robin.id)), "Robin is not in the channel");
  assert.ok(!items.some(i => [i.member].includes(hugo.id)), "Hugo, not mentioned, is on Mentions for channels");
  const hugoItem = local.chest.notifications.find(i => [i.member].includes(hugo.id) && i.title?.includes("dans"));
  assert.equal(hugoItem, undefined);
  lea_.close();
  sam_.close();
});

test("a mention reaches only the conversation's members; @here, those with Chat open", async () => {
  const c = await channel(camille, "private", { members: [sam.id, lea.id] });
  const page = await watch(lea, c.id);
  const m = await say(camille, c.id, `<!here> and <@${robin.id}>`);
  const [row] = await local.sql`select mentions, mention_here from messages where id = ${m.id}`;
  assert.deepEqual(row.mentions, [lea.id], "Léa has Chat open; Sam does not; Robin is outside");
  assert.equal(row.mention_here, true);
  assert.equal((await local.sql`select 1 from thread_follows where message_id = ${m.id} and member_id = ${robin.id}`).length, 0);
  // An edit may take @here out, not bring anyone in.
  await ok(camille, "PATCH", `/messages/${m.id}`, { text: `hello <@${robin.id}> <!channel>` });
  const [edited] = await local.sql`select mentions, mention_all, mention_here from messages where id = ${m.id}`;
  assert.deepEqual(edited, { mentions: [], mention_all: false, mention_here: false });
  page.close();
});

test("threads page their replies; reading only goes forward", async () => {
  const c = await channel(camille, "public", { members: [sam.id] });
  const root = await say(camille, c.id, "long thread");
  for (let i = 0; i < 55; i++) await say(sam, c.id, `reply ${i}`, root.id);
  const first = await ok(camille, "GET", `/threads/${root.id}`);
  assert.equal(first.replies.length, 50);
  assert.equal(first.more, true);
  assert.equal(first.replies.at(-1).text, "reply 54");
  const older = await ok(camille, "GET", `/threads/${root.id}?before=${first.replies[0].id}`);
  assert.deepEqual(older.replies.map(r => r.text), ["reply 0", "reply 1", "reply 2", "reply 3", "reply 4"]);
  assert.equal(older.more, false);
  const top = await say(sam, c.id, "top");
  await ok(camille, "PUT", `/conversations/${c.id}/read`, { message: top.id + 1000 });
  const [mine] = await local.sql`select last_read from conversation_members where conversation_id = ${c.id} and member_id = ${camille.id}`;
  assert.equal(Number(mine.last_read), top.id, "never past the last message");
  await ok(camille, "PUT", `/conversations/${c.id}/read`, { message: root.id });
  const [still] = await local.sql`select last_read from conversation_members where conversation_id = ${c.id} and member_id = ${camille.id}`;
  assert.equal(Number(still.last_read), top.id, "never back");
});

test("posts at once in one conversation: ids follow the order they are kept", async t => {
  const c = await channel(camille, "public", { members: [sam.id, robin.id] });
  // Transaction IDs are assigned before commit and do not establish commit
  // order. PostgreSQL delivers NOTIFY from distinct transactions in commit
  // order; this test-only trigger observes exactly that boundary.
  const committed = [];
  const listener = await local.sql.listen("test_post_order", payload => {
    const [conversation, id] = payload.split(":").map(Number);
    if (conversation === c.id) committed.push(id);
  });
  t.after(async () => {
    await local.sql`drop trigger if exists test_post_order on messages`;
    await local.sql`drop function if exists test_post_order()`;
    await listener.unlisten();
  });
  await local.sql`create function test_post_order() returns trigger language plpgsql as $$
    begin
      perform pg_notify('test_post_order', NEW.conversation_id::text || ':' || NEW.id::text);
      return NEW;
    end;
  $$`;
  await local.sql`create trigger test_post_order after insert on messages for each row
    when (NEW.kind = 'message') execute function test_post_order()`;
  const sent = await Promise.all(Array.from({ length: 12 }, (_, i) => say([camille, sam, robin][i % 3], c.id, `burst ${i}`)));
  const rows = await local.sql`select id from messages where conversation_id = ${c.id} and kind = 'message' order by id`;
  assert.equal(rows.length, 12);
  for (const end = Date.now() + 5000; committed.length < 12 && Date.now() < end;) await settled();
  assert.deepEqual(committed, rows.map(r => Number(r.id)), "a later id never commits before an earlier one");
  const [conv] = await local.sql`select last_message_id, last_posted_id from conversations where id = ${c.id}`;
  assert.equal(Number(conv.last_message_id), Math.max(...sent.map(m => m.id)));
  const page = await ok(sam, "GET", `/conversations/${c.id}/messages`);
  assert.equal(page.messages.filter(m => m.kind === "message").length, 12);
});

test("a confidential channel's notices say who and where, never the words; its managers decide", async () => {
  const c = await channel(camille, "public", { members: [sam.id, robin.id] });
  assert.equal((await call(sam, "PATCH", `/conversations/${c.id}`, { confidential: true })).status, 403, "a member does not decide");
  const set = await ok(camille, "PATCH", `/conversations/${c.id}`, { confidential: true });
  assert.equal(set.confidential, true);
  const before = local.chest.notifications.length;
  await say(camille, c.id, `Salary review for <@${sam.id}> next week`);
  await settled();
  const item = local.chest.notifications.slice(before).find(i => i.member === sam.id);
  assert.equal(item.title, `Camille Martin in #${c.name}`);
  assert.equal(item.body, "Mentioned you");
  assert.ok(!JSON.stringify(local.chest.notifications.slice(before)).includes("Salary"));
});

test("a long message's preview is cut between two words", async () => {
  const d = await ok(robin, "POST", "/direct", { members: [lea.id] });
  const before = local.chest.notifications.length;
  await say(robin, d.id, `**Plan:** ${"word ".repeat(60)}end\n\`code\``);
  await settled();
  const item = local.chest.notifications.slice(before).find(i => i.member === lea.id);
  assert.ok(item.body.length <= 121, item.body);
  assert.ok(item.body.startsWith("Plan: word word"), item.body);
  assert.ok(item.body.endsWith("word…"), item.body);
});

test("direct messages notify every message, in the member's language, and set the badge", async () => {
  const d = await ok(robin, "POST", "/direct", { members: [hugo.id] });
  const before = local.chest.notifications.length, badge = local.chest.badges.get(hugo.id) ?? 0;
  await say(robin, d.id, "Tu as une minute ?");
  await settled();
  const item = local.chest.notifications.slice(before).find(i => [i.member].includes(hugo.id));
  assert.ok(item, JSON.stringify(local.chest.notifications.slice(before)));
  assert.equal(item.title, "Robin Lee");
  assert.equal(item.body, "Tu as une minute ?", "a direct message's notice previews it");
  assert.equal(local.chest.badges.get(hugo.id), badge + 1);
  // Reading it withdraws it and clears the badge.
  const last = (await ok(hugo, "GET", `/conversations/${d.id}/messages`)).messages.at(-1);
  await ok(hugo, "PUT", `/conversations/${d.id}/read`, { message: last.id });
  await settled();
  assert.equal(local.chest.badges.get(hugo.id), badge);
  assert.ok(!local.chest.notifications.some(i => i.member === hugo.id && i.key === `c:${d.id}`), "the notice is withdrawn");
  const sidebar = await ok(hugo, "GET", "/sidebar");
  assert.equal(sidebar.conversations.find(c => c.id === d.id).unread, 0);
});

test("unread counts, Mark unread, and a muted conversation", async () => {
  const c = await channel(camille, "public", { members: [robin.id] });
  const first = await say(camille, c.id, "one");
  await say(camille, c.id, `two <@${robin.id}>`);
  let mine = (await ok(robin, "GET", "/sidebar")).conversations.find(x => x.id === c.id);
  assert.equal(mine.unread, 2);
  assert.equal(mine.mentions, 1);
  await ok(robin, "PUT", `/conversations/${c.id}/read`, { message: mine.lastMessageId });
  await ok(robin, "POST", `/messages/${first.id}/unread`, {});
  mine = (await ok(robin, "GET", "/sidebar")).conversations.find(x => x.id === c.id);
  assert.equal(mine.unread, 2, "back before the first");
  await ok(robin, "PUT", `/conversations/${c.id}/settings`, { notify: "none", starred: true });
  const before = local.chest.notifications.length;
  await say(camille, c.id, `three <@${robin.id}>`);
  await settled();
  assert.ok(!local.chest.notifications.slice(before).some(i => [i.member].includes(robin.id)), "muted: nothing");
  mine = (await ok(robin, "GET", "/sidebar")).conversations.find(x => x.id === c.id);
  assert.equal(mine.starred, true);
  assert.equal(mine.notify, "none");
});

test("threads: replies count, followers, Threads view, thread read", async () => {
  const c = await channel(camille, "public", { members: [sam.id, robin.id] });
  const root = await say(camille, c.id, "question?");
  await say(sam, c.id, "answer 1", root.id);
  const before = local.chest.notifications.length;
  await say(robin, c.id, "answer 2", root.id);
  await settled();
  const thread = await ok(camille, "GET", `/threads/${root.id}`);
  assert.equal(thread.root.replyCount, 2);
  assert.deepEqual(thread.replies.map(r => r.text), ["answer 1", "answer 2"]);
  assert.deepEqual(thread.root.repliers, [robin.id, sam.id]);
  assert.equal(thread.following, true, "the root's author follows");
  const told = local.chest.notifications.slice(before);
  for (const who of [camille, sam]) assert.ok(told.some(i => [i.member].includes(who.id) && i.key === `t:${root.id}`), who.name);
  assert.ok(!told.some(i => [i.member].includes(robin.id)), "not the author");
  const view = await ok(camille, "GET", "/threads");
  const mine = view.find(t => t.root.id === root.id);
  assert.equal(mine.unread, 2);
  assert.equal((await ok(camille, "GET", "/sidebar")).threadsUnread >= 1, true);
  await ok(camille, "PUT", `/threads/${root.id}/read`, { message: thread.replies.at(-1).id });
  assert.equal((await ok(camille, "GET", "/threads")).find(t => t.root.id === root.id).unread, 0);
  assert.equal((await call(camille, "POST", `/conversations/${c.id}/messages`, { text: "x", thread: thread.replies[0].id })).status, 400, "no reply to a reply");
});

test("edit and delete: the author, or an admin; a root with replies stays as deleted", async () => {
  const c = await channel(sam, "public", { members: [robin.id, camille.id] });
  const m = await say(sam, c.id, "typo");
  assert.equal((await call(robin, "PATCH", `/messages/${m.id}`, { text: "hack" })).status, 403);
  const edited = await ok(sam, "PATCH", `/messages/${m.id}`, { text: "fixed" });
  assert.equal(edited.text, "fixed");
  assert.ok(edited.editedAt);
  assert.equal((await call(robin, "DELETE", `/messages/${m.id}`)).status, 403);
  const root = await say(robin, c.id, "root");
  await say(sam, c.id, "reply", root.id);
  await ok(robin, "DELETE", `/messages/${root.id}`);
  const [kept] = await local.sql`select body, deleted_at from messages where id = ${root.id}`;
  assert.equal(kept.body, "");
  assert.ok(kept.deleted_at);
  await ok(camille, "DELETE", `/messages/${m.id}`);
  assert.equal((await local.sql`select 1 from messages where id = ${m.id}`).length, 0, "an admin deletes anyone's");
  // The last reply of a deleted root takes the root with it.
  const reply = (await ok(sam, "GET", `/threads/${root.id}`)).replies[0];
  await ok(sam, "DELETE", `/messages/${reply.id}`);
  assert.equal((await local.sql`select 1 from messages where id = ${root.id}`).length, 0);
});

test("reactions: one emoji at a time, any member of the conversation", async () => {
  const c = await channel(camille, "public", { members: [sam.id] });
  const m = await say(camille, c.id, "react");
  await ok(sam, "PUT", `/messages/${m.id}/reactions`, { emoji: "👍🏽", on: true });
  await ok(sam, "PUT", `/messages/${m.id}/reactions`, { emoji: "👍🏽", on: true });
  assert.equal((await call(sam, "PUT", `/messages/${m.id}/reactions`, { emoji: "<b>", on: true })).status, 400);
  assert.equal((await call(sam, "PUT", `/messages/${m.id}/reactions`, { emoji: "👍👍", on: true })).status, 400);
  const [shown] = await ok(camille, "GET", `/messages?ids=${m.id}`);
  assert.deepEqual(shown.reactions, [{ emoji: "👍🏽", members: [sam.id] }]);
});

test("a feed carries ids and times to the channel's members, never the words", async () => {
  const c = await channel(camille, "private", { members: [sam.id] });
  const page = connect({ url: local.chest.realtime.url(sam.id) });
  const heard = [];
  const room = page.channel(`c:${c.id}`);
  room.on("messages.insert", p => heard.push(p));
  await new Promise(resolve => room.onJoined(resolve));
  const outsider = connect({ url: local.chest.realtime.url(robin.id) });
  const refused = await new Promise(resolve => outsider.channel(`c:${c.id}`).onRefused(resolve));
  assert.equal(refused, "forbidden", "Robin may not join");
  await say(camille, c.id, "live words");
  await waitFor(() => heard.length > 0);
  assert.deepEqual(Object.keys(heard[0]).sort(), ["also_channel", "author", "conversation_id", "created_at", "deleted_at", "edited_at", "id", "kind", "last_reply_at", "mention_all", "mentions", "pinned_at", "reply_count", "thread_id"]);
  assert.ok(!JSON.stringify(heard).includes("live words"));
  // Taken out of the channel, Sam is taken out of its live channel at once.
  const kicked = new Promise(resolve => room.onKicked(resolve));
  await ok(camille, "DELETE", `/conversations/${c.id}/members/${sam.id}`);
  await kicked;
  page.close();
  outsider.close();
});

test("groups give channels: joining, leaving the group follow at once", async () => {
  const design = groups[0];
  const c = await channel(robin, "private", { groups: [design.id] });
  const people = (await ok(robin, "GET", `/conversations/${c.id}/details`)).members;
  assert.deepEqual(people.sort(), [robin.id, camille.id, lea.id].sort());
  // Léa leaves the group: the Chest says so, she leaves the channel.
  local.chest.members.find(m => m.id === lea.id).groups = [];
  design.members = design.members.filter(m => m !== lea.id);
  assert.equal(await local.chest.deliver({ type: "member.updated", data: { id: lea.id, changed: ["groups"] } }, local.url), 204);
  assert.equal((await call(lea, "GET", `/conversations/${c.id}/messages`)).status, 404);
  // Someone added in person stays.
  await ok(robin, "POST", `/conversations/${c.id}/members`, { members: [lea.id] });
  assert.equal(await local.chest.deliver({ type: "member.updated", data: { id: lea.id, changed: ["groups"] } }, local.url), 204);
  assert.equal((await call(lea, "GET", `/conversations/${c.id}/messages`)).status, 200);
});

test("files: uploaded to the Chest by the member, attached once, shown to readers only", async () => {
  const c = await channel(camille, "private", { members: [sam.id] });
  const up = await ok(camille, "POST", "/uploads", { conversation: c.id, size: 5 });
  assert.match(up.url, /^\/_chest\/files\/upload\//u, "a path of the page's own host");
  const put = await fetch(local.url + up.url, { method: "PUT", body: "hello", headers: { "content-type": "text/plain", cookie: `member=${camille.id}` } });
  assert.equal(put.status, 201);
  const { name } = await put.json();
  assert.ok(name.startsWith(`u/${camille.id}/`));
  assert.equal((await call(sam, "POST", `/conversations/${c.id}/messages`, { text: "mine", files: [{ object: name, name: "notes.txt" }] })).status, 400, "another member's upload");
  const sent = await say(camille, c.id, "", undefined).catch(() => null);
  assert.equal(sent, null, "nothing to send");
  const withFile = await ok(camille, "POST", `/conversations/${c.id}/messages`, { text: "", files: [{ object: name, name: "Plan secret.txt" }] });
  assert.equal(withFile.files[0].name, "Plan secret.txt");
  const [row] = await local.sql`select name from attachments where object = ${name}`;
  assert.match(row.name, /^chest:sealed:1:/u, "the file's name is sealed");
  assert.equal((await call(camille, "POST", `/conversations/${c.id}/messages`, { text: "again", files: [{ object: name, name: "x" }] })).status, 400, "attached once");
  const link = await call(sam, "GET", `/files/${withFile.files[0].id}`);
  assert.equal(link.status, 302);
  assert.match(link.headers.get("location"), /^\/_chest\/files\//u);
  assert.equal((await call(robin, "GET", `/files/${withFile.files[0].id}`)).status, 404);
});

test("search: every word, any accent, filters, and where it stopped", async () => {
  const c = await channel(hugo, "public", { members: [sam.id] });
  await say(hugo, c.id, "Le café de la réunion est prêt");
  await say(sam, c.id, "Cafe again, different words");
  const all = await ok(sam, "GET", `/search?q=${encodeURIComponent("cafe")}`);
  assert.ok(all.messages.length >= 2);
  const both = await ok(sam, "GET", `/search?q=${encodeURIComponent("CAFÉ réunion")}`);
  assert.deepEqual(both.messages.map(m => m.text), ["Le café de la réunion est prêt"]);
  const fromSam = await ok(hugo, "GET", `/search?q=${encodeURIComponent(`cafe from:@sam in:#${c.name}`)}`);
  assert.deepEqual(fromSam.messages.map(m => m.author), [sam.id]);
  assert.equal(fromSam.cursor, null, "looked through everything");
  assert.equal((await call(sam, "GET", "/search?q=")).status, 400);
});

test("writes come from the tool's own pages only", async () => {
  const c = await channel(camille, "public");
  assert.equal((await call(camille, "POST", `/conversations/${c.id}/messages`, { text: "x" }, { "sec-fetch-site": "cross-site" })).status, 403);
  const form = await fetch(local.url + `/chest/api/conversations/${c.id}/messages`, { method: "POST", headers: { cookie: `member=${camille.id}`, "content-type": "text/plain" }, body: '{"text":"x"}' });
  assert.equal(form.status, 415);
  assert.equal((await call(camille, "POST", "/conversations", { kind: "public", name: "Bad Name!" })).status, 400);
  assert.equal((await call(camille, "POST", "/conversations", { kind: "public", name: c.name })).status, 409);
  assert.equal((await call(camille, "POST", `/conversations/${c.id}/messages`, { text: "x".repeat(40001) })).status, 413);
});

test("erasure: the person's words, files and places go; the Chest is told", async () => {
  const c = await channel(camille, "public", { members: [hugo.id] });
  const root = await say(hugo, c.id, "to be erased");
  await say(camille, c.id, "kept reply", root.id);
  const alone = await say(hugo, c.id, "alone");
  await ok(hugo, "PUT", `/messages/${root.id}/reactions`, { emoji: "🎉", on: true });
  const up = await ok(hugo, "POST", "/uploads", { conversation: c.id, size: 4 });
  assert.equal((await fetch(local.url + up.url, { method: "PUT", body: "lost", headers: { "content-type": "text/plain", cookie: `member=${hugo.id}` } })).status, 201);
  const erasure = "era_" + "a".repeat(26);
  const status = await local.chest.deliver({ type: "member.erased", data: { id: hugo.id, erasure, deadline: new Date(Date.now() + 864e5).toISOString() } }, local.url);
  assert.equal(status, 204);
  assert.equal((await local.sql`select 1 from messages where id = ${alone.id}`).length, 0);
  const [kept] = await local.sql`select body, deleted_at from messages where id = ${root.id}`;
  assert.equal(kept.body, "");
  assert.equal((await local.sql`select 1 from reactions where member_id = ${hugo.id}`).length, 0);
  assert.equal((await local.sql`select 1 from conversation_members where member_id = ${hugo.id}`).length, 0);
  const [after] = await local.sql`select last_message_id from conversations where id = ${c.id}`;
  assert.equal(Number(after.last_message_id), root.id, "the conversation's last message is what remains");
  assert.ok(local.chest.acknowledged.includes(erasure));
  assert.ok(![...local.chest.files.keys()].some(name => name.startsWith(`u/${hugo.id}/`)), "their uploads, sent or not, are gone");
});

// watch is a member's page with a conversation on screen (its focus), once
// the Chest knows it.
async function watch(member, conversation) {
  const realtime = await import("@argentic/chest-sdk/realtime");
  const page = connect({ url: local.chest.realtime.url(member.id) });
  const room = page.channel(`c:${conversation}`);
  await new Promise(resolve => room.onJoined(resolve));
  page.focus(`c:${conversation}`);
  await waitFor(async () => (await realtime.online([member.id], { channel: `c:${conversation}` })).watching.includes(member.id));
  return page;
}
async function waitFor(check, ms = 3000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise(r => setTimeout(r, 20));
  }
}

// ---- The Slack redo (8 December 2026).

test("a reply also sent to the channel shows there, counts as unread, and says its root", async () => {
  const c = await channel(camille, "public", { members: [sam.id] });
  const root = await say(camille, c.id, "Root of the thread");
  await ok(sam, "PUT", `/conversations/${c.id}/read`, { message: root.id });
  const reply = await ok(camille, "POST", `/conversations/${c.id}/messages`, { text: "Decided: ship Thursday", thread: root.id, alsoChannel: true });
  assert.equal(reply.alsoChannel, true);
  assert.deepEqual(reply.root, { id: root.id, author: camille.id, text: "Root of the thread" });
  const page = await ok(sam, "GET", `/conversations/${c.id}/messages`);
  assert.ok(page.messages.some(m => m.id === reply.id), "the page of the channel shows it");
  const sidebar = await ok(sam, "GET", "/sidebar");
  assert.equal(sidebar.conversations.find(x => x.id === c.id).unread, 1);
  const thread = await ok(sam, "GET", `/threads/${root.id}`);
  assert.ok(thread.replies.some(m => m.id === reply.id), "and the thread too");
  const plain = await ok(camille, "POST", `/conversations/${c.id}/messages`, { text: "only in the thread", thread: root.id });
  assert.ok(!(await ok(sam, "GET", `/conversations/${c.id}/messages`)).messages.some(m => m.id === plain.id));
  assert.equal((await call(camille, "POST", `/conversations/${c.id}/messages`, { text: "x", alsoChannel: "yes" })).status, 400);
  await ok(camille, "DELETE", `/messages/${reply.id}`);
  assert.equal((await ok(sam, "GET", "/sidebar")).conversations.find(x => x.id === c.id).unread, 0);
});

test("a channel's topic is sealed, set by its members, and written as a line", async () => {
  const c = await channel(camille, "public", { members: [sam.id] });
  const updated = await ok(sam, "PATCH", `/conversations/${c.id}`, { topic: "  Launch   week  " });
  assert.equal(updated.topic, "Launch week");
  const [row] = await local.sql`select topic from conversations where id = ${c.id}`;
  assert.match(row.topic, /^chest:sealed:/u);
  assert.equal((await ok(sam, "GET", `/conversations/${c.id}/details`)).topic, "Launch week");
  assert.ok((await ok(sam, "GET", `/conversations/${c.id}/messages`)).messages.some(m => m.kind === "topic"));
  assert.equal((await call(robin, "PATCH", `/conversations/${c.id}`, { topic: "not mine" })).status, 403);
  assert.ok((await ok(robin, "GET", "/conversations")).some(x => x.id === c.id && x.topic === "Launch week"), "Browse shows it");
});

test("a group mention reaches its members in the conversation, and an edit never adds one", async () => {
  const design = groups[0];
  const c = await channel(sam, "public", { members: [camille.id, robin.id] });
  const m = await say(sam, c.id, `<!group:${design.id}> please review`);
  assert.deepEqual(m.groups, [design.id]);
  const [row] = await local.sql`select mentions from messages where id = ${m.id}`;
  assert.deepEqual(row.mentions, [camille.id], "Camille is in Design and in the channel; Léa is in Design but not in it");
  const plain = await say(sam, c.id, "no mention");
  await ok(sam, "PATCH", `/messages/${plain.id}`, { text: `now <!group:${design.id}>` });
  const [after] = await local.sql`select mentions, mention_groups from messages where id = ${plain.id}`;
  assert.deepEqual([after.mentions, after.mention_groups], [[], []]);
});

test("mute greys a conversation: no notice, and only a mention by name counts", async () => {
  const c = await channel(camille, "public", { members: [sam.id] });
  await ok(sam, "PUT", `/conversations/${c.id}/settings`, { muted: true, notify: "all" });
  const before = local.chest.notifications.length;
  await say(camille, c.id, "<!channel> everyone");
  await say(camille, c.id, "plain words");
  await settled();
  assert.ok(!local.chest.notifications.slice(before).some(i => i.member === sam.id), "nothing reaches Sam");
  let mine = (await ok(sam, "GET", "/sidebar")).conversations.find(x => x.id === c.id);
  assert.deepEqual([mine.muted, mine.mentions], [true, 0]);
  await say(camille, c.id, `<@${sam.id}> you in particular`);
  await settled();
  mine = (await ok(sam, "GET", "/sidebar")).conversations.find(x => x.id === c.id);
  assert.equal(mine.mentions, 1);
  assert.ok(local.chest.notifications.slice(before).some(i => i.member === sam.id), "a mention by name is notified");
});

test("sections are a member's own: made, moved into, renamed, deleted", async () => {
  const c = await channel(camille, "public");
  const s = await ok(camille, "POST", "/sections", { name: "Projects" });
  await ok(camille, "PUT", `/conversations/${c.id}/settings`, { section: s.id });
  let side = await ok(camille, "GET", "/sidebar");
  assert.equal(side.conversations.find(x => x.id === c.id).section, s.id);
  assert.deepEqual(side.sections.map(x => x.name), ["Projects"]);
  assert.equal((await call(sam, "PATCH", `/sections/${s.id}`, { name: "Mine" })).status, 404, "nobody else's");
  const other = await ok(sam, "POST", "/sections", { name: "Sam's" });
  assert.equal((await call(camille, "PUT", `/conversations/${c.id}/settings`, { section: other.id })).status, 400);
  await ok(camille, "PATCH", `/sections/${s.id}`, { name: "Launch" });
  await ok(camille, "DELETE", `/sections/${s.id}`);
  side = await ok(camille, "GET", "/sidebar");
  assert.deepEqual([side.sections.length, side.conversations.find(x => x.id === c.id).section], [0, null]);
});

test("a status: its words sealed, its emoji a sign, expired when its time is past; away and pause by hand", async () => {
  const me = await ok(robin, "PUT", "/status", { emoji: "🌴", text: "On holiday", until: null, away: true });
  assert.deepEqual([me.mood.emoji, me.mood.text, me.mood.away], ["🌴", "On holiday", true]);
  const [row] = await local.sql`select text from statuses where member_id = ${robin.id}`;
  assert.match(row.text, /^chest:sealed:/u);
  const [seen] = await ok(sam, "GET", `/people?ids=${robin.id}`);
  assert.equal(seen.mood.text, "On holiday");
  await local.sql`update statuses set until = now() - interval '1 minute' where member_id = ${robin.id}`;
  const [expired] = await ok(sam, "GET", `/people?ids=${robin.id}`);
  assert.deepEqual([expired.mood.emoji, expired.mood.text, expired.mood.away], [null, null, true]);
  assert.equal((await call(robin, "PUT", "/status", { emoji: "ab" })).status, 400);

  // Paused: no notice until then.
  const d = await ok(sam, "POST", "/direct", { members: [robin.id] });
  await ok(robin, "PUT", "/status", { pausedUntil: new Date(Date.now() + 3600e3).toISOString() });
  const before = local.chest.notifications.length;
  await say(sam, d.id, "are you there?");
  await settled();
  assert.ok(!local.chest.notifications.slice(before).some(i => i.member === robin.id));
  await ok(robin, "PUT", "/status", { pausedUntil: null, away: false });
});

test("Later: saved with a reminder on a quarter hour, reminded once by the schedule, completed", async () => {
  const c = await channel(camille, "public", { members: [sam.id] });
  const m = await say(camille, c.id, "Remember the invoices");
  const soon = new Date(Date.now() + 3600e3);
  soon.setUTCMinutes(0, 0, 0);
  assert.equal((await call(sam, "PUT", `/messages/${m.id}/saved`, { on: true, remindAt: new Date(soon.getTime() + 7 * 60e3).toISOString() })).status, 400, "quarter hours only");
  await ok(sam, "PUT", `/messages/${m.id}/saved`, { on: true, remindAt: soon.toISOString() });
  let later = await ok(sam, "GET", "/later");
  assert.deepEqual([later[0].message.id, later[0].remindAt], [m.id, soon.toISOString()]);
  assert.equal((await ok(sam, "GET", "/sidebar")).laterCount, 1);
  await local.sql`update saved set remind_at = now() - interval '1 minute' where message_id = ${m.id}`;
  const before = local.chest.notifications.length;
  assert.equal(await local.chest.run("reminders", local.url), 204);
  assert.equal(await local.chest.run("reminders", local.url), 204);
  const sent = local.chest.notifications.slice(before).filter(i => i.member === sam.id && i.key === `r:${m.id}`);
  assert.equal(sent.length, 1, "once");
  assert.ok(!JSON.stringify(sent).includes("invoices"), "never the words");
  await ok(sam, "PUT", `/messages/${m.id}/saved`, { on: true, done: true });
  assert.equal((await ok(sam, "GET", "/later")).length, 0);
  later = await ok(sam, "GET", "/later?done");
  assert.ok(later[0].doneAt);
});

test("Activity: mentions and reactions to the member's messages; Sent; a channel's files; Mark all read", async () => {
  const c = await channel(lea, "public", { members: [hugo.id] });
  const mine = await say(lea, c.id, "Léa's idea");
  await ok(hugo, "PUT", `/messages/${mine.id}/reactions`, { emoji: "🎉", on: true });
  await say(hugo, c.id, `<@${lea.id}> great idea`);
  assert.ok((await ok(lea, "GET", "/sidebar")).reactionsUnread >= 1);
  const items = await ok(lea, "GET", "/activity");
  assert.deepEqual(items.slice(0, 2).map(i => i.kind), ["mention", "reaction"]);
  await ok(lea, "PUT", "/activity/seen", {});
  assert.equal((await ok(lea, "GET", "/sidebar")).reactionsUnread, 0);
  assert.ok((await ok(lea, "GET", "/sent")).some(m => m.id === mine.id));
  assert.deepEqual(await ok(lea, "GET", `/conversations/${c.id}/files`), []);
  assert.ok((await ok(lea, "GET", "/sidebar")).conversations.some(x => x.unread > 0));
  await ok(lea, "PUT", "/read", {});
  assert.ok((await ok(lea, "GET", "/sidebar")).conversations.every(x => x.unread === 0));
});

test("search filters: has:link and has:pin, from a member's id", async () => {
  const c = await channel(camille, "public");
  const linked = await say(camille, c.id, "the zebra notes https://example.com/z");
  const pinned = await say(camille, c.id, "zebra pinned");
  await say(camille, c.id, "zebra plain");
  await ok(camille, "PUT", `/messages/${pinned.id}/pin`, { on: true });
  const ids = async q => (await ok(camille, "GET", `/search?q=${encodeURIComponent(q)}`)).messages.map(m => m.id);
  assert.deepEqual(await ids("zebra has:link"), [linked.id]);
  assert.deepEqual(await ids("zebra has:pin"), [pinned.id]);
  assert.equal((await ids(`zebra from:${camille.id}`)).length, 3);
});
