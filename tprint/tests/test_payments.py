"""Online payment (Razorpay) for print.tfix.in prepaid orders — end to end on the real PHP code
(php -S + SQLite) and this shop server's cloud sync, against a LOCAL STAND-IN for the Razorpay
REST API (same paths and JSON shapes as the official API). These are simulated payments: they
prove our server logic, not a transaction at Razorpay. Skipped when PHP isn't installed."""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import types
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import Mock

import fitz
import httpx
import pytest

sys.modules.setdefault('win32print', types.ModuleType('win32print'))
os.environ.setdefault('TPRINT_MCP_TOKEN', 'test-only-token-' * 4)

from app import cloud_sync, config, db, print_service, printing, pricing  # noqa: E402

SITE = Path(__file__).resolve().parents[2] / 'print'
TOKEN = 'shop-token-for-tests-0123456789abcdefghijkl'
KEY_ID, KEY_SECRET = 'rzp_test_LOCALSTANDIN01', 'local-standin-secret'
WEBHOOK_SECRET = 'whsec-local-' + 'x' * 20
TEST_PASS = 'paytest-pass-1234567890'
pytestmark = pytest.mark.skipif(shutil.which('php') is None or not (SITE / 'api' / 'payment-create.php').exists(),
                                reason='needs php and the print/ site next to tprint/')


def _free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


