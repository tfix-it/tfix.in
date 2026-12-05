# Document Studio — deployment and rollback

**Not deployed.** Deploying needs your approval. The studio adds a new folder only; it changes no
existing file, database, or the T Print PC.

## What goes live

`https://print.tfix.in/studio/` — a static page. It uses one file that is already on print.tfix.in,
`/assets/tokens.css` (brand colours), and brings its own copy of pdf-lib 1.17.1 in `studio/vendor/`
(the live site has no `/assets/vendor/` folder — its own PDF tools load pdf-lib from cdnjs).

Upload into `public_html/print/studio/` (keep the folder structure):

```
.htaccess
index.html
app/i18n.js  app/studio.js  app/studio.css
engine/core.js  engine/ranges.js  engine/pdf-master.js  engine/worker.js
registry/CAPABILITY-MATRIX.json
vendor/pdf-lib.min.js  vendor/LICENSES.txt
```

Do **not** upload `tests/`, `tools/`, `docs/` or `.gitignore` (the `.htaccess` also blocks them, as a second line).

## Steps

1. Back up: nothing to back up — the folder is new. Confirm `public_html/print/studio/` does not exist yet.
2. Upload the files above.
3. hPanel → Websites → tfix.in → **Clear cache**.
4. Check (phone and computer):
   - `https://print.tfix.in/studio/` shows 15 tools; Malayalam button works.
   - Merge two PDFs, download, open the result.
   - `https://print.tfix.in/studio/tests/ui.test.js` → 404; `/studio/docs/DEPLOY.md` → 404 or 403.
   - Browser devtools → Network → `studio/` response has the `Content-Security-Policy` header with `connect-src 'self'`.
   - The main page `https://print.tfix.in/` and an order still work (nothing there changed).
5. Optional, later and only with approval: a link to the studio from print.tfix.in's tools section
   (that edits the live `index.html`), and "send to print order" (Phase E).

The page is `noindex` until you decide to announce it.

## Rollback

Delete (or rename) `public_html/print/studio/` and clear the CDN cache. Nothing else references it, no
data is stored on the server, and customers' files were never on the server.

## Database

None for the studio. The membership schema (`docs/migrations/2027-01-membership.PROPOSED.sql`) is a
Phase F proposal and must **not** be applied until membership is built, tested and approved.
