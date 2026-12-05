-- CLUTCHPRINT AI (print.tfix.in) — online payments migration, schema v7.
-- Target: the print.tfix.in MySQL/MariaDB database (phpMyAdmin > that database > SQL).
--
-- You do NOT have to run this by hand: api/lib.php ensure_schema() applies exactly these
-- statements on the first request after the new files are uploaded, then writes the flag
-- file <data_dir>/.schema-v7. Running it here first just lets you see it succeed.
--
-- Everything is additive (new columns with defaults, new tables, new indexes). No column is
-- changed or dropped, no row is rewritten. Existing orders get pay_mode='counter' and
-- payment_status='none' = exactly how they behaved before.
--
-- "Duplicate column name" (1060) or "Duplicate key name" (1061) means that step is already
-- there: skip it and run the next one.

-- 1. Payment state on orders (separate from the print status column)
ALTER TABLE orders ADD COLUMN pay_mode VARCHAR(10) NOT NULL DEFAULT 'counter';
ALTER TABLE orders ADD COLUMN amount_due_paise INT NULL;
ALTER TABLE orders ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'INR';
ALTER TABLE orders ADD COLUMN payment_status VARCHAR(12) NOT NULL DEFAULT 'none';
ALTER TABLE orders ADD COLUMN paid_paise INT NULL;
ALTER TABLE orders ADD COLUMN paid_at DATETIME NULL;
ALTER TABLE orders ADD COLUMN payment_ref VARCHAR(40) NULL;
ALTER TABLE orders ADD COLUMN pay_checked_at DATETIME NULL;

-- 2. Columns of the earlier server-only add-on (create-order.php / verify-payment.php).
--    On the live database these normally exist already (expect error 1060 = fine).
ALTER TABLE orders ADD COLUMN razorpay_order_id VARCHAR(64) NULL;
ALTER TABLE orders ADD COLUMN razorpay_payment_id VARCHAR(64) NULL;
ALTER TABLE orders ADD COLUMN razorpay_paid_at DATETIME NULL;
ALTER TABLE orders ADD COLUMN paid_via VARCHAR(24) NULL;

-- 3. One Razorpay order per #CP order
CREATE TABLE IF NOT EXISTS payment_checkouts (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_id INT NOT NULL UNIQUE,
  provider VARCHAR(12) NOT NULL DEFAULT 'razorpay',
  provider_order_id VARCHAR(40) NULL UNIQUE,
  amount_paise INT NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'INR',
  status VARCHAR(12) NOT NULL DEFAULT 'creating',
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 4. Every captured payment, recorded once
CREATE TABLE IF NOT EXISTS payments (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 5. Webhook deliveries and reconciliations (a redelivered event is processed once)
CREATE TABLE IF NOT EXISTS payment_events (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  event_id VARCHAR(64) NULL UNIQUE,
  event VARCHAR(40) NOT NULL,
  provider_order_id VARCHAR(40) NULL,
  provider_payment_id VARCHAR(40) NULL,
  result VARCHAR(60) NOT NULL,
  created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 6. Indexes
CREATE INDEX idx_orders_feed ON orders (status, pay_mode, payment_status);
CREATE INDEX idx_payments_order ON payments (order_id);

-- ---------------------------------------------------------------- verification (read-only)
-- a) the new columns exist (expect 12 rows)
SELECT COLUMN_NAME, COLUMN_TYPE, COLUMN_DEFAULT FROM information_schema.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders'
   AND COLUMN_NAME IN ('pay_mode','amount_due_paise','currency','payment_status','paid_paise','paid_at','payment_ref',
                       'pay_checked_at','razorpay_order_id','razorpay_payment_id','razorpay_paid_at','paid_via');
-- b) the three tables exist (expect 3 rows)
SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
   AND TABLE_NAME IN ('payment_checkouts','payments','payment_events');
-- c) existing orders were not changed in meaning (expect every row counter/none, except
--    orders paid via the earlier add-on, which keep razorpay_payment_id)
SELECT pay_mode, payment_status, COUNT(*) AS orders,
       SUM(razorpay_payment_id IS NOT NULL AND razorpay_payment_id <> '') AS paid_via_earlier_addon
  FROM orders GROUP BY pay_mode, payment_status;
-- d) after a sandbox payment: one checkout, one payment, the order paid with the same amount
SELECT o.code, o.pay_mode, o.payment_status, o.amount_due_paise, o.paid_paise, o.payment_ref,
       c.provider_order_id, c.status AS checkout_status,
       (SELECT COUNT(*) FROM payments p WHERE p.order_id = o.id) AS payment_rows
  FROM orders o LEFT JOIN payment_checkouts c ON c.order_id = o.id
 WHERE o.pay_mode = 'prepaid' ORDER BY o.id DESC LIMIT 10;
-- e) webhook health (bad_signature should be rare; 'error' means a retry is coming)
SELECT event, result, COUNT(*) FROM payment_events GROUP BY event, result;

-- ---------------------------------------------------------------- rollback note
-- Do NOT drop these columns or tables on rollback: they hold the payment record of real
-- orders. Rolling back the PHP files is enough — the old code ignores the extra columns.

-- ---------------------------------------------------------------- v8: claiming CLUTCH Rewards before paying
-- Also applied automatically by ensure_schema() (flag .schema-v8). Additive only.
ALTER TABLE orders ADD COLUMN reward_paise INT NOT NULL DEFAULT 0;            -- rewards claimed on this order
ALTER TABLE orders ADD COLUMN reward_state VARCHAR(10) NOT NULL DEFAULT '';   -- '' | held | used | released | returned
ALTER TABLE reward_redemptions ADD COLUMN order_id INT NULL;                  -- the order the rewards were used on
CREATE INDEX idx_orders_reward ON orders (phone, reward_state);
CREATE UNIQUE INDEX idx_redeem_order ON reward_redemptions (order_id);
-- check: rewards claimed online
SELECT code, pay_mode, payment_status, reward_paise, reward_state FROM orders WHERE reward_paise > 0 ORDER BY id DESC LIMIT 20;
