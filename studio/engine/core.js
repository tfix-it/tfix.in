/* CLUTCHPRINT Document Studio — engine core (T FIX®).
 * One engine, many tools: every tool is an "operation" registered here and run through run(),
 * which applies the same input checks, resource limits, cancellation and error codes everywhere.
 * Runs in a browser Web Worker (see worker.js) and in Node for tests — no DOM access.
 * Document contents are data, never instructions: nothing here interprets text inside a file. */
(function (root) {
  "use strict";

  class EngineError extends Error {
    constructor(code, message, details) {
      super(message);
      this.name = "EngineError";
      this.code = code;            // stable, machine-readable (see ERROR_CODES)
      this.details = details || null;
    }
  }
  const ERROR_CODES = {
    BAD_INPUT: "The input files or settings are not valid for this tool.",
    BAD_RANGE: "The page selection is not valid for this document.",
    BAD_PDF: "This file is not a readable PDF (damaged or not a PDF).",
    ENCRYPTED: "This PDF is password-protected. Remove the protection with the owner's password first.",
    TOO_LARGE: "This file is larger than the limit for this tool.",
    TOO_MANY_PAGES: "This document has more pages than the limit for this tool.",
    TOO_MANY_FILES: "Too many files for one job.",
    PAGE_TOO_BIG: "A page is larger than the supported physical size.",
    CANCELLED: "Cancelled.",
    UNKNOWN_TOOL: "This tool is not available.",
    FAILED: "The tool could not finish this file."
  };

  const MB = 1024 * 1024;
  /* Engineering targets (not marketing promises). Tightened at run time by device memory. */
  const TIER_LIMITS = {
    free: { maxFileBytes: 100 * MB, maxFiles: 20, maxPages: 500, maxTotalBytes: 300 * MB },
    pro:  { maxFileBytes: 500 * MB, maxFiles: 200, maxPages: 5000, maxTotalBytes: 2048 * MB }
  };
  const MAX_PAGE_POINTS = 14400;   // 200 inches: the PDF user-space limit most viewers accept

  /** Limits for this tier on this device (deviceMemory in GB, as the browser reports it; may be undefined). */
  function limitsFor(tier, deviceMemoryGB) {
    const base = Object.assign({}, TIER_LIMITS[tier] || TIER_LIMITS.free);
    if (deviceMemoryGB && deviceMemoryGB <= 2) {          // low-memory phones: stay well inside the heap
      base.maxFileBytes = Math.min(base.maxFileBytes, 60 * MB);
      base.maxTotalBytes = Math.min(base.maxTotalBytes, 150 * MB);
    } else if (deviceMemoryGB && deviceMemoryGB <= 4) {
      base.maxTotalBytes = Math.min(base.maxTotalBytes, 400 * MB);
    }
    return base;
  }

  const ops = new Map();
  /** op: {id, inputs:{min,max,kinds:['pdf']}, run(ctx, files, params) -> {files:[{name,bytes,mime}], report, warnings}} */
  function register(op) {
    if (!op || !op.id || typeof op.run !== "function") throw new Error("bad operation");
    ops.set(op.id, op);
  }
  const has = id => ops.has(id);
  const list = () => [...ops.keys()];

  function checkAbort(signal) {
    if (signal && signal.aborted) throw new EngineError("CANCELLED", ERROR_CODES.CANCELLED);
  }

  /** Open a PDF with pdf-lib under the job's limits. Never decrypts: protected files are refused. */
  async function loadPdf(ctx, file) {
    const { PDFDocument } = ctx.pdfLib;
    let doc;
    try {
      doc = await PDFDocument.load(file.bytes, { updateMetadata: false });
    } catch (e) {
      const name = (e && (e.name || (e.constructor && e.constructor.name))) || "";
      if (/Encrypt/i.test(name) || /encrypt/i.test(String(e && e.message))) {
        throw new EngineError("ENCRYPTED", ERROR_CODES.ENCRYPTED, { file: file.name });
      }
      throw new EngineError("BAD_PDF", ERROR_CODES.BAD_PDF, { file: file.name });
    }
    // pdf-lib parses leniently: a file with a PDF header but no readable page tree loads, then fails on first
    // use. Reading the page tree here turns that into BAD_PDF instead of a generic failure later.
    let n, sizes;
    try {
      n = doc.getPageCount();
      sizes = doc.getPages().map(p => p.getSize());
    } catch (e) {
      throw new EngineError("BAD_PDF", ERROR_CODES.BAD_PDF, { file: file.name });
    }
    if (n < 1) throw new EngineError("BAD_PDF", ERROR_CODES.BAD_PDF, { file: file.name });
    if (n > ctx.limits.maxPages) {
      throw new EngineError("TOO_MANY_PAGES", ERROR_CODES.TOO_MANY_PAGES, { file: file.name, pages: n, limit: ctx.limits.maxPages });
    }
    for (const { width, height } of sizes) {
      if (!(width > 0 && height > 0) || width > MAX_PAGE_POINTS || height > MAX_PAGE_POINTS) {
        throw new EngineError("PAGE_TOO_BIG", ERROR_CODES.PAGE_TOO_BIG, { file: file.name });
      }
    }
    return doc;
  }

  /**
   * Run one tool. files: [{name, bytes:Uint8Array}], params: plain object.
   * ctx: {pdfLib, signal?, onProgress?(fraction, label), tier?, deviceMemory?}
   */
  async function run(toolId, files, params, ctx) {
    const op = ops.get(toolId);
    if (!op) throw new EngineError("UNKNOWN_TOOL", ERROR_CODES.UNKNOWN_TOOL, { tool: toolId });
    ctx = Object.assign({ onProgress: () => {} }, ctx || {});
    ctx.limits = ctx.limits || limitsFor(ctx.tier || "free", ctx.deviceMemory);
    files = (files || []).map(f => ({ name: String(f.name || "document.pdf"), bytes: f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes) }));
    const { min = 1, max = 1 } = op.inputs || {};
    if (files.length < min || files.length > max) {
      throw new EngineError(files.length > max ? "TOO_MANY_FILES" : "BAD_INPUT",
        files.length > max ? ERROR_CODES.TOO_MANY_FILES : `This tool needs ${min === max ? min : min + "–" + max} file(s).`);
    }
    if (files.length > ctx.limits.maxFiles) throw new EngineError("TOO_MANY_FILES", ERROR_CODES.TOO_MANY_FILES);
    let total = 0;
    for (const f of files) {
      if (f.bytes.length > ctx.limits.maxFileBytes) throw new EngineError("TOO_LARGE", ERROR_CODES.TOO_LARGE, { file: f.name });
      total += f.bytes.length;
    }
    if (total > ctx.limits.maxTotalBytes) throw new EngineError("TOO_LARGE", ERROR_CODES.TOO_LARGE);
    checkAbort(ctx.signal);
    const started = Date.now();
    let out;
    try {
      out = await op.run(ctx, files, params || {});
    } catch (e) {
      if (e instanceof EngineError) throw e;
      throw new EngineError("FAILED", ERROR_CODES.FAILED, { reason: String(e && e.message || e).slice(0, 200) });
    }
    checkAbort(ctx.signal);
    ctx.onProgress(1, "done");
    out.files = out.files || [];
    out.warnings = out.warnings || [];
    out.report = Object.assign({ tool: toolId, ms: Date.now() - started,
      inputBytes: total, outputBytes: out.files.reduce((a, f) => a + f.bytes.length, 0) }, out.report || {});
    return out;
  }

  /** File name helpers: keep names readable and safe. */
  function baseName(name) {
    return String(name || "document").replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/[^\wഀ-ൿ .()-]+/g, "_").slice(0, 80) || "document";
  }

  const api = { EngineError, ERROR_CODES, TIER_LIMITS, MAX_PAGE_POINTS, limitsFor, register, has, list, run, loadPdf, checkAbort, baseName };
  root.CPEngine = Object.assign(root.CPEngine || {}, api);
  if (typeof module === "object" && module.exports) module.exports = root.CPEngine;
})(typeof globalThis !== "undefined" ? globalThis : this);
