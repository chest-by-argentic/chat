import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { Conversation, Person } from "../shared/types.js";
import { channelName, maxAbout, maxSection, maxStatus, maxTopic, normalize } from "../shared/rules.js";
import { pathOf } from "../shared/route.js";
import { ApiError } from "./api.js";
import type { Dialog as DialogState, Group } from "./store.js";
import { titleOf, useActions, useSnapshot, useStore, useWords } from "./context.js";
import { Avatar, Button, Dialog, Icon } from "./ui.js";
import { EmojiPicker } from "./EmojiPicker.js";

// Every dialog of the page, one at a time.
export function Dialogs() {
  const dialog = useStore(s => s.dialog);
  const a = useActions();
  if (!dialog) return null;
  const close = () => a.openDialog(null);
  switch (dialog.kind) {
    case "switcher": return <Switcher people={!!dialog.people} close={close} />;
    case "create": return <Create name={dialog.name ?? ""} section={dialog.section} close={close} />;
    case "direct": return <NewMessage close={close} />;
    case "add": return <AddPeople conversation={dialog.conversation} close={close} />;
    case "shortcuts": return <Shortcuts close={close} />;
    case "status": return <Status close={close} />;
    case "forward": return <Forward dialog={dialog} close={close} />;
    case "remind": return <Remind message={dialog.message} close={close} />;
    case "section": return <SectionName dialog={dialog} close={close} />;
    case "edit-channel": return <EditChannel conversation={dialog.conversation} field={dialog.field} close={close} />;
    case "lightbox": return <Lightbox dialog={dialog} close={close} />;
    case "confirm": return <Confirm dialog={dialog} close={close} />;
  }
}

