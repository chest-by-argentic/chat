import { memo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import type { FileInfo, Message as MessageData } from "../shared/types.js";
import { plain } from "../shared/markdown.js";
import { quick } from "../shared/emoji.js";
import { pathOf } from "../shared/route.js";
import { size, stamp, time } from "../shared/format.js";
import { frequentEmoji, type Shown } from "./store.js";
import { nameOf, useActions, useSnapshot, useStore, useWords } from "./context.js";
import { Avatar, Icon, MenuList, copy, type MenuItem } from "./ui.js";
import { Text, Unfurls } from "./Text.js";
import { EmojiPicker } from "./EmojiPicker.js";
import { Composer } from "./Composer.js";

// One message: its author and time (or only the time, grouped under the
// one before), its text, files, the messages it links to, reactions, its
// thread; actions on hover, on focus with keys, on a long press.

export const Message = memo(function Message({ m, grouped, inThread, focused, highlighted, context }: { m: Shown; grouped: boolean; inThread: boolean; focused: boolean; highlighted: boolean; context?: "list" }) {
  const w = useWords();
  const a = useActions();
  const snapshot = useSnapshot();
  const author = useStore(s => s.people[m.author]);
  const me = useStore(s => s.me);
  const now = useStore(s => s.now);
  const editing = useStore(s => s.editing === m.id);
  const conversation = useStore(s => s.viewing?.id === m.conversation ? s.viewing : s.conversations.find(c => c.id === m.conversation));
  const canWrite = !!conversation?.joined && !conversation.archived;
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const reactButton = useRef<HTMLButtonElement>(null);
  const press = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mine = m.author === me.id;
  const readable = m.text !== null;

  if (m.kind !== "message") return <SystemLine m={m} />;

  const openThread = () => void a.go({ view: "conversation", id: m.conversation, thread: m.thread ?? m.id, message: null });
  const link = () => location.origin + pathOf(m.thread !== null ? { view: "conversation", id: m.conversation, thread: m.thread, message: m.id } : { view: "conversation", id: m.conversation, thread: null, message: m.id });
  const later = () => void a.later(m.id, { on: !m.saved });
  const items = (): MenuItem[] => [
    { label: w.copyLink, icon: "link", run: () => void copy(link(), () => a.toast(w.linkCopied)) },
    ...(readable && m.text ? [{ label: w.copyText, icon: "copy" as const, run: () => void copy(plainText(m, snapshot, w), () => a.toast(w.textCopied)) }] : []),
    ...(conversation?.joined ? [{ label: w.markUnread, icon: "unread" as const, hint: "U", run: () => void a.markUnread(m.id, inThread) }] : []),
    { label: w.remindMe, icon: "clock", run: () => undefined, items: remindItems(m.id, a, w) },
    "separator",
    ...(canWrite && m.thread === null ? [{ label: m.pinned ? w.unpin : w.pin, icon: "pin" as const, hint: "P", run: () => void a.pin(m.id, !m.pinned) }] : []),
    ...(mine && canWrite && readable ? [{ label: w.editMessage, icon: "edit" as const, hint: "E", run: () => a.setEditing(m.id) }] : []),
    ...((mine || me.isAdmin) && (canWrite || me.isAdmin) ? [{ label: w.deleteMessage, icon: "trash" as const, danger: true, run: () => a.openDialog({ kind: "confirm", text: w.confirmDelete, action: w.deleteMessage, danger: true, run: () => a.remove(m.id) }) }] : []),
  ];

  const keys = (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey || m.pending) return;
    const k = e.key.toLowerCase();
    const run = (f: () => void) => { e.preventDefault(); f(); };
    if (k === "e" && mine && canWrite && readable) run(() => a.setEditing(m.id));
    else if (k === "r" && canWrite) run(() => setPicking(true));
    else if (k === "t" && !inThread) run(openThread);
    else if (k === "f" && readable) run(() => a.openDialog({ kind: "forward", message: m }));
    else if (k === "a") run(later);
    else if (k === "p" && canWrite && m.thread === null) run(() => void a.pin(m.id, !m.pinned));
    else if (k === "u" && conversation?.joined) run(() => void a.markUnread(m.id, inThread));
    else if ((e.key === "Delete" || e.key === "Backspace") && (mine || me.isAdmin)) run(() => a.openDialog({ kind: "confirm", text: w.confirmDelete, action: w.deleteMessage, danger: true, run: () => a.remove(m.id) }));
  };
  // Alt-click marks unread from here, as Slack.
  const click = (e: MouseEvent) => {
    if (e.altKey && conversation?.joined && !m.pending) { e.preventDefault(); void a.markUnread(m.id, inThread); }
  };
  // A long press on a phone opens the actions.
  const down = (e: PointerEvent) => {
    if (e.pointerType !== "touch" || m.pending) return;
    const { clientX: x, clientY: y } = e;
    press.current = setTimeout(() => setMenu({ x, y }), 500);
  };
  const up = () => clearTimeout(press.current);
  const quickOnes = [...new Set([...frequentEmoji(), ...quick])].slice(0, 3);

  return (
    <article className={`msg${grouped ? " grouped" : ""}${highlighted ? " highlighted" : ""}${m.pending ? ` ${m.pending}` : ""}${m.pinned ? " pinned" : ""}${m.saved ? " saved" : ""}${editing ? " editing" : ""}${picking || menu ? " active" : ""}`}
      data-message={m.id} tabIndex={focused ? 0 : -1} aria-label={`${nameOf(author, w)}, ${stamp(m.createdAt, me.timeZone, w, new Date(now))}`}
      onKeyDown={keys} onClick={click} onPointerDown={down} onPointerUp={up} onPointerCancel={up} onPointerMove={up}>
      {m.pinned || m.saved ? (
        <div className="msg-flags">
          {m.pinned ? <span><Icon name="pin" size={12} />{w.pinnedBy}</span> : null}
          {m.saved ? <span><Icon name="laterOn" size={12} />{w.savedForLater}</span> : null}
        </div>
      ) : null}
      {m.alsoChannel && m.root && !inThread ? (
        <div className="msg-context">
          <span>{w.repliedToThread}</span>
          <button type="button" className="link-button" onClick={openThread}>{m.root.text ? clip(plainText({ ...m, text: m.root.text }, snapshot, w), 80) : w.viewThread}</button>
        </div>
      ) : null}
      <div className="msg-gutter">
        {grouped ? <time className="msg-hover-time" dateTime={m.createdAt} title={stamp(m.createdAt, me.timeZone, w, new Date(now))}>{time(m.createdAt, me.timeZone, w).replace(/ (AM|PM)$/u, "")}</time>
          : <button type="button" className="avatar-button" tabIndex={-1} aria-hidden="true" onClick={() => a.openPanel({ kind: "profile", id: m.author })}><Avatar person={author} size={36} /></button>}
      </div>
      <div className="msg-main">
        {!grouped ? (
          <header className="msg-head">
            <button type="button" className="msg-author" onClick={() => a.openPanel({ kind: "profile", id: m.author })}>{nameOf(author, w)}</button>
            {author?.mood?.emoji ? <span className="msg-mood" title={author.mood.text ?? undefined}>{author.mood.emoji}</span> : null}
            <time dateTime={m.createdAt} title={stamp(m.createdAt, me.timeZone, w, new Date(now))}>{context === "list" ? stamp(m.createdAt, me.timeZone, w, new Date(now)) : time(m.createdAt, me.timeZone, w)}</time>
          </header>
        ) : null}
        {editing ? <Composer conversation={m.conversation} thread={m.thread} editing={m} />
          : m.deleted ? <p className="text muted">{w.deletedMessage}</p>
          : m.text === null ? <p className="text muted">{w.sealedMessage}</p>
          : m.text ? <Text text={m.text} edited={m.editedAt ? w.edited : undefined} /> : null}
        {m.files.length && !m.deleted ? <Files files={m.files} pending={!!m.pending} /> : null}
        {m.text && !m.deleted ? <Unfurls text={m.text} self={m.id} /> : null}
        {m.reactions.length ? <Reactions m={m} canWrite={canWrite} onPick={() => setPicking(true)} /> : null}
        {!inThread && m.thread === null && m.replyCount > 0 ? <ThreadSummary m={m} onOpen={openThread} /> : null}
        {m.pending === "failed" ? (
          <p className="msg-failed" role="alert">
            <Icon name="info" size={14} />{w.notSent}
            <button type="button" className="link-button" onClick={() => void a.retry(m)}>{w.retry}</button>
            <button type="button" className="link-button" onClick={() => a.discard(m)}>{w.discard}</button>
          </p>
        ) : null}
      </div>
      {!m.pending && !editing ? (
        <div className="msg-actions" role="toolbar" aria-label={w.messageActions}>
          {canWrite && !m.deleted ? quickOnes.map(e => (
            <button key={e} type="button" className="msg-action emoji" title={e} aria-label={e} onClick={() => void a.react(m.id, e, !m.reactions.some(r => r.emoji === e && r.members.includes(me.id)))}>{e}</button>
          )) : null}
          {canWrite && !m.deleted ? <button ref={reactButton} type="button" className="msg-action" title={`${w.react} (R)`} aria-label={w.react} onClick={() => setPicking(true)}><Icon name="react" /></button> : null}
          {m.thread === null && !m.deleted && !inThread ? <button type="button" className="msg-action" title={`${w.replyInThread} (T)`} aria-label={w.replyInThread} onClick={openThread}><Icon name="threads" /></button> : null}
          {readable && !m.deleted ? <button type="button" className="msg-action" title={`${w.forward} (F)`} aria-label={w.forward} onClick={() => a.openDialog({ kind: "forward", message: m })}><Icon name="forward" /></button> : null}
          <button type="button" className={`msg-action${m.saved ? " is-on" : ""}`} title={`${m.saved ? w.removeFromLater : w.saveForLater} (A)`} aria-label={m.saved ? w.removeFromLater : w.saveForLater} aria-pressed={m.saved} onClick={later}><Icon name={m.saved ? "laterOn" : "later"} /></button>
          <MoreButton items={items} label={w.moreActions} />
        </div>
      ) : null}
      {picking ? <EmojiPicker anchor={reactButton} onClose={() => setPicking(false)} onPick={e => { setPicking(false); void a.react(m.id, e, !m.reactions.some(r => r.emoji === e && r.members.includes(me.id))); }} /> : null}
      {menu ? <MenuList at={menu} label={w.messageActions} onClose={() => setMenu(null)} items={[
        ...(canWrite && !m.deleted ? [{ label: w.react, icon: "react" as const, run: () => setPicking(true) }] : []),
        ...(!inThread && m.thread === null ? [{ label: w.replyInThread, icon: "threads" as const, run: openThread }] : []),
        ...(readable ? [{ label: w.forward, icon: "forward" as const, run: () => a.openDialog({ kind: "forward", message: m }) }] : []),
        { label: m.saved ? w.removeFromLater : w.saveForLater, icon: "later" as const, run: later },
        "separator" as const,
        ...items(),
      ]} /> : null}
    </article>
  );
});

