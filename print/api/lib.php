<?php
/**
 * T Print online order inbox — shared helpers.
 *
 * Customers place orders on print.tfix.in at any time. Orders and files are
 * kept here until the T Print shop server (on the shop PC) fetches them
 * through shop.php. Files are stored OUTSIDE the web root and deleted from
 * this server once the shop has them.
 */
declare(strict_types=1);

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    http_response_code(404);
    exit;
}

const ALLOWED_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'docx', 'pptx', 'ppt'];
const MAX_FILES_PER_ORDER = 10;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_ORDER_BYTES = 60 * 1024 * 1024;
const ORDERS_PER_IP_PER_HOUR = 6;
const ALLOWED_PPS = [1, 2, 4, 6, 8, 9, 12, 16];
const ORDER_STATUSES = ['pending', 'received', 'paid', 'printing', 'ready', 'collected', 'cancelled'];
const JOB_STATUSES = ['queued', 'printing', 'ready', 'collected', 'failed'];
// CLUTCH Rewards: every ₹100 of collected (paid) online prints earns ₹5, per mobile number.
const REWARD_STEP = 100;
const REWARD_PER_STEP = 5;

const SERVICE_PAUSED = 'Online ordering is paused for a moment. Please try again in a few minutes, or call the shop.';

function cfg(): array
{
    static $c = null;
    if ($c === null) {
        $path = getenv('TPRINT_CLOUD_CONFIG') ?: dirname(__DIR__) . '/_private/config.php';
        if (!is_file($path)) {
            fail(503, 'Online ordering is not configured yet.');
        }
        try {
            $c = require $path;
        } catch (Throwable $e) {
            // Never log $e->getMessage(): for a typo on the password line PHP quotes the password.
            error_log('[print.tfix.in] _private/config.php cannot be read: ' . get_class($e) . ' on line ' . $e->getLine());
            $c = null;
        }
        if (!is_array($c) || empty($c['db_dsn'])) {
            $c = null;
            fail(503, SERVICE_PAUSED);
        }
    }
    return $c;
}

function data_dir(): string
{
    $c = cfg();
    // Default: next to public_html, so files are never reachable from the web.
    $dir = $c['data_dir'] ?? dirname(__DIR__, 3) . '/tprint-data';
    if (!is_dir($dir . '/uploads') && !mkdir($dir . '/uploads', 0700, true) && !is_dir($dir . '/uploads')) {
        fail(500, 'Storage unavailable.');
    }
    return $dir;
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo === null) {
        $c = cfg();
        try {
            $pdo = new PDO($c['db_dsn'], $c['db_user'] ?? null, $c['db_pass'] ?? null, [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => false,
            ]);
        } catch (PDOException $e) {
            // e.g. 1045 = wrong password in _private/config.php (changed in hPanel but not here).
            error_log('[print.tfix.in] database connection failed: error ' . $e->getCode()
                . ' - check db_user/db_pass in _private/config.php against hPanel > Databases');
            $pdo = null;
            fail(503, SERVICE_PAUSED);
        }
        ensure_schema($pdo);
    }
    return $pdo;
}

