import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { ActivityItem, Conversation, LaterItem, Message as MessageData, Person } from "../shared/types.js";
import { memberId, normalize } from "../shared/rules.js";
import { day, stamp, time } from "../shared/format.js";
import { defaultTab, draftKey } from "./store.js";
import { nameOf, useActions, useStore, useWords, whereOf } from "./context.js";
import { Avatar, Button, Empty, Icon, Menu, Tabs, type MenuItem } from "./ui.js";
import { Message, remindItems } from "./Message.js";
import { Composer } from "./Composer.js";
import { Text } from "./Text.js";
import { BackButton } from "./Conversation.js";

// goTo opens a message where it is.
const goTo = (a: ReturnType<typeof useActions>, m: MessageData) => void a.go({ view: "conversation", id: m.conversation, thread: m.thread, message: m.thread === null ? m.id : null });

// The member's views: Threads, Activity, Later, Drafts & sent; Search;
// the channels to browse and the people of the team.

function ViewHead({ title, children, tabs }: { title: string; children?: ReactNode; tabs?: ReactNode }) {
  return (
    <header className="view-head">
      <div className="view-title"><BackButton /><h1>{title}</h1>{children ? <div className="view-tools">{children}</div> : null}</div>
      {tabs}
    </header>
  );
}

// Where a message is, and when: the line above it in a list.
function Context({ m, extra, open }: { m: MessageData; extra?: ReactNode; open?: boolean }) {
  const w = useWords();
  const a = useActions();
  const where = useStore(s => whereOf(s.viewing?.id === m.conversation ? s.viewing : s.conversations.find(c => c.id === m.conversation), s.people, s.me.id, w));
  const zone = useStore(s => s.me.timeZone);
  const now = useStore(s => s.now);
  return (
    <div className="item-context">
      {extra}
      {where ? (open ? <button type="button" className="open-title item-where" onClick={e => { e.stopPropagation(); goTo(a, m); }}>{where}</button> : <span className="item-where">{where}</span>) : null}
      <span className="muted">{day(m.createdAt, zone, w, new Date(now))}</span>
    </div>
  );
}

export function ListView() {
  const w = useWords();
  const a = useActions();
  const list = useStore(s => s.list);
  const route = useStore(s => s.route);
  if (route.view !== "threads" && route.view !== "activity" && route.view !== "later" && route.view !== "drafts") return null;
  const view = route.view;
  const tab = list?.view === view ? list.tab : defaultTab[view];
  const setTab = (t: string) => void a.loadList(view, t);
  const title = { threads: w.threads, activity: w.activity, later: w.later, drafts: w.draftsSent }[view];
  const tabs = view === "activity" ? <Tabs value={tab} label={title} onChange={setTab} tabs={[["all", w.all], ["mentions", w.mentions], ["reactions", w.reactions]]} />
    : view === "later" ? <Tabs value={tab} label={title} onChange={setTab} tabs={[["progress", w.inProgress], ["done", w.completed]]} />
    : view === "drafts" ? <Tabs value={tab} label={title} onChange={setTab} tabs={[["drafts", w.drafts], ["sent", w.sent]]} /> : null;
  const loading = !list || list.view !== view || (list.loading && !list.threads.length && !list.activity.length && !list.later.length && !list.messages.length);
  return (
    <main className="main view" aria-label={title}>
      <ViewHead title={title} tabs={tabs} />
      <div className="view-body" aria-busy={loading}>
        {loading ? null
          : view === "threads" ? <Threads />
          : view === "activity" ? <Activity tab={tab} />
          : view === "later" ? <Later done={tab === "done"} />
          : tab === "sent" ? <Sent /> : <Drafts />}
        {list?.more && !loading ? <div className="more-row"><Button kind="secondary" small disabled={list.loading} onClick={() => void a.loadList(view, tab, true)}>{w.loadMore}</Button></div> : null}
      </div>
    </main>
  );
}

