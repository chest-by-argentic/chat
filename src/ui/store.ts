import { connect, type Channel, type Live } from "@argentic/chest-sdk/realtime/client";
import type { ActivityItem, Conversation, Details, FileInfo, Initial, LaterItem, Me, Message, Mood, Person, ReadEvent, Route, SearchResult, Section, SharedFile, Sidebar, Thread, ThreadEvent, ThreadSummary } from "../shared/types.js";
import { pathOf, routeOf } from "../shared/route.js";
import { typingEvery, typingFor } from "../shared/rules.js";
import { ApiError, del, get, patch, post, put } from "./api.js";

// The page's state and everything that changes it: what the server handed
// the page, then the member's actions and the Chest's live events. One
// store per page; components read slices of it (useStore) and call its
// actions.

// A message the page shows: one of the tool's, or one being sent (a
// negative id until the tool answers).
export type Outgoing = { object: string; name: string; info: FileInfo };
export type Shown = Message & { pending?: "sending" | "failed"; key?: string; outgoing?: Outgoing[] };

type PageState = { conversation: number; messages: Shown[]; before: boolean; after: boolean; loading: boolean; newLine: number | null; focus: number | null };
type ThreadState = { root: Shown; replies: Shown[]; more: boolean; following: boolean; lastRead: number; loading: boolean };
export type ListView = "threads" | "activity" | "later" | "drafts";
type ListState = {
  view: ListView;
  // activity: all, mentions, reactions; later: progress, done; drafts: drafts, sent
  tab: string;
  messages: Message[];
  threads: ThreadSummary[];
  activity: ActivityItem[];
  later: LaterItem[];
  more: boolean;
  loading: boolean;
};
type SearchState = { q: string; messages: Message[]; cursor: string | null; through: string | null; loading: boolean; done: boolean; error: string | null };
export type DetailsTab = "about" | "members" | "pins" | "files" | "settings";
export type Panel = { kind: "details"; tab: DetailsTab } | { kind: "profile"; id: string };
export type Dialog =
  | { kind: "switcher"; people?: boolean }
  | { kind: "direct" | "shortcuts" | "status" }
  | { kind: "create"; name?: string; section?: number }
  | { kind: "add"; conversation: number }
  | { kind: "forward"; message: Message }
  | { kind: "remind"; message: number }
  | { kind: "section"; id?: number; name?: string; move?: number }
  | { kind: "edit-channel"; conversation: number; field: "name" | "topic" | "about" }
  | { kind: "lightbox"; files: FileInfo[]; at: number }
  | { kind: "confirm"; text: string; action: string; danger?: boolean; run: () => Promise<void> };
type Connection = "online" | "offline" | "access_removed" | "signed_out";
export type Group = { id: string; name: string; size: number };

export type ViewState = {
  me: Me;
  organization: string;
  now: string;
  locked: boolean;
  conversations: Conversation[];
  viewing: Conversation | null;
  people: Record<string, Person>;
  drafts: Record<string, string>;
  threadsUnread: number;
  laterCount: number;
  reactionsUnread: number;
  activitySeen: string;
  sections: Section[];
  route: Route;
  // on a phone, the pane in front
  pane: "list" | "main" | "thread" | "panel";
  page: PageState | null;
  thread: ThreadState | null;
  panel: Panel | null;
  details: Details | null;
  pinned: Message[] | null;
  files: SharedFile[] | null;
  // who is present: away (true) or active (false); absent, not in Chat
  away: Record<string, boolean>;
  typing: { conversation: number; thread: number | null; member: string; until: number }[];
  connection: Connection;
  missing: boolean;
  list: ListState | null;
  search: SearchState | null;
  browse: Conversation[] | null;
  directory: { q: string; people: Person[]; next: string | null; loading: boolean } | null;
  groups: Group[] | null;
  // messages linked to in messages, as the member may read them (null: not)
  unfurls: Record<number, Message | null>;
  dialog: Dialog | null;
  toast: { text: string; id: number } | null;
  editing: number | null;
};

export const draftKey = (conversation: number, thread: number | null) => `${conversation}:${thread ?? 0}`;
const emptyList = (view: ListView, tab: string): ListState => ({ view, tab, messages: [], threads: [], activity: [], later: [], more: false, loading: true });
export const defaultTab: Record<ListView, string> = { threads: "", activity: "all", later: "progress", drafts: "drafts" };

function first(initial: Initial, wide: boolean): ViewState {
  const s = initial.state;
  const route = initial.route;
  return {
    me: s.me, organization: s.organization, now: new Date().toISOString(), locked: s.locked,
    conversations: s.conversations, viewing: initial.conversation,
    people: Object.fromEntries(s.people.map(p => [p.id, p])),
    drafts: Object.fromEntries(s.drafts.map(d => [draftKey(d.conversation, d.thread), d.text])),
    threadsUnread: s.threadsUnread, laterCount: s.laterCount, reactionsUnread: s.reactionsUnread, activitySeen: s.activitySeen, sections: s.sections,
    route,
    pane: initial.home && !wide ? "list" : route.view === "conversation" && route.thread ? "thread" : "main",
    page: initial.page && initial.conversation ? { conversation: initial.conversation.id, ...initial.page, loading: false, newLine: newLineOf(initial.conversation), focus: route.view === "conversation" ? route.message : null } : null,
    thread: initial.thread ? { ...initial.thread, loading: false } : null,
    panel: null, details: null, pinned: null, files: null,
    away: {}, typing: [], connection: "online", missing: initial.missing,
    list: route.view === "threads" || route.view === "activity" || route.view === "later" || route.view === "drafts" ? emptyList(route.view, defaultTab[route.view]) : null,
    search: route.view === "search" ? { q: route.q, messages: [], cursor: null, through: null, loading: route.q !== "", done: false, error: null } : null,
    browse: null, directory: null, groups: null, unfurls: {},
    dialog: null, toast: null, editing: null,
  };
}

const newLineOf = (c: Conversation) => (c.unread > 0 ? c.lastRead : null);
const isWide = () => typeof window !== "undefined" && window.innerWidth >= 768;
// A message the conversation's page shows: top-level, or a reply also sent.
const inPage = (m: Message, conversation: number) => m.conversation === conversation && (m.thread === null || m.alsoChannel);

export type Store = ReturnType<typeof createStore>;

