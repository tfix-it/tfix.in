"""Admin job times: received, ordered online, paid, sent to the printer, ready and collected."""
import os, sys, types
from unittest.mock import Mock

import fitz
import pytest

sys.modules.setdefault('win32print', types.ModuleType('win32print'))
os.environ.setdefault('TPRINT_MCP_TOKEN', 'test-only-token-' * 4)

from fastapi import FastAPI
from starlette.testclient import TestClient

from app import cloud_sync, config, db, print_service as service, printing, routes_admin, security


@pytest.fixture(autouse=True)
def shop(tmp_path, monkeypatch):
    monkeypatch.setattr(config, 'DB_PATH', tmp_path / 'test.db')
    monkeypatch.setattr(config, 'UPLOAD_DIR', tmp_path)
    monkeypatch.setattr(config, 'INITIAL_ADMIN_PASSWORD', 'test-password')
    monkeypatch.setattr(config, 'FORCE_SECURE_COOKIE', False, raising=False)
    db.init_db(); service.initialize(); cloud_sync.initialize()
    security._rate_buckets.clear()
    db.upsert_printer('Konica', 'KONICA MINOLTA 367')
    monkeypatch.setattr(printing, 'print_pdf', Mock())
    d = fitz.open(); d.new_page(); d.save(tmp_path / 'doc.pdf'); d.close()
    return tmp_path


def job(**kw):
    f = dict(phone='9000000001', original_filename='x.pdf', pdf_filename='doc.pdf', file_type='pdf', pages=1,
             sheets=1, copies=1, color=0, doubleside=0, pages_per_sheet=1, paper_size='A4', cost=10, paid=0)
    f.update(kw)
    return db.create_job(**f)


def test_full_counter_timeline():
    i = job()
    t = service.job_times([i])[i]
    assert t['received'] and set(t) == {'received'}            # nothing else happened yet
    service.confirm_payment(i, True)
    service.submit(i, 'KONICA MINOLTA 367')
    service.set_status(i, 'ready')
    service.set_status(i, 'collected')
    t = service.job_times([i])[i]
    assert t['paid_by'] == 'staff' and t['printed_by'] == 'staff' and t['print_state'] == 'submitted'
    assert t['printer'] == 'KONICA MINOLTA 367'
    assert t['received'] <= t['paid'] <= t['printed'] <= t['ready'] <= t['collected']


def test_status_change_recorded_once_and_unknown_rejected():
    i = job(paid=1)
    service.set_status(i, 'ready')
    first = service.job_times([i])[i]['ready']
    service.set_status(i, 'ready')                               # no change: keeps the first time
    assert service.job_times([i])[i]['ready'] == first
    with pytest.raises(service.PrintBlocked):
        service.set_status(i, 'shipped')
    assert db.get_job(i)['status'] == 'ready'


def test_online_rewards_and_unpaid_jobs():
    a, b = job(), job()
    service.record_online_payment(a, 'CP-120', source='rewards')
    service.confirm_payment(b, True)
    service.confirm_payment(b, False)                            # staff took the payment back (not printed)
    times = service.job_times([a, b])
    assert times[a]['paid_by'] == 'rewards'
    assert 'paid' not in times[b] and 'paid_by' not in times[b]


def test_auto_print_and_online_order_time():
    i = job(paid=1)
    service.submit(i, 'KONICA MINOLTA 367', actor='auto', auto=True)
    with db.get_conn() as conn:
        conn.execute("INSERT INTO cloud_orders (cloud_order_id, order_code, created_at, ordered_at) VALUES (7, 'CP-107', ?, ?)",
                     (db.now(), '2026-12-06T08:00:00'))
        conn.execute("INSERT INTO cloud_imports (cloud_file_id, cloud_order_id, job_id, error, created_at) VALUES (70, 7, ?, NULL, ?)",
                     (i, db.now()))
    t = service.job_times([i])[i]
    assert t['printed_by'] == 'auto' and t['ordered_online'] == '2026-12-06T08:00:00'


def test_website_order_time_is_parsed_safely():
    assert cloud_sync._ordered_at({'created_at': '2026-12-06T14:03:10Z'}) == '2026-12-06T14:03:10'
    assert cloud_sync._ordered_at({'created_at': 'yesterday'}) is None
    assert cloud_sync._ordered_at({}) is None


def test_admin_api_returns_times_and_checks_status():
    app = FastAPI(); app.include_router(routes_admin.router)
    i = job(paid=1)
    with TestClient(app) as c:
        assert c.post('/api/admin/login', data={'username': 'admin', 'password': 'test-password'}).status_code == 200
        r = c.post(f'/api/admin/jobs/{i}/status', data={'status': 'ready'})
        assert r.status_code == 200, r.text
        assert c.post(f'/api/admin/jobs/{i}/status', data={'status': 'lost'}).status_code == 400
        assert c.post('/api/admin/jobs/99999/status', data={'status': 'ready'}).status_code == 404
        jobs = c.get('/api/admin/jobs').json()
        assert jobs[0]['times']['ready'] and jobs[0]['times']['received']
