// Test/benchmark runner: node run_op.js <toolId> <params.json> <outDir> <input.pdf>...
// Writes the output files and result.json ({ok, report, warnings, files} or {ok:false, code, message}).
"use strict";
const fs = require("fs"), path = require("path");
const root = path.resolve(__dirname, "..");
global.PDFLib = require(path.resolve(root, "../print/assets/vendor/pdf-lib.min.js"));
require(path.join(root, "engine/core.js")); require(path.join(root, "engine/ranges.js")); require(path.join(root, "engine/pdf-master.js"));
const [toolId, paramsJson, outDir, ...inputs] = process.argv.slice(2);
(async () => {
  const files = inputs.map(p => ({ name: path.basename(p), bytes: new Uint8Array(fs.readFileSync(p)) }));
  const t0 = process.hrtime.bigint();
  let result;
  try {
    const res = await globalThis.CPEngine.run(toolId, files, JSON.parse(paramsJson || "{}"), { pdfLib: global.PDFLib, tier: process.env.TIER || "free" });
    fs.mkdirSync(outDir, { recursive: true });
    const names = res.files.map(f => { fs.writeFileSync(path.join(outDir, f.name), f.bytes); return f.name; });
    result = { ok: true, report: res.report, warnings: res.warnings, files: names };
  } catch (e) {
    result = { ok: false, code: e.code || "CRASH", message: e.message };
  }
  result.ms = Number(process.hrtime.bigint() - t0) / 1e6;
  result.rssMb = Math.round(process.memoryUsage().rss / 1048576);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "result.json"), JSON.stringify(result, null, 1));
})();
