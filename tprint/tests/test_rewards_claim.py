"""CLUTCH Rewards claimed by the customer before paying — on the real PHP site (php -S + SQLite),
the local Razorpay stand-in and this shop server's cloud sync (same harness as test_payments.py).

Proof of the mobile number: the phone holds the private link of an earlier PAID order of that number.
Claimed rewards are held on the order, used when it is paid, given back on cancel / after 3 days unpaid."""
import json
import secrets

import httpx
import pytest

from tests.test_payments import (BW, PASS, TOKEN, client, create, feed_codes, order, pdf, php, shop, site,  # noqa: F401  (sets up stubs first)
                                 status, webhook)
from app import cloud_sync, db, print_service  # noqa: E402

PHONE = '9876543210'


def give_rewards(site, rupees, phone=PHONE):
    """Rewards earned earlier (as if from collected orders), written with a ledger entry."""
    oid = 900000 + secrets.randbelow(90000)
    php("$p = db(); $p->beginTransaction(); $p->prepare('INSERT INTO reward_credits (order_id, phone, amount, reward, created_at) "
        f"VALUES (?, ?, ?, ?, ?)')->execute([{oid}, '{phone}', {rupees * 20}, {rupees}, now()]); "
        f"ledger_append('{phone}', 'credit', {oid}, {rupees * 20}, {rupees}, 'earlier'); $p->commit();", site)


def paid_order(site, tmp_path, phone=PHONE, name='proof.pdf'):
    """An earlier order of this number, paid online — its link on the phone is the proof."""
    o = order(site, [(pdf(tmp_path, 1, name), BW)], phone=phone)
    webhook(site, 'payment.captured', site.rz.pay(create(site, o).json()['provider_order_id']))
    assert status(site, o)['payment']['status'] == 'paid'
    return o


def proofs(*orders):
    return [{'code': o['code'], 'token': o['token']} for o in orders]


def rewards_api(site, **body):
    return httpx.post(site.base + '/rewards.php', json=body)


def order_with_rewards(site, tmp_path, pages, proof, phone=PHONE, name='doc.pdf', expect=201):
    p = pdf(tmp_path, pages, name)
    import fitz
    r = httpx.post(site.base + '/order.php', headers=PASS, data={
        'name': 'Anu', 'phone': phone, 'pay_mode': 'prepaid', 'use_rewards': '1',
        'reward_proofs': json.dumps(proof),
        'options': json.dumps([{**BW, 'est_pages': fitz.open(p).page_count}]),
    }, files=[('files[]', (p.name, p.read_bytes(), 'application/pdf'))])
    assert r.status_code == expect, r.text
    return r.json()


def balance(site, phone=PHONE):
    return float(php(f"echo rewards_for('{phone}')['balance'];", site))


def ledger_ok(site):
    return json.loads(php("echo json_encode(ledger_verify());", site))['ok'] is True


# ---------------------------------------------------------------- who may see / use the rewards
def test_balance_only_for_a_phone_that_ordered_before(site, tmp_path):
    give_rewards(site, 10)
    assert rewards_api(site, action='check', phone=PHONE, proofs=[]).json() == {'verified': False}
    forged = [{'code': 'CP-101', 'token': 'a' * 32}]
    assert rewards_api(site, action='check', phone=PHONE, proofs=forged).json() == {'verified': False}
    unpaid = order(site, [(pdf(tmp_path, 1, 'u.pdf'), BW)])                      # same number, never paid
    assert rewards_api(site, action='check', phone=PHONE, proofs=proofs(unpaid)).json() == {'verified': False}
    other = paid_order(site, tmp_path, phone='9000000009', name='o.pdf')        # paid, but someone else's number
    assert rewards_api(site, action='check', phone=PHONE, proofs=proofs(other)).json() == {'verified': False}
    mine = paid_order(site, tmp_path)
    r = rewards_api(site, action='check', phone=PHONE, proofs=proofs(unpaid, mine)).json()
    assert r['verified'] is True and r['balance'] == 10 and r['held'] == 0
    assert r['earned'] == 10 and r['redeemed'] == 0 and r['ledger'][0]['kind'] == 'credit'
    # typing the number with a stranger's links is not enough to spend them either
    order_with_rewards(site, tmp_path, 3, proofs(other), expect=403)
    assert balance(site) == 10


