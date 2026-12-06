"""One durable print gate shared by Android, web, auto-print and MCP."""
from pathlib import Path
from uuid import uuid4
from . import db, config, nup, printing

class PrintBlocked(ValueError):
    pass

SCHEMA = '''
CREATE TABLE IF NOT EXISTS print_dispatches (
 job_id INTEGER PRIMARY KEY, printer TEXT NOT NULL, actor TEXT NOT NULL,
 state TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS payment_audit (
 id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL, paid INTEGER NOT NULL,
 actor TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS job_events (
 id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL, event TEXT NOT NULL,
 actor TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_job_events_job ON job_events(job_id);
'''

JOB_STATUSES = ('queued', 'printing', 'ready', 'collected')

def initialize():
    with db.get_conn() as conn:
        conn.executescript(SCHEMA)

def set_status(job_id: int, status: str, actor: str = 'staff'):
    """Staff moved a job to another status: save it and note the time (shown as Ready / Collected times)."""
    if status not in JOB_STATUSES:
        raise PrintBlocked('Unknown status.')
    with db.get_conn() as conn:
        conn.execute('BEGIN IMMEDIATE')
        job = conn.execute('SELECT status FROM jobs WHERE id=?', (job_id,)).fetchone()
        if not job:
            raise PrintBlocked('Job not found')
        if job['status'] != status:
            conn.execute('UPDATE jobs SET status=?, updated_at=? WHERE id=?', (status, db.now(), job_id))
            conn.execute('INSERT INTO job_events(job_id,event,actor,created_at) VALUES(?,?,?,?)',
                         (job_id, status, actor, db.now()))
    return db.get_job(job_id)


def _paid_by(actor: str) -> str:
    if actor.startswith('online:rewards'):
        return 'rewards'
    if actor.startswith('online:'):
        return 'online'
    return 'staff'


def job_times(job_ids) -> dict:
    """When each job was received, paid, sent to the printer, made ready and collected (UTC, as stored).
    Built from records T Print already keeps (jobs, payment_audit, print_dispatches) plus job_events."""
    ids = [int(i) for i in job_ids]
    if not ids:
        return {}
    marks = ','.join('?' * len(ids))
    out = {}
    with db.get_conn() as conn:
        for j in conn.execute(f'SELECT id, created_at, paid FROM jobs WHERE id IN ({marks})', ids):
            out[j['id']] = {'received': j['created_at'], 'paid_flag': j['paid']}
        for p in conn.execute(f'SELECT job_id, paid, actor, created_at FROM payment_audit WHERE job_id IN ({marks}) ORDER BY id', ids):
            t = out.get(p['job_id'])
            if t is None:
                continue
            if p['paid']:
                t['paid'], t['paid_by'] = p['created_at'], _paid_by(p['actor'])
            else:
                t.pop('paid', None); t.pop('paid_by', None)
        for d in conn.execute(f'SELECT * FROM print_dispatches WHERE job_id IN ({marks})', ids):
            t = out.get(d['job_id'])
            if t is not None:
                t['printed'], t['printer'] = d['created_at'], d['printer']
                t['printed_by'] = {'auto': 'auto', 'claude_mcp': 'assistant'}.get(d['actor'], 'staff')
                t['print_state'] = d['state']        # dispatching | submitted | uncertain
        for e in conn.execute(f'SELECT job_id, event, created_at FROM job_events WHERE job_id IN ({marks}) ORDER BY id', ids):
            t = out.get(e['job_id'])
            if t is not None and e['event'] in ('ready', 'collected'):
                t[e['event']] = e['created_at']
        try:   # online orders: when the customer sent it on print.tfix.in
            for o in conn.execute(f'''SELECT i.job_id, o.ordered_at FROM cloud_imports i
                                       JOIN cloud_orders o ON o.cloud_order_id = i.cloud_order_id
                                       WHERE i.job_id IN ({marks})''', ids):
                if o['ordered_at'] and o['job_id'] in out:
                    out[o['job_id']]['ordered_online'] = o['ordered_at']
        except Exception:
            pass   # online orders not set up on this PC
    for t in out.values():
        if not t.pop('paid_flag'):
            t.pop('paid', None); t.pop('paid_by', None)
    return out


def with_times(jobs: list) -> list:
    times = job_times([j['id'] for j in jobs])
    return [{**j, 'times': times.get(j['id'], {})} for j in jobs]


def confirm_payment(job_id: int, paid: bool):
    with db.get_conn() as conn:
        conn.execute('BEGIN IMMEDIATE')
        job = conn.execute('SELECT * FROM jobs WHERE id=?', (job_id,)).fetchone()
        if not job:
            raise PrintBlocked('Job not found')
        if not paid and conn.execute('SELECT 1 FROM print_dispatches WHERE job_id=?', (job_id,)).fetchone():
            raise PrintBlocked('Cannot revoke payment after dispatch; reconcile manually.')
        conn.execute('UPDATE jobs SET paid=?, updated_at=? WHERE id=?', (int(paid), db.now(), job_id))
        conn.execute('INSERT INTO payment_audit(job_id,paid,actor,created_at) VALUES(?,?,?,?)',
                     (job_id, int(paid), 'staff_manual', db.now()))
    return db.get_job(job_id)

