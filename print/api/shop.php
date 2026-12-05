<?php
/**
 * Shop API — used only by the T Print server on the shop PC.
 * Auth: header "X-TPrint-Token: <shop token>" (only its SHA-256 is stored in config).
 *
 *   GET  ?action=ping                 health check + upload limits
 *   GET  ?action=pending              orders waiting to be fetched, with file options. Prepaid orders appear
 *                                    only once their online payment is verified (payment_status = paid)
 *   GET  ?action=file&id=N            download one uploaded file
 *   POST ?action=ack     (JSON)       {order_id, files:[{file_id, job_id, pages, cost, error}]}
 *                                     marks the order received and deletes the files here
 *   POST ?action=status  (JSON)       {orders:[{order_id, status, files:[{file_id, job_status, paid, cost}]}]}
 *                                     a "collected" order credits CLUTCH Rewards (₹5 per ₹100)
 *   GET  ?action=rewards&phone=N      CLUTCH Rewards balance + recent history for a mobile number
 *   POST ?action=redeem  (JSON)       {phone, amount, note} use rewards at the counter (staff)
 *   GET  ?action=ledger_verify        check the tamper-evident rewards log (hash chain)
 *   GET  ?action=reward_claims        open orders where the customer claimed CLUTCH Rewards online
 *   POST ?action=cancel  (JSON)       {order_ids:[...]} or {all_open:true} cancel unfinished orders (staff)
 *   GET  ?action=repairs[&all=1]      repair bookings from repair.tfix.in (open ones by default)
 *   POST ?action=repair_update (JSON) {repair_id, status, quote, final_amount, paid, note}; collected+paid -> rewards
 *   GET  ?action=backup               full copy of every table (JSON) for the owner's backups
 */
declare(strict_types=1);
require __DIR__ . '/lib.php';

$provided = (string)($_SERVER['HTTP_X_TPRINT_TOKEN'] ?? '');
$expected = (string)(cfg()['shop_token_sha256'] ?? '');
if ($expected === '' || strlen($provided) < 32 || !hash_equals($expected, hash('sha256', $provided))) {
    usleep(300000);
    fail(401, 'Unauthorized');
}

// Heartbeat: the shop server calls this every minute, so the last call time
// tells customers (and staff) whether T Print on Shop PC 1 is running. A backup download is not a heartbeat.
$action = (string)($_GET['action'] ?? '');
if ($action !== 'backup') @file_put_contents(data_dir() . '/heartbeat', (string)time(), LOCK_EX);

$pdo = db();

function json_body(): array
{
    $data = json_decode((string)file_get_contents('php://input'), true);
    if (!is_array($data)) {
        fail(400, 'Expected a JSON body.');
    }
    return $data;
}

