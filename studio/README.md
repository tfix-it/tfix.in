# CLUTCHPRINT AI Document Studio

PDF tools that run on the customer's own device (nothing is uploaded), in English and Malayalam,
for T FIX® CUSAT. Live at `https://print.tfix.in/studio/` since 2026-12-05 (not linked from the main page yet; `noindex`).

- What exists and how well it is verified: [`registry/CAPABILITY-MATRIX.json`](registry/CAPABILITY-MATRIX.json),
  readable as [`docs/TOOL-SPECIFICATIONS.md`](docs/TOOL-SPECIFICATIONS.md)
- Where things stand: [`docs/COMPLETION-REPORT.md`](docs/COMPLETION-REPORT.md)
- How it works: [`docs/PROCESSING-ARCHITECTURE.md`](docs/PROCESSING-ARCHITECTURE.md)
- Tests and benchmarks: [`docs/TEST-REPORT.md`](docs/TEST-REPORT.md), [`docs/BENCHMARK-REPORT.md`](docs/BENCHMARK-REPORT.md)
- Security, licences, membership design: [`docs/SECURITY-REPORT.md`](docs/SECURITY-REPORT.md),
  [`docs/LICENSING-REGISTER.md`](docs/LICENSING-REGISTER.md), [`docs/SUBSCRIPTION-SPECIFICATIONS.md`](docs/SUBSCRIPTION-SPECIFICATIONS.md)
- Deploy / roll back: [`docs/DEPLOY.md`](docs/DEPLOY.md)

## Adding a tool

1. Register an operation in an engine file (`CPEngine.register({id, inputs, run})`) — see `engine/pdf-master.js`.
2. Verify it with an independent checker in `tests/` and benchmark it.
3. Add it to `registry/CAPABILITY-MATRIX.json` with status `PASS` and its evidence — only then is it shown.
4. `python tools/gen_specs.py` to refresh the specifications.
