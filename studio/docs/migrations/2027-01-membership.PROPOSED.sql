-- CLUTCHPRINT membership (Phase F) — PROPOSED schema. NOT APPLIED to any database.
-- Review with SUBSCRIPTION-SPECIFICATIONS.md. Additive only: no existing table is changed.
-- MariaDB 11.x. Money in integer paise. Times in UTC.

CREATE TABLE IF NOT EXISTS membership_plans (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  code          VARCHAR(32)  NOT NULL UNIQUE,          -- 'pro_founding', 'pro_standard'
  price_paise   INT          NOT NULL CHECK (price_paise > 0),
  months        TINYINT      NOT NULL DEFAULT 12 CHECK (months = 12),   -- annual only
  active        TINYINT(1)   NOT NULL DEFAULT 1,
  founding_until DATETIME    NULL,
  founding_limit INT         NULL,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS members (
  id            BIGINT AUTO_INCREMENT PRIMARY KEY,
  phone         VARCHAR(15)  NOT NULL UNIQUE,
  recovery_hash VARCHAR(255) NULL,                     -- password_hash() of the recovery code
  plan_code     VARCHAR(32)  NULL,
  status        ENUM('none','active','expired','ended') NOT NULL DEFAULT 'none',
  starts_at     DATETIME     NULL,
  expires_at    DATETIME     NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY (status, expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS member_passkeys (
  id            BIGINT AUTO_INCREMENT PRIMARY KEY,
  member_id     BIGINT       NOT NULL,
  credential_id VARBINARY(255) NOT NULL UNIQUE,
  public_key    BLOB         NOT NULL,
  sign_count    INT UNSIGNED NOT NULL DEFAULT 0,
  label         VARCHAR(60)  NULL,
  added_by      VARCHAR(40)  NOT NULL,                 -- 'self' or 'staff:<name>'
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_pk_member FOREIGN KEY (member_id) REFERENCES members(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS member_sessions (
  id_hash       CHAR(64)     PRIMARY KEY,              -- sha256 of the cookie value
  member_id     BIGINT       NOT NULL,
  expires_at    DATETIME     NOT NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY (member_id),
  CONSTRAINT fk_sess_member FOREIGN KEY (member_id) REFERENCES members(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Kept apart from print/repair `payments`: membership money never mixes with order money.
CREATE TABLE IF NOT EXISTS membership_orders (
  id                 BIGINT AUTO_INCREMENT PRIMARY KEY,
  member_id          BIGINT       NOT NULL,
  plan_code          VARCHAR(32)  NOT NULL,
  amount_paise       INT          NOT NULL,
  razorpay_order_id  VARCHAR(40)  NOT NULL UNIQUE,
  status             ENUM('pending','paid','failed','refunded') NOT NULL DEFAULT 'pending',
  receipt_no         VARCHAR(20)  NULL UNIQUE,         -- CPM-YYYY-NNNN, set on activation
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_mo_member FOREIGN KEY (member_id) REFERENCES members(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS membership_payments (
  id                  BIGINT AUTO_INCREMENT PRIMARY KEY,
  membership_order_id BIGINT      NOT NULL,
  razorpay_payment_id VARCHAR(40) NOT NULL UNIQUE,      -- prevents double activation
  amount_paise        INT         NOT NULL,
  source              ENUM('webhook','reconcile') NOT NULL,
  period_start        DATETIME    NOT NULL,
  period_end          DATETIME    NOT NULL,
  refunded_at         DATETIME    NULL,
  created_at          DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_mp_order FOREIGN KEY (membership_order_id) REFERENCES membership_orders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS membership_audit (
  id          BIGINT AUTO_INCREMENT PRIMARY KEY,
  actor       VARCHAR(60)  NOT NULL,                   -- 'webhook', 'staff:<name>', 'admin:<name>', 'member'
  action      VARCHAR(40)  NOT NULL,                   -- activate, renew, refund_end, price_change, add_device ...
  member_id   BIGINT       NULL,
  detail      JSON         NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY (member_id), KEY (action, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO membership_plans (code, price_paise, months, active) VALUES
  ('pro_founding', 19900, 12, 1),
  ('pro_standard', 29900, 12, 1);

-- Rollback (only if nothing has been sold yet): drop the tables above in reverse order.
