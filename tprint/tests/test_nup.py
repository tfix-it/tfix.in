"""Pages per sheet: the printed file must carry the customer's choice (SumatraPDF cannot do N-up)."""
import os, sys, types, math
from unittest.mock import Mock
import fitz
import pytest
sys.modules.setdefault('win32print', types.ModuleType('win32print'))
os.environ['TPRINT_MCP_TOKEN'] = 'test-only-token-' * 4
from app import config, db, nup, print_service as service, printing

A4, A3 = nup.PAPER['A4'], nup.PAPER['A3']


def make_pdf(path, n, size=(595.28, 841.89)):
    d = fitz.open()
    for i in range(n):
        p = d.new_page(width=size[0], height=size[1])
        p.insert_text((60, 120), f"P{i + 1}", fontsize=48)
    d.save(str(path)); d.close()
    return str(path)


def labels_in_reading_order(page, turned):
    """Independent check: where each 'Pn' label is, seen the way a person reads the sheet
    (turned anticlockwise when the pages were turned), sorted top-to-bottom, left-to-right."""
    W = page.rect.width
    spots = []
    for b in page.get_text("dict")["blocks"]:
        for line in b.get("lines", []):
            txt = "".join(s["text"] for s in line["spans"]).strip()
            if not txt.startswith("P"):
                continue
            dx, dy = line["dir"]
            # upright for the reader: plain text runs right; turned pages run down the sheet
            assert (round(dx), round(dy)) == ((0, 1) if turned else (1, 0)), (txt, line["dir"])
            x0, y0, x1, y1 = line["bbox"]
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            rx, ry = (cy, W - cx) if turned else (cx, cy)   # sheet turned anticlockwise
            spots.append((round(ry), round(rx), int(txt[1:])))
    return [n for _, _, n in sorted(spots)]


@pytest.mark.parametrize("pps", [2, 4, 6, 8, 9, 12, 16])
def test_layout_order_and_size(tmp_path, pps):
    src = make_pdf(tmp_path / "in.pdf", 20)
    info = nup.make_nup(src, str(tmp_path / "out.pdf"), pps, "A4")
    with fitz.open(tmp_path / "out.pdf") as out:
        assert out.page_count == math.ceil(20 / pps) == info["sheets_sides"]
        seen = []
        for i, page in enumerate(out):
            assert (page.rect.width, page.rect.height) == pytest.approx(A4, abs=0.01)
            got = labels_in_reading_order(page, info["turned"])
            assert got == list(range(i * pps + 1, min(20, (i + 1) * pps) + 1)), (pps, i, got)
            seen += got
            assert not page.get_images()            # vectors placed, nothing rasterised
        assert seen == list(range(1, 21))
    # portrait pages: 2, 6 and 8 per sheet read best turned (like a landscape sheet), 4/9/12/16 upright
    assert info["turned"] == (pps in (2, 6, 8))


def test_range_is_applied_before_layout(tmp_path):
    src = make_pdf(tmp_path / "in.pdf", 10)
    info = nup.make_nup(src, str(tmp_path / "out.pdf"), 2, "A4", "3-5,9")
    assert info["pages"] == 4
    with fitz.open(tmp_path / "out.pdf") as out:
        assert [labels_in_reading_order(p, True) for p in out] == [[3, 4], [5, 9]]


def test_a3_and_landscape_pages(tmp_path):
    src = make_pdf(tmp_path / "in.pdf", 5, size=(841.89, 595.28))     # landscape A4 pages
    info = nup.make_nup(src, str(tmp_path / "out.pdf"), 2, "A3")
    assert info["turned"] is False                                     # landscape pages fit 2-up cells upright
    with fitz.open(tmp_path / "out.pdf") as out:
        assert out.page_count == 3
        assert (out[0].rect.width, out[0].rect.height) == pytest.approx(A3, abs=0.01)   # PDF stores float32
        assert labels_in_reading_order(out[0], False) == [1, 2]
        assert labels_in_reading_order(out[2], False) == [5]


def test_bad_options_rejected(tmp_path):
    src = make_pdf(tmp_path / "in.pdf", 2)
    with pytest.raises(ValueError):
        nup.make_nup(src, str(tmp_path / "o.pdf"), 3, "A4")
    with pytest.raises(ValueError):
        nup.make_nup(src, str(tmp_path / "o.pdf"), 2, "Letter")


# ---------- through the one print path (website orders, counter uploads, auto-print, dashboard) ----------

