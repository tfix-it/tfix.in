# Document Studio — test report

2026-12-05 · all results from this repository at the commit that adds this file.

## How to run

```bash
python -m pytest studio/tests/test_engine.py      # needs PyMuPDF (test-only) and node
node --test studio/tests/ranges.test.js
node --test studio/tests/ui.test.js               # needs Playwright + Chromium
python studio/tests/bench.py                      # benchmark, writes docs/benchmark-results.json
python studio/tools/gen_specs.py --check          # specifications match the registry
```

## Results

| Suite | Tests | Result | Independent checker |
|---|---|---|---|
| Engine (`test_engine.py`) | 20 (incl. 4 rotations, 2 stamp tools parametrised) | **20 passed** | MuPDF reads every output: text per page, page size in mm, rotation, bookmarks, links, form fields, fonts, raw bytes; `is_repaired` must be false |
| Page ranges (`ranges.test.js`) | 5 | **5 passed** | — |
| Browser (`ui.test.js`, Chromium, production CSP) | 9 | **9 passed**, stable over 6 consecutive full runs | Downloads re-opened with pdf-lib in Node |
| Specifications up to date | 1 (inside engine suite) | passed | — |
| Proposed membership SQL | applied twice to MariaDB 10.11 | 7 tables, idempotent, annual-only check enforced | — |
| Existing T Print suite (regression) | 96 | **96 passed** (no T Print file changed) | — |

## What is covered

| Area | Tests |
|---|---|
| Page order after every organising operation | merge, interleave (reversed backs), split (every / groups incl. reverse group / odd-even), extract, delete, reorder, reverse, duplicate |
| Physical size kept | merge of A3-landscape, Letter, A5 pages; blank pages match neighbour size **and rotation** |
| Structure kept by in-place edits | rotate keeps bookmarks, links and form fields |
| Honest warnings | merge of a file with bookmarks warns; rotate warns nothing; watermark says it is removable |
| Rotated pages | page numbers centred at the bottom as displayed, for 0/90/180/270 |
| Scale | 300 pages sharing resources → one font, one transparency object, < 400 bytes/page growth |
| Privacy | metadata removal: author, title, XMP creator absent from raw bytes and every decompressed object; also a non-standard catalog `/Info` |
| Unsafe input | AES-256 encrypted → `ENCRYPTED`; truncated, HTML-as-PDF, header-only → `BAD_PDF`; 501 pages on free → `TOO_MANY_PAGES`, allowed on pro; merge of one file → `BAD_INPUT`; unknown tool → `UNKNOWN_TOOL`; bad ranges (`0-2`, `1--2`, over 2,000 characters …) → `BAD_RANGE` |
| Registry integrity | every PASS tool exists in the engine, has EN + ML name, purpose and parameter labels, and evidence |
| Interface | only PASS tools shown; search; studios; favourites/recents; file order with ↑ ↓; advanced settings folded; errors in plain words; cancel during start-up; automatic single retry when the engine fails to download; result sent to another tool; 20-file cap; nothing sent off the site and no POST during a job; no CSP violations |
| Malayalam and phones | language switch and memory; every interface string in both languages; tool names and descriptions in Malayalam; no horizontal scroll at 360 px; all touch targets ≥ 40 px |

## Defects found by these tests and fixed (not hidden)

1. Page numbers / watermark on pages with `/Rotate 90` or `270` were mirrored to the wrong edge (19 pt off-centre) — the 90° and 270° mappings were swapped.
2. Stamping pages that share a resources dictionary was quadratic and bloated the file (2,000 pages: 20 s).
3. Metadata removal left a non-standard `/Info` dictionary in the catalog.
4. A file with a PDF header but no readable page tree gave "something went wrong" instead of "damaged or not a PDF".
5. Blank pages inserted next to a rotated page did not inherit its rotation.
6. The page let merge accept up to 200 files although the free tier allows 20 per job.
7. Phone keyboards' en dash in "2–4" was rejected as a page range.

Test changes made after a failure were limited to fixing the tests themselves (fixture A4 is 595 pt =
209.9 mm, not 210 mm; free xref slots skipped when scanning objects; three timing races in the browser
harness). Each is commented in the test.

## Not covered (stated, not implied)

- Real phones and Windows PCs (UNVERIFIED — see `BENCHMARK-REPORT.md`).
- Firefox and Safari (only Chromium is installed here).
- Visual regression (pixel comparison of rendered pages) — Phase J.
- Signed PDFs, XFA forms, complex fonts and multilingual text in *inputs* — no fixture yet; operations copy
  page content unchanged, but signature invalidation warnings are not implemented (Sign Studio is DEFERRED).
- Decompression-bomb inputs (see `SECURITY-REPORT.md` #15).
- The 25 legacy live tools on print.tfix.in were not re-tested here; they are listed as UNVERIFIED.
