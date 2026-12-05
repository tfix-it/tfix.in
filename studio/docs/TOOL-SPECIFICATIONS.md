# CLUTCHPRINT AI Document Studio — tool specifications

_Generated from `studio/registry/CAPABILITY-MATRIX.json` (updated 2026-12-05) by `studio/tools/gen_specs.py`. Do not edit by hand._

## Status meanings

- **PASS** — Built and verified by automated tests in this repository (see evidence). Only PASS tools are shown in the studio.
- **FAIL** — Built but a required check fails. Hidden.
- **BLOCKED** — Cannot be built on the current infrastructure or without an approval/decision. Reason given.
- **UNVERIFIED** — Exists (usually the old live tool) but not re-verified to this standard.
- **DEFERRED** — Planned for a later phase. Not built.

## Limits (engineering targets, not public promises)

| Tier | File | Files per job | Pages per job | Total per job |
|---|---|---|---|---|
| free | 100 MB | 20 | 500 | 300 MB |
| pro | 500 MB | 200 | 5,000 | 2,048 MB |

Devices reporting ≤2 GB memory: 60 MB per file, 150 MB total. ≤4 GB: 400 MB total. (studio/engine/core.js limitsFor)

Engineering targets, not public promises. Pro is not sold yet (membership DEFERRED); every PASS tool is free.

## Summary

| Status | Tools |
|---|---|
| BLOCKED | 4 |
| DEFERRED | 32 |
| PASS | 15 |
| UNVERIFIED | 14 |

| Studio | PASS | Not yet released |
|---|---|---|
| PDF Master (PDF മാസ്റ്റർ) | 14 | 9 |
| Conversion Studio (ഫയൽ മാറ്റം സ്റ്റുഡിയോ) | 0 | 7 |
| PDF Editor (PDF എഡിറ്റർ) | 0 | 2 |
| Scanner & OCR (സ്കാനർ & OCR) | 0 | 4 |
| Document Intelligence (ഡോക്യുമെന്റ് ഇന്റലിജൻസ്) | 0 | 4 |
| Print Production (പ്രിന്റ് പ്രൊഡക്ഷൻ) | 0 | 6 |
| Photo Studio (ഫോട്ടോ സ്റ്റുഡിയോ) | 0 | 2 |
| Academic Studio (അക്കാദമിക് സ്റ്റുഡിയോ) | 0 | 1 |
| Business Studio (ബിസിനസ് സ്റ്റുഡിയോ) | 0 | 1 |
| ID Document Studio (ഐഡി ഡോക്യുമെന്റ് സ്റ്റുഡിയോ) | 0 | 2 |
| Legal Studio (ലീഗൽ സ്റ്റുഡിയോ) | 0 | 2 |
| Engineering Studio (എഞ്ചിനീയറിംഗ് സ്റ്റുഡിയോ) | 0 | 1 |
| Sign Studio (സൈൻ സ്റ്റുഡിയോ) | 0 | 2 |
| Privacy Shield & Compliance Lab (പ്രൈവസി ഷീൽഡ് & കംപ്ലയൻസ് ലാബ്) | 1 | 5 |
| Document Hub & Flow (ഡോക്യുമെന്റ് ഹബ് & ഫ്ലോ) | 0 | 1 |
| Developer API (ഡെവലപ്പർ API) | 0 | 1 |

## Released tools (PASS)

### `pdf.merge` — Merge PDFs (PDF-കൾ ഒന്നിച്ചു ചേർക്കുക)

- **Studio:** PDF Master
- **Purpose:** Join several PDFs into one, in the order you set.
- **Input:** pdf — 2 to 200 file(s)
- **Output:** pdf
- **Engine:** pdf-lib 1.17.1 (MIT) in a Web Worker, on the device
- **Privacy:** local-only · **Membership:** free
- **Maximum tested:** 4,500 pages; 2.9 MB input (studio/docs/benchmark-results.json (Node, build machine; phones UNVERIFIED))
- **Resources:** peak 139 MB, 1,514 ms at the maximum tested page count. Whole-process memory of Node on the build machine; browser tab memory will differ.

| Parameter | Meaning (EN) | Malayalam label |
|---|---|---|
| `outputName` · text · default `merged` | File name | ഫയലിന്റെ പേര് | _(advanced)_

**Fidelity and limitations**

- Builds a new document from the selected pages: bookmarks, form fields, the accessibility (tag) tree and named destinations of the source are not carried over, and the tool says so when the source had them.

**Security controls**

- Processed on the device: the document is not uploaded.
- Runs in a dedicated Web Worker; Cancel terminates it.
- Encrypted PDFs are refused, never decrypted or cracked.
- File size, file count, page count and page size limits enforced before work starts.

**Error conditions**

- `BAD_INPUT` — a setting is missing or out of range
- `BAD_PDF` — not a PDF, damaged, or no readable page tree
- `CANCELLED` — cancelled by the user
- `ENCRYPTED` — password-protected (never decrypted)
- `FAILED` — unexpected engine failure (input file unchanged)
- `PAGE_TOO_BIG` — a page side over 5.08 m (14,400 pt)
- `TOO_LARGE` — file or total size over the tier/device limit
- `TOO_MANY_FILES` — more files than the tool or tier allows
- `TOO_MANY_PAGES` — page count over the limit (input or result)

**Acceptance criteria**

- Pages appear in file order then page order.
- Every page keeps its physical size.
- Warns when bookmarks/forms/tags are not carried over.

**Evidence**

- `studio/tests/test_engine.py::test_merge_keeps_order_and_page_sizes_and_warns_about_bookmarks`
- `BENCHMARK: merge 2x and 9x 500 pages`

### `pdf.interleave` — Combine fronts and backs (മുൻ-പിൻ പേജുകൾ ഇടകലർത്തുക)

- **Studio:** PDF Master
- **Purpose:** Interleave a scan of the front sides with a scan of the back sides (1A, 1B, 2A, 2B …).
- **Input:** pdf — 2 to 2 file(s)
- **Output:** pdf
- **Engine:** pdf-lib 1.17.1 (MIT) in a Web Worker, on the device
- **Privacy:** local-only · **Membership:** free
- **Maximum tested:** 4,000 pages; 2.6 MB input (studio/docs/benchmark-results.json (Node, build machine; phones UNVERIFIED))
- **Resources:** peak 134 MB, 1,418 ms at the maximum tested page count. Whole-process memory of Node on the build machine; browser tab memory will differ.

