// What the tool's API answers and the page holds: one shape on both sides.

export type Kind = "public" | "private" | "direct";
// How a member is told of a conversation: all, mentions or nothing;
// "default" follows the kind (all for direct messages, mentions for
// channels).
export type NotifySetting = "default" | "all" | "mentions" | "none";
export type Notify = Exclude<NotifySetting, "default">;

// A person as the Chest names them to the tool, now: a member who has it,
// someone it had (former, no_access, erased), or an id it never had.
export type Person = {
  id: string;
  name: string;
  photo: string | null;
  status: "member" | "former" | "no_access" | "erased" | "unknown";
  // the IANA zone they work in (members only): their local time
  timeZone?: string;
  // what Chat knows of them now: status, away set by hand, paused notices
  mood?: Mood;
};

// A member's status in Chat (expired ones are not given).
export type Mood = {
  emoji: string | null;
  // opened; null when none or not shown
  text: string | null;
  until: string | null;
  away: boolean;
  pausedUntil: string | null;
  // when it last changed: a page asks again when presence says it moved
  updatedAt: string;
};

export type Section = { id: number; name: string; position: number };

export type Me = { id: string; name: string; isAdmin: boolean; language: string; timeZone: string };

// A conversation as the sidebar shows it to one member.
export type Conversation = {
  id: number;
  kind: Kind;
  name: string | null;
  // direct: the people in it, the member included
  people: string[];
  memberCount: number;
  archived: boolean;
  joined: boolean;
  starred: boolean;
  notify: NotifySetting;
  // top-level messages after the last one read (at most 100, "99+")
  unread: number;
  mentions: number;
  lastRead: number;
  lastMessageId: number;
  lastMessageAt: string | null;
  isDefault: boolean;
  // its notices carry no preview of the message
  confidential: boolean;
  createdBy: string | null;
  createdAt: string;
  muted: boolean;
  // the member's own section it is in, if any
  section: number | null;
  // the topic, opened: given with a conversation on its own (not in lists)
  topic?: string | null;
};

// A conversation's details: its description (opened), members, groups,
// pinned messages.
export type Details = {
  id: number;
  about: string | null;
  topic: string | null;
  members: string[];
  groups: { id: string; name: string }[];
  canManage: boolean;
  memberCount: number;
};

export type FileInfo = {
  id: number;
  // the name the member gave it (opened), null when it cannot be shown
  name: string | null;
  type: string;
  size: number;
  width: number | null;
  height: number | null;
};

export type Reaction = { emoji: string; members: string[] };

export type SystemKind = "created" | "joined" | "left" | "added" | "removed" | "renamed" | "about" | "topic" | "archived" | "unarchived";

export type Message = {
  id: number;
  conversation: number;
  thread: number | null;
  author: string;
  kind: "message" | SystemKind;
  // the text (opened); null when it cannot be shown to this member, "" once deleted
  text: string | null;
  // the tool's lines: people added or removed, groups added (by name, as
  // they were called), a channel's former and new name
  meta: { members?: string[]; groups?: string[]; from?: string; to?: string } | null;
  // the members it mentions (@here as it was sent), @channel
  mentions: string[];
  mentionAll: boolean;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  pinned: boolean;
  replyCount: number;
  lastReplyAt: string | null;
  repliers: string[];
  reactions: Reaction[];
  files: FileInfo[];
  saved: boolean;
  // a reply also sent to its conversation, and its root's first words
  alsoChannel: boolean;
  root: { id: number; author: string; text: string | null } | null;
  // the groups it mentions
  groups: string[];
};

// An item of Later: a saved message, its reminder, done or not.
export type LaterItem = { message: Message; savedAt: string; remindAt: string | null; doneAt: string | null };

// An item of Activity: a message mentioning the member, or a reaction to
// one of theirs.
export type ActivityItem =
  | { kind: "mention"; at: string; message: Message }
  | { kind: "reaction"; at: string; message: Message; emoji: string; member: string };

// A file of a conversation, as its details list them.
export type SharedFile = { file: FileInfo; message: number; author: string; at: string };

// A page of a conversation's messages, oldest first; more says whether
// older (before) or newer (after) messages remain.
export type Page = { messages: Message[]; before: boolean; after: boolean };

// A thread: its root, its latest replies (more: older ones remain).
export type Thread = { root: Message; replies: Message[]; more: boolean; following: boolean; lastRead: number };

// A followed thread, as the Threads view lists it.
export type ThreadSummary = { root: Message; unread: number; latest: Message[] };

export type SearchResult = {
  messages: Message[];
  // where to continue (older), null once everything was looked through
  cursor: string | null;
  // the date of the oldest message looked at, when the search stopped early
  through: string | null;
  scanned: number;
};

export type Draft = { conversation: number; thread: number | null; text: string; updatedAt: string };

// What a page is given when it is rendered: the member, the organisation,
// their conversations, the people they show, and the route's content.
export type State = {
  me: Me;
  organization: string;
  conversations: Conversation[];
  people: Person[];
  drafts: Draft[];
  // followed threads with unread replies
  threadsUnread: number;
  // Later's items in progress
  laterCount: number;
  // reactions to the member's messages since they last looked at Activity
  reactionsUnread: number;
  activitySeen: string;
  sections: Section[];
  locked: boolean;
  // when the page was rendered: what "Today" is on its first render
  now: string;
};

// Where a page is: a conversation (a thread open beside it, a message to
// show), one of the member's views, or a search.
export type Route =
  | { view: "conversation"; id: number; thread: number | null; message: number | null }
  | { view: "threads" | "activity" | "later" | "drafts" | "browse" | "people" }
  | { view: "search"; q: string };

// What the server renders a page with.
export type Initial = {
  state: State;
  route: Route;
  conversation: Conversation | null;
  page: Page | null;
  thread: Thread | null;
  missing: boolean;
  // opened at /chest: on a phone, the list of conversations comes first
  home: boolean;
};

// The direct events the tool sends a member's pages (realtime.send).
export type ReadEvent = { c: number; m: number; t: number | null };
// A reply in a thread the member follows.
export type ThreadEvent = { c: number; t: number; m: number; a: string };

// The sidebar again: after a reconnect, a change of the member's
// conversations, a read on another device.
export type Sidebar = { conversations: Conversation[]; people: Person[]; threadsUnread: number; laterCount: number; reactionsUnread: number; sections: Section[] };
