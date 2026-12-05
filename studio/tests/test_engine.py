"""Document Studio engine — independent verification.

Fixtures are generated with MuPDF (PyMuPDF), the engine under test is pdf-lib (run in Node through
run_op.js), and every output is checked again with MuPDF: page order by the text on each page, physical
size in millimetres, rotation, bookmarks, form fields, hidden metadata in the raw bytes, and that the file
opens without repair. A different engine checking the result is the point: pdf-lib can't vouch for itself."""
import json
import shutil
import subprocess
from pathlib import Path

import fitz  # PyMuPDF (MuPDF) — used only for tests, never shipped
import pytest

HERE = Path(__file__).resolve().parent
RUN = HERE / 'run_op.js'
MM = 72 / 25.4
pytestmark = pytest.mark.skipif(shutil.which('node') is None, reason='needs node')


# ---------------------------------------------------------------- fixtures
def make_pdf(path, pages, size=fitz.paper_rect('a4'), label='P', toc=False, form=False, link=False, meta=None, xmp=None, sizes=None):
    d = fitz.open()
    for i in range(pages):
        r = sizes[i % len(sizes)] if sizes else size
        p = d.new_page(width=r.width, height=r.height)
        p.insert_text((72, 100), f'{label}{i + 1}', fontsize=24)
    if toc:
        d.set_toc([[1, f'Chapter {i + 1}', i + 1] for i in range(pages)])
    if link and pages > 1:
        d[0].insert_link({'kind': fitz.LINK_GOTO, 'from': fitz.Rect(72, 120, 200, 140), 'page': pages - 1})
    if form:
        w = fitz.Widget()
        w.field_name, w.field_type, w.rect, w.field_value = 'name', fitz.PDF_WIDGET_TYPE_TEXT, fitz.Rect(72, 200, 300, 230), 'Anu'
        d[0].add_widget(w)
    if meta:
        d.set_metadata(meta)
    if xmp:
        d.set_xml_metadata(xmp)
    d.save(path)
    return path


def run(tool, params, out, *inputs, tier='free'):
    out.mkdir(parents=True, exist_ok=True)
    subprocess.run(['node', str(RUN), tool, json.dumps(params), str(out), *map(str, inputs)], check=True,
                   env={'PATH': '/usr/bin:/usr/local/bin:/opt/node22/bin', 'TIER': tier}, timeout=300)
    return json.loads((out / 'result.json').read_text())


def labels(path):
    d = fitz.open(path)
    assert not d.is_repaired, 'output needed repair to open'
    return [p.get_text().strip() for p in d]


def mm(rect):
    return round(rect.width / MM), round(rect.height / MM)


@pytest.fixture
def a(tmp_path):
    return make_pdf(tmp_path / 'a.pdf', 5, label='A', toc=True, link=True)


@pytest.fixture
def b(tmp_path):
    return make_pdf(tmp_path / 'b.pdf', 3, label='B')


# ---------------------------------------------------------------- organise
def test_merge_keeps_order_and_page_sizes_and_warns_about_bookmarks(tmp_path, a):
    mixed = make_pdf(tmp_path / 'm.pdf', 3, label='M', sizes=[fitz.paper_rect('a3-l'), fitz.paper_rect('letter'), fitz.paper_rect('a5')])
    r = run('pdf.merge', {}, tmp_path / 'o', a, mixed)
    assert r['ok'] and r['report']['pages'] == 8
    out = tmp_path / 'o' / r['files'][0]
    assert labels(out) == ['A1', 'A2', 'A3', 'A4', 'A5', 'M1', 'M2', 'M3']
    d = fitz.open(out)
    assert [mm(p.rect) for p in d][5:] == [(420, 297), (216, 279), (148, 210)]   # physical sizes unchanged
    assert 'bookmarks_dropped' in [w['code'] for w in r['warnings']]


def test_interleave_fronts_and_reversed_backs(tmp_path):
    fronts = make_pdf(tmp_path / 'f.pdf', 3, label='F')
    backs = make_pdf(tmp_path / 'k.pdf', 3, label='K')          # scanned in reverse order
    r = run('pdf.interleave', {'reverseSecond': True}, tmp_path / 'o', fronts, backs)
    assert labels(tmp_path / 'o' / r['files'][0]) == ['F1', 'K3', 'F2', 'K2', 'F3', 'K1']