// The switcher (Cmd-K): conversations, people and views by name.
type Entry = { key: string; label: string; detail?: string; icon?: "hash" | "lock" | "threads" | "at" | "later" | "compose" | "search" | "people"; person?: Person; unread?: boolean; run: () => void };
function Switcher({ people: onlyPeople, close }: { people: boolean; close: () => void }) {
  const w = useWords();
  const a = useActions();
  const conversations = useStore(s => s.conversations);
  const browse = useStore(s => s.browse);
  const known = useStore(s => s.people);
  const me = useStore(s => s.me.id);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  useEffect(() => { if (!browse && !onlyPeople) void a.loadBrowse(); }, []);
  const [found, setFound] = useState<Person[]>([]);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!q.trim()) { setFound([]); return; }
    const timer = setTimeout(() => void a.people(q.trim()).then(setFound, () => undefined), 120);
    return () => clearTimeout(timer);
  }, [q]);
  const go = (id: number) => void a.go({ view: "conversation", id, thread: null, message: null });
  const n = normalize(q.trim());
  const match = (s: string) => !n || normalize(s).split(/[\s#,-]+/u).some(part => part.startsWith(n)) || normalize(s).includes(n);
  const rooms = conversations.filter(c => c.joined && !c.archived && (!onlyPeople || c.kind === "direct"))
    .map(c => ({ c, label: titleOf(c, known, me, w) }))
    .filter(x => match(x.label))
    .sort((x, y) => Number(y.c.unread > 0) - Number(x.c.unread > 0) || (y.c.lastMessageAt ?? "").localeCompare(x.c.lastMessageAt ?? ""))
    .slice(0, n ? 8 : 10);
  // Public channels the member has not joined, found by name too.
  const joinedIds = new Set(conversations.filter(c => c.joined).map(c => c.id));
  const others = onlyPeople || !n ? [] : (browse ?? []).filter(c => !joinedIds.has(c.id) && !c.archived && match(c.name!)).slice(0, 4);
  const directIds = new Set(conversations.filter(c => c.kind === "direct" && c.people.length === 2).flatMap(c => c.people));
  const persons = [...new Map([...Object.values(known), ...found].filter(p => p.status === "member" && p.id !== me && !directIds.has(p.id) && n && match(p.name)).map(p => [p.id, p])).values()].slice(0, 6);
  const views: Entry[] = onlyPeople ? [] : ([
    ["threads", w.threads, "threads"], ["activity", w.activity, "at"], ["later", w.later, "later"], ["drafts", w.draftsSent, "compose"], ["browse", w.browseChannels, "hash"], ["people", w.directory, "people"],
  ] as const).filter(([, label]) => n && match(label)).map(([view, label, icon]) => ({ key: `v${view}`, label, icon, run: () => void a.go({ view }) }));
  const entries: Entry[] = [
    ...rooms.map(({ c, label }): Entry => {
      const others = c.people.filter(p => p !== me);
      const person = c.kind === "direct" && others.length <= 1 ? known[others[0] ?? me] : undefined;
      return { key: `c${c.id}`, label: c.kind === "direct" ? label : c.name!, ...(c.kind === "public" ? { icon: "hash" as const } : c.kind === "private" ? { icon: "lock" as const } : person ? { person } : { icon: "people" as const }), unread: c.unread > 0 && !c.muted, run: () => go(c.id) };
    }),
    ...others.map((c): Entry => ({ key: `b${c.id}`, label: c.name!, icon: "hash", detail: w.membersCount(c.memberCount), run: () => go(c.id) })),
    ...persons.map((p): Entry => ({ key: `p${p.id}`, label: p.name, person: p, detail: w.directLabel, run: () => void a.direct([p.id]).catch(a.fail) })),
    ...views,
    ...(n && !onlyPeople ? [{ key: "search", label: `${w.search} “${q.trim()}”`, icon: "search" as const, run: () => void a.go({ view: "search", q: q.trim() }) }] : []),
  ];
  const pick = (e?: Entry) => { if (e) { close(); e.run(); } };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = (at + (e.key === "ArrowDown" ? 1 : entries.length - 1)) % Math.max(entries.length, 1);
      setAt(next);
      list.current?.children[next]?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") { e.preventDefault(); pick(entries[at]); }
  };
  return (
    <Dialog onClose={close} size="bare" label={w.switcherLabel}>
      <div className="switcher">
        <div className="switcher-field">
          <Icon name="search" />
          <input autoFocus value={q} onChange={e => { setQ(e.target.value); setAt(0); }} onKeyDown={keys} placeholder={onlyPeople ? w.peopleSearch : w.jumpTo} aria-label={w.switcherLabel}
            role="combobox" aria-expanded="true" aria-controls="switcher-list" aria-activedescendant={entries[at] ? `sw-${entries[at]!.key}` : undefined} />
        </div>
        <ul ref={list} id="switcher-list" role="listbox" className="switcher-list" aria-label={w.switcherLabel}>
          {entries.map((e, i) => (
            <li key={e.key} id={`sw-${e.key}`} role="option" aria-selected={i === at} className={e.unread ? "is-unread" : undefined} onPointerMove={() => setAt(i)} onClick={() => pick(e)}>
              <span className="switcher-icon">{e.person ? <Avatar person={e.person} size={20} presence /> : e.icon ? <Icon name={e.icon} /> : null}</span>
              <span className="switcher-label">{e.label}</span>
              {e.detail ? <span className="muted small">{e.detail}</span> : null}
            </li>
          ))}
          {!entries.length ? <li className="switcher-empty" role="presentation">{w.switcherEmpty}</li> : null}
        </ul>
        <p className="switcher-hint">{w.switcherHint}</p>
      </div>
    </Dialog>
  );
}

