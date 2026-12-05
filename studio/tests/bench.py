"""Engine benchmark: time and peak memory per operation on generated documents.

Runs in Node on the build machine (not a phone). Writes studio/docs/benchmark-results.json, which
BENCHMARK-REPORT.md summarises. Usage: python studio/tests/bench.py"""
import json
import os
import platform
import subprocess
import sys
import tempfile
from pathlib import Path

import fitz

HERE = Path(__file__).resolve().parent
RUN = HERE / 'run_op.js'
OUT = HERE.parent / 'docs' / 'benchmark-results.json'


def text_pdf(path, pages):
    d = fitz.open()
    for i in range(pages):
        p = d.new_page()
        p.insert_text((72, 100), f'Page {i + 1}', fontsize=24)
        p.insert_textbox(fitz.Rect(72, 130, 520, 760), ('Lorem ipsum dolor sit amet, consectetur adipiscing elit. ' * 30), fontsize=10)
    d.save(path, garbage=3, deflate=True)
    return path


def image_pdf(path, pages):
    """Scan-like pages: a full-page noisy image each (incompressible, like a phone photo)."""
    d = fitz.open()
    for i in range(pages):
        pix = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 1240, 1754), False)
        pix.set_rect(pix.irect, (240, 240, 240))
        raw = bytearray(os.urandom(1240 * 1754 * 3 // 8))
        small = fitz.Pixmap(fitz.csRGB, 620, 877 // 2, bytes(raw[:620 * (877 // 2) * 3]), False)
        p = d.new_page()
        p.insert_image(p.rect, pixmap=small)
    d.save(path)
    return path


def run(tool, params, inputs, tmp):
    out = Path(tempfile.mkdtemp(dir=tmp))
    subprocess.run(['node', '--max-old-space-size=4096', str(RUN), tool, json.dumps(params), str(out), *map(str, inputs)],
                   check=True, env={'PATH': os.environ['PATH'], 'TIER': 'pro'}, timeout=900)
    r = json.loads((out / 'result.json').read_text())
    return {'tool': tool, 'ok': r['ok'], 'ms': r.get('ms'), 'rssMb': r.get('rssMb'), 'code': r.get('code'),
            'outBytes': sum((out / f).stat().st_size for f in r.get('files', []))}


def main():
    tmp = Path(tempfile.mkdtemp())
    docs = {
        't10': text_pdf(tmp / 't10.pdf', 10),
        't500': text_pdf(tmp / 't500.pdf', 500),
        't2000': text_pdf(tmp / 't2000.pdf', 2000),
        'img40': image_pdf(tmp / 'img40.pdf', 40),
    }
    sizes = {k: v.stat().st_size for k, v in docs.items()}
    cases = []
    for name in ('t10', 't500', 't2000', 'img40'):
        f = docs[name]
        for tool, params in [('pdf.inspect', {}), ('pdf.rotate', {'pages': 'all', 'angle': 90}), ('pdf.reverse', {}),
                             ('pdf.extract', {'pages': 'odd'}), ('pdf.split', {'mode': 'every', 'every': 10}),
                             ('pdf.page_numbers', {}), ('pdf.watermark_text', {'text': 'COPY'}),
                             ('pdf.metadata_strip', {}), ('pdf.optimise_lossless', {}),
                             ('pdf.delete', {'pages': 'even'}), ('pdf.reorder', {'order': 'last-1'}),
                             ('pdf.duplicate', {'pages': '1-10', 'copies': 1}), ('pdf.insert_blank', {'after': 1, 'count': 5})]:
            r = run(tool, params, [f], tmp)
            r.update(doc=name, inBytes=sizes[name])
            cases.append(r)
            print(f"{name:6} {tool:22} {r['ms']:>7} ms  {r['rssMb']:>6} MB  {'ok' if r['ok'] else r['code']}", flush=True)
    for name in ('t500', 't2000'):
        r = run('pdf.interleave', {'reverseSecond': True}, [docs[name], docs[name]], tmp)
        r.update(doc=f'2x {name}', inBytes=sizes[name] * 2)
        cases.append(r)
        print(f"interleave 2x {name} {r['ms']} ms {r['rssMb']} MB {'ok' if r['ok'] else r['code']}", flush=True)
    for n in (2, 9, 20):
        r = run('pdf.merge', {}, [docs['t500']] * n, tmp)
        r.update(doc=f'{n}x t500', inBytes=sizes['t500'] * n)
        cases.append(r)
        print(f"merge {n}x t500 {r['ms']} ms {r['rssMb']} MB {'ok' if r['ok'] else r['code']}", flush=True)
    node = subprocess.run(['node', '--version'], capture_output=True, text=True).stdout.strip()
    OUT.write_text(json.dumps({'machine': {'node': node, 'cpu': platform.processor() or platform.machine(),
                                           'cores': os.cpu_count(), 'python': sys.version.split()[0]},
                               'docs': sizes, 'cases': cases}, indent=1))
    print('wrote', OUT)


if __name__ == '__main__':
    main()