def test_split_every_groups_and_odd_even(tmp_path, a):
    r = run('pdf.split', {'mode': 'every', 'every': 2}, tmp_path / 'e', a)
    assert [labels(tmp_path / 'e' / f) for f in r['files']] == [['A1', 'A2'], ['A3', 'A4'], ['A5']]
    assert r['files'] == ['a-part-01.pdf', 'a-part-02.pdf', 'a-part-03.pdf']
    r = run('pdf.split', {'mode': 'groups', 'groups': '1-2; 4 | 5-3'}, tmp_path / 'g', a)
    assert [labels(tmp_path / 'g' / f) for f in r['files']] == [['A1', 'A2'], ['A4'], ['A5', 'A4', 'A3']]
    r = run('pdf.split', {'mode': 'oddeven'}, tmp_path / 'oe', a)
    assert [labels(tmp_path / 'oe' / f) for f in r['files']] == [['A1', 'A3', 'A5'], ['A2', 'A4']]


def test_extract_delete_reorder_reverse_duplicate(tmp_path, a):
    r = run('pdf.extract', {'pages': '4,1-2,last'}, tmp_path / 'x', a)
    assert labels(tmp_path / 'x' / r['files'][0]) == ['A4', 'A1', 'A2', 'A5']
    r = run('pdf.delete', {'pages': 'even'}, tmp_path / 'd', a)
    assert labels(tmp_path / 'd' / r['files'][0]) == ['A1', 'A3', 'A5']
    r = run('pdf.reorder', {'order': '5,1-4'}, tmp_path / 'r', a)
    assert labels(tmp_path / 'r' / r['files'][0]) == ['A5', 'A1', 'A2', 'A3', 'A4']
    r = run('pdf.reverse', {}, tmp_path / 'v', a)
    assert labels(tmp_path / 'v' / r['files'][0]) == ['A5', 'A4', 'A3', 'A2', 'A1']
    r = run('pdf.duplicate', {'pages': '2', 'copies': 2}, tmp_path / 'u', a)
    assert labels(tmp_path / 'u' / r['files'][0]) == ['A1', 'A2', 'A2', 'A2', 'A3', 'A4', 'A5']


def test_reorder_must_list_every_page_once_and_delete_cannot_empty(tmp_path, a):
    r = run('pdf.reorder', {'order': '1,2,2,3,4'}, tmp_path / 'r', a)
    assert (r['ok'], r['code']) == (False, 'BAD_RANGE')
    r = run('pdf.delete', {'pages': 'all'}, tmp_path / 'd', a)
    assert (r['ok'], r['code']) == (False, 'BAD_RANGE')
    r = run('pdf.extract', {'pages': '0-2'}, tmp_path / 'x', a)
    assert (r['ok'], r['code']) == (False, 'BAD_RANGE')


# ---------------------------------------------------------------- in-place edits keep document structure
def test_rotate_in_place_keeps_bookmarks_links_and_forms(tmp_path):
    src = make_pdf(tmp_path / 's.pdf', 3, toc=True, link=True, form=True)
    r = run('pdf.rotate', {'pages': '1,3', 'angle': 90}, tmp_path / 'o', src)
    assert r['ok'] and not r['warnings']
    d = fitz.open(tmp_path / 'o' / r['files'][0])
    assert [p.rotation for p in d] == [90, 0, 90]
    assert d.get_toc() == fitz.open(src).get_toc()
    assert len(d[0].get_links()) == 1 and [w.field_name for w in d[0].widgets()] == ['name']


def test_insert_blank_pages_match_the_neighbour_size(tmp_path):
    src = make_pdf(tmp_path / 's.pdf', 2, sizes=[fitz.paper_rect('a5'), fitz.paper_rect('a4')])
    r = run('pdf.insert_blank', {'after': 1, 'count': 2}, tmp_path / 'o', src)
    d = fitz.open(tmp_path / 'o' / r['files'][0])
    assert labels(tmp_path / 'o' / r['files'][0]) == ['P1', '', '', 'P2']
    assert mm(d[1].rect) == (148, 210)
    r = run('pdf.insert_blank', {'after': 0, 'count': 1, 'size': 'A3'}, tmp_path / 'o2', src)
    assert mm(fitz.open(tmp_path / 'o2' / r['files'][0])[0].rect) == (297, 420)
    turned = tmp_path / 't.pdf'                           # a landscape-displayed (rotated) neighbour
    d = fitz.open(src)
    d[0].set_rotation(90)
    d.save(turned)
    r = run('pdf.insert_blank', {'after': 1, 'count': 1}, tmp_path / 'o3', turned)
    out = fitz.open(tmp_path / 'o3' / r['files'][0])
    assert out[1].rotation == 90 and mm(out[1].rect) == mm(out[0].rect)   # looks the same as the page before it


