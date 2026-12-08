import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Person } from "../shared/types.js";
import { useStore, useWords } from "./context.js";

// The few elements every pane is made of: icons, faces, buttons, menus,
// dialogs, tabs, switches. Quiet: ink on paper, hairlines, no shadow but on
// what floats.

const paths = {
  search: "M7 12.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM11 11l3.5 3.5",
  plus: "M8 3v10M3 8h10",
  compose: "M9.5 3.5h-6v9h9v-6M13.5 2.5l-6 6-1 2 2-1 6-6-1-1Z",
  hash: "M6.5 2.5 5 13.5M11 2.5 9.5 13.5M2.5 6h11M2 10h11",
  lock: "M4 7.5h8v6H4zM5.5 7.5V5.5a2.5 2.5 0 0 1 5 0v2",
  down: "M4 6l4 4 4-4",
  right: "M6 4l4 4-4 4",
  more: "M3.5 8h.01M8 8h.01M12.5 8h.01",
  close: "M3.5 3.5l9 9M12.5 3.5l-9 9",
  back: "M10 3 5 8l5 5",
  threads: "M2.5 3.5h8v6h-4l-3 2v-2h-1zM10.5 6.5h3v6h-1v1.5l-2-1.5h-3.5v-1",
  at: "M10.5 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm0 0v1.2a1.8 1.8 0 0 0 3.5.3A6 6 0 1 0 11 13.2",
  later: "M4 2.5h8v11L8 10.5l-4 3z",
  laterOn: "M4 2.5h8v11L8 10.5l-4 3z",
  send: "M2.5 8h7M2.5 2.5l11 5.5-11 5.5 2-5.5z",
  clip: "M13 7.5 8 12.5a3 3 0 0 1-4.5-4.5L9 2.5a2 2 0 0 1 3 3L6.5 11a1 1 0 0 1-1.5-1.5L10 4.5",
  smile: "M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM5.5 9.5s1 1.5 2.5 1.5 2.5-1.5 2.5-1.5M6 6.5h.01M10 6.5h.01",
  react: "M8 14.5a6.5 6.5 0 1 1 6.3-8M5.5 9.5s1 1.5 2.5 1.5 2.5-1.5 2.5-1.5M6 6.5h.01M10 6.5h.01M13 1.5v4M11 3.5h4",
  forward: "M9 3.5 13.5 8 9 12.5M13.5 8H6a3.5 3.5 0 0 0-3.5 3.5v1",
  pin: "M6 2.5h4M7 2.5v4L4.5 9h7L9 6.5v-4M8 9v4.5",
  edit: "M10.5 2.5l3 3-8 8h-3v-3z",
  trash: "M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.5h6.6L12 4",
  link: "M7 9a2.5 2.5 0 0 0 3.5 0l2.5-2.5a2.5 2.5 0 0 0-3.5-3.5L8.5 4M9 7a2.5 2.5 0 0 0-3.5 0L3 9.5A2.5 2.5 0 0 0 6.5 13l1-1",
  copy: "M5.5 5.5V3a1 1 0 0 1 1-1H13a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-2.5M3 5.5h6.5a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1Z",
  bell: "M4 11V7a4 4 0 0 1 8 0v4l1 1.5H3zM6.5 14h3",
  bellOff: "M4 11V7a4 4 0 0 1 6.5-3.1M12 7v4l1 1.5H5M6.5 14h3M2 2l12 12",
  star: "M8 2l1.8 3.8 4.2.5-3.1 2.9.8 4.1L8 11.3l-3.7 2 .8-4.1L2 6.3l4.2-.5z",
  info: "M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM8 7v4.5M8 4.5h.01",
  file: "M4 1.5h5l3 3v10H4zM9 1.5v3h3",
  download: "M8 2v9M4.5 7.5 8 11l3.5-3.5M2.5 14h11",
  check: "M3 8.5 6.5 12 13 4.5",
  clock: "M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM8 4.5V8l2.5 1.5",
  moon: "M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5Z",
  bold: "M4.5 2.5h4a2.75 2.75 0 0 1 0 5.5h-4zM4.5 8h4.75a2.75 2.75 0 0 1 0 5.5H4.5z",
  italic: "M6.5 2.5h6M3.5 13.5h6M9.5 2.5l-3 11",
  strike: "M2.5 8h11M11 4.5c-.5-1.2-1.6-2-3-2-1.7 0-3 1-3 2.5 0 1 .6 1.7 1.6 2.1M5 11.5c.5 1.2 1.6 2 3 2 1.7 0 3-1 3-2.5",
  bullets: "M6 4h8M6 8h8M6 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01",
  numbers: "M6 4h8M6 8h8M6 12h8M2 3l1-.5V6M2 9.5c.3-.6 1.7-.6 1.7.3 0 .6-1.7 1.4-1.7 2.2h1.8",
  quote: "M3 3v10M6.5 5h7M6.5 8h7M6.5 11h4",
  code: "M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5",
  codeBlock: "M2 2.5h12v11H2zM6 6 4.5 8 6 10M10 6l1.5 2-1.5 2",
  format: "M2.5 13 6 3.5h1L10.5 13M3.7 10h5.6M11 13V8.5M11 10.5c0-1.3.8-2 2-2s1.5.8 1.5 1.5V13",
  arrowDown: "M8 2.5v11M3.5 9 8 13.5 12.5 9",
  arrowUp: "M8 13.5v-11M3.5 7 8 2.5 12.5 7",
  people: "M6 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM1.5 13.5c.4-2.3 2.2-3.5 4.5-3.5s4.1 1.2 4.5 3.5M10.5 2.7a2.5 2.5 0 0 1 0 4.6M12 10.3c1.4.5 2.3 1.6 2.5 3.2",
  unread: "M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  external: "M9.5 2.5h4v4M13.5 2.5 7.5 8.5M11.5 9.5v4h-9v-9h4",
  sidebar: "M2 3h12v10H2zM6 3v10",
  filter: "M2 3.5h12M4.5 8h7M7 12.5h2",
  pause: "M5.5 3v10M10.5 3v10",
};
export type IconName = keyof typeof paths;
const filled = new Set<IconName>(["laterOn", "unread"]);