function MoreButton({ items, label }: { items: () => MenuItem[]; label: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={button} type="button" className="msg-action" title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="more" /></button>
      {open ? <MenuList anchor={button} items={items()} label={label} align="end" onClose={() => setOpen(false)} /> : null}
    </>
  );
}

// remindItems are the times a member may be reminded of a message: on
// quarter hours, as the tool reminds.
export function remindItems(id: number, a: ReturnType<typeof useActions>, w: ReturnType<typeof useWords>): MenuItem[] {
  const quarter = (d: Date) => { d.setSeconds(0, 0); d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15); return d; };
  const inMinutes = (n: number) => quarter(new Date(Date.now() + n * 60_000)).toISOString();
  const at9 = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(9, 0, 0, 0); return d.toISOString(); };
  const monday = () => at9(((8 - new Date().getDay()) % 7) || 7);
  const set = (remindAt: string) => void a.later(id, { on: true, remindAt });
  return [
    { label: w.remindIn60, run: () => set(inMinutes(60)) },
    { label: w.remindIn180, run: () => set(inMinutes(180)) },
    { label: w.remindTomorrow, run: () => set(at9(1)) },
    { label: w.remindMonday, run: () => set(monday()) },
    "separator",
    { label: w.remindCustom, run: () => a.openDialog({ kind: "remind", message: id }) },
  ];
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

