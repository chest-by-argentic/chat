import { useEffect, useState, type MouseEvent } from "react";
import type { Conversation, Section } from "../shared/types.js";
import type { Route } from "../shared/types.js";
import { pathOf } from "../shared/route.js";
import { time, day } from "../shared/format.js";
import { draftKey } from "./store.js";
import { nameOf, titleOf, useActions, useSnapshot, useStore, useWords } from "./context.js";
import { Avatar, Icon, Menu, MenuList, copy, type IconName, type MenuItem } from "./ui.js";

// The sidebar: the organisation, Jump to, the member's views, their
// sections of conversations, and themselves. States are ink and weight,
// never colour.

const foldedKey = "chat.folded";
const readFolded = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(foldedKey) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

export function Sidebar() {
  const w = useWords();
  const a = useActions();
  const organization = useStore(s => s.organization);
  const conversations = useStore(s => s.conversations);
  const sections = useStore(s => s.sections);
  const people = useStore(s => s.people);
  const me = useStore(s => s.me.id);
  const [folded, setFolded] = useState<string[]>([]);
  useEffect(() => setFolded(readFolded()), []);
  const fold = (key: string) => {
    const next = folded.includes(key) ? folded.filter(k => k !== key) : [...folded, key];
    setFolded(next);
    try { localStorage.setItem(foldedKey, JSON.stringify(next)); } catch { /* kept for this page */ }
  };

  const open = conversations.filter(c => c.joined && !c.archived);
  const known = new Set(sections.map(s => s.id));
  const byName = (x: Conversation, y: Conversation) => Number(x.muted) - Number(y.muted) || titleOf(x, people, me, w).localeCompare(titleOf(y, people, me, w));
  const byActivity = (x: Conversation, y: Conversation) => Number(x.muted) - Number(y.muted) || (y.lastMessageAt ?? "").localeCompare(x.lastMessageAt ?? "");
  const sort = (list: Conversation[]) => [...list.filter(c => c.kind !== "direct").sort(byName), ...list.filter(c => c.kind === "direct").sort(byActivity)];
  const starred = sort(open.filter(c => c.starred));
  const rest = open.filter(c => !c.starred);
  const own = (id: number) => sort(rest.filter(c => c.section === id));
  const channels = rest.filter(c => c.kind !== "direct" && (c.section === null || !known.has(c.section))).sort(byName);
  const direct = rest.filter(c => c.kind === "direct" && (c.section === null || !known.has(c.section))).sort(byActivity);

  return (
    <nav className="sidebar" aria-label={w.sidebar}>
      <header className="side-head">
        <span className="org" title={organization}>{organization}</span>
        <button type="button" className="btn btn-ghost btn-icon btn-small" title={`${w.newMessage} (⌘N)`} aria-label={w.newMessage} onClick={() => a.openDialog({ kind: "direct" })}><Icon name="compose" /></button>
      </header>
      <button type="button" className="jump" onClick={() => a.openDialog({ kind: "switcher" })}>
        <Icon name="search" size={14} /><span>{w.jumpTo}</span><kbd>⌘K</kbd>
      </button>
      <div className="side-scroll">
        <Views />
        {starred.length ? <Group id="starred" name={w.starred} folded={folded.includes("starred")} onFold={() => fold("starred")} list={starred} /> : null}
        {sections.map(s => <Group key={s.id} id={`s${s.id}`} name={s.name} section={s} folded={folded.includes(`s${s.id}`)} onFold={() => fold(`s${s.id}`)} list={own(s.id)} />)}
        <Group id="channels" name={w.channels} folded={folded.includes("channels")} onFold={() => fold("channels")} list={channels} add={[
          { label: w.createChannel, icon: "plus", run: () => a.openDialog({ kind: "create" }) },
          { label: w.browseChannels, icon: "hash", run: () => void a.go({ view: "browse" }) },
        ]} />
        <Group id="direct" name={w.directMessages} folded={folded.includes("direct")} onFold={() => fold("direct")} list={direct} add={[
          { label: w.newMessage, icon: "compose", run: () => a.openDialog({ kind: "direct" }) },
          { label: w.directory, icon: "people", run: () => void a.go({ view: "people" }) },
        ]} />
      </div>
      <Me />
    </nav>
  );
}

function Views() {
  const w = useWords();
  const a = useActions();
  const route = useStore(s => s.route);
  const threads = useStore(s => s.threadsUnread);
  const mentions = useStore(s => s.conversations.reduce((n, c) => n + (c.notify === "none" ? 0 : c.mentions), 0));
  const reactions = useStore(s => s.reactionsUnread);
  const later = useStore(s => s.laterCount);
  const drafts = useStore(s => Object.keys(s.drafts).length);
  const item = (view: "threads" | "activity" | "later" | "drafts", icon: IconName, label: string, count: number, ink: boolean, shown = true) => shown ? (
    <li>
      <a href={pathOf({ view })} className={`side-row view${route.view === view ? " is-open" : ""}${ink ? " is-unread" : ""}`} aria-current={route.view === view ? "page" : undefined}
        onClick={e => { e.preventDefault(); void a.go({ view }); }}>
        <span className="side-icon"><Icon name={icon} /></span>
        <span className="side-name">{label}</span>
        {count ? <span className={ink ? "badge" : "count"}>{count > 99 ? "99+" : count}</span> : null}
      </a>
    </li>
  ) : null;
  return (
    <ul className="side-views">
      {item("threads", "threads", w.threads, threads, threads > 0)}
      {item("activity", "at", w.activity, mentions, mentions > 0 || reactions > 0)}
      {item("later", "later", w.later, later, false)}
      {item("drafts", "compose", w.draftsSent, drafts, false)}
    </ul>
  );
}