| Parameter | Meaning (EN) | Malayalam label |
|---|---|---|
| `reverseSecond` · bool · default `True` | Back sides were scanned last page first | പിൻഭാഗം അവസാന പേജ് മുതൽ സ്കാൻ ചെയ്തു |

**Fidelity and limitations**

- Builds a new document from the selected pages: bookmarks, form fields, the accessibility (tag) tree and named destinations of the source are not carried over, and the tool says so when the source had them.

**Security controls**

- Processed on the device: the document is not uploaded.
- Runs in a dedicated Web Worker; Cancel terminates it.
- Encrypted PDFs are refused, never decrypted or cracked.
- File size, file count, page count and page size limits enforced before work starts.

**Error conditions**

- `BAD_INPUT` — a setting is missing or out of range
- `BAD_PDF` — not a PDF, damaged, or no readable page tree
- `CANCELLED` — cancelled by the user
- `ENCRYPTED` — password-protected (never decrypted)
- `FAILED` — unexpected engine failure (input file unchanged)
- `PAGE_TOO_BIG` — a page side over 5.08 m (14,400 pt)
- `TOO_LARGE` — file or total size over the tier/device limit
- `TOO_MANY_PAGES` — page count over the limit (input or result)

**Acceptance criteria**

- Order F1, B1, F2, B2 … (B reversed when asked).
- Uneven counts append the remainder and are reported.

**Evidence**

- `studio/tests/test_engine.py::test_interleave_fronts_and_reversed_backs`

### `pdf.split` — Split PDF (PDF വിഭജിക്കുക)

- **Studio:** PDF Master
- **Purpose:** Split into parts: every N pages, custom groups, or odd/even.
- **Input:** pdf — 1 to 1 file(s)
- **Output:** pdf (one per part, up to 500)
- **Engine:** pdf-lib 1.17.1 (MIT) in a Web Worker, on the device
- **Privacy:** local-only · **Membership:** free
- **Maximum tested:** 2,000 pages; 31.1 MB input (studio/docs/benchmark-results.json (Node, build machine; phones UNVERIFIED))
- **Resources:** peak 176 MB, 667 ms at the maximum tested page count. Whole-process memory of Node on the build machine; browser tab memory will differ.

| Parameter | Meaning (EN) | Malayalam label |
|---|---|---|
| `mode` · select · default `every` · options `every`, `groups`, `oddeven` | Split by | എങ്ങനെ വിഭജിക്കണം |
| `every` · int · default `1` · range 1–5000 | Pages per file | ഓരോ ഫയലിലും പേജുകൾ |
| `groups` · groups · default `1-2; 3-` | Groups — Separate files with ; e.g. 1-3; 4-6; 7- | ഗ്രൂപ്പുകൾ |

**Fidelity and limitations**

- Builds a new document from the selected pages: bookmarks, form fields, the accessibility (tag) tree and named destinations of the source are not carried over, and the tool says so when the source had them.

**Security controls**

- Processed on the device: the document is not uploaded.
- Runs in a dedicated Web Worker; Cancel terminates it.
- Encrypted PDFs are refused, never decrypted or cracked.
- File size, file count, page count and page size limits enforced before work starts.

**Error conditions**

- `BAD_INPUT` — a setting is missing or out of range
- `BAD_PDF` — not a PDF, damaged, or no readable page tree
- `BAD_RANGE` — page selection invalid or out of range
- `CANCELLED` — cancelled by the user
- `ENCRYPTED` — password-protected (never decrypted)
- `FAILED` — unexpected engine failure (input file unchanged)
- `PAGE_TOO_BIG` — a page side over 5.08 m (14,400 pt)
- `TOO_LARGE` — file or total size over the tier/device limit
- `TOO_MANY_PAGES` — page count over the limit (input or result)

**Acceptance criteria**

- Each part has exactly the pages asked for, in order.
- Files named name-part-01.pdf … or name-odd/-even.pdf.

**Evidence**

- `studio/tests/test_engine.py::test_split_every_groups_and_odd_even`

### `pdf.extract` — Extract pages (പേജുകൾ വേർതിരിച്ചെടുക്കുക)

- **Studio:** PDF Master
- **Purpose:** Make a new PDF from chosen pages, in the order typed.
- **Input:** pdf — 1 to 1 file(s)
- **Output:** pdf
- **Engine:** pdf-lib 1.17.1 (MIT) in a Web Worker, on the device
- **Privacy:** local-only · **Membership:** free
- **Maximum tested:** 2,000 pages; 31.1 MB input (studio/docs/benchmark-results.json (Node, build machine; phones UNVERIFIED))
- **Resources:** peak 143 MB, 408 ms at the maximum tested page count. Whole-process memory of Node on the build machine; browser tab memory will differ.

| Parameter | Meaning (EN) | Malayalam label |
|---|---|---|
| `pages` · pages · default `1` | Pages — e.g. 1-3, 5, 8-, odd, even, last. Empty = all pages. | പേജുകൾ |

**Fidelity and limitations**

- Builds a new document from the selected pages: bookmarks, form fields, the accessibility (tag) tree and named destinations of the source are not carried over, and the tool says so when the source had them.

**Security controls**

- Processed on the device: the document is not uploaded.
- Runs in a dedicated Web Worker; Cancel terminates it.
- Encrypted PDFs are refused, never decrypted or cracked.
- File size, file count, page count and page size limits enforced before work starts.

**Error conditions**

- `BAD_PDF` — not a PDF, damaged, or no readable page tree
- `BAD_RANGE` — page selection invalid or out of range
- `CANCELLED` — cancelled by the user
- `ENCRYPTED` — password-protected (never decrypted)
- `FAILED` — unexpected engine failure (input file unchanged)
- `PAGE_TOO_BIG` — a page side over 5.08 m (14,400 pt)
- `TOO_LARGE` — file or total size over the tier/device limit
- `TOO_MANY_PAGES` — page count over the limit (input or result)

**Acceptance criteria**

