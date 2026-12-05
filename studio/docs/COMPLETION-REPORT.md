# CLUTCHPRINT AI Document Studio — completion report (Phases A–C)

2026-12-05 · T FIX® CUSAT · branch `claude/hostinger-plugin-install-onz3i1` · **deployed to print.tfix.in/studio/ on 2026-12-05**

## In one paragraph

The mission asked for 16 studios, a full document engine, annual membership and more, in ten phases, and
said not to build hundreds of half-finished tools at once. This delivery completes **Phases A–C** properly:
an audit of the current tools, the shared engine and registry that every later studio plugs into, and
**15 PDF operations that are built, independently verified and benchmarked**, inside a new English/
Malayalam studio page that runs entirely on the customer's device. Everything else is listed honestly in
the registry as UNVERIFIED (the old live tools), DEFERRED (planned, with the phase) or BLOCKED (with the
reason). The live sites, databases and the T Print PC were not touched.

## Phase status

| Phase | Scope | Status |
|---|---|---|
| A | Audit existing site and PDF tools | **Done** — 25 live tools in one 73 KB file on the main thread; 5 of them turn pages into pictures without saying so; no cancel, no shared range parser |
| B | Shared architecture and capability registry | **Done** — `PROCESSING-ARCHITECTURE.md`, `registry/CAPABILITY-MATRIX.json`, generated `TOOL-SPECIFICATIONS.md` |
| C | Foundational PDF operations and mobile workspace | **Done** — 15 operations PASS; studio page PASS |
| D | High-performance local processing (lossy compression, crop/resize, OPFS, qpdf) | Not started |
| E | Print production and document intelligence | Not started |
| F | Annual membership and entitlements | **Design only** — `SUBSCRIPTION-SPECIFICATIONS.md`, proposed SQL (validated on MariaDB, not applied) |
| G | OCR, conversion, editor, Flow | Not started |
| H | Specialist studios | Not started |
| I | Security and standards validation | Partly: security report for what exists |
| J | Independent QA, device benchmarks, release | Not started |

## Every feature, classified

### PASS — built and verified (shown in the studio)

| Tool | Studio |
|---|---|
| Merge PDFs · Combine fronts and backs · Split (every N / groups / odd-even) · Extract · Delete · Reorder · Reverse · Duplicate · Rotate · Insert blank pages · Page numbers · Text watermark · Optimise without quality loss · Document details | PDF Master |
| Remove hidden information | Privacy Shield |

| Platform feature | Status |
|---|---|
| Studio page: search, studios, favourites, recents, file order, basic + advanced settings, progress, cancel, download, send to another tool | PASS |
| English and Malayalam | PASS |
| Web Worker per job, cancel, one automatic retry if the engine fails to download | PASS |
| Free/Pro limits with low-memory device adjustment | PASS |
| "Nothing is uploaded" enforced by Content-Security-Policy and tested | PASS |

### UNVERIFIED — exist on the live site, not re-verified to this standard (14)

margins, grayscale\*, cover page, images to PDF, PDF to JPG\*, phone scan\*, camera, blank-page removal\*,
N-up, booklet, photo grid, photo crop, passport photos, ID card. (\* turn pages into pictures: text stops
being searchable.) Not yet registered as separate entries: the live merge/split/extract/delete/reorder/
rotate/numbers/watermark/compress/resize/crop, which the new engine replaces or will replace.

### DEFERRED — planned, not built (32)

Crop, resize, lossy compression (images only, never an exact-size promise), repair, bookmarks, attachments ·
PDF to text, HTML/Markdown, EPUB/SVG/CAD · editor, form fill/flatten · OCR (EN/ML/HI/TA), perspective/deskew ·
duplicate/orientation checks, print-readiness score, AI questions (consent first) · imposition, preflight,
send to print order · academic, business, legal (Bates, comparison), engineering workflows · visual signature ·
encryption (AES-256), remove a known password, permanent redaction, active-content removal, PDF/A validation ·
Flow · Developer API · membership.

### BLOCKED — cannot be done now, with reason (4)

| Item | Reason |
|---|---|
| Word/Excel/PowerPoint → PDF | Needs LibreOffice on a server; shared hosting cannot run it; a worker server is paid infrastructure (needs your approval). The shop PC still converts at the counter. |
| PDF → Word/Excel/PowerPoint | No permissively licensed engine verified |
| PDF/X validation | No independent open-source validator verified |
| Certificate digital signatures (PAdES) | Certificate handling and an independent validator not available yet |

### FAIL

None. Seven defects found during verification were fixed (list in `TEST-REPORT.md`).

### UNVERIFIED platform items

Benchmarks on real Android phones and Windows PCs; Firefox and Safari; decompression-bomb inputs.

## Deliverables

| Required | Where |
|---|---|
| Frontend source | `studio/index.html`, `studio/app/` |
| Backend source changes | None needed (static); membership backend is Phase F |
| Shared processing engine | `studio/engine/` |
| TOOL-SPECIFICATIONS.md | `studio/docs/` (generated) |
| CAPABILITY-MATRIX.json | `studio/registry/` |
| PROCESSING-ARCHITECTURE.md · BENCHMARK-REPORT.md · SUBSCRIPTION-SPECIFICATIONS.md · LICENSING-REGISTER.md · SECURITY-REPORT.md · TEST-REPORT.md | `studio/docs/` |
| Database migration scripts | `studio/docs/migrations/2027-01-membership.PROPOSED.sql` (proposal) |
| Deployment and rollback | `studio/docs/DEPLOY.md` |

## Decisions waiting for you

1. ~~Deploy the studio~~ — done 2026-12-05. Still open: whether to link it from the print.tfix.in main page.
2. **T Print and PyMuPDF (AGPL-3.0)**: buy a commercial licence, replace it with permissive libraries, or accept — see `LICENSING-REGISTER.md` §5.
3. **Membership**: passkey sign-in, founding offer rules, refund window, founders' renewal price, rewards and GST receipts — see `SUBSCRIPTION-SPECIFICATIONS.md`.
4. **Office conversion online** needs a small paid server; until then it stays at the counter.

## Still open from earlier work (unchanged by this phase)

- CLUTCH Rewards claim: built and tested, **not deployed** (Hostinger connector needs re-authorising, or upload `rewards-deploy-e6e9f75.zip` by hand).
- Shop PC: copy the updated `cloud_sync.py` and `print_service.py` to `C:\TPrint\app`.
