import { useEffect, useRef, useState, type RefObject } from "react";
import { categories, emoji as all, quick } from "../shared/emoji.js";
import { normalize } from "../shared/rules.js";
import { frequentEmoji } from "./store.js";
import { useWords } from "./context.js";
import { useOutside, usePlaced } from "./ui.js";

// The emoji picker: the member's frequent ones first, then Slack's
// categories; a search in both languages. Any emoji typed works too.
export function EmojiPicker({ anchor, onPick, onClose, align = "end" }: { anchor: RefObject<HTMLElement | null>; onPick: (emoji: string) => void; onClose: () => void; align?: "start" | "end" }) {
  const w = useWords();
  const box = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState("");
  useOutside(box, onClose);
  usePlaced(anchor, box, true, align);
  // Focused once placed (a box not yet placed is hidden, and refuses focus).
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { search.current?.focus(); }, []);
  const frequent = [...new Set([...frequentEmoji(), ...quick])].slice(0, 16);
  const typed = normalize(q.trim());
  const found = typed ? all.filter(e => e.words.split(/[\s_]+/u).some(x => x.startsWith(typed)) || e.name.startsWith(typed)) : [];
  const groups = typed ? [{ key: "found", list: found.map(e => e.emoji) }] : [{ key: "frequent", list: frequent }, ...categories.map(c => ({ key: c.key, list: c.list.map(e => e.emoji) }))];
  const nameOf = (e: string) => all.find(x => x.emoji === e)?.name ?? e;
  return (
    <div ref={box} className="picker" role="dialog" aria-label={w.emoji}>
      <input ref={search} className="picker-search" placeholder={w.emojiSearch} aria-label={w.emojiSearch} value={q} onChange={e => setQ(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && found[0]) { e.preventDefault(); onPick(found[0].emoji); } }} />
      <div className="picker-groups">
        {groups.map(g => g.list.length ? (
          <section key={g.key} aria-label={w.emojiGroups[g.key] ?? w.emoji}>
            {g.key !== "found" ? <h3>{w.emojiGroups[g.key]}</h3> : null}
            <div className="picker-grid">
              {g.list.map(e => <button key={e} type="button" title={`:${nameOf(e)}:`} aria-label={nameOf(e)} onClick={() => onPick(e)}>{e}</button>)}
            </div>
          </section>
        ) : null)}
        {typed && !found.length ? <p className="picker-none">{w.emojiNone}</p> : null}
      </div>
    </div>
  );
}
