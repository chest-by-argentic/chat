import { useCallback } from "react";
import { day, time } from "../shared/format.js";
import { nameOf, titleOf, useActions, useSnapshot, useStore, useWords } from "./context.js";
import { Avatar, Button, Icon, Menu } from "./ui.js";
import { MessageList } from "./MessageList.js";
import { Composer } from "./Composer.js";
import { conversationMenu } from "./Sidebar.js";

// The conversation shown: its header (name, topic, members, pins,
// details), its messages, who is typing, and the composer — or Join, for
// a public channel the member is only viewing.

export function Conversation() {
  const w = useWords();
  const a = useActions();
  const viewing = useStore(s => s.viewing);
  const page = useStore(s => s.page);
  const missing = useStore(s => s.missing);
  const locked = useStore(s => s.locked);
  const people = useStore(s => s.people);
  const me = useStore(s => s.me.id);
  const now = useStore(s => s.now);
  const zone = useStore(s => s.me.timeZone);
  const onOlder = useCallback(() => void a.loadOlder(), [a]);
  const onNewer = useCallback(() => void a.loadNewer(), [a]);

  if (missing) return <main className="main"><Header /><div className="center-note"><p>{w.notFound}</p></div></main>;
  if (!viewing) return <main className="main"><div className="center-note" aria-busy="true" /></main>;
  const title = titleOf(viewing, people, me, w);
  const others = viewing.people.filter(p => p !== me);
  const intro = viewing.kind === "direct" ? (
    <div className="intro-direct">
      <span className="intro-faces">{(others.length ? others : [me]).slice(0, 4).map(id => <Avatar key={id} person={people[id]} size={72} />)}</span>
      <h2>{title}</h2>
      <p>{others.length ? w.beginningDirect(title) : w.beginningNotes}</p>
      {others.length === 1 ? <Button kind="secondary" small onClick={() => a.openPanel({ kind: "profile", id: others[0]! })}>{w.viewProfile}</Button> : null}
    </div>
  ) : (
    <div className="intro-channel">
      <h2><Icon name={viewing.kind === "private" ? "lock" : "hash"} size={20} />{viewing.name}</h2>
      <p>{w.beginningChannel(viewing.name!)} {viewing.createdBy ? w.beginningChannelBy(nameOf(people[viewing.createdBy], w), day(viewing.createdAt, zone, w, new Date(now))) : ""}</p>
      {viewing.joined && !viewing.archived ? (
        <div className="intro-actions">
          <Button kind="secondary" small icon="people" onClick={() => a.openDialog({ kind: "add", conversation: viewing.id })}>{w.addPeople}</Button>
          {!viewing.topic ? <Button kind="secondary" small icon="edit" onClick={() => a.openDialog({ kind: "edit-channel", conversation: viewing.id, field: "topic" })}>{w.addTopic}</Button> : null}
        </div>
      ) : null}
    </div>
  );

  return (
    <main className="main" aria-label={title}>
      <Header />
      {locked ? <p className="banner" role="status">{w.locked}</p> : null}
      {page ? (
        <MessageList messages={page.messages} before={page.before} after={page.after} loading={page.loading} newLine={page.newLine} focus={page.focus}
          inThread={false} intro={intro} onOlder={onOlder} onNewer={onNewer} label={title} unread={viewing.unread} />
      ) : <div className="messages-frame" />}
      <Typing conversation={viewing.id} thread={null} />
      {viewing.archived ? <p className="footer-note">{w.archivedNote}</p>
        : !viewing.joined ? (
          <div className="join-bar">
            <p>{w.previewing(viewing.name!)}</p>
            <div className="join-actions">
              <Button kind="secondary" onClick={() => void a.openPanel({ kind: "details", tab: "about" })}>{w.details}</Button>
              <Button kind="primary" onClick={() => void a.join(viewing.id)}>{w.joinTo(viewing.name!)}</Button>
            </div>
          </div>
        ) : <div className="composer-wrap"><Composer conversation={viewing.id} thread={null} /></div>}
    </main>
  );
}