export function Icon({ name, size = 16, label }: { name: IconName; size?: number; label?: string }) {
  const round = name === "more";
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden={label ? undefined : true} role={label ? "img" : undefined} aria-label={label}>
      <path d={paths[name]} fill={filled.has(name) ? "currentColor" : "none"} stroke="currentColor" strokeWidth={round ? 2.4 : 1.35} strokeLinecap={round ? "round" : "round"} strokeLinejoin="round" />
    </svg>
  );
}

// initials of a name: "Camille Martin" → "CM".
const initials = (name: string) => name.split(/\s+/u).filter(Boolean).slice(0, 2).map(p => p[0]!.toUpperCase()).join("") || "·";

// Avatar is a person's face: their photo, or their initials on grey.
export function Avatar({ person, size = 32, presence }: { person: Person | undefined; size?: 16 | 20 | 24 | 28 | 32 | 36 | 72 | 120; presence?: boolean }) {
  return (
    <span className={`avatar s${size}`}>
      {person?.photo ? <img src={person.photo} alt="" width={size} height={size} loading="lazy" /> : <span className="initials" aria-hidden="true">{initials(person?.name ?? "")}</span>}
      {presence && person ? <Presence id={person.id} /> : null}
    </span>
  );
}

// Presence is the small mark on a face: filled when active, hollow when
// away, nothing when not in Chat; a moon when notifications are paused.
export function Presence({ id }: { id: string }) {
  const w = useWords();
  const away = useStore(s => s.away[id]);
  const paused = useStore(s => s.people[id]?.mood?.pausedUntil);
  if (away === undefined && !paused) return <span className="presence off" aria-hidden="true" />;
  return <span className={`presence ${away === false ? "on" : "away"}${paused ? " paused" : ""}`} role="img" aria-label={paused ? w.paused : away === false ? w.active : w.away} />;
}

