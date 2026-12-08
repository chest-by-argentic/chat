import { useState } from "react";
import type { Conversation, NotifySetting } from "../shared/types.js";
import { normalize } from "../shared/rules.js";
import { day, size, stamp, time } from "../shared/format.js";
import type { DetailsTab } from "./store.js";
import { nameOf, titleOf, useActions, useStore, useWords } from "./context.js";
import { Avatar, Button, Empty, Icon, Tabs, Toggle } from "./ui.js";
import { Text } from "./Text.js";

// The right panel: a conversation's details, or a person's profile.
export function Panel() {
  const panel = useStore(s => s.panel);
  if (!panel) return null;
  return panel.kind === "profile" ? <Profile id={panel.id} /> : <Details tab={panel.tab} />;
}

function PaneHead({ title, sub }: { title: string; sub?: string }) {
  const w = useWords();
  const a = useActions();
  return (
    <header className="pane-head">
      <button type="button" className="back-button always" aria-label={w.back} onClick={() => a.openPanel(null)}><Icon name="back" /></button>
      <div className="pane-title"><h2>{title}</h2>{sub ? <span className="muted">{sub}</span> : null}</div>
      <button type="button" className="btn btn-ghost btn-icon btn-small close-button" title={w.close} aria-label={w.close} onClick={() => a.openPanel(null)}><Icon name="close" /></button>
    </header>
  );
}

function Details({ tab }: { tab: DetailsTab }) {
  const w = useWords();
  const a = useActions();
  const viewing = useStore(s => s.viewing);
  const people = useStore(s => s.people);
  const me = useStore(s => s.me.id);
  const pinned = useStore(s => s.pinned);
  if (!viewing) return null;
  const direct = viewing.kind === "direct";
  const tabs: [DetailsTab, string, number?][] = direct
    ? [["members", w.members], ["pins", w.pins, pinned?.length], ["files", w.files], ["settings", w.notifications]]
    : [["about", w.about], ["members", w.members, viewing.memberCount], ["pins", w.pins, pinned?.length], ["files", w.files], ["settings", w.notifications]];
  const shown = direct && tab === "about" ? "members" : tab;
  return (
    <aside className="side-pane details-pane" aria-label={w.details}>
      <PaneHead title={direct ? titleOf(viewing, people, me, w) : `#${viewing.name}`} sub={direct ? w.directLabel : viewing.kind === "private" ? w.privateChannel : w.publicChannel} />
      <Tabs value={shown} tabs={tabs} label={w.details} onChange={t => a.openPanel({ kind: "details", tab: t })} />
      <div className="pane-body">
        {shown === "about" ? <About c={viewing} /> : shown === "members" ? <Members c={viewing} /> : shown === "pins" ? <Pins /> : shown === "files" ? <SharedFiles /> : <Settings c={viewing} />}
      </div>
    </aside>
  );
}

function About({ c }: { c: Conversation }) {
  const w = useWords();
  const a = useActions();
  const details = useStore(s => s.details);
  const people = useStore(s => s.people);
  const zone = useStore(s => s.me.timeZone);
  const now = useStore(s => s.now);
  const canWrite = c.joined && !c.archived;
  const canManage = details?.canManage ?? false;
  const edit = (field: "name" | "topic" | "about") => a.openDialog({ kind: "edit-channel", conversation: c.id, field });
  return (
    <div className="about">
      <Field label={w.nameLabel} value={`#${c.name}`} onEdit={canManage && !c.archived ? () => edit("name") : undefined} />
      <Field label={w.topic} value={details?.topic ?? c.topic ?? null} empty={w.addTopic} onEdit={canWrite ? () => edit("topic") : undefined} />
      <Field label={w.description} value={details?.about ?? null} empty={w.addDescription} rich onEdit={canWrite ? () => edit("about") : undefined} />
      <div className="field-block">
        <p className="muted small">{c.createdBy ? w.createdBy(nameOf(people[c.createdBy], w), day(c.createdAt, zone, w, new Date(now))) : stamp(c.createdAt, zone, w, new Date(now))}</p>
        {c.isDefault ? <p className="muted small">{w.defaultChannel}</p> : null}
      </div>
      {canManage ? (
        <div className="field-block">
          <Toggle checked={c.confidential} label={w.confidential} hint={c.confidential ? w.confidentialOn : w.confidentialOff} onChange={v => void a.update(c.id, { confidential: v }).catch(a.fail)} />
        </div>
      ) : null}
      <div className="field-actions">
        {c.joined && !c.isDefault ? <Button kind="secondary" small onClick={() => a.openDialog({ kind: "confirm", text: w.confirmLeave(c.name!), action: w.leave, run: () => a.leave(c.id) })}>{w.leave}</Button> : null}
        {canManage && !c.isDefault ? (c.archived
          ? <Button kind="secondary" small onClick={() => void a.update(c.id, { archived: false }).catch(a.fail)}>{w.unarchive}</Button>
          : <Button kind="danger" small onClick={() => a.openDialog({ kind: "confirm", text: w.confirmArchive(c.name!), action: w.archive, danger: true, run: () => a.update(c.id, { archived: true }) })}>{w.archive}</Button>) : null}
      </div>
      {canManage ? <p className="muted small">{w.managedBy}</p> : null}
    </div>
  );
}

