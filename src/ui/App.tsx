import { useEffect, useMemo } from "react";
import type { Initial } from "../shared/types.js";
import { words as catalogue } from "../shared/i18n/index.js";
import { createStore } from "./store.js";
import { StoreContext, WordsContext, titleOf, useActions, useSnapshot, useStore, useWords } from "./context.js";
import { Sidebar } from "./Sidebar.js";
import { Conversation } from "./Conversation.js";
import { Thread } from "./Thread.js";
import { Panel } from "./Panel.js";
import { BrowseView, ListView, PeopleView, SearchView } from "./Views.js";
import { Dialogs } from "./Dialogs.js";
import { Button } from "./ui.js";

// Chat: the sidebar, the main pane (a conversation or a view), the pane
// beside it (a thread, details, a profile), dialogs; on a phone one pane at
// a time.
export function App({ initial }: { initial: Initial }) {
  const store = useMemo(() => createStore(initial), []);
  const w = catalogue(initial.state.me.language);
  useEffect(() => store.actions.start({ failed: w.failed, ...w.errors }), []);
  return (
    <StoreContext.Provider value={store}>
      <WordsContext.Provider value={w}>
        <Frame />
      </WordsContext.Provider>
    </StoreContext.Provider>
  );
}

function Frame() {
  const w = useWords();
  const a = useActions();
  const snapshot = useSnapshot();
  const route = useStore(s => s.route);
  const pane = useStore(s => s.pane);
  const panel = useStore(s => s.panel);
  const thread = useStore(s => s.route.view === "conversation" && s.route.thread !== null);
  const connection = useStore(s => s.connection);
  const toast = useStore(s => s.toast);
  const title = useStore(s => {
    const unread = s.conversations.reduce((n, c) => n + (c.muted || c.notify === "none" ? 0 : c.kind === "direct" ? c.unread : c.mentions), 0);
    const where = s.viewing ? (s.viewing.kind === "direct" ? titleOf(s.viewing, s.people, s.me.id, w) : `#${s.viewing.name}`) : "";
    return `${unread ? `(${unread}) ` : ""}${where ? `${where} · ` : ""}${w.title}`;
  });
  useEffect(() => { document.title = title; }, [title]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => shortcut(e, a, snapshot);
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, []);

  const side = thread ? <Thread /> : panel && (panel.kind === "profile" || route.view === "conversation") ? <Panel /> : null;
  return (
    <div className={`app pane-${pane}${side ? " with-side" : ""}`}>
      <Sidebar />
      {route.view === "conversation" ? <Conversation />
        : route.view === "search" ? <SearchView />
        : route.view === "browse" ? <BrowseView />
        : route.view === "people" ? <PeopleView />
        : <ListView />}
      {side}
      <Dialogs />
      {connection === "offline" ? <p className="connection" role="status">{w.offline}</p> : null}
      {connection === "access_removed" || connection === "signed_out" ? (
        <div className="closed" role="alertdialog" aria-modal="true" aria-label={w.title}>
          <p>{connection === "access_removed" ? w.accessRemoved : w.signedOut}</p>
          <Button kind="primary" onClick={() => location.reload()}>{w.reload}</Button>
        </div>
      ) : null}
      <div className="toast-region" role="status" aria-live="polite">{toast ? <p key={toast.id} className="toast">{toast.text}</p> : null}</div>
    </div>
  );
}

// shortcut runs Slack's keys anywhere on the page.
function shortcut(e: KeyboardEvent, a: ReturnType<typeof useActions>, snapshot: ReturnType<typeof useSnapshot>) {
  const s = snapshot();
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  const inField = (e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]");
  const run = (f: () => void) => { e.preventDefault(); f(); };
  if (s.dialog) return;
  if (mod && !e.shiftKey && !e.altKey) {
    if (k === "k") return run(() => a.openDialog({ kind: "switcher" }));
    if (k === "g") return run(() => void a.go({ view: "search", q: "" }));
    if (k === "f" && s.viewing && s.viewing.kind !== "direct") return run(() => void a.go({ view: "search", q: `in:#${s.viewing!.name} ` }));
    if (k === "n") return run(() => a.openDialog({ kind: "direct" }));
    if (k === "/") return run(() => a.openDialog({ kind: "shortcuts" }));
    if (k === ".") return run(() => a.openPanel(s.panel ? null : s.route.view === "conversation" ? { kind: "details", tab: "about" } : null));
    if (k === "[" ) return run(() => history.back());
    if (k === "]") return run(() => history.forward());
  }
  if (mod && e.shiftKey && !e.altKey) {
    if (k === "k") return run(() => a.openDialog({ kind: "switcher", people: true }));
    if (k === "t") return run(() => void a.go({ view: "threads" }));
    if (k === "m") return run(() => void a.go({ view: "activity" }));
    if (k === "s") return run(() => void a.go({ view: "later" }));
    if (k === "l") return run(() => void a.go({ view: "browse" }));
    if (k === "y") return run(() => a.openDialog({ kind: "status" }));
  }
  if (e.altKey && !mod && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
    const rows = [...document.querySelectorAll<HTMLAnchorElement>(".sidebar .side-group .side-row")].filter(r => !e.shiftKey || r.classList.contains("is-unread") || r.getAttribute("aria-current"));
    const at = rows.findIndex(r => r.getAttribute("aria-current"));
    const next = rows[at < 0 ? 0 : (at + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length];
    if (next && rows.length > 1) run(() => next.click());
    return;
  }
  if (e.key === "Escape" && !mod) {
    if (e.shiftKey) return run(() => void a.readAll());
    if (inField && (e.target as HTMLTextAreaElement).value) return;
    if (s.panel) return run(() => a.openPanel(null));
    if (s.route.view === "conversation" && s.route.thread) return run(() => void a.go({ view: "conversation", id: s.route.view === "conversation" ? s.route.id : 0, thread: null, message: null }));
    if (s.route.view === "conversation") return run(() => void a.markRead());
  }
}