- Output pages = selection, in typed order.
- Out-of-range input is refused (BAD_RANGE), never clipped.

**Evidence**

- `studio/tests/test_engine.py::test_extract_delete_reorder_reverse_duplicate`
- `studio/tests/test_engine.py::test_reorder_must_list_every_page_once_and_delete_cannot_empty`
- `studio/tests/ranges.test.js`

### `pdf.delete` — Delete pages (പേജുകൾ നീക്കം ചെയ്യുക)

- **Studio:** PDF Master
- **Purpose:** Remove chosen pages.
- **Input:** pdf — 1 to 1 file(s)
- **Output:** pdf
- **Engine:** pdf-lib 1.17.1 (MIT) in a Web Worker, on the device
- **Privacy:** local-only · **Membership:** free
- **Maximum tested:** 2,000 pages; 31.1 MB input (studio/docs/benchmark-results.json (Node, build machine; phones UNVERIFIED))
- **Resources:** peak 144 MB, 431 ms at the maximum tested page count. Whole-process memory of Node on the build machine; browser tab memory will differ.

| Parameter | Meaning (EN) | Malayalam label |
|---|---|---|
| `pages` · pages · default `` | Pages to delete — e.g. 1-3, 5, 8-, odd, even, last. Empty = all pages. | നീക്കേണ്ട പേജുകൾ |

**Fidelity and limitations**

- Builds a new document from the selected pages: bookmarks, form fields, the accessibility (tag) tree and named destinations of the source are not carried over, and the tool says so when the source had them.

**Security controls**

- Processed on the device: the document is not uploaded.
- Runs in a dedicated Web Worker; Cancel terminates it.
- Encrypted PDFs are refused, never decrypted or cracked.
- File size, file count, page count and page size limits enforced before work starts.

**Error conditions**

- `BAD_PDF` — not a PDF, damaged, or no readable page tree
- `BAD_RANGE` — page selection invalid or out of range
- `CANCELLED` — cancelled by the user
- `ENCRYPTED` — password-protected (never decrypted)
- `FAILED` — unexpected engine failure (input file unchanged)
- `PAGE_TOO_BIG` — a page side over 5.08 m (14,400 pt)
- `TOO_LARGE` — file or total size over the tier/device limit
- `TOO_MANY_PAGES` — page count over the limit (input or result)

**Acceptance criteria**

- Remaining pages keep their order.
- Deleting every page is refused.

**Evidence**

- `studio/tests/test_engine.py::test_extract_delete_reorder_reverse_duplicate`
- `studio/tests/test_engine.py::test_reorder_must_list_every_page_once_and_delete_cannot_empty`

### `pdf.reorder` — Reorder pages (പേജ് ക്രമം മാറ്റുക)

- **Studio:** PDF Master
- **Purpose:** Put pages in a new order (each page listed exactly once).
- **Input:** pdf — 1 to 1 file(s)
- **Output:** pdf
- **Engine:** pdf-lib 1.17.1 (MIT) in a Web Worker, on the device
- **Privacy:** local-only · **Membership:** free
- **Maximum tested:** 2,000 pages; 31.1 MB input (studio/docs/benchmark-results.json (Node, build machine; phones UNVERIFIED))
- **Resources:** peak 176 MB, 608 ms at the maximum tested page count. Whole-process memory of Node on the build machine; browser tab memory will differ.

| Parameter | Meaning (EN) | Malayalam label |
|---|---|---|
| `order` · pages · default `` | New order — e.g. 3,1,2,4- | പുതിയ ക്രമം |

**Fidelity and limitations**

- Builds a new document from the selected pages: bookmarks, form fields, the accessibility (tag) tree and named destinations of the source are not carried over, and the tool says so when the source had them.

**Security controls**

- Processed on the device: the document is not uploaded.
- Runs in a dedicated Web Worker; Cancel terminates it.
- Encrypted PDFs are refused, never decrypted or cracked.
- File size, file count, page count and page size limits enforced before work starts.

**Error conditions**

- `BAD_PDF` — not a PDF, damaged, or no readable page tree
- `BAD_RANGE` — page selection invalid or out of range
- `CANCELLED` — cancelled by the user
- `ENCRYPTED` — password-protected (never decrypted)
- `FAILED` — unexpected engine failure (input file unchanged)
- `PAGE_TOO_BIG` — a page side over 5.08 m (14,400 pt)
- `TOO_LARGE` — file or total size over the tier/device limit
- `TOO_MANY_PAGES` — page count over the limit (input or result)

**Acceptance criteria**

- Output order = typed order.
- Missing or repeated pages are refused.

**Evidence**

- `studio/tests/test_engine.py::test_extract_delete_reorder_reverse_duplicate`
- `studio/tests/test_engine.py::test_reorder_must_list_every_page_once_and_delete_cannot_empty`

### `pdf.reverse` — Reverse page order (പേജ് ക്രമം തിരിക്കുക)

- **Studio:** PDF Master
- **Purpose:** Last page first.
- **Input:** pdf — 1 to 1 file(s)
- **Output:** pdf
- **Engine:** pdf-lib 1.17.1 (MIT) in a Web Worker, on the device
- **Privacy:** local-only · **Membership:** free
- **Maximum tested:** 2,000 pages; 31.1 MB input (studio/docs/benchmark-results.json (Node, build machine; phones UNVERIFIED))
- **Resources:** peak 174 MB, 626 ms at the maximum tested page count. Whole-process memory of Node on the build machine; browser tab memory will differ.

No settings.

**Fidelity and limitations**

- Builds a new document from the selected pages: bookmarks, form fields, the accessibility (tag) tree and named destinations of the source are not carried over, and the tool says so when the source had them.

**Security controls**

- Processed on the device: the document is not uploaded.
- Runs in a dedicated Web Worker; Cancel terminates it.
- Encrypted PDFs are refused, never decrypted or cracked.
- File size, file count, page count and page size limits enforced before work starts.

**Error conditions**

- `BAD_PDF` — not a PDF, damaged, or no readable page tree
- `CANCELLED` — cancelled by the user
- `ENCRYPTED` — password-protected (never decrypted)
- `FAILED` — unexpected engine failure (input file unchanged)
- `PAGE_TOO_BIG` — a page side over 5.08 m (14,400 pt)
- `TOO_LARGE` — file or total size over the tier/device limit
- `TOO_MANY_PAGES` — page count over the limit (input or result)

