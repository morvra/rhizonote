# Rhizonote Memo (Chrome extension)

Append a `- HH:mm memo` line to today's Rhizonote daily note or `Home.md`
directly through the Dropbox API, without opening Rhizonote.

- Toolbar popup (Alt+M): type a memo, pick デイリー / Home, send.
  Selected text on the page is prefilled. A checkbox adds a Markdown link
  to the current page (`- HH:mm memo [title](url)`); the default is set in
  the options page and also applies to the context menus.
- Right-click selected text: 「Rhizonoteデイリーに追記」/「Rhizonote Homeに追記」
  appends the selection immediately. The toolbar badge flashes OK / !.

It uses the same Dropbox app as Rhizonote itself, so files land in the same
app folder (`/アプリ/Rhizonote/`). Existing notes keep their frontmatter
(only `updated` is bumped); a missing daily note is created from the
template in the options page.

## Install (unpacked)

1. Download and unzip, or clone this repository (when cloning, first run
   `python3 extension/icons/generate.py` to create the icon PNGs).
2. Open `chrome://extensions`, enable デベロッパーモード, choose
   「パッケージ化されていない拡張機能を読み込む」 and select this
   `extension/` folder.
3. One-time Dropbox setup: in the Dropbox App Console for the Rhizonote
   app, add this redirect URI:
   `https://jbkilofnloobijnmhmllmlkaphndflpl.chromiumapp.org/`
   (the extension ID is fixed by the `key` in manifest.json, so this URI
   is the same on every machine.)
4. Open the extension options and press 「Dropboxに接続」.

## Notes

- If Rhizonote has unsynced local edits to the same note, a later sync can
  conflict with an appended memo. Append after syncing when in doubt.
- The page link's position within the memo line is configurable in the
  options page: after the memo (default), before it, or on the next line
  indented under it. The memo itself is always appended to the end of
  the note.
- Settings (daily folder, Home path, template, default target, link
  position, page-link default) live in the
  options page and are stored in `chrome.storage.local` together with the
  Dropbox refresh token.
