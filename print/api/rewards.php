<?php
/**
 * POST /api/rewards.php — customers claim their CLUTCH Rewards before paying.
 *
 * JSON body:
 *   {action: "check", phone, proofs}          -> {verified, balance, held}   (balance = can be used now, ₹)
 *   {action: "apply", code, token, proofs}    -> use rewards on a pay-at-counter order once the shop has
 *                                                confirmed its price (before the customer pays)
 *   {action: "release", code, token}          -> give back rewards claimed on a counter order not paid yet
 *
 * proofs = [{code, token}, ...] of earlier orders saved on this phone. The balance is shown and used only
 * when one of them is a paid / collected order of the same mobile number (see rewards_proof_ok in lib.php):
 * knowing someone's number is not enough. Online orders claim rewards in order.php (use_rewards=1).
 */
declare(strict_types=1);
require __DIR__ . '/lib.php';

require_method('POST');
header('Cache-Control: no-store, private');

$pdo = db();
$body = json_decode((string)file_get_contents('php://input'), true);
$body = is_array($body) ? $body : [];
$action = (string)($body['action'] ?? '');

// Light rate limit per IP (shares the order limiter's table with a prefix).
$key = 'rw:' . client_ip();
$pdo->prepare('DELETE FROM rate_events WHERE created_at < ?')->execute([gmdate('Y-m-d H:i:s', time() - 3600)]);
$st = $pdo->prepare('SELECT COUNT(*) FROM rate_events WHERE ip = ?');
$st->execute([$key]);
if ((int)$st->fetchColumn() >= 120) {
    fail(429, 'Too many requests. Please try again in a while.');
}
$pdo->prepare('INSERT INTO rate_events (ip, created_at) VALUES (?, ?)')->execute([$key, now()]);

function rewards_order(array $body): array
{
    $code = strtoupper(preg_replace('/[^A-Za-z0-9-]/', '', (string)($body['code'] ?? '')) ?? '');
    $token = (string)($body['token'] ?? '');
    if (!preg_match('/^CP-\d{3,9}$/', $code) || !preg_match('/^[a-f0-9]{32}$/', $token)) {
        fail(404, 'Order not found.');
    }
    $st = db()->prepare('SELECT * FROM orders WHERE code = ?');
    $st->execute([$code]);
    $o = $st->fetch();
    if (!$o || !hash_equals($o['token_hash'], hash('sha256', $token))) {
        fail(404, 'Order not found.');
    }
    return $o;
}

if ($action === 'check') {
    $phone = normalize_phone((string)($body['phone'] ?? ''));
    if ($phone === null) {
        fail(400, 'Enter a valid 10-digit mobile number.');
    }
    if (!rewards_proof_ok($phone, $body['proofs'] ?? null)) {
        send_json(200, ['verified' => false]);   // no balance shown to an unproven phone
    }
    rewards_release_stale($phone);
    $r = rewards_for($phone);
    send_json(200, ['verified' => true, 'balance' => $r['balance'], 'held' => $r['held'], 'earned' => $r['earned'],
                    'redeemed' => $r['redeemed'], 'phone' => $r['phone'], 'ledger' => ledger_for($phone, 10)]);
}

if ($action === 'apply') {
    $o = rewards_order($body);
    if ($o['pay_mode'] !== 'counter') {
        fail(409, 'Online orders take rewards when you send them.');
    }
    if ($o['status'] !== 'received' || $o['confirmed_total'] === null) {
        fail(409, 'Rewards can be used once the shop confirms the price, before you pay.');
    }
    if (in_array($o['reward_state'], ['held', 'used'], true)) {
        send_json(200, ['payment' => public_payment($o)]);   // already claimed (double tap)
    }
    if (!rewards_proof_ok($o['phone'], $body['proofs'] ?? null, (int)$o['id'])) {
        fail(403, 'To use CLUTCH Rewards, open this order on the phone you used before — or use them at the counter.');
    }
    rewards_lock($o['phone']);
    try {
        $pdo->beginTransaction();
        rewards_release_stale($o['phone']);
        $o = order_by_id((int)$o['id'], true);
        $use = reward_claim_paise($o['phone'], (int)round((float)$o['confirmed_total'] * 100), false);
        if ($use <= 0) {
            $pdo->rollBack();
            fail(409, 'No CLUTCH Rewards available for this number yet.');
        }
        $pdo->prepare("UPDATE orders SET reward_paise = ?, reward_state = 'held', updated_at = ? WHERE id = ? AND reward_state IN ('', 'released')")
            ->execute([$use, now(), $o['id']]);
        $pdo->commit();
    } finally {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        rewards_unlock($o['phone']);
    }
    send_json(200, ['payment' => public_payment(order_by_id((int)$o['id']))]);
}

if ($action === 'release') {
    $o = rewards_order($body);
    if ($o['pay_mode'] !== 'counter' || $o['reward_state'] !== 'held' || order_is_paid($o)) {
        fail(409, 'These rewards can no longer be given back here. Ask at the counter.');
    }
    reward_release((int)$o['id']);
    send_json(200, ['payment' => public_payment(order_by_id((int)$o['id']))]);
}

fail(400, 'Unknown action.');