**Acceptance criteria**

- Output is the exact reverse.

**Evidence**

- `studio/tests/test_engine.py::test_extract_delete_reorder_reverse_duplicate`

### `pdf.duplicate` — Duplicate pages (പേജുകൾ പകർത്തുക)

- **Studio:** PDF Master
- **Purpose:** Repeat chosen pages right after themselves (1–50 copies).
- **Input:** pdf — 1 to 1 file(s)
- **Output:** pdf
- **Engine:** pdf-lib 1.17.1 (MIT) in a Web Worker, on the device
- **Privacy:** local-only · **Membership:** free
- **Maximum tested:** 2,000 pages; 31.1 MB input (studio/docs/benchmark-results.json (Node, build machine; phones UNVERIFIED))
- **Resources:** peak 175 MB, 639 ms at the maximum tested page count. Whole-process memory of Node on the build machine; browser tab memory will differ.

| Parameter | Meaning (EN) | Malayalam label |
|---|---|---|
| `pages` · pages · default `1` | Pages — e.g. 1-3, 5, 8-, odd, even, last. Empty = all pages. | പേജുകൾ |
| `copies` · int · default `1` · range 1–50 | Extra copies | അധിക പകർപ്പുകൾ |

**Fidelity and limitations**

- Builds a new document from the selected pages: bookmarks, form fields, the accessibility (tag) tree and named destinations of the source are not carried over, and the tool says so when the source had them.

**Security controls**

- Processed on the device: the document is not uploaded.
- Runs in a dedicated Web Worker; Cancel terminates it.
- Encrypted PDFs are refused, never decrypted or cracked.
- File size, file count, page count and page size limits enforced before work starts.

**Error conditions**

- `BAD_INPUT` — a setting is missing or out of range
- `BAD_PDF` — not a PDF, damaged, or no readable page tree
- `BAD_RANGE` — page selection invalid or out of range
- `CANCELLED` — cancelled by the user
- `ENCRYPTED` — password-protected (never decrypted)
- `FAILED` — unexpected engine failure (input file unchanged)
- `PAGE_TOO_BIG` — a page side over 5.08 m (14,400 pt)
- `TOO_LARGE` — file or total size over the tier/device limit
- `TOO_MANY_PAGES` — page count over the limit (input or result)

**Acceptance criteria**

- Each selected page is followed by the requested copies.

**Evidence**

- `studio/tests/test_engine.py::test_extract_delete_reorder_reverse_duplicate`

### `pdf.rotate` — Rotate pages (പേജുകൾ തിരിക്കുക)

- **Studio:** PDF Master
- **Purpose:** Turn chosen pages by 90, 180 or 270 degrees (adds to the current rotation).
- **Input:** pdf — 1 to 1 file(s)
- **Output:** pdf
- **Engine:** pdf-lib 1.17.1 (MIT) in a Web Worker, on the device
- **Privacy:** local-only · **Membership:** free
- **Maximum tested:** 2,000 pages; 31.1 MB input (studio/docs/benchmark-results.json (Node, build machine; phones UNVERIFIED))
- **Resources:** peak 144 MB, 506 ms at the maximum tested page count. Whole-process memory of Node on the build machine; browser tab memory will differ.

| Parameter | Meaning (EN) | Malayalam label |
|---|---|---|
| `pages` · pages · default `` | Pages — e.g. 1-3, 5, 8-, odd, even, last. Empty = all pages. | പേജുകൾ |
| `angle` · select · default `90` · options `90`, `180`, `270` | Turn | തിരിക്കേണ്ട കോൺ |

**Fidelity and limitations**

- Edits the original document in place: bookmarks, links, forms, annotations and tags are kept.

**Security controls**

- Processed on the device: the document is not uploaded.
- Runs in a dedicated Web Worker; Cancel terminates it.
- Encrypted PDFs are refused, never decrypted or cracked.
- File size, file count, page count and page size limits enforced before work starts.

**Error conditions**

- `BAD_INPUT` — a setting is missing or out of range
- `BAD_PDF` — not a PDF, damaged, or no readable page tree
- `BAD_RANGE` — page selection invalid or out of range
- `CANCELLED` — cancelled by the user
- `ENCRYPTED` — password-protected (never decrypted)
- `FAILED` — unexpected engine failure (input file unchanged)
- `PAGE_TOO_BIG` — a page side over 5.08 m (14,400 pt)
- `TOO_LARGE` — file or total size over the tier/device limit
- `TOO_MANY_PAGES` — page count over the limit (input or result)

**Acceptance criteria**

- Rotation is cumulative and lossless.
- Bookmarks, links and form fields kept.

**Evidence**

- `studio/tests/test_engine.py::test_rotate_in_place_keeps_bookmarks_links_and_forms`

### `pdf.insert_blank` — Insert blank pages (ശൂന്യ പേജ് ചേർക്കുക)

- **Studio:** PDF Master
- **Purpose:** Add 1–100 blank pages at a position.
- **Input:** pdf — 1 to 1 file(s)
- **Output:** pdf
- **Engine:** pdf-lib 1.17.1 (MIT) in a Web Worker, on the device
- **Privacy:** local-only · **Membership:** free
- **Maximum tested:** 2,000 pages; 31.1 MB input (studio/docs/benchmark-results.json (Node, build machine; phones UNVERIFIED))
- **Resources:** peak 143 MB, 482 ms at the maximum tested page count. Whole-process memory of Node on the build machine; browser tab memory will differ.

| Parameter | Meaning (EN) | Malayalam label |
|---|---|---|
| `after` · int · default `0` · range 0–5000 | After page (0 = at the start) | ഏത് പേജിന് ശേഷം (0 = തുടക്കത്തിൽ) |
| `count` · int · default `1` · range 1–100 | How many | എത്ര എണ്ണം |
| `size` · select · default `same` · options `same`, `A4`, `A3`, `Letter`, `Legal` | Size | വലുപ്പം | _(advanced)_

**Fidelity and limitations**

- Edits the original document in place: bookmarks, links, forms, annotations and tags are kept.

**Security controls**