class FakeRazorpay:
    """In-memory stand-in for api.razorpay.com/v1: orders, payments of an order, capture."""

    def __init__(self):
        self.orders, self.order_creates, self.lock = {}, 0, threading.Lock()

    def pay(self, order_id, status='captured', amount=None, currency='INR', other_order=None):
        o = self.orders[order_id]
        p = {'id': 'pay_' + secrets.token_hex(7), 'entity': 'payment', 'amount': o['amount'] if amount is None else amount,
             'currency': currency, 'status': status, 'order_id': other_order or order_id, 'method': 'upi'}
        o['payments'].append(p)
        return p

    def serve(self):
        fake = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _send(self, code, data):
                b = json.dumps(data).encode()
                self.send_response(code)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(b)))
                self.end_headers()
                self.wfile.write(b)

            def _auth(self):
                want = 'Basic ' + base64.b64encode(f'{KEY_ID}:{KEY_SECRET}'.encode()).decode()
                if self.headers.get('Authorization') != want:
                    self._send(401, {'error': {'code': 'BAD_REQUEST_ERROR', 'description': 'Authentication failed'}})
                    return False
                return True

            def do_POST(self):
                if not self._auth():
                    return
                body = json.loads(self.rfile.read(int(self.headers.get('Content-Length') or 0)) or b'{}')
                if self.path == '/v1/orders':
                    time.sleep(0.2)   # a slow provider makes double-tap races real
                    with fake.lock:
                        fake.order_creates += 1
                        oid = 'order_' + secrets.token_hex(7)
                        fake.orders[oid] = {'id': oid, 'amount': body['amount'], 'currency': body['currency'],
                                            'receipt': body.get('receipt'), 'status': 'created', 'payments': []}
                    return self._send(200, {k: v for k, v in fake.orders[oid].items() if k != 'payments'})
                m = re.fullmatch(r'/v1/payments/(pay_\w+)/capture', self.path)
                if m:
                    for o in fake.orders.values():
                        for p in o['payments']:
                            if p['id'] == m.group(1) and p['status'] == 'authorized' and p['amount'] == body.get('amount'):
                                p['status'] = 'captured'
                                return self._send(200, p)
                    return self._send(400, {'error': {'description': 'cannot capture'}})
                self._send(404, {})

            def do_GET(self):
                if not self._auth():
                    return
                m = re.fullmatch(r'/v1/orders/(order_\w+)/payments', self.path)
                if m and m.group(1) in fake.orders:
                    items = fake.orders[m.group(1)]['payments']
                    return self._send(200, {'entity': 'collection', 'count': len(items), 'items': items})
                self._send(404, {})

        srv = ThreadingHTTPServer(('127.0.0.1', 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        return srv


def _php_array(d):
    return "<?php return " + json.dumps(d).replace('{', '[').replace('}', ']').replace('":', '" =>') + ";"


@pytest.fixture
def site(tmp_path):
    rz = FakeRazorpay()
    srv = rz.serve()
    data = tmp_path / 'cloud'
    data.mkdir()
    cfg = tmp_path / 'config.php'
    cfg.write_text(_php_array({
        'db_dsn': f'sqlite:{data}/db.sqlite', 'data_dir': str(data),
        'shop_token_sha256': hashlib.sha256(TOKEN.encode()).hexdigest(),
        'payments_enabled': True, 'razorpay_key_id': KEY_ID, 'razorpay_key_secret': KEY_SECRET,
        'razorpay_webhook_secret': WEBHOOK_SECRET, 'payments_test_pass': TEST_PASS,
        'razorpay_api': f'http://127.0.0.1:{srv.server_address[1]}/v1',
    }))
    port = _free_port()
    env = {**os.environ, 'TPRINT_CLOUD_CONFIG': str(cfg), 'NO_PROXY': '127.0.0.1,localhost', 'no_proxy': '127.0.0.1,localhost'}
    for k in ('HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy'):
        env.pop(k, None)
    proc = subprocess.Popen(['php', '-S', f'127.0.0.1:{port}', '-t', str(SITE)], env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    rport = _free_port()
    rproc = subprocess.Popen(['php', '-S', f'127.0.0.1:{rport}', '-t', str(SITE.parent / 'repair')], env=env,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base, rbase = f'http://127.0.0.1:{port}/api', f'http://127.0.0.1:{rport}/api'
    for b in (base, rbase):
        for _ in range(50):
            try:
                urllib.request.urlopen(b + '/status.php', timeout=1)
            except urllib.error.HTTPError:
                break
            except OSError:
                time.sleep(0.1)
    yield types.SimpleNamespace(base=base, rbase=rbase, data=data, rz=rz, cfg=cfg)
    for pr in (proc, rproc):
        pr.terminate()
        pr.wait(5)
    srv.shutdown()


@pytest.fixture(autouse=True)
def shop(tmp_path, monkeypatch):
    uploads = tmp_path / 'uploads'
    uploads.mkdir()
    monkeypatch.setattr(config, 'DB_PATH', tmp_path / 'shop.db')
    monkeypatch.setattr(config, 'UPLOAD_DIR', uploads)
    monkeypatch.setattr(config, 'INITIAL_ADMIN_PASSWORD', 'test-password')
    db.init_db(); print_service.initialize(); cloud_sync.initialize()
    db.upsert_printer('Test', 'Test')
    monkeypatch.setattr(printing, 'print_pdf', Mock())


PASS = {'X-Pay-Test': TEST_PASS}
BW = {'color': False, 'doubleside': False, 'paper_size': 'A4', 'pages_per_sheet': 1, 'copies': 1, 'pages_range': ''}


def pdf(tmp_path, pages, name='doc.pdf', objstm=False):
    d = fitz.open()
    for i in range(pages):
        d.new_page().insert_text((72, 72), f'page {i + 1}')
    p = tmp_path / name
    d.save(p, garbage=3, deflate=True, use_objstms=1 if objstm else 0)
    return p


def order(site, files, pay_mode='prepaid', headers=PASS, phone='9876543210', expect=201, mime='application/pdf'):
    opts = [{**o, 'est_pages': o.get('est_pages', fitz.open(p).page_count if str(p).endswith('.pdf') else 1)} for p, o in files]
    r = httpx.post(site.base + '/order.php', headers=headers, data={
        'name': 'Anu', 'phone': phone, 'pay_mode': pay_mode, 'options': json.dumps(opts),
    }, files=[('files[]', (p.name, p.read_bytes(), mime)) for p, _ in files])
    assert r.status_code == expect, r.text
    return r.json()


def create(site, o, headers=PASS, **extra):
    return httpx.post(site.base + '/payment-create.php', headers=headers, json={'code': o['code'], 'token': o['token'], **extra})


def status(site, o):
    return httpx.get(site.base + '/status.php', params={'code': o['code'], 't': o['token']}).json()


def webhook(site, event, payment, event_id=None, secret=WEBHOOK_SECRET, raw=None):
    body = raw if raw is not None else json.dumps({'entity': 'event', 'event': event,
                                                   'payload': {'payment': {'entity': payment}}}).encode()
    sig = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return httpx.post(site.base + '/payment-webhook.php', content=body, headers={
        'Content-Type': 'application/json', 'X-Razorpay-Signature': sig,
        'X-Razorpay-Event-Id': event_id or ('evt_' + secrets.token_hex(6))})


def client(site):
    return cloud_sync.CloudClient(site.base + '/shop.php', TOKEN, timeout=10)


def feed_codes(site):
    return [o['code'] for o in client(site).pending()]


def php(code, site=None, cfg=None):
    env = {**os.environ}
    if site or cfg:
        env['TPRINT_CLOUD_CONFIG'] = str(site.cfg if site else cfg)
    r = subprocess.run(['php', '-r', "require '" + str(SITE / 'api' / 'lib.php') + "'; " + code],
                       capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stderr + r.stdout
    return r.stdout


# ---------------------------------------------------------------- price + page count on the server
def _bare_cfg(tmp_path):
    c = tmp_path / 'bare.php'
    c.write_text(_php_array({'db_dsn': f'sqlite:{tmp_path}/bare.sqlite', 'data_dir': str(tmp_path)}))
    return c


def test_server_price_matches_the_shop_price_table(tmp_path):
    cases = [(p, pps, c, d, cp, size, m) for p in (1, 2, 3, 7) for pps in (1, 2) for c in (0, 1) for d in (0, 1)
             for cp in (1, 3) for size in ('A4', 'A3') for m in (0, 1)]
    out = json.loads(php('echo json_encode(array_map(fn($c) => print_cost_paise($c[0], $c[1], (bool)$c[2], (bool)$c[3], $c[4], $c[5], (bool)$c[6]), '
                         + json.dumps(cases) + '));', cfg=_bare_cfg(tmp_path)))
    db_rates = {(s, c): (a, b, m) for s, c, a, b, m in config.DEFAULT_PRICING}
    for case, paise in zip(cases, out):
        pages, pps, c, d, cp, size, m = case
        import math
        r = db_rates[(size, c)]
        bw = db_rates[(size, 0)]
        pp = math.ceil(pages / pps)
        odd, sheets = (pp % 2, pp // 2) if d else (0, pp)
        cost = ((sheets * r[1] + odd * r[0]) if d else sheets * r[0]) * cp
        if not c and m:
            cost = cost - bw[1] + bw[2] if (pp > 1 and d) else cost - bw[0] + bw[2]
        assert paise == round(cost * 100), case


def test_pdf_page_count_on_the_server(tmp_path):
    for n, objstm in ((1, False), (6, False), (9, True), (23, True)):
        p = pdf(tmp_path, n, f'd{n}.pdf', objstm=objstm)
        assert php(f"echo pdf_page_count('{p}');", cfg=_bare_cfg(tmp_path)) == str(n), (n, objstm)
    bad = tmp_path / 'bad.pdf'
    bad.write_bytes(b'%PDF-1.4 nothing here')
    assert php(f"var_export(pdf_page_count('{bad}'));", cfg=_bare_cfg(tmp_path)) == 'NULL'


# ---------------------------------------------------------------- the payment flow
def test_prepaid_order_is_priced_on_the_server_and_hidden_until_paid(site, tmp_path):
    o = order(site, [(pdf(tmp_path, 3), BW)])
    assert (o['pay_mode'], o['amount_paise']) == ('prepaid', 1400)          # 3 x Rs 2 - 2 + Rs 10 minimum
    s = status(site, o)
    assert s['payment']['status'] == 'unpaid' and s['payment']['amount_paise'] == 1400
    assert o['code'] not in feed_codes(site)                                 # invisible to the shop PC
    assert cloud_sync.sync_once(client(site)) == []


def test_successful_payment_releases_exactly_that_order(site, tmp_path):
    other = order(site, [(pdf(tmp_path, 2, 'x.pdf'), BW)], phone='9000000001')
    o = order(site, [(pdf(tmp_path, 3), BW)])
    c = create(site, o).json()
    assert c['key_id'] == KEY_ID and c['amount_paise'] == 1400 and c['provider_order_id'].startswith('order_')
    assert 'secret' not in json.dumps(c) and KEY_SECRET not in json.dumps(c)
    p = site.rz.pay(c['provider_order_id'])
    assert webhook(site, 'payment.captured', p).json()['result'] == 'paid'
    s = status(site, o)['payment']
    assert (s['status'], s['paid_paise'], s['ref']) == ('paid', 1400, p['id'])
    assert feed_codes(site) == [o['code']]                                   # the other (unpaid) order stays out
    created = cloud_sync.sync_once(client(site))
    assert len(created) == 1 and created[0]['paid'] == 1
    assert '· PAID ONLINE ₹14' in created[0]['original_filename']
    with db.get_conn() as conn:
        audit = conn.execute('SELECT actor FROM payment_audit WHERE job_id=?', (created[0]['id'],)).fetchall()
    assert [a['actor'] for a in audit] == ['online:razorpay:' + p['id']]
    assert other['code'] not in feed_codes(site)


def test_unpaid_cancelled_and_failed_orders_stay_out_of_the_feed(site, tmp_path):
    unpaid = order(site, [(pdf(tmp_path, 1, 'a.pdf'), BW)])
    failed = order(site, [(pdf(tmp_path, 1, 'b.pdf'), BW)], phone='9000000002')
    cf = create(site, failed).json()
    pf = site.rz.pay(cf['provider_order_id'], status='failed')
    assert webhook(site, 'payment.failed', pf).json()['result'] == 'failed_recorded'
    assert status(site, failed)['payment']['status'] == 'failed'
    # cancelled checkout: customer opened checkout and closed it, nothing paid
    cancelled = order(site, [(pdf(tmp_path, 1, 'c.pdf'), BW)], phone='9000000003')
    create(site, cancelled)
    assert status(site, cancelled)['payment']['status'] == 'unpaid'
    codes = feed_codes(site)
    assert not {unpaid['code'], failed['code'], cancelled['code']} & set(codes)
    # a failed attempt can be retried with the same Razorpay order
    assert create(site, failed).json()['provider_order_id'] == cf['provider_order_id']


def test_bad_signature_or_mismatched_payment_cannot_mark_paid(site, tmp_path):
    o = order(site, [(pdf(tmp_path, 3), BW)])
    c = create(site, o).json()
    # A forged "captured" payment that Razorpay never saw (so reconciliation can't find it either).
    good = {'id': 'pay_forged000001', 'entity': 'payment', 'amount': 1400, 'currency': 'INR',
            'status': 'captured', 'order_id': c['provider_order_id'], 'method': 'upi'}
    assert webhook(site, 'payment.captured', good, secret='wrong-secret').status_code == 400
    body = json.dumps({'event': 'payment.captured', 'payload': {'payment': {'entity': good}}}).encode()
    tampered = body.replace(b'"amount": 1400', b'"amount": 1')
    r = httpx.post(site.base + '/payment-webhook.php', content=tampered, headers={
        'X-Razorpay-Signature': hmac.new(WEBHOOK_SECRET.encode(), body, hashlib.sha256).hexdigest()})
    assert r.status_code == 400                                              # signature covers the raw body
    for bad in ({**good, 'id': 'pay_amt000001', 'amount': 1300}, {**good, 'id': 'pay_cur000001', 'currency': 'USD'},
                {**good, 'id': 'pay_sta000001', 'status': 'authorized'},
                {**good, 'id': 'pay_ord000001', 'order_id': 'order_someoneelse1'}):
        res = webhook(site, 'payment.captured', bad).json()
        assert res.get('result') in ('amount_mismatch', 'not_captured') or res.get('ignored'), res
    assert status(site, o)['payment']['status'] != 'paid' and o['code'] not in feed_codes(site)


def test_double_taps_and_webhook_retries_give_one_paid_order_one_job_one_reward(site, tmp_path):
    o = order(site, [(pdf(tmp_path, 3), BW)])
    with ThreadPoolExecutor(6) as ex:
        results = list(ex.map(lambda _: create(site, o), range(6)))
    ids = set()
    for r in results:
        if r.status_code == 200:
            ids.add(r.json()['provider_order_id'])
        else:
            assert r.status_code == 409 and r.json().get('retry')              # "busy": the page retries
    ids.add(create(site, o).json()['provider_order_id'])
    assert len(ids) == 1 and site.rz.order_creates == 1                      # one Razorpay order, ever
    p = site.rz.pay(ids.pop())
    first = webhook(site, 'payment.captured', p, event_id='evt_same1')
    again = webhook(site, 'payment.captured', p, event_id='evt_same1')       # Razorpay redelivery
    other = webhook(site, 'order.paid', p, event_id='evt_other1')             # second event, same payment
    late_fail = webhook(site, 'payment.failed', {**p, 'status': 'failed'}, event_id='evt_late1')
    assert first.json()['result'] == 'paid' and again.json().get('duplicate') and other.json()['result'] == 'already_paid'
    assert late_fail.status_code == 200 and status(site, o)['payment']['status'] == 'paid'   # never downgraded
    jobs = cloud_sync.sync_once(client(site)) + cloud_sync.sync_once(client(site))
    assert len(jobs) == 1
    rows = php("echo json_encode(db()->query('SELECT COUNT(*) c FROM payments')->fetch());", site)
    assert json.loads(rows)['c'] in (1, '1')
    # collected twice (the shop PC re-sends) -> credited once
    oid = int(json.loads(php(f"echo json_encode(db()->query(\"SELECT id FROM orders WHERE code='{o['code']}'\")->fetch());", site))['id'])
    for _ in range(2):
        httpx.post(site.base + '/shop.php?action=status', headers={'X-TPrint-Token': TOKEN},
                   json={'orders': [{'order_id': oid, 'status': 'collected'}]})
    credits = json.loads(php(f"echo json_encode(db()->query('SELECT COUNT(*) c FROM reward_credits WHERE order_id={oid}')->fetch());", site))
    ledger = json.loads(php(f"echo json_encode(db()->query(\"SELECT COUNT(*) c FROM reward_ledger WHERE order_id={oid} AND kind='credit'\")->fetch());", site))
    assert int(credits['c']) == 1 and int(ledger['c']) == 1


def test_customer_closes_browser_shop_offline_then_reconnects(site, tmp_path):
    o = order(site, [(pdf(tmp_path, 2), BW)])
    c = create(site, o).json()
    site.rz.pay(c['provider_order_id'])            # paid at Razorpay; the browser is gone; NO webhook arrives
    # ... the shop PC was offline. It reconnects: its first poll asks Razorpay and finds the payment.
    created = cloud_sync.sync_once(client(site))
    assert len(created) == 1 and created[0]['paid'] == 1
    assert status(site, o)['payment']['status'] == 'paid'


def test_customer_returns_later_and_status_reconciles(site, tmp_path):
    o = order(site, [(pdf(tmp_path, 2), BW)])
    c = create(site, o).json()
    site.rz.pay(c['provider_order_id'], status='authorized')   # authorised only (manual-capture account)
    s = httpx.post(site.base + '/payment-create.php', headers=PASS,
                   json={'code': o['code'], 'token': o['token'], 'action': 'sync'}).json()
    assert s['payment']['status'] == 'paid'                    # the server captured it, then recorded it


def test_switch_to_counter_only_when_nothing_was_paid(site, tmp_path):
    o = order(site, [(pdf(tmp_path, 1), BW)])
    r = httpx.post(site.base + '/payment-create.php', json={'code': o['code'], 'token': o['token'], 'action': 'counter'})
    assert r.status_code == 200 and r.json()['payment']['mode'] == 'counter'
    assert o['code'] in feed_codes(site)                       # now an ordinary pay-at-counter order
    o2 = order(site, [(pdf(tmp_path, 1, 'z.pdf'), BW)], phone='9000000009')
    site.rz.pay(create(site, o2).json()['provider_order_id'])  # paid, webhook not here yet
    r = httpx.post(site.base + '/payment-create.php', json={'code': o2['code'], 'token': o2['token'], 'action': 'counter'})
    assert r.status_code == 409 and r.json()['payment']['status'] == 'paid'


def test_counter_legacy_word_and_no_test_pass_keep_working(site, tmp_path):
    counter = order(site, [(pdf(tmp_path, 2), BW)], pay_mode='counter', headers={})
    assert counter['code'] in feed_codes(site)                 # pay-at-counter: visible at once, as before
    assert status(site, counter)['payment'] == {**status(site, counter)['payment'], 'mode': 'counter', 'status': 'none'}
    # sandbox checkout is closed to browsers without the private test pass
    order(site, [(pdf(tmp_path, 1, 'n.pdf'), BW)], headers={}, expect=409)
    assert create(site, counter, headers={}).status_code == 409
    # Word file: can't be priced before the shop converts it -> no online payment
    docx = tmp_path / 'notes.docx'
    docx.write_bytes(b'PK\x03\x04' + b'\0' * 200)
    order(site, [(docx, {**BW, 'est_pages': 3})], mime='application/octet-stream', expect=409)
    # a PDF whose page count the browser reported wrongly is not priced online
    order(site, [(pdf(tmp_path, 4, 'w.pdf'), {**BW, 'est_pages': 2})], expect=409)
    # a legacy row written before payments existed still flows to the shop
    php("db()->exec(\"INSERT INTO orders (code, token_hash, phone, name, status, created_at, updated_at) "
        "VALUES ('TPLEGACY1', 'x', '9000000000', 'Old', 'pending', '2026-11-20 10:00:00', '2026-11-20 10:00:00')\");", site)
    assert 'TPLEGACY1' in feed_codes(site)


def test_cancel_all_open_skips_orders_paid_online(site, tmp_path):
    o = order(site, [(pdf(tmp_path, 1), BW)])
    webhook(site, 'payment.captured', site.rz.pay(create(site, o).json()['provider_order_id']))
    c = order(site, [(pdf(tmp_path, 1, 'k.pdf'), BW)], pay_mode='counter', headers={}, phone='9000000004')
    r = httpx.post(site.base + '/shop.php?action=cancel', headers={'X-TPrint-Token': TOKEN}, json={'all_open': True}).json()
    assert c['code'] in r.get('cancelled', r.get('codes', [c['code']])) and status(site, o)['status'] == 'pending'


def test_repair_booking_still_works(site):
    body = {'name': 'Ravi', 'phone': '9876500000', 'device_type': 'phone', 'brand': 'Samsung', 'model': 'Galaxy A54',
            'issues': ['screen'], 'description': 'cracked screen', 'visit_date': '',
            'checkup': {'answers': {'screen': 'cracked'}, 'device': {'model': 'SM-A546E', 'screen': '1080x2340'}}}
    r = httpx.post(site.rbase + '/book.php', json=body)
    assert r.status_code == 201, r.text
    b = r.json()
    s = httpx.get(site.rbase + '/status.php', params={'code': b['code'], 't': b['token']})
    assert s.status_code == 200 and s.json()['status'] == 'requested'


def test_orders_paid_through_the_earlier_addon_stay_paid(site, tmp_path):
    """The live site briefly ran a server-only add-on (create-order.php / verify-payment.php) that wrote
    orders.razorpay_payment_id and status 'paid'. Those orders must keep flowing to the shop, stay paid,
    never be bulk-cancelled, and keep the add-on's contract (online_paid, paid_orders, online_paid_ids)."""
    c = order(site, [(pdf(tmp_path, 1), BW)], pay_mode='counter', headers={})
    php("db()->prepare(\"UPDATE orders SET status = 'paid', razorpay_payment_id = 'pay_LEGACY0001', paid_via = 'razorpay' "
        "WHERE code = ?\")->execute(['" + c['code'] + "']);", site)
    feed = {o['code']: o for o in client(site).pending()}
    assert c['code'] in feed and feed[c['code']]['online_paid'] is True
    s = status(site, c)
    assert s['razorpay_payment_id'] == 'pay_LEGACY0001' and s['payment']['legacy_ref'] == 'pay_LEGACY0001'
    h = {'X-TPrint-Token': TOKEN}
    listed = httpx.get(site.base + '/shop.php?action=paid_orders', headers=h).json()['orders']
    assert [o['code'] for o in listed] == [c['code']]
    oid = listed[0]['order_id']
    # the shop PC reports the job as merely 'received' and unpaid: the order stays paid
    r = httpx.post(site.base + '/shop.php?action=status', headers=h,
                   json={'orders': [{'order_id': oid, 'status': 'received', 'files': []}]}).json()
    assert oid in r['online_paid_ids']
    assert status(site, c)['status'] == 'paid'
    httpx.post(site.base + '/shop.php?action=cancel', headers=h, json={'all_open': True})
    assert status(site, c)['status'] == 'paid'