function plainText(m: MessageData, snapshot: ReturnType<typeof useSnapshot>, w: ReturnType<typeof useWords>): string {
  const s = snapshot();
  return plain(m.text ?? "", { member: id => nameOf(s.people[id], w), channel: id => s.conversations.find(c => c.id === id)?.name ?? "", special: k => k, group: id => s.groups?.find(g => g.id === id)?.name ?? "" });
}

function Reactions({ m, canWrite, onPick }: { m: MessageData; canWrite: boolean; onPick: () => void }) {
  const w = useWords();
  const a = useActions();
  const me = useStore(s => s.me.id);
  const people = useStore(s => s.people);
  return (
    <div className="reactions">
      {m.reactions.map(r => {
        const mineToo = r.members.includes(me);
        const names = w.and(r.members.slice(0, 8).map(id => (id === me ? w.you : nameOf(people[id], w))).concat(r.members.length > 8 ? [w.others(r.members.length - 8)] : []));
        return (
          <button key={r.emoji} type="button" className={mineToo ? "reaction mine" : "reaction"} aria-pressed={mineToo} disabled={!canWrite}
            title={mineToo ? `${w.reactedBy(r.emoji, names)} · ${w.removeReaction(r.emoji)}` : w.reactedBy(r.emoji, names)} aria-label={w.reactedBy(r.emoji, names)}
            onClick={() => void a.react(m.id, r.emoji, !mineToo)}>
            <span className="reaction-emoji">{r.emoji}</span><span className="reaction-count">{r.members.length}</span>
          </button>
        );
      })}
      {canWrite ? <button type="button" className="reaction add" title={w.react} aria-label={w.react} onClick={onPick}><Icon name="react" size={14} /></button> : null}
    </div>
  );
}

