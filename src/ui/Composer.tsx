import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import type { FileInfo, Person } from "../shared/types.js";
import { byName, find } from "../shared/emoji.js";
import { maxFiles, maxText, maxUpload, normalize } from "../shared/rules.js";
import { size } from "../shared/format.js";
import { post, upload } from "./api.js";
import { draftKey, type Group, type Shown } from "./store.js";
import { nameOf, titleOf, useActions, useSnapshot, useStore, useWords } from "./context.js";
import { Avatar, Icon, type IconName } from "./ui.js";
import { EmojiPicker } from "./EmojiPicker.js";

// What a member writes: a message, a reply, or an edit. Markdown typed by
// hand or by the formatting bar and its keys; mentions written as names
// and sent as tokens; ":name:" becomes its emoji; files go to the Chest as
// they are added; what is written is kept as a draft on every device.

type Upload = { key: string; file: File; progress: number; object: string | null; failed: boolean; preview: string | null; abort: AbortController };
type Suggestion = { kind: "person" | "group" | "special" | "channel" | "emoji"; value: string; label: string; detail?: string; person?: Person };

// Names the composer shows, and the tokens they stand for.
type Names = Map<string, string>;
const tokenPattern = /<(@mbr_[a-z2-7]{26}|#[1-9][0-9]{0,17}|!group:grp_[a-z2-7]{26}|!channel|!here)>/gu;

// display turns a stored text (tokens) into what the composer shows
// (names), noting each name's token.
function display(text: string, names: Names, person: (id: string) => string, channel: (id: number) => string | null, group: (id: string) => string | null): string {
  return text.replace(tokenPattern, (token, body: string) => {
    if (body === "!channel" || body === "!here") return "@" + body.slice(1);
    const shown = body.startsWith("@") ? "@" + person(body.slice(1))
      : body.startsWith("!group:") ? (group(body.slice(7)) ? "@" + group(body.slice(7)) : null)
      : channel(Number(body.slice(1))) ? "#" + channel(Number(body.slice(1))) : null;
    if (!shown) return token;
    names.set(shown, token);
    return shown;
  });
}

// tokens turns what the composer shows into the stored text.
function tokens(text: string, names: Names, specials: boolean): string {
  let out = text;
  for (const [shown, token] of [...names].sort((x, y) => y[0].length - x[0].length)) out = out.split(shown).join(token);
  if (specials) out = out.replace(/(^|[\s(])@(channel|here)\b/gu, "$1<!$2>");
  return out.replace(/:([a-z0-9_+-]{2,32}):/gu, (all, name: string) => byName(name) ?? all);
}

const formatKey = "chat.formatting";
type Format = "bold" | "italic" | "strike" | "link" | "bulleted" | "numbered" | "quote" | "code" | "codeBlock";
const tools: [Format, IconName, string][] = [
  ["bold", "bold", "⌘B"], ["italic", "italic", "⌘I"], ["strike", "strike", "⌘⇧X"], ["link", "link", "⌘⇧U"],
  ["bulleted", "bullets", "⌘⇧8"], ["numbered", "numbers", "⌘⇧7"], ["quote", "quote", "⌘⇧9"], ["code", "code", "⌘⇧C"], ["codeBlock", "codeBlock", "⌘⌥⇧C"],
];

export function Composer({ conversation, thread, editing, compact }: { conversation: number; thread: number | null; editing?: Shown; compact?: boolean }) {
  const w = useWords();
  const a = useActions();
  const snapshot = useSnapshot();
  const viewing = useStore(s => (s.viewing?.id === conversation ? s.viewing : s.conversations.find(c => c.id === conversation) ?? null));
  const people = useStore(s => s.people);
  const me = useStore(s => s.me.id);
  const locked = useStore(s => s.locked);
  const names = useRef<Names>(new Map());
  const channelName = (id: number) => snapshot().conversations.find(c => c.id === id && c.kind !== "direct")?.name ?? null;
  const personName = (id: string) => nameOf(snapshot().people[id], w);
  const groupName = (id: string) => snapshot().groups?.find(g => g.id === id)?.name ?? null;
  const shown = (stored: string) => display(stored, names.current, personName, channelName, groupName);
  const [text, setText] = useState(() => shown(editing ? editing.text ?? "" : snapshot().drafts[draftKey(conversation, thread)] ?? ""));
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [suggest, setSuggest] = useState<{ start: number; items: Suggestion[]; at: number } | null>(null);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alsoChannel, setAlsoChannel] = useState(false);
  const [formatting, setFormatting] = useState(true);
  const area = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const emojiButton = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const searchSeq = useRef(0);
  const specials = viewing?.kind !== "direct";

  useEffect(() => {
    try { setFormatting(localStorage.getItem(formatKey) !== "off"); } catch { /* shown */ }
    // A draft holding group mentions waits for the groups' names.
    const stored = editing ? editing.text ?? "" : snapshot().drafts[draftKey(conversation, thread)] ?? "";
    if (stored.includes("<!group:")) void a.loadGroups().then(() => setText(shown(stored)), () => undefined);
  }, []);
  // The box grows with what is written, to a third of the screen.
  useLayoutEffect(() => {
    const t = area.current;
    if (!t) return;
    t.style.setProperty("height", "auto");
    t.style.setProperty("height", `${Math.min(t.scrollHeight, Math.max(120, window.innerHeight / 3))}px`);
  }, [text]);
  useEffect(() => { if (editing) { area.current?.focus(); area.current?.setSelectionRange(text.length, text.length); } }, []);
  // The draft follows the conversation: another conversation, its own.
  const key = draftKey(conversation, thread);
  const shownKey = useRef(key);
  useEffect(() => {
    if (shownKey.current === key || editing) return;
    shownKey.current = key;
    names.current = new Map();
    setText(shown(snapshot().drafts[key] ?? ""));
    uploads.forEach(drop);
    setUploads([]);
    setSuggest(null);
    setAlsoChannel(false);
  }, [key]);

  const over = tokens(text, names.current, specials).length - maxText;
  const busy = uploads.some(u => !u.object && !u.failed);
  const ready = uploads.filter(u => u.object);
  const canSend = !locked && over <= 0 && !busy && (text.trim().length > 0 || ready.length > 0);

  const write = (value: string, caret?: [number, number]) => {
    setText(value);
    setError(null);
    if (!editing) {
      a.keepDraft(conversation, thread, tokens(value, names.current, specials));
      if (value.trim()) a.typing(conversation, thread);
    }
    if (caret) requestAnimationFrame(() => { const t = area.current; if (t) { t.focus(); t.setSelectionRange(caret[0], caret[1]); } });
  };
  const change = (e: ChangeEvent<HTMLTextAreaElement>) => {
    write(e.target.value);
    void lookFor(e.target.value, e.target.selectionStart);
  };

  // lookFor offers people, groups, channels or emoji for what is typed at
  // the caret.
  const lookFor = async (value: string, caret: number) => {
    const m = /(^|[\s(])([@#:])([^\s@#:]{0,40})$/u.exec(value.slice(0, caret));
    if (!m) return setSuggest(null);
    const [, , trigger, q] = m as unknown as [string, string, string, string];
    const start = caret - q.length - 1;
    const seq = ++searchSeq.current;
    const lower = normalize(q);
    if (trigger === ":") {
      if (q.length < 2) return setSuggest(null);
      return setSuggest({ start, at: 0, items: find(q, 8).map(e => ({ kind: "emoji", value: e.emoji, label: `:${e.name}:` })) });
    }
    if (trigger === "#") {
      const items = snapshot().conversations.filter(c => c.kind !== "direct" && c.name!.includes(lower)).slice(0, 8).map((c): Suggestion => ({ kind: "channel", value: String(c.id), label: `#${c.name}` }));
      return setSuggest(items.length ? { start, at: 0, items } : null);
    }
    const known = Object.values(snapshot().people).filter(p => p.status === "member" && normalize(p.name).split(" ").some(part => part.startsWith(lower)));
    const special: Suggestion[] = specials ? (["here", "channel"] as const).filter(s => s.startsWith(lower)).map(s => ({ kind: "special", value: s, label: `@${s}`, detail: s === "here" ? w.everyoneHere : w.everyoneChannel })) : [];
    let groups: Group[] = snapshot().groups ?? [];
    const offer = (list: Person[]) => setSuggest({ start, at: 0, items: [
      ...list.slice(0, 8).map((p): Suggestion => ({ kind: "person", value: p.id, label: p.name, person: p, ...(p.id === me ? { detail: w.youSuffix } : {}) })),
      ...(specials ? groups.filter(g => normalize(g.name).split(/[\s_-]+/u).some(part => part.startsWith(lower))).slice(0, 4).map((g): Suggestion => ({ kind: "group", value: g.id, label: g.name, detail: w.groupSize(g.size) })) : []),
      ...special,
    ] });
    offer(known);
    try {
      if (specials && !snapshot().groups) groups = await a.loadGroups();
      const found = q.length >= 1 ? await a.people(q) : [];
      if (seq !== searchSeq.current) return;
      offer([...new Map([...known, ...found].map(p => [p.id, p])).values()]);
    } catch { /* the names already known are offered */ }
  };

  const choose = (s: Suggestion) => {
    const t = area.current!;
    const caret = t.selectionStart;
    let insert: string;
    if (s.kind === "emoji") insert = s.value;
    else if (s.kind === "special") insert = `@${s.value}`;
    else if (s.kind === "channel") {
      insert = s.label;
      names.current.set(insert, `<#${s.value}>`);
    } else if (s.kind === "group") {
      insert = `@${s.label}`;
      names.current.set(insert, `<!group:${s.value}>`);
    } else {
      insert = `@${s.label}`;
      names.current.set(insert, `<@${s.value}>`);
    }
    const at = suggest!.start + insert.length + 1;
    write(text.slice(0, suggest!.start) + insert + " " + text.slice(caret), [at, at]);
    setSuggest(null);
  };

  // format applies a mark of the bar to the selection, or starts it at the
  // caret.
  const format = (f: Format) => {
    const t = area.current;
    if (!t) return;
    const [s, e] = [t.selectionStart, t.selectionEnd];
    const selected = text.slice(s, e);
    const wrap = (open: string, close = open) => write(text.slice(0, s) + open + selected + close + text.slice(e), selected ? [s + open.length, e + open.length] : [s + open.length, s + open.length]);
    const lines = (prefix: (i: number) => string) => {
      const from = text.lastIndexOf("\n", s - 1) + 1;
      const block = text.slice(from, e).split("\n").map((l, i) => prefix(i) + l).join("\n");
      write(text.slice(0, from) + block + text.slice(e), [from + block.length, from + block.length]);
    };
    if (f === "bold") wrap("*");
    else if (f === "italic") wrap("_");
    else if (f === "strike") wrap("~");
    else if (f === "code") wrap("`");
    else if (f === "codeBlock") wrap("```\n", "\n```");
    else if (f === "quote") lines(() => "> ");
    else if (f === "bulleted") lines(() => "- ");
    else if (f === "numbered") lines(i => `${i + 1}. `);
    else if (f === "link") {
      const label = selected || w.link.toLowerCase();
      const next = `${text.slice(0, s)}[${label}](https://)${text.slice(e)}`;
      const at = s + label.length + 3;
      write(next, [at, at + 8]);
    }
  };

  const send = async () => {
    if (!canSend) {
      if (over > 0) setError(w.tooLong(over));
      return;
    }
    const value = tokens(text, names.current, specials).trim();
    if (editing) {
      await a.edit(editing.id, value);
      return;
    }
    const files = ready.map(u => ({ object: u.object!, name: u.file.name, info: infoOf(u) }));
    setText("");
    names.current = new Map();
    uploads.forEach(u => { if (u.preview) URL.revokeObjectURL(u.preview); });
    setUploads([]);
    setSuggest(null);
    a.stopTyping();
    const also = thread !== null && alsoChannel;
    setAlsoChannel(false);
    await a.send(conversation, thread, value, files, also);
  };

  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (suggest) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const n = suggest.items.length;
        setSuggest({ ...suggest, at: (suggest.at + (e.key === "ArrowDown" ? 1 : n - 1)) % n });
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const s = suggest.items[suggest.at];
        if (s) choose(s);
        return;
      }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setSuggest(null); return; }
    }
    const mod = e.metaKey || e.ctrlKey;
    if (mod) {
      const k = e.key.toLowerCase();
      const code = e.code;
      const shortcut: Format | null = !e.shiftKey && k === "b" ? "bold" : !e.shiftKey && k === "i" ? "italic"
        : e.shiftKey && k === "x" ? "strike" : e.shiftKey && k === "u" ? "link"
        : e.shiftKey && e.altKey && code === "KeyC" ? "codeBlock" : e.shiftKey && code === "KeyC" ? "code"
        : e.shiftKey && code === "Digit8" ? "bulleted" : e.shiftKey && code === "Digit7" ? "numbered" : e.shiftKey && code === "Digit9" ? "quote" : null;
      if (shortcut) { e.preventDefault(); format(shortcut); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.altKey && !mod) {
      const t = e.currentTarget;
      const before = text.slice(0, t.selectionStart);
      // Enter in an open code block breaks the line.
      if ((before.match(/```/gu)?.length ?? 0) % 2 === 1) return;
      // In a list, Enter goes on with it; on an empty item, ends it.
      const line = before.slice(before.lastIndexOf("\n") + 1);
      const item = /^(\s*)([-*•]|(\d{1,9})[.)])\s+(.*)$/u.exec(line);
      if (item && t.selectionStart === t.selectionEnd) {
        e.preventDefault();
        if (!item[4]) {
          const from = before.length - line.length;
          write(text.slice(0, from) + text.slice(t.selectionStart), [from, from]);
        } else {
          const next = `\n${item[1]}${item[3] ? `${Number(item[3]) + 1}.` : item[2]} `;
          const at = t.selectionStart + next.length;
          write(text.slice(0, t.selectionStart) + next + text.slice(t.selectionEnd), [at, at]);
        }
        return;
      }
      e.preventDefault();
      void send();
      return;
    }
    if (e.key === "Escape" && editing) { e.preventDefault(); e.stopPropagation(); a.setEditing(null); return; }
    if (e.key === "ArrowUp" && !text && !editing) {
      const s = snapshot();
      const list = thread === null ? s.page?.messages ?? [] : s.thread?.replies ?? [];
      const last = [...list].reverse().find(m => m.author === me && m.kind === "message" && !m.deleted && m.id > 0 && m.text !== null);
      if (last) { e.preventDefault(); a.setEditing(last.id); }
    }
  };

  // Files: each goes to the Chest as soon as it is added.
  const add = (list: FileList | File[]) => {
    const chosen = [...list];
    if (uploads.length + chosen.length > maxFiles) { setError(w.tooManyFiles); return; }
    for (const file of chosen) {
      if (file.size > maxUpload) { setError(w.tooLarge(file.name)); continue; }
      const u: Upload = { key: `${Date.now()}${Math.random()}`, file, progress: 0, object: null, failed: false, preview: /^image\//u.test(file.type) ? URL.createObjectURL(file) : null, abort: new AbortController() };
      setUploads(all => [...all, u]);
      void (async () => {
        const update = (change: Partial<Upload>) => setUploads(all => all.map(x => (x.key === u.key ? { ...x, ...change } : x)));
        try {
          const target = await post<{ url: string }>("/uploads", { conversation, size: file.size });
          const object = await upload(target.url, file, progress => update({ progress }), u.abort.signal);
          update({ object, progress: 1 });
        } catch {
          if (!u.abort.signal.aborted) {
            update({ failed: true });
            setError(w.uploadFailed(file.name));
          }
        }
      })();
    }
  };
  const drop = (u: Upload) => {
    u.abort.abort();
    if (u.preview) URL.revokeObjectURL(u.preview);
    setUploads(all => all.filter(x => x.key !== u.key));
  };
  const toggleFormatting = () => {
    setFormatting(!formatting);
    try { localStorage.setItem(formatKey, formatting ? "off" : "on"); } catch { /* for this page */ }
  };

  const where = viewing ? (viewing.kind === "direct" ? titleOf(viewing, people, me, w) : `#${viewing.name}`) : "";
  const placeholder = editing ? "" : thread !== null ? w.replyPlaceholder : viewing ? w.messageTo(where) : "";
  const active = suggest ? `${listId}-${suggest.at}` : undefined;
  const toolLabel = (f: Format) => ({ bold: w.bold, italic: w.italic, strike: w.strike, link: w.link, bulleted: w.bulleted, numbered: w.numbered, quote: w.quote, code: w.code, codeBlock: w.codeBlock })[f];

  return (
    <div className={`composer${editing ? " editing" : ""}${compact ? " compact" : ""}`}
      onDragOver={(e: DragEvent) => { if (!editing && e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
      onDrop={(e: DragEvent) => { if (!editing && e.dataTransfer.files.length) { e.preventDefault(); add(e.dataTransfer.files); } }}>
      {suggest ? (
        <ul className="suggestions" role="listbox" id={listId} aria-label={w.suggestions}>
          {suggest.items.map((s, i) => (
            <li key={`${s.kind}${s.value}`} id={`${listId}-${i}`} role="option" aria-selected={i === suggest.at}
              onPointerDown={e => { e.preventDefault(); choose(s); }}>
              {s.person ? <Avatar person={s.person} size={20} presence /> : s.kind === "emoji" ? <span className="suggest-emoji">{s.value}</span> : s.kind === "group" ? <span className="suggest-glyph"><Icon name="people" size={14} /></span> : s.kind === "channel" ? <span className="suggest-glyph"><Icon name="hash" size={14} /></span> : <span className="suggest-glyph"><Icon name="at" size={14} /></span>}
              <span className="suggest-label">{s.label}</span>
              {s.detail ? <span className="suggest-detail">{s.detail}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {formatting && !editing && !compact ? (
        <div className="format-bar" role="toolbar" aria-label={w.showFormatting}>
          {tools.map(([f, icon, keys], i) => (
            <span key={f} className="format-slot">
              {i === 3 || i === 4 || i === 7 ? <span className="format-sep" aria-hidden="true" /> : null}
              <button type="button" className="format-button" title={`${toolLabel(f)} ${keys}`} aria-label={toolLabel(f)} onMouseDown={e => e.preventDefault()} onClick={() => format(f)} disabled={locked}><Icon name={icon} /></button>
            </span>
          ))}
        </div>
      ) : null}
      {uploads.length ? (
        <ul className="uploads">
          {uploads.map(u => (
            <li key={u.key} className={u.failed ? "failed" : u.object ? "done" : "sending"}>
              {u.preview ? <img src={u.preview} alt="" width={36} height={36} /> : <span className="file-icon"><Icon name="file" /></span>}
              <span className="upload-text">
                <span className="file-name">{u.file.name}</span>
                <span className="file-meta">{u.failed ? w.uploadFailed("") : u.object ? size(u.file.size, w) : `${w.uploading} ${Math.round(u.progress * 100)} %`}</span>
              </span>
              {!u.object && !u.failed ? <progress value={u.progress} max={1} aria-label={w.uploading} /> : null}
              <button type="button" className="upload-remove" aria-label={w.removeFile(u.file.name)} title={w.removeFile(u.file.name)} onClick={() => drop(u)}><Icon name="close" size={12} /></button>
            </li>
          ))}
        </ul>
      ) : null}
      <textarea ref={area} value={text} onChange={change} onKeyDown={keys} rows={1} placeholder={placeholder} aria-label={placeholder || w.editMessage}
        disabled={locked} role="combobox" aria-autocomplete="list" aria-expanded={!!suggest} aria-controls={suggest ? listId : undefined} aria-activedescendant={active}
        onPaste={(e: ClipboardEvent) => { if (!editing && e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files); } }}
        onClick={e => void lookFor(text, e.currentTarget.selectionStart)}
        onBlur={() => setTimeout(() => setSuggest(null), 100)} />
      {error ? <p className="composer-error" role="alert">{error}</p> : null}
      {thread !== null && !editing && viewing ? (
        <label className="also-send">
          <input type="checkbox" checked={alsoChannel} onChange={e => setAlsoChannel(e.target.checked)} />
          <span>{viewing.kind === "direct" ? w.alsoSendToDirect : w.alsoSendTo(where)}</span>
        </label>
      ) : null}
      <div className="composer-bar">
        {editing ? (
          <>
            <span className="hint">{w.editHint}</span>
            <span className="grow" />
            <button type="button" className="btn btn-secondary btn-small" onClick={() => a.setEditing(null)}>{w.cancel}</button>
            <button type="button" className="btn btn-primary btn-small" onClick={() => void send()} disabled={!canSend}>{w.saveEdit}</button>
          </>
        ) : (
          <>
            <button type="button" className="composer-tool" aria-label={w.attach} title={w.attach} onClick={() => fileInput.current?.click()} disabled={locked}><Icon name="plus" /></button>
            <input ref={fileInput} type="file" multiple hidden onChange={e => { if (e.target.files) add(e.target.files); e.target.value = ""; }} />
            {!compact ? <button type="button" className={`composer-tool${formatting ? " is-on" : ""}`} aria-label={formatting ? w.hideFormatting : w.showFormatting} title={formatting ? w.hideFormatting : w.showFormatting} aria-pressed={formatting} onClick={toggleFormatting}><Icon name="format" /></button> : null}
            <button ref={emojiButton} type="button" className="composer-tool" aria-label={w.emoji} title={w.emoji} onClick={() => setPicking(true)} disabled={locked}><Icon name="smile" /></button>
            <button type="button" className="composer-tool" aria-label={w.mention} title={w.mention} disabled={locked} onClick={() => {
              const t = area.current!;
              const at = t.selectionStart;
              const lead = at > 0 && !/\s/u.test(text[at - 1]!) ? " @" : "@";
              const next = text.slice(0, at) + lead + text.slice(t.selectionEnd);
              write(next, [at + lead.length, at + lead.length]);
              void lookFor(next, at + lead.length);
            }}><Icon name="at" /></button>
            {picking ? <EmojiPicker anchor={emojiButton} align="start" onClose={() => { setPicking(false); area.current?.focus(); }} onPick={e => {
              const t = area.current!;
              const at = t.selectionStart;
              write(text.slice(0, at) + e + text.slice(t.selectionEnd), [at + e.length, at + e.length]);
              setPicking(false);
            }} /> : null}
            <span className="grow" />
            <button type="button" className="send" aria-label={w.send} title={`${w.send} ⏎`} onClick={() => void send()} disabled={!canSend}><Icon name="send" /></button>
          </>
        )}
      </div>
    </div>
  );
}

function infoOf(u: Upload): FileInfo {
  return { id: 0, name: u.file.name, type: u.file.type || "application/octet-stream", size: u.file.size, width: null, height: null };
}