@pytest.mark.parametrize('rotation', [0, 90, 180, 270])
def test_page_numbers_sit_bottom_centre_as_the_reader_sees_the_page(tmp_path, rotation):
    src = tmp_path / 's.pdf'
    d = fitz.open()
    for i in range(3):
        p = d.new_page(width=fitz.paper_rect('a4').width, height=fitz.paper_rect('a4').height)
        p.set_rotation(rotation)
    d.save(src)
    r = run('pdf.page_numbers', {'format': '{n} / {total}', 'position': 'bottom-center', 'skipFirst': True}, tmp_path / 'o', src)
    assert r['report']['numbered'] == 2
    out = fitz.open(tmp_path / 'o' / r['files'][0])
    assert out[0].get_text().strip() == ''
    for i, want in [(1, '1 / 2'), (2, '2 / 2')]:
        page = out[i]
        assert page.get_text().strip() == want
        x0, y0, x1, y1 = fitz.Rect(page.get_text('blocks')[0][:4]) * page.rotation_matrix   # as displayed
        disp = page.rect                                                                   # displayed size
        assert abs((x0 + x1) / 2 - disp.width / 2) < 3          # horizontally centred
        assert disp.height - max(y0, y1) < 15 * MM               # near the bottom edge


def test_watermark_and_its_limits(tmp_path, b):
    r = run('pdf.watermark_text', {'text': 'DRAFT', 'opacity': 0.2}, tmp_path / 'o', b)
    assert r['ok'] and [w['code'] for w in r['warnings']] == ['watermark_removable']
    assert all('DRAFT' in t for t in labels(tmp_path / 'o' / r['files'][0]))
    r = run('pdf.watermark_text', {'text': 'കരട്'}, tmp_path / 'm', b)
    assert (r['ok'], r['code']) == (False, 'BAD_INPUT')        # Malayalam needs an embedded font: refused, not garbled


@pytest.mark.parametrize('tool,params', [('pdf.watermark_text', {'text': 'COPY', 'opacity': 0.3}), ('pdf.page_numbers', {})])
def test_stamping_pages_that_share_resources_adds_one_font_not_one_per_page(tmp_path, tool, params):
    src = tmp_path / 's.pdf'
    d = fitz.open()
    for i in range(300):
        d.new_page().insert_text((72, 100), 'same', fontsize=12)
    d.save(src, garbage=3, deflate=True)                      # deduplicates: all pages share one /Resources
    r = run(tool, params, tmp_path / 'o', src)
    out = fitz.open(tmp_path / 'o' / r['files'][0])
    assert all(len(p.get_text().strip()) > len('same') for p in out)        # every page got its stamp
    fonts = {f[3] for p in out for f in p.get_fonts()}
    assert len(fonts) <= 3, fonts                             # Helvetica + our one font (not 300 copies)
    grow = (tmp_path / 'o' / r['files'][0]).stat().st_size - src.stat().st_size
    assert grow < 300 * 400, grow                             # a few hundred bytes per page at most
    if tool == 'pdf.watermark_text':
        gs = [out.xref_object(x) for x in range(1, out.xref_length()) if '/ExtGState' in out.xref_object(x) and '/ca' in out.xref_object(x)]
        assert len(gs) == 1 and '/ca .3' in gs[0]               # one shared transparency setting


# ---------------------------------------------------------------- privacy
def test_metadata_removal_leaves_no_trace_in_the_bytes(tmp_path):
    xmp = ('<?xpacket begin=""?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
           '<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>SECRET-XMP-ABC</dc:creator></rdf:Description>'
           '</rdf:RDF></x:xmpmeta><?xpacket end="w"?>')
    src = make_pdf(tmp_path / 's.pdf', 2, meta={'author': 'SECRET-AUTHOR-XYZ', 'title': 'Private title'}, xmp=xmp)
    assert b'SECRET-AUTHOR-XYZ' in src.read_bytes() or 'SECRET-AUTHOR-XYZ' in fitz.open(src).metadata['author']
    r = run('pdf.metadata_strip', {}, tmp_path / 'o', src)
    out = tmp_path / 'o' / r['files'][0]
    raw = out.read_bytes()
    d = fitz.open(out)
    for secret in (b'SECRET-AUTHOR-XYZ', b'SECRET-XMP-ABC', b'Private title'):
        assert secret not in raw
    for x in range(1, d.xref_length()):                  # also inside compressed objects
        try:
            obj = d.xref_object(x, compressed=True)
        except RuntimeError:                              # a free (deleted) slot in the xref
            continue
        if d.xref_is_stream(x):
            assert b'SECRET' not in (d.xref_stream(x) or b'')
        assert 'SECRET' not in obj and 'Private title' not in obj and 'Producer' not in obj
    assert d.metadata['author'] == '' and d.get_xml_metadata() == ''
    assert labels(out) == ['P1', 'P2'] and 'Author' in r['report']['removed']