function Group({ id, name, list, folded, onFold, add, section }: { id: string; name: string; list: Conversation[]; folded: boolean; onFold: () => void; add?: MenuItem[]; section?: Section }) {
  const w = useWords();
  const a = useActions();
  const viewing = useStore(s => (s.route.view === "conversation" ? s.route.id : null));
  const shown = folded ? list.filter(c => c.id === viewing || (!c.muted && (c.unread > 0 || c.mentions > 0))) : list;
  const menu: MenuItem[] = [
    ...(add ?? []),
    ...(section ? [
      { label: w.renameSection, icon: "edit" as const, run: () => a.openDialog({ kind: "section", id: section.id, name: section.name }) },
      { label: w.deleteSection, icon: "trash" as const, danger: true, run: () => a.openDialog({ kind: "confirm", text: w.confirmDeleteSection(section.name), action: w.deleteSection, danger: true, run: () => a.deleteSection(section.id) }) },
    ] : []),
    ...(add || section ? ["separator" as const] : []),
    { label: w.createSection, icon: "plus", run: () => a.openDialog({ kind: "section" }) },
  ];
  return (
    <section className="side-group" aria-labelledby={`g-${id}`}>
      <div className="side-group-head">
        <button type="button" className="side-fold" aria-expanded={!folded} aria-label={w.collapse(name)} onClick={onFold} id={`g-${id}`}>
          <Icon name={folded ? "right" : "down"} size={12} /><span>{name}</span>
        </button>
        <Menu label={w.sectionActions(name)} icon="more" items={menu} className="btn btn-ghost btn-icon btn-small side-group-menu" />
        {add ? <Menu label={(add[0] as { label: string }).label} icon="plus" items={add} className="btn btn-ghost btn-icon btn-small side-group-add" /> : null}
      </div>
      <ul>
        {shown.map(c => <Row key={c.id} c={c} />)}
      </ul>
    </section>
  );
}

function Row({ c }: { c: Conversation }) {
  const w = useWords();
  const a = useActions();
  const snapshot = useSnapshot();
  const people = useStore(s => s.people);
  const me = useStore(s => s.me.id);
  const open = useStore(s => s.route.view === "conversation" && s.route.id === c.id);
  const draft = useStore(s => !!s.drafts[draftKey(c.id, null)]);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const name = titleOf(c, people, me, w);
  const others = c.people.filter(p => p !== me);
  const person = c.kind === "direct" && others.length <= 1 ? people[others[0] ?? me] : undefined;
  const unread = !c.muted && (c.unread > 0 || c.mentions > 0);
  const route: Route = { view: "conversation", id: c.id, thread: null, message: null };
  const contextMenu = (e: MouseEvent) => {
    e.preventDefault();
    setAt({ x: e.clientX, y: e.clientY });
  };
  return (
    <li className="side-item">
      <a href={pathOf(route)} className={`side-row${open ? " is-open" : ""}${unread ? " is-unread" : ""}${c.muted ? " is-muted" : ""}`} aria-current={open ? "page" : undefined}
        onClick={e => { e.preventDefault(); void a.go(route); }} onContextMenu={contextMenu}>
        <span className="side-icon">
          {c.kind === "public" ? <Icon name="hash" /> : c.kind === "private" ? <Icon name="lock" /> : person ? <Avatar person={person} size={20} presence /> : <span className="group-count">{others.length}</span>}
        </span>
        <span className="side-name">{name}</span>
        {person?.mood?.emoji ? <span className="side-mood" aria-hidden="true">{person.mood.emoji}</span> : null}
        {draft && !open ? <Icon name="compose" size={12} label={w.drafts} /> : null}
        {c.muted ? <Icon name="bellOff" size={12} label={w.muted} /> : null}
        {c.mentions > 0 || (c.kind === "direct" && c.unread > 0 && !c.muted) ? <span className="badge" aria-label={w.mentionCount(c.mentions || c.unread)}>{Math.max(c.mentions, c.kind === "direct" ? c.unread : 0)}</span> : null}
      </a>
      <span className="side-row-menu">
        <Menu label={w.conversationActions(name)} items={() => conversationMenu(c, a, w, snapshot)} />
      </span>
      {at ? <MenuList items={conversationMenu(c, a, w, snapshot)} label={w.conversationActions(name)} at={at} onClose={() => setAt(null)} /> : null}
    </li>
  );
}