function ensure_schema(PDO $pdo): void
{
    $flag = data_dir() . '/.schema-v8';
    if (is_file($flag)) {
        return;
    }
    $mysql = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
    $pk = $mysql ? 'INT UNSIGNED AUTO_INCREMENT PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
    $tail = $mysql ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4' : '';
    $pdo->exec("CREATE TABLE IF NOT EXISTS orders (
        id $pk,
        code VARCHAR(12) NOT NULL UNIQUE,
        token_hash CHAR(64) NOT NULL,
        phone VARCHAR(15) NOT NULL,
        name VARCHAR(60) NOT NULL,
        notes VARCHAR(400) NOT NULL DEFAULT '',
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        est_total DECIMAL(10,2) NULL,
        confirmed_total DECIMAL(10,2) NULL,
        created_at DATETIME NOT NULL,
        updated_at DATETIME NOT NULL,
        fetched_at DATETIME NULL
    )$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS order_files (
        id $pk,
        order_id INT NOT NULL,
        original_name VARCHAR(200) NOT NULL,
        ext VARCHAR(8) NOT NULL,
        stored_name VARCHAR(64) NOT NULL,
        size_bytes INT NOT NULL,
        color TINYINT NOT NULL DEFAULT 0,
        doubleside TINYINT NOT NULL DEFAULT 0,
        duplex_edge VARCHAR(8) NOT NULL DEFAULT 'long',
        paper_size VARCHAR(4) NOT NULL DEFAULT 'A4',
        orientation VARCHAR(10) NOT NULL DEFAULT 'portrait',
        pages_per_sheet TINYINT NOT NULL DEFAULT 1,
        copies SMALLINT NOT NULL DEFAULT 1,
        pages_range VARCHAR(100) NOT NULL DEFAULT '',
        est_pages INT NULL,
        job_id INT NULL,
        pages INT NULL,
        cost DECIMAL(10,2) NULL,
        job_status VARCHAR(20) NULL,
        paid TINYINT NOT NULL DEFAULT 0,
        error VARCHAR(200) NULL,
        file_deleted TINYINT NOT NULL DEFAULT 0
    )$tail");
    // v3: CLUTCH Rewards ledger. The mobile number is the customer's rewards ID.
    // One credit per collected order (order_id is the key, so it is never counted twice).
    $pdo->exec("CREATE TABLE IF NOT EXISTS reward_credits (
        order_id INT NOT NULL PRIMARY KEY,
        phone VARCHAR(15) NOT NULL,
        amount DECIMAL(10,2) NOT NULL,
        reward DECIMAL(10,2) NOT NULL,
        created_at DATETIME NOT NULL
    )$tail");
    // Rewards used at the counter (entered by staff in T Print admin).
    $pdo->exec("CREATE TABLE IF NOT EXISTS reward_redemptions (
        id $pk,
        phone VARCHAR(15) NOT NULL,
        amount DECIMAL(10,2) NOT NULL,
        note VARCHAR(100) NOT NULL DEFAULT '',
        created_at DATETIME NOT NULL
    )$tail");
    // v4: tamper-evident log of every credit and use. Each entry stores the SHA-256 of the
    // previous one, so changing or deleting any past entry breaks the chain (see ledger_verify).
    $pdo->exec("CREATE TABLE IF NOT EXISTS reward_ledger (
        seq INT NOT NULL PRIMARY KEY,
        phone VARCHAR(15) NOT NULL,
        kind VARCHAR(10) NOT NULL,
        order_id INT NULL,
        amount DECIMAL(10,2) NOT NULL,
        points DECIMAL(10,2) NOT NULL,
        balance_after DECIMAL(10,2) NOT NULL,
        note VARCHAR(100) NOT NULL DEFAULT '',
        created_at DATETIME NOT NULL,
        prev_hash CHAR(64) NOT NULL,
        hash CHAR(64) NOT NULL
    )$tail");
    foreach (['CREATE INDEX idx_credit_phone ON reward_credits (phone)', 'CREATE INDEX idx_redeem_phone ON reward_redemptions (phone)',
              'CREATE INDEX idx_ledger_phone ON reward_ledger (phone)'] as $sql) {
        try {
            $pdo->exec($sql);
        } catch (PDOException $e) {
            // already there
        }
    }
    // v5: repair.tfix.in bookings (same customer = same mobile number, same CLUTCH Rewards).
    $pdo->exec("CREATE TABLE IF NOT EXISTS repairs (
        id $pk,
        code VARCHAR(12) NOT NULL UNIQUE,
        token_hash CHAR(64) NOT NULL,
        phone VARCHAR(15) NOT NULL,
        name VARCHAR(60) NOT NULL,
        device_type VARCHAR(12) NOT NULL,
        brand VARCHAR(40) NOT NULL DEFAULT '',
        model VARCHAR(60) NOT NULL DEFAULT '',
        issues VARCHAR(300) NOT NULL DEFAULT '',
        description VARCHAR(600) NOT NULL DEFAULT '',
        visit_date DATE NULL,
        diagnosis TEXT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'requested',
        quote DECIMAL(10,2) NULL,
        final_amount DECIMAL(10,2) NULL,
        paid TINYINT NOT NULL DEFAULT 0,
        staff_note VARCHAR(300) NOT NULL DEFAULT '',
        created_at DATETIME NOT NULL,
        updated_at DATETIME NOT NULL
    )$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS repair_credits (
        repair_id INT NOT NULL PRIMARY KEY,
        phone VARCHAR(15) NOT NULL,
        amount DECIMAL(10,2) NOT NULL,
        reward DECIMAL(10,2) NOT NULL,
        created_at DATETIME NOT NULL
    )$tail");
    foreach (['CREATE INDEX idx_repair_phone ON repairs (phone)', 'CREATE INDEX idx_rcredit_phone ON repair_credits (phone)'] as $sql) {
        try {
            $pdo->exec($sql);
        } catch (PDOException $e) {
            // already there
        }
    }
    // v6: green counter (blank pages the customer skipped), group/class orders, ready alerts (web push).
    foreach (['ALTER TABLE order_files ADD COLUMN blank_skipped INT NOT NULL DEFAULT 0',
              'ALTER TABLE orders ADD COLUMN group_id INT NULL'] as $sql) {
        try {
            $pdo->exec($sql);
        } catch (PDOException $e) {
            // column already there
        }
    }
    $pdo->exec("CREATE TABLE IF NOT EXISTS print_groups (
        id $pk,
        code VARCHAR(12) NOT NULL UNIQUE,
        admin_hash CHAR(64) NOT NULL,
        title VARCHAR(80) NOT NULL,
        rep_name VARCHAR(60) NOT NULL,
        rep_phone VARCHAR(15) NOT NULL,
        note VARCHAR(200) NOT NULL DEFAULT '',
        deadline DATE NULL,
        status VARCHAR(10) NOT NULL DEFAULT 'open',
        created_at DATETIME NOT NULL,
        updated_at DATETIME NOT NULL
    )$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS push_subs (
        id $pk,
        order_id INT NOT NULL,
        endpoint_hash CHAR(64) NOT NULL,
        endpoint VARCHAR(700) NOT NULL,
        created_at DATETIME NOT NULL,
        notified_at DATETIME NULL
    )$tail");
    foreach (['CREATE INDEX idx_orders_group ON orders (group_id)', 'CREATE UNIQUE INDEX idx_push_unique ON push_subs (order_id, endpoint_hash)',
              'CREATE INDEX idx_push_endpoint ON push_subs (endpoint_hash)'] as $sql) {
        try {
            $pdo->exec($sql);
        } catch (PDOException $e) {
            // already there
        }
    }
    $pdo->exec("CREATE TABLE IF NOT EXISTS rate_events (
        id $pk,
        ip VARCHAR(45) NOT NULL,
        created_at DATETIME NOT NULL
    )$tail");
    // v7: online payments. Payment state is separate from print status; amounts are integer paise.
    // Existing orders keep pay_mode 'counter' / payment_status 'none' = exactly the old behaviour.
    foreach (["ALTER TABLE orders ADD COLUMN pay_mode VARCHAR(10) NOT NULL DEFAULT 'counter'",
              'ALTER TABLE orders ADD COLUMN amount_due_paise INT NULL',
              "ALTER TABLE orders ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'INR'",
              "ALTER TABLE orders ADD COLUMN payment_status VARCHAR(12) NOT NULL DEFAULT 'none'",
              'ALTER TABLE orders ADD COLUMN paid_paise INT NULL',
              'ALTER TABLE orders ADD COLUMN paid_at DATETIME NULL',
              'ALTER TABLE orders ADD COLUMN payment_ref VARCHAR(40) NULL',
              'ALTER TABLE orders ADD COLUMN pay_checked_at DATETIME NULL',
              // Columns of the earlier server-only Razorpay add-on (create-order.php / verify-payment.php).
              // Created here too so the legacy rules in shop.php work on every database.
              'ALTER TABLE orders ADD COLUMN razorpay_order_id VARCHAR(64) NULL',
              'ALTER TABLE orders ADD COLUMN razorpay_payment_id VARCHAR(64) NULL',
              'ALTER TABLE orders ADD COLUMN razorpay_paid_at DATETIME NULL',
              'ALTER TABLE orders ADD COLUMN paid_via VARCHAR(24) NULL'] as $sql) {
        try {
            $pdo->exec($sql);
        } catch (PDOException $e) {
            // column already there
        }
    }
    // One Razorpay order per #CP order (UNIQUE order_id): double taps and retries reuse it,
    // so a customer can never be asked to pay the same order twice.
    $pdo->exec("CREATE TABLE IF NOT EXISTS payment_checkouts (
        id $pk,
        order_id INT NOT NULL UNIQUE,
        provider VARCHAR(12) NOT NULL DEFAULT 'razorpay',
        provider_order_id VARCHAR(40) NULL UNIQUE,
        amount_paise INT NOT NULL,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        status VARCHAR(12) NOT NULL DEFAULT 'creating',
        created_at DATETIME NOT NULL,
        updated_at DATETIME NOT NULL
    )$tail");
    // Every captured payment, once (UNIQUE provider_payment_id).
    $pdo->exec("CREATE TABLE IF NOT EXISTS payments (
        id $pk,
        order_id INT NOT NULL,
        provider VARCHAR(12) NOT NULL DEFAULT 'razorpay',
        provider_payment_id VARCHAR(40) NOT NULL UNIQUE,
        provider_order_id VARCHAR(40) NOT NULL,
        amount_paise INT NOT NULL,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        method VARCHAR(20) NOT NULL DEFAULT '',
        status VARCHAR(12) NOT NULL,
        source VARCHAR(12) NOT NULL,
        created_at DATETIME NOT NULL
    )$tail");
    // Webhook deliveries and reconciliations (UNIQUE event_id: a redelivered webhook is processed once).
    $pdo->exec("CREATE TABLE IF NOT EXISTS payment_events (
        id $pk,
        event_id VARCHAR(64) NULL UNIQUE,
        event VARCHAR(40) NOT NULL,
        provider_order_id VARCHAR(40) NULL,
        provider_payment_id VARCHAR(40) NULL,
        result VARCHAR(60) NOT NULL,
        created_at DATETIME NOT NULL
    )$tail");
    // v8: customers claim CLUTCH Rewards before paying. reward_paise is held on the order
    // (reward_state 'held'), becomes a redemption when the order is paid ('used'), or is given back
    // when the order is cancelled / never paid ('released'). One redemption per order at most.
    foreach (["ALTER TABLE orders ADD COLUMN reward_paise INT NOT NULL DEFAULT 0",
              "ALTER TABLE orders ADD COLUMN reward_state VARCHAR(10) NOT NULL DEFAULT ''",
              'ALTER TABLE reward_redemptions ADD COLUMN order_id INT NULL'] as $sql) {
        try {
            $pdo->exec($sql);
        } catch (PDOException $e) {
            // column already there
        }
    }
    foreach (['CREATE INDEX idx_orders_feed ON orders (status, pay_mode, payment_status)',
              'CREATE INDEX idx_payments_order ON payments (order_id)',
              'CREATE INDEX idx_orders_reward ON orders (phone, reward_state)',
              'CREATE UNIQUE INDEX idx_redeem_order ON reward_redemptions (order_id)'] as $sql) {
        try {
            $pdo->exec($sql);
        } catch (PDOException $e) {
            // already there
        }
    }
    ledger_backfill($pdo);
    @file_put_contents($flag, gmdate('c'));
}

function now(): string
{
    return gmdate('Y-m-d H:i:s');
}

/** Database time (UTC) -> ISO 8601, e.g. 2026-11-22T15:15:18Z */
function iso(?string $t): ?string
{
    return $t === null ? null : str_replace(' ', 'T', substr($t, 0, 19)) . 'Z';
}

function send_json(int $status, array $data): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(int $status, string $message): void
{
    send_json($status, ['error' => $message]);
}

function require_method(string $method): void
{
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== $method) {
        fail(405, 'Method not allowed.');
    }
}

function client_ip(): string
{
    return substr((string)($_SERVER['REMOTE_ADDR'] ?? 'unknown'), 0, 45);
}

/** Indian mobile numbers only: returns the 10-digit number or null. */
function normalize_phone(string $raw): ?string
{
    $digits = preg_replace('/\D+/', '', $raw) ?? '';
    if (strlen($digits) === 12 && str_starts_with($digits, '91')) {
        $digits = substr($digits, 2);
    } elseif (strlen($digits) === 11 && str_starts_with($digits, '0')) {
        $digits = substr($digits, 1);
    }
    return preg_match('/^[6-9]\d{9}$/', $digits) ? $digits : null;
}

