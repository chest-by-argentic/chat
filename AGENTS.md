# Working on Chat — a guide for coding agents

`README.md` says what Chat is and how it works; read it first. Chat is a
Chest server tool: `@argentic/chest-sdk` (its `AGENTS.md`) is the
contract it is written against.

- **One source per rule**: bounds and shared rules in `src/shared/rules.ts`,
  every word in `src/shared/i18n/en.ts` (French typed against it), the
  markdown reader in `src/shared/markdown.ts`, routes in
  `src/shared/route.ts`.
- **Security**: every API route reads its inputs through
  `src/server/problem.ts`; every read goes through `access` (or the
  `readable` condition), every write through `writable`; a member's text
  is sealed with its row's context (`src/server/sealing.ts`) and is never
  logged nor sent live. Notices carry a preview (`src/server/preview.ts`)
  except in a confidential channel.
- **Live** (`src/ui/store.ts`, `sync`): the page joins every conversation
  of its member and focuses the one shown; feeds and the Chest's events
  come through `on` and `onJoined`/`onResync`/`onKicked`/`onRefused`,
  members' messages through `peers` — `typing` only.
- **No inline style or script**: the page's policy forbids them; use
  classes, or set sizes and places through the CSSOM in an effect. The
  page renders in the browser from the JSON the server puts in it
  (`src/server/document.ts`).
- **The look**: black and white, hairlines, regular weights, ink as the
  one action colour, blue for focus only; tokens at the top of
  `src/client/styles.css`, light and dark.
- **Migrations** only add: a migration that ran is never changed.
- **Checks before a change is proposed**: `npm test`, `npm run
  test:browser` (Docker for PostgreSQL, Playwright's Chromium) and `npx
  chest check`.
- **The SDK** in `vendor/` is packed from its own repository, never edited
  here.
- English in code, comments and commits; the interface speaks English
  first, French second.
