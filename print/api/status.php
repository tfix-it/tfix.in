<?php
/**
 * GET /api/status.php?code=CP-105&t=TOKEN — a customer checks their order
 * (and the CLUTCH Rewards of the mobile number on it).
 * Both the code and the secret token from the order confirmation are needed,
 * so order codes can't be guessed to look up other people's orders.
 */
declare(strict_types=1);
require __DIR__ . '/lib.php';

require_method('GET');

$code = strtoupper(preg_replace('/[^A-Za-z0-9-]/', '', (string)($_GET['code'] ?? '')) ?? '');
$token = (string)($_GET['t'] ?? '');
// CP-104 style tokens (current) or TPXXXXXX codes (orders placed before the CLUTCHPRINT launch)
if (!preg_match('/^(CP-\d{3,9}|TP[A-Z0-9]{6})$/', $code) || !preg_match('/^[a-f0-9]{32}$/', $token)) {
    fail(404, 'Order not found.');
}

$st = db()->prepare('SELECT * FROM orders WHERE code = ?');
$st->execute([$code]);
$order = $st->fetch();
if (!$order || !hash_equals($order['token_hash'], hash('sha256', $token))) {
    fail(404, 'Order not found.');
}

header('Cache-Control: no-store, private');
// Prepaid and not yet confirmed? Ask Razorpay (throttled) — the customer may have closed the
// browser right after paying, or the webhook may be late. Only the server's own query counts.
if (($order['pay_mode'] ?? 'counter') === 'prepaid' && $order['payment_status'] !== 'paid') {
    $order = payment_reconcile($order);
}
$out = public_order($order, order_files((int)$order['id']));
if (!empty($order['razorpay_payment_id'])) {   // earlier add-on's fields, kept for older pages
    $out['paid_via'] = $order['paid_via'] ?: 'razorpay';
    $out['razorpay_payment_id'] = $order['razorpay_payment_id'];
}
$out['rewards'] = rewards_for($order['phone']) + [
    'order_reward' => order_reward((int)$order['id']),
    'history' => array_map(fn($e) => array_diff_key($e, ['note' => 1]), ledger_for($order['phone'], 10)),
];
send_json(200, $out);