- Processed on the device: the document is not uploaded.
- Runs in a dedicated Web Worker; Cancel terminates it.
- Encrypted PDFs are refused, never decrypted or cracked.
- File size, file count, page count and page size limits enforced before work starts.

**Error conditions**

- `BAD_INPUT` — a setting is missing or out of range
- `BAD_PDF` — not a PDF, damaged, or no readable page tree
- `CANCELLED` — cancelled by the user
- `ENCRYPTED` — password-protected (never decrypted)
- `FAILED` — unexpected engine failure (input file unchanged)
- `PAGE_TOO_BIG` — a page side over 5.08 m (14,400 pt)
- `TOO_LARGE` — file or total size over the tier/device limit
- `TOO_MANY_PAGES` — page count over the limit (input or result)

**Acceptance criteria**

- Blank pages match the neighbour size and orientation unless a size is chosen.

**Evidence**

- `studio/tests/test_engine.py::test_insert_blank_pages_match_the_neighbour_size`

### `pdf.page_numbers` — Add page numbers (പേജ് നമ്പറുകൾ ചേർക്കുക)

- **Studio:** PDF Master
- **Purpose:** Print page numbers, upright as the reader sees each page (rotated pages too).
- **Input:** pdf — 1 to 1 file(s)
- **Output:** pdf
- **Engine:** pdf-lib 1.17.1 (MIT) in a Web Worker, on the device
- **Privacy:** local-only · **Membership:** free
- **Maximum tested:** 2,000 pages; 31.1 MB input (studio/docs/benchmark-results.json (Node, build machine; phones UNVERIFIED))
- **Resources:** peak 160 MB, 934 ms at the maximum tested page count. Whole-process memory of Node on the build machine; browser tab memory will differ.

| Parameter | Meaning (EN) | Malayalam label |
|---|---|---|
| `position` · select · default `bottom-center` · options `bottom-center`, `bottom-right`, `bottom-left`, `top-center`, `top-right`, `top-left` | Position | സ്ഥാനം |
| `format` · text · default `{n}` | Format — {n} = number, {total} = last number. e.g. Page {n} of {total} | രൂപം |
| `skipFirst` · bool · default `False` | No number on the first page (cover) | ആദ്യ പേജിൽ (കവർ) നമ്പർ വേണ്ട |
| `start` · int · default `1` · range 0–100000 | Start at | തുടങ്ങുന്ന നമ്പർ | _(advanced)_
| `fontSize` · number · default `10` · range 6–48 | Size (pt) | വലുപ്പം (pt) | _(advanced)_
| `marginMm` · number · default `10` · range 3–50 | Distance from edge (mm) | അരികിൽ നിന്നുള്ള ദൂരം (mm) | _(advanced)_
| `pages` · pages · default `` | Pages to number — e.g. 1-3, 5, 8-, odd, even, last. Empty = all pages. | നമ്പർ ഇടേണ്ട പേജുകൾ | _(advanced)_

**Fidelity and limitations**

- Edits the original document in place: bookmarks, links, forms, annotations and tags are kept.
- Uses the standard Helvetica font (not embedded); Malayalam numerals need an embedded font (DEFERRED).

**Security controls**

- Processed on the device: the document is not uploaded.
- Runs in a dedicated Web Worker; Cancel terminates it.
- Encrypted PDFs are refused, never decrypted or cracked.
- File size, file count, page count and page size limits enforced before work starts.

**Error conditions**

- `BAD_INPUT` — a setting is missing or out of range
- `BAD_PDF` — not a PDF, damaged, or no readable page tree
- `BAD_RANGE` — page selection invalid or out of range
- `CANCELLED` — cancelled by the user
- `ENCRYPTED` — password-protected (never decrypted)
- `FAILED` — unexpected engine failure (input file unchanged)
- `PAGE_TOO_BIG` — a page side over 5.08 m (14,400 pt)
- `TOO_LARGE` — file or total size over the tier/device limit
- `TOO_MANY_PAGES` — page count over the limit (input or result)

**Acceptance criteria**

- Number is centred/aligned on the page as displayed, for 0/90/180/270 rotations.
- {total} equals the last number printed.
- Latin digits and symbols only; other scripts refused with a clear message.

**Evidence**

- `studio/tests/test_engine.py::test_page_numbers_sit_bottom_centre_as_the_reader_sees_the_page`
- `studio/tests/test_engine.py::test_stamping_pages_that_share_resources_adds_one_font_not_one_per_page`

### `pdf.watermark_text` — Text watermark (വാട്ടർമാർക്ക് ചേർക്കുക)

- **Studio:** PDF Master
- **Purpose:** Stamp a diagonal text mark across pages.
- **Input:** pdf — 1 to 1 file(s)
- **Output:** pdf
- **Engine:** pdf-lib 1.17.1 (MIT) in a Web Worker, on the device
- **Privacy:** local-only · **Membership:** free
- **Maximum tested:** 2,000 pages; 31.1 MB input (studio/docs/benchmark-results.json (Node, build machine; phones UNVERIFIED))
- **Resources:** peak 159 MB, 900 ms at the maximum tested page count. Whole-process memory of Node on the build machine; browser tab memory will differ.

| Parameter | Meaning (EN) | Malayalam label |
|---|---|---|
| `text` · text · default `COPY` | Text | വാചകം |
| `opacity` · number · default `0.2` · range 0.05–1 | Opacity | തെളിച്ചം | _(advanced)_
| `angle` · number · default `45` · range -90–90 | Angle (°) | കോൺ (°) | _(advanced)_
| `pages` · pages · default `` | Pages — e.g. 1-3, 5, 8-, odd, even, last. Empty = all pages. | പേജുകൾ | _(advanced)_

**Fidelity and limitations**

- Edits the original document in place: bookmarks, links, forms, annotations and tags are kept.
- A visual mark only: removable with editing software. Latin text only for now (Malayalam needs an embedded font — DEFERRED).

**Security controls**

- Processed on the device: the document is not uploaded.
- Runs in a dedicated Web Worker; Cancel terminates it.
- Encrypted PDFs are refused, never decrypted or cracked.
- File size, file count, page count and page size limits enforced before work starts.

**Error conditions**