// PeoplePicker chooses people (and groups, where they may be given).
function PeoplePicker({ chosen, setChosen, groups, setGroups, withGroups, exclude, autoFocus = true, label }: {
  chosen: Person[]; setChosen: (p: Person[]) => void; groups?: Group[]; setGroups?: (g: Group[]) => void; withGroups?: boolean; exclude: string[]; autoFocus?: boolean; label: string;
}) {
  const w = useWords();
  const a = useActions();
  const known = useStore(s => s.people);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Person[]>([]);
  const [allGroups, setAllGroups] = useState<Group[]>([]);
  const [at, setAt] = useState(0);
  useEffect(() => { if (withGroups) void a.loadGroups().then(setAllGroups, () => undefined); }, []);
  useEffect(() => {
    if (!q.trim()) { setFound([]); return; }
    const timer = setTimeout(() => void a.people(q.trim()).then(setFound, () => undefined), 120);
    return () => clearTimeout(timer);
  }, [q]);
  const n = normalize(q.trim());
  const taken = new Set([...exclude, ...chosen.map(p => p.id)]);
  const people = [...new Map([...Object.values(known).filter(p => n && normalize(p.name).split(" ").some(x => x.startsWith(n))), ...found].map(p => [p.id, p])).values()].filter(p => p.status === "member" && !taken.has(p.id)).slice(0, 8);
  const offerGroups = withGroups && n ? allGroups.filter(g => normalize(g.name).includes(n) && !groups?.some(x => x.id === g.id)).slice(0, 4) : [];
  const options = [...people.map(p => ({ kind: "p" as const, p })), ...offerGroups.map(g => ({ kind: "g" as const, g }))];
  const choose = (o: (typeof options)[number]) => {
    if (o.kind === "p") setChosen([...chosen, o.p]);
    else setGroups?.([...(groups ?? []), o.g]);
    setQ("");
    setAt(0);
  };
  return (
    <div className="picker-field">
      <div className="tokens">
        {chosen.map(p => <span key={p.id} className="chip"><Avatar person={p} size={16} />{p.name}<button type="button" aria-label={`${w.remove} ${p.name}`} onClick={() => setChosen(chosen.filter(x => x.id !== p.id))}><Icon name="close" size={10} /></button></span>)}
        {groups?.map(g => <span key={g.id} className="chip"><Icon name="people" size={12} />{g.name}<button type="button" aria-label={`${w.remove} ${g.name}`} onClick={() => setGroups?.(groups.filter(x => x.id !== g.id))}><Icon name="close" size={10} /></button></span>)}
        <input autoFocus={autoFocus} value={q} onChange={e => { setQ(e.target.value); setAt(0); }} aria-label={label} placeholder={chosen.length || groups?.length ? "" : withGroups ? w.addPeopleHint : w.peopleSearch}
          onKeyDown={e => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((at + (e.key === "ArrowDown" ? 1 : options.length - 1)) % Math.max(options.length, 1)); }
            else if (e.key === "Enter" && options[at]) { e.preventDefault(); choose(options[at]!); }
            else if (e.key === "Backspace" && !q && chosen.length) setChosen(chosen.slice(0, -1));
          }} />
      </div>
      {options.length ? (
        <ul className="picker-options" role="listbox" aria-label={label}>
          {options.map((o, i) => (
            <li key={o.kind === "p" ? o.p.id : o.g.id} role="option" aria-selected={i === at} onPointerDown={e => { e.preventDefault(); choose(o); }}>
              {o.kind === "p" ? <><Avatar person={o.p} size={20} presence />{o.p.name}</> : <><span className="suggest-glyph"><Icon name="people" size={14} /></span>{o.g.name}<span className="muted small">{w.groupSize(o.g.size)}</span></>}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function NewMessage({ close }: { close: () => void }) {
  const w = useWords();
  const a = useActions();
  const me = useStore(s => s.me.id);
  const [chosen, setChosen] = useState<Person[]>([]);
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try { await a.direct(chosen.map(p => p.id)); close(); } catch (error) { a.fail(error); setBusy(false); }
  };
  return (
    <Dialog title={w.newDirectTitle} onClose={close} footer={<><Button onClick={close}>{w.cancel}</Button><Button kind="primary" disabled={busy || !chosen.length} onClick={() => void start()}>{w.start}</Button></>}>
      <label className="field"><span>{w.to}</span>
        <PeoplePicker chosen={chosen} setChosen={setChosen} exclude={[me]} label={w.to} />
      </label>
    </Dialog>
  );
}

function Create({ name: first, section, close }: { name: string; section: number | undefined; close: () => void }) {
  const w = useWords();
  const a = useActions();
  const me = useStore(s => s.me.id);
  const [name, setName] = useState(first);
  const [kind, setKind] = useState<"public" | "private">("public");
  const [about, setAbout] = useState("");
  const [chosen, setChosen] = useState<Person[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clean = name.toLowerCase().replace(/\s+/gu, "-");
  const valid = channelName.test(clean);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!valid) { setError(w.nameInvalid); return; }
    setBusy(true);
    try {
      await a.create({ kind, name: clean, ...(about.trim() ? { about: about.trim() } : {}), members: chosen.map(p => p.id), groups: groups.map(g => g.id) }, section);
      close();
    } catch (err) {
      setError(err instanceof ApiError && err.code === "name_taken" ? w.errors["name_taken"]! : err instanceof ApiError && err.code === "invalid_name" ? w.nameInvalid : w.failed);
      setBusy(false);
    }
  };
  return (
    <Dialog title={w.createTitle} onClose={close} footer={<><Button onClick={close}>{w.cancel}</Button><Button kind="primary" disabled={busy || !clean} onClick={() => void submit()}>{w.create}</Button></>}>
      <form className="form" onSubmit={e => void submit(e)}>
        <label className="field"><span>{w.nameLabel}</span>
          <span className="affix"><Icon name={kind === "private" ? "lock" : "hash"} size={14} /><input autoFocus value={name} maxLength={80} onChange={e => { setName(e.target.value); setError(null); }} aria-invalid={!!error} /></span>
          <span className="help">{error ?? w.nameHint}</span>
        </label>
        <fieldset className="radios">
          <legend>{w.visibility}</legend>
          <label className="radio"><input type="radio" name="kind" checked={kind === "public"} onChange={() => setKind("public")} /><span><span>{w.public}</span><span className="help">{w.publicHint}</span></span></label>
          <label className="radio"><input type="radio" name="kind" checked={kind === "private"} onChange={() => setKind("private")} /><span><span>{w.private}</span><span className="help">{w.privateHint}</span></span></label>
        </fieldset>
        <label className="field"><span>{w.description}</span><textarea rows={2} maxLength={maxAbout} value={about} onChange={e => setAbout(e.target.value)} placeholder={w.aboutPlaceholder} /></label>
        <div className="field"><span>{w.addPeople}</span>
          <PeoplePicker chosen={chosen} setChosen={setChosen} groups={groups} setGroups={setGroups} withGroups exclude={[me]} autoFocus={false} label={w.addPeople} />
        </div>
      </form>
    </Dialog>
  );
}

function AddPeople({ conversation, close }: { conversation: number; close: () => void }) {
  const w = useWords();
  const a = useActions();
  const c = useStore(s => (s.viewing?.id === conversation ? s.viewing : s.conversations.find(x => x.id === conversation)));
  const members = useStore(s => s.details?.id === conversation ? s.details.members : []);
  const [chosen, setChosen] = useState<Person[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try { await a.add(conversation, chosen.map(p => p.id), groups.map(g => g.id)); close(); } catch (error) { a.fail(error); setBusy(false); }
  };
  return (
    <Dialog title={w.addPeopleTo(c?.name ?? "")} onClose={close} footer={<><Button onClick={close}>{w.cancel}</Button><Button kind="primary" disabled={busy || (!chosen.length && !groups.length)} onClick={() => void add()}>{w.addPeople}</Button></>}>
      <PeoplePicker chosen={chosen} setChosen={setChosen} groups={groups} setGroups={setGroups} withGroups exclude={members} label={w.addPeopleHint} />
    </Dialog>
  );
}

function Shortcuts({ close }: { close: () => void }) {
  const w = useWords();
  return (
    <Dialog title={w.shortcuts} onClose={close} size="large">
      <dl className="shortcuts">
        {w.shortcutList.map(([keys, what]) => <div key={keys}><dt>{keys.split("  ").map((k, i) => <span key={i} className="keys">{k.split(" ").map((x, j) => <kbd key={j}>{x}</kbd>)}</span>)}</dt><dd>{what}</dd></div>)}
      </dl>
    </Dialog>
  );
}

// Status: an emoji and words, cleared after a time.
function Status({ close }: { close: () => void }) {
  const w = useWords();
  const a = useActions();
  const mood = useStore(s => s.people[s.me.id]?.mood);
  const [emoji, setEmoji] = useState(mood?.emoji ?? "");
  const [text, setText] = useState(mood?.text ?? "");
  const [after, setAfter] = useState<string>(mood?.until ? "keep" : "never");
  const [picking, setPicking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const suggestions: [string, string, string][] = [["📅", w.statusInMeeting, "60"], ["🚆", w.statusCommuting, "30"], ["🤒", w.statusSick, "day"], ["🌴", w.statusHoliday, "never"], ["🏡", w.statusRemote, "day"]];
  const untilOf = (v: string): string | null => {
    const d = new Date();
    if (v === "keep") return mood?.until ?? null;
    if (v === "never") return null;
    if (v === "day") { d.setHours(23, 59, 0, 0); return d.toISOString(); }
    if (v === "week") { d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); d.setHours(23, 59, 0, 0); return d.toISOString(); }
    return new Date(Date.now() + Number(v) * 60_000).toISOString();
  };
  const save = async () => {
    await a.setMood({ emoji: emoji || (text.trim() ? "💬" : null), text: text.trim() || null, until: untilOf(after) });
    close();
  };
  return (
    <Dialog title={w.statusTitle} onClose={close} footer={<>
      {mood?.emoji || mood?.text ? <Button kind="ghost" onClick={() => void a.setMood({ emoji: null, text: null, until: null }).then(close)}>{w.clearStatus}</Button> : null}
      <span className="grow" />
      <Button onClick={close}>{w.cancel}</Button><Button kind="primary" onClick={() => void save()} disabled={!emoji && !text.trim()}>{w.save}</Button>
    </>}>
      <div className="status-field">
        <button ref={button} type="button" className="status-emoji" aria-label={w.emoji} onClick={() => setPicking(true)}>{emoji || <Icon name="smile" />}</button>
        <input autoFocus value={text} maxLength={maxStatus} onChange={e => setText(e.target.value)} placeholder={w.statusPlaceholder} aria-label={w.statusPlaceholder} />
        {picking ? <EmojiPicker anchor={button} align="start" onClose={() => setPicking(false)} onPick={e => { setEmoji(e); setPicking(false); }} /> : null}
      </div>
      {!text && !emoji ? (
        <ul className="status-suggestions">
          {suggestions.map(([e, t, v]) => <li key={t}><button type="button" onClick={() => { setEmoji(e); setText(t); setAfter(v); }}><span aria-hidden="true">{e}</span>{t}</button></li>)}
        </ul>
      ) : null}
      <label className="field"><span>{w.clearAfter}</span>
        <select value={after} onChange={e => setAfter(e.target.value)}>
          {mood?.until ? <option value="keep">{new Date(mood.until).toLocaleString()}</option> : null}
          <option value="never">{w.never}</option>
          <option value="30">{w.in30}</option>
          <option value="60">{w.in60}</option>
          <option value="240">{w.in240}</option>
          <option value="day">{w.endOfDay}</option>
          <option value="week">{w.endOfWeek}</option>
        </select>
      </label>
    </Dialog>
  );
}

// Forward: a message's link sent to another conversation, with words of
// the forwarder's; unfurled only for those who may read the original.
function Forward({ dialog, close }: { dialog: Extract<DialogState, { kind: "forward" }>; close: () => void }) {
  const w = useWords();
  const a = useActions();
  const conversations = useStore(s => s.conversations);
  const people = useStore(s => s.people);
  const me = useStore(s => s.me.id);
  const [q, setQ] = useState("");
  const [to, setTo] = useState<Conversation | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const m = dialog.message;
  const n = normalize(q);
  const options = conversations.filter(c => c.joined && !c.archived && (!n || normalize(titleOf(c, people, me, w)).includes(n))).slice(0, 8);
  const send = async () => {
    if (!to) return;
    setBusy(true);
    const link = location.origin + pathOf(m.thread !== null ? { view: "conversation", id: m.conversation, thread: m.thread, message: m.id } : { view: "conversation", id: m.conversation, thread: null, message: m.id });
    const ok = await a.send(to.id, null, [note.trim(), link].filter(Boolean).join("\n"), []);
    if (ok) { a.toast(w.forwarded); close(); } else setBusy(false);
  };
  return (
    <Dialog title={w.forwardTitle} onClose={close} footer={<><Button onClick={close}>{w.cancel}</Button><Button kind="primary" disabled={!to || busy} onClick={() => void send()}>{w.send}</Button></>}>
      <div className="form">
        <div className="field"><span>{w.forwardTo}</span>
          {to ? <span className="chip big">{to.kind === "direct" ? null : <Icon name={to.kind === "private" ? "lock" : "hash"} size={12} />}{titleOf(to, people, me, w)}<button type="button" aria-label={w.remove} onClick={() => setTo(null)}><Icon name="close" size={10} /></button></span> : (
            <div className="picker-field">
              <input className="input" autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder={w.jumpTo} aria-label={w.forwardTo} />
              <ul className="picker-options static" role="listbox" aria-label={w.forwardTo}>
                {options.map(c => <li key={c.id} role="option" aria-selected={false} onClick={() => setTo(c)}>{c.kind === "direct" ? <Icon name="people" size={14} /> : <Icon name={c.kind === "private" ? "lock" : "hash"} size={14} />}{titleOf(c, people, me, w)}</li>)}
              </ul>
            </div>
          )}
        </div>
        <label className="field"><span>{w.forwardNote}</span><textarea rows={2} value={note} onChange={e => setNote(e.target.value)} /></label>
        <p className="help">{w.forwardHint}</p>
      </div>
    </Dialog>
  );
}

// Remind: a date and a quarter hour.
function Remind({ message, close }: { message: number; close: () => void }) {
  const w = useWords();
  const a = useActions();
  const pad = (n: number) => String(n).padStart(2, "0");
  const start = new Date(Date.now() + 3600_000);
  const [date, setDate] = useState(`${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`);
  const [hour, setHour] = useState(`${pad(start.getHours())}:00`);
  const quarters = Array.from({ length: 96 }, (_, i) => `${pad(Math.floor(i / 4))}:${pad((i % 4) * 15)}`);
  const at = new Date(`${date}T${hour}:00`);
  const ok = !Number.isNaN(at.getTime()) && at.getTime() > Date.now();
  return (
    <Dialog title={w.remindTitle} size="small" onClose={close} footer={<><Button onClick={close}>{w.cancel}</Button><Button kind="primary" disabled={!ok} onClick={() => { void a.later(message, { on: true, remindAt: at.toISOString() }); close(); }}>{w.save}</Button></>}>
      <div className="form two">
        <label className="field"><span>{w.dateLabel}</span><input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
        <label className="field"><span>{w.timeLabel}</span><select value={hour} onChange={e => setHour(e.target.value)}>{quarters.map(q => <option key={q} value={q}>{q}</option>)}</select></label>
      </div>
    </Dialog>
  );
}

function SectionName({ dialog, close }: { dialog: Extract<DialogState, { kind: "section" }>; close: () => void }) {
  const w = useWords();
  const a = useActions();
  const [name, setName] = useState(dialog.name ?? "");
  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!name.trim()) return;
    if (dialog.id) await a.renameSection(dialog.id, name.trim());
    else await a.createSection(name.trim(), dialog.move);
    close();
  };
  return (
    <Dialog title={dialog.id ? w.renameSection : w.createSection} size="small" onClose={close} footer={<><Button onClick={close}>{w.cancel}</Button><Button kind="primary" disabled={!name.trim()} onClick={() => void save()}>{dialog.id ? w.save : w.create}</Button></>}>
      <form className="form" onSubmit={e => void save(e)}>
        <label className="field"><span>{w.sectionName}</span><input autoFocus value={name} maxLength={maxSection} onChange={e => setName(e.target.value)} /><span className="help">{w.sectionHint}</span></label>
      </form>
    </Dialog>
  );
}

function EditChannel({ conversation, field, close }: { conversation: number; field: "name" | "topic" | "about"; close: () => void }) {
  const w = useWords();
  const a = useActions();
  const snapshot = useSnapshot();
  const c = useStore(s => (s.viewing?.id === conversation ? s.viewing : s.conversations.find(x => x.id === conversation)));
  const initial = field === "name" ? c?.name ?? "" : field === "topic" ? c?.topic ?? snapshot().details?.topic ?? "" : snapshot().details?.about ?? "";
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const title = field === "name" ? w.rename : field === "topic" ? w.editTopic : w.description;
  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    const v = field === "name" ? value.trim().toLowerCase().replace(/\s+/gu, "-") : value.trim();
    if (field === "name" && !channelName.test(v)) { setError(w.nameInvalid); return; }
    try {
      await a.update(conversation, { [field]: v });
      close();
    } catch (err) {
      setError(err instanceof ApiError ? w.errors[err.code] ?? w.failed : w.failed);
    }
  };
  return (
    <Dialog title={title} onClose={close} footer={<><Button onClick={close}>{w.cancel}</Button><Button kind="primary" onClick={() => void save()}>{w.save}</Button></>}>
      <form className="form" onSubmit={e => void save(e)}>
        {field === "about" ? (
          <label className="field"><span>{w.description}</span><textarea autoFocus rows={4} maxLength={maxAbout} value={value} onChange={e => setValue(e.target.value)} placeholder={w.aboutPlaceholder} /></label>
        ) : (
          <label className="field"><span>{field === "name" ? w.nameLabel : w.topic}</span>
            {field === "name" ? <span className="affix"><Icon name="hash" size={14} /><input autoFocus value={value} maxLength={80} onChange={e => { setValue(e.target.value); setError(null); }} /></span>
              : <input autoFocus value={value} maxLength={maxTopic} onChange={e => setValue(e.target.value)} placeholder={w.topicPlaceholder} />}
          </label>
        )}
        {error ? <p className="help error" role="alert">{error}</p> : field === "name" ? <p className="help">{w.nameHint}</p> : null}
      </form>
    </Dialog>
  );
}