function ThreadSummary({ m, onOpen }: { m: MessageData; onOpen: () => void }) {
  const w = useWords();
  const people = useStore(s => s.people);
  const zone = useStore(s => s.me.timeZone);
  const now = useStore(s => s.now);
  return (
    <button type="button" className="thread-summary" onClick={onOpen}>
      <span className="faces">{m.repliers.slice(0, 3).map(id => <Avatar key={id} person={people[id]} size={20} />)}</span>
      <span className="thread-count">{w.replies(m.replyCount)}</span>
      {m.lastReplyAt ? <span className="thread-last">{w.lastReply(stamp(m.lastReplyAt, zone, w, new Date(now)).replace(/^./u, c => c.toLowerCase()))}</span> : null}
      <span className="thread-view">{w.viewThread}<Icon name="right" size={12} /></span>
    </button>
  );
}

// Files: images as thumbnails (opened large), video and sound to play,
// others as a line with their size and a download.
export function Files({ files, pending }: { files: FileInfo[]; pending: boolean }) {
  const w = useWords();
  const a = useActions();
  const images = files.filter(f => /^image\/(jpeg|png|gif|webp)$/u.test(f.type));
  const others = files.filter(f => !images.includes(f));
  const fit = (f: FileInfo) => {
    if (!f.width || !f.height) return { width: 240, height: 180 };
    const scale = Math.min(1, 360 / f.width, 240 / f.height);
    return { width: Math.max(48, Math.round(f.width * scale)), height: Math.max(48, Math.round(f.height * scale)) };
  };
  return (
    <div className="files">
      {images.length ? (
        <div className={images.length > 1 ? "images many" : "images"}>
          {images.map((f, i) => (
            <button key={f.id || i} type="button" className="image" aria-label={`${w.openImage}: ${f.name ?? ""}`} disabled={pending || !f.id} onClick={() => a.openDialog({ kind: "lightbox", files: images, at: i })}>
              {f.id ? <img src={`/chest/api/files/${f.id}?size=${images.length > 1 ? 256 : 1024}`} alt={f.name ?? ""} {...(images.length > 1 ? { width: 160, height: 160 } : fit(f))} loading="lazy" /> : <span className="image-pending" />}
            </button>
          ))}
        </div>
      ) : null}
      {others.map((f, i) => /^(video|audio)\//u.test(f.type) && f.id ? (
        f.type.startsWith("video/") ? <video key={f.id} className="media" controls preload="metadata" src={`/chest/api/files/${f.id}`} /> : <audio key={f.id} className="media" controls preload="metadata" src={`/chest/api/files/${f.id}`} />
      ) : (
        <div key={f.id || `o${i}`} className="file">
          <span className="file-icon"><Icon name="file" /></span>
          <span className="file-text">
            <span className="file-name">{f.name ?? w.fileUnavailable}</span>
            <span className="file-meta">{(f.type.split("/")[1] ?? "").toUpperCase().slice(0, 8)} · {size(f.size, w)}</span>
          </span>
          {f.id && !pending ? <a className="btn btn-ghost btn-icon btn-small" href={`/chest/api/files/${f.id}?download`} title={w.download} aria-label={`${w.download} ${f.name ?? ""}`}><Icon name="download" /></a> : null}
        </div>
      ))}
    </div>
  );
}

