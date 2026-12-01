<?php
// Copy to config.php on the server (never commit config.php).
// Generate the shop token on any PC:  python -c "import secrets; print(secrets.token_urlsafe(48))"
// Put the token itself in T Print (PRINTSHOP_CLOUD_TOKEN) and only its SHA-256 here:
//   python -c "import hashlib,sys; print(hashlib.sha256(sys.argv[1].encode()).hexdigest())" YOUR_TOKEN
return [
    'db_dsn'  => 'mysql:host=127.0.0.1;port=3306;dbname=u000000000_tprint;charset=utf8mb4',
    'db_user' => 'u000000000_tprint',
    'db_pass' => 'CHANGE_ME',
    'shop_token_sha256' => 'CHANGE_ME',
    // Optional. Default: <domain folder>/tprint-data (outside public_html).
    // 'data_dir' => '/home/u000000000/domains/example.com/tprint-data',

    // ---- Online payment (Razorpay). Keys go ONLY here, on the server — never in git or chat. ----
    // Off until you set payments_enabled => true. Test keys start rzp_test_, live keys rzp_live_.
    'payments_enabled' => false,
    'razorpay_key_id' => 'rzp_test_CHANGE_ME',          // Razorpay Dashboard > Account & Settings > API Keys
    'razorpay_key_secret' => 'CHANGE_ME',
    'razorpay_webhook_secret' => 'CHANGE_ME',           // the secret you type when creating the webhook
    // Test mode only: online payment is offered only to browsers opened once with ?paytest=THIS_VALUE
    // (at least 12 characters), so real customers never reach the sandbox checkout. Ignored in live mode.
    'payments_test_pass' => 'CHANGE_ME_LONG_RANDOM',
];