function Field({ label, value, empty, onEdit, rich }: { label: string; value: string | null; empty?: string; onEdit?: (() => void) | undefined; rich?: boolean }) {
  const w = useWords();
  return (
    <div className="field-block">
      <div className="field-head"><h3>{label}</h3>{onEdit && value ? <button type="button" className="link-button" onClick={onEdit}>{w.edit}</button> : null}</div>
      {value ? (rich ? <Text text={value} /> : <p>{value}</p>) : onEdit && empty ? <button type="button" className="link-button" onClick={onEdit}>{empty}</button> : <p className="muted">—</p>}
    </div>
  );
}

function Members({ c }: { c: Conversation }) {
  const w = useWords();
  const a = useActions();
  const details = useStore(s => s.details);
  const people = useStore(s => s.people);
  const me = useStore(s => s.me.id);
  const [q, setQ] = useState("");
  if (!details) return <div aria-busy="true" />;
  const found = details.members.filter(id => !q || normalize(nameOf(people[id], w)).includes(normalize(q)));
  return (
    <div className="members">
      <div className="members-tools">
        <input className="input" type="search" placeholder={w.findMembers} aria-label={w.findMembers} value={q} onChange={e => setQ(e.target.value)} />
        {c.kind !== "direct" && c.joined && !c.archived ? <Button kind="secondary" small icon="plus" onClick={() => a.openDialog({ kind: "add", conversation: c.id })}>{w.addPeople}</Button> : null}
      </div>
      {details.groups.length ? (
        <>
          <h3 className="list-title">{w.groups}</h3>
          <ul className="rows">
            {details.groups.map(g => (
              <li key={g.id} className="row">
                <span className="row-icon"><Icon name="people" /></span>
                <span className="row-name">{g.name}</span>
                {details.canManage ? <Button kind="ghost" small onClick={() => void a.removeGroup(c.id, g.id)}>{w.remove}</Button> : null}
              </li>
            ))}
          </ul>
          <h3 className="list-title">{w.members}</h3>
        </>
      ) : null}
      <ul className="rows">
        {found.map(id => (
          <li key={id} className="row">
            <button type="button" className="row-main" onClick={() => a.openPanel({ kind: "profile", id })}>
              <Avatar person={people[id]} size={28} presence />
              <span className="row-name">{nameOf(people[id], w)}{id === me ? <span className="muted"> {w.youSuffix}</span> : null}</span>
              {people[id]?.mood?.emoji ? <span aria-hidden="true">{people[id]!.mood!.emoji}</span> : null}
            </button>
            {details.canManage && id !== me && c.kind !== "direct" && !c.isDefault ? <Button kind="ghost" small onClick={() => void a.removeMember(c.id, id)}>{w.remove}</Button> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Pins() {
  const w = useWords();
  const a = useActions();
  const pinned = useStore(s => s.pinned);
  const people = useStore(s => s.people);
  const zone = useStore(s => s.me.timeZone);
  const now = useStore(s => s.now);
  if (!pinned) return <div aria-busy="true" />;
  if (!pinned.length) return <Empty>{w.noPinned}</Empty>;
  return (
    <ul className="cards">
      {pinned.map(m => (
        <li key={m.id}>
          <div className="card-link" onClick={() => void a.go({ view: "conversation", id: m.conversation, thread: null, message: m.id })}>
            <span className="card-head"><Avatar person={people[m.author]} size={20} /><button type="button" className="open-title" onClick={e => { e.stopPropagation(); void a.go({ view: "conversation", id: m.conversation, thread: null, message: m.id }); }}><strong>{nameOf(people[m.author], w)}</strong></button><span className="muted">{stamp(m.createdAt, zone, w, new Date(now))}</span></span>
            {m.text ? <Text text={m.text.length > 400 ? m.text.slice(0, 400) + "…" : m.text} /> : <p className="muted">{w.sealedMessage}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

function SharedFiles() {
  const w = useWords();
  const a = useActions();
  const files = useStore(s => s.files);
  const conversation = useStore(s => s.viewing?.id ?? 0);
  const people = useStore(s => s.people);
  const zone = useStore(s => s.me.timeZone);
  const now = useStore(s => s.now);
  if (!files) return <div aria-busy="true" />;
  if (!files.length) return <Empty>{w.noFiles}</Empty>;
  const images = files.filter(f => /^image\/(jpeg|png|gif|webp)$/u.test(f.file.type));
  const others = files.filter(f => !images.includes(f));
  return (
    <div className="shared-files">
      {images.length ? (
        <div className="tiles">
          {images.map((f, i) => (
            <button key={f.file.id} type="button" className="tile" aria-label={`${w.openImage}: ${f.file.name ?? ""}`} onClick={() => a.openDialog({ kind: "lightbox", files: images.map(x => x.file), at: i })}>
              <img src={`/chest/api/files/${f.file.id}?size=256`} alt="" width={96} height={96} loading="lazy" />
            </button>
          ))}
        </div>
      ) : null}
      <ul className="rows">
        {others.map(f => (
          <li key={f.file.id} className="row">
            <span className="file-icon"><Icon name="file" /></span>
            <button type="button" className="row-main stacked" onClick={() => void a.go({ view: "conversation", id: conversation, thread: null, message: f.message })}>
              <span className="row-name">{f.file.name ?? w.fileUnavailable}</span>
              <span className="muted small">{nameOf(people[f.author], w)} · {day(f.at, zone, w, new Date(now))} · {size(f.file.size, w)}</span>
            </button>
            <a className="btn btn-ghost btn-icon btn-small" href={`/chest/api/files/${f.file.id}?download`} title={w.download} aria-label={w.download}><Icon name="download" /></a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Settings({ c }: { c: Conversation }) {
  const w = useWords();
  const a = useActions();
  const fallback = c.kind === "direct" ? "all" : "mentions";
  const label = (v: Exclude<NotifySetting, "default">) => ({ all: w.notifyAll, mentions: w.notifyMentions, none: w.notifyNone })[v];
  const current = c.notify === "default" ? fallback : c.notify;
  return (
    <div className="settings">
      <fieldset className="radios">
        <legend>{w.notifications}</legend>
        {(["all", "mentions", "none"] as const).map(v => (
          <label key={v} className="radio">
            <input type="radio" name="notify" checked={current === v} onChange={() => void a.settings(c.id, { notify: v === fallback ? "default" : v })} disabled={!c.joined} />
            <span>{v === fallback ? w.notifyDefault(label(v)) : label(v)}</span>
          </label>
        ))}
        <p className="help">{w.notifyHint}</p>
      </fieldset>
      <Toggle checked={c.muted} label={w.muteConversation} hint={w.muteHint} disabled={!c.joined} onChange={v => void a.settings(c.id, { muted: v })} />
      <Toggle checked={c.starred} label={w.star} disabled={!c.joined} onChange={v => void a.settings(c.id, { starred: v })} />
    </div>
  );
}

// A person's profile: their face, name, status, presence, local time.
function Profile({ id }: { id: string }) {
  const w = useWords();
  const a = useActions();
  const person = useStore(s => s.people[id]);
  const me = useStore(s => s.me.id);
  const away = useStore(s => s.away[id]);
  const now = useStore(s => s.now);
  const zone = useStore(s => s.me.timeZone);
  const mood = person?.mood;
  return (
    <aside className="side-pane profile-pane" aria-label={w.profile}>
      <PaneHead title={w.profile} />
      <div className="pane-body profile">
        <Avatar person={person} size={120} />
        <h2>{nameOf(person, w)}</h2>
        {mood?.emoji || mood?.text ? <p className="profile-status">{mood.emoji ? <span aria-hidden="true">{mood.emoji}</span> : null} {mood.text}</p> : null}
        <p className="profile-line"><span className={`presence-dot ${away === false ? "on" : away ? "away" : "off"}`} aria-hidden="true" />{away === false ? w.active : w.away}</p>
        {mood?.pausedUntil ? <p className="profile-line"><Icon name="moon" size={14} />{w.pausedUntil(`${day(mood.pausedUntil, zone, w, new Date(now))} ${time(mood.pausedUntil, zone, w)}`)}</p> : null}
        {person?.timeZone ? <p className="profile-line"><Icon name="clock" size={14} />{w.localTime(time(now, person.timeZone, w))}</p> : null}
        <div className="profile-actions">
          {id === me
            ? <Button kind="secondary" icon="smile" onClick={() => a.openDialog({ kind: "status" })}>{mood?.emoji || mood?.text ? w.editStatus : w.setStatus}</Button>
            : person?.status === "member" ? <Button kind="primary" icon="compose" onClick={() => void a.direct([id]).then(() => a.openPanel(null), a.fail)}>{w.message}</Button> : null}
        </div>
      </div>
    </aside>
  );
}
