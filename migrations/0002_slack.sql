-- Chat as a real Slack (8 December 2026): replies also sent to the
-- channel, a channel's topic, group mentions, a member's own sections, mute,
-- Later with reminders, status, away and paused notifications, Activity.

-- A reply also shown in its conversation: it counts there as a message.
alter table messages add column also_channel boolean not null default false;
alter table messages add constraint also_channel_is_a_reply check (not also_channel or thread_id is not null);
create index messages_channel on messages (conversation_id, id) where thread_id is null or also_channel;
-- The groups a message mentions (their members in it are in mentions): an
-- edit may take a group out, never add one.
alter table messages add column mention_groups text[] not null default '{}';
-- The tool's line for a topic set.
alter table messages drop constraint messages_kind_check;
alter table messages add constraint messages_kind_check check (kind in ('message', 'created', 'joined', 'left', 'added', 'removed', 'renamed', 'about', 'topic', 'archived', 'unarchived'));
-- Messages written to someone else (Activity: reactions to them).
create index messages_author on messages (author, id desc);
create index reactions_message on reactions (message_id);

-- A channel's topic, one line, sealed (context topic:<id>).
alter table conversations add column topic text;

-- A member's own sections of the sidebar.
create table sections (
  id bigint generated always as identity primary key,
  member_id text not null check (member_id ~ '^mbr_[a-z2-7]{26}$'),
  name text not null check (char_length(name) between 1 and 80),
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create index sections_member on sections (member_id, position, id);

-- Mute (Slack's: grey, no notice, a mention by name still counts), and the
-- section a conversation is in for that member (none: Channels or Direct
-- messages).
alter table conversation_members add column muted boolean not null default false;
alter table conversation_members add column section_id bigint references sections on delete set null;

-- Later: a reminder at a quarter hour, sent once; completed.
alter table saved add column remind_at timestamptz;
alter table saved add column reminded_at timestamptz;
alter table saved add column done_at timestamptz;
create index saved_due on saved (remind_at) where remind_at is not null and reminded_at is null and done_at is null;

-- A member's status: an emoji (a sign, in clear) and a text (sealed,
-- context s:<member>) until a time; away set by hand; notifications paused
-- until a time. updated_at tells pages a status changed.
create table statuses (
  member_id text primary key check (member_id ~ '^mbr_[a-z2-7]{26}$'),
  emoji text check (emoji is null or char_length(emoji) between 1 and 32),
  text text,
  until timestamptz,
  away boolean not null default false,
  paused_until timestamptz,
  updated_at timestamptz not null default now()
);

-- Activity: the last time the member looked at it (reactions after it are
-- new).
alter table people add column activity_seen timestamptz not null default now();