export function createStore(initial: Initial) {
  let state = first(initial, isWide());
  const listeners = new Set<() => void>();
  const set = (change: Partial<ViewState> | ((s: ViewState) => Partial<ViewState>)) => {
    const before = state;
    state = { ...state, ...(typeof change === "function" ? change(state) : change) };
    // The live channels follow the member's conversations and the one shown.
    if (state.conversations !== before.conversations || state.viewing?.id !== before.viewing?.id || state.viewing?.joined !== before.viewing?.joined) queueMicrotask(() => sync());
    for (const l of [...listeners]) l();
  };
  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  };

  let live: Live | undefined;
  let everyone: Channel | undefined;
  let toastId = 0;
  // A draft is kept once the member pauses: its timer per conversation and
  // thread.
  const draftTimers = new Map<string, ReturnType<typeof setTimeout>>();
  // A draft being kept: a message sent meanwhile waits for it, so that the
  // post (which forgets the draft) comes after it.
  const draftRequests = new Map<string, Promise<unknown>>();
  let lastTyping = 0;
  let reading = false;
  // A conversation marked unread stays so while the member stays in it.
  let heldUnread: number | null = null;

  const toast = (text: string) => {
    const id = ++toastId;
    set({ toast: { text, id } });
    setTimeout(() => { if (state.toast?.id === id) set({ toast: null }); }, 4000);
  };
  // fail says what went wrong in words the page knows, never a code.
  let failWords: Record<string, string> = { failed: "" };
  const fail = (error: unknown) => {
    if (error instanceof ApiError && error.code === "locked") set({ locked: true });
    else toast((error instanceof ApiError ? failWords[error.code] : undefined) ?? failWords["failed"]!);
  };

  // People: named by the Chest, asked for as the page meets ids; what
  // shows a message waits for its names, so that nobody is shown nameless.
  const asking = new Map<string, Promise<void>>();
  const known = async (ids: Iterable<string>, again = false): Promise<void> => {
    const wanted = [...new Set(ids)].filter(Boolean);
    const missing = wanted.filter(id => (again || !state.people[id]) && !asking.has(id));
    for (let i = 0; i < missing.length; i += 200) {
      const batch = missing.slice(i, i + 200);
      const done = get<Person[]>(`/people?ids=${batch.join(",")}`)
        .then(found => set(s => ({ people: { ...s.people, ...Object.fromEntries(found.map(p => [p.id, p])) } })), () => { /* named on the next page */ })
        .finally(() => batch.forEach(id => asking.delete(id)));
      batch.forEach(id => asking.set(id, done));
    }
    await Promise.all(wanted.map(id => asking.get(id)));
  };
  const ensurePeople = (ids: Iterable<string>) => void known(ids);
  const peopleOf = (messages: Message[]) => messages.flatMap(m => [m.author, ...m.repliers, ...(m.meta?.members ?? []), ...m.reactions.flatMap(r => r.members), ...(m.root ? [m.root.author] : [])]);

  // The messages a page was told of live, fetched in one call per frame.
  let fetching = new Set<number>(), fetchTimer: ReturnType<typeof setTimeout> | undefined;
  const queueFetch = (id: number) => {
    fetching.add(id);
    fetchTimer ??= setTimeout(async () => {
      const ids = [...fetching];
      fetching = new Set();
      fetchTimer = undefined;
      try {
        const fetched = await get<Message[]>(`/messages?ids=${ids.join(",")}`);
        await known(peopleOf(fetched));
        merge(fetched);
      } catch (error) {
        if (error instanceof ApiError && error.code === "locked") set({ locked: true });
      }
    }, 30);
  };

  // Messages in their order, those being sent last.
  const byId = (a: Shown, b: Shown) => ((a.id < 0) !== (b.id < 0) ? (a.id < 0 ? 1 : -1) : a.id - b.id);
  // merge puts messages where the page shows them: its conversation's page,
  // the open thread, the lists.
  const merge = (messages: Message[]) => {
    if (!messages.length) return;
    ensurePeople(peopleOf(messages));
    set(s => {
      let page = s.page, thread = s.thread, list = s.list;
      for (const m of messages) {
        if (page && inPage(m, page.conversation)) {
          const at = page.messages.findIndex(x => x.id === m.id);
          if (at >= 0) page = { ...page, messages: page.messages.map(x => (x.id === m.id ? m : x)) };
          else if (!page.after && (!page.before || m.id > (page.messages.find(x => x.id > 0)?.id ?? 0))) page = { ...page, messages: [...page.messages, m].sort(byId) };
        } else if (page && m.conversation === page.conversation && m.thread !== null) {
          // A root's summary moved: its replies are counted by the root's row.
          page = { ...page, messages: page.messages.map(x => (x.id === m.id ? m : x)) };
        }
        if (thread && m.id === thread.root.id) thread = { ...thread, root: m };
        else if (thread && m.thread === thread.root.id) {
          const at = thread.replies.findIndex(x => x.id === m.id);
          thread = { ...thread, replies: at >= 0 ? thread.replies.map(x => (x.id === m.id ? m : x)) : [...thread.replies, m].sort(byId) };
        }
        if (list) list = { ...list, messages: list.messages.map(x => (x.id === m.id ? m : x)) };
      }
      return { page, thread, list };
    });
  };
  const dropMessage = (id: number) => set(s => ({
    page: s.page ? { ...s.page, messages: s.page.messages.filter(m => m.id !== id) } : null,
    thread: s.thread?.root.id === id ? null : s.thread ? { ...s.thread, replies: s.thread.replies.filter(m => m.id !== id) } : null,
    pinned: s.pinned?.filter(m => m.id !== id) ?? null,
  }));
  const updateMessage = (id: number, change: (m: Shown) => Shown) => set(s => ({
    page: s.page ? { ...s.page, messages: s.page.messages.map(m => (m.id === id ? change(m) : m)) } : null,
    thread: s.thread ? { ...s.thread, root: s.thread.root.id === id ? change(s.thread.root) : s.thread.root, replies: s.thread.replies.map(m => (m.id === id ? change(m) : m)) } : null,
    list: s.list ? {
      ...s.list,
      messages: s.list.messages.map(m => (m.id === id ? change(m) as Message : m)),
      later: s.list.later.map(l => (l.message.id === id ? { ...l, message: change(l.message) as Message } : l)),
      activity: s.list.activity.map(x => (x.message.id === id ? { ...x, message: change(x.message) as Message } : x)),
      threads: s.list.threads.map(t => ({ ...t, root: t.root.id === id ? change(t.root) as Message : t.root, latest: t.latest.map(m => (m.id === id ? change(m) as Message : m)) })),
    } : null,
    search: s.search ? { ...s.search, messages: s.search.messages.map(m => (m.id === id ? change(m) as Message : m)) } : null,
    pinned: s.pinned?.map(m => (m.id === id ? change(m) as Message : m)) ?? null,
  }));
  const reactLocally = (id: number, emoji: string, member: string, on: boolean) => updateMessage(id, m => {
    const has = m.reactions.find(r => r.emoji === emoji);
    if (on && has?.members.includes(member)) return m;
    if (!on && !has?.members.includes(member)) return m;
    const reactions = on
      ? has ? m.reactions.map(r => (r.emoji === emoji ? { ...r, members: [...r.members, member] } : r)) : [...m.reactions, { emoji, members: [member] }]
      : m.reactions.map(r => (r.emoji === emoji ? { ...r, members: r.members.filter(x => x !== member) } : r)).filter(r => r.members.length);
    return { ...m, reactions };
  });

  const updateConversation = (id: number, change: (c: Conversation) => Conversation) => set(s => ({
    conversations: s.conversations.map(c => (c.id === id ? change(c) : c)),
    viewing: s.viewing?.id === id ? change(s.viewing) : s.viewing,
  }));

  const refreshSidebar = async () => {
    try {
      const sidebar = await get<Sidebar>("/sidebar");
      set(s => {
        const fresh = s.viewing ? sidebar.conversations.find(c => c.id === s.viewing!.id) : undefined;
        // The sidebar lists no topic: the one shown keeps it.
        const viewing = s.viewing ? fresh ? { ...fresh, topic: s.viewing.topic } : { ...s.viewing, joined: false } : null;
        const lost = s.viewing && s.viewing.kind !== "public" && !fresh;
        return {
          conversations: sidebar.conversations, people: { ...s.people, ...Object.fromEntries(sidebar.people.filter(p => !s.people[p.id]?.mood).map(p => [p.id, p])) },
          threadsUnread: sidebar.threadsUnread, laterCount: sidebar.laterCount, reactionsUnread: sidebar.reactionsUnread, sections: sidebar.sections,
          viewing: lost ? null : viewing, missing: s.missing || !!lost,
        };
      });
    } catch { /* the next event tries again */ }
  };

  // The live channels: one per conversation the member is in — its feeds
  // move the sidebar's counts everywhere, and the page of the one shown —,
  // and the focus, the conversation on screen, which the tool reads to
  // notify only those not watching it.
  const joined = new Map<number, { channel: Channel; off: (() => void)[] }>();
  const sync = () => {
    if (!live) return;
    const wanted = new Set(state.conversations.filter(c => c.joined && !c.archived).map(c => c.id));
    for (const [id, j] of joined) if (!wanted.has(id)) part(id, j);
    for (const id of wanted) if (!joined.has(id)) enter(id);
    const shown = state.viewing?.joined && joined.has(state.viewing.id) ? state.viewing.id : null;
    live.focus(shown === null ? null : `c:${shown}`);
  };
  const part = (id: number, j: { channel: Channel; off: (() => void)[] }) => {
    j.off.forEach(f => f());
    j.channel.leave();
    joined.delete(id);
  };
  const shownHere = (id: number) => state.viewing?.id === id;
  const enter = (id: number) => {
    const channel = live!.channel(`c:${id}`);
    const row = (p: unknown) => (p !== null && typeof p === "object" ? p as Record<string, unknown> : {});
    const num = (v: unknown) => (typeof v === "number" ? v : null);
    const reaction = (on: boolean) => (p: unknown) => {
      const r = row(p);
      if (typeof r["message_id"] !== "number" || typeof r["emoji"] !== "string" || typeof r["member_id"] !== "string") return;
      if (on && r["member_id"] !== state.me.id) laterSidebar();
      if (!shownHere(id) && state.thread?.root.conversation !== id) return;
      ensurePeople([r["member_id"]]);
      reactLocally(r["message_id"], r["emoji"], r["member_id"], on);
    };
    const off = [
      // A message written: the counts of the sidebar, and the page if shown.
      channel.on("messages.insert", p => {
        const r = row(p), m = num(r["id"]);
        if (m === null) return;
        if (r["kind"] === "message") counted(id, m, r);
        if (shownHere(id) || state.thread?.root.conversation === id) queueFetch(m);
      }),
      channel.on("messages.update", p => { const m = num(row(p)["id"]); if (m !== null && (shownHere(id) || state.thread?.root.conversation === id)) queueFetch(m); }),
      channel.on("messages.delete", p => {
        const m = num(row(p)["id"]);
        if (m === null) return;
        dropMessage(m);
        laterSidebar();
      }),
      channel.on("reactions.insert", reaction(true)),
      channel.on("reactions.delete", reaction(false)),
      // Members' own messages are only ever typing.
      channel.peers.on("typing", (p, from) => {
        if (from === state.me.id) return;
        const thread = num(row(p)["t"]);
        set(s => ({ typing: [...s.typing.filter(t => !(t.member === from && t.conversation === id)), { conversation: id, thread, member: from, until: Date.now() + typingFor }] }));
        ensurePeople([from]);
      }),
      channel.onJoined(({ replayed }) => {
        if (replayed) return;
        laterSidebar();
        if (shownHere(id)) void catchUp(id);
      }),
      channel.onResync(() => {
        laterSidebar();
        if (shownHere(id)) void catchUp(id);
      }),
      // Taken out (or not let in): the sidebar says what the member still
      // has; a join refused for a while is tried again later.
      channel.onKicked(() => { part(id, joined.get(id)!); void refreshSidebar(); }),
      channel.onRefused(code => {
        part(id, joined.get(id)!);
        if (code === "forbidden") void refreshSidebar();
        else setTimeout(sync, 5000);
      }),
    ];
    joined.set(id, { channel, off });
  };
  // counted moves a conversation's counts for a message written there.
  const counted = (id: number, m: number, r: Record<string, unknown>) => {
    const mine = r["author"] === state.me.id;
    const top = r["thread_id"] === null || r["also_channel"] === true;
    const mentions = Array.isArray(r["mentions"]) ? r["mentions"] as unknown[] : [];
    const conversation = state.conversations.find(c => c.id === id);
    const named = !mine && (mentions.includes(state.me.id) || (r["mention_all"] === true && !conversation?.muted));
    updateConversation(id, c => {
      if (!top) return named ? { ...c, mentions: c.mentions + 1 } : c;
      const at = typeof r["created_at"] === "string" ? r["created_at"] : new Date().toISOString();
      const latest = { lastMessageId: Math.max(c.lastMessageId, m), lastMessageAt: at };
      if (mine) return { ...c, ...latest, lastRead: Math.max(c.lastRead, m), unread: 0, mentions: 0 };
      if (m <= c.lastRead) return { ...c, ...latest };
      return { ...c, ...latest, unread: Math.min(c.unread + 1, 100), mentions: c.mentions + (named ? 1 : 0) };
    });
    if (state.list?.view === "activity" && named) void loadList("activity", state.list.tab);
  };

  // catchUp sets right what live events may have missed (they come at
  // most once): the latest page again, or the messages shown, and the open
  // thread.
  let catchUpAfterLoad = false;
  const catchUp = async (id: number) => {
    const page = state.page;
    if (!page || page.conversation !== id) return;
    if (page.loading) { catchUpAfterLoad = true; return; }
    if (!page.after) {
      const newest = [...page.messages].reverse().find(m => m.id > 0)?.id;
      if (newest === undefined) await reloadPage(id);
      else {
        try {
          const newer = await get<{ messages: Message[]; after: boolean }>(`/conversations/${id}/messages?after=${newest}`);
          if (newer.after) await reloadPage(id);
          else {
            await known(peopleOf(newer.messages));
            merge(newer.messages);
            const shown = page.messages.filter(m => m.id > 0).map(m => m.id).slice(-200);
            if (shown.length) merge(await get<Message[]>(`/messages?ids=${shown.join(",")}`));
          }
        } catch { /* the next join tries again */ }
      }
    } else {
      const shown = page.messages.filter(m => m.id > 0).map(m => m.id);
      try { if (shown.length) merge(await get<Message[]>(`/messages?ids=${shown.slice(-200).join(",")}`)); } catch { /* the next join tries again */ }
    }
    if (state.thread) void reloadThread(state.thread.root.id);
  };

  const reloadPage = async (id: number, at: { around?: number } = {}) => {
    try {
      const page = await get<{ messages: Message[]; before: boolean; after: boolean }>(`/conversations/${id}/messages${at.around ? `?around=${at.around}` : ""}`);
      await known(peopleOf(page.messages));
      set(s => {
        if (s.viewing?.id !== id) return {};
        // What is being sent, or failed, stays where it was.
        const pending = s.page?.conversation === id ? s.page.messages.filter(m => m.pending) : [];
        return { page: { conversation: id, ...page, messages: [...page.messages, ...pending], loading: false, newLine: s.page?.conversation === id ? s.page.newLine : null, focus: at.around ?? (s.page?.conversation === id ? s.page.focus : null) } };
      });
      if (catchUpAfterLoad) {
        catchUpAfterLoad = false;
        void catchUp(id);
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) set({ missing: true, page: null });
      else fail(error);
    }
  };

  const reloadThread = async (root: number) => {
    try {
      const thread = await get<Thread>(`/threads/${root}`);
      await known(peopleOf([thread.root, ...thread.replies]));
      set(s => (s.route.view === "conversation" && s.route.thread === root ? { thread: { ...thread, replies: [...thread.replies, ...(s.thread?.root.id === root ? s.thread.replies.filter(m => m.pending) : [])], loading: false } } : {}));
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) set({ thread: null });
      else fail(error);
    }
  };

  // Direct events: the member's own.
  const direct = (event: string, payload: unknown) => {
    if (event === "thread") {
      const t = payload as ThreadEvent;
      if (t.a !== state.me.id) laterSidebar();
      if (state.list?.view === "threads") void loadList("threads", "");
    } else if (event === "read") {
      const r = payload as ReadEvent;
      if (r.t !== null) return void refreshSidebar();
      const c = state.conversations.find(x => x.id === r.c);
      if (c && r.m >= c.lastMessageId) updateConversation(r.c, x => ({ ...x, lastRead: r.m, unread: 0, mentions: 0 }));
      else void refreshSidebar();
    } else if (event === "conversations") void refreshSidebar();
  };

  const visible = () => typeof document !== "undefined" && document.visibilityState === "visible";
  // laterSidebar asks the sidebar again once things settle: the views'
  // counts are the tool's to say.
  let sidebarTimer: ReturnType<typeof setTimeout> | undefined;
  const laterSidebar = () => {
    clearTimeout(sidebarTimer);
    sidebarTimer = setTimeout(() => void refreshSidebar(), 400);
  };

  // Presence: away when the page is hidden or the member set it by hand;
  // the version of their status, for others to ask again when it moves.
  const myMood = (): Mood | undefined => state.people[state.me.id]?.mood;
  const track = () => everyone?.presence.track({ away: !visible() || myMood()?.away === true, s: myMood()?.updatedAt ?? "" });

  // start connects the page once it runs in a browser.
  const start = (words: Record<string, string>) => {
    failWords = words;
    live = connect();
    everyone = live.channel("everyone");
    track();
    document.addEventListener("visibilitychange", () => {
      track();
      if (visible()) void maybeRead();
    });
    everyone.presence.on(list => {
      set({ away: Object.fromEntries(list.map(p => [p.id, p.state["away"] === true])) });
      // Someone's status moved: their mood is asked again.
      const moved = list.filter(p => p.id !== state.me.id && typeof p.state["s"] === "string" && p.state["s"] !== (state.people[p.id]?.mood?.updatedAt ?? "")).map(p => p.id);
      if (moved.length) void known(moved, true);
    });
    let lost = false;
    live.on("status", connected => {
      set({ connection: connected ? "online" : "offline" });
      if (connected && lost) void refreshSidebar();
      lost = !connected;
    });
    live.on("closed", reason => set({ connection: reason }));
    live.on("direct", direct);
    sync();
    window.addEventListener("popstate", () => {
      const route = routeOf(location.pathname, new URLSearchParams(location.search));
      if (route) void go(route, { history: false });
    });
    setInterval(() => {
      const now = Date.now();
      if (state.typing.some(t => t.until <= now)) set(s => ({ typing: s.typing.filter(t => t.until > now) }));
    }, 1000);
    // The day changes, statuses expire: "Today" and the moods follow.
    setInterval(() => set({ now: new Date().toISOString() }), 60_000);
    ensurePeople([...peopleOf(state.page?.messages ?? []), ...(state.thread ? peopleOf([state.thread.root, ...state.thread.replies]) : [])]);
    // The member's own mood is wanted for presence.
    if (!myMood()) void known([state.me.id], true).then(track);
    const r = state.route;
    if (r.view === "search" && state.search?.q) void search(state.search.q);
    if (r.view === "threads" || r.view === "activity" || r.view === "later" || r.view === "drafts") void loadList(r.view, defaultTab[r.view]);
    if (r.view === "browse") void loadBrowse();
    if (r.view === "people") void loadDirectory("");
    if (state.viewing && state.viewing.topic === undefined) void get<Conversation>(`/conversations/${state.viewing.id}`).then(c => updateConversation(c.id, x => ({ ...x, topic: c.topic ?? null })), () => undefined);
  };

  // go opens a route: the conversation, thread, list or search it names.
  const go = async (route: Route, options: { history?: boolean; replace?: boolean } = {}) => {
    const before = state.route;
    if (options.history !== false && typeof history !== "undefined") {
      if (options.replace) history.replaceState(null, "", pathOf(route));
      else history.pushState(null, "", pathOf(route));
    }
    const pane = route.view === "conversation" && route.thread ? "thread" : "main";
    if (route.view !== "conversation" || route.id !== heldUnread) heldUnread = null;
    set({ route, pane, dialog: null, editing: null });
    if (route.view === "conversation") {
      const sameConversation = before.view === "conversation" && before.id === route.id && state.page?.conversation === route.id && !state.missing;
      if (!sameConversation) {
        const listed = state.conversations.find(c => c.id === route.id) ?? null;
        const keepPanel = state.panel?.kind === "details" ? state.panel : null;
        set({ viewing: listed, page: listed ? { conversation: route.id, messages: [], before: false, after: false, loading: true, newLine: newLineOf(listed), focus: route.message } : null, missing: false, details: null, pinned: null, files: null, thread: null, panel: route.thread ? null : keepPanel });
        try {
          // The conversation as it is now (its topic), and its page.
          const asked = get<Conversation>(`/conversations/${route.id}`);
          if (!listed) set({ viewing: await asked, page: { conversation: route.id, messages: [], before: false, after: false, loading: true, newLine: null, focus: route.message } });
          await reloadPage(route.id, route.message ? { around: route.message } : {});
          const viewing = await asked;
          set(s => (s.viewing?.id === route.id ? { viewing: { ...s.viewing, topic: viewing.topic ?? null } } : {}));
          if (state.page) set(s => ({ page: s.page ? { ...s.page, newLine: s.viewing ? newLineOf(s.viewing) : null } : null }));
          if (state.panel?.kind === "details") void loadDetails(route.id);
        } catch (error) {
          if (error instanceof ApiError && error.status === 404) set({ missing: true, viewing: null, page: null });
          else fail(error);
        }
      } else if (route.message) {
        if (!state.page?.messages.some(m => m.id === route.message)) await reloadPage(route.id, { around: route.message });
        else set(s => ({ page: s.page ? { ...s.page, focus: route.message } : null }));
      }
      if (route.thread && state.thread?.root.id !== route.thread) {
        set({ thread: null, panel: null });
        await reloadThread(route.thread);
      } else if (!route.thread) set({ thread: null });
    } else {
      set({ viewing: null, page: null, thread: null, missing: false, panel: null });
      if (route.view === "search") {
        if (route.q) void search(route.q);
        else set({ search: { q: "", messages: [], cursor: null, through: null, loading: false, done: false, error: null } });
      } else if (route.view === "browse") void loadBrowse();
      else if (route.view === "people") void loadDirectory("");
      else void loadList(route.view, state.list?.view === route.view ? state.list.tab : defaultTab[route.view]);
    }
  };

  const loadList = async (view: ListView, tab: string, more = false) => {
    const current = state.list?.view === view && state.list.tab === tab ? state.list : null;
    set({ list: { ...(current ?? emptyList(view, tab)), loading: true } });
    const keep = (change: Partial<ListState>) => set(s => (s.list?.view === view && s.list.tab === tab ? { list: { ...s.list, ...change, loading: false } } : {}));
    try {
      if (view === "threads") {
        const cursor = more ? current?.threads.at(-1)?.root.id : undefined;
        const threads = await get<ThreadSummary[]>(`/threads${cursor ? `?before=${cursor}` : ""}`);
        await known(peopleOf(threads.flatMap(t => [t.root, ...t.latest])));
        keep({ threads: more ? [...(current?.threads ?? []), ...threads] : threads, more: threads.length === 20 });
      } else if (view === "activity") {
        const cursor = more ? current?.activity.at(-1)?.at : undefined;
        const items = await get<ActivityItem[]>(`/activity${cursor ? `?before=${encodeURIComponent(cursor)}` : ""}`);
        await known([...peopleOf(items.map(i => i.message)), ...items.flatMap(i => (i.kind === "reaction" ? [i.member] : []))]);
        keep({ activity: more ? [...(current?.activity ?? []), ...items] : items, more: items.length === 30 });
      } else if (view === "later") {
        const offset = more ? current?.later.length ?? 0 : 0;
        const items = await get<LaterItem[]>(`/later?${tab === "done" ? "done&" : ""}offset=${offset}`);
        await known(peopleOf(items.map(i => i.message)));
        keep({ later: more ? [...(current?.later ?? []), ...items] : items, more: items.length === 30 });
      } else if (tab === "sent") {
        const last = more ? current?.messages.at(-1) : undefined;
        const messages = await get<Message[]>(`/sent${last ? `?before=${last.id}` : ""}`);
        await known(peopleOf(messages));
        keep({ messages: more ? [...(current?.messages ?? []), ...messages] : messages, more: messages.length === 30 });
      } else {
        const drafts = await get<{ conversation: number; thread: number | null; text: string }[]>("/drafts");
        set({ drafts: Object.fromEntries(drafts.map(d => [draftKey(d.conversation, d.thread), d.text])) });
        keep({ more: false });
      }
    } catch (error) {
      set(s => ({ list: s.list ? { ...s.list, loading: false } : null }));
      fail(error);
    }
  };

  const loadBrowse = async () => {
    try {
      const list = await get<Conversation[]>("/conversations");
      set({ browse: list });
    } catch (error) { fail(error); }
  };

  let directorySeq = 0;
  const loadDirectory = async (q: string, more = false) => {
    const seq = ++directorySeq;
    const current = more ? state.directory : null;
    set({ directory: { q, people: current?.people ?? (state.directory?.q === q ? state.directory.people : []), next: current?.next ?? null, loading: true } });
    try {
      const page = await get<{ people: Person[]; next: string | null }>(`/directory?q=${encodeURIComponent(q)}${current?.next ? `&after=${encodeURIComponent(current.next)}` : ""}`);
      if (seq !== directorySeq) return;
      set(s => ({ people: { ...s.people, ...Object.fromEntries(page.people.map(p => [p.id, p])) }, directory: { q, people: [...(current?.people ?? []), ...page.people], next: page.next, loading: false } }));
    } catch (error) {
      set(s => ({ directory: s.directory ? { ...s.directory, loading: false } : null }));
      fail(error);
    }
  };

  const search = async (q: string, more = false) => {
    const prior = more ? state.search : null;
    set({ search: { q, messages: prior?.messages ?? [], cursor: prior?.cursor ?? null, through: prior?.through ?? null, loading: true, done: false, error: null } });
    try {
      const result = await get<SearchResult>(`/search?q=${encodeURIComponent(q)}${prior?.cursor ? `&cursor=${prior.cursor}` : ""}`);
      await known(peopleOf(result.messages));
      set(s => (s.search?.q === q ? { search: { q, messages: [...(prior?.messages ?? []), ...result.messages], cursor: result.cursor, through: result.through, loading: false, done: result.cursor === null, error: null } } : {}));
    } catch (error) {
      set(s => ({ search: s.search ? { ...s.search, loading: false, error: error instanceof ApiError ? error.code : "failed" } : null }));
    }
  };

  const loadDetails = async (id: number) => {
    try {
      const [details, pinned] = await Promise.all([get<Details>(`/conversations/${id}/details`), get<Message[]>(`/conversations/${id}/pinned`)]);
      await known([...details.members, ...peopleOf(pinned)]);
      set(s => (s.viewing?.id === id ? { details, pinned, viewing: { ...s.viewing, topic: details.topic } } : {}));
    } catch (error) {
      fail(error);
    }
  };
  const loadFiles = async (id: number) => {
    try {
      const files = await get<SharedFile[]>(`/conversations/${id}/files`);
      await known(files.map(f => f.author));
      set(s => (s.viewing?.id === id ? { files } : {}));
    } catch (error) { fail(error); }
  };

  // maybeRead marks what the member sees as read: the conversation once its
  // latest message is on screen, the open thread.
  let atBottom = true;
  const maybeRead = async () => {
    if (!visible() || reading) return;
    const page = state.page, viewing = state.viewing;
    if (page && viewing?.joined && !page.after && atBottom && heldUnread !== viewing.id) {
      const last = [...page.messages].reverse().find(m => m.id > 0);
      if (last && (last.id > viewing.lastRead || viewing.unread > 0 || viewing.mentions > 0)) {
        reading = true;
        updateConversation(viewing.id, c => ({ ...c, lastRead: Math.max(last.id, c.lastRead), unread: 0, mentions: 0 }));
        try { await put(`/conversations/${viewing.id}/read`, { message: last.id }); } catch { /* read again later */ }
        reading = false;
      }
    }
    const thread = state.thread;
    if (thread && (state.pane === "thread" || isWide())) {
      const last = thread.replies.filter(m => m.id > 0).at(-1);
      if (last && last.id > thread.lastRead && thread.following) {
        set(s => ({ thread: s.thread ? { ...s.thread, lastRead: last.id } : null }));
        try { await put(`/threads/${thread.root.id}/read`, { message: last.id }); } catch { /* read again later */ }
        laterSidebar();
      }
    }
  };

  // Links to messages in messages: asked for in one call per frame.
  let unfurling = new Set<number>(), unfurlTimer: ReturnType<typeof setTimeout> | undefined;
  const unfurl = (id: number) => {
    if (id in state.unfurls || unfurling.has(id)) return;
    unfurling.add(id);
    unfurlTimer ??= setTimeout(async () => {
      const ids = [...unfurling];
      unfurling = new Set();
      unfurlTimer = undefined;
      try {
        const found = await get<Message[]>(`/messages?ids=${ids.join(",")}`);
        await known(peopleOf(found));
        set(s => ({ unfurls: { ...s.unfurls, ...Object.fromEntries(ids.map(id => [id, found.find(m => m.id === id) ?? null])) } }));
      } catch { /* shown as links */ }
    }, 30);
  };

  const removeFromLists = (id: number) => set(s => ({ list: s.list ? { ...s.list, later: s.list.later.filter(l => l.message.id !== id) } : null }));

  const actions = {
    start, go, merge, refreshSidebar, loadList, search, loadDetails, loadFiles, loadBrowse, loadDirectory, ensurePeople, toast, fail, unfurl,
    setAtBottom(value: boolean) {
      atBottom = value;
      if (value) void maybeRead();
    },
    maybeRead,
    // markRead marks the conversation shown read, as the member asks (Esc).
    async markRead(id?: number) {
      const c = id === undefined ? state.viewing : state.conversations.find(x => x.id === id);
      if (!c?.joined || !c.lastMessageId) return;
      if (c.id === state.viewing?.id) heldUnread = null;
      updateConversation(c.id, x => ({ ...x, lastRead: x.lastMessageId, unread: 0, mentions: 0 }));
      if (c.id === state.viewing?.id) set(s => ({ page: s.page ? { ...s.page, newLine: null } : null }));
      try { await put(`/conversations/${c.id}/read`, { message: c.lastMessageId }); } catch { /* read again later */ }
    },
    // readAll marks every conversation read (Shift-Esc).
    async readAll() {
      heldUnread = null;
      set(s => ({ conversations: s.conversations.map(c => ({ ...c, lastRead: c.lastMessageId, unread: 0, mentions: 0 })), page: s.page ? { ...s.page, newLine: null } : null }));
      try { await put("/read", {}); } catch (error) { fail(error); }
      laterSidebar();
    },
    setPane(pane: ViewState["pane"]) { set({ pane }); },
    openDialog(dialog: Dialog | null) { set({ dialog }); },
    setEditing(id: number | null) { set({ editing: id }); },
    // The right panel: a conversation's details (a tab of them), a profile.
    openPanel(panel: Panel | null) {
      set(s => ({ panel, pane: panel ? "panel" : s.pane === "panel" ? "main" : s.pane, thread: panel ? null : s.thread }));
      if (panel && state.route.view === "conversation" && state.route.thread) {
        const r = state.route;
        if (typeof history !== "undefined") history.replaceState(null, "", pathOf({ ...r, thread: null }));
        set({ route: { ...r, thread: null } });
      }
      if (panel?.kind === "details" && state.viewing) {
        if (!state.details || state.details.id !== state.viewing.id) void loadDetails(state.viewing.id);
        if (panel.tab === "files") void loadFiles(state.viewing.id);
      }
      if (panel?.kind === "profile") void known([panel.id], true);
    },
    async loadOlder() {
      const page = state.page;
      if (!page || page.loading || !page.before) return;
      const oldest = page.messages.find(m => m.id > 0);
      if (!oldest) return;
      set({ page: { ...page, loading: true } });
      try {
        const older = await get<{ messages: Message[]; before: boolean }>(`/conversations/${page.conversation}/messages?before=${oldest.id}`);
        await known(peopleOf(older.messages));
        set(s => (s.page?.conversation === page.conversation ? { page: { ...s.page, messages: [...older.messages, ...s.page.messages], before: older.before, loading: false } } : {}));
      } catch (error) {
        set(s => ({ page: s.page ? { ...s.page, loading: false } : null }));
        fail(error);
      }
    },
    async loadNewer() {
      const page = state.page;
      if (!page || page.loading || !page.after) return;
      const newest = [...page.messages].reverse().find(m => m.id > 0);
      if (!newest) return;
      set({ page: { ...page, loading: true } });
      try {
        const newer = await get<{ messages: Message[]; after: boolean }>(`/conversations/${page.conversation}/messages?after=${newest.id}`);
        await known(peopleOf(newer.messages));
        set(s => (s.page?.conversation === page.conversation ? { page: { ...s.page, messages: [...s.page.messages, ...newer.messages], after: newer.after, loading: false } } : {}));
      } catch (error) {
        set(s => ({ page: s.page ? { ...s.page, loading: false } : null }));
        fail(error);
      }
    },
    async loadOlderReplies() {
      const thread = state.thread;
      if (!thread || thread.loading || !thread.more) return;
      const oldest = thread.replies.find(m => m.id > 0);
      if (!oldest) return;
      set({ thread: { ...thread, loading: true } });
      try {
        const older = await get<Thread>(`/threads/${thread.root.id}?before=${oldest.id}`);
        await known(peopleOf(older.replies));
        set(s => (s.thread?.root.id === thread.root.id ? { thread: { ...s.thread, replies: [...older.replies, ...s.thread.replies], more: older.more, loading: false } } : {}));
      } catch (error) {
        set(s => ({ thread: s.thread ? { ...s.thread, loading: false } : null }));
        fail(error);
      }
    },
    async jumpToLatest() {
      if (state.viewing) {
        set(s => ({ page: s.page ? { ...s.page, focus: null } : null }));
        await reloadPage(state.viewing.id);
      }
    },

    // send: the message shows at once, then as the tool kept it.
    async send(conversation: number, thread: number | null, text: string, files: Outgoing[], alsoChannel = false) {
      const key = `p${Date.now()}${Math.random()}`;
      const draft: Shown = {
        id: -Date.now(), conversation, thread, author: state.me.id, kind: "message", text, meta: null, mentions: [], mentionAll: false,
        createdAt: new Date().toISOString(), editedAt: null, deleted: false, pinned: false, replyCount: 0, lastReplyAt: null, repliers: [],
        reactions: [], files: files.map(f => f.info), saved: false, alsoChannel, root: null, groups: [], pending: "sending", key, outgoing: files,
      };
      const place = (m: Shown | null) => set(s => {
        const swap = (list: Shown[]) => {
          const without = list.filter(x => x.key !== key);
          return m && !without.some(x => x.id === m.id) ? [...without, m].sort(byId) : without;
        };
        return {
          page: s.page && (thread === null || alsoChannel) && s.page.conversation === conversation ? { ...s.page, messages: swap(s.page.messages) } : s.page,
          thread: s.thread && thread === s.thread.root.id ? { ...s.thread, replies: swap(s.thread.replies) } : s.thread,
        };
      });
      place(draft);
      // Sent: the draft goes, and a draft about to be kept is not.
      clearTimeout(draftTimers.get(draftKey(conversation, thread)));
      draftTimers.delete(draftKey(conversation, thread));
      if (thread === null && heldUnread === conversation) heldUnread = null;
      set(s => ({ drafts: Object.fromEntries(Object.entries(s.drafts).filter(([k]) => k !== draftKey(conversation, thread))) }));
      try {
        await draftRequests.get(draftKey(conversation, thread));
        const sent = await post<Message>(`/conversations/${conversation}/messages`, { text, thread, alsoChannel, files: files.map(f => ({ object: f.object, name: f.name })) });
        place(sent);
        // Writing in a thread follows it.
        if (thread !== null) set(st => ({ thread: st.thread?.root.id === thread ? { ...st.thread, following: true, lastRead: Math.max(st.thread.lastRead, sent.id) } : st.thread }));
        if (thread === null || alsoChannel) updateConversation(conversation, c => ({ ...c, lastRead: sent.id, lastMessageId: sent.id, lastMessageAt: sent.createdAt, unread: 0, mentions: 0 }));
        return true;
      } catch (error) {
        place({ ...draft, pending: "failed" });
        if (error instanceof ApiError && error.code === "locked") set({ locked: true });
        return false;
      }
    },
    async retry(m: Shown) {
      set(s => ({
        page: s.page ? { ...s.page, messages: s.page.messages.filter(x => x.key !== m.key) } : null,
        thread: s.thread ? { ...s.thread, replies: s.thread.replies.filter(x => x.key !== m.key) } : null,
      }));
      await actions.send(m.conversation, m.thread, m.text ?? "", m.outgoing ?? [], m.alsoChannel);
    },
    discard(m: Shown) {
      set(s => ({
        page: s.page ? { ...s.page, messages: s.page.messages.filter(x => x.key !== m.key) } : null,
        thread: s.thread ? { ...s.thread, replies: s.thread.replies.filter(x => x.key !== m.key) } : null,
      }));
    },
    async edit(id: number, text: string) {
      try {
        merge([await patch<Message>(`/messages/${id}`, { text })]);
        set({ editing: null });
      } catch (error) { fail(error); }
    },
    async remove(id: number) {
      try {
        await del(`/messages/${id}`);
        const shown = state.page?.messages.find(m => m.id === id) ?? state.thread?.replies.find(m => m.id === id) ?? (state.thread?.root.id === id ? state.thread.root : undefined);
        if (shown && shown.thread === null && shown.replyCount > 0) updateMessage(id, m => ({ ...m, deleted: true, text: "", files: [], reactions: [] }));
        else dropMessage(id);
      } catch (error) { fail(error); }
    },
    async react(id: number, emoji: string, on: boolean) {
      reactLocally(id, emoji, state.me.id, on);
      if (on) rememberEmoji(emoji);
      try { await put(`/messages/${id}/reactions`, { emoji, on }); } catch (error) {
        reactLocally(id, emoji, state.me.id, !on);
        fail(error);
      }
    },
    async pin(id: number, on: boolean) {
      updateMessage(id, m => ({ ...m, pinned: on }));
      try {
        await put(`/messages/${id}/pin`, { on });
        if (state.panel?.kind === "details" && state.viewing) void loadDetails(state.viewing.id);
      } catch (error) {
        updateMessage(id, m => ({ ...m, pinned: !on }));
        fail(error);
      }
    },
    // later saves a message for later, sets its reminder, completes it.
    async later(id: number, change: { on: boolean; remindAt?: string | null; done?: boolean }) {
      updateMessage(id, m => ({ ...m, saved: change.on }));
      if (!change.on || change.done !== undefined) removeFromLists(id);
      try {
        await put(`/messages/${id}/saved`, change);
        laterSidebar();
        if (state.list?.view === "later" && change.on && change.done === undefined) void loadList("later", state.list.tab);
      } catch (error) {
        updateMessage(id, m => ({ ...m, saved: !change.on }));
        fail(error);
      }
    },
    async markUnread(id: number, inThread = false) {
      try {
        const r = await post<{ conversation: number; thread: number | null; lastRead: number }>(`/messages/${id}/unread${inThread ? "?thread" : ""}`);
        if (r.thread === null) {
          set(s => ({ page: s.page?.conversation === r.conversation ? { ...s.page, newLine: r.lastRead } : s.page }));
          heldUnread = r.conversation;
        }
        await refreshSidebar();
      } catch (error) { fail(error); }
    },
    async follow(root: number, on: boolean) {
      set(s => ({ thread: s.thread?.root.id === root ? { ...s.thread, following: on } : s.thread }));
      try { await put(`/threads/${root}/follow`, { on }); } catch (error) { fail(error); }
    },
    async seeActivity() {
      if (!state.reactionsUnread) return;
      set({ reactionsUnread: 0, activitySeen: new Date().toISOString() });
      try { await put("/activity/seen", {}); } catch { /* seen again later */ }
    },

    // The composer.
    keepDraft(conversation: number, thread: number | null, text: string) {
      const key = draftKey(conversation, thread);
      set(s => ({ drafts: text.trim() ? { ...s.drafts, [key]: text } : Object.fromEntries(Object.entries(s.drafts).filter(([k]) => k !== key)) }));
      clearTimeout(draftTimers.get(key));
      draftTimers.set(key, setTimeout(() => {
        draftTimers.delete(key);
        const kept = put("/drafts", { conversation, thread, text }).catch(() => { /* kept on the page; the next keystroke tries again */ });
        draftRequests.set(key, kept);
        void kept.finally(() => { if (draftRequests.get(key) === kept) draftRequests.delete(key); });
      }, 800));
    },
    typing(conversation: number, thread: number | null) {
      const j = joined.get(conversation);
      if (!j || Date.now() - lastTyping < typingEvery) return;
      lastTyping = Date.now();
      j.channel.peers.send("typing", { t: thread });
    },
    stopTyping() { lastTyping = 0; },

    // Conversations.
    async create(input: { kind: "public" | "private"; name: string; about?: string; members: string[]; groups: string[] }, section?: number) {
      const made = await post<Conversation>("/conversations", input);
      set(s => ({ conversations: [...s.conversations.filter(c => c.id !== made.id), made] }));
      if (section) await actions.settings(made.id, { section });
      await go({ view: "conversation", id: made.id, thread: null, message: null });
    },
    async direct(members: string[]) {
      const made = await post<Conversation>("/direct", { members });
      set(s => ({ conversations: [...s.conversations.filter(c => c.id !== made.id), made] }));
      ensurePeople(made.people);
      await go({ view: "conversation", id: made.id, thread: null, message: null });
      return made;
    },
    async join(id: number) {
      try {
        const now = await post<Conversation>(`/conversations/${id}/join`);
        set(s => ({ conversations: [...s.conversations.filter(c => c.id !== id), now], viewing: s.viewing?.id === id ? { ...now, topic: s.viewing.topic } : s.viewing, browse: s.browse?.map(c => (c.id === id ? { ...c, joined: true } : c)) ?? null }));
      } catch (error) { fail(error); }
    },
    async leave(id: number) {
      try {
        await post(`/conversations/${id}/leave`);
      } catch (error) { return fail(error); }
      set(s => ({ conversations: s.conversations.filter(c => c.id !== id), panel: null, browse: s.browse?.map(c => (c.id === id ? { ...c, joined: false } : c)) ?? null }));
      if (state.viewing?.id === id) {
        const next = state.conversations.find(c => c.isDefault) ?? state.conversations[0];
        await go(next ? { view: "conversation", id: next.id, thread: null, message: null } : { view: "browse" });
      }
    },
    async add(id: number, members: string[], groups: string[]) {
      await post(`/conversations/${id}/members`, { members, groups });
      void loadDetails(id);
    },
    async removeMember(id: number, member: string) {
      try {
        await del(`/conversations/${id}/members/${member}`);
        void loadDetails(id);
      } catch (error) { fail(error); }
    },
    async removeGroup(id: number, group: string) {
      try {
        await del(`/conversations/${id}/groups/${group}`);
        void loadDetails(id);
      } catch (error) { fail(error); }
    },
    async update(id: number, change: { name?: string; about?: string; topic?: string; archived?: boolean; confidential?: boolean }) {
      // A switch moves at once; the answer sets it right.
      if (change.confidential !== undefined) updateConversation(id, c => ({ ...c, confidential: change.confidential! }));
      if (change.topic !== undefined) updateConversation(id, c => ({ ...c, topic: change.topic || null }));
      const updated = await patch<Conversation>(`/conversations/${id}`, change);
      updateConversation(id, () => updated);
      if (change.archived) set(s => ({ conversations: s.conversations.filter(c => c.id !== id), viewing: s.viewing?.id === id ? updated : s.viewing }));
      if (change.archived === false) set(s => ({ conversations: [...s.conversations.filter(c => c.id !== id), updated] }));
      if (state.panel?.kind === "details") void loadDetails(id);
    },
    async settings(id: number, change: { notify?: Conversation["notify"]; starred?: boolean; muted?: boolean; section?: number | null }) {
      updateConversation(id, c => ({ ...c, ...change }));
      try { await put(`/conversations/${id}/settings`, change); } catch (error) { fail(error); }
    },

    // Sections of the sidebar.
    async createSection(name: string, move?: number) {
      try {
        const made = await post<Section>("/sections", { name });
        set(s => ({ sections: [...s.sections, made] }));
        if (move) await actions.settings(move, { section: made.id });
      } catch (error) { fail(error); }
    },
    async renameSection(id: number, name: string) {
      set(s => ({ sections: s.sections.map(x => (x.id === id ? { ...x, name } : x)) }));
      try { await patch(`/sections/${id}`, { name }); } catch (error) { fail(error); }
    },
    async deleteSection(id: number) {
      set(s => ({ sections: s.sections.filter(x => x.id !== id), conversations: s.conversations.map(c => (c.section === id ? { ...c, section: null } : c)) }));
      try { await del(`/sections/${id}`); } catch (error) { fail(error); }
    },

    // The member's status, away and paused notifications.
    async setMood(change: { emoji?: string | null; text?: string | null; until?: string | null; away?: boolean; pausedUntil?: string | null }) {
      try {
        const me = await put<Person>("/status", change);
        set(s => ({ people: { ...s.people, [me.id]: me } }));
        track();
      } catch (error) { fail(error); }
    },

    async people(q: string): Promise<Person[]> {
      const found = await get<Person[]>(`/people?q=${encodeURIComponent(q)}`);
      set(s => ({ people: { ...s.people, ...Object.fromEntries(found.filter(p => !s.people[p.id]).map(p => [p.id, p])) } }));
      return found;
    },
    async loadGroups(): Promise<Group[]> {
      if (state.groups) return state.groups;
      const groups = await get<Group[]>("/groups");
      set({ groups });
      return groups;
    },
    browseList: () => get<Conversation[]>("/conversations"),
  };

  return { get: () => state, subscribe, actions };
}

// The emoji a member reacts with most, kept on the device: the quick
// reactions and the picker's first row.
const frequentKey = "chat.emoji";
export function frequentEmoji(): string[] {
  try {
    const kept = JSON.parse(localStorage.getItem(frequentKey) ?? "[]") as unknown;
    return Array.isArray(kept) ? kept.filter((e): e is string => typeof e === "string").slice(0, 16) : [];
  } catch {
    return [];
  }
}
function rememberEmoji(emoji: string) {
  try {
    localStorage.setItem(frequentKey, JSON.stringify([emoji, ...frequentEmoji().filter(e => e !== emoji)].slice(0, 16)));
  } catch { /* not kept */ }
}