# ---------------------------------------------------------------- online orders
def test_rewards_pay_part_of_an_online_order(site, tmp_path):
    give_rewards(site, 5)
    proof = paid_order(site, tmp_path)                       # ₹10 (first page of the day)
    o = order_with_rewards(site, tmp_path, 4, proofs(proof))  # 4 pages = ₹8, minus ₹5 rewards
    assert (o['amount_paise'], o['reward_paise'], o['paid_by_rewards']) == (300, 500, False)
    assert balance(site) == 0                                 # held: can't be used twice
    c = create(site, o).json()
    assert c['amount_paise'] == 300                           # Razorpay charges only the rest
    webhook(site, 'payment.captured', site.rz.pay(c['provider_order_id']))
    pay = status(site, o)['payment']
    assert pay['status'] == 'paid' and pay['reward'] == {'paise': 500, 'state': 'used'}
    hist = json.loads(php(f"echo json_encode(ledger_for('{PHONE}'));", site))
    assert hist[0]['kind'] == 'redeem' and hist[0]['points'] == -5 and ledger_ok(site)
    created = cloud_sync.sync_once(client(site))
    mine = [j for j in created if o['code'] in j['original_filename']][0]
    assert mine['paid'] == 1 and '· PAID ONLINE ₹3 · REWARDS −₹5]' in mine['original_filename']


def test_rewards_can_pay_a_whole_online_order(site, tmp_path):
    give_rewards(site, 20)
    proof = paid_order(site, tmp_path)
    before = site.rz.order_creates
    o = order_with_rewards(site, tmp_path, 3, proofs(proof))  # ₹6, all from rewards
    assert (o['amount_paise'], o['reward_paise'], o['paid_by_rewards']) == (0, 600, True)
    assert site.rz.order_creates == before                     # no Razorpay checkout at all
    assert status(site, o)['payment']['status'] == 'paid' and o['code'] in feed_codes(site)
    assert balance(site) == 14 and ledger_ok(site)
    created = cloud_sync.sync_once(client(site))
    job = [j for j in created if o['code'] in j['original_filename']][0]
    assert job['paid'] == 1 and '· PAID WITH REWARDS · REWARDS −₹6]' in job['original_filename']
    with db.get_conn() as conn:
        actor = conn.execute('SELECT actor FROM payment_audit WHERE job_id=?', (job['id'],)).fetchone()['actor']
    assert actor == 'online:rewards:' + o['code']


def test_online_payments_keep_at_least_one_rupee(site):
    give_rewards(site, 10)
    assert php(f"echo reward_claim_paise('{PHONE}', 1050, true);", site) == '950'    # ₹1 left for Razorpay
    assert php(f"echo reward_claim_paise('{PHONE}', 1050, false);", site) == '1000'  # counter: no minimum
    assert php(f"echo reward_claim_paise('{PHONE}', 1000, true);", site) == '1000'   # or nothing to pay at all


def test_the_same_rewards_cannot_be_spent_twice(site, tmp_path):
    give_rewards(site, 5)
    proof = paid_order(site, tmp_path)
    a = order_with_rewards(site, tmp_path, 4, proofs(proof), name='a.pdf')
    b = order_with_rewards(site, tmp_path, 4, proofs(proof), name='b.pdf')
    assert (a['reward_paise'], b['reward_paise']) == (500, 0) and b['amount_paise'] == 800
    # staff can't hand out held rewards at the counter either
    r = httpx.post(site.base + '/shop.php?action=redeem', headers={'X-TPrint-Token': TOKEN}, json={'phone': PHONE, 'amount': 5})
    assert r.status_code == 409


