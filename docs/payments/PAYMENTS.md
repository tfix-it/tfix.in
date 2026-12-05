# CLUTCHPRINT AI — online payments (Razorpay): deploy, test, go live, roll back

Site: https://print.tfix.in · Document root: `/home/u507672922/domains/tfix.in/public_html/print`
Server: PHP 8.3 (LiteSpeed, Hostinger CDN) · MySQL/MariaDB on the same server (version: check in hPanel > Databases).

## How it works (one paragraph)

The customer chooses **Pay online** or **Pay at the counter**. For online, the server prices the order itself
(PDF pages counted on the server, the shop's price table, integer paise) — Word/PowerPoint can't be priced
before the shop converts them, so those stay at the counter. `payment-create.php` makes **one** Razorpay
order per #CP (double taps, refreshes and retries reuse it). Payment is accepted only from a
**Razorpay-signed webhook** (`payment-webhook.php`, HMAC-SHA256 of the raw body) or from the server's own
query of the Razorpay API (reconciliation: the status page, the "check again" button and the shop PC's
poll). The browser callback, a screenshot or a typed UPI reference can never mark an order paid.
A prepaid order is **invisible to the shop PC until it is paid**; then T Print imports it, marks its jobs
paid (audit actor `online:razorpay:<payment id>`) and prints. Pay-at-counter is unchanged.

## 1. Before you start: back up (5 min)

1. hPanel > Files > File Manager > `public_html/print` > select `api`, `assets`, `index.html`, `.htaccess`
   > **Compress** > download the zip. (Or: hPanel > Backups > Files backup.)
2. hPanel > Databases > phpMyAdmin > the print database > **Export** > Quick > SQL > download.
3. Optional, from the shop PC: `https://print.tfix.in/api/shop.php?action=backup` with the shop token
   (T Print's Admin > Cloud backup does this) — a JSON copy of all orders.

## 2. Upload the files

Upload the contents of `print-payments-deploy.zip` into `public_html/print/`, overwriting:

| File | What changed |
|---|---|
| `.htaccess` | HTML no-cache only (PHP sends its own no-store); CSP `form-action` allows Razorpay; payment Permissions-Policy |
| `index.html` | Pay-online / pay-at-counter choice; asset version `?v=20261203` |
| `assets/app.js`, `assets/i18n.js` | Hosted checkout, payment states EN + ML, retry / cancel / "check again" |
| `assets/clutchprint.css`, `assets/pdf-tools.js` | Reviewed launch fixes + payment choice styles |
| `assets/vendor/qrcode.min.js` | Local QR library (was missing on the server; the page used the CDN copy) |
| `api/lib.php` | Schema v7, server price, PDF page count, Razorpay client, idempotent payment record, reconciliation |
| `api/order.php` | `pay_mode`; server-side amount for prepaid orders |
| `api/payment-create.php` | **new** — start/resume checkout, `sync`, switch to counter |
| `api/payment-webhook.php` | **new** — signed Razorpay webhook |
| `api/shop.php` | Feed hides unpaid prepaid orders; keeps the earlier add-on's contract (`online_paid`, `paid_orders`, `online_paid_ids`) |
| `api/status.php`, `api/server.php` | Payment state for the customer page |
| `api/.htaccess` | `Cache-Control: no-store, private` on every API response |

Then **move out of the site** (into a backup folder outside `public_html`, do not just delete):
`api/create-order.php` and `api/verify-payment.php`. They are the earlier add-on: it took the amount
from the browser's estimate and marked orders paid from the browser callback. The new `app.js` no
longer calls them. Orders they already marked paid stay paid (see the compatibility rules in `shop.php`).

Do **not** touch: `_private/config.php`, `default.php`, `robots.txt`, `sitemap.xml`, `upi-qr.png`,
`assets/gpay-qr.png`, the icons, or the data/uploads folder.

Finally: hPanel > Websites > tfix.in > **Clear cache** (CDN).

## 3. Database

Nothing to run: the first request after the upload applies schema v7 (additive only) and writes
`.schema-v7` in the data folder. To see it yourself first, run `2026-12-payments.sql` in phpMyAdmin
(errors 1060/1061 = "already there", fine) and then its verification queries.

At this point payments are **off** (no `payments_enabled` in the config): the site behaves exactly
as before, pay-at-counter only. Check: order a 1-page PDF from your phone → the shop PC prints it as usual.

## 4. Razorpay TEST mode (only you can see it)

1. Razorpay Dashboard > switch to **Test Mode** > Account & Settings > API Keys > generate a test key.
2. Razorpay Dashboard (Test Mode) > Webhooks > **Add new webhook**
   - URL: `https://print.tfix.in/api/payment-webhook.php`
   - Secret: a new long random string (not the API key secret)
   - Events: `payment.captured`, `order.paid`, `payment.authorized`, `payment.failed`
3. hPanel > File Manager > `public_html/print/_private/config.php` > Edit, and add **inside** the
   `return [ ... ];` (type the values there — never paste them in a chat):

   ```php
   'payments_enabled' => true,
   'razorpay_key_id' => 'rzp_test_…',
   'razorpay_key_secret' => '…',
   'razorpay_webhook_secret' => '…',            // the webhook secret from step 2
   'payments_test_pass' => '…',                 // 12+ random characters, your private test pass
   ```

   If the earlier add-on already put `razorpay_key_id` / `razorpay_key_secret` (live keys) there,
   **replace** them with the test ones — keep only one copy of each key.
4. Check the config can't be downloaded: open `https://print.tfix.in/_private/config.php` → must be **403**.
5. On your phone open `https://print.tfix.in/?paytest=YOUR_TEST_PASS` once (it is remembered on that
   phone only). Only that browser sees "Pay online" with a **TEST** badge; everyone else sees pay-at-counter.

Test checklist (test cards/UPI from Razorpay's test docs; the success UPI ID is `success@razorpay`):

- [ ] 1-page B&W PDF, Pay online → amount ₹2 (or the first-order minimum) → pay → page shows **PAID**;
      the shop PC prints it with "PAID ONLINE" on the label; Razorpay Dashboard shows the payment captured.
- [ ] Close the checkout without paying → the order is **not** on the shop PC; "Pay" works again (same Razorpay order).
- [ ] Use a failing test payment → "payment failed, try again"; not printed.
- [ ] Pay, close the browser immediately, open the order link later → PAID.
- [ ] Stop T Print on the PC, pay, start T Print → the order arrives and prints once.
- [ ] Razorpay Dashboard > Webhooks > the delivery shows 200. phpMyAdmin query (e) in the SQL file shows no `bad_signature`.
- [ ] Pay-at-counter order and a Word file still work as before.

## 5. Going live — needs your approval first

Only after the test checklist passes **and you approve**:

1. Razorpay: complete KYC/activation; switch the dashboard to **Live Mode**; generate live keys
   (regenerate them — the old live key file was shared in a chat, treat it as exposed).
2. Live Mode > Webhooks: add the same URL and events with a **new** secret.
3. In `config.php` replace the three test values with the live key id, live key secret and live webhook
   secret. The site switches to live by itself (a `rzp_live_` key id); the TEST badge disappears and
   everyone sees "Pay online".
4. Do one real ₹2 order yourself and refund it from the Razorpay Dashboard.

To switch online payment **off** at any time: set `'payments_enabled' => false` (pay-at-counter only;
orders already paid stay paid and still print).

## 6. Rollback (keeps every order and payment)

1. Set `'payments_enabled' => false` in `config.php` (stops new online payments at once).
2. Restore the backed-up `api/`, `assets/`, `index.html`, `.htaccess` from step 1.
3. Clear the CDN cache.
4. **Don't** restore the database export and **don't** drop the new columns/tables: they hold the record
   of orders and payments made since the deploy, and the old code ignores them.
5. Orders paid online after the deploy are already marked paid on the shop PC (T Print keeps its own
   record); `payments` / `payment_events` in phpMyAdmin list them for refunds or checks.

## 7. T Print (shop PC) update

Copy the updated `tprint/app/cloud_sync.py` and `tprint/app/print_service.py` to `C:\TPrint\app\`
(back up the old two files first), then restart T Print. Without this update, paid online orders still
arrive but wait for staff to mark them paid, like counter orders.

## 8. CLUTCH Rewards claimed before paying

- **Online order:** in Checkout the customer ticks "Use ₹X of my rewards". The server takes the rewards
  off the amount (Razorpay charges only the rest, at least ₹1) — or, if the rewards cover everything,
  the order is paid at once and goes straight to the shop PC ("PAID WITH REWARDS").
- **Pay-at-counter order:** once the shop has confirmed the price, the order page shows "Use my CLUTCH
  Rewards" before the UPI/counter payment. The job label in T Print shows "REWARDS −₹Y": charge only the
  rest. If the rewards cover the whole price, T Print marks the job paid by itself.
- **Who can use them:** only a phone that holds the private link of an earlier **paid** order of the same
  mobile number. Typing someone's number is not enough. Others use rewards at the counter as before
  (T Print admin → Rewards → Use).
- **Held, then used:** claimed rewards are held on the order (not usable twice, also not at the counter),
  become "used" when the order is paid, and come back if the order is cancelled or not paid within
  3 days. Cancelling an order already paid with rewards gives them back (a "return" entry in the log).
- Rewards are earned only on what the customer actually spent (not on the part paid with rewards).
- The shop PC needs the updated `cloud_sync.py` and `print_service.py` for the labels and the automatic
  "paid with rewards".