@pytest.fixture
def shop(tmp_path, monkeypatch):
    monkeypatch.setattr(config, 'DB_PATH', tmp_path / 'test.db')
    monkeypatch.setattr(config, 'UPLOAD_DIR', tmp_path)
    monkeypatch.setattr(config, 'INITIAL_ADMIN_PASSWORD', 'test-password')
    db.init_db(); service.initialize()
    db.upsert_printer('Test', 'Test')
    seen = {}

    def fake_print(path, printer, duplex, copies, **kw):
        with fitz.open(path) as d:          # the file SumatraPDF would get, inspected while it exists
            seen.update(path=path, sheets=d.page_count, duplex=duplex, copies=copies, **kw)
    monkeypatch.setattr(printing, 'print_pdf', Mock(side_effect=fake_print))
    return tmp_path, seen


def job(pdf, **kw):
    f = dict(phone='000', original_filename='x.pdf', pdf_filename=pdf, file_type='pdf', pages=8, sheets=2,
             copies=1, color=0, doubleside=0, pages_per_sheet=1, paper_size='A4', cost=10, paid=1)
    f.update(kw)
    return db.create_job(**f)


def test_print_uses_nup_file(shop):
    tmp, seen = shop
    make_pdf(tmp / 'doc.pdf', 8)
    service.submit(job('doc.pdf', pages=6, pages_range='1-6', pages_per_sheet=4, copies=2), 'Test')
    assert printing.print_pdf.call_count == 1
    assert os.path.basename(seen['path']).startswith('.nup-') and seen['sheets'] == 2
    assert seen['pages_range'] == '' and seen['orientation'] == 'portrait' and seen['copies'] == 2
    assert not os.path.exists(seen['path'])                 # temporary file removed after printing
    assert (tmp / 'doc.pdf').exists()                        # the customer's file is untouched


def test_turned_layout_swaps_duplex_edge(shop):
    tmp, seen = shop
    make_pdf(tmp / 'doc.pdf', 8)
    service.submit(job('doc.pdf', pages_per_sheet=2, doubleside=1, duplex_edge='long'), 'Test')
    assert seen['duplex'] is True and seen['duplex_edge'] == 'short' and seen['sheets'] == 4


def test_one_per_sheet_unchanged(shop):
    tmp, seen = shop
    make_pdf(tmp / 'doc.pdf', 3)
    service.submit(job('doc.pdf', pages=3, pages_range='2-3', orientation='landscape', doubleside=1), 'Test')
    assert seen['path'] == str((tmp / 'doc.pdf').resolve())
    assert seen['pages_range'] == '2-3' and seen['orientation'] == 'landscape' and seen['duplex_edge'] == 'long'


def test_layout_failure_prints_nothing_and_releases_job(shop):
    tmp, seen = shop
    (tmp / 'bad.pdf').write_bytes(b'%PDF-1.4 not really')
    i = job('bad.pdf', pages_per_sheet=4)
    with pytest.raises(service.PrintBlocked, match='Nothing was printed'):
        service.submit(i, 'Test')
    printing.print_pdf.assert_not_called()
    assert db.get_job(i)['status'] == 'queued'
    assert not list(tmp.glob('.nup-*'))
    make_pdf(tmp / 'bad.pdf', 4)                             # staff fix the file: it can print now
    service.submit(i, 'Test')
    assert printing.print_pdf.call_count == 1


def test_every_allowed_choice_has_a_layout_and_matches_the_website():
    """The counter, the website feed and print.tfix.in all offer the same choices, and each one can be laid out."""
    import re
    from pathlib import Path
    from app import cloud_sync, routes_customer
    allowed = {1} | set(nup.GRID)
    assert cloud_sync.ALLOWED_PAGES_PER_SHEET == routes_customer.ALLOWED_PAGES_PER_SHEET == allowed
    site = Path(__file__).resolve().parents[2] / 'print'
    php = re.search(r'const ALLOWED_PPS = \[([\d, ]+)\];', (site / 'api' / 'lib.php').read_text()).group(1)
    assert {int(n) for n in php.split(',')} == allowed
    js = (site / 'assets' / 'app.js').read_text()
    grid = re.search(r'const NUP_GRID = \{([^}]*)\};', js).group(1)
    assert {int(k): (int(c), int(r)) for k, c, r in re.findall(r'(\d+): \[(\d+), (\d+)\]', grid)} == nup.GRID
    menu = re.search(r'\.\.\.\[([\d, ]+)\]\.map\(n => el\("option"', js).group(1)
    assert {int(n) for n in menu.split(',')} <= allowed
    bulk = re.search(r'<select id="bulk-pps"[^>]*>(.*?)</select>', (site / 'index.html').read_text(), re.S).group(1)
    assert {int(n) for n in re.findall(r'value="(\d+)"', bulk)} == {int(n) for n in menu.split(',')}
