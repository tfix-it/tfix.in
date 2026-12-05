# Licensing register and software bill of materials

2026-12-05 · Scope: Document Studio (`studio/`), the print.tfix.in assets it uses, and — because the
review found something that needs a decision — T Print on the shop PC.
This is an engineering register, not legal advice. Items marked **Decision needed** should be confirmed
by the owner (and a lawyer if the business depends on it).

## 1. Shipped to customers' browsers by the studio

| Component | Version | Licence | Where | Obligations | Status |
|---|---|---|---|---|---|
| pdf-lib | 1.17.1 | MIT | `print/assets/vendor/pdf-lib.min.js`, `studio/vendor/pdf-lib.min.js` (same file) | Keep copyright notice (in `vendor/LICENSES.txt`) | Approved |
| Studio engine, page, styles | — | Proprietary (T FIX®) | `studio/` | — | Own code |
| Inter font | Google Fonts | SIL OFL 1.1 | fonts.googleapis.com | None for use | Approved |
| Noto Sans Malayalam | Google Fonts | SIL OFL 1.1 | fonts.googleapis.com | None for use | Approved |

pdf-lib's transitive packages are bundled in its release build: `pako` (MIT + zlib), `tslib` (0BSD),
`@pdf-lib/standard-fonts` and `@pdf-lib/upng` (MIT). All permissive.

Privacy note: fonts are fetched from Google, which sees the visitor's IP address (the main print.tfix.in
page already does this). Self-hosting the two fonts is a small Phase J task.

## 2. Already on print.tfix.in (not used by the studio yet)

| Component | Version | Licence | Notes |
|---|---|---|---|
| PDF.js (`pdf.min.js`, `pdf.worker.min.js`) | 3.11.174 | Apache-2.0 | Planned studio renderer (thumbnails, previews, checks). Keep NOTICE. |
| QRCode.js | — | MIT | Order pass QR |
| Tailwind CSS (build tool for repair/home) | 3.4.17 | MIT | Build-time only |

## 3. Test and build tools (never shipped)

| Component | Licence | Use |
|---|---|---|
| PyMuPDF / MuPDF | **AGPL-3.0** or Artifex commercial | Independent checker in `studio/tests/` only. Not distributed, not offered over a network → no AGPL obligation arises from this use. |
| Playwright + Chromium | Apache-2.0 / BSD-3 | Browser tests |
| pytest | MIT | Test runner |
| Node.js | MIT | Test and benchmark runner |

## 4. Candidate engines for later phases

| Component | Licence | For | Assessment |
|---|---|---|---|
| qpdf (WebAssembly build) | Apache-2.0 | AES-256 encryption, decrypt with known password, repair, linearise | **Compatible.** Needs a maintained wasm build and NOTICE; review the build's own dependencies (zlib, libjpeg — permissive). |
| tesseract.js + tesseract-core | Apache-2.0 | OCR (eng, mal, hin, tam) | **Compatible.** Language data (`tessdata`) is Apache-2.0. Malayalam accuracy must be measured. |
| OpenCV.js | Apache-2.0 (4.5+) | Edge detection, perspective, deskew | **Compatible.** |
| LibreOffice (headless) | MPL-2.0 | Office ↔ PDF on a server | **Compatible** as a separate server program (file-level copyleft only). Blocked by hosting, not licence. |
| veraPDF | GPL-3.0+ or MPL-2.0 (dual) | PDF/A, PDF/UA validation | Use under **MPL-2.0** as a separate server tool. Blocked by hosting. |
| MuPDF / PyMuPDF / mupdf.js | **AGPL-3.0** or commercial | (rendering, editing) | **Excluded** from the proprietary product unless a commercial licence is bought. |
| Ghostscript | **AGPL-3.0** or commercial | (compression, PDF/X) | **Excluded**, same reason. |
| pdf.js-based editors, jsPDF | Apache-2.0 / MIT | — | Compatible if needed. |

## 5. T Print (shop PC) — Decision needed

`tprint/requirements.txt` pins `pymupdf==1.24.10` (used in `tprint/app/pricing.py` to count pages
and in printing). PyMuPDF is **AGPL-3.0** unless a commercial licence is bought from Artifex.

Why it matters: AGPL section 13 requires offering the complete source of a *modified* program to users
who interact with it **over a network**. T Print serves web pages on the shop's network (the counter/
upload pages and the API the website syncs with). Whether that triggers section 13 depends on facts a
lawyer should confirm (is T Print modified MuPDF? who are the network users?). Today the risk is low
(one shop, nothing distributed), but it grows if T Print is ever given or sold to other shops.

Options (none applied — T Print must not be changed without your approval):

1. **Buy an Artifex commercial licence** for PyMuPDF (no code change).
2. **Replace PyMuPDF** with permissive libraries: `pypdfium2` (Apache-2.0/BSD-3, PDFium) for page counts
   and rendering, `pypdf` (BSD-3) for structure. Estimated 1–2 days plus testing of the print path.
3. **Keep as is** and publish T Print's source to its network users if section 13 applies.

Other T Print dependencies: FastAPI (MIT), Starlette (BSD-3), Uvicorn (BSD-3), python-multipart
(Apache-2.0), pywin32 (PSF), `mcp` (MIT) — permissive. `img2pdf` (**LGPL-3.0**) and `zeroconf`
(**LGPL-2.1**) are used as unmodified Python packages installed separately; LGPL permits that from
proprietary code, provided they stay replaceable (they are: installed by pip, not merged into T Print's code).

## 6. Rules for adding a component

1. Licence and every transitive licence recorded here **before** the code is merged.
2. AGPL, SSPL, "non-commercial", or unclear licences: not added without a written review and the owner's approval.
3. Vendored files keep their licence header; `print/assets/vendor/LICENSES.txt` lists them.
4. Exact versions only (no "latest"); upgrades are re-reviewed.
