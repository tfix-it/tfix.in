/* Document Studio worker: runs one engine job off the main thread, so the page never freezes.
 * Cancelling a job terminates this worker (memory is released at once); the page starts a new one.
 * Loaded as worker.js?vendor=<url of the folder holding pdf-lib.min.js>. Makes no network requests
 * of its own besides loading those scripts. */
/* global importScripts, PDFLib, CPEngine */
"use strict";
// default = the deployed layout (print.tfix.in/studio/engine/ -> print.tfix.in/assets/vendor/); only same-site paths
const asked = new URL(self.location.href).searchParams.get("vendor") || "../../assets/vendor/";
const vendor = new URL(asked, self.location.href);
if (vendor.origin !== self.location.origin) throw new Error("vendor scripts must come from this site");
importScripts(new URL("pdf-lib.min.js", vendor).href, "core.js", "ranges.js", "pdf-master.js");
self.postMessage({ type: "ready" });   // the engine loaded; a failure before this is a start-up failure the page may retry

self.onmessage = async e => {
  const { jobId, toolId, files, params, tier, deviceMemory } = e.data || {};
  const post = (msg, transfer) => self.postMessage(Object.assign({ jobId }, msg), transfer || []);
  try {
    const res = await CPEngine.run(toolId, files, params, {
      pdfLib: PDFLib, tier, deviceMemory,
      onProgress: (f, label) => post({ type: "progress", fraction: Math.max(0, Math.min(1, f)), label })
    });
    const outFiles = res.files.map(f => ({ name: f.name, mime: f.mime, bytes: f.bytes.buffer.slice(f.bytes.byteOffset, f.bytes.byteOffset + f.bytes.byteLength) }));
    post({ type: "done", files: outFiles, report: res.report, warnings: res.warnings }, outFiles.map(f => f.bytes));
  } catch (err) {
    post({ type: "error", code: err.code || "FAILED", message: err.message || "Failed", details: err.details || null });
  }
};
