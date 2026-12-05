# Document Studio — processing architecture

Status: Phase B/C architecture, implemented for PDF Master (15 operations). 2026-12-05.

## 1. Principles

1. **On the device first.** Documents are processed in the customer's browser. Nothing is uploaded.
   The page's Content-Security-Policy (`connect-src 'self'`, `studio/.htaccess`) makes that a rule the
   browser enforces, not just a promise; a browser test checks that a whole job sends no request off the site.
2. **One engine, many tools.** Every tool is an *operation* registered in one engine (`CPEngine`) with
   one call shape: `run(toolId, files, params, ctx) → {files, report, warnings}`. The interface, the tests,
   the benchmark and a future Flow (chained operations) all use that same call.
3. **The registry decides what is shown.** `registry/CAPABILITY-MATRIX.json` lists every tool with
   status, inputs, outputs, engine, parameters (EN + ML), limits, fidelity notes, errors, acceptance
   criteria and test evidence. The studio page offers only `PASS` tools; `TOOL-SPECIFICATIONS.md` is
   generated from it (`tools/gen_specs.py`), and a test fails if the two drift apart.
4. **Honest output.** An operation that cannot keep something says so, specifically: a merge of files
   that had bookmarks says "bookmarks are not carried over", but a merge of files without them says nothing.
5. **No single library does everything.** pdf-lib edits structure; PDF.js renders. qpdf (encryption, repair),
   tesseract.js (OCR), OpenCV.js (scan geometry) and a server-side LibreOffice are candidate *adapters*, each
   behind the same operation interface, each added only after a licence review and tests (see
   `LICENSING-REGISTER.md`).

## 2. Components

```
studio/
  index.html, app/studio.js, app/studio.css, app/i18n.js     interface (EN/ML), registry-driven
  registry/CAPABILITY-MATRIX.json                            authoritative tool registry
  engine/core.js        CPEngine: registry of operations, limits, error codes, run(), loadPdf()
  engine/ranges.js      shared page-selection grammar ("1-3,5,8-", odd, even, last, "5-3", groups)
  engine/pdf-master.js  15 operations on pdf-lib
  engine/worker.js      Web Worker host: one job per worker
  tests/                engine (pytest + MuPDF), ranges (node), browser (Playwright), benchmark
  tools/gen_specs.py    TOOL-SPECIFICATIONS.md generator
```

The page loads `../assets/tokens.css` (T FIX® brand tokens, shared with print.tfix.in) and its own
`vendor/pdf-lib.min.js` (pdf-lib 1.17.1, unchanged), both from print.tfix.in itself. The live site has no
`/assets/vendor/` folder, so the studio carries pdf-lib rather than depend on a third-party script host.

## 3. Job lifecycle

1. The customer picks files (picker or drop). Only PDFs are accepted; the file count is capped at
   `min(tool maximum, tier maximum)` (free: 20 per job).
2. **Start**: the page creates a new `Worker(engine/worker.js)`. The worker loads pdf-lib and the engine
   and posts `ready`. The page reads the files into `ArrayBuffer`s and *transfers* them (no copy).
3. The engine validates before working: file count, per-file and total size (tier limit, reduced on
   low-memory devices via `navigator.deviceMemory`), then while loading each PDF: encryption (refused),
   unreadable page tree (`BAD_PDF`), page count (`TOO_MANY_PAGES`, also checked on the *result*: merge,
   duplicate, insert), page size (> 5.08 m refused).
4. The operation runs, posting `progress` where it has meaningful steps (merge per file, split per part).
5. `done` carries the output files (transferred back), a report and coded warnings. The page shows
   size in → out, time, report rows, warnings in the chosen language, a download per file, and
   "use the result in another tool".
6. **Cancel** terminates the worker: work stops at once and its memory is released. There is no
   partial output. **Start-up failure** (a script failed to download before `ready`): the page starts
   one more worker with fresh copies of the files; any later failure is reported, never retried silently.
7. Object URLs for downloads are revoked when a new job starts, the tool changes, or the customer goes back.

## 4. Two kinds of operation

| Kind | Operations | Keeps | Loses (and warns) |
|---|---|---|---|
| **In place** — edits the loaded document and saves it | rotate, insert blank, page numbers, watermark, metadata removal, lossless optimise | bookmarks, links, forms, annotations, tags | — |
| **Rebuild** — copies chosen pages into a new document | merge, interleave, split, extract, delete, reorder, reverse, duplicate | page content, page-level annotations | bookmarks, form behaviour, tag tree, named destinations (warned only when present) |

Carrying bookmarks and forms through rebuilds is planned (Phase D, `pdf.bookmarks`).

### Correctness details worth knowing

- **Rotated pages**: positions are computed in the page *as the reader sees it* and mapped through
  `/Rotate` (0/90/180/270, clockwise) so numbers and watermarks are upright and centred on screen and paper.
  Verified by MuPDF for all four rotations.
- **Shared resources**: many PDFs share one resources dictionary across pages. Stamping registers the
  font and the transparency setting once per dictionary (pdf-lib's `drawText` would add one per page —
  quadratic time and a larger file). 2,000 pages: 20 s → 0.9 s.
- **Metadata removal** deletes the Info dictionary object, XMP streams, `PieceInfo` and a non-standard
  catalog `/Info`, then writes a fresh file (no incremental update, so old revisions are gone). Verified
  by scanning every object in the output, including compressed object streams.
- **Lossless optimise** never returns a bigger file; when it cannot save bytes it returns the original.

## 5. Limits

| Tier | File | Files/job | Pages/job | Total/job |
|---|---|---|---|---|
| Free | 100 MB | 20 | 500 | 300 MB |
| Pro (not sold yet) | 500 MB | 200 | 5,000 | 2 GB |

Devices reporting ≤ 2 GB memory: 60 MB per file, 150 MB total; ≤ 4 GB: 400 MB total. These are
engineering targets; real-phone measurements are still UNVERIFIED (see `BENCHMARK-REPORT.md`).
The tier used by the page is `free` until membership exists; any future Pro *server* resource must check
entitlement on the server (see `SUBSCRIPTION-SPECIFICATIONS.md`). Local limits in the browser can be
changed by a determined user — they protect the device, not revenue.

## 6. Hosting

Static files only. No PHP, no database, no executables, no containers: it fits Hostinger shared hosting
as it is today. Server-side engines (LibreOffice, veraPDF, a Developer API) need a server that can run
long-lived processes; that is paid infrastructure and needs the owner's approval, so those items are
`BLOCKED` in the registry.

## 7. Next phases

- **D**: lossy compression that recompresses images only (text stays text), crop/resize, bookmarks
  carried through rebuilds, qpdf-wasm for repair after licence review, OPFS for > 1 GB jobs.
- **E**: print production (imposition, marks, preflight) and checks (blank/duplicate/orientation), using
  the real T Print price rules; "send to print order" after approval to change print.tfix.in.
- **F**: annual membership (design in `SUBSCRIPTION-SPECIFICATIONS.md`).
- **G**: OCR (tesseract.js), scanner geometry (OpenCV.js), editor, Flow.
- **H–J**: specialist studios, security/standards validation, release QA.
