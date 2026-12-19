# AGENTS.md

Rhizonote — a personal note app (digital garden) by morvra. React + TypeScript + Vite, deployed to GitHub Pages at https://morvra.github.io/rhizonote/. Notes live in Dropbox (app folder, `.md` files with YAML-ish frontmatter) and are cached locally in IndexedDB (Dexie). There is no server of its own.

## Layout

- `App.tsx` — app shell, routing (hash: `#/all`, `#/all?q=`, `#/note/<id>`), sync orchestration, shortcuts, settings
- `components/Editor.tsx` — note view: title, CodeMirror editor, Reading view, related links
- `components/CodeMirrorEditor.tsx` — CodeMirror 6 editor with custom regex decorations (no lang-markdown)
- `components/GridView.tsx` — All Notes cards + line-level search results
- `components/Sidebar.tsx`, `components/CommandPalette.tsx`, `components/WikiLinkPopup.tsx`
- `utils/dropboxService.ts` — two-way Dropbox sync (lazy-loaded chunk)
- `utils/markdown.ts`, `utils/sanitize.ts`, `utils/searchLines.ts`, `utils/blocks.ts`, `utils/mergeLines.ts`, `utils/noteOrder.ts`, `utils/dailyNote.ts`
- `extension/` — Chrome extension "Rhizonote Memo" (MV3, plain JS) that appends memos to Dropbox directly
- `public/sw.js` — service worker; `public/icon.svg` is the icon source (PNGs generated at build by `scripts/generate-icons.mjs`)

## Rules that matter

- **Bump the cache name in `public/sw.js` in every change** that should reach installed PWAs, in the same commit. Tell the user to fully close and reopen the PWA.
- CI runs Node 20 (`npm ci`, `npm test`, `npm run build`). Check new dependencies' `engines` against Node 20 before adding (jsdom and sanitize-html are pinned for this reason).
- Run `npm test` and `npm run build` before pushing; read the full output, do not pipe through `tail` (exit codes get masked).
- Themes are only Light / Dark (the Rhizoroji palettes: washi/matcha and night tea room). Internal values are `'rhizoroji'` / `'rhizoroji-dark'`; old `'light'`/`'dark'` values are migrated on load. CSS overrides live under `.theme-rhizoroji`.
- Reading view follows the Settings font and size, full width. Article styling (heading `#` markers, list `- ` markers, wiki links green dashed with `[[ ]]` shown, ghost links red dashed, same form — color is the only difference) is deliberate; do not "improve" it unasked.
- Editor: on the cursor line, links/tasks show as plain source text; off the line they render. This is the core editing model.
- Search is Enter-to-search (typing does not search; IME composition Enter only confirms conversion). AND = space, OR = `OR`/`|`, `"quoted phrases"`; terms need only exist somewhere in the same note, and every matching line is shown.
- Related links: Direct in full, each note appears once across Direct + hub groups, ghost headings only for ghost links written in the current note. Do not add ghost-list/orphan views or tag features — declined by the owner.
- No image paste embedding (the owner uses Gyazo). No automatic app-side daily-note creation (a midnight job creates it in Dropbox).

## Sync semantics (utils/dropboxService.ts)

- Dropbox is the source of truth; IndexedDB is a cache.
- The last synced remote state per note (Dropbox `rev` + content) is kept in localStorage `rhizonote_sync_base`. Download is skipped only when `rev` is unchanged — do not reintroduce timestamp-based skipping.
- If local has unsynced changes and remote also advanced, contents are merged line-wise (`utils/mergeLines.ts`, three-way against the base) instead of overwriting.
- An empty body never wins over a non-empty one, regardless of timestamps (`utils/syncMerge.ts`).
- Duplicate remote files with the same note id: keep the non-empty newest, delete the rest.
- Frontmatter: `id` (9-char base36), `title`, `created`/`updated` (epoch ms), `isBookmarked`, `isPublished`, optional `bookmarkOrder`/`deletedAt`. Preserve id/created/flags when editing files directly; bump `updated`.
- HTML sanitize policy must stay in sync with Rhizoroji's (iframe embedding allowed in both).

## Extension

- Default shortcut is Alt+M (Alt+Shift+M collided with ChromeOS Files). Keep it in manifest/README.
- Icon PNGs ship in the release zip only; the repo has `extension/icons/generate.py`. A fresh clone must run it or the manifest references missing icons.