function clean_text(string $s, int $max): string
{
    $s = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $s) ?? '';
    return mb_substr(trim($s), 0, $max);
}

function random_code(): string
{
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $out = '';
    for ($i = 0; $i < 6; $i++) {
        $out .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    }
    return 'TMP' . $out;   // placeholder until the order id is known (see order.php)
}

/** Check the first bytes so a renamed file can't pass as a PDF/image/document. */
function sniff_ok(string $path, string $ext): bool
{
    $h = @fopen($path, 'rb');
    if (!$h) {
        return false;
    }
    $head = (string)fread($h, 8);
    fclose($h);
    return match ($ext) {
        'pdf' => str_starts_with($head, '%PDF'),
        'jpg', 'jpeg' => str_starts_with($head, "\xFF\xD8\xFF"),
        'png' => str_starts_with($head, "\x89PNG"),
        'docx', 'pptx' => str_starts_with($head, "PK\x03\x04"),
        'ppt' => str_starts_with($head, "\xD0\xCF\x11\xE0"),
        default => false,
    };
}

function valid_pages_range(string $r): bool
{
    $r = str_replace(' ', '', $r);
    return $r === '' || (strlen($r) <= 100 && preg_match('/^\d+(-\d+)?(,\d+(-\d+)?)*$/', $r) === 1);
}

/** Customer-facing view of an order: no phone number, no stored file names. */
function public_order(array $o, array $files): array
{
    return [
        'code' => $o['code'],
        'name' => $o['name'],
        'status' => $o['status'],
        'est_total' => $o['est_total'] !== null ? (float)$o['est_total'] : null,
        'confirmed_total' => $o['confirmed_total'] !== null ? (float)$o['confirmed_total'] : null,
        'created_at' => iso($o['created_at']),
        'updated_at' => iso($o['updated_at']),
        'sheets_saved' => sheets_saved_order($files),
        'group' => order_group($o),
        'payment' => public_payment($o),
        'files' => array_map(fn($f) => [
            'name' => $f['original_name'],
            'color' => (bool)$f['color'],
            'doubleside' => (bool)$f['doubleside'],
            'paper_size' => $f['paper_size'],
            'pages_per_sheet' => (int)$f['pages_per_sheet'],
            'copies' => (int)$f['copies'],
            'pages_range' => $f['pages_range'],
            'pages' => $f['pages'] !== null ? (int)$f['pages'] : null,
            'cost' => $f['cost'] !== null ? (float)$f['cost'] : null,
            'job_status' => $f['job_status'],
            'paid' => (bool)$f['paid'],
            'error' => $f['error'],
        ], $files),
    ];
}

function order_files(int $orderId): array
{
    $st = db()->prepare('SELECT * FROM order_files WHERE order_id = ? ORDER BY id');
    $st->execute([$orderId]);
    return $st->fetchAll();
}

function delete_stored_file(array $f): void
{
    if ((int)$f['file_deleted'] === 1) {
        return;
    }
    $path = data_dir() . '/uploads/' . basename($f['stored_name']);
    if (is_file($path)) {
        @unlink($path);
    }
    db()->prepare('UPDATE order_files SET file_deleted = 1 WHERE id = ?')->execute([$f['id']]);
}


/* ---------------- CLUTCH Rewards (mobile number = rewards ID, no password) ---------------- */

/** ₹5 for every full ₹100 of total spend. */
function rewards_earned_for(float $spent): float
{
    return floor(round($spent, 2) / REWARD_STEP + 1e-9) * REWARD_PER_STEP;
}

function rewards_for(string $phone): array
{
    $pdo = db();
    rewards_release_stale($phone);   // holds on cancelled / long-unpaid orders count as available again
    // Print orders and repairs both count towards the same rewards.
    $st = $pdo->prepare('SELECT COALESCE(SUM(amount), 0), COALESCE(SUM(reward), 0) FROM (
                             SELECT amount, reward FROM reward_credits WHERE phone = ?
                             UNION ALL SELECT amount, reward FROM repair_credits WHERE phone = ?) t');
    $st->execute([$phone, $phone]);
    [$spent, $earned] = array_map('floatval', $st->fetch(PDO::FETCH_NUM));
    $st = $pdo->prepare('SELECT COALESCE(SUM(amount), 0) FROM reward_redemptions WHERE phone = ?');
    $st->execute([$phone]);
    $redeemed = (float)$st->fetchColumn();
    // Claimed on an order that isn't paid yet: not spent, but not available again either.
    $st = $pdo->prepare("SELECT COALESCE(SUM(reward_paise), 0) FROM orders WHERE phone = ? AND reward_state = 'held'");
    $st->execute([$phone]);
    $held = ((int)$st->fetchColumn()) / 100;
    $into = fmod(round($spent, 2), REWARD_STEP);
    return [
        'phone' => masked_phone($phone),
        'spent' => round($spent, 2),
        'earned' => round($earned, 2),
        'redeemed' => round($redeemed, 2),
        'held' => round($held, 2),
        'balance' => round(max(0, $earned - $redeemed - $held), 2),
        'step' => REWARD_STEP,
        'per_step' => REWARD_PER_STEP,
        'next_in' => round(REWARD_STEP - $into, 2),
    ];
}

/** Reward added by one order (0 until it is collected). */
function order_reward(int $orderId): float
{
    $st = db()->prepare('SELECT reward FROM reward_credits WHERE order_id = ?');
    $st->execute([$orderId]);
    $r = $st->fetchColumn();
    return $r === false ? 0.0 : (float)$r;
}

/**
 * Credit a collected order's paid print cost to the customer's rewards.
 * Safe to call repeatedly: each order is credited once.
 */
function credit_order(int $orderId): void
{
    $pdo = db();
    $st = $pdo->prepare('SELECT * FROM orders WHERE id = ?');
    $st->execute([$orderId]);
    $o = $st->fetch();
    if (!$o || $o['status'] !== 'collected') {
        return;
    }
    $amount = 0.0;
    foreach (order_files($orderId) as $f) {
        if ((int)$f['paid'] === 1 && $f['error'] === null && $f['cost'] !== null) {
            $amount += (float)$f['cost'];
        }
    }
    if (($o['reward_state'] ?? '') === 'used') {
        $amount -= ((int)$o['reward_paise']) / 100;   // paid with rewards: not new spend
    }
    $amount = round($amount, 2);
    if ($amount <= 0) {
        return;
    }
    $pdo->beginTransaction();
    try {
        $chk = $pdo->prepare('SELECT 1 FROM reward_credits WHERE order_id = ?');
        $chk->execute([$orderId]);
        if (!$chk->fetchColumn()) {
            $before = rewards_for($o['phone'])['spent'];
            $reward = rewards_earned_for($before + $amount) - rewards_earned_for($before);
            $pdo->prepare('INSERT INTO reward_credits (order_id, phone, amount, reward, created_at) VALUES (?, ?, ?, ?, ?)')
                ->execute([$orderId, $o['phone'], $amount, $reward, now()]);
            ledger_append($o['phone'], 'credit', $orderId, $amount, $reward, $o['code']);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        error_log('[tprint rewards] ' . $e->getMessage());
    }
}

/* ---------------- tamper-evident rewards log (hash chain) ---------------- */

const LEDGER_GENESIS = '0000000000000000000000000000000000000000000000000000000000000000';

function ledger_hash(array $e): string
{
    return hash('sha256', implode('|', [
        (int)$e['seq'], $e['phone'], $e['kind'], $e['order_id'] === null ? '' : (int)$e['order_id'],
        number_format((float)$e['amount'], 2, '.', ''), number_format((float)$e['points'], 2, '.', ''),
        number_format((float)$e['balance_after'], 2, '.', ''), $e['note'], substr((string)$e['created_at'], 0, 19), $e['prev_hash'],
    ]));
}

/**
 * Add one entry to the log. Call inside the transaction that changed the rewards, after
 * the change, so balance_after is the customer's new balance.
 */
function ledger_append(string $phone, string $kind, ?int $orderId, float $amount, float $points, string $note, ?string $at = null): array
{
    $pdo = db();
    $lock = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql' ? ' FOR UPDATE' : '';
    $last = $pdo->query('SELECT seq, hash FROM reward_ledger ORDER BY seq DESC LIMIT 1' . $lock)->fetch();
    $e = [
        'seq' => $last ? (int)$last['seq'] + 1 : 1, 'phone' => $phone, 'kind' => $kind, 'order_id' => $orderId,
        'amount' => round($amount, 2), 'points' => round($points, 2), 'balance_after' => rewards_for($phone)['balance'],
        'note' => clean_text($note, 100), 'created_at' => $at ?? now(), 'prev_hash' => $last ? $last['hash'] : LEDGER_GENESIS,
    ];
    $e['hash'] = ledger_hash($e);
    $pdo->prepare('INSERT INTO reward_ledger (seq, phone, kind, order_id, amount, points, balance_after, note, created_at, prev_hash, hash)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        ->execute([$e['seq'], $e['phone'], $e['kind'], $e['order_id'], $e['amount'], $e['points'], $e['balance_after'],
                   $e['note'], $e['created_at'], $e['prev_hash'], $e['hash']]);
    return $e;
}