def record_online_payment(job_id: int, ref: str, source: str = 'razorpay'):
    """The website verified this order's payment — online (Razorpay webhook / server-side check) or
    with the customer's CLUTCH Rewards (source='rewards'): mark the job paid, audited with its source.
    Idempotent; never un-pays a job."""
    with db.get_conn() as conn:
        conn.execute('BEGIN IMMEDIATE')
        job = conn.execute('SELECT * FROM jobs WHERE id=?', (job_id,)).fetchone()
        if not job:
            raise PrintBlocked('Job not found')
        if job['paid'] == 1:
            return db.get_job(job_id)
        conn.execute('UPDATE jobs SET paid=1, updated_at=? WHERE id=?', (db.now(), job_id))
        conn.execute('INSERT INTO payment_audit(job_id,paid,actor,created_at) VALUES(?,?,?,?)',
                     (job_id, 1, ('online:' + source + ':' + str(ref or ''))[:80], db.now()))
    return db.get_job(job_id)

def submit(job_id: int, printer_name: str, actor: str = 'staff', auto: bool = False):
    # Commit claim BEFORE talking to Windows. Never automatically retry an ambiguous failure.
    with db.get_conn() as conn:
        conn.execute('BEGIN IMMEDIATE')
        row = conn.execute('SELECT * FROM jobs WHERE id=?', (job_id,)).fetchone()
        if not row:
            raise PrintBlocked('Job not found')
        job = dict(row)
        if job['paid'] != 1:
            raise PrintBlocked('Payment must be confirmed by staff before printing.')
        if job['status'] != 'queued':
            raise PrintBlocked('Only queued jobs can print; check existing print history.')
        if conn.execute('SELECT 1 FROM print_dispatches WHERE job_id=?', (job_id,)).fetchone():
            raise PrintBlocked('Already dispatched or outcome uncertain. Inspect the Windows queue; do not retry.')
        printer = conn.execute('SELECT * FROM printers WHERE windows_printer_name=? AND enabled=1', (printer_name,)).fetchone()
        if not printer:
            raise PrintBlocked('Printer is not registered and enabled.')
        path = (config.UPLOAD_DIR / job['pdf_filename']).resolve()
        if not path.is_relative_to(config.UPLOAD_DIR.resolve()) or not path.is_file() or job['files_deleted']:
            raise PrintBlocked('Print file unavailable.')
        conn.execute('INSERT INTO print_dispatches VALUES(?,?,?,?,?,?)',
                     (job_id, printer_name, actor, 'dispatching', db.now(), db.now()))
        conn.execute("UPDATE jobs SET status='printing', auto_printed=?, updated_at=? WHERE id=?", (int(auto), db.now(), job_id))
    print_path, orientation = str(path), job.get('orientation', 'portrait')
    duplex_edge, pages_range = job.get('duplex_edge', 'long'), job.get('pages_range', '')
    pps = int(job.get('pages_per_sheet') or 1)
    nup_path = None
    if pps > 1:
        # SumatraPDF cannot print N pages per sheet: lay the chosen pages out on sheets first and print
        # that file as an ordinary job (range already applied, sheet already the right way up).
        nup_path = path.with_name(f'.nup-{job_id}-{uuid4().hex}.pdf')
        try:
            layout = nup.make_nup(str(path), str(nup_path), pps, job.get('paper_size', 'A4'), pages_range)
        except Exception as exc:
            nup_path.unlink(missing_ok=True)
            # Nothing reached Windows: release the claim so staff can print it another way.
            with db.get_conn() as conn:
                conn.execute('DELETE FROM print_dispatches WHERE job_id=?', (job_id,))
                conn.execute("UPDATE jobs SET status='queued', auto_printed=?, updated_at=? WHERE id=?",
                             (job['auto_printed'], db.now(), job_id))
            raise PrintBlocked(f'Could not put {pps} pages on each sheet ({exc}). Nothing was printed.') from exc
        print_path, orientation, pages_range = str(nup_path), 'portrait', ''
        if layout['turned']:
            # pages are turned a quarter turn on the sheet: swap the flip edge so the back reads the right way up
            duplex_edge = 'short' if duplex_edge != 'short' else 'long'
    try:
        printing.print_pdf(print_path, printer_name, bool(job['doubleside']), job['copies'],
            orientation=orientation, duplex_edge=duplex_edge,
            pages_range=pages_range, scale_mode=job.get('scale_mode','fit'))
    except Exception as exc:
        with db.get_conn() as conn:
            conn.execute("UPDATE print_dispatches SET state='uncertain', updated_at=? WHERE job_id=?", (db.now(), job_id))
        raise PrintBlocked('Print outcome uncertain. Check Windows queue and physical output before staff recovery.') from exc
    finally:
        if nup_path is not None:
            nup_path.unlink(missing_ok=True)   # SumatraPDF has spooled it by the time it exits
    with db.get_conn() as conn:
        conn.execute("UPDATE print_dispatches SET state='submitted', updated_at=? WHERE job_id=?", (db.now(), job_id))
    return db.get_job(job_id)
