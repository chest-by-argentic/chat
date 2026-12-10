import { useCallback } from "react";
import { pathOf } from "../shared/route.js";
import { titleOf, useActions, useStore, useWords } from "./context.js";
import { Icon, Menu, copy } from "./ui.js";
import { MessageList } from "./MessageList.js";
import { Composer } from "./Composer.js";
import { Typing } from "./Conversation.js";

// A thread beside its conversation (the whole screen on a phone): its
// root, its replies, a composer that may also send to the conversation.
export function Thread() {
  const w = useWords();
  const a = useActions();
  const thread = useStore(s => s.thread);
  const route = useStore(s => s.route);
  const where = useStore(s => {
    const c = s.thread ? (s.viewing?.id === s.thread.root.conversation ? s.viewing : s.conversations.find(x => x.id === s.thread!.root.conversation)) : null;
    return c ? (c.kind === "direct" ? titleOf(c, s.people, s.me.id, w) : `#${c.name}`) : "";
  });
  const canWrite = useStore(s => !!s.viewing?.joined && !s.viewing.archived);
  const onOlder = useCallback(() => void a.loadOlderReplies(), [a]);
  const onNewer = useCallback(() => undefined, []);
  if (route.view !== "conversation" || !route.thread) return null;
  const close = () => void a.go({ view: "conversation", id: route.id, thread: null, message: null });
  return (
    <aside className="side-pane thread-pane" aria-label={w.thread}>
      <header className="pane-head">
        <button type="button" className="back-button always" aria-label={w.back} onClick={close}><Icon name="back" /></button>
        <div className="pane-title"><h2>{w.thread}</h2>{where ? <span className="muted">{where}</span> : null}</div>
        {thread ? (
          <Menu label={w.moreActions} align="end" items={[
            { label: thread.following ? w.unfollow : w.follow, icon: thread.following ? "bellOff" : "bell", run: () => void a.follow(thread.root.id, !thread.following) },
            { label: w.copyLink, icon: "link", run: () => void copy(location.origin + pathOf({ view: "conversation", id: route.id, thread: thread.root.id, message: null }), () => a.toast(w.linkCopied)) },
          ]} />
        ) : null}
        <button type="button" className="btn btn-ghost btn-icon btn-small close-button" title={w.close} aria-label={w.close} onClick={close}><Icon name="close" /></button>
      </header>
      {thread ? (
        <>
          <MessageList messages={[thread.root, ...thread.replies]} before={thread.more} after={false} loading={thread.loading} newLine={null} focus={null}
            inThread intro={null} onOlder={onOlder} onNewer={onNewer} label={`${w.thread} ${where}`} />
          <Typing conversation={thread.root.conversation} thread={thread.root.id} />
          {canWrite && !thread.root.deleted ? <div className="composer-wrap"><Composer conversation={thread.root.conversation} thread={thread.root.id} /></div> : null}
        </>
      ) : <div className="messages-frame" aria-busy="true" />}
    </aside>
  );
}
