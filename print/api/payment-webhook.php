<?php
/**
 * POST /api/payment-webhook.php — Razorpay webhook (set this URL in Razorpay Dashboard > Webhooks).
 * Events: payment.captured, order.paid, payment.authorized, payment.failed.
 *
 * Razorpay's procedure: X-Razorpay-Signature = hex HMAC-SHA256 of the RAW request body, keyed with
 * the webhook secret. The raw body is verified before anything is parsed or changed.
 * A delivery is processed once (X-Razorpay-Event-Id is stored UNIQUE); Razorpay retries anything
 * that is not 2xx, for 24 h, in any order — payment_record() is idempotent and never downgrades.
 */
declare(strict_types=1);
require __DIR__ . '/lib.php';

require_method('POST');
header('Cache-Control: no-store, private');

$raw = (string)file_get_contents('php://input');
$secret = rzp_settings()['webhook_secret'];
$sig = (string)($_SERVER['HTTP_X_RAZORPAY_SIGNATURE'] ?? '');
if ($secret === '' || $sig === '' || !hash_equals(hash_hmac('sha256', $raw, $secret), $sig)) {
    usleep(200000);
    payment_event_log(null, 'webhook', null, null, 'bad_signature');
    fail(400, 'Invalid signature.');
}

$event = json_decode($raw, true);
if (!is_array($event)) {
    fail(400, 'Invalid body.');
}
$name = (string)($event['event'] ?? '');
$eventId = substr(preg_replace('/[^A-Za-z0-9_.-]/', '', (string)($_SERVER['HTTP_X_RAZORPAY_EVENT_ID'] ?? '')) ?? '', 0, 64);
$p = $event['payload']['payment']['entity'] ?? null;
$ro = $event['payload']['order']['entity'] ?? null;
$providerOrderId = (string)(is_array($p) ? ($p['order_id'] ?? '') : (is_array($ro) ? ($ro['id'] ?? '') : ''));
$paymentId = is_array($p) ? (string)($p['id'] ?? '') : '';

// Already processed this exact delivery? (Razorpay may redeliver the same event id.)
if ($eventId !== '') {
    $seen = db()->prepare('SELECT 1 FROM payment_events WHERE event_id = ?');
    $seen->execute([$eventId]);
    if ($seen->fetchColumn()) {
        send_json(200, ['ok' => true, 'duplicate' => true]);
    }
}

$st = db()->prepare('SELECT order_id FROM payment_checkouts WHERE provider_order_id = ?');
$st->execute([$providerOrderId]);
$orderId = (int)($st->fetchColumn() ?: 0);
if ($orderId === 0) {
    // Not one of ours (e.g. another integration on the same Razorpay account): acknowledge, change nothing.
    payment_event_log($eventId ?: null, $name, $providerOrderId ?: null, $paymentId ?: null, 'unknown_order');
    send_json(200, ['ok' => true, 'ignored' => true]);
}

$result = 'ignored';
if (in_array($name, ['payment.captured', 'order.paid'], true) && is_array($p)) {
    $result = payment_record($orderId, $p, 'webhook');
} elseif ($name === 'payment.authorized') {
    // Not money yet. Capture it from the server side (amount checked there), then record.
    $o = order_by_id($orderId);
    $result = $o ? (payment_reconcile($o, true)['payment_status'] ?? 'unknown') : 'no_order';
} elseif ($name === 'payment.failed') {
    payment_set_state($orderId, 'failed');   // no effect on an order that is already paid
    $result = 'failed_recorded';
}
payment_event_log($eventId ?: null, $name, $providerOrderId ?: null, $paymentId ?: null, $result);
if ($result === 'error') {
    fail(500, 'Try again.');   // database trouble: let Razorpay retry
}
send_json(200, ['ok' => true, 'result' => $result]);
