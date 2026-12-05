"""Generate studio/docs/TOOL-SPECIFICATIONS.md from the registry (registry/CAPABILITY-MATRIX.json).

The registry is the single source of truth; edit it, then run:  python studio/tools/gen_specs.py
A test (tests/test_engine.py) fails if this file is out of date."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REG = ROOT / 'registry' / 'CAPABILITY-MATRIX.json'
OUT = ROOT / 'docs' / 'TOOL-SPECIFICATIONS.md'
ERRORS = {
    'BAD_INPUT': 'a setting is missing or out of range', 'BAD_RANGE': 'page selection invalid or out of range',
    'BAD_PDF': 'not a PDF, damaged, or no readable page tree', 'ENCRYPTED': 'password-protected (never decrypted)',
    'TOO_LARGE': 'file or total size over the tier/device limit', 'TOO_MANY_PAGES': 'page count over the limit (input or result)',
    'TOO_MANY_FILES': 'more files than the tool or tier allows', 'PAGE_TOO_BIG': 'a page side over 5.08 m (14,400 pt)',
    'CANCELLED': 'cancelled by the user', 'FAILED': 'unexpected engine failure (input file unchanged)', 'UNKNOWN_TOOL': 'tool id not registered',
}


def param_line(p):
    bits = [f"`{p['name']}`", p['type']]
    if 'default' in p:
        bits.append(f"default `{p['default']}`")
    if 'min' in p or 'max' in p:
        bits.append(f"range {p.get('min', '')}–{p.get('max', '')}")
    if p.get('options'):
        bits.append('options ' + ', '.join(f"`{o['value']}`" for o in p['options']))
    label = p['label']['en'] + (f" — {p['help']['en']}" if p.get('help') else '')
    return f"| {' · '.join(bits)} | {label} | {p['label']['ml']} |"


def build(reg):
    out = ['# CLUTCHPRINT AI Document Studio — tool specifications', '',
           f"_Generated from `studio/registry/CAPABILITY-MATRIX.json` (updated {reg['updated']}) by `studio/tools/gen_specs.py`. "
           'Do not edit by hand._', '', '## Status meanings', '']
    out += [f'- **{k}** — {v}' for k, v in reg['statusMeanings'].items()]
    t = reg['tiers']
    out += ['', '## Limits (engineering targets, not public promises)', '',
            '| Tier | File | Files per job | Pages per job | Total per job |', '|---|---|---|---|---|']
    for name in ('free', 'pro'):
        x = t[name]
        out.append(f"| {name} | {x['maxFileMB']} MB | {x['maxFiles']} | {x['maxPages']:,} | {x['maxTotalMB']:,} MB |")
    out += ['', t['deviceAdjust'], '', t['note'], '']
    counts = {}
    for tool in reg['tools']:
        counts[tool['status']] = counts.get(tool['status'], 0) + 1
    out += ['## Summary', '', '| Status | Tools |', '|---|---|'] + [f'| {k} | {v} |' for k, v in sorted(counts.items())] + ['']
    out += ['| Studio | PASS | Not yet released |', '|---|---|---|']
    for s in reg['studios']:
        ts = [x for x in reg['tools'] if x['studio'] == s['id']]
        out.append(f"| {s['name']['en']} ({s['name']['ml']}) | {sum(x['status'] == 'PASS' for x in ts)} | "
                   f"{sum(x['status'] != 'PASS' for x in ts)} |")
    out += ['', '## Released tools (PASS)', '']
    for tool in [x for x in reg['tools'] if x['status'] == 'PASS']:
        studio = next(s for s in reg['studios'] if s['id'] == tool['studio'])
        mt, rs = tool.get('maxTested'), tool.get('resources')
        out += [f"### `{tool['id']}` — {tool['name']['en']} ({tool['name']['ml']})", '',
                f"- **Studio:** {studio['name']['en']}",
                f"- **Purpose:** {tool['purpose']['en']}",
                f"- **Input:** {', '.join(tool['inputs']['formats'])} — {tool['inputs']['min']} to {tool['inputs']['max']} file(s)",
                f"- **Output:** {', '.join(tool['outputs'])}",
                f"- **Engine:** {tool['engine']}",
                f"- **Privacy:** {tool['privacy']} · **Membership:** {tool['membership']}",
                f"- **Maximum tested:** {mt['pages']:,} pages; {mt['inputMB']} MB input ({mt['source']})" if mt else '- **Maximum tested:** see tests',
                f"- **Resources:** peak {rs['peakMemoryMB']} MB, {rs['msAtMaxPages']:,} ms at the maximum tested page count. {rs['note']}" if rs else '',
                '']
        if tool['params']:
            out += ['| Parameter | Meaning (EN) | Malayalam label |', '|---|---|---|']
            out += [param_line(p) + (' _(advanced)_' if p.get('advanced') else '') for p in tool['params']] + ['']
        else:
            out += ['No settings.', '']
        out += ['**Fidelity and limitations**', ''] + [f'- {f}' for f in tool['fidelity']] + ['']
        out += ['**Security controls**', ''] + [f'- {f}' for f in tool['security']] + ['']
        out += ['**Error conditions**', ''] + [f"- `{e}` — {ERRORS.get(e, '')}" for e in tool['errors']] + ['']
        out += ['**Acceptance criteria**', ''] + [f'- {a}' for a in tool['acceptance']] + ['']
        out += ['**Evidence**', ''] + [f'- `{e}`' for e in tool['evidence']] + ['']
    out += ['## Not released: legacy, roadmap and blocked items', '',
            '| ID | Studio | Status | Name | Reason / plan |', '|---|---|---|---|---|']
    for tool in [x for x in reg['tools'] if x['status'] != 'PASS']:
        extra = []
        if tool.get('phase'):
            extra.append(f"phase {tool['phase']}")
        if tool.get('candidateEngine'):
            extra.append(f"engine: {tool['candidateEngine']}")
        if tool.get('legacyLiveTool'):
            extra.append(f"live tool `{tool['legacyLiveTool']}`")
        reason = tool['reason'] + (f" ({'; '.join(extra)})" if extra else '')
        out.append(f"| `{tool['id']}` | {tool['studio']} | {tool['status']} | {tool['name']['en']} | {reason.replace('|', '/')} |")
    out += ['', '## Platform features', '', '| ID | Status | Feature | Evidence / reason |', '|---|---|---|---|']
    for f in reg['features']:
        out.append(f"| `{f['id']}` | {f['status']} | {f['name']['en']} | {', '.join(f.get('evidence', [])) or f.get('reason', '')} |")
    return '\n'.join(x for x in out if x is not None) + '\n'


if __name__ == '__main__':
    text = build(json.loads(REG.read_text(encoding='utf-8')))
    if '--check' in sys.argv:
        sys.exit(0 if OUT.exists() and OUT.read_text(encoding='utf-8') == text else 1)
    OUT.write_text(text, encoding='utf-8')
    print('wrote', OUT)