// conversationMenu is what a conversation's menu offers, in the sidebar
// and in its header.
export function conversationMenu(c: Conversation, a: ReturnType<typeof useActions>, w: ReturnType<typeof useWords>, snapshot: ReturnType<typeof useSnapshot>): MenuItem[] {
  const s = snapshot();
  const notify = (value: Conversation["notify"], label: string) => ({ label, checked: c.notify === value || (value === (c.kind === "direct" ? "all" : "mentions") && c.notify === "default"), run: () => void a.settings(c.id, { notify: value }) });
  return [
    ...(c.unread > 0 || c.mentions > 0 ? [{ label: w.markRead, icon: "check" as const, run: () => void a.markRead(c.id) }] : []),
    { label: c.starred ? w.unstar : w.star, icon: "star", run: () => void a.settings(c.id, { starred: !c.starred }) },
    { label: c.muted ? w.unmute : w.mute, icon: c.muted ? "bell" : "bellOff", run: () => void a.settings(c.id, { muted: !c.muted }) },
    { label: w.notifications, icon: "bell", run: () => undefined, items: [notify("all", w.notifyAll), notify("mentions", w.notifyMentions), notify("none", w.notifyNone)] },
    { label: w.moveTo, icon: "right", run: () => undefined, items: [
      { label: c.kind === "direct" ? w.directMessages : w.channels, checked: c.section === null, run: () => void a.settings(c.id, { section: null }) },
      ...s.sections.map(x => ({ label: x.name, checked: c.section === x.id, run: () => void a.settings(c.id, { section: x.id }) })),
      "separator",
      { label: w.newSection, run: () => a.openDialog({ kind: "section", move: c.id }) },
    ] },
    "separator",
    { label: w.copyLink, icon: "link", run: () => void copy(location.origin + pathOf({ view: "conversation", id: c.id, thread: null, message: null }), () => a.toast(w.linkCopied)) },
    ...(c.kind !== "direct" && !c.isDefault && c.joined ? ["separator" as const, { label: w.leave, danger: true, run: () => a.openDialog({ kind: "confirm", text: w.confirmLeave(c.name!), action: w.leave, run: () => a.leave(c.id) }) }] : []),
  ];
}

// Me is the member at the foot of the sidebar: their face, status, and
// the menu of their status, away and paused notifications.
function Me() {
  const w = useWords();
  const a = useActions();
  const meId = useStore(s => s.me.id);
  const me = useStore(s => s.people[s.me.id]);
  const zone = useStore(s => s.me.timeZone);
  const now = useStore(s => s.now);
  const mood = me?.mood;
  const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
  const at9 = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(9, 0, 0, 0); return d.toISOString(); };
  const nextMonday = () => { const d = new Date(); return at9(((8 - d.getDay()) % 7) || 7); };
  const until = mood?.pausedUntil ? `${day(mood.pausedUntil, zone, w, new Date(now))} ${time(mood.pausedUntil, zone, w)}` : null;
  const items: MenuItem[] = [
    { heading: nameOf(me, w) },
    { label: mood?.emoji || mood?.text ? w.editStatus : w.setStatus, icon: "smile", run: () => a.openDialog({ kind: "status" }) },
    ...(mood?.emoji || mood?.text ? [{ label: w.clearStatus, icon: "close" as const, run: () => void a.setMood({ emoji: null, text: null, until: null }) }] : []),
    { label: mood?.away ? w.setActive : w.setAway, icon: "unread", run: () => void a.setMood({ away: !mood?.away }) },
    until
      ? { label: w.resume, icon: "bell", hint: w.pausedUntil(until), run: () => void a.setMood({ pausedUntil: null }) }
      : { label: w.pauseNotifications, icon: "bellOff", run: () => undefined, items: [
          { label: w.for30, run: () => void a.setMood({ pausedUntil: inMinutes(30) }) },
          { label: w.for60, run: () => void a.setMood({ pausedUntil: inMinutes(60) }) },
          { label: w.for120, run: () => void a.setMood({ pausedUntil: inMinutes(120) }) },
          { label: w.untilTomorrow, run: () => void a.setMood({ pausedUntil: at9(1) }) },
          { label: w.untilNextWeek, run: () => void a.setMood({ pausedUntil: nextMonday() }) },
        ] },
    "separator",
    { label: w.profile, icon: "people", run: () => a.openPanel({ kind: "profile", id: meId }) },
    { label: w.shortcuts, icon: "info", hint: "⌘/", run: () => a.openDialog({ kind: "shortcuts" }) },
  ];
  return (
    <footer className="side-me">
      <Menu label={w.me} items={items} className="me-button" align="start">
        <Avatar person={me} size={28} presence />
        <span className="me-text">
          <span className="me-name">{nameOf(me, w)}</span>
          <span className="me-status">{mood?.emoji ? `${mood.emoji} ` : ""}{mood?.text ?? (until ? w.pausedUntil(until) : mood?.away ? w.away : w.active)}</span>
        </span>
      </Menu>
    </footer>
  );
}