// A line of the tool's: who joined, renamed, described.
function SystemLine({ m }: { m: Shown }) {
  const w = useWords();
  const people = useStore(s => s.people);
  const zone = useStore(s => s.me.timeZone);
  const now = useStore(s => s.now);
  const who = nameOf(people[m.author], w);
  const whom = w.and([...(m.meta?.members ?? []).map(id => nameOf(people[id], w)), ...(m.meta?.groups ?? [])]);
  const text = {
    created: () => w.systemCreated(who), joined: () => w.systemJoined(who, false), left: () => w.systemLeft(who), added: () => w.systemAdded(who, whom),
    removed: () => w.systemRemoved(who, whom), renamed: () => w.systemRenamed(who, m.meta?.from ?? "", m.meta?.to ?? ""), about: () => w.systemAbout(who),
    topic: () => w.systemTopic(who), archived: () => w.systemArchived(who), unarchived: () => w.systemUnarchived(who),
  }[m.kind as Exclude<MessageData["kind"], "message">]();
  return (
    <div className="system" data-message={m.id}>
      <span className="system-text">{text}</span>
      <time dateTime={m.createdAt} title={stamp(m.createdAt, zone, w, new Date(now))}>{time(m.createdAt, zone, w)}</time>
    </div>
  );
}

// Joined is a run of people joining one after another: one line.
export function Joined({ run }: { run: MessageData[] }) {
  const w = useWords();
  const people = useStore(s => s.people);
  const names = run.map(m => nameOf(people[m.author], w));
  const shown = names.length > 3 ? [...names.slice(0, 2), w.others(names.length - 2)] : names;
  return <div className="system" data-message={run.at(-1)!.id}><span className="system-text">{w.systemJoined(w.and(shown), run.length > 1)}</span></div>;
}
