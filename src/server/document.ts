import type { Initial } from "../shared/types.js";

// The page: the browser's stylesheet and script (built by vite into
// dist/client/assets), and what the page starts from — the member's state
// and the route's content — as JSON in the page itself, so the first
// screen needs no second request. The page renders in the browser.
const escape = (s: string) => s.replace(/[<>&"]/gu, c => `&#${c.charCodeAt(0)};`);
// JSON inside a <script> element: "<" never closes it.
const json = (value: unknown) => JSON.stringify(value).replace(/</gu, "\\u003c").replace(/\u2028/gu, "\\u2028").replace(/\u2029/gu, "\\u2029");

export function document(head: { title: string; language: string; nonce: string }, initial: Initial): string {
  return `<!doctype html><html lang="${escape(head.language)}"><head><meta charset="utf-8">`
    + `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">`
    + `<meta name="color-scheme" content="light dark"><title>${escape(head.title)}</title>`
    + `<link rel="icon" href="/assets/icon.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/client.css">`
    + `<script type="application/json" id="initial">${json(initial)}</script>`
    + `<script type="module" src="/assets/client.js" nonce="${escape(head.nonce)}"></script>`
    + `</head><body><div id="app"></div></body></html>`;
}