- `BAD_INPUT` — a setting is missing or out of range
- `BAD_PDF` — not a PDF, damaged, or no readable page tree
- `BAD_RANGE` — page selection invalid or out of range
- `CANCELLED` — cancelled by the user
- `ENCRYPTED` — password-protected (never decrypted)
- `FAILED` — unexpected engine failure (input file unchanged)
- `PAGE_TOO_BIG` — a page side over 5.08 m (14,400 pt)
- `TOO_LARGE` — file or total size over the tier/device limit
- `TOO_MANY_PAGES` — page count over the limit (input or result)

**Acceptance criteria**

- Mark is centred on every selected page as displayed.
- One shared font and transparency object, however many pages.
- States that a watermark is a visual mark and removable.

**Evidence**

- `studio/tests/test_engine.py::test_watermark_and_its_limits`
- `studio/tests/test_engine.py::test_stamping_pages_that_share_resources_adds_one_font_not_one_per_page`

### `pdf.metadata_strip` — Remove hidden information (മറഞ്ഞ വിവരങ്ങൾ നീക്കുക)

- **Studio:** Privacy Shield & Compliance Lab
- **Purpose:** Delete the document information (author, title, software…), XMP metadata and app-private data, and write a fresh file with no earlier revisions.
- **Input:** pdf — 1 to 1 file(s)
- **Output:** pdf
- **Engine:** pdf-lib 1.17.1 (MIT) in a Web Worker, on the device
- **Privacy:** local-only · **Membership:** free
- **Maximum tested:** 2,000 pages; 31.1 MB input (studio/docs/benchmark-results.json (Node, build machine; phones UNVERIFIED))
- **Resources:** peak 144 MB, 470 ms at the maximum tested page count. Whole-process memory of Node on the build machine; browser tab memory will differ.

No settings.

**Fidelity and limitations**

- Page content (text, images, comments) is not changed: this is not redaction.
- Attachments and JavaScript are not removed yet (sanitisation DEFERRED).

**Security controls**

- Processed on the device: the document is not uploaded.
- Runs in a dedicated Web Worker; Cancel terminates it.
- Encrypted PDFs are refused, never decrypted or cracked.
- File size, file count, page count and page size limits enforced before work starts.

**Error conditions**

- `BAD_PDF` — not a PDF, damaged, or no readable page tree
- `CANCELLED` — cancelled by the user
- `ENCRYPTED` — password-protected (never decrypted)
- `FAILED` — unexpected engine failure (input file unchanged)
- `PAGE_TOO_BIG` — a page side over 5.08 m (14,400 pt)
- `TOO_LARGE` — file or total size over the tier/device limit
- `TOO_MANY_PAGES` — page count over the limit (input or result)

**Acceptance criteria**

- Old author/title/XMP strings absent from the output bytes, including compressed objects.
- Pages unchanged.
- Report lists what was removed.

**Evidence**

- `studio/tests/test_engine.py::test_metadata_removal_leaves_no_trace_in_the_bytes`

### `pdf.optimise_lossless` — Optimise (no quality loss) (ഗുണം കുറയാതെ ചുരുക്കുക)

- **Studio:** PDF Master
- **Purpose:** Re-save with compressed object streams and without unused objects. Never makes the file bigger.
- **Input:** pdf — 1 to 1 file(s)
- **Output:** pdf
- **Engine:** pdf-lib 1.17.1 (MIT) in a Web Worker, on the device
- **Privacy:** local-only · **Membership:** free
- **Maximum tested:** 2,000 pages; 31.1 MB input (studio/docs/benchmark-results.json (Node, build machine; phones UNVERIFIED))
- **Resources:** peak 144 MB, 470 ms at the maximum tested page count. Whole-process memory of Node on the build machine; browser tab memory will differ.

No settings.

**Fidelity and limitations**

- Images are not recompressed (that is lossy compression, a separate tool — DEFERRED). Savings are usually small for already-optimised files.

**Security controls**

- Processed on the device: the document is not uploaded.
- Runs in a dedicated Web Worker; Cancel terminates it.
- Encrypted PDFs are refused, never decrypted or cracked.
- File size, file count, page count and page size limits enforced before work starts.

**Error conditions**

- `BAD_PDF` — not a PDF, damaged, or no readable page tree
- `CANCELLED` — cancelled by the user
- `ENCRYPTED` — password-protected (never decrypted)
- `FAILED` — unexpected engine failure (input file unchanged)
- `PAGE_TOO_BIG` — a page side over 5.08 m (14,400 pt)
- `TOO_LARGE` — file or total size over the tier/device limit
- `TOO_MANY_PAGES` — page count over the limit (input or result)

**Acceptance criteria**

- Output ≤ input size; identical pages and text.
- Returns the original when it cannot be made smaller.

**Evidence**

- `studio/tests/test_engine.py::test_lossless_optimise_never_grows_the_file_or_changes_pages`

### `pdf.inspect` — Document details (PDF വിവരങ്ങൾ പരിശോധിക്കുക)

- **Studio:** PDF Master
- **Purpose:** Show PDF version, page count, page sizes in mm, rotation, mixed sizes, bookmarks, forms, tags and metadata presence.
- **Input:** pdf — 1 to 1 file(s)
- **Output:** report
- **Engine:** pdf-lib 1.17.1 (MIT) in a Web Worker, on the device
- **Privacy:** local-only · **Membership:** free
- **Maximum tested:** 2,000 pages; 31.1 MB input (studio/docs/benchmark-results.json (Node, build machine; phones UNVERIFIED))
- **Resources:** peak 109 MB, 173 ms at the maximum tested page count. Whole-process memory of Node on the build machine; browser tab memory will differ.

No settings.

**Fidelity and limitations**

- Read-only.

**Security controls**

- Processed on the device: the document is not uploaded.
- Runs in a dedicated Web Worker; Cancel terminates it.
- Encrypted PDFs are refused, never decrypted or cracked.
- File size, file count, page count and page size limits enforced before work starts.

**Error conditions**

- `BAD_PDF` — not a PDF, damaged, or no readable page tree
- `CANCELLED` — cancelled by the user
- `ENCRYPTED` — password-protected (never decrypted)
- `FAILED` — unexpected engine failure (input file unchanged)
- `PAGE_TOO_BIG` — a page side over 5.08 m (14,400 pt)
- `TOO_LARGE` — file or total size over the tier/device limit
- `TOO_MANY_PAGES` — page count over the limit (input or result)