function Lightbox({ dialog, close }: { dialog: Extract<DialogState, { kind: "lightbox" }>; close: () => void }) {
  const w = useWords();
  const [at, setAt] = useState(dialog.at);
  const f = dialog.files[at]!;
  const move = (d: number) => setAt((at + d + dialog.files.length) % dialog.files.length);
  return (
    <Dialog onClose={close} size="bare" label={f.name ?? w.openImage}>
      <div className="lightbox" onKeyDown={e => { if (e.key === "ArrowRight") move(1); if (e.key === "ArrowLeft") move(-1); }}>
        <div className="lightbox-bar">
          <span className="lightbox-name">{f.name}</span>
          <a className="btn btn-ghost btn-icon btn-small" href={`/chest/api/files/${f.id}?download`} title={w.download} aria-label={w.download}><Icon name="download" /></a>
          <button type="button" className="btn btn-ghost btn-icon btn-small" autoFocus title={w.close} aria-label={w.close} onClick={close}><Icon name="close" /></button>
        </div>
        <img src={`/chest/api/files/${f.id}?size=1024`} alt={f.name ?? ""} />
        {dialog.files.length > 1 ? (
          <div className="lightbox-nav">
            <button type="button" className="btn btn-secondary btn-small" onClick={() => move(-1)}>{w.previous}</button>
            <span className="muted">{at + 1} / {dialog.files.length}</span>
            <button type="button" className="btn btn-secondary btn-small" onClick={() => move(1)}>{w.next}</button>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

function Confirm({ dialog, close }: { dialog: Extract<DialogState, { kind: "confirm" }>; close: () => void }) {
  const w = useWords();
  const a = useActions();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try { await dialog.run(); close(); } catch (error) { a.fail(error); setBusy(false); }
  };
  return (
    <Dialog title={dialog.action} size="small" onClose={close} footer={<><Button onClick={close}>{w.cancel}</Button><Button kind={dialog.danger ? "danger" : "primary"} disabled={busy} onClick={() => void run()}>{dialog.action}</Button></>}>
      <p>{dialog.text}</p>
    </Dialog>
  );
}

