# Document Studio — benchmark report

2026-12-05 · raw data: `studio/docs/benchmark-results.json` · reproduce: `python studio/tests/bench.py`

## What was measured, and what was not

| Environment | Status |
|---|---|
| Build machine: Node 22.23, 4 vCPU Intel Xeon 2.1 GHz, 15 GB RAM, Linux | **Measured** (below) |
| Desktop Chromium on the same machine (browser tests) | Jobs complete; timings not recorded separately |
| Affordable Android phone (2–3 GB RAM) | **UNVERIFIED** — needs the device |
| Mid-range Android phone | **UNVERIFIED** |
| Ordinary Windows PC | **UNVERIFIED** |

The engine in the page is the same code as here (pdf-lib in a Web Worker instead of Node), but a phone's
CPU is several times slower and its memory budget per tab is much smaller. **These numbers are not phone
numbers and must not be advertised.** Memory is the whole Node process (about 45 MB is Node itself).

## Inputs

- `t10`, `t500`, `t2000`: text pages (a heading and a paragraph each), deduplicated and compressed by
  MuPDF — the case where all pages share one resources dictionary.
- `img40`: 40 pages each holding an incompressible (random) image, 31 MB — a stand-in for phone scans.

## Single-file operations (time · peak memory, pro tier limits)

| Operation | 10 pages, 0.01 MB | 500 pages, 0.33 MB | 2,000 pages, 1.3 MB | 40 scan-like pages, 31 MB |
|---|---|---|---|---|
| `pdf.delete` | 0.02 s · 47 MB | 0.13 s · 62 MB | 0.43 s · 88 MB | 0.17 s · 144 MB |
| `pdf.duplicate` | 0.02 s · 48 MB | 0.20 s · 66 MB | 0.64 s · 110 MB | 0.45 s · 175 MB |
| `pdf.extract` | 0.02 s · 46 MB | 0.13 s · 62 MB | 0.41 s · 88 MB | 0.12 s · 143 MB |
| `pdf.insert_blank` | 0.02 s · 47 MB | 0.15 s · 62 MB | 0.48 s · 85 MB | 0.26 s · 143 MB |
| `pdf.inspect` | 0.01 s · 47 MB | 0.06 s · 59 MB | 0.17 s · 75 MB | 0.05 s · 109 MB |
| `pdf.metadata_strip` | 0.01 s · 48 MB | 0.17 s · 64 MB | 0.47 s · 84 MB | 0.22 s · 144 MB |
| `pdf.optimise_lossless` | 0.02 s · 47 MB | 0.16 s · 63 MB | 0.47 s · 85 MB | 0.13 s · 144 MB |
| `pdf.page_numbers` | 0.04 s · 57 MB | 0.30 s · 95 MB | 0.93 s · 155 MB | 0.27 s · 160 MB |
| `pdf.reorder` | 0.02 s · 48 MB | 0.19 s · 66 MB | 0.61 s · 110 MB | 0.38 s · 176 MB |
| `pdf.reverse` | 0.02 s · 47 MB | 0.18 s · 65 MB | 0.63 s · 103 MB | 0.53 s · 174 MB |
| `pdf.rotate` | 0.02 s · 48 MB | 0.16 s · 62 MB | 0.51 s · 84 MB | 0.22 s · 144 MB |
| `pdf.split` | 0.02 s · 48 MB | 0.19 s · 68 MB | 0.67 s · 114 MB | 0.29 s · 176 MB |
| `pdf.watermark_text` | 0.05 s · 56 MB | 0.32 s · 96 MB | 0.90 s · 155 MB | 0.30 s · 159 MB |

| Job | Result | Time | Peak memory |
|---|---|---|---|
| `pdf.interleave` 2x t500 | ok | 0.33 s | 81 MB |
| `pdf.interleave` 2x t2000 | ok | 1.42 s | 134 MB |
| `pdf.merge` 2x t500 | ok | 0.34 s | 80 MB |
| `pdf.merge` 9x t500 | ok | 1.51 s | 139 MB |
| `pdf.merge` 20x t500 | TOO_MANY_PAGES | 1.04 s | 126 MB |
## Findings

1. **Fixed during this phase — quadratic stamping.** Page numbers and watermark on 2,000 shared-resource
   pages took 7.9 s and 19.8 s (memory 202/277 MB) because pdf-lib adds a font key and a transparency object
   to the shared dictionary for every page. After registering them once per dictionary: 0.91 s / 0.91 s,
   155/157 MB. A regression test checks that 300 such pages get one font and one transparency object.
2. Everything scales roughly linearly with pages. On this machine, 2,000 pages take ≤ 1 s for every operation
   except interleaving two 2,000-page files (1.4 s).
3. A 31 MB scan-like file costs about 3× its size in memory for structural operations (images are copied
   as-is, never decoded). On a phone with a 150 MB budget this suggests a practical ceiling of roughly
   40–50 MB per file for now, which is what the low-memory device limit (60 MB/file, 150 MB/job) aims at —
   **to be confirmed on real phones.**
4. Page limits are enforced on results as well as inputs: merging 20 × 500 pages (10,000) is refused with
   `TOO_MANY_PAGES` even on the pro tier (5,000).

## Next measurements (Phase J)

Run the same jobs in the studio page on: one 2–3 GB Android phone, one mid-range Android phone, one Windows
laptop; record time, whether the tab survived, and the largest file that completed. Adjust `limitsFor()`
in `engine/core.js` from those results.
