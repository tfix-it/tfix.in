# T FIX® CUSAT — websites + T Print (full source)

Everything for T FIX® CUSAT lives in this one repository:

| Folder | What it is | Runs on |
|---|---|---|
| `print/` | **CLUTCHPRINT AI** — print.tfix.in. Customer order page (HTML/JS, hand-written CSS) + PHP API: orders, preview, online payments, CLUTCH Rewards, class orders, ready alerts | Hostinger, `public_html/print/` (PHP 8 + MySQL) |
| `studio/` | **CLUTCHPRINT AI Document Studio** — print.tfix.in/studio/. PDF tools that run on the customer's own device (nothing is uploaded) | Hostinger, `public_html/print/studio/` |
| `repair/` | **T FIX® Repair Lab** — repair.tfix.in: Phone Doctor (browser self-check) + repair booking + repair pass. Its PHP uses `print/api/lib.php` (same database, same CLUTCH Rewards) | Hostinger, `public_html/repair/` |
| `home/` | **tfix.in home page** + root `.htaccess` (one address for www/parked domains, and it hides program source once uploaded to `public_html`) | Hostinger, `public_html/` (root) |
| `tprint/` | **T Print shop server** — prints, prices, admin (jobs with Times column, payments, Repairs, CLUTCH Rewards), pulls online orders | Shop PC 1 (Windows, Python/FastAPI), `C:\TPrint` |
| `tools/tailwind/` | Builds the CSS for repair.tfix.in and tfix.in | Developer computer (Node.js) |
| `docs/` | Payments guide (`docs/payments/PAYMENTS.md`) and saved prompts | — |

Every customer-facing text exists in **English and Malayalam**. Always write the brand as **T FIX®**.

## print/ — print.tfix.in (frontend + backend)

