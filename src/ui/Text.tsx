import { useEffect, type ReactNode } from "react";
import { parse, type Block, type Inline } from "../shared/markdown.js";
import { onlyEmoji } from "../shared/markdown.js";
import { stamp } from "../shared/format.js";
import { linkedMessage, nameOf, useActions, useStore, useWords, whereOf } from "./context.js";
import { Avatar } from "./ui.js";

// A message's text: the light markdown members write, rendered as React
// elements — never HTML from a member. Mentions name people with their
// current names and open their profiles; links to Chat's own messages are
// shown below the text as those messages (Unfurls).

export function Text({ text, edited }: { text: string; edited?: string | undefined }) {
  const blocks = parse(text);
  const big = onlyEmoji(text);
  return (
    <div className={big ? "text big-emoji" : "text"}>
      {blocks.map((b, i) => <BlockView key={i} block={b} last={i === blocks.length - 1 ? edited : undefined} />)}
    </div>
  );
}

function BlockView({ block, last }: { block: Block; last: string | undefined }) {
  const tail = last ? <span className="edited"> {last}</span> : null;
  switch (block.t) {
    case "p": return <p><Inlines nodes={block.c} />{tail}</p>;
    case "pre": return <><pre><code>{block.text}</code></pre>{tail}</>;
    case "quote": return <blockquote>{block.c.map((b, i) => <BlockView key={i} block={b} last={i === block.c.length - 1 ? last : undefined} />)}</blockquote>;
    case "ul": return <><ul>{block.items.map((item, i) => <li key={i}><Inlines nodes={item} /></li>)}</ul>{tail}</>;
    case "ol": return <><ol start={block.start}>{block.items.map((item, i) => <li key={i}><Inlines nodes={item} /></li>)}</ol>{tail}</>;
  }
}

function Inlines({ nodes }: { nodes: Inline[] }) {
  return <>{nodes.map((n, i) => <InlineView key={i} node={n} />)}</>;
}

function InlineView({ node }: { node: Inline }): ReactNode {
  if (typeof node === "string") return node;
  switch (node.t) {
    case "b": return <strong><Inlines nodes={node.c} /></strong>;
    case "i": return <em><Inlines nodes={node.c} /></em>;
    case "s": return <s><Inlines nodes={node.c} /></s>;
    case "code": return <code>{node.text}</code>;
    case "br": return <br />;
    case "link": return <a href={node.href} target="_blank" rel="noopener noreferrer"><Inlines nodes={node.c} /></a>;
    case "mention": return <Mention id={node.id} />;
    case "group": return <GroupMention id={node.id} />;
    case "channel": return <ChannelLink id={node.id} />;
    case "special": return <span className="mention special">@{node.kind}</span>;
  }
}

function Mention({ id }: { id: string }) {
  const w = useWords();
  const a = useActions();
  const person = useStore(s => s.people[id]);
  const me = useStore(s => s.me.id);
  return <button type="button" className={id === me ? "mention me" : "mention"} onClick={() => a.openPanel({ kind: "profile", id })}>@{nameOf(person, w)}</button>;
}

function GroupMention({ id }: { id: string }) {
  const a = useActions();
  const name = useStore(s => s.groups?.find(g => g.id === id)?.name);
  useEffect(() => { if (name === undefined) void a.loadGroups().catch(() => undefined); }, [id]);
  return <span className="mention group">@{name ?? "…"}</span>;
}

function ChannelLink({ id }: { id: number }) {
  const a = useActions();
  const c = useStore(s => s.conversations.find(x => x.id === id));
  if (!c || c.kind === "direct") return <span className="mention channel">#…</span>;
  return <a className="mention channel" href={`/chest/c/${id}`} onClick={e => { e.preventDefault(); void a.go({ view: "conversation", id, thread: null, message: null }); }}>#{c.name}</a>;
}

// linksIn lists the links of a text, in order.
export function linksIn(text: string): string[] {
  const out: string[] = [];
  const walk = (nodes: Inline[]) => nodes.forEach(n => {
    if (typeof n === "string") return;
    if (n.t === "link") out.push(n.href);
    if ("c" in n) walk(n.c);
  });
  const visit = (blocks: Block[]) => blocks.forEach(b => {
    if (b.t === "p") walk(b.c);
    else if (b.t === "quote") visit(b.c);
    else if (b.t === "ul" || b.t === "ol") b.items.forEach(walk);
  });
  visit(parse(text));
  return out;
}

// Unfurls shows the messages a text links to, those the member may read:
// who, where, when, the first lines, a way there. Three at most.
export function Unfurls({ text, self }: { text: string; self: number }) {
  const ids = [...new Set(linksIn(text).map(linkedMessage).filter(x => x !== null && x.message !== self).map(x => x!.message))].slice(0, 3);
  if (!ids.length) return null;
  return <>{ids.map(id => <Unfurl key={id} id={id} />)}</>;
}

function Unfurl({ id }: { id: number }) {
  const w = useWords();
  const a = useActions();
  const m = useStore(s => s.unfurls[id]);
  const author = useStore(s => (m ? s.people[m.author] : undefined));
  const where = useStore(s => (m ? whereOf(s.conversations.find(c => c.id === m.conversation), s.people, s.me.id, w) : ""));
  const zone = useStore(s => s.me.timeZone);
  const now = useStore(s => s.now);
  useEffect(() => { if (m === undefined) a.unfurl(id); }, [id]);
  if (!m || m.text === null) return null;
  const open = () => void a.go({ view: "conversation", id: m.conversation, thread: m.thread, message: m.thread === null ? m.id : null });
  return (
    <div className="unfurl">
      <div className="unfurl-head">
        <Avatar person={author} size={20} />
        <span className="unfurl-author">{nameOf(author, w)}</span>
        {where ? <span className="muted">{w.linkedIn(where)}</span> : null}
        <span className="muted">· {stamp(m.createdAt, zone, w, new Date(now))}</span>
      </div>
      <div className="unfurl-body">{m.deleted ? <p className="muted">{w.deletedMessage}</p> : <Text text={m.text.length > 600 ? m.text.slice(0, 600) + "…" : m.text} />}</div>
      <button type="button" className="link-button" onClick={open}>{w.viewMessage}</button>
    </div>
  );
}