type ButtonProps = { children?: ReactNode; onClick?: () => void; kind?: "primary" | "secondary" | "ghost" | "danger"; disabled?: boolean; title?: string; type?: "button" | "submit"; icon?: IconName; small?: boolean; pressed?: boolean; className?: string };
export function Button({ children, onClick, kind = "secondary", disabled, title, type = "button", icon, small, pressed, className }: ButtonProps) {
  return (
    <button type={type} className={`btn btn-${kind}${small ? " btn-small" : ""}${children ? "" : " btn-icon"}${className ? ` ${className}` : ""}`} onClick={onClick} disabled={disabled}
      title={title} aria-label={children ? undefined : title} aria-pressed={pressed}>
      {icon ? <Icon name={icon} /> : null}{children}
    </button>
  );
}

// useOutside closes what floats when the member clicks elsewhere or
// presses Escape.
export function useOutside(ref: RefObject<HTMLElement | null>, close: () => void, active = true) {
  useEffect(() => {
    if (!active) return;
    const down = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [active, close]);
}

// Placed keeps a floating element inside the window, beside its anchor:
// below and aligned to its start, or above / to the end when it does not
// fit. The position is set through the CSSOM (no inline style).
export function usePlaced(anchor: RefObject<HTMLElement | null>, box: RefObject<HTMLElement | null>, open: boolean, align: "start" | "end" = "start") {
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const a = anchor.current, b = box.current;
      if (!a || !b) return;
      const r = a.getBoundingClientRect(), size = b.getBoundingClientRect();
      const margin = 8, vw = window.innerWidth, vh = window.innerHeight;
      let left = align === "end" ? r.right - size.width : r.left;
      left = Math.max(margin, Math.min(left, vw - size.width - margin));
      let top = r.bottom + 4;
      if (top + size.height > vh - margin) top = Math.max(margin, r.top - size.height - 4);
      b.style.setProperty("left", `${Math.round(left)}px`);
      b.style.setProperty("top", `${Math.round(top)}px`);
      b.classList.add("placed");
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open]);
}

export type MenuItem = { label: string; run: () => void; icon?: IconName; danger?: boolean; checked?: boolean; hint?: string; items?: MenuItem[] } | "separator" | { heading: string };

// Menu is a button opening a list of actions, with the keyboard: arrows,
// Enter, Escape. An item with items opens them in place of the list.
export function Menu({ label, icon = "more", items, align = "start", className, children, onOpen, small = true }: { label: string; icon?: IconName; items: MenuItem[] | (() => MenuItem[]); align?: "start" | "end"; className?: string; children?: ReactNode; onOpen?: (open: boolean) => void; small?: boolean }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const toggle = (next: boolean) => { setOpen(next); onOpen?.(next); };
  return (
    <>
      <button ref={button} type="button" className={className ?? `btn btn-ghost btn-icon${small ? " btn-small" : ""}`} aria-label={children ? undefined : label} title={label} aria-haspopup="menu" aria-expanded={open}
        onClick={e => { e.stopPropagation(); toggle(!open); }}>
        {children ?? <Icon name={icon} />}
      </button>
      {open ? <MenuList anchor={button} items={typeof items === "function" ? items() : items} align={align} label={label} onClose={() => { toggle(false); button.current?.focus(); }} /> : null}
    </>
  );
}