/** Rewards given before the log existed are written into it once, oldest first. */
function ledger_backfill(PDO $pdo): void
{
    if ((int)$pdo->query('SELECT COUNT(*) FROM reward_ledger')->fetchColumn() > 0) {
        return;
    }
    $rows = $pdo->query("SELECT c.phone, 'credit' AS kind, c.order_id, c.amount, c.reward AS points, COALESCE(o.code, '') AS note, c.created_at
                         FROM reward_credits c LEFT JOIN orders o ON o.id = c.order_id
                         UNION ALL
                         SELECT c.phone, 'credit', NULL, c.amount, c.reward, COALESCE(r.code, ''), c.created_at
                         FROM repair_credits c LEFT JOIN repairs r ON r.id = c.repair_id
                         UNION ALL
                         SELECT phone, 'redeem', NULL, amount, -amount, note, created_at FROM reward_redemptions
                         ORDER BY created_at")->fetchAll();
    if (!$rows) {
        return;
    }
    // Balances are rebuilt step by step, so each entry shows the balance at that time.
    $bal = [];
    $seq = 0;
    $prev = LEDGER_GENESIS;
    $ins = $pdo->prepare('INSERT INTO reward_ledger (seq, phone, kind, order_id, amount, points, balance_after, note, created_at, prev_hash, hash)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    foreach ($rows as $r) {
        $bal[$r['phone']] = round(($bal[$r['phone']] ?? 0) + (float)$r['points'], 2);
        $e = ['seq' => ++$seq, 'phone' => $r['phone'], 'kind' => $r['kind'], 'order_id' => $r['order_id'] === null ? null : (int)$r['order_id'],
              'amount' => round((float)$r['amount'], 2), 'points' => round((float)$r['points'], 2), 'balance_after' => max(0, $bal[$r['phone']]),
              'note' => clean_text((string)$r['note'], 100), 'created_at' => substr((string)$r['created_at'], 0, 19), 'prev_hash' => $prev];
        $e['hash'] = $prev = ledger_hash($e);
        $ins->execute([$e['seq'], $e['phone'], $e['kind'], $e['order_id'], $e['amount'], $e['points'], $e['balance_after'],
                       $e['note'], $e['created_at'], $e['prev_hash'], $e['hash']]);
    }
}

/**
 * Check the whole log: every entry's hash, every link to the previous entry, and that the
 * log's totals match the rewards tables. Returns {ok, entries, head, problem}.
 */
function ledger_verify(): array
{
    $pdo = db();
    $prev = LEDGER_GENESIS;
    $n = 0;
    $credit = 0.0;
    $used = 0.0;
    $st = $pdo->query('SELECT * FROM reward_ledger ORDER BY seq');
    while ($e = $st->fetch()) {
        $n++;
        if ((int)$e['seq'] !== $n) {
            return ['ok' => false, 'entries' => $n, 'head' => $prev, 'problem' => "entry $n is missing"];
        }
        if ($e['prev_hash'] !== $prev || !hash_equals($e['hash'], ledger_hash($e))) {
            return ['ok' => false, 'entries' => $n, 'head' => $prev, 'problem' => "entry $n was changed"];
        }
        $prev = $e['hash'];
        if ($e['kind'] === 'credit') {
            $credit += (float)$e['points'];
        } else {
            $used += (float)$e['amount'];
        }
    }
    $tc = (float)$pdo->query('SELECT COALESCE(SUM(reward), 0) FROM reward_credits')->fetchColumn()
        + (float)$pdo->query('SELECT COALESCE(SUM(reward), 0) FROM repair_credits')->fetchColumn();
    $tu = (float)$pdo->query('SELECT COALESCE(SUM(amount), 0) FROM reward_redemptions')->fetchColumn();
    if (abs($tc - $credit) > 0.009 || abs($tu - $used) > 0.009) {
        return ['ok' => false, 'entries' => $n, 'head' => $prev, 'problem' => 'rewards totals do not match the log'];
    }
    return ['ok' => true, 'entries' => $n, 'head' => $prev, 'problem' => null];
}

/** A customer's log entries, newest first (for the pickup pass and staff). */
function ledger_for(string $phone, int $limit = 20): array
{
    $st = db()->prepare('SELECT l.*, o.code FROM reward_ledger l LEFT JOIN orders o ON o.id = l.order_id
                         WHERE l.phone = ? ORDER BY l.seq DESC LIMIT ' . max(1, min(100, $limit)));
    $st->execute([$phone]);
    return array_map(fn($e) => [
        'seq' => (int)$e['seq'], 'kind' => $e['kind'],
        'code' => $e['code'] ?? ($e['kind'] === 'credit' && $e['note'] !== '' ? $e['note'] : null), 'amount' => (float)$e['amount'],
        'points' => (float)$e['points'], 'balance' => (float)$e['balance_after'], 'note' => $e['note'],
        'at' => iso($e['created_at']), 'receipt' => substr($e['hash'], 0, 12),
    ], $st->fetchAll());
}

function order_group(array $o): ?array
{
    if (empty($o['group_id'])) {
        return null;
    }
    $st = db()->prepare('SELECT code, title FROM print_groups WHERE id = ?');
    $st->execute([(int)$o['group_id']]);
    $g = $st->fetch();
    return $g ?: null;
}

/* ---------------- ready alerts: web push (no app, no payload) ---------------- */

// Only the browsers' own push services may receive our requests (no other hosts: no SSRF).
const PUSH_HOSTS = '/^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/';

function b64url(string $bin): string
{
    return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
}

function push_endpoint_ok(string $endpoint): bool
{
    if (strlen($endpoint) > 700) {
        return false;
    }
    $u = parse_url($endpoint);
    if (!$u || empty($u['host'])) {
        return false;
    }
    $test = cfg()['push_test_hosts'] ?? [];   // only set in local tests
    if (in_array(($u['host'] ?? '') . ':' . ($u['port'] ?? ''), (array)$test, true) && ($u['scheme'] ?? '') === 'http') {
        return true;
    }
    return ($u['scheme'] ?? '') === 'https' && empty($u['port']) && preg_match(PUSH_HOSTS, strtolower($u['host'])) === 1;
}

/** VAPID key pair (P-256), created once and kept outside the web root. */
function vapid_keys(): array
{
    $path = data_dir() . '/vapid.pem';
    if (!is_file($path)) {
        $k = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
        openssl_pkey_export($k, $pem);
        $tmp = $path . '.' . bin2hex(random_bytes(4));
        file_put_contents($tmp, $pem);
        @chmod($tmp, 0600);
        if (!@rename($tmp, $path)) {
            @unlink($tmp);
        }
    }
    $key = openssl_pkey_get_private((string)file_get_contents($path));
    $d = openssl_pkey_get_details($key)['ec'];
    $pub = "\x04" . str_pad($d['x'], 32, "\0", STR_PAD_LEFT) . str_pad($d['y'], 32, "\0", STR_PAD_LEFT);
    return ['key' => $key, 'public' => b64url($pub)];
}

/** DER ECDSA signature -> raw 64-byte r||s (what JWT ES256 needs). */
function der_to_raw(string $der): string
{
    $pos = 2;
    if (ord($der[1]) & 0x80) {
        $pos += ord($der[1]) & 0x7f;
    }
    $out = '';
    for ($i = 0; $i < 2; $i++) {
        $len = ord($der[$pos + 1]);
        $int = substr($der, $pos + 2, $len);
        $out .= str_pad(ltrim($int, "\0"), 32, "\0", STR_PAD_LEFT);
        $pos += 2 + $len;
    }
    return $out;
}

function vapid_header(string $endpoint): string
{
    $u = parse_url($endpoint);
    $keys = vapid_keys();
    $aud = $u['scheme'] . '://' . $u['host'] . (isset($u['port']) ? ':' . $u['port'] : '');
    $data = b64url(json_encode(['typ' => 'JWT', 'alg' => 'ES256'])) . '.'
        . b64url(json_encode(['aud' => $aud, 'exp' => time() + 12 * 3600, 'sub' => 'https://print.tfix.in/']));
    openssl_sign($data, $sig, $keys['key'], OPENSSL_ALGO_SHA256);
    return 'vapid t=' . $data . '.' . b64url(der_to_raw($sig)) . ', k=' . $keys['public'];
}

/** Send one empty push. Returns the HTTP status (0 on network error). */
function push_send(string $endpoint): int
{
    if (!push_endpoint_ok($endpoint) || !function_exists('curl_init')) {
        return 0;
    }
    $ch = curl_init($endpoint);
    curl_setopt_array($ch, [
        CURLOPT_POST => true, CURLOPT_POSTFIELDS => '', CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 6, CURLOPT_CONNECTTIMEOUT => 4, CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS | CURLPROTO_HTTP,
        CURLOPT_HTTPHEADER => ['TTL: 86400', 'Urgency: high', 'Content-Length: 0', 'Authorization: ' . vapid_header($endpoint)],
    ]);
    curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    return $code;
}

/** Tell every phone that asked for an alert that this order is ready (once each). */
function notify_ready(int $orderId): int
{
    $pdo = db();
    $st = $pdo->prepare('SELECT * FROM push_subs WHERE order_id = ? AND notified_at IS NULL');
    $st->execute([$orderId]);
    $sent = 0;
    foreach ($st->fetchAll() as $sub) {
        $code = push_send($sub['endpoint']);
        if ($code >= 200 && $code < 300) {
            $pdo->prepare('UPDATE push_subs SET notified_at = ? WHERE id = ?')->execute([now(), (int)$sub['id']]);
            $sent++;
        } elseif ($code === 404 || $code === 410) {
            $pdo->prepare('DELETE FROM push_subs WHERE id = ?')->execute([(int)$sub['id']]);   // unsubscribed
        } else {
            error_log('[tprint push] ' . $code . ' for subscription ' . $sub['id']);
        }
    }
    return $sent;
}

/* ---------------- green counter: paper saved ---------------- */

const SHEET_GRAMS = ['A4' => 4.99, 'A3' => 9.98];   // 80 gsm paper

/**
 * Sheets one file saves compared with printing every page one-sided, one page per sheet:
 * double-sided, several pages per sheet, and blank pages the customer skipped (Smart print check).
 * Uses the page count the shop measured (T Print), not the customer's browser.
 */
function sheets_saved_file(array $f): int
{
    if ($f['pages'] === null || $f['error'] !== null) {
        return 0;
    }
    $pages = max(0, (int)$f['pages']);
    $copies = max(1, (int)$f['copies']);
    $pps = max(1, (int)$f['pages_per_sheet']);
    $printed = (int)ceil($pages / $pps);
    $actual = (int)$f['doubleside'] ? (int)ceil($printed / 2) : $printed;
    $baseline = $pages + min(max(0, (int)($f['blank_skipped'] ?? 0)), 2000);
    return max(0, ($baseline - $actual) * $copies);
}

function sheets_saved_order(array $files): int
{
    return array_sum(array_map('sheets_saved_file', $files));
}

/** Totals over collected orders (cached for 5 minutes). */
function green_stats(): array
{
    $cache = data_dir() . '/green-stats.json';
    if (is_file($cache) && filemtime($cache) > time() - 300) {
        $c = json_decode((string)file_get_contents($cache), true);
        if (is_array($c)) {
            return $c;
        }
    }
    $rows = db()->query("SELECT f.* FROM order_files f JOIN orders o ON o.id = f.order_id
                         WHERE o.status = 'collected' AND f.paid = 1")->fetchAll();
    $sheets = 0;
    $grams = 0.0;
    $orders = [];
    foreach ($rows as $f) {
        $n = sheets_saved_file($f);
        $sheets += $n;
        $grams += $n * (SHEET_GRAMS[$f['paper_size']] ?? SHEET_GRAMS['A4']);
        $orders[(int)$f['order_id']] = true;
    }
    $out = ['sheets_saved' => $sheets, 'paper_kg' => round($grams / 1000, 1), 'orders' => count($orders), 'at' => gmdate('c')];
    @file_put_contents($cache, json_encode($out), LOCK_EX);
    return $out;
}

/* ---------------- repairs (repair.tfix.in) ---------------- */

const REPAIR_STATUSES = ['requested', 'received', 'repairing', 'waiting_parts', 'ready', 'collected', 'cancelled'];
const REPAIR_DEVICES = ['phone', 'laptop', 'tablet', 'other'];
const REPAIR_ISSUES = ['screen', 'battery', 'charging', 'speaker', 'mic', 'camera', 'water', 'buttons', 'software', 'network', 'other'];

function public_repair(array $r): array
{
    return [
        'code' => $r['code'], 'name' => $r['name'], 'status' => $r['status'],
        'device_type' => $r['device_type'], 'brand' => $r['brand'], 'model' => $r['model'],
        'issues' => $r['issues'] === '' ? [] : explode(',', $r['issues']), 'description' => $r['description'],
        'visit_date' => $r['visit_date'], 'has_diagnosis' => $r['diagnosis'] !== null && $r['diagnosis'] !== '',
        'quote' => $r['quote'] !== null ? (float)$r['quote'] : null,
        'final_amount' => $r['final_amount'] !== null ? (float)$r['final_amount'] : null,
        'paid' => (bool)$r['paid'], 'note' => $r['staff_note'],
        'created_at' => iso($r['created_at']), 'updated_at' => iso($r['updated_at']),
    ];
}

function repair_reward(int $repairId): float
{
    $st = db()->prepare('SELECT reward FROM repair_credits WHERE repair_id = ?');
    $st->execute([$repairId]);
    $r = $st->fetchColumn();
    return $r === false ? 0.0 : (float)$r;
}

/** Credit a collected, paid repair to the customer's rewards (once). */
function credit_repair(int $repairId): void
{
    $pdo = db();
    $st = $pdo->prepare('SELECT * FROM repairs WHERE id = ?');
    $st->execute([$repairId]);
    $r = $st->fetch();
    if (!$r || $r['status'] !== 'collected' || (int)$r['paid'] !== 1 || $r['final_amount'] === null) {
        return;
    }
    $amount = round((float)$r['final_amount'], 2);
    if ($amount <= 0) {
        return;
    }
    $pdo->beginTransaction();
    try {
        $chk = $pdo->prepare('SELECT 1 FROM repair_credits WHERE repair_id = ?');
        $chk->execute([$repairId]);
        if (!$chk->fetchColumn()) {
            $before = rewards_for($r['phone'])['spent'];
            $reward = rewards_earned_for($before + $amount) - rewards_earned_for($before);
            $pdo->prepare('INSERT INTO repair_credits (repair_id, phone, amount, reward, created_at) VALUES (?, ?, ?, ?, ?)')
                ->execute([$repairId, $r['phone'], $amount, $reward, now()]);
            ledger_append($r['phone'], 'credit', null, $amount, $reward, $r['code']);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        error_log('[tprint repair rewards] ' . $e->getMessage());
    }
}

function masked_phone(string $phone): string
{
    return substr($phone, 0, 2) . '******' . substr($phone, -2);
}

/* ---------------- Online payments (Razorpay hosted checkout) ----------------
 * Payment state is kept apart from the print status:
 *   orders.pay_mode         'counter' (default; every order before this change) | 'prepaid'
 *   orders.payment_status   'none' (counter) | 'unpaid' | 'pending' (authorised, not captured) | 'failed' | 'paid'
 *   orders.amount_due_paise the server's own quote in integer paise (+ orders.currency)
 * A prepaid order is invisible to the shop PC (shop.php pending) until payment_status = 'paid'.
 * Only two things can set 'paid': a webhook whose signature verifies, or a server-side query of
 * the Razorpay API (reconciliation). A browser callback, screenshot or typed reference never can.
 */

// Mirror of T Print's price table (tprint/app/config.py DEFAULT_PRICING), in paise:
// [one side, both sides (per sheet), B&W minimum for the phone's first job of the day].
// A different table can be set as 'rates_paise' in _private/config.php if the shop changes prices.
const RATES_PAISE = [
    'A4' => ['bw' => [200, 300, 1000], 'colour' => [1000, 1500, 1000]],
    'A3' => ['bw' => [500, 700, 1500], 'colour' => [1500, 2000, 1500]],
];
const PAY_RECHECK_SECONDS = 20;      // a customer's status check asks Razorpay at most this often
const PAY_SHOP_RECHECK_SECONDS = 60; // the shop PC's poll reconciles unpaid prepaid orders at most this often

function rates_paise(): array
{
    $r = cfg()['rates_paise'] ?? null;
    return is_array($r) ? $r : RATES_PAISE;
}

/** Exact port of tprint/app/pricing.py print_cost(), in paise. */
function print_cost_paise(int $pages, int $pps, bool $colour, bool $double, int $copies, string $size, bool $applyMin): int
{
    $r = rates_paise()[$size] ?? null;
    if (!$r) {
        throw new InvalidArgumentException('paper size');
    }
    $printpages = (int)ceil($pages / max(1, $pps));
    $odd = 0;
    if ($double) {
        $odd = $printpages % 2;
        $sheets = intdiv($printpages, 2);
    } else {
        $sheets = $printpages;
    }
    $rate = $colour ? $r['colour'] : $r['bw'];
    $cost = ($double ? $sheets * $rate[1] + $odd * $rate[0] : $sheets * $rate[0]) * $copies;
    if ($colour || !$applyMin) {
        return $cost;
    }
    return ($printpages > 1 && $double) ? $cost - $r['bw'][1] + $r['bw'][2] : $cost - $r['bw'][0] + $r['bw'][2];
}

/** Number of pages selected by a range like "1-3,6" in a document of $total pages; null if out of range. */
function pages_in_range(string $range, int $total): ?int
{
    if ($range === '') {
        return $total;
    }
    $set = [];
    foreach (explode(',', $range) as $part) {
        [$a, $b] = array_pad(array_map('intval', explode('-', $part)), 2, null);
        $b = $b ?? $a;
        if ($a < 1 || $b < $a || $b > $total) {
            return null;
        }
        for ($p = $a; $p <= $b; $p++) {
            $set[$p] = true;
        }
    }
    return count($set);
}

/**
 * Page count of a PDF read on the server (also inside compressed object streams).
 * Returns null when it can't be read reliably (damaged, encrypted, unusual structure):
 * such orders are not offered online payment — the shop prices them as before.
 */
function pdf_page_count(string $path): ?int
{
    $data = @file_get_contents($path, false, null, 0, MAX_FILE_BYTES + 1);
    if ($data === false || strpos(substr($data, 0, 1024), '%PDF-') === false) {
        return null;
    }
    if (preg_match('#/Encrypt\s*\d+\s+\d+\s+R#', $data)) {
        return null;
    }
    $chunks = [$data];
    $budget = 40 * 1024 * 1024;   // decompressed bytes we are willing to inspect
    $pos = 0;
    while (($s = strpos($data, 'stream', $pos)) !== false && $budget > 0) {
        $pos = $s + 6;
        if (substr($data, $s - 3, 3) === 'end') {
            continue;   // "endstream"
        }
        $dict = substr($data, max(0, $s - 400), min(400, $s));
        $dict = substr($dict, (int)strrpos($dict, 'obj'));
        if (strpos($dict, '/ObjStm') === false || strpos($dict, '/FlateDecode') === false) {
            continue;
        }
        $start = $s + 6 + (substr($data, $s + 6, 2) === "\r\n" ? 2 : 1);
        $end = strpos($data, 'endstream', $start);
        if ($end === false) {
            break;
        }
        $raw = substr($data, $start, $end - $start);
        $plain = @gzuncompress($raw);
        if ($plain === false) {
            $plain = @gzinflate(substr($raw, 2));
        }
        if (is_string($plain)) {
            $chunks[] = $plain;
            $budget -= strlen($plain);
        }
        $pos = $end + 9;
    }
    $best = null;
    foreach ($chunks as $c) {
        if (preg_match_all('#/Type\s*/Pages\b(?:(?!>>).)*?/Count\s+(\d+)|/Count\s+(\d+)(?:(?!<<).)*?/Type\s*/Pages\b#s', $c, $m, PREG_SET_ORDER)) {
            foreach ($m as $x) {
                $n = (int)(($x[1] ?? '') !== '' ? $x[1] : ($x[2] ?? 0));
                $best = max($best ?? 0, $n);
            }
        }
    }
    return $best !== null && $best > 0 && $best <= 100000 ? $best : null;
}

/**
 * The server's own price for an order, in paise, or null when any file can't be priced reliably
 * (Word/PowerPoint: their page count is only known after the shop PC converts them).
 * $items: [{ext, pages (server count), range, color, doubleside, paper_size, pps, copies}, ...]
 */
function order_quote_paise(array $items, string $phone): ?int
{
    // Like T Print: the B&W minimum applies to the phone's first job of the day (UTC day, as T Print stores it).
    $st = db()->prepare("SELECT COUNT(*) FROM orders WHERE phone = ? AND status <> 'cancelled' AND created_at >= ?");
    $st->execute([$phone, gmdate('Y-m-d 00:00:00')]);
    $firstToday = (int)$st->fetchColumn() === 0;
    $total = 0;
    foreach (array_values($items) as $i => $it) {
        if (!isset($it['pages']) || !is_int($it['pages']) || $it['pages'] < 1) {
            return null;
        }
        $n = pages_in_range((string)$it['range'], $it['pages']);
        if ($n === null || $n < 1) {
            return null;
        }
        $total += print_cost_paise($n, (int)$it['pps'], (bool)$it['color'], (bool)$it['doubleside'], (int)$it['copies'],
            (string)$it['paper_size'], $firstToday && $i === 0);
    }
    return $total;
}

/* ---- configuration: keys live only in _private/config.php (never in git, never sent to browsers) ---- */

function rzp_settings(): array
{
    $c = cfg();
    return [
        'key_id' => (string)($c['razorpay_key_id'] ?? ''),
        'secret' => (string)($c['razorpay_key_secret'] ?? ''),
        'webhook_secret' => (string)($c['razorpay_webhook_secret'] ?? ''),
        'api' => rtrim((string)($c['razorpay_api'] ?? 'https://api.razorpay.com/v1'), '/'),
    ];
}

/** 'off' | 'test' | 'live' — from the key in config.php and the payments_enabled switch. */
function payments_mode(): string
{
    $k = rzp_settings();
    if (empty(cfg()['payments_enabled']) || $k['key_id'] === '' || $k['secret'] === '') {
        return 'off';
    }
    return str_starts_with($k['key_id'], 'rzp_live_') ? 'live' : 'test';
}

/**
 * May this browser use online payment? Live: everyone. Test: only browsers that carry the
 * private test pass (header X-Pay-Test, set by opening the site once with ?paytest=PASS),
 * so real customers never reach a sandbox checkout.
 */
function payments_open_for_request(): bool
{
    $mode = payments_mode();
    if ($mode === 'live') {
        return true;
    }
    if ($mode !== 'test') {
        return false;
    }
    $want = (string)(cfg()['payments_test_pass'] ?? '');
    $got = (string)($_SERVER['HTTP_X_PAY_TEST'] ?? '');
    return strlen($want) >= 12 && hash_equals($want, $got);
}

/** Razorpay REST call. Returns [http status, decoded JSON or []]. Never logs keys or bodies. */
function rzp_request(string $method, string $path, ?array $body = null): array
{
    $k = rzp_settings();
    $ch = curl_init($k['api'] . $path);
    $opts = [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_USERPWD => $k['key_id'] . ':' . $k['secret'],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 8,
        CURLOPT_TIMEOUT => 20,
        CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'Accept: application/json'],
    ];
    if ($body !== null) {
        $opts[CURLOPT_POSTFIELDS] = json_encode($body, JSON_UNESCAPED_SLASHES);
    }
    curl_setopt_array($ch, $opts);
    $res = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    if ($res === false) {
        error_log('[print.tfix.in pay] Razorpay ' . $method . ' ' . preg_replace('/[a-zA-Z0-9_]{14,}/', '…', $path) . ' failed: ' . curl_error($ch));
    }
    curl_close($ch);
    $data = is_string($res) ? json_decode($res, true) : null;
    return [$code, is_array($data) ? $data : []];
}

function is_mysql(): bool
{
    return db()->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
}

function order_by_id(int $id, bool $lock = false): ?array
{
    $st = db()->prepare('SELECT * FROM orders WHERE id = ?' . ($lock && is_mysql() ? ' FOR UPDATE' : ''));
    $st->execute([$id]);
    return $st->fetch() ?: null;
}

function checkout_for(int $orderId): ?array
{
    $st = db()->prepare('SELECT * FROM payment_checkouts WHERE order_id = ?');
    $st->execute([$orderId]);
    return $st->fetch() ?: null;
}

function payment_event_log(?string $eventId, string $event, ?string $providerOrderId, ?string $paymentId, string $result): void
{
    try {
        db()->prepare('INSERT INTO payment_events (event_id, event, provider_order_id, provider_payment_id, result, created_at)
                       VALUES (?, ?, ?, ?, ?, ?)')
            ->execute([$eventId, substr($event, 0, 40), $providerOrderId, $paymentId, substr($result, 0, 60), now()]);
    } catch (PDOException $e) {
        // a duplicate event id is already logged
    }
}

/**
 * Record a Razorpay payment entity against an order, atomically.
 * Marks the order paid only if the payment is captured AND its provider order, amount and
 * currency match what this server saved. Safe to call any number of times, in any order:
 * a paid order is never downgraded, a payment id is stored once, nothing else changes twice.
 * Returns 'paid' (this call marked it paid), 'already_paid', or a reason it was refused.
 */
function payment_record(int $orderId, array $p, string $source): string
{
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $o = order_by_id($orderId, true);
        $chk = $o ? checkout_for($orderId) : null;
        if (!$o || !$chk || $o['pay_mode'] !== 'prepaid' || $o['amount_due_paise'] === null) {
            $pdo->rollBack();
            return 'no_prepaid_order';
        }
        if ((string)($p['order_id'] ?? '') !== (string)$chk['provider_order_id']) {
            $pdo->rollBack();
            return 'order_mismatch';
        }
        if ((int)($p['amount'] ?? -1) !== (int)$o['amount_due_paise'] || strtoupper((string)($p['currency'] ?? '')) !== $o['currency']) {
            $pdo->rollBack();
            return 'amount_mismatch';
        }
        if (($p['status'] ?? '') !== 'captured') {
            $pdo->rollBack();
            return 'not_captured';
        }
        $pid = (string)($p['id'] ?? '');
        if (!preg_match('/^pay_[A-Za-z0-9]{6,30}$/', $pid)) {
            $pdo->rollBack();
            return 'bad_payment_id';
        }
        $seen = $pdo->prepare('SELECT order_id FROM payments WHERE provider_payment_id = ?');
        $seen->execute([$pid]);
        if ($seen->fetchColumn() === false) {
            $pdo->prepare('INSERT INTO payments (order_id, provider, provider_payment_id, provider_order_id, amount_paise, currency,
                           method, status, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                ->execute([$orderId, 'razorpay', $pid, $chk['provider_order_id'], (int)$p['amount'], $o['currency'],
                    substr((string)($p['method'] ?? ''), 0, 20), 'captured', $source, now()]);
        }
        if ($o['payment_status'] === 'paid') {
            $pdo->commit();
            // A second captured payment for an already-paid order needs a refund by staff.
            return $o['payment_ref'] === $pid ? 'already_paid' : 'extra_payment_refund_needed';
        }
        $pdo->prepare("UPDATE orders SET payment_status = 'paid', paid_paise = ?, paid_at = ?, payment_ref = ?, updated_at = ?
                       WHERE id = ? AND payment_status <> 'paid'")
            ->execute([(int)$p['amount'], now(), $pid, now(), $orderId]);
        $pdo->prepare("UPDATE payment_checkouts SET status = 'paid', updated_at = ? WHERE order_id = ?")->execute([now(), $orderId]);
        // Rewards claimed for this order are now spent. (If the hold had lapsed, the discount was still
        // given by the checkout amount, so it is taken again here.)
        $pdo->prepare("UPDATE orders SET reward_state = 'held' WHERE id = ? AND reward_state = 'released' AND reward_paise > 0")
            ->execute([$orderId]);
        reward_use_hold($orderId);
        $pdo->commit();
        return 'paid';
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        error_log('[print.tfix.in pay] record failed for order ' . $orderId . ': ' . get_class($e));
        return 'error';
    }
}

/** Mark failed/pending only while not paid (a late or out-of-order event never downgrades a payment). */
function payment_set_state(int $orderId, string $state): void
{
    db()->prepare("UPDATE orders SET payment_status = ?, updated_at = ? WHERE id = ? AND pay_mode = 'prepaid'
                   AND payment_status IN ('unpaid', 'pending', 'failed')")
        ->execute([$state, now(), $orderId]);
}

/**
 * Server-side reconciliation: ask Razorpay for this order's payments and record a captured one
 * (capturing an authorised one first). Covers webhooks that were delayed, missed or never set up.
 * Throttled by orders.pay_checked_at unless $force. Returns the fresh order row.
 */
function payment_reconcile(array $o, bool $force = false, int $minGap = PAY_RECHECK_SECONDS): array
{
    if (($o['pay_mode'] ?? '') !== 'prepaid' || $o['payment_status'] === 'paid' || payments_mode() === 'off') {
        return $o;
    }
    if (!$force && $o['pay_checked_at'] !== null && strtotime($o['pay_checked_at'] . ' UTC') > time() - $minGap) {
        return $o;
    }
    $chk = checkout_for((int)$o['id']);
    if (!$chk || empty($chk['provider_order_id'])) {
        return $o;
    }
    db()->prepare('UPDATE orders SET pay_checked_at = ? WHERE id = ?')->execute([now(), $o['id']]);
    [$code, $d] = rzp_request('GET', '/orders/' . rawurlencode($chk['provider_order_id']) . '/payments');
    if ($code !== 200) {
        return order_by_id((int)$o['id']) ?? $o;
    }
    $items = is_array($d['items'] ?? null) ? $d['items'] : [];
    $result = null;
    foreach ($items as $p) {
        if (($p['status'] ?? '') === 'captured') {
            $result = payment_record((int)$o['id'], $p, 'reconcile');
            payment_event_log(null, 'reconcile', $chk['provider_order_id'], (string)($p['id'] ?? ''), $result);
            if (in_array($result, ['paid', 'already_paid'], true)) {
                break;
            }
        }
    }
    if (!in_array($result, ['paid', 'already_paid'], true)) {
        foreach ($items as $p) {
            if (($p['status'] ?? '') !== 'authorized' || (int)($p['amount'] ?? -1) !== (int)$o['amount_due_paise']
                || strtoupper((string)($p['currency'] ?? '')) !== $o['currency'] || ($p['order_id'] ?? '') !== $chk['provider_order_id']) {
                continue;
            }
            [$cc, $cp] = rzp_request('POST', '/payments/' . rawurlencode((string)$p['id']) . '/capture',
                ['amount' => (int)$o['amount_due_paise'], 'currency' => $o['currency']]);
            if ($cc === 200 && ($cp['status'] ?? '') === 'captured') {
                $result = payment_record((int)$o['id'], $cp, 'reconcile');
                payment_event_log(null, 'reconcile_capture', $chk['provider_order_id'], (string)$p['id'], $result);
                break;
            }
            payment_set_state((int)$o['id'], 'pending');   // authorised; capture will be retried
        }
    }
    if ($result === null && $items && $o['payment_status'] === 'unpaid'
        && !array_filter($items, fn($p) => in_array($p['status'] ?? '', ['created', 'authorized', 'captured'], true))) {
        payment_set_state((int)$o['id'], 'failed');   // only failed attempts so far; the customer can retry
    }
    return order_by_id((int)$o['id']) ?? $o;
}

/** Paid online — through this system or the earlier add-on (orders.razorpay_payment_id). */
function order_online_paid(array $o): bool
{
    return ($o['payment_status'] ?? '') === 'paid' || !empty($o['razorpay_payment_id']);
}

/** Payment fields for the customer's status page (no keys, no internal ids). */
function public_payment(array $o): array
{
    return [
        'mode' => $o['pay_mode'] ?? 'counter',
        'status' => $o['payment_status'] ?? 'none',
        'amount_paise' => isset($o['amount_due_paise']) ? (int)$o['amount_due_paise'] : null,
        'currency' => $o['currency'] ?? 'INR',
        'paid_paise' => isset($o['paid_paise']) ? (int)$o['paid_paise'] : null,
        'paid_at' => iso($o['paid_at'] ?? null),
        'ref' => $o['payment_ref'] ?? null,
        // paid through the earlier add-on (before this payment system): shown as paid, never asked again
        'legacy_ref' => !empty($o['razorpay_payment_id']) ? (string)$o['razorpay_payment_id'] : null,
        'reward' => public_reward($o),   // CLUTCH Rewards claimed on this order (paise; state held|used)
        'online' => payments_open_for_request(),
        'test' => payments_mode() === 'test',
    ];
}

/* ---------------- Claiming CLUTCH Rewards before paying ---------------- */
/*
 * Proof without SMS: the customer's phone holds the private link (code + token) of an earlier order with
 * the same mobile number that was paid or collected. Typing someone else's number is not enough.
 * Rewards claimed on an order are HELD (not spendable twice) until the order is paid, then USED
 * (a redemption + ledger entry). A cancelled order, or one not paid within REWARD_HOLD_DAYS, gives them back.
 */
const REWARD_HOLD_DAYS = 3;
const REWARD_PAID_STATUSES = ['paid', 'printing', 'ready', 'collected'];

/** Serialise claims per mobile number (MySQL named lock; SQLite already serialises writers). */
function rewards_lock(string $phone): void
{
    if (is_mysql()) {
        db()->query("SELECT GET_LOCK(" . db()->quote('clutch-rw-' . $phone) . ", 10)");
    }
}
function rewards_unlock(string $phone): void
{
    if (is_mysql()) {
        db()->query("SELECT RELEASE_LOCK(" . db()->quote('clutch-rw-' . $phone) . ")");
    }
}

/** True when an order counts as paid for rewards purposes. */
function order_is_paid(array $o): bool
{
    return $o['status'] !== 'cancelled'
        && (order_online_paid($o) || in_array($o['status'], REWARD_PAID_STATUSES, true));
}

/** Give back rewards held on cancelled orders and on orders not paid within REWARD_HOLD_DAYS. */
function rewards_release_stale(string $phone): void
{
    $cut = gmdate('Y-m-d H:i:s', time() - REWARD_HOLD_DAYS * 86400);
    db()->prepare("UPDATE orders SET reward_state = 'released', updated_at = ? WHERE phone = ? AND reward_state = 'held'
                   AND (status = 'cancelled' OR (created_at < ? AND payment_status <> 'paid'
                        AND status NOT IN ('paid', 'printing', 'ready', 'collected')))")
        ->execute([now(), $phone, $cut]);
}

/**
 * $proofs: [{code, token}, ...] from the customer's phone. True when one of them is an earlier paid /
 * collected order of $phone (never the order being paid for).
 */
function rewards_proof_ok(string $phone, $proofs, ?int $excludeOrderId = null): bool
{
    if (!is_array($proofs)) {
        return false;
    }
    $st = db()->prepare('SELECT * FROM orders WHERE code = ?');
    foreach (array_slice($proofs, 0, 20) as $p) {
        $code = strtoupper((string)($p['code'] ?? ''));
        $token = (string)($p['token'] ?? '');
        if (!preg_match('/^CP-\d{3,9}$/', $code) || !preg_match('/^[a-f0-9]{32}$/', $token)) {
            continue;
        }
        $st->execute([$code]);
        $o = $st->fetch();
        if ($o && hash_equals($o['token_hash'], hash('sha256', $token)) && $o['phone'] === $phone
            && (int)$o['id'] !== (int)$excludeOrderId && $o['status'] !== 'cancelled' && order_is_paid($o)) {
            return true;
        }
    }
    return false;
}

/** How much of $duePaise the customer's available rewards cover. Online payments keep at least ₹1 to pay. */
function reward_claim_paise(string $phone, int $duePaise, bool $online): int
{
    $avail = (int)round(rewards_for($phone)['balance'] * 100);
    $use = max(0, min($avail, $duePaise));
    $rest = $duePaise - $use;
    if ($online && $rest > 0 && $rest < 100) {   // Razorpay's minimum is ₹1: pay ₹1, or pay nothing at all
        $use = max(0, $duePaise - 100);
    }
    return $use;
}

/**
 * The order is paid: its held rewards become a redemption (once). Call inside a transaction.
 * $capPaise limits it to what the order finally cost (counter orders).
 */
function reward_use_hold(int $orderId, ?int $capPaise = null): void
{
    $pdo = db();
    $o = order_by_id($orderId, true);
    if (!$o || $o['reward_state'] !== 'held' || (int)$o['reward_paise'] <= 0) {
        return;
    }
    $paise = (int)$o['reward_paise'];
    if ($capPaise !== null) {
        $paise = max(0, min($paise, $capPaise));
    }
    $upd = $pdo->prepare("UPDATE orders SET reward_state = 'used', reward_paise = ?, updated_at = ? WHERE id = ? AND reward_state = 'held'");
    $upd->execute([$paise, now(), $orderId]);
    if ($upd->rowCount() !== 1 || $paise <= 0) {
        return;
    }
    $amount = round($paise / 100, 2);
    $note = 'Used on ' . $o['code'];
    $pdo->prepare('INSERT INTO reward_redemptions (phone, amount, note, created_at, order_id) VALUES (?, ?, ?, ?, ?)')
        ->execute([$o['phone'], $amount, $note, now(), $orderId]);
    ledger_append($o['phone'], 'redeem', $orderId, $amount, -$amount, $note);
}

/** Give back the rewards held on one order (cancelled, or the customer changed their mind). */
function reward_release(int $orderId): void
{
    // only while the order is unpaid (a paid order's rewards are used, or returned on cancel)
    db()->prepare("UPDATE orders SET reward_state = 'released', updated_at = ? WHERE id = ? AND reward_state = 'held'
                   AND (payment_status <> 'paid' OR status = 'cancelled')")
        ->execute([now(), $orderId]);
}

/**
 * Staff cancelled an order that was already paid (partly or fully) with rewards: the customer gets those
 * rewards back — a negative redemption plus a 'return' entry in the tamper-evident log (totals still match).
 * Money paid online is refunded by staff in the Razorpay Dashboard as before.
 */
function reward_return_on_cancel(int $orderId): void
{
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $o = order_by_id($orderId, true);
        $upd = $pdo->prepare("UPDATE orders SET reward_state = 'returned', updated_at = ? WHERE id = ? AND reward_state = 'used' AND status = 'cancelled'");
        $upd->execute([now(), $orderId]);
        if ($o && $upd->rowCount() === 1 && (int)$o['reward_paise'] > 0) {
            $amount = round(((int)$o['reward_paise']) / 100, 2);
            $note = 'Returned: ' . $o['code'] . ' cancelled';
            $pdo->prepare('INSERT INTO reward_redemptions (phone, amount, note, created_at, order_id) VALUES (?, ?, ?, ?, NULL)')
                ->execute([$o['phone'], -$amount, $note, now()]);
            ledger_append($o['phone'], 'return', $orderId, -$amount, $amount, $note);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        error_log('[tprint rewards] return ' . $orderId . ': ' . get_class($e));
    }
}

/** Order total in paise the rewards apply to: online = server quote; counter = the shop's confirmed price. */
function order_reward_base_paise(array $o): ?int
{
    if ($o['pay_mode'] === 'prepaid') {
        return $o['amount_due_paise'] !== null ? (int)$o['amount_due_paise'] + (int)$o['reward_paise'] : null;
    }
    return $o['confirmed_total'] !== null ? (int)round((float)$o['confirmed_total'] * 100) : null;
}

/** Reward fields for the customer's page and the shop PC. */
function public_reward(array $o): array
{
    $state = (string)($o['reward_state'] ?? '');
    $paise = in_array($state, ['held', 'used'], true) ? (int)($o['reward_paise'] ?? 0) : 0;
    if ($paise > 0 && ($o['pay_mode'] ?? '') === 'counter' && $o['confirmed_total'] !== null) {
        $paise = min($paise, (int)round((float)$o['confirmed_total'] * 100));
    }
    return ['paise' => $paise, 'state' => $paise > 0 ? $state : ''];
}
