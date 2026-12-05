<?php
/**
 * POST /api/payment-create.php — start (or resume) online payment for a prepaid #CP order.
 *
 * JSON body: {code, token}                    -> {key_id, provider_order_id, amount_paise, currency, ...}
 *            {code, token, action: "sync"}    -> asks Razorpay now (reconciliation) and returns the payment state
 *            {code, token, action: "counter"} -> pay at the counter instead (only while nothing is paid or pending)
 *
 * The amount is the one saved with the order by order.php — never a number from the browser.
 * One Razorpay order per #CP order (payment_checkouts.order_id is UNIQUE): a double tap, a retry,
 * a refresh or two tabs all get the same Razorpay order, which Razorpay lets be paid only once.
 * This endpoint never marks anything paid. Only payment-webhook.php (signed by Razorpay) or the
 * server's own query of the Razorpay API can.
 */
declare(strict_types=1);
require __DIR__ . '/lib.php';

require_method('POST');
header('Cache-Control: no-store, private');

$body = json_decode((string)file_get_contents('php://input'), true);
$body = is_array($body) ? $body : [];
$code = strtoupper(preg_replace('/[^A-Za-z0-9-]/', '', (string)($body['code'] ?? '')) ?? '');
$token = (string)($body['token'] ?? '');
if (!preg_match('/^CP-\d{3,9}$/', $code) || !preg_match('/^[a-f0-9]{32}$/', $token)) {
    fail(404, 'Order not found.');
}
$pdo = db();
$st = $pdo->prepare('SELECT * FROM orders WHERE code = ?');
$st->execute([$code]);
$o = $st->fetch();
if (!$o || !hash_equals($o['token_hash'], hash('sha256', $token))) {
    fail(404, 'Order not found.');
}
if ($o['pay_mode'] !== 'prepaid') {
    fail(409, 'This order is paid at the counter.');
}
if ($o['status'] === 'cancelled') {
    fail(409, 'This order was cancelled.');
}
$action = (string)($body['action'] ?? 'create');

if ($action === 'sync') {
    $o = payment_reconcile($o, true);
    send_json(200, ['payment' => public_payment($o)]);
}

if ($action === 'counter') {
    // Ask Razorpay first: a payment that already went through must not be turned into "pay again at the counter".
    $o = payment_reconcile($o, true);
    if (in_array($o['payment_status'], ['paid', 'pending'], true)) {
        send_json(409, ['error' => 'A payment for this order is already being processed.', 'payment' => public_payment($o)]);
    }
    $pdo->prepare("UPDATE orders SET pay_mode = 'counter', payment_status = 'none', updated_at = ?
                   WHERE id = ? AND pay_mode = 'prepaid' AND payment_status IN ('unpaid', 'failed')")
        ->execute([now(), $o['id']]);
    $o = order_by_id((int)$o['id']);
    send_json(200, ['payment' => public_payment($o)]);
}

if (!payments_open_for_request()) {
    fail(409, 'Online payment is not available right now. You can pay at the counter.');
}
// Rewards claimed on this order are held for REWARD_HOLD_DAYS; after that the discounted checkout closes.
if ($o['reward_state'] === 'held') {
    rewards_release_stale($o['phone']);
    $o = order_by_id((int)$o['id']);
}
if ($o['reward_state'] === 'released' && (int)$o['reward_paise'] > 0 && $o['payment_status'] !== 'paid') {
    fail(409, 'This order waited too long, so the rewards on it were given back. Please send the order again.');
}
if ($o['payment_status'] === 'paid') {
    send_json(200, ['paid' => true, 'payment' => public_payment($o)]);
}
$amount = (int)$o['amount_due_paise'];
if ($amount < 100) {
    fail(409, 'This order can\'t be paid online.');
}

// Claim the single checkout slot for this order (the UNIQUE index decides who creates it).
$now = now();
try {
    $pdo->prepare("INSERT INTO payment_checkouts (order_id, provider, amount_paise, currency, status, created_at, updated_at)
                   VALUES (?, 'razorpay', ?, ?, 'creating', ?, ?)")
        ->execute([$o['id'], $amount, $o['currency'], $now, $now]);
    $mine = true;
} catch (PDOException $e) {
    $mine = false;   // another request created (or is creating) it
}
$chk = checkout_for((int)$o['id']);
if (!$mine && $chk && $chk['status'] === 'creating' && empty($chk['provider_order_id'])) {
    // Someone else is creating it right now; take it over only if that attempt died (>30 s old).
    $take = $pdo->prepare("UPDATE payment_checkouts SET updated_at = ? WHERE order_id = ? AND status = 'creating'
                           AND provider_order_id IS NULL AND updated_at < ?");
    $take->execute([$now, $o['id'], gmdate('Y-m-d H:i:s', time() - 30)]);
    if ($take->rowCount() !== 1) {
        send_json(409, ['error' => 'busy', 'retry' => true]);
    }
    $mine = true;
}
if (empty($chk['provider_order_id'])) {
    [$http, $ro] = rzp_request('POST', '/orders', [
        'amount' => $amount,
        'currency' => $o['currency'],
        'receipt' => $o['code'],                       // the #CP code, shown in the Razorpay dashboard
        'notes' => ['cp_code' => $o['code'], 'order_id' => (string)$o['id']],
    ]);
    if ($http !== 200 || !preg_match('/^order_[A-Za-z0-9]{6,30}$/', (string)($ro['id'] ?? ''))
        || (int)($ro['amount'] ?? -1) !== $amount) {
        // Release the slot so a later tap can try again.
        $pdo->prepare("UPDATE payment_checkouts SET updated_at = ? WHERE order_id = ? AND provider_order_id IS NULL")
            ->execute([gmdate('Y-m-d H:i:s', time() - 60), $o['id']]);
        error_log('[print.tfix.in pay] create order failed for ' . $o['code'] . ' (HTTP ' . $http . ')');
        fail(502, 'Online payment could not start. Please try again, or pay at the counter.');
    }
    $set = $pdo->prepare("UPDATE payment_checkouts SET provider_order_id = ?, status = 'created', updated_at = ?
                          WHERE order_id = ? AND provider_order_id IS NULL");
    $set->execute([$ro['id'], now(), $o['id']]);
    $chk = checkout_for((int)$o['id']);   // if another request won the race, use its order
} else {
    // Resuming: it may already be paid (webhook not here yet) — check before showing checkout again.
    $o = payment_reconcile($o);
    if ($o['payment_status'] === 'paid') {
        send_json(200, ['paid' => true, 'payment' => public_payment($o)]);
    }
}

send_json(200, [
    'key_id' => rzp_settings()['key_id'],              // public key id only; the secret never leaves the server
    'provider_order_id' => $chk['provider_order_id'],
    'amount_paise' => (int)$chk['amount_paise'],
    'currency' => $chk['currency'],
    'code' => $o['code'],
    'test' => payments_mode() === 'test',
    'payment' => public_payment($o),
]);
