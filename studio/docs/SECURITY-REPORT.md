# Document Studio — security and privacy report

2026-12-05 · Scope: `studio/` as it would run at print.tfix.in/studio/. Each control is classified
PASS (verified by a test or inspection named here), UNVERIFIED, or DEFERRED.

## 1. Threat model (short)

Assets: the customer's documents and what is hidden in them (author names, earlier revisions).
Attackers: a malicious PDF (crafted to crash or exhaust the device, or to inject script into the page);
a third party trying to obtain documents; a compromised dependency. The studio has no server component,
no accounts and no payments, so server-side attacks (injection, auth bypass) do not apply to it.

## 2. Controls

| # | Control | Status | Evidence |
|---|---|---|---|
| 1 | Documents are processed in the browser; none is uploaded | PASS | `ui.test.js` merge test: every request during a job goes to the site itself (or the font CDN), and no request is a POST |
| 2 | Upload is *impossible*, not just absent: CSP `connect-src 'self'`, `form-action 'none'`, `script-src 'self'`, `worker-src 'self'`, `object-src 'none'` | PASS | `studio/.htaccess`; browser tests run with the same header (read from that file) and record CSP violations as failures |
| 3 | Document-derived text (file names, metadata, error details) is never inserted as HTML | PASS | `app/studio.js` builds every node with `textContent`; no `innerHTML` in the file (inspection) |
| 4 | Worker scripts load only from the same site | PASS | `engine/worker.js` refuses a cross-origin `vendor` URL |
| 5 | Each job runs in its own Web Worker; Cancel terminates it and frees memory | PASS | `ui.test.js` cancel test |
| 6 | Size limits before work: file, total, count; tighter on low-memory devices | PASS | `core.js limitsFor()`; registry test; 20-file UI test |
| 7 | Page-count limit on input **and** result; page-size limit (5.08 m) | PASS | `test_engine.py` 501-page refusal; merge 20×500 refused in benchmark |
| 8 | Encrypted PDFs refused; never decrypted, never cracked | PASS | `test_engine.py` (AES-256 fixture) and `ui.test.js` |
| 9 | Malformed/damaged files fail safely with a clear message | PASS | truncated file, HTML renamed `.pdf`, header-only file (`test_engine.py`, `ui.test.js`) |
| 10 | Hidden-data removal leaves no trace, including in compressed object streams; no incremental revisions | PASS | `test_metadata_removal_leaves_no_trace_in_the_bytes` |
| 11 | Watermark described as removable; metadata removal described as *not* redaction | PASS | coded warnings, tested |
| 12 | No document storage: files live in memory only; download links revoked after use; no IndexedDB | PASS | inspection of `app/studio.js` |
| 13 | `localStorage` holds only language, favourites and recent tool ids — never documents or entitlements | PASS | inspection |
| 14 | Source/test folders not served (`tests/`, `tools/`, `docs/`, `.py`, `.md`) | PASS (config) | `studio/.htaccess`; **verify on the live server after deploy** |
| 15 | Decompression bombs (a small file that inflates to gigabytes) | UNVERIFIED | pdf-lib inflates object streams while parsing. A bomb would exhaust the worker, not the page (the page reports a failure), but no test fixture exists yet. Phase I: per-stream inflate cap. |
| 16 | Execution-time limit | DEFERRED | The customer can always Cancel. An automatic timeout per tool (from benchmark data) is Phase D. |
| 17 | Active-content sanitisation (JavaScript, launch actions, embedded files) | DEFERRED | `privacy.sanitise`, Phase I. Note: the studio never *executes* PDF JavaScript (pdf-lib does not run it). |
| 18 | Permanent redaction | DEFERRED | `privacy.redact`, Phase I, with extraction-based verification. Black boxes will never be called redaction. |
| 19 | AES-256 encryption / removing a known password | DEFERRED | Needs qpdf-wasm (Apache-2.0). No password cracking will be built. |
| 20 | Dependency integrity | PASS (partial) | Exact vendored versions served from the site (no CDN scripts). Subresource-integrity hashes are not needed for same-origin files; fonts are the only third-party resource. |

## 3. Honest limits

- Browser-delivered code can be modified by the person running it. Local limits protect the device; they
  are not a payment or entitlement control. Any future paid **server** resource must check entitlement on
  the server (see `SUBSCRIPTION-SPECIFICATIONS.md`).
- Privacy protections (metadata removal, and later encryption/redaction) are free for everyone.
- Document contents are treated as data: nothing in a document is interpreted as an instruction. If AI
  features are added later (Phase G), sending a document to an AI service will require informed consent
  first, and answers must cite pages.

## 4. Before going live (checklist)

1. After upload, `https://print.tfix.in/studio/tests/test_engine.py` and `/studio/docs/` → 404/403.
2. Response headers on `/studio/` include the CSP above (browser devtools → Network → headers).
3. The main site's `.htaccess` CSP is not loosened by this change (the studio's file only applies under `/studio/`).