def test_held_rewards_come_back_on_cancel_or_after_three_days(site, tmp_path):
    give_rewards(site, 5)
    proof = paid_order(site, tmp_path)
    a = order_with_rewards(site, tmp_path, 4, proofs(proof), name='a.pdf')    # ₹8: ₹5 held, ₹3 still to pay
    assert a['reward_paise'] == 500 and balance(site) == 0
    oid = int(php(f"echo db()->query(\"SELECT id FROM orders WHERE code = '{a['code']}'\")->fetchColumn();", site))
    httpx.post(site.base + '/shop.php?action=cancel', headers={'X-TPrint-Token': TOKEN}, json={'order_ids': [oid]})
    assert balance(site) == 5
    b = order_with_rewards(site, tmp_path, 4, proofs(proof), name='b.pdf')
    assert balance(site) == 0
    php(f"db()->exec(\"UPDATE orders SET created_at = '2020-01-01 00:00:00' WHERE code = '{b['code']}'\");", site)
    assert rewards_api(site, action='check', phone=PHONE, proofs=proofs(proof)).json()['balance'] == 5
    r = create(site, b)                                        # the discounted checkout is closed now
    assert r.status_code == 409 and 'again' in r.json()['error']
    assert ledger_ok(site)


def test_cancelling_an_order_paid_with_rewards_gives_them_back(site, tmp_path):
    give_rewards(site, 10)
    proof = paid_order(site, tmp_path)
    a = order_with_rewards(site, tmp_path, 4, proofs(proof))                  # ₹8, all from rewards
    assert a['paid_by_rewards'] and balance(site) == 2
    oid = int(php(f"echo db()->query(\"SELECT id FROM orders WHERE code = '{a['code']}'\")->fetchColumn();", site))
    httpx.post(site.base + '/shop.php?action=cancel', headers={'X-TPrint-Token': TOKEN}, json={'order_ids': [oid]})
    assert balance(site) == 10 and ledger_ok(site)
    hist = json.loads(php(f"echo json_encode(ledger_for('{PHONE}'));", site))
    assert (hist[0]['kind'], hist[0]['points']) == ('return', 8)
    httpx.post(site.base + '/shop.php?action=cancel', headers={'X-TPrint-Token': TOKEN}, json={'order_ids': [oid]})
    assert balance(site) == 10                                                 # never returned twice


# ---------------------------------------------------------------- pay-at-counter orders
def _counter_order_priced(site, tmp_path, pages):
    o = order(site, [(pdf(tmp_path, pages, 'c.pdf'), BW)], pay_mode='counter', headers={})
    jobs = [j for j in cloud_sync.sync_once(client(site)) if o['code'] in j['original_filename']]
    s = status(site, o)
    assert s['status'] == 'received' and s['confirmed_total'] is not None
    return o, jobs, s['confirmed_total']


def test_counter_order_rewards_then_pay_the_rest(site, tmp_path):
    give_rewards(site, 5)
    proof = paid_order(site, tmp_path)
    o, jobs, total = _counter_order_priced(site, tmp_path, 5)               # 5 pages = ₹10
    assert total == 10
    early = order(site, [(pdf(tmp_path, 1, 'e.pdf'), BW)], pay_mode='counter', headers={}, phone=PHONE)
    assert rewards_api(site, action='apply', code=early['code'], token=early['token'], proofs=proofs(proof)).status_code == 409  # no price yet
    assert rewards_api(site, action='apply', code=o['code'], token=o['token'], proofs=[]).status_code == 403
    r = rewards_api(site, action='apply', code=o['code'], token=o['token'], proofs=proofs(proof)).json()
    assert r['payment']['reward'] == {'paise': 500, 'state': 'held'}
    assert cloud_sync.apply_reward_claims(client(site)) >= 1
    job = db.get_job(jobs[0]['id'])
    assert '· REWARDS −₹5]' in job['original_filename'] and job['paid'] == 0    # staff charge ₹5 more
    print_service.confirm_payment(job['id'], True)                           # customer paid the rest at the counter
    cloud_sync.push_statuses(client(site))
    assert status(site, o)['payment']['reward'] == {'paise': 500, 'state': 'used'} and balance(site) == 0
    db.update_job(job['id'], status='collected')
    cloud_sync.push_statuses(client(site))
    credit = php(f"echo db()->query(\"SELECT amount FROM reward_credits c JOIN orders o ON o.id = c.order_id WHERE o.code = '{o['code']}'\")->fetchColumn();", site)
    assert float(credit) == 5          # rewards earned only on the ₹5 actually spent
    assert ledger_ok(site)


