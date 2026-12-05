# Build prompt — CLUTCH Rewards: claim before paying
*For Google AI Studio / Antigravity (or any coding agent). Paste everything below the line.*

---

You are the engineer adding a **"claim your CLUTCH Rewards before you pay"** feature to the T FIX® CUSAT
print site **print.tfix.in** (product name **CLUTCHPRINT AI**) and its shop-PC app **T Print**.
Work in the repository `tfix-it/tfix.in`. Start from commit `d5b7ad5` (before this feature). Read the code
before changing it, keep every existing behaviour working, and finish with all tests passing.

## 0. Rules you must follow
- Always write the brand as **T FIX®** (with ®). Never expand "T" (not "Trouble & Tech"). The ▽ T mark stays as it is.
- **Never print, log, commit or ask for secrets** (`print/_private/config.php`, DB password, shop token, Razorpay keys).
  Placeholders only in `print/_private/config.sample.php`.
- **Do not deploy** and do not touch the live server. Prepare the change, test it, show screenshots, and stop.
  The owner approves deployment separately.
- Do not change the shop's price rule (first B&W page of the day = ₹10 A4 / ₹15 A3, then normal rates).
- Every customer-facing text exists in **English and Malayalam** (`print/assets/i18n.js`, same keys in `en` and `ml`).
- Keep changes small and in the existing style: PHP 8.3 + PDO (MySQL/MariaDB live, SQLite in tests),
  vanilla JS (no frameworks), FastAPI/Python 3.12 for T Print.

## 1. What exists today (read these first)
- `print/api/lib.php` — schema (`ensure_schema`, flag file `.schema-v7`), rewards:
  `rewards_earned_for`, `rewards_for($phone)` (earned − redeemed = balance; ₹5 per full ₹100 spent, prints and repairs),
  `credit_order` (credits a collected order), tamper-evident log `ledger_append` / `ledger_verify` / `ledger_for`
  (`reward_ledger` hash chain; `ledger_verify` checks Σcredits = Σcredit points and Σredemptions.amount = Σ non-credit amounts),
  payments: `order_quote_paise`, `payment_record` (marks a prepaid order paid from a verified Razorpay payment),
  `payment_reconcile`, `public_payment`, `public_order`, `order_by_id($id, $lock)`, `is_mysql()`, `order_online_paid()`.
- Tables: `orders` (… `phone`, `status`, `confirmed_total`, `pay_mode` counter|prepaid, `amount_due_paise`, `payment_status`
  none|unpaid|pending|failed|paid, `paid_paise`, `paid_at`, `payment_ref`), `reward_credits`, `reward_redemptions`
  (phone, amount, note, created_at), `reward_ledger`.
- `print/api/order.php` — customer places an order (multipart). Prepaid orders are priced on the server in paise.
- `print/api/payment-create.php` — opens/reuses ONE Razorpay order per #CP order using `orders.amount_due_paise`.
- `print/api/shop.php` — the shop PC's API (`X-TPrint-Token`): `pending` feed (prepaid orders only when paid), `ack`,
  `status` (T Print pushes job statuses/costs; sets `confirmed_total`; `collected` → `credit_order`), `cancel`,
  `rewards`, `redeem` (staff use rewards at the counter).