| File | Role |
|---|---|
| `index.html` | Page structure: upload, per-file and bulk options (pages per sheet 1/2/4/6/8/9/12/16), checkout, pickup pass. Stylesheet/script links carry a cache version `?v=YYYYMMDD` — bump it when CSS/JS changes. |
| `assets/app.js` | Page logic: prices (`SHOP`, `RATES` near the top), print preview, payments, rewards claim, order pass. |
| `assets/i18n.js` | All page text, English + Malayalam. |
| `assets/clutchprint.css`, `assets/tokens.css` | Hand-written CSS (layout, responsive breakpoints) and the shared brand colours. Edit directly — no build step. |
| `assets/pdf-tools.js`, `assets/icons.js` | In-browser PDF preparation tools and the SVG icon set. |
| `assets/vendor/` | pdf.js, pdf-lib, QR code (licences in `LICENSES.txt`). |
| `counter-standee.html` + `assets/standee.*` | Printable A4 counter standee. |
| `api/lib.php` | Shared backend: database schema, limits, rewards maths (₹5 per ₹100), tamper-evident rewards log (`reward_ledger`). Blocked from the web. |
| `api/order.php` | Customer places an order (name, mobile, files, options per file). |
| `api/payment-create.php`, `api/payment-webhook.php` | Online payment (Razorpay): one order per #CP, paid only on a signed webhook or a server check. See `docs/payments/PAYMENTS.md`. |
| `api/rewards.php` | Customer checks and claims CLUTCH Rewards before paying. |
| `api/status.php` | Customer tracks an order (needs code + secret link) incl. rewards + history. |
| `api/server.php` | Public "print server online/offline". |
| `api/shop.php` | Shop-only API (needs the shop token): pending, file, ack, status, rewards, redeem, ledger_verify, cancel, repairs. Sends ready alerts when an order turns ready. |
| `api/group.php` | Class/group orders: create (rep), info, manage (rep's secret link), close/open. |
| `api/push.php` + `sw.js` + `manifest.webmanifest` | Ready alerts (web push, no app). Only real push services are accepted. |
| `api/stats.php` | Green counter: sheets of paper saved on collected orders. |
| `_private/config.sample.php` | Placeholders only. Copy to `_private/config.php` on the server and fill in DB + keys. **Never commit config.php.** |
| `.htaccess`, `api/.htaccess`, `_private/.htaccess` | Cache rules, block `lib.php` and `_private/` from the web. |
| `BRAND.md` | Brand brief and copy rules. |

## studio/ — print.tfix.in/studio/

PDF tools that run in the customer's browser. A tool is shown only after it is verified and listed in
`registry/CAPABILITY-MATRIX.json`. Start with `studio/README.md`; deploy and roll back with `studio/docs/DEPLOY.md`.

## repair/ — repair.tfix.in

| File | Role |
|---|---|
| `index.html` | Phone Doctor tests (display, touch, multi-touch, speaker, mic, cameras, charging, battery, vibration, motion), booking form, repair pass with rewards. English + Malayalam. |
| `assets/app.css` | Built by `tools/tailwind` — **do not edit by hand**. |
| `api/book.php` | Customer books a repair (mobile number mandatory; Phone Doctor report attached if chosen). Token `#RP-<n>`. |
| `api/status.php` | Customer tracks a repair (needs the private link) incl. CLUTCH Rewards. |
| `.htaccess` | Security headers; camera/mic/motion allowed on this site only (for the Phone Doctor). |

Staff handle repairs in T Print admin → **Repairs** (via `shop.php?action=repairs / repair_update`).
Marking a repair Collected (final amount + paid) adds CLUTCH Rewards: ₹5 per ₹100, shared with print.

## home/ — tfix.in

`index.html` (home page, English + Malayalam, shop open/closed by India time) and `assets/app.css`
(built by `tools/tailwind` — **do not edit by hand**).

### Rebuild the repair / home CSS
After changing Tailwind classes in `repair/index.html` or `home/index.html`, or `tools/tailwind/brand.css`:
```
cd tools/tailwind
npm install
npm run build        # both sites (or build:repair / build:home)
```
Then bump `app.css?v=` in that site's `index.html`.

## Deploy the websites

1. Check the live files still match the last deployed commit (nobody changed them on the server).
2. Back up the websites and the database first (into the private `tprint-data/backups/` folder).
3. Upload only the changed files, keeping the same folders, `index.html` last:
   print → `public_html/print/`, studio → `public_html/print/studio/`,
   repair → `public_html/repair/`, home → `public_html/`.
4. Clear the cache in hPanel for each site you changed.
5. Verify: live files match, `api/server.php` answers, `_private/config.php` returns 403.

`_private/config.php` on the server is never overwritten.

## tprint/ — shop server (Shop PC 1)

| Path | Role |
|---|---|
| `app/main.py` | FastAPI app start-up. |
| `app/config.py` | Settings (prices, printers, paths). Your PC's own copy has your settings — keep it. |
| `app/pricing.py`, `app/print_service.py`, `app/printing.py` | Page count, price, the "paid before print" rule, sending to printers, job times (received/paid/printed/ready/collected). |
| `app/nup.py` | Pages per sheet (2/4/6/8/9/12/16) — same layouts as the website preview. |
| `app/convert.py` | Word/PowerPoint to PDF. |
| `app/cloud_sync.py` | Pulls online orders from print.tfix.in, pushes status/prices back; rewards lookup/redeem. |
| `app/routes_admin.py`, `app/routes_customer.py`, `app/ws_hub.py` | Admin and customer HTTP routes, live updates. |
| `static/admin/index.html` | Admin page (jobs with Times column, payments, Repairs, CLUTCH Rewards). |
| `static/customer/` | In-shop customer upload page. |
| `windows/` | Setup, auto-start watchdog (Task Scheduler), certificate. |
| `T-Print-Setup.bat`, `T-Print-1-Click.bat` | First install, and update: puts in the newest `tprint-server-v*.zip` from this folder or Downloads, then starts T Print. |
| `tprint.env.example` | Copy to `tprint.env` with the website URL + shop token. **Never commit tprint.env.** |
| `START_HERE.md` | Install / update / daily use guide for the shop PC. |

### Run the tests (website + shop server together)
```
cd tprint
pip install -r requirements.txt pytest httpx
python -m pytest tests          # run from inside tprint/; the website tests also need `php` installed
```

## Secrets (never in this source)
- Website: `print/_private/config.php` (database password, Razorpay keys, shop token hash) — only on the server.
- Shop PC: `tprint/tprint.env` (shop token), `config.py`, `printshop.db`, `uploads/`, certificates.