export function MenuList({ anchor, items, align = "start", label, onClose, at }: { anchor?: RefObject<HTMLElement | null>; items: MenuItem[]; align?: "start" | "end"; label: string; onClose: () => void; at?: { x: number; y: number } }) {
  const box = useRef<HTMLDivElement>(null);
  const point = useRef<HTMLSpanElement>(null);
  const [sub, setSub] = useState<{ label: string; items: MenuItem[] } | null>(null);
  useOutside(box, onClose);
  // A context menu opens where the member clicked: its anchor is put there
  // first.
  useLayoutEffect(() => placePoint(point.current), []);
  usePlaced(at ? point : anchor!, box, true, align);
  const shown = sub?.items ?? items;
  useEffect(() => { box.current?.querySelector<HTMLElement>("[role=menuitem], [role=menuitemradio]")?.focus(); }, [sub]);
  const keys = (e: React.KeyboardEvent) => {
    const all = [...box.current!.querySelectorAll<HTMLElement>("[role=menuitem], [role=menuitemradio]")];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      all[(at + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
    } else if (e.key === "Tab") onClose();
    else if (e.key === "ArrowLeft" && sub) setSub(null);
  };
  return (
    <>
      {at ? <span ref={point} className="menu-point" data-x={at.x} data-y={at.y} /> : null}
      <div ref={box} className="menu" role="menu" aria-label={label} onKeyDown={keys}>
        {sub ? <button type="button" role="menuitem" className="menu-item back" onClick={() => setSub(null)}><Icon name="back" />{sub.label}</button> : null}
        {shown.map((item, i) => item === "separator" ? <div key={i} className="menu-sep" role="separator" />
          : "heading" in item ? <div key={i} className="menu-heading">{item.heading}</div>
          : (
            <button key={i} type="button" role={item.checked !== undefined ? "menuitemradio" : "menuitem"} aria-checked={item.checked}
              className={`menu-item${item.danger ? " danger" : ""}`}
              onClick={() => { if (item.items) setSub({ label: item.label, items: item.items }); else { onClose(); item.run(); } }}>
              {item.icon ? <Icon name={item.icon} /> : item.checked !== undefined ? <span className="menu-check">{item.checked ? <Icon name="check" /> : null}</span> : null}
              <span className="menu-label">{item.label}</span>
              {item.hint ? <span className="menu-hint">{item.hint}</span> : null}
              {item.items ? <Icon name="right" /> : null}
            </button>
          ))}
      </div>
    </>
  );
}

// placePoint puts a context menu's invisible anchor where the member
// clicked.
function placePoint(el: HTMLSpanElement | null) {
  if (!el) return;
  el.style.setProperty("left", `${el.dataset["x"]}px`);
  el.style.setProperty("top", `${el.dataset["y"]}px`);
}

// Dialog is a modal: a title, a body, actions; full-width from the bottom
// on a phone.
export function Dialog({ title, onClose, children, footer, size = "medium", label }: { title?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: "small" | "medium" | "large" | "bare"; label?: string }) {
  const w = useWords();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const back = document.activeElement as HTMLElement | null;
    if (!dialog.open) dialog.showModal();
    const cancel = (e: Event) => { e.preventDefault(); onClose(); };
    dialog.addEventListener("cancel", cancel);
    return () => {
      dialog.removeEventListener("cancel", cancel);
      back?.focus?.();
    };
  }, [onClose]);
  return (
    <dialog ref={ref} className={`dialog dialog-${size}`} aria-label={title ?? label} onClick={e => { if (e.target === ref.current) onClose(); }}>
      {title ? <div className="dialog-head"><h2>{title}</h2><Button kind="ghost" icon="close" small title={w.close} onClick={onClose} /></div> : null}
      <div className="dialog-body">{children}</div>
      {footer ? <div className="dialog-foot">{footer}</div> : null}
    </dialog>
  );
}

export function Tabs<T extends string>({ value, tabs, onChange, label }: { value: T; tabs: readonly (readonly [T, string, number?])[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map(([v, text, count]) => (
        <button key={v} type="button" role="tab" aria-selected={value === v} className={value === v ? "tab is-on" : "tab"} onClick={() => onChange(v)}>
          {text}{count ? <span className="tab-count">{count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} disabled={disabled} />
      <span className="toggle-track" aria-hidden="true" />
      <span><span className="toggle-label">{label}</span>{hint ? <span className="help">{hint}</span> : null}</span>
    </label>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="empty"><p>{children}</p>{action}</div>;
}

// copy puts a text on the clipboard, and says so.
export async function copy(text: string, done: () => void) {
  try {
    await navigator.clipboard.writeText(text);
    done();
  } catch { /* the browser refused: nothing to say */ }
}