- `print/api/status.php` — customer order status (needs the order's private token).
- `print/assets/app.js` + `print/index.html` + `print/assets/clutchprint.css` — the site. Orders made on this
  phone are stored in localStorage key `tprint-orders` as `{code, token, at}`; the customer profile in `clutch-me`.
  Checkout card `#checkout` has the summary, name, mobile `#cust-phone`, payment choice `#pay-choice`, `#send-btn`.
  The order pass (`renderPass`) shows online-payment states or, for pay-at-counter orders with a confirmed price
  (status `received`), a UPI box.
- `tprint/app/cloud_sync.py` — imports website orders as print jobs (`_job_label`, `_online_payment`,
  `_apply_online_payment`, `import_order`, `push_statuses`, `sync_once`); `tprint/app/print_service.py`
  `record_online_payment(job_id, ref)` marks a job paid (audited in `payment_audit`).
- Tests: `tprint/tests/test_payments.py` runs the real PHP site (php -S + SQLite) with a local Razorpay stand-in
  and the real T Print sync. Reuse its fixtures (`site`, `shop`) and helpers (`order`, `create`, `webhook`,
  `status`, `client`, `php`, `pdf`, `PASS`, `TOKEN`, `BW`).

## 2. The feature
Before paying anything, a customer can use their CLUTCH Rewards balance (their mobile number is the rewards ID):
1. **Online order (pay online now):** in Checkout show a CLUTCH Rewards box with the balance and a ticked checkbox
   "Use ₹X of my rewards on this order". The server subtracts the rewards from the server price; Razorpay charges
   only the rest. If the rewards cover everything, the order is **paid at once** (no Razorpay) and goes to the shop.
2. **Pay-at-counter order:** after the shop confirms the price (order status `received`), the order page shows
   "Use my CLUTCH Rewards" above the UPI payment. The amount to pay drops; "Don't use rewards" undoes it until paid.
   If rewards cover all of it: "nothing to pay — the shop marks it paid".

### 2.1 Security (must have)
Knowing someone's mobile number must not be enough to see or spend their rewards. No SMS provider exists, so:
- **Proof = the phone holds the private link `{code, token}` of an earlier PAID order of the same mobile number.**
  "Paid" = `payment_status='paid'` or legacy `razorpay_payment_id`, or status in `paid|printing|ready|collected`;
  not cancelled; never the order being paid for. The browser sends all its saved `{code, token}` (max 20).
- Unproven phones get no balance (`{verified:false}`) and see: "Have CLUTCH Rewards? Use them from the phone you
  ordered with before — or ask at the counter." Staff redemption in T Print admin keeps working as before.
- Rate-limit the rewards endpoint per IP (reuse `rate_events`, key prefix `rw:`, 120/hour).

### 2.2 Money rules
- Amounts in integer **paise**. Rewards balance is in rupees in the existing tables.
- `reward_claim_paise($phone, $duePaise, $online)`: use `min(available, due)`; if online and `0 < rest < 100`,
  reduce the use so ₹1 is left (Razorpay minimum) — online orders either pay ≥ ₹1 or nothing.
- **Hold → use → (release | return):** claimed rewards are **held** on the order (`reward_state='held'`), so they
  can't be claimed twice and staff can't redeem them at the counter (`rewards_for` subtracts holds: return a new
  `held` field and `balance = earned − redeemed − held`). They become **used** (one `reward_redemptions` row with
  `order_id`, plus `ledger_append(kind 'redeem', order_id, amount, −amount, "Used on CP-…")`) when the order is
  paid: online → inside `payment_record`; fully covered online → immediately at order creation; counter → when
  T Print reports `paid|printing|ready|collected` (cap at the confirmed price). Held rewards are **released** when
  the order is cancelled or not paid within **3 days** (`REWARD_HOLD_DAYS`, lazy check `rewards_release_stale($phone)`).
- If the hold lapsed, `payment-create.php` refuses the discounted checkout: 409 "This order waited too long, so the
  rewards on it were given back. Please send the order again." If a late payment still arrives, `payment_record`
  re-holds and uses them.
- **Cancelling an order already paid with rewards returns them:** negative `reward_redemptions` row (order_id NULL)
  + `ledger_append(kind 'return', order_id, −amount, +amount, "Returned: CP-… cancelled")`, state `returned`,
  never twice. `ledger_verify()` must stay `ok`.
- **Earning:** `credit_order` credits only the money actually paid: subtract `reward_paise` when state is `used`.
- Serialise claims per phone: MySQL `GET_LOCK('clutch-rw-<phone>')` / `RELEASE_LOCK` around the claim
  (SQLite in tests serialises writers already).

## 3. Implement
### 3.1 Schema v8 (`lib.php`, flag `.schema-v8`; additive; also write `docs/payments/2026-12-payments.sql` section)
```sql
ALTER TABLE orders ADD COLUMN reward_paise INT NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN reward_state VARCHAR(10) NOT NULL DEFAULT '';   -- '' | held | used | released | returned
ALTER TABLE reward_redemptions ADD COLUMN order_id INT NULL;
CREATE INDEX idx_orders_reward ON orders (phone, reward_state);
CREATE UNIQUE INDEX idx_redeem_order ON reward_redemptions (order_id);
```
(each ALTER/INDEX in try/catch like the existing ones). Update the test that deletes `.schema-v7`.

### 3.2 `lib.php` functions
`rewards_lock/unlock`, `order_is_paid`, `rewards_release_stale`, `rewards_proof_ok($phone, $proofs, $excludeOrderId)`,
`reward_claim_paise`, `reward_use_hold($orderId, ?$capPaise)` (inside a transaction; idempotent via
`UPDATE … WHERE reward_state='held'` + rowCount), `reward_release`, `reward_return_on_cancel`,
`order_reward_base_paise`, `public_reward($o)` → `{paise, state}` (counter: capped at confirmed total);
add `'reward' => public_reward($o)` to `public_payment`. In `payment_record`, after marking paid: re-hold a
released claim, then `reward_use_hold`.

### 3.3 `order.php`
Accept `use_rewards=1` + `reward_proofs` (JSON). Only for prepaid. Verify proof before the transaction (403
"To use CLUTCH Rewards, order from the phone you used before — or use them at the counter."). Inside the
transaction (with the per-phone lock): release stale holds, compute the claim, `amount_due_paise = quote − claim`,
store `reward_paise/reward_state`. If nothing is left: `payment_status='paid'`, `paid_paise=0`,
`payment_ref='REWARDS'`, `paid_at=now`, and `reward_use_hold` immediately. Response adds `reward_paise`, `paid_by_rewards`.

### 3.4 New `print/api/rewards.php` (POST JSON, `Cache-Control: no-store, private`)
- `{action:"check", phone, proofs}` → `{verified:false}` or `{verified:true, balance, held, phone(masked)}`
- `{action:"apply", code, token, proofs}` → counter order only, status `received` with `confirmed_total`, not
  already claimed (double tap returns current state), proof must not be this order; hold
  `reward_claim_paise(phone, confirmed_total×100, false)`; 409 if nothing to use. Returns `{payment}`.
- `{action:"release", code, token}` → counter order, held, not paid → release. Returns `{payment}`.

### 3.5 `shop.php`
- `pending` feed: `payment.reward = public_reward($o)`.
- `status`: after costs/total are saved, if the new status is paid-like and the order has a hold → `reward_use_hold`
  (cap: counter confirmed total) in a transaction, before `credit_order` on `collected`.
- `cancel`: `reward_release($oid)` and `reward_return_on_cancel($oid)` for each cancelled order.
- New `GET ?action=reward_claims` → `{claims:[{order_id, code, mode, reward_paise, state, covers_all}]}` for open
  orders with `reward_paise>0` and state held/used (`covers_all` = counter and rewards ≥ confirmed price).

### 3.6 `payment-create.php`
Before opening checkout: release stale holds; if the order's claim was released and it is unpaid → the 409 above.

### 3.7 Website (`index.html`, `app.js`, `clutchprint.css`, `i18n.js`)
- In `#checkout`, just above the Send button, add `#rw-claim` (gold-bordered card): badge "CLUTCH Rewards",
  balance `#rw-claim-bal`, checkbox row `#rw-claim-opt` / `#rw-claim-use` / `#rw-claim-text`, note `#rw-claim-note`.
  Hidden until there are files and a valid mobile number. Re-check (debounced 450 ms) when the mobile changes,
  re-render when files, payment choice or language change. Remember the customer's checkbox choice.
- Send: when online payment is chosen and the box is ticked, append `use_rewards=1` and `reward_proofs`.
  After success: if `paid_by_rewards` toast "{code} paid with your CLUTCH Rewards." and **don't** open Razorpay.
- Order pass:
  - Online: show "CLUTCH Rewards −₹Y" line; paid text "Paid with ₹Y CLUTCH Rewards ✓" (`ref REWARDS`) or
    "Paid ₹X online + ₹Y rewards ✓".
  - Counter, price confirmed: rewards card first. If nothing is claimed and this phone is verified with balance:
    button "Use my CLUTCH Rewards". If claimed: "−₹Y", "₹Y of rewards used. Pay ₹Z." or "Your ₹Y of rewards cover
    this order — nothing to pay. The shop marks it paid." + "Don't use rewards". UPI button/QR use the rest;
    no UPI box when nothing is left. Pass total shows "₹rest · CLUTCH Rewards −₹Y"; status line uses the rest.
  - Rewards history: "Used on CP-…", "Returned (CP-… cancelled)", "Used at the counter".
- Estimate fix (same rule as the server): skip the first-page-of-the-day minimum when this phone already sent an
  order today (UTC) with the same saved number.
- Guard against duplicate in-flight balance checks.
- Also fix: the class-group form must save the profile as `{name, phone}`.

**i18n keys (EN / ML):**
| key | English | Malayalam |
|---|---|---|
| rwClaimProve | Have CLUTCH Rewards? Use them from the phone you ordered with before — or ask at the counter. | CLUTCH റിവാർഡ്സ് ഉണ്ടോ? മുമ്പ് ഓർഡർ ചെയ്ത ഫോണിൽ നിന്ന് ഉപയോഗിക്കാം — അല്ലെങ്കിൽ കൗണ്ടറിൽ ചോദിക്കൂ. |
| rwClaimNone | No rewards to use yet. You earn ₹5 for every ₹100. | ഉപയോഗിക്കാൻ റിവാർഡ് ഇതുവരെ ഇല്ല. ഓരോ ₹100-നും ₹5 ലഭിക്കും. |
| rwClaimCounter | You can use them on your order page once the shop confirms the price — before you pay. | ഷോപ്പ് തുക ഉറപ്പാക്കിയ ശേഷം, പണമടയ്ക്കും മുമ്പ് ഓർഡർ പേജിൽ ഉപയോഗിക്കാം. |
| rwClaimMin | Online payments need at least ₹1, so rewards can't be used on this small order — use them at the counter. | ഓൺലൈൻ പേയ്‌മെന്റിന് കുറഞ്ഞത് ₹1 വേണം; ഈ ചെറിയ ഓർഡറിൽ റിവാർഡ് കൗണ്ടറിൽ ഉപയോഗിക്കൂ. |
| rwClaimUse | Use {u} of my rewards on this order | എന്റെ റിവാർഡിൽ നിന്ന് {u} ഈ ഓർഡറിന് ഉപയോഗിക്കൂ |
| rwClaimFree | Rewards cover the whole order — nothing to pay. | റിവാർഡ് മുഴുവൻ തുകയും കവർ ചെയ്യുന്നു — ഒന്നും അടയ്ക്കേണ്ട. |
| rwClaimPay | You pay {p} online. | ഓൺലൈനായി {p} അടച്ചാൽ മതി. |
| rwLine | CLUTCH Rewards −{r} | CLUTCH റിവാർഡ്സ് −{r} |
| rwPassUse | Use my CLUTCH Rewards | എന്റെ CLUTCH റിവാർഡ്സ് ഉപയോഗിക്കൂ |
| rwPassApplied | {r} of rewards used. Pay {p}. | {r} റിവാർഡ് ഉപയോഗിച്ചു. {p} അടയ്ക്കൂ. |
| rwPassFree | Your {r} of rewards cover this order — nothing to pay. The shop marks it paid. | നിങ്ങളുടെ {r} റിവാർഡ് ഈ ഓർഡർ മുഴുവൻ കവർ ചെയ്യുന്നു — ഒന്നും അടയ്ക്കേണ്ട. ഷോപ്പ് പണമടച്ചതായി രേഖപ്പെടുത്തും. |
| rwPassUndo | Don't use rewards | റിവാർഡ് ഉപയോഗിക്കേണ്ട |
| rwApplied | Rewards applied. | റിവാർഡ് ഉപയോഗിച്ചു. |
| rwReleased | Rewards given back to your balance. | റിവാർഡ് ബാലൻസിലേക്ക് തിരികെ നൽകി. |
| rwApplyFail | Couldn't use the rewards. Try again, or ask at the counter. | റിവാർഡ് ഉപയോഗിക്കാനായില്ല. വീണ്ടും ശ്രമിക്കൂ, അല്ലെങ്കിൽ കൗണ്ടറിൽ ചോദിക്കൂ. |
| paidRewards | Paid with {r} CLUTCH Rewards ✓ | {r} CLUTCH റിവാർഡ്സ് കൊണ്ട് അടച്ചു ✓ |
| paidOnlineRw | Paid {amt} online + {r} rewards ✓ | {amt} ഓൺലൈനായും {r} റിവാർഡായും അടച്ചു ✓ |
| paidRewardsToast | {code} paid with your CLUTCH Rewards. | {code} നിങ്ങളുടെ CLUTCH റിവാർഡ്സ് കൊണ്ട് അടച്ചു. |
| pRewardsCovered | Paid with your CLUTCH Rewards — the shop prints it once they mark it paid. | നിങ്ങളുടെ CLUTCH റിവാർഡ്സ് കൊണ്ട് അടച്ചു — ഷോപ്പ് പണമടച്ചതായി രേഖപ്പെടുത്തിയാൽ പ്രിന്റ് ചെയ്യും. |
| rwUsedOn | Used on {code} | {code}-ൽ ഉപയോഗിച്ചു |
| rwReturnedOn | Returned ({code} cancelled) | തിരികെ നൽകി ({code} റദ്ദാക്കി) |

Design: brand tokens in `print/assets/tokens.css` (black surfaces, gold `--gold-primary` for brand/price/primary,
blue `--blue-primary` for secondary/focus/info, white text). The rewards card uses the gold border/tint; 44 px tap
targets; no text under 12 px; must fit at 360 px with no sideways scroll; Malayalam with no letter-spacing.

### 3.8 T Print (shop PC)
- `print_service.record_online_payment(job_id, ref, source='razorpay')` → audit actor `online:<source>:<ref>`.
- `cloud_sync`: `_online_payment` also accepts `status paid` with `ref == 'REWARDS'`; labels:
  `PAID ONLINE ₹X` or `PAID WITH REWARDS`, plus ` · REWARDS −₹Y` inside the `[CP-… · name · …]` part;
  rewards-only orders are recorded with `source='rewards', ref=<code>` and go through `maybe_auto_print`.
- `CloudClient.reward_claims()` → `GET reward_claims`. New `apply_reward_claims(client)` called at the end of
  `sync_once` (CloudError → log and retry): for open imported orders add/replace/remove the ` · REWARDS −₹Y` tag
  on job labels (regex), and for `covers_all` counter claims mark the jobs paid (`source='rewards'`) + auto-print.

## 4. Tests (`tprint/tests/test_rewards_claim.py`, reuse test_payments fixtures; import them before `app`)
1. Balance only for a phone that ordered before (no proofs / forged token / unpaid order / someone else's paid
   order → `{verified:false}`; own paid order → balance). Ordering with a stranger's proof → 403.
2. Rewards pay part of an online order (₹5 off ₹8 → Razorpay amount 300; after webhook: used, ledger `redeem`,
   label `· PAID ONLINE ₹3 · REWARDS −₹5]`).
3. Rewards pay a whole online order (no Razorpay order created; in the shop feed; job paid with audit
   `online:rewards:<code>`; label `PAID WITH REWARDS`).
4. ₹1 rule: `reward_claim_paise(…,1050,true)=950`, `(…,1050,false)=1000`, `(…,1000,true)=1000`.
5. Same rewards can't be spent twice (second order gets 0; staff `redeem` of held rewards → 409).
6. Held rewards come back on cancel and after 3 days; the expired discounted checkout → 409.
7. Cancelling an order paid with rewards returns them once (`return` entry, ledger ok).
8. Counter order: no price yet → 409; no proof → 403; claim → held; T Print label `· REWARDS −₹5]`, job unpaid;
   staff confirm payment → used; collected → credit on the net amount only; ledger ok.
9. Counter order fully covered → T Print marks it paid (`online:rewards:<code>`) and it becomes used.
10. Customer takes back a counter claim → balance restored, label tag removed.
Update the existing test that asserts the exact `rewards` dict to include `'held': 0`.
Run the whole suite; all must pass. Then run the site locally (php -S with a SQLite config and the Razorpay
stand-in) and take phone screenshots of: the checkout box (EN + ML), the order pass with rewards on an online
order, and a counter order before/after "Use my CLUTCH Rewards".

## 5. Docs and hand-off
- Add section "CLUTCH Rewards claimed before paying" to `docs/payments/PAYMENTS.md` (how it works for each order
  type, proof rule, hold/use/release/return, earning on net spend, shop PC needs the updated
  `cloud_sync.py` + `print_service.py`).
- Commit with a clear message. Do not push secrets. **Do not deploy.**
- Report: changed files, test results (automated vs. local browser; say clearly that payments were simulated with
  the local Razorpay stand-in), screenshots, and what the owner must do (approve deploy; copy the two T Print
  files to `C:\TPrint\app` and restart T Print).

## 6. Acceptance check (owner, after deploy)
1. Phone that ordered before → new PDF order → tick "Use ₹X of my rewards" → Razorpay asks only for the rest →
   PAID; shop PC label shows `REWARDS −₹X`.
2. Order that rewards fully cover → no payment screen → prints at the shop.
3. Pay-at-counter order, price confirmed → "Use my CLUTCH Rewards" → amount drops; staff see the label and
   charge the rest.
4. Another phone typing the same number → no balance shown.
