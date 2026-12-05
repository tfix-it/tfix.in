# CLUTCHPRINT membership — specification (Phase F design)

Status: **DESIGN ONLY — nothing here is built or deployed.** Proposed schema:
`studio/docs/migrations/2027-01-membership.PROPOSED.sql` (not applied to any database).
Decisions the owner must make are marked **Decision**.

## 1. Plans

| Plan | Price | Length | Notes |
|---|---|---|---|
| CLUTCHPRINT Free | ₹0 | — | Every tool that runs on the device, privacy tools included, no forced watermark |
| CLUTCHPRINT Pro — founding | ₹199 (proposed) | 1 year | Available while `founding_until` is in the future and/or the first `founding_limit` members (**Decision**: date, number, or both) |
| CLUTCHPRINT Pro — standard | ₹299 (proposed) | 1 year | Also the renewal price for founding members (**Decision**: or keep ₹199 for founders' renewals) |

- Annual only: no monthly, no lifetime, no automatic debit. Renewal is manual; a reminder is shown in the
  last 30 days. Renewing early adds a year to the current expiry (no lost days).
- Prices live in a `membership_plans` table, changed only by an administrator; each change is written to
  the audit log with who/when/old/new. A purchase records the price actually charged.

## 2. What Pro gives (and does not)

Pro raises **limits**, it does not unlock privacy: free and paid users get the same privacy protections.
Proposed Pro benefits, each tied to an entitlement key:

| Entitlement key | Meaning | Enforced where |
|---|---|---|
| `limits.pro` | 500 MB / 200 files / 5,000 pages per job (device permitting) | Browser (can be bypassed by a determined user — acceptable, it is the user's own device) |
| `flow.saved` | Saved Flow sequences (Phase G) | Server, if saved on the server |
| `server.*` | Any future server processing (Office conversion, OCR on server, API) with a fair-use quota | **Server only** — checked on every request |

Browser code cannot be made tamper-proof; the design accepts that for on-device limits and never relies
on the browser for anything that costs the shop money.

## 3. Sign-in (no OTP in this phase)

A mobile number alone must never open a membership or a document. Proposed:

1. **Account = mobile number + passkey** (WebAuthn: phone fingerprint/face/screen lock). Created at the
   moment of purchase on the device used to pay. No password to remember, nothing to phish.
2. **Recovery code**: 12 random characters shown once after activation and printed on the receipt
   (stored only as a hash). Used to add a passkey on a new phone.
3. **At the counter**: staff can add a new device after checking the customer in person (T Print admin,
   logged), as a last resort.
4. Sessions: an HttpOnly, Secure, SameSite=Lax cookie with a random id (hash stored server-side), 30-day
   sliding expiry; sign-out everywhere available.

The existing 4-digit PIN accounts (order history) are **not** sufficient for paid membership and are not
reused for it. **Decision**: accept passkeys as the method (works on Android 9+, iOS 16+, Windows Hello);
customers without a passkey-capable device use the counter route.

## 4. Payment and activation

Reuses the live Razorpay integration (`print/api/lib.php`) with membership kept **separate** from print
and repair money:

1. `POST /api/membership.php?action=start` (signed-in): server picks the plan and price, creates a
   Razorpay order with `notes.kind = "membership"`, stores a `membership_orders` row (`pending`).
2. Checkout as today. The browser callback never activates anything.
3. Activation happens only from the signed webhook (`payment.captured` / `order.paid`, branch on
   `notes.kind`) or the server's own Razorpay query — same rules as print payments.
4. **No double activation**: `membership_payments.razorpay_payment_id` is UNIQUE; activation runs in a
   transaction that locks the member row; replays are no-ops.
5. Receipt: own number series `CPM-YYYY-NNNN`, PDF receipt downloadable from the account page.
   **Decision**: tax invoice vs receipt depends on GST registration — confirm with the CA.
6. The UPI payee name is never shown anywhere in the flow.

## 5. Refunds and cancellation

- **Decision**: refund window (proposed: full refund within 7 days of purchase on request).
- Refunds are issued from the Razorpay dashboard; the `refund.processed` webhook ends the membership at
  once, records it in history and the audit log. No partial-year pro-rating.
- Cancelling = not renewing; access continues to the expiry date.

## 6. CLUTCH Rewards

- Membership money is not print spend: it does not earn CLUTCH Rewards and rewards cannot pay for a
  membership (keeps the rewards ledger about printing). **Decision**: confirm, or allow rewards towards
  renewal.
- Existing rewards and the claim-before-paying flow are unchanged.

## 7. Administration

T Print admin (shop PC) gains a read-only Membership tab: search by mobile, status, expiry, payment
reference, history; actions (add device after in-person check, end membership after refund) are logged
with the staff member and reason. Price changes and promotional codes are admin-only and audited.

## 8. Tests required before release (Phase F acceptance)

Webhook replay → single activation; two parallel webhooks → single activation; browser callback alone →
no activation; refund → membership ends; renewal before/after expiry → correct new expiry; price change →
existing members unaffected; signed-out request to a `server.*` resource → 401; expired member → 403;
mobile number without passkey → no access; every string EN + ML.