function Header() {
  const w = useWords();
  const a = useActions();
  const snapshot = useSnapshot();
  const viewing = useStore(s => s.viewing);
  const people = useStore(s => s.people);
  const me = useStore(s => s.me.id);
  const panel = useStore(s => s.panel);
  const pins = useStore(s => s.viewing && s.page?.conversation === s.viewing.id ? s.page.messages.filter(m => m.pinned).length : 0);
  const pinned = useStore(s => s.pinned?.length ?? null);
  if (!viewing) return <header className="conv-head"><BackButton /></header>;
  const title = titleOf(viewing, people, me, w);
  const others = viewing.people.filter(p => p !== me);
  const person = viewing.kind === "direct" && others.length === 1 ? people[others[0]!] : undefined;
  const details = (tab: "about" | "members" | "pins") => a.openPanel(panel?.kind === "details" && panel.tab === tab ? null : { kind: "details", tab });
  const pinCount = pinned ?? pins;
  return (
    <header className="conv-head">
      <BackButton />
      <div className="conv-title">
        <h1 className="conv-h1"><button type="button" className="conv-name" onClick={() => (person ? a.openPanel({ kind: "profile", id: person.id }) : details("about"))}>
          {viewing.kind === "public" ? <Icon name="hash" /> : viewing.kind === "private" ? <Icon name="lock" /> : person ? <Avatar person={person} size={20} presence /> : <Icon name="people" />}
          <span>{viewing.kind === "direct" ? title : viewing.name}</span>
          {person?.mood?.emoji ? <span className="conv-mood" title={person.mood.text ?? undefined}>{person.mood.emoji}</span> : null}
          <Icon name="down" size={12} />
        </button></h1>
        {viewing.kind !== "direct" ? (
          viewing.topic ? <button type="button" className="conv-topic" title={viewing.topic} onClick={() => viewing.joined && !viewing.archived ? a.openDialog({ kind: "edit-channel", conversation: viewing.id, field: "topic" }) : details("about")}>{viewing.topic}</button>
            : viewing.joined && !viewing.archived ? <button type="button" className="conv-topic empty" onClick={() => a.openDialog({ kind: "edit-channel", conversation: viewing.id, field: "topic" })}>{w.addTopic}</button> : null
        ) : person?.timeZone ? <span className="conv-topic plain">{w.localTime(time(new Date().toISOString(), person.timeZone, w))}{person.mood?.text ? ` · ${person.mood.text}` : ""}</span> : null}
      </div>
      <div className="conv-tools">
        {viewing.kind !== "direct" ? (
          <button type="button" className="conv-members" onClick={() => details("members")} title={w.membersCount(viewing.memberCount)} aria-label={w.membersCount(viewing.memberCount)}>
            <Icon name="people" /><span>{viewing.memberCount}</span>
          </button>
        ) : null}
        {pinCount > 0 ? <button type="button" className="conv-members" onClick={() => details("pins")} title={w.pinnedCount(pinCount)} aria-label={w.pinnedCount(pinCount)}><Icon name="pin" /><span>{pinCount}</span></button> : null}
        <button type="button" className="btn btn-ghost btn-icon btn-small" title={`${w.search} (⌘F)`} aria-label={w.search} onClick={() => void a.go({ view: "search", q: viewing.kind !== "direct" ? `in:#${viewing.name} ` : "" })}><Icon name="search" /></button>
        <button type="button" className={`btn btn-ghost btn-icon btn-small${panel?.kind === "details" ? " is-on" : ""}`} title={`${w.details} (⌘.)`} aria-label={w.details} aria-pressed={panel?.kind === "details"} onClick={() => details("about")}><Icon name="info" /></button>
        {viewing.joined ? <Menu label={w.conversationActions(title)} items={() => conversationMenu(viewing, a, w, snapshot)} align="end" /> : null}
      </div>
    </header>
  );
}

// BackButton takes a phone back to the list of conversations.
export function BackButton() {
  const w = useWords();
  const a = useActions();
  const unread = useStore(s => s.conversations.some(c => !c.muted && (c.mentions > 0 || (c.kind === "direct" && c.unread > 0)) && c.id !== s.viewing?.id));
  return (
    <button type="button" className={`back-button${unread ? " has-unread" : ""}`} aria-label={w.back} onClick={() => a.setPane("list")}>
      <Icon name="back" />
    </button>
  );
}

// Typing says who is writing in a conversation or a thread.
export function Typing({ conversation, thread }: { conversation: number; thread: number | null }) {
  const w = useWords();
  const typing = useStore(s => s.typing);
  const people = useStore(s => s.people);
  const here = typing.filter(t => t.conversation === conversation && t.thread === thread);
  const names = here.map(t => nameOf(people[t.member], w));
  const text = names.length === 0 ? "" : names.length === 1 ? w.typing1(names[0]!) : names.length === 2 ? w.typing2(names[0]!, names[1]!) : w.typingMany;
  return <div className="typing" aria-live="polite">{text ? <><span className="typing-dots" aria-hidden="true"><i /><i /><i /></span>{text}</> : null}</div>;
}