switch ($action) {
    case 'ping':
        require_method('GET');
        send_json(200, [
            'ok' => true,
            'time' => gmdate('c'),
            'upload_max_filesize' => ini_get('upload_max_filesize'),
            'post_max_size' => ini_get('post_max_size'),
            'max_file_uploads' => ini_get('max_file_uploads'),
        ]);

    case 'pending':
        require_method('GET');
        // Missed or late webhook? Ask Razorpay about recent unpaid prepaid orders (throttled per order).
        if (payments_mode() !== 'off') {
            $waiting = $pdo->prepare("SELECT o.* FROM orders o JOIN payment_checkouts c ON c.order_id = o.id
                WHERE o.status = 'pending' AND o.pay_mode = 'prepaid' AND o.payment_status IN ('unpaid', 'pending', 'failed')
                AND c.provider_order_id IS NOT NULL AND o.created_at >= ? ORDER BY o.id LIMIT 5");
            $waiting->execute([gmdate('Y-m-d H:i:s', time() - 3 * 86400)]);
            foreach ($waiting->fetchAll() as $w) {
                payment_reconcile($w, false, PAY_SHOP_RECHECK_SECONDS);
            }
        }
        // The print-eligibility rule: counter orders as before; prepaid orders only after verified payment.
        // (status 'paid' + not fetched yet = paid through the earlier add-on before the shop PC saw it)
        $orders = $pdo->query("SELECT * FROM orders WHERE (status = 'pending' OR (status = 'paid' AND fetched_at IS NULL))
                               AND (pay_mode = 'counter' OR payment_status = 'paid') ORDER BY id LIMIT 20")->fetchAll();
        $out = [];
        foreach ($orders as $o) {
            $files = [];
            foreach (order_files((int)$o['id']) as $f) {
                $files[] = [
                    'file_id' => (int)$f['id'], 'original_name' => $f['original_name'], 'ext' => $f['ext'],
                    'size_bytes' => (int)$f['size_bytes'], 'color' => (bool)$f['color'],
                    'doubleside' => (bool)$f['doubleside'], 'duplex_edge' => $f['duplex_edge'],
                    'paper_size' => $f['paper_size'], 'orientation' => $f['orientation'],
                    'pages_per_sheet' => (int)$f['pages_per_sheet'], 'copies' => (int)$f['copies'],
                    'pages_range' => $f['pages_range'], 'available' => (int)$f['file_deleted'] === 0,
                ];
            }
            $group = null;
            if (!empty($o['group_id'])) {
                $gs = $pdo->prepare('SELECT code, title FROM print_groups WHERE id = ?');
                $gs->execute([(int)$o['group_id']]);
                $group = $gs->fetch() ?: null;
            }
            $out[] = [
                'order_id' => (int)$o['id'], 'code' => $o['code'], 'phone' => $o['phone'], 'name' => $o['name'],
                'notes' => $o['notes'], 'created_at' => iso($o['created_at']), 'files' => $files, 'group' => $group,
                'online_paid' => order_online_paid($o),   // kept for the earlier add-on's contract
                // Verified online payment: T Print marks the jobs paid (audited) instead of waiting for staff.
                'payment' => [
                    'mode' => $o['pay_mode'],
                    'status' => $o['payment_status'],
                    'paid_paise' => $o['paid_paise'] !== null ? (int)$o['paid_paise'] : null,
                    'ref' => $o['payment_ref'],
                    'reward' => public_reward($o),   // CLUTCH Rewards claimed (paise) — shown on the job label
                ],
            ];
        }
        send_json(200, ['orders' => $out]);

    case 'file':
        require_method('GET');
        $st = $pdo->prepare('SELECT * FROM order_files WHERE id = ?');
        $st->execute([(int)($_GET['id'] ?? 0)]);
        $f = $st->fetch();
        $path = $f ? data_dir() . '/uploads/' . basename($f['stored_name']) : '';
        if (!$f || (int)$f['file_deleted'] === 1 || !is_file($path)) {
            fail(404, 'File not available.');
        }
        header('Content-Type: application/octet-stream');
        header('Content-Length: ' . filesize($path));
        header('Cache-Control: no-store');
        header('X-Content-Type-Options: nosniff');
        readfile($path);
        exit;

    case 'ack':
        require_method('POST');
        $body = json_body();
        $orderId = (int)($body['order_id'] ?? 0);
        $st = $pdo->prepare('SELECT * FROM orders WHERE id = ?');
        $st->execute([$orderId]);
        $order = $st->fetch();
        if (!$order) {
            fail(404, 'Order not found.');
        }
        $byId = [];
        foreach (order_files($orderId) as $f) {
            $byId[(int)$f['id']] = $f;
        }
        $total = 0.0;
        $onlinePaid = order_online_paid($order) ? 1 : 0;
        $upd = $pdo->prepare('UPDATE order_files SET job_id = ?, pages = ?, cost = ?, error = ?, job_status = ?,
                              paid = CASE WHEN ? = 1 AND ? IS NULL THEN 1 ELSE paid END WHERE id = ? AND order_id = ?');
        foreach ((array)($body['files'] ?? []) as $r) {
            $fid = (int)($r['file_id'] ?? 0);
            if (!isset($byId[$fid])) {
                continue;
            }
            $error = isset($r['error']) && $r['error'] !== null ? clean_text((string)$r['error'], 200) : null;
            $cost = isset($r['cost']) && is_numeric($r['cost']) ? round((float)$r['cost'], 2) : null;
            $upd->execute([
                isset($r['job_id']) ? (int)$r['job_id'] : null,
                isset($r['pages']) ? (int)$r['pages'] : null,
                $cost, $error, $error === null ? 'queued' : 'failed', $onlinePaid, $error, $fid, $orderId,
            ]);
            $total += $cost ?? 0;
            if ($error === null) {
                delete_stored_file($byId[$fid]);   // the shop has it now
            }
        }
        $pdo->prepare("UPDATE orders SET status = CASE WHEN status = 'pending' THEN 'received' ELSE status END,
                       confirmed_total = ?, fetched_at = COALESCE(fetched_at, ?), updated_at = ? WHERE id = ?")
            ->execute([round($total, 2), now(), now(), $orderId]);
        send_json(200, ['ok' => true]);

    case 'status':
        require_method('POST');
        $body = json_body();
        // A cancelled order stays cancelled (staff cancelled it on the website).
        $setOrder = $pdo->prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ? AND status <> 'cancelled'");
        $cur = $pdo->prepare('SELECT * FROM orders WHERE id = ?');
        // an order paid online stays paid even if the shop PC still reports a job as unpaid
        $setFile = $pdo->prepare('UPDATE order_files SET job_status = ?, paid = CASE WHEN ? = 1 THEN 1 ELSE ? END WHERE id = ? AND order_id = ?');
        $setCost = $pdo->prepare('UPDATE order_files SET cost = ? WHERE id = ? AND order_id = ?');
        $setTotal = $pdo->prepare('UPDATE orders SET confirmed_total = (SELECT ROUND(COALESCE(SUM(cost), 0), 2) FROM order_files
                                   WHERE order_id = ? AND error IS NULL) WHERE id = ?');
        $n = 0;
        foreach ((array)($body['orders'] ?? []) as $o) {
            $oid = (int)($o['order_id'] ?? 0);
            $status = (string)($o['status'] ?? '');
            if ($oid <= 0 || !in_array($status, ORDER_STATUSES, true)) {
                continue;
            }
            $cur->execute([$oid]);
            $row = $cur->fetch();
            if (!$row || $row['status'] === 'cancelled') {
                continue;   // unknown or cancelled order: ignore the update
            }
            $onlinePaid = order_online_paid($row);
            if ($onlinePaid && $status === 'received') {
                $status = 'paid';   // never shown as unpaid again after an online payment
            }
            $setOrder->execute([$status, now(), $oid]);
            if ($status === 'ready') {
                notify_ready($oid);   // ready alert to the customer's phone (only phones not yet told)
            }
            $costs = false;
            foreach ((array)($o['files'] ?? []) as $f) {
                $fid = (int)($f['file_id'] ?? 0);
                $js = (string)($f['job_status'] ?? '');
                if (in_array($js, JOB_STATUSES, true)) {
                    $setFile->execute([$js, $onlinePaid ? 1 : 0, !empty($f['paid']) ? 1 : 0, $fid, $oid]);
                }
                // Final price from T Print (staff may have corrected it after the order came in).
                if (isset($f['cost']) && is_numeric($f['cost']) && $f['cost'] >= 0 && $f['cost'] <= 1000000) {
                    $setCost->execute([round((float)$f['cost'], 2), $fid, $oid]);
                    $costs = true;
                }
            }
            if ($costs) {
                $setTotal->execute([$oid, $oid]);
            }
            // Paid at the shop: rewards the customer claimed for this order are now spent.
            if (in_array($status, REWARD_PAID_STATUSES, true) && $row['reward_state'] === 'held') {
                $pdo->beginTransaction();
                try {
                    $fresh = order_by_id($oid);
                    $cap = ($fresh['pay_mode'] === 'counter' && $fresh['confirmed_total'] !== null)
                        ? (int)round((float)$fresh['confirmed_total'] * 100) : null;
                    reward_use_hold($oid, $cap);
                    $pdo->commit();
                } catch (Throwable $e) {
                    if ($pdo->inTransaction()) {
                        $pdo->rollBack();
                    }
                    error_log('[tprint rewards] use hold ' . $oid . ': ' . get_class($e));
                }
            }
            if ($status === 'collected') {
                credit_order($oid);
                @unlink(data_dir() . '/green-stats.json');   // green counter refreshes
            }
            $n++;
        }
        $paidIds = array_map('intval', $pdo->query("SELECT id FROM orders WHERE (payment_status = 'paid'
            OR (razorpay_payment_id IS NOT NULL AND razorpay_payment_id <> '')) AND status NOT IN ('collected', 'cancelled')")->fetchAll(PDO::FETCH_COLUMN));
        send_json(200, ['ok' => true, 'updated' => $n, 'online_paid_ids' => $paidIds]);

    case 'reward_claims':
        // Shop PC: open orders on which the customer claimed CLUTCH Rewards (to show on the job label;
        // covers_all = the rewards pay the whole confirmed price, so the job can be marked paid).
        require_method('GET');
        $rows = $pdo->query("SELECT * FROM orders WHERE reward_paise > 0 AND reward_state IN ('held', 'used')
                             AND status NOT IN ('cancelled', 'collected') ORDER BY id DESC LIMIT 200")->fetchAll();
        send_json(200, ['claims' => array_map(function ($o) {
            $r = public_reward($o);
            $base = order_reward_base_paise($o);
            return ['order_id' => (int)$o['id'], 'code' => $o['code'], 'mode' => $o['pay_mode'], 'reward_paise' => $r['paise'],
                    'state' => $r['state'], 'covers_all' => $o['pay_mode'] === 'counter' && $base !== null && $base > 0 && $r['paise'] >= $base];
        }, $rows)]);

    case 'paid_orders':
        // Kept from the earlier add-on: open orders that were paid online.
        require_method('GET');
        $rows = $pdo->query("SELECT id, code, payment_ref, razorpay_payment_id, updated_at FROM orders WHERE (payment_status = 'paid'
            OR (razorpay_payment_id IS NOT NULL AND razorpay_payment_id <> '')) AND status NOT IN ('collected', 'cancelled') ORDER BY id")->fetchAll();
        send_json(200, ['orders' => array_map(fn($r) => [
            'order_id' => (int)$r['id'], 'code' => (string)$r['code'],
            'razorpay_payment_id' => (string)($r['payment_ref'] ?: $r['razorpay_payment_id']), 'updated_at' => iso($r['updated_at']),
        ], $rows)]);

    case 'cancel':
        // Staff: cancel orders that are not finished. {order_ids:[...]} or {all_open:true}.
        // Files still waiting here are deleted. Collected and already-cancelled orders are left alone.
        require_method('POST');
        $body = json_body();
        $open = "status NOT IN ('collected', 'cancelled')";
        if (!empty($body['all_open'])) {
            // "Cancel all open" never touches an order the customer already paid online (that needs a refund decision).
            $ids = array_map('intval', $pdo->query("SELECT id FROM orders WHERE $open AND payment_status <> 'paid'
                AND (razorpay_payment_id IS NULL OR razorpay_payment_id = '')")->fetchAll(PDO::FETCH_COLUMN));
        } else {
            $ids = array_values(array_filter(array_map('intval', (array)($body['order_ids'] ?? [])), fn($i) => $i > 0));
        }
        $done = [];
        $set = $pdo->prepare("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ? AND $open");
        $get = $pdo->prepare('SELECT code FROM orders WHERE id = ?');
        $cur = $pdo->prepare('SELECT status FROM orders WHERE id = ?');
        foreach ($ids as $oid) {
            $cur->execute([$oid]);
            $was = $cur->fetchColumn();
            if ($was !== false && !in_array($was, ['collected', 'cancelled'], true)) {
                $set->execute([now(), $oid]);
                reward_release($oid);           // rewards held for a cancelled order go back to the customer
                reward_return_on_cancel($oid);  // ...and so do rewards it was already paid with
                foreach (order_files($oid) as $f) {
                    delete_stored_file($f);
                }
                $get->execute([$oid]);
                $done[] = (string)$get->fetchColumn();
            }
        }
        send_json(200, ['ok' => true, 'cancelled' => $done]);

    case 'repairs':
        // Staff: repair bookings from repair.tfix.in. ?all=1 includes finished ones (latest 100).
        require_method('GET');
        $sql = !empty($_GET['all'])
            ? 'SELECT * FROM repairs ORDER BY id DESC LIMIT 100'
            : "SELECT * FROM repairs WHERE status NOT IN ('collected', 'cancelled') ORDER BY id LIMIT 200";
        $out = [];
        foreach ($pdo->query($sql)->fetchAll() as $r) {
            $diag = $r['diagnosis'] !== null ? json_decode((string)$r['diagnosis'], true) : null;
            $out[] = ['repair_id' => (int)$r['id'], 'phone' => $r['phone'], 'diagnosis' => is_array($diag) ? $diag : null,
                      'reward' => repair_reward((int)$r['id'])] + public_repair($r);
        }
        send_json(200, ['repairs' => $out]);

    case 'repair_update':
        // Staff: {repair_id, status?, quote?, final_amount?, paid?, note?}. Collected + paid credits rewards.
        require_method('POST');
        $body = json_body();
        $rid = (int)($body['repair_id'] ?? 0);
        $st = $pdo->prepare('SELECT * FROM repairs WHERE id = ?');
        $st->execute([$rid]);
        $r = $st->fetch();
        if (!$r) {
            fail(404, 'Repair not found.');
        }
        $money = function ($v) {
            if ($v === null || $v === '') {
                return null;
            }
            if (!is_numeric($v) || (float)$v < 0 || (float)$v > 1000000) {
                fail(400, 'Enter amounts in rupees.');
            }
            return round((float)$v, 2);
        };
        $status = array_key_exists('status', $body) ? (string)$body['status'] : $r['status'];
        if (!in_array($status, REPAIR_STATUSES, true)) {
            fail(400, 'Unknown repair status.');
        }
        if ($r['status'] === 'collected' && $status !== 'collected') {
            fail(409, 'This repair is already collected.');
        }
        $quote = array_key_exists('quote', $body) ? $money($body['quote']) : ($r['quote'] !== null ? (float)$r['quote'] : null);
        $final = array_key_exists('final_amount', $body) ? $money($body['final_amount']) : ($r['final_amount'] !== null ? (float)$r['final_amount'] : null);
        $paid = array_key_exists('paid', $body) ? (!empty($body['paid']) ? 1 : 0) : (int)$r['paid'];
        $note = array_key_exists('note', $body) ? clean_text((string)$body['note'], 300) : $r['staff_note'];
        if ($status === 'collected' && ($final === null || !$paid)) {
            fail(400, 'Enter the final amount and mark it paid before collected.');
        }
        $pdo->prepare('UPDATE repairs SET status = ?, quote = ?, final_amount = ?, paid = ?, staff_note = ?, updated_at = ? WHERE id = ?')
            ->execute([$status, $quote, $final, $paid, $note, now(), $rid]);
        if ($status === 'collected') {
            credit_repair($rid);
        }
        $st->execute([$rid]);
        $r = $st->fetch();
        send_json(200, ['ok' => true, 'repair_id' => $rid, 'phone' => $r['phone'], 'reward' => repair_reward($rid)] + public_repair($r));

    case 'rewards':
        require_method('GET');
        $phone = normalize_phone((string)($_GET['phone'] ?? ''));
        if ($phone === null) {
            fail(400, 'Not a valid 10-digit mobile number.');
        }
        $st = $pdo->prepare('SELECT c.order_id, c.amount, c.reward, c.created_at, o.code, o.name FROM reward_credits c
                             LEFT JOIN orders o ON o.id = c.order_id WHERE c.phone = ? ORDER BY c.created_at DESC LIMIT 10');
        $st->execute([$phone]);
        $credits = array_map(fn($r) => [
            'code' => $r['code'], 'name' => $r['name'], 'amount' => (float)$r['amount'],
            'reward' => (float)$r['reward'], 'at' => iso($r['created_at']),
        ], $st->fetchAll());
        $st = $pdo->prepare('SELECT amount, note, created_at FROM reward_redemptions WHERE phone = ? ORDER BY id DESC LIMIT 10');
        $st->execute([$phone]);
        $used = array_map(fn($r) => ['amount' => (float)$r['amount'], 'note' => $r['note'], 'at' => iso($r['created_at'])], $st->fetchAll());
        $st = $pdo->prepare('SELECT name FROM orders WHERE phone = ? ORDER BY id DESC LIMIT 1');
        $st->execute([$phone]);
        $r = rewards_for($phone);
        $r['phone'] = $phone;   // staff see the full number
        send_json(200, $r + ['name' => (string)($st->fetchColumn() ?: ''), 'credits' => $credits, 'redemptions' => $used,
                             'history' => ledger_for($phone, 30), 'ledger' => ledger_verify()]);

    case 'redeem':
        // Staff use a customer's rewards at the counter (the bill is reduced by this amount).
        require_method('POST');
        $body = json_body();
        $phone = normalize_phone((string)($body['phone'] ?? ''));
        $amount = $body['amount'] ?? null;
        if ($phone === null) {
            fail(400, 'Not a valid 10-digit mobile number.');
        }
        if (!is_numeric($amount) || (float)$amount <= 0 || round((float)$amount, 2) != (float)$amount) {
            fail(400, 'Enter an amount in rupees, e.g. 5 or 10.');
        }
        $amount = round((float)$amount, 2);
        $note = clean_text((string)($body['note'] ?? ''), 100);
        $pdo->beginTransaction();
        $balance = rewards_for($phone)['balance'];
        if ($amount > $balance + 0.001) {
            $pdo->rollBack();
            fail(409, 'Only ₹' . $balance . ' of rewards available for this number.');
        }
        $pdo->prepare('INSERT INTO reward_redemptions (phone, amount, note, created_at) VALUES (?, ?, ?, ?)')
            ->execute([$phone, $amount, $note, now()]);
        $entry = ledger_append($phone, 'redeem', null, $amount, -$amount, $note);
        $pdo->commit();
        send_json(200, ['ok' => true, 'phone' => $phone, 'used' => $amount, 'balance' => rewards_for($phone)['balance'],
                        'receipt' => substr($entry['hash'], 0, 12)]);

    case 'ledger_verify':
        require_method('GET');
        send_json(200, ledger_verify());

    case 'backup':
        require_method('GET');
        $tables = ['orders', 'order_files', 'reward_credits', 'reward_redemptions', 'reward_ledger', 'repairs',
                   'repair_credits', 'print_groups', 'push_subs', 'rate_events'];
        $out = ['generated' => gmdate('c'), 'driver' => $pdo->getAttribute(PDO::ATTR_DRIVER_NAME), 'tables' => [], 'ledger' => ledger_verify()];
        foreach ($tables as $t) {
            $out['tables'][$t] = $pdo->query("SELECT * FROM $t ORDER BY 1")->fetchAll(PDO::FETCH_ASSOC);
        }
        header('Content-Disposition: attachment; filename="clutchprint-backup-' . gmdate('Ymd-His') . '.json"');
        send_json(200, $out);

    default:
        fail(404, 'Unknown action.');
}
