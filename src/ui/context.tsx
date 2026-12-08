import { createContext, useContext, useSyncExternalStore } from "react";
import type { Store, ViewState } from "./store.js";
import type { Words } from "../shared/i18n/index.js";
import type { Conversation, Person } from "../shared/types.js";

// What every component reads: the page's store and the member's words.
export const StoreContext = createContext<Store | null>(null);
export const WordsContext = createContext<Words | null>(null);

const useStoreObject = (): Store => {
  const store = useContext(StoreContext);
  if (!store) throw new Error("no store");
  return store;
};

// useStore reads a slice of the state; the component renders again when it
// changes.
export function useStore<T>(select: (s: ViewState) => T): T {
  const store = useStoreObject();
  return useSyncExternalStore(store.subscribe, () => select(store.get()), () => select(store.get()));
}

export const useActions = () => useStoreObject().actions;
export const useSnapshot = () => useStoreObject().get;

export function useWords(): Words {
  const words = useContext(WordsContext);
  if (!words) throw new Error("no words");
  return words;
}

// nameOf says a person as the page shows them: their name, marked when the
// tool no longer has them.
export function nameOf(p: Person | undefined, w: Words): string {
  if (!p || p.status === "unknown") return w.unknownPerson;
  if (p.status === "erased" || !p.name) return w.formerMember;
  if (p.status === "former") return `${p.name} ${w.formerSuffix}`;
  if (p.status === "no_access") return `${p.name} ${w.noAccessSuffix}`;
  return p.name;
}

// titleOf names a conversation: #name, or its people but the member.
export function titleOf(c: Pick<Conversation, "kind" | "name" | "people">, people: Record<string, Person>, me: string, w: Words): string {
  if (c.kind !== "direct") return c.name ?? "";
  const others = c.people.filter(p => p !== me);
  if (!others.length) return `${nameOf(people[me], w)} ${w.youSuffix}`;
  return others.map(id => nameOf(people[id], w)).join(", ");
}

// where names a conversation as a place: "#design", or its people.
export function whereOf(c: Pick<Conversation, "kind" | "name" | "people"> | undefined, people: Record<string, Person>, me: string, w: Words): string {
  if (!c) return "";
  return c.kind === "direct" ? titleOf(c, people, me, w) : `#${c.name}`;
}

// linkedMessage reads a link to one of Chat's messages (Copy link): the
// message it points to, if it is one of this Chat's.
export function linkedMessage(href: string): { conversation: number; message: number } | null {
  let url: URL;
  try {
    url = new URL(href, typeof location === "undefined" ? "http://x" : location.origin);
  } catch {
    return null;
  }
  if (typeof location !== "undefined" && url.origin !== location.origin) return null;
  const m = /^\/chest\/c\/([1-9][0-9]{0,15})(?:\/t\/([1-9][0-9]{0,15}))?\/?$/u.exec(url.pathname);
  if (!m) return null;
  const message = Number(url.searchParams.get("m") ?? m[2] ?? NaN);
  return Number.isSafeInteger(message) && message > 0 ? { conversation: Number(m[1]), message } : null;
}