**Acceptance criteria**

- Page sizes reported in mm to 0.1 mm.
- Flags mixed sizes, bookmarks, forms, tags.

**Evidence**

- `studio/tests/test_engine.py::test_inspect_reports_structure`

## Not released: legacy, roadmap and blocked items

| ID | Studio | Status | Name | Reason / plan |
|---|---|---|---|---|
| `pdf.crop` | pdf-master | DEFERRED | Crop pages (crop/trim box) | Phase D. Box-only, lossless. (phase D; engine: pdf-lib; live tool `crop`) |
| `pdf.resize` | pdf-master | DEFERRED | Resize pages to a paper size | Phase D. Scale content onto A4/A3 etc. via form XObjects. (phase D; engine: pdf-lib; live tool `resize`) |
| `pdf.margins` | pdf-master | UNVERIFIED | Add margins | Live on print.tfix.in in the old single-file tool page (pdf-tools.js); not yet ported to the new engine or re-verified to this standard. (live tool `margins`) |
| `pdf.compress_lossy` | pdf-master | DEFERRED | Compress (smaller, some quality loss) | Phase D. Must recompress images only (keep text as text), offer resolution/quality/colour controls and never promise an exact target size. The live version turns pages into pictures: text is no longer searchable or selectable, and it does not say so. (phase D; engine: pdf-lib + canvas image re-encode; live tool `compress`) |
| `pdf.repair` | pdf-master | DEFERRED | Repair damaged PDF | Needs qpdf (WebAssembly build). Licence Apache-2.0: compatible, review pending. (phase D; engine: qpdf-wasm) |
| `pdf.bookmarks` | pdf-master | DEFERRED | Edit bookmarks / split by bookmark | Phase D. Carry outlines through rebuild operations first. (phase D; engine: pdf-lib) |
| `pdf.attachments` | pdf-master | DEFERRED | Manage attachments | Phase D. (phase D; engine: pdf-lib) |
| `pdf.grayscale` | pdf-master | UNVERIFIED | Grayscale PDF | Live on print.tfix.in in the old single-file tool page (pdf-tools.js); not yet ported to the new engine or re-verified to this standard. The live version turns pages into pictures: text is no longer searchable or selectable, and it does not say so. (live tool `grayscale`) |
| `pdf.cover` | pdf-master | UNVERIFIED | Add a cover page | Live on print.tfix.in in the old single-file tool page (pdf-tools.js); not yet ported to the new engine or re-verified to this standard. (live tool `cover`) |
| `convert.office_to_pdf` | conversion | BLOCKED | Word / Excel / PowerPoint / ODF to PDF | Needs LibreOffice (MPL-2.0). Hostinger shared hosting cannot run it (no long-running executables). Needs a separate worker server, which is paid infrastructure and needs your approval. Today the shop PC converts at the counter. (phase G; engine: LibreOffice headless (server)) |
| `convert.pdf_to_office` | conversion | BLOCKED | PDF to Word / Excel / PowerPoint | No suitable permissively licensed engine verified. Raster pages must never be presented as editable content. (phase G) |
| `convert.images_to_pdf` | conversion | UNVERIFIED | Images to PDF | Live on print.tfix.in in the old single-file tool page (pdf-tools.js); not yet ported to the new engine or re-verified to this standard. (live tool `img2pdf`) |
| `convert.pdf_to_images` | conversion | UNVERIFIED | PDF to JPG | Live on print.tfix.in in the old single-file tool page (pdf-tools.js); not yet ported to the new engine or re-verified to this standard. (live tool `pdf2jpg`) |
| `convert.pdf_to_text` | conversion | DEFERRED | PDF to text / JSON | Phase G, using PDF.js text extraction (Apache-2.0). (phase G; engine: PDF.js) |
| `convert.html_md_to_pdf` | conversion | DEFERRED | HTML / Markdown to PDF | Phase G. (phase G) |
| `convert.epub_svg_cad` | conversion | DEFERRED | EPUB, SVG and CAD to PDF | Phase G/H; CAD formats need a licensed engine review. (phase G) |
| `editor.workspace` | editor | DEFERRED | Full editor (tabs, thumbnails, zoom, annotate, forms, undo) | Phase G. Overlay text will be labelled as an overlay, not as editing of original text. (phase G; engine: PDF.js + pdf-lib) |
| `editor.form_fill_flatten` | editor | DEFERRED | Fill and flatten forms | Phase G. XFA forms will be refused safely. (phase G; engine: pdf-lib) |
| `ocr.scan` | ocr-scanner | UNVERIFIED | Phone scan to PDF | Live on print.tfix.in in the old single-file tool page (pdf-tools.js); not yet ported to the new engine or re-verified to this standard. The live version turns pages into pictures: text is no longer searchable or selectable, and it does not say so. (expected for a scan, but no OCR text layer yet). (live tool `scanpdf`) |
| `ocr.camera` | ocr-scanner | UNVERIFIED | Camera capture | Live on print.tfix.in in the old single-file tool page (pdf-tools.js); not yet ported to the new engine or re-verified to this standard. (live tool `camera`) |
| `ocr.recognise` | ocr-scanner | DEFERRED | OCR: searchable PDF (English, Malayalam, Hindi, Tamil) | Phase G with tesseract.js (Apache-2.0). Malayalam accuracy must be measured before release; results will show confidence and never claim perfect accuracy. (phase G; engine: tesseract.js) |
| `ocr.perspective` | ocr-scanner | DEFERRED | Edge detection, perspective and deskew | Phase G with OpenCV.js (Apache-2.0). (phase G; engine: OpenCV.js) |
| `intel.blank_pages` | intelligence | UNVERIFIED | Find and remove blank pages | Live on print.tfix.in in the old single-file tool page (pdf-tools.js); not yet ported to the new engine or re-verified to this standard. The live version turns pages into pictures: text is no longer searchable or selectable, and it does not say so. (live tool `blankclean`) |
| `intel.duplicates_orientation` | intelligence | DEFERRED | Duplicate, upside-down and skewed page checks | Phase E, rendered with PDF.js on the device. (phase E; engine: PDF.js) |
| `intel.print_readiness` | intelligence | DEFERRED | Print-readiness score and paper-saving tips | Phase E; must use the real T Print price rules. (phase E) |
| `intel.ai_qa` | intelligence | DEFERRED | Summaries and questions about a document (AI) | Optional; only with informed consent before any upload to an AI service; answers must cite pages. (phase G) |
| `print.nup` | print-production | UNVERIFIED | N-up (2/4 per sheet) | Live on print.tfix.in in the old single-file tool page (pdf-tools.js); not yet ported to the new engine or re-verified to this standard. (live tool `nup`) |
| `print.booklet` | print-production | UNVERIFIED | Booklet | Live on print.tfix.in in the old single-file tool page (pdf-tools.js); not yet ported to the new engine or re-verified to this standard. (live tool `booklet`) |
| `print.imposition` | print-production | DEFERRED | Imposition: cut-and-stack, business cards, poster tiling, creep, marks | Phase E, vector (no rasterising), with visual preview. (phase E; engine: pdf-lib) |
| `print.preflight` | print-production | DEFERRED | Preflight: fonts, image resolution, colour, boxes | Phase E. (phase E; engine: PDF.js + pdf-lib) |
| `print.pdfx_validate` | print-production | BLOCKED | PDF/X validation | No independent open-source PDF/X validator verified (veraPDF covers PDF/A and PDF/UA). Will never claim compliance from a header field. (phase I) |
| `print.send_to_order` | print-production | DEFERRED | Send result to a CLUTCHPRINT print order | Needs a change to print.tfix.in (live site) — waiting for your approval. Payment-before-printing stays as is. (phase E) |
| `photo.grid` | photo | UNVERIFIED | Photo grid / contact sheet | Live on print.tfix.in in the old single-file tool page (pdf-tools.js); not yet ported to the new engine or re-verified to this standard. (live tool `photogrid`) |
| `photo.crop` | photo | UNVERIFIED | Photo crop | Live on print.tfix.in in the old single-file tool page (pdf-tools.js); not yet ported to the new engine or re-verified to this standard. (live tool `imgcrop`) |
| `id.passport` | identity | UNVERIFIED | Passport-size photos | Live on print.tfix.in in the old single-file tool page (pdf-tools.js); not yet ported to the new engine or re-verified to this standard. (live tool `passport`) |
| `id.card` | identity | UNVERIFIED | ID card front and back on one page | Live on print.tfix.in in the old single-file tool page (pdf-tools.js); not yet ported to the new engine or re-verified to this standard. (live tool `idcard`) |
| `academic.workflows` | academic | DEFERRED | Assignment formatting, notes, thesis tools | Phase H, built from engine operations + Flow. (phase H) |
| `business.workflows` | business | DEFERRED | Invoices, quotations, bulk documents | Phase H. (phase H) |
| `legal.bates` | legal | DEFERRED | Bates numbering and evidence index | Phase H; reuses the page-number stamper. (phase H; engine: pdf-lib) |
| `legal.compare` | legal | DEFERRED | Document comparison | Phase H. (phase H) |
| `engineering.calibrated` | engineering | DEFERRED | Calibrated drawing output and large format | Phase H. (phase H) |
| `sign.visual` | sign | DEFERRED | Visual signature (image/drawn) | Phase H. Will be labelled as a visual signature, not a digital signature. (phase H; engine: pdf-lib) |
| `sign.digital` | sign | BLOCKED | Certificate-based digital signature (PAdES) | Needs certificate handling and an independent validator; no engine reviewed yet. (phase I) |
| `privacy.encrypt` | privacy | DEFERRED | Password-protect (AES-256) | pdf-lib cannot encrypt. Needs qpdf WebAssembly (Apache-2.0) — licence compatible, integration and review pending. (phase I; engine: qpdf-wasm) |
| `privacy.unlock` | privacy | DEFERRED | Remove a password you know | Same engine as encryption. Only with the correct password — no cracking. (phase I; engine: qpdf-wasm) |
| `privacy.redact` | privacy | DEFERRED | Permanent redaction | Phase I. Must remove the underlying text/images and earlier revisions and be verified by extraction; a black box overlay is not redaction. (phase I) |
| `privacy.sanitise` | privacy | DEFERRED | Remove JavaScript, attachments and active content | Phase I. (phase I; engine: pdf-lib) |
| `privacy.pdfa_validate` | privacy | DEFERRED | PDF/A and PDF/UA validation | veraPDF (GPL-3/MPL-2 dual) as a separate server tool: needs a server that can run Java — BLOCKED on shared hosting until verified. (phase I; engine: veraPDF) |
| `flow.sequences` | hub-flow | DEFERRED | CLUTCHPRINT Flow (saved sequences, batch) | Phase G. The engine registry already gives every operation one interface to chain. (phase G) |
| `api.public` | developer-api | DEFERRED | Developer API | Needs server processing capacity that shared hosting does not provide; no paid infrastructure without approval. (phase J) |

## Platform features

| ID | Status | Feature | Evidence / reason |
|---|---|---|---|
| `ui.workspace` | PASS | Studio workspace: tool directory, search, studios, file picker, progress, cancel, download, send to another tool | studio/tests/ui.test.js |
| `ui.languages` | PASS | English and Malayalam | studio/tests/ui.test.js (malayalam test) |
| `engine.worker` | PASS | Processing in a Web Worker with cancel and progress | studio/tests/ui.test.js |
| `engine.limits` | PASS | Free/Pro limits, adjusted down on low-memory devices | studio/tests/test_engine.py::test_encrypted_damaged_and_oversized_inputs_are_refused_safely |
| `membership.annual` | DEFERRED | Annual membership (₹199 founding / ₹299) | Phase F: design in SUBSCRIPTION-SPECIFICATIONS.md. Needs secure sign-in first (no OTP in this phase). |
| `device.benchmarks` | UNVERIFIED | Benchmarks on Android phones and Windows PCs | Measured on the build machine only; real-device runs need the devices. |
| `ui.recents_favourites` | PASS | Recent and favourite tools (stored on this device only) | studio/tests/ui.test.js |