function Threads() {
  const w = useWords();
  const a = useActions();
  const threads = useStore(s => s.list?.threads ?? []);
  if (!threads.length) return <Empty>{w.threadsEmpty}</Empty>;
  return (
    <ul className="items">
      {threads.map(t => {
        const earlier = t.root.replyCount - t.latest.length;
        return (
          <li key={t.root.id} className={t.unread ? "item thread-item is-unread" : "item thread-item"}>
            <Context m={t.root} />
            <Message m={t.root} grouped={false} inThread focused={false} highlighted={false} />
            {earlier > 0 ? <button type="button" className="link-button earlier" onClick={() => void a.go({ view: "conversation", id: t.root.conversation, thread: t.root.id, message: null })}>{w.earlierReplies(earlier)}</button> : null}
            {t.latest.map(m => <Message key={m.id} m={m} grouped={false} inThread focused={false} highlighted={false} />)}
            <ReplyInPlace conversation={t.root.conversation} root={t.root.id} />
          </li>
        );
      })}
    </ul>
  );
}

// ReplyInPlace answers a thread from the Threads view: a line that opens
// into a composer.
function ReplyInPlace({ conversation, root }: { conversation: number; root: number }) {
  const w = useWords();
  const [open, setOpen] = useState(false);
  const joined = useStore(s => s.conversations.some(c => c.id === conversation && c.joined && !c.archived));
  const draft = useStore(s => !!s.drafts[draftKey(conversation, root)]);
  if (!joined) return null;
  return open || draft ? <div className="reply-in-place"><Composer conversation={conversation} thread={root} compact /></div>
    : <button type="button" className="reply-line" onClick={() => setOpen(true)}>{w.replyPlaceholder}</button>;
}