def test_lossless_optimise_never_grows_the_file_or_changes_pages(tmp_path, a):
    r = run('pdf.optimise_lossless', {}, tmp_path / 'o', a)
    out = tmp_path / 'o' / r['files'][0]
    assert out.stat().st_size <= a.stat().st_size and labels(out) == labels(a)
    assert r['report']['after'] <= r['report']['before']


def test_inspect_reports_structure(tmp_path):
    src = make_pdf(tmp_path / 's.pdf', 2, toc=True, form=True, sizes=[fitz.paper_rect('a4'), fitz.paper_rect('letter')])
    r = run('pdf.inspect', {}, tmp_path / 'o', src)
    rep = r['report']
    assert rep['pages'] == 2 and rep['mixedSizes'] and rep['hasBookmarks'] and rep['hasForm'] and r['files'] == []
    assert rep['pageSizes'][0]['wMm'] == 209.9 and rep['pageSizes'][1]['wMm'] == 215.9   # MuPDF's A4 is 595 pt wide


# ---------------------------------------------------------------- unsafe or unsupported input
def test_encrypted_damaged_and_oversized_inputs_are_refused_safely(tmp_path):
    enc = tmp_path / 'enc.pdf'
    d = fitz.open()
    d.new_page()
    d.save(enc, encryption=fitz.PDF_ENCRYPT_AES_256, owner_pw='owner-pass', user_pw='user-pass')
    assert run('pdf.rotate', {'pages': 'all', 'angle': 90}, tmp_path / 'e', enc)['code'] == 'ENCRYPTED'
    bad = tmp_path / 'bad.pdf'
    bad.write_bytes(make_pdf(tmp_path / 'ok.pdf', 2).read_bytes()[:300])
    assert run('pdf.reverse', {}, tmp_path / 'b', bad)['code'] == 'BAD_PDF'
    notpdf = tmp_path / 'x.pdf'
    notpdf.write_bytes(b'<html>not a pdf</html>')
    assert run('pdf.reverse', {}, tmp_path / 'n', notpdf)['code'] == 'BAD_PDF'
    header_only = tmp_path / 'h.pdf'                     # a PDF header and nothing usable after it
    header_only.write_bytes(b'%PDF-1.7\nnot really')
    assert run('pdf.extract', {'pages': '1'}, tmp_path / 'h', header_only)['code'] == 'BAD_PDF'
    big = make_pdf(tmp_path / 'big.pdf', 501)
    assert run('pdf.reverse', {}, tmp_path / 'g', big)['code'] == 'TOO_MANY_PAGES'          # free tier: 500 pages
    assert run('pdf.reverse', {}, tmp_path / 'g2', big, tier='pro')['ok'] is True           # pro tier: 5,000
    assert run('pdf.merge', {}, tmp_path / 'one', big)['code'] == 'BAD_INPUT'                # merge needs 2+ files
    assert run('pdf.nope', {}, tmp_path / 'u', big)['code'] == 'UNKNOWN_TOOL'


def test_every_tool_in_the_registry_is_backed_by_the_engine():
    reg = json.loads((HERE.parent / 'registry' / 'CAPABILITY-MATRIX.json').read_text(encoding='utf-8'))
    out = subprocess.run(['node', '-e', "require('./engine/core.js');require('./engine/ranges.js');require('./engine/pdf-master.js');"
                          "console.log(JSON.stringify(globalThis.CPEngine.list()))"], cwd=HERE.parent, capture_output=True, text=True, check=True)
    engine = set(json.loads(out.stdout))
    released = {t['id'] for t in reg['tools'] if t['status'] == 'PASS'}
    assert released and released <= engine                       # nothing is shown that the engine can't run
    for t in reg['tools']:
        assert t['status'] in {'PASS', 'FAIL', 'BLOCKED', 'UNVERIFIED', 'DEFERRED'}
        assert t['studio'] in {s['id'] for s in reg['studios']}
        if t['status'] == 'PASS':
            assert t['evidence'] and t['name']['en'] and t['name']['ml'] and t['purpose']['en'] and t['purpose']['ml'] and t['inputs'] and 'membership' in t
            for prm in t['params']:
                assert prm['label']['en'] and prm['label']['ml'], (t['id'], prm['name'])


def test_tool_specifications_are_generated_from_the_current_registry():
    import subprocess as sp, sys
    assert sp.run([sys.executable, str(HERE.parent / 'tools' / 'gen_specs.py'), '--check']).returncode == 0, \
        'run: python studio/tools/gen_specs.py'