def test_counter_order_fully_covered_is_marked_paid_and_prints(site, tmp_path):
    give_rewards(site, 25)
    proof = paid_order(site, tmp_path)
    o, jobs, total = _counter_order_priced(site, tmp_path, 3)
    rewards_api(site, action='apply', code=o['code'], token=o['token'], proofs=proofs(proof))
    cloud_sync.apply_reward_claims(client(site))
    job = db.get_job(jobs[0]['id'])
    assert job['paid'] == 1 and '· ₹0 DUE]' in job['original_filename']        # staff see nothing is due
    with db.get_conn() as conn:
        assert conn.execute('SELECT actor FROM payment_audit WHERE job_id=?', (job['id'],)).fetchone()['actor'] == 'online:rewards:' + o['code']
    cloud_sync.push_statuses(client(site))
    assert status(site, o)['payment']['reward']['state'] == 'used'
    assert balance(site) == 25 - total


def test_customer_can_take_back_a_counter_claim_before_paying(site, tmp_path):
    give_rewards(site, 5)
    proof = paid_order(site, tmp_path)
    o, jobs, _ = _counter_order_priced(site, tmp_path, 5)
    rewards_api(site, action='apply', code=o['code'], token=o['token'], proofs=proofs(proof))
    cloud_sync.apply_reward_claims(client(site))
    assert '· REWARDS' in db.get_job(jobs[0]['id'])['original_filename']
    r = rewards_api(site, action='release', code=o['code'], token=o['token']).json()
    assert r['payment']['reward'] == {'paise': 0, 'state': ''} and balance(site) == 5
    cloud_sync.apply_reward_claims(client(site))
    assert '· REWARDS' not in db.get_job(jobs[0]['id'])['original_filename']   # label back to normal


def test_a_late_payment_after_the_hold_lapsed_still_uses_the_rewards(site, tmp_path):
    give_rewards(site, 5)
    proof = paid_order(site, tmp_path)
    o = order_with_rewards(site, tmp_path, 4, proofs(proof))                  # ₹5 held, ₹3 to pay
    c = create(site, o).json()                                                 # checkout opened in time (₹3)
    php(f"db()->exec(\"UPDATE orders SET created_at = '2020-01-01 00:00:00' WHERE code = '{o['code']}'\");", site)
    assert balance(site) == 5                                                  # hold lapsed: given back
    webhook(site, 'payment.captured', site.rz.pay(c['provider_order_id']))     # ...but the customer paid anyway
    assert status(site, o)['payment']['reward'] == {'paise': 500, 'state': 'used'}
    assert balance(site) == 0 and ledger_ok(site)


def test_rewards_endpoint_is_rate_limited(site):
    codes = [rewards_api(site, action='check', phone=PHONE, proofs=[]).status_code for _ in range(121)]
    assert codes[:120] == [200] * 120 and codes[120] == 429


def test_every_message_exists_in_english_and_malayalam():
    import re
    from tests.test_payments import SITE
    src = (SITE / 'assets' / 'i18n.js').read_text(encoding='utf-8')
    en = src[src.index('  en: {'):src.index('  ml: {')]
    ml = src[src.index('  ml: {'):src.index('window.CPI18N_TOOLS_ML')]
    keys = lambda block: set(re.findall(r'^\s{4}(\w+):', block, re.M)) | set(re.findall(r', (\w+):', block))
    assert keys(en) == keys(ml) and 'rwClaimUse' in keys(en) and 'rwClaimFloor' in keys(ml)