function Activity({ tab }: { tab: string }) {
  const w = useWords();
  const a = useActions();
  const items = useStore(s => s.list?.activity ?? []);
  const people = useStore(s => s.people);
  const seen = useStore(s => s.activitySeen);
  const conversations = useStore(s => s.conversations);
  const seenAtOpen = useRef(seen);
  const open = (m: MessageData) => void a.go({ view: "conversation", id: m.conversation, thread: m.thread, message: m.thread === null ? m.id : null });
  useEffect(() => { void a.seeActivity(); }, []);
  const shown = items.filter(i => tab === "all" || (tab === "mentions" ? i.kind === "mention" : i.kind === "reaction"));
  if (!shown.length) return <Empty>{w.activityEmpty}</Empty>;
  const isNew = (i: ActivityItem) => i.kind === "reaction" ? i.at > seenAtOpen.current : (conversations.find(c => c.id === i.message.conversation)?.lastRead ?? Infinity) < i.message.id;
  return (
    <ul className="items">
      {shown.map(i => (
        <li key={`${i.kind}${i.message.id}${i.kind === "reaction" ? i.member + i.emoji : ""}`} className={isNew(i) ? "item is-unread" : "item"}>
          <div className="activity" onClick={() => open(i.message)}>
            <span className="activity-mark">{i.kind === "reaction" ? <span className="activity-emoji">{i.emoji}</span> : <Icon name="at" />}</span>
            <span className="activity-main">
              <span className="activity-line">
                <button type="button" className="open-title" onClick={e => { e.stopPropagation(); open(i.message); }}><strong>{i.kind === "reaction" ? w.reactedToYours(nameOf(people[i.member], w)) : w.mentionedYou(nameOf(people[i.message.author], w))}</strong></button>
                <ActivityWhere m={i.message} at={i.at} />
              </span>
              <span className="activity-text">{i.message.text ? <Text text={i.message.text.length > 300 ? i.message.text.slice(0, 300) + "…" : i.message.text} /> : <span className="muted">{w.sealedMessage}</span>}</span>
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function ActivityWhere({ m, at }: { m: MessageData; at: string }) {
  const w = useWords();
  const where = useStore(s => whereOf(s.conversations.find(c => c.id === m.conversation), s.people, s.me.id, w));
  const zone = useStore(s => s.me.timeZone);
  const now = useStore(s => s.now);
  return <span className="muted">{where ? `${w.inWhere(where)} · ` : ""}{stamp(at, zone, w, new Date(now))}</span>;
}

function Later({ done }: { done: boolean }) {
  const w = useWords();
  const a = useActions();
  const items = useStore(s => s.list?.later ?? []);
  const zone = useStore(s => s.me.timeZone);
  const now = useStore(s => s.now);
  if (!items.length) return <Empty>{done ? w.laterDoneEmpty : w.laterEmpty}</Empty>;
  const when = (l: LaterItem) => {
    if (!l.remindAt || done) return null;
    const label = stamp(l.remindAt, zone, w, new Date(now));
    return <span className={Date.parse(l.remindAt) < Date.parse(now) ? "due overdue" : "due"}><Icon name="clock" size={12} />{Date.parse(l.remindAt) < Date.parse(now) ? w.overdue(label) : w.due(label)}</span>;
  };
  return (
    <ul className="items">
      {items.map(l => {
        const menu: MenuItem[] = [
          { label: w.remindMe, icon: "clock", run: () => undefined, items: remindItems(l.message.id, a, w) },
          ...(l.remindAt ? [{ label: w.removeReminder, icon: "close" as const, run: () => void a.later(l.message.id, { on: true, remindAt: null }) }] : []),
          "separator",
          { label: w.removeFromLater, icon: "trash", danger: true, run: () => void a.later(l.message.id, { on: false }) },
        ];
        return (
          <li key={l.message.id} className="item later-item">
            <button type="button" className={done ? "check is-on" : "check"} title={done ? w.markIncomplete : w.markComplete} aria-label={done ? w.markIncomplete : w.markComplete} aria-pressed={done}
              onClick={() => void a.later(l.message.id, { on: true, done: !done })}>{done ? <Icon name="check" size={12} /> : null}</button>
            <div className="later-main">
              <Context m={l.message} extra={when(l)} />
              <div className="later-open" onClick={() => goTo(a, l.message)}>
                <LaterMessage m={l.message} />
              </div>
            </div>
            <Menu label={w.moreActions} items={menu} align="end" />
          </li>
        );
      })}
    </ul>
  );
}

function LaterMessage({ m }: { m: MessageData }) {
  const w = useWords();
  const a = useActions();
  const author = useStore(s => s.people[m.author]);
  return (
    <span className="later-message">
      <Avatar person={author} size={24} />
      <span>
        <button type="button" className="open-title" onClick={e => { e.stopPropagation(); goTo(a, m); }}><strong>{nameOf(author, w)}</strong></button>
        {m.deleted ? <span className="muted"> {w.deletedMessage}</span> : m.text ? <Text text={m.text.length > 400 ? m.text.slice(0, 400) + "…" : m.text} /> : <span className="muted"> {w.sealedMessage}</span>}
      </span>
    </span>
  );
}

function Drafts() {
  const w = useWords();
  const a = useActions();
  const drafts = useStore(s => s.drafts);
  const conversations = useStore(s => s.conversations);
  const people = useStore(s => s.people);
  const me = useStore(s => s.me.id);
  const entries = Object.entries(drafts);
  if (!entries.length) return <Empty>{w.draftsEmpty}</Empty>;
  return (
    <ul className="items">
      {entries.map(([key, text]) => {
        const [c, t] = key.split(":").map(Number) as [number, number];
        const conversation = conversations.find(x => x.id === c);
        return (
          <li key={key} className="item">
            <div className="draft" onClick={() => void a.go({ view: "conversation", id: c, thread: t || null, message: null })}>
              <span className="item-context"><Icon name="compose" size={12} /><button type="button" className="open-title item-where" onClick={e => { e.stopPropagation(); void a.go({ view: "conversation", id: c, thread: t || null, message: null }); }}>{whereOf(conversation, people, me, w)}{t ? ` · ${w.thread}` : ""}</button></span>
              <Text text={text} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Sent() {
  const w = useWords();
  const a = useActions();
  const messages = useStore(s => s.list?.messages ?? []);
  if (!messages.length) return <Empty>{w.sentEmpty}</Empty>;
  return (
    <ul className="items">
      {messages.map(m => (
        <li key={m.id} className="item">
          <div className="draft" onClick={() => goTo(a, m)}>
            <Context m={m} open />
            {m.text ? <Text text={m.text} /> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

// Search: words in a field, filters as chips; results newest first, the
// words found marked.
type Chip = { key: string; label: string };
const filterPattern = /^(in:#?[a-z0-9_-]+|from:@?\S+|has:(file|link|pin|reaction)|is:thread|during:(today|yesterday|week|month)|before:\d{4}-\d{2}-\d{2}|after:\d{4}-\d{2}-\d{2})$/u;

export function SearchView() {
  const w = useWords();
  const a = useActions();
  const search = useStore(s => s.search);
  const people = useStore(s => s.people);
  const conversations = useStore(s => s.conversations);
  const zone = useStore(s => s.me.timeZone);
  const now = useStore(s => s.now);
  const q = search?.q ?? "";
  const parts = q.split(/\s+/u).filter(Boolean);
  const [words, setWords] = useState(() => parts.filter(p => !filterPattern.test(p)).join(" "));
  const filters = parts.filter(p => filterPattern.test(p));
  const results = useRef<HTMLUListElement>(null);
  useEffect(() => { setWords(parts.filter(p => !filterPattern.test(p)).join(" ")); }, [q]);
  const run = (nextWords: string, nextFilters: string[]) => {
    const query = [...nextFilters, nextWords.trim()].filter(Boolean).join(" ");
    void a.go({ view: "search", q: query }, { replace: true });
  };
  const submit = (e: FormEvent) => { e.preventDefault(); run(words, filters); };
  const setFilter = (prefix: string, value: string | null) => run(words, [...filters.filter(f => !f.startsWith(prefix)), ...(value ? [value] : [])]);
  const chipLabel = (f: string): string => {
    const [k, ...rest] = f.split(":");
    const v = rest.join(":");
    if (k === "from") { const id = v.replace(/^@/u, ""); return `${w.from} ${memberId.test(id) ? nameOf(people[id], w) : id}`; }
    if (k === "in") return `${w.in} #${v.replace(/^#/u, "")}`;
    if (k === "has") return ({ file: w.hasFile, link: w.hasLink, pin: w.hasPin, reaction: w.hasReaction } as Record<string, string>)[v] ?? f;
    if (k === "is") return w.isThread;
    if (k === "during") return ({ today: w.duringToday, yesterday: w.duringYesterday, week: w.duringWeek, month: w.duringMonth } as Record<string, string>)[v] ?? f;
    return f;
  };
  const chips: Chip[] = filters.map(f => ({ key: f, label: chipLabel(f) }));

  // The words found, marked (CSS Highlight API where the browser has it).
  useLayoutEffect(() => {
    const registry = (globalThis as unknown as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights;
    const HighlightClass = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!registry || !HighlightClass || !results.current) return;
    const terms = words.split(/\s+/u).map(t => normalize(t.replace(/"/gu, ""))).filter(t => t.length > 1);
    const ranges: Range[] = [];
    if (terms.length) {
      const walker = document.createTreeWalker(results.current, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? "";
        const folded = text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
        // Folding keeps lengths only where no accent was taken away.
        if (folded.length !== text.length) continue;
        for (const term of terms) {
          for (let at = folded.indexOf(term); at >= 0; at = folded.indexOf(term, at + term.length)) {
            const r = document.createRange();
            r.setStart(node, at);
            r.setEnd(node, at + term.length);
            ranges.push(r);
          }
        }
      }
    }
    registry.set("found", new HighlightClass(...ranges));
    return () => { registry.delete("found"); };
  }, [search?.messages, words]);

  const people0 = Object.values(people).filter(p => p.status === "member").sort((x, y) => x.name.localeCompare(y.name)).slice(0, 30);
  const channels = conversations.filter(c => c.kind !== "direct").sort((x, y) => x.name!.localeCompare(y.name!));
  return (
    <main className="main view" aria-label={w.search}>
      <header className="view-head">
        <div className="view-title"><BackButton /><h1>{w.search}</h1></div>
        <form className="search-form" role="search" onSubmit={submit}>
          <div className="search-field">
            <Icon name="search" />
            {chips.map(c => (
              <span key={c.key} className="chip">{c.label}<button type="button" aria-label={`${w.remove} ${c.label}`} onClick={() => run(words, filters.filter(f => f !== c.key))}><Icon name="close" size={10} /></button></span>
            ))}
            <input autoFocus type="search" value={words} onChange={e => setWords(e.target.value)} placeholder={w.searchPlaceholder} aria-label={w.searchPlaceholder} />
          </div>
          <div className="search-filters">
            <Menu className="filter-button" label={w.from} items={[{ label: w.anyone, run: () => setFilter("from:", null) }, "separator", ...people0.map((p): MenuItem => ({ label: p.name, run: () => setFilter("from:", `from:${p.id}`) }))]}>{w.from}<Icon name="down" size={12} /></Menu>
            <Menu className="filter-button" label={w.in} items={[{ label: w.anywhere, run: () => setFilter("in:", null) }, "separator", ...channels.map((c): MenuItem => ({ label: `#${c.name}`, run: () => setFilter("in:", `in:#${c.name}`) }))]}>{w.in}<Icon name="down" size={12} /></Menu>
            <Menu className="filter-button" label={w.has} items={(["file", "link", "pin", "reaction"] as const).map(h => ({ label: chipLabel(`has:${h}`), checked: filters.includes(`has:${h}`), run: () => run(words, filters.includes(`has:${h}`) ? filters.filter(f => f !== `has:${h}`) : [...filters, `has:${h}`]) }))}>{w.has}<Icon name="down" size={12} /></Menu>
            <Menu className="filter-button" label={w.during} items={(["today", "yesterday", "week", "month"] as const).map(d => ({ label: chipLabel(`during:${d}`), checked: filters.includes(`during:${d}`), run: () => setFilter("during:", `during:${d}`) }))}>{w.during}<Icon name="down" size={12} /></Menu>
            <button type="button" className={`filter-button${filters.includes("is:thread") ? " is-on" : ""}`} aria-pressed={filters.includes("is:thread")} onClick={() => run(words, filters.includes("is:thread") ? filters.filter(f => f !== "is:thread") : [...filters, "is:thread"])}>{w.isThread}</button>
            {chips.length ? <button type="button" className="link-button" onClick={() => run(words, [])}>{w.clearFilters}</button> : null}
          </div>
        </form>
      </header>
      <div className="view-body">
        {!q ? <p className="muted search-hint">{w.searchHint}</p> : null}
        {search?.loading && !search.messages.length ? <p className="muted search-hint" role="status">{w.searching}</p> : null}
        {search && q && !search.loading && !search.messages.length && !search.error ? <Empty>{w.noResults}</Empty> : null}
        {search?.error ? <p className="muted search-hint" role="alert">{w.failed}</p> : null}
        {search?.messages.length ? <p className="muted results-count" role="status">{w.results(search.messages.length)}</p> : null}
        <ul ref={results} className="items results">
          {search?.messages.map(m => (
            <li key={m.id} className="item result">
              <div className="result-open" onClick={() => goTo(a, m)}>
                <Context m={m} open />
                <ResultMessage m={m} />
              </div>
            </li>
          ))}
        </ul>
        {search && q && !search.loading && search.messages.length ? (
          <div className="more-row">
            {search.done ? <p className="muted">{w.searchedAll}</p> : (
              <>
                {search.through ? <p className="muted">{w.searchedBack(day(search.through, zone, w, new Date(now)))}</p> : null}
                <Button kind="secondary" small onClick={() => void a.search(q, true)}>{w.searchOlder}</Button>
              </>
            )}
          </div>
        ) : search?.loading && search.messages.length ? <p className="muted search-hint">{w.searching}</p> : null}
      </div>
    </main>
  );
}

function ResultMessage({ m }: { m: MessageData }) {
  const w = useWords();
  const author = useStore(s => s.people[m.author]);
  const zone = useStore(s => s.me.timeZone);
  return (
    <span className="later-message">
      <Avatar person={author} size={24} />
      <span>
        <span className="result-head"><strong>{nameOf(author, w)}</strong><span className="muted">{time(m.createdAt, zone, w)}</span></span>
        {m.text ? <Text text={m.text} /> : <span className="muted"> {w.sealedMessage}</span>}
      </span>
    </span>
  );
}

// Browse: every public channel, to find and join.
export function BrowseView() {
  const w = useWords();
  const a = useActions();
  const browse = useStore(s => s.browse);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"all" | "archived">("all");
  const [sort, setSort] = useState<"name" | "members" | "newest">("name");
  const found = (browse ?? []).filter(c => (tab === "archived") === c.archived && (!q || c.name!.includes(normalize(q)) || normalize(c.topic ?? "").includes(normalize(q))))
    .sort((x, y) => sort === "members" ? y.memberCount - x.memberCount : sort === "newest" ? y.createdAt.localeCompare(x.createdAt) : x.name!.localeCompare(y.name!));
  const open = (c: Conversation) => void a.go({ view: "conversation", id: c.id, thread: null, message: null });
  return (
    <main className="main view" aria-label={w.browseChannels}>
      <ViewHead title={w.browseChannels} tabs={<Tabs value={tab} label={w.browseChannels} onChange={setTab} tabs={[["all", w.allChannels], ["archived", w.archived]]} />}>
        <Button kind="primary" small icon="plus" onClick={() => a.openDialog({ kind: "create", ...(q ? { name: normalize(q).replace(/[^a-z0-9_-]+/gu, "-") } : {}) })}>{w.createChannel}</Button>
      </ViewHead>
      <div className="view-body">
        <div className="list-tools">
          <input className="input" type="search" autoFocus placeholder={w.browseSearch} aria-label={w.browseSearch} value={q} onChange={e => setQ(e.target.value)} />
          <Menu className="filter-button" label={w.sortBy} items={(["name", "members", "newest"] as const).map(s => ({ label: { name: w.sortName, members: w.sortMembers, newest: w.sortNewest }[s], checked: sort === s, run: () => setSort(s) }))}>
            {w.sortBy}: {{ name: w.sortName, members: w.sortMembers, newest: w.sortNewest }[sort]}<Icon name="down" size={12} />
          </Menu>
        </div>
        {browse === null ? null : !found.length ? <Empty>{w.noChannels}</Empty> : (
          <ul className="rows channel-rows">
            {found.map(c => (
              <li key={c.id} className="row channel-row">
                <button type="button" className="row-main stacked" onClick={() => open(c)}>
                  <span className="row-name"><Icon name="hash" size={14} />{c.name}{c.joined ? <span className="tag">{w.joined}</span> : null}</span>
                  <span className="muted small">{w.membersCount(c.memberCount)}{c.topic ? ` · ${c.topic}` : ""}</span>
                </button>
                {!c.archived ? (c.joined
                  ? (!c.isDefault ? <Button kind="secondary" small onClick={() => void a.leave(c.id)}>{w.leave}</Button> : null)
                  : <Button kind="primary" small onClick={() => void a.join(c.id)}>{w.join}</Button>) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}

// People: the team, to find someone and write to them.
export function PeopleView() {
  const w = useWords();
  const a = useActions();
  const directory = useStore(s => s.directory);
  const away = useStore(s => s.away);
  const now = useStore(s => s.now);
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => void a.loadDirectory(q.trim()), 200);
    return () => clearTimeout(timer);
  }, [q]);
  const people: Person[] = directory?.people ?? [];
  return (
    <main className="main view" aria-label={w.directory}>
      <ViewHead title={w.directory} />
      <div className="view-body">
        <div className="list-tools">
          <input className="input" type="search" autoFocus placeholder={w.peopleSearch} aria-label={w.peopleSearch} value={q} onChange={e => setQ(e.target.value)} />
        </div>
        {directory && !directory.loading && !people.length ? <Empty>{w.noPeople}</Empty> : null}
        <ul className="people-grid">
          {people.map(p => (
            <li key={p.id}>
              <button type="button" className="person" onClick={() => a.openPanel({ kind: "profile", id: p.id })}>
                <Avatar person={p} size={36} presence />
                <span className="person-text">
                  <span className="person-name">{p.name}</span>
                  <span className="muted small">{p.mood?.emoji ? `${p.mood.emoji} ` : ""}{p.mood?.text ?? (away[p.id] === false ? w.active : p.timeZone ? w.localTime(time(now, p.timeZone, w)) : "")}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {directory?.next ? <div className="more-row"><Button kind="secondary" small disabled={directory.loading} onClick={() => void a.loadDirectory(directory.q, true)}>{w.loadMore}</Button></div> : null}
      </div>
    </main>
  );
}

