/* PDF Master — foundational page operations on the shared engine (pdf-lib, MIT).
 * Two kinds:
 *  - IN-PLACE (rotate, page numbers, text watermark, metadata removal, lossless optimise, insert blank):
 *    the original document object is changed and re-saved, so bookmarks, links, forms and
 *    tagged structure are kept.
 *  - REBUILD (merge, split, extract, delete, reorder, reverse, duplicate, interleave): pages are copied
 *    into a new document. pdf-lib copies each page's content and annotations, but NOT the document-level
 *    outline (bookmarks), form field tree (AcroForm), named destinations or structure tree — every such
 *    tool reports this as a warning instead of hiding it.
 * pdf-lib always writes a complete new file (no incremental update), so earlier revisions never survive. */
(function (root) {
  "use strict";
  const C = root.CPEngine;
  const { parsePages, parseGroups } = C.ranges;
  const Err = C.EngineError;
  const MM = 72 / 25.4;
  const PDF = "application/pdf";

  const REBUILD_WARNING = "Bookmarks, form fields and links between pages are not carried into the new file.";

  /* Which document-level features the input has, so warnings are specific, not generic. */
  function features(ctx, doc) {
    const { PDFName } = ctx.pdfLib;
    const cat = doc.catalog;
    return {
      outlines: !!cat.get(PDFName.of("Outlines")),
      acroform: !!cat.get(PDFName.of("AcroForm")),
      structTree: !!cat.get(PDFName.of("StructTreeRoot")),
      names: !!cat.get(PDFName.of("Names"))
    };
  }
  /* Warnings carry a stable code (the page shows its own translation) and the English text. */
  const W = (code, message) => ({ code, message });

  function rebuildWarnings(ctx, docs) {
    const f = docs.map(d => features(ctx, d)).reduce((a, b) => ({
      outlines: a.outlines || b.outlines, acroform: a.acroform || b.acroform, structTree: a.structTree || b.structTree, names: a.names || b.names }));
    const w = [];
    if (f.outlines) w.push(W("bookmarks_dropped", "Bookmarks in the original are not carried into the new file."));
    if (f.acroform) w.push(W("form_not_fillable", "Fillable form fields become flat page content (not fillable) in the new file."));
    if (f.structTree) w.push(W("tags_dropped", "Accessibility tags (reading order for screen readers) are not carried over."));
    if (f.names) w.push(W("links_may_break", "Named destinations and internal links may stop working."));
    return w;
  }

  async function save(ctx, doc) {
    return doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
  }
  const out = (name, bytes) => ({ name, bytes, mime: PDF });
  const pad = (n, w) => String(n).padStart(w, "0");

  async function copyInto(ctx, target, src, indexes, onEach) {
    const pages = await target.copyPages(src, indexes);
    pages.forEach((p, i) => { target.addPage(p); if (onEach) onEach(i); });
  }

  /* Visual placement on a page whose /Rotate is 0/90/180/270: (vx, vy) are in the page as the reader
     sees it (origin bottom-left); returns user-space x, y and the text angle that reads upright. */
  function toUser(page, vx, vy) {
    const { width: W, height: H } = page.getSize();
    const r = ((page.getRotation().angle % 360) + 360) % 360;
    // /Rotate turns the page clockwise for display
    if (r === 90) return { x: W - vy, y: vx, angle: 90 };
    if (r === 180) return { x: W - vx, y: H - vy, angle: 180 };
    if (r === 270) return { x: vy, y: H - vx, angle: 270 };
    return { x: vx, y: vy, angle: 0 };
  }
  function visualSize(page) {
    const { width, height } = page.getSize();
    const r = ((page.getRotation().angle % 360) + 360) % 360;
    return r === 90 || r === 270 ? { w: height, h: width } : { w: width, h: height };
  }

  /* Draws one line of text on many pages. pdf-lib's page.drawText adds a new font key (and, with opacity,
     a new graphics-state object) to the page's resources on every call; when pages share one resources
     dictionary — common after optimisers deduplicate — that grows the shared dictionary by one entry
     per page: quadratic time and a bloated file. Here the font and graphics state are registered once
     per resources dictionary and reused. */
  function makeStamper(L, doc, font, opacity) {
    const gsRef = opacity < 1 ? doc.context.register(doc.context.obj({ Type: "ExtGState", ca: opacity, CA: opacity })) : null;
    const keyFor = (dict, ref, tag) => {
      for (const [k, v] of dict.entries()) if (v === ref) return k;
      let n = 1, key;
      do key = L.PDFName.of(`${tag}${n++}`); while (dict.has(key));
      dict.set(key, ref);
      return key;
    };
    const cache = new Map();   // resources dictionary -> { fontKey, gsKey }
    return function stamp(page, text, o) {
      const { Resources, Font, ExtGState } = page.node.normalizedEntries();
      let keys = cache.get(Resources);
      if (!keys) {
        keys = { fontKey: keyFor(Font, font.ref, "CPF"), gsKey: gsRef ? keyFor(ExtGState, gsRef, "CPGS") : undefined };
        cache.set(Resources, keys);
      }
      page.pushOperators(...L.drawText(font.encodeText(text), {
        x: o.x, y: o.y, size: o.size, font: keys.fontKey, color: o.color, graphicsState: keys.gsKey,
        rotate: L.degrees(o.angle || 0), xSkew: L.degrees(0), ySkew: L.degrees(0) }));
    };
  }

  function encodable(font, text) {
    try { font.encodeText(text); return true; } catch (e) { return false; }
  }

  const ops = [
    {
      id: "pdf.merge", inputs: { min: 2, max: 200 },
      async run(ctx, files, params) {
        const { PDFDocument } = ctx.pdfLib;
        const target = await PDFDocument.create();
        const docs = [];
        let done = 0;
        for (const f of files) {
          C.checkAbort(ctx.signal);
          const src = await C.loadPdf(ctx, f);
          docs.push(src);
          await copyInto(ctx, target, src, src.getPageIndices());
          if (target.getPageCount() > ctx.limits.maxPages) throw new Err("TOO_MANY_PAGES", C.ERROR_CODES.TOO_MANY_PAGES);
          ctx.onProgress(++done / files.length * 0.9, "merging");
        }
        return { files: [out(C.baseName(params.outputName || "merged") + ".pdf", await save(ctx, target))],
          report: { pages: target.getPageCount(), sources: files.length }, warnings: rebuildWarnings(ctx, docs) };
      }
    },
    {
      id: "pdf.interleave", inputs: { min: 2, max: 2 },   // scanned fronts + backs -> one document in order
      async run(ctx, files, params) {
        const { PDFDocument } = ctx.pdfLib;
        const [a, b] = [await C.loadPdf(ctx, files[0]), await C.loadPdf(ctx, files[1])];
        const ai = a.getPageIndices(), bi = b.getPageIndices();
        if (params.reverseSecond) bi.reverse();
        const target = await PDFDocument.create();
        const pa = await target.copyPages(a, ai), pb = await target.copyPages(b, bi);
        for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
          if (pa[i]) target.addPage(pa[i]);
          if (pb[i]) target.addPage(pb[i]);
        }
        return { files: [out(C.baseName(files[0].name) + "-interleaved.pdf", await save(ctx, target))],
          report: { pages: target.getPageCount(), uneven: pa.length !== pb.length }, warnings: rebuildWarnings(ctx, [a, b]) };
      }
    },
    {
      id: "pdf.split", inputs: { min: 1, max: 1 },
      async run(ctx, files, params) {
        const { PDFDocument } = ctx.pdfLib;
        const src = await C.loadPdf(ctx, files[0]);
        const n = src.getPageCount();
        let groups;
        const mode = params.mode || "every";
        if (mode === "groups") groups = parseGroups(params.groups, n);
        else if (mode === "oddeven") groups = [parsePages("odd", n), ...(n > 1 ? [parsePages("even", n)] : [])];
        else if (mode === "every") {
          const k = parseInt(params.every, 10);
          if (!(k >= 1 && k <= n)) throw new Err("BAD_INPUT", `Pages per file must be between 1 and ${n}.`);
          groups = [];
          for (let i = 0; i < n; i += k) groups.push([...Array(Math.min(k, n - i)).keys()].map(j => i + j));
        } else throw new Err("BAD_INPUT", "Unknown split mode.");
        if (groups.length > 500) throw new Err("BAD_INPUT", "That would make more than 500 files.");
        const base = C.baseName(files[0].name), w = String(groups.length).length < 2 ? 2 : String(groups.length).length;
        const outFiles = [];
        for (let g = 0; g < groups.length; g++) {
          C.checkAbort(ctx.signal);
          const t = await PDFDocument.create();
          await copyInto(ctx, t, src, groups[g]);
          const label = mode === "oddeven" ? (g === 0 ? "odd" : "even") : "part-" + pad(g + 1, w);
          outFiles.push(out(`${base}-${label}.pdf`, await save(ctx, t)));
          ctx.onProgress((g + 1) / groups.length * 0.95, "splitting");
        }
        return { files: outFiles, report: { parts: outFiles.length, pagesPerPart: groups.map(g => g.length) }, warnings: rebuildWarnings(ctx, [src]) };
      }
    },
    {
      id: "pdf.extract", inputs: { min: 1, max: 1 },
      async run(ctx, files, params) {
        const { PDFDocument } = ctx.pdfLib;
        const src = await C.loadPdf(ctx, files[0]);
        const idx = parsePages(params.pages, src.getPageCount());
        const t = await PDFDocument.create();
        await copyInto(ctx, t, src, idx);
        return { files: [out(C.baseName(files[0].name) + "-pages.pdf", await save(ctx, t))],
          report: { pages: idx.length, selected: idx.map(i => i + 1) }, warnings: rebuildWarnings(ctx, [src]) };
      }
    },
    {
      id: "pdf.delete", inputs: { min: 1, max: 1 },
      async run(ctx, files, params) {
        const { PDFDocument } = ctx.pdfLib;
        const src = await C.loadPdf(ctx, files[0]);
        const n = src.getPageCount();
        const drop = new Set(parsePages(params.pages, n));
        const keep = src.getPageIndices().filter(i => !drop.has(i));
        if (!keep.length) throw new Err("BAD_RANGE", "That would delete every page.");
        const t = await PDFDocument.create();
        await copyInto(ctx, t, src, keep);
        return { files: [out(C.baseName(files[0].name) + "-edited.pdf", await save(ctx, t))],
          report: { pages: keep.length, deleted: [...drop].sort((a, b) => a - b).map(i => i + 1) }, warnings: rebuildWarnings(ctx, [src]) };
      }
    },
    {
      id: "pdf.reorder", inputs: { min: 1, max: 1 },
      async run(ctx, files, params) {
        const { PDFDocument } = ctx.pdfLib;
        const src = await C.loadPdf(ctx, files[0]);
        const n = src.getPageCount();
        const order = parsePages(params.order, n, { unique: false });
        const seen = new Set(order);
        if (order.length !== n || seen.size !== n) {
          throw new Err("BAD_RANGE", `List every page exactly once (1 to ${n}), e.g. 3,1,2-${n > 3 ? n : 3}.`);
        }
        const t = await PDFDocument.create();
        await copyInto(ctx, t, src, order);
        return { files: [out(C.baseName(files[0].name) + "-reordered.pdf", await save(ctx, t))],
          report: { pages: n, order: order.map(i => i + 1) }, warnings: rebuildWarnings(ctx, [src]) };
      }
    },
    {
      id: "pdf.reverse", inputs: { min: 1, max: 1 },
      async run(ctx, files) {
        const { PDFDocument } = ctx.pdfLib;
        const src = await C.loadPdf(ctx, files[0]);
        const t = await PDFDocument.create();
        await copyInto(ctx, t, src, src.getPageIndices().reverse());
        return { files: [out(C.baseName(files[0].name) + "-reversed.pdf", await save(ctx, t))],
          report: { pages: t.getPageCount() }, warnings: rebuildWarnings(ctx, [src]) };
      }
    },
    {
      id: "pdf.duplicate", inputs: { min: 1, max: 1 },
      async run(ctx, files, params) {
        const { PDFDocument } = ctx.pdfLib;
        const src = await C.loadPdf(ctx, files[0]);
        const n = src.getPageCount();
        const sel = new Set(parsePages(params.pages, n));
        const copies = parseInt(params.copies, 10);
        if (!(copies >= 1 && copies <= 50)) throw new Err("BAD_INPUT", "Copies must be between 1 and 50.");
        const order = [];
        for (let i = 0; i < n; i++) { order.push(i); if (sel.has(i)) for (let c = 0; c < copies; c++) order.push(i); }
        if (order.length > ctx.limits.maxPages) throw new Err("TOO_MANY_PAGES", C.ERROR_CODES.TOO_MANY_PAGES);
        const t = await PDFDocument.create();
        await copyInto(ctx, t, src, order);
        return { files: [out(C.baseName(files[0].name) + "-duplicated.pdf", await save(ctx, t))],
          report: { pages: order.length }, warnings: rebuildWarnings(ctx, [src]) };
      }
    },
    {
      id: "pdf.rotate", inputs: { min: 1, max: 1 },
      async run(ctx, files, params) {
        const { degrees } = ctx.pdfLib;
        const doc = await C.loadPdf(ctx, files[0]);
        const angle = parseInt(params.angle, 10);
        if (![90, 180, 270].includes(angle)) throw new Err("BAD_INPUT", "Choose 90, 180 or 270 degrees.");
        const idx = parsePages(params.pages, doc.getPageCount());
        const pages = doc.getPages();
        for (const i of idx) pages[i].setRotation(degrees((pages[i].getRotation().angle + angle) % 360));
        return { files: [out(C.baseName(files[0].name) + "-rotated.pdf", await save(ctx, doc))], report: { rotated: idx.length, angle } };
      }
    },
    {
      id: "pdf.insert_blank", inputs: { min: 1, max: 1 },
      async run(ctx, files, params) {
        const doc = await C.loadPdf(ctx, files[0]);
        const n = doc.getPageCount();
        const after = parseInt(params.after, 10);
        const count = parseInt(params.count, 10);
        if (!(after >= 0 && after <= n)) throw new Err("BAD_INPUT", `"After page" must be between 0 (at the start) and ${n}.`);
        if (!(count >= 1 && count <= 100)) throw new Err("BAD_INPUT", "Insert between 1 and 100 pages.");
        if (n + count > ctx.limits.maxPages) throw new Err("TOO_MANY_PAGES", C.ERROR_CODES.TOO_MANY_PAGES);
        const SIZES = { A4: [210 * MM, 297 * MM], A3: [297 * MM, 420 * MM], Letter: [612, 792], Legal: [612, 1008] };
        let size, turn = 0;
        if (SIZES[params.size]) size = SIZES[params.size];
        else {   // same size and orientation as the page before it (the first page when inserting at the start)
          const ref = doc.getPage(after > 0 ? after - 1 : 0);
          size = [ref.getSize().width, ref.getSize().height];
          turn = ref.getRotation().angle;
        }
        for (let c = 0; c < count; c++) { const p = doc.insertPage(after + c, size); if (turn) p.setRotation(ctx.pdfLib.degrees(turn)); }
        return { files: [out(C.baseName(files[0].name) + "-blank-added.pdf", await save(ctx, doc))],
          report: { pages: doc.getPageCount(), inserted: count, at: after + 1 } };
      }
    },
    {
      id: "pdf.page_numbers", inputs: { min: 1, max: 1 },
      async run(ctx, files, params) {
        const { StandardFonts, rgb, degrees } = ctx.pdfLib;
        const doc = await C.loadPdf(ctx, files[0]);
        const n = doc.getPageCount();
        const font = await doc.embedFont(StandardFonts.Helvetica);
        const fmt = String(params.format || "{n}").slice(0, 40);
        const start = parseInt(params.start == null ? 1 : params.start, 10);
        const size = Math.min(48, Math.max(6, parseFloat(params.fontSize) || 10));
        const margin = Math.min(50, Math.max(3, parseFloat(params.marginMm) || 10)) * MM;
        const pos = params.position || "bottom-center";
        if (!/^(top|bottom)-(left|center|right)$/.test(pos)) throw new Err("BAD_INPUT", "Unknown position.");
        if (!Number.isInteger(start) || start < 0 || start > 100000) throw new Err("BAD_INPUT", "Start number must be 0 or more.");
        const skipFirst = !!params.skipFirst;
        // pages that get a number, in document order; {total} is the last number printed
        const targets = [...new Set(parsePages(params.pages, n))].sort((a, b) => a - b).filter(i => !(skipFirst && i === 0));
        const last = start + targets.length - 1;
        const pages = doc.getPages();
        const stamp = makeStamper(ctx.pdfLib, doc, font, 1);
        let k = 0;
        for (const i of targets) {
          const label = fmt.split("{n}").join(String(start + k)).split("{total}").join(String(last));
          k++;
          if (!encodable(font, label)) throw new Err("BAD_INPUT", "Page number text can use English letters, digits and symbols only.");
          const p = pages[i], v = visualSize(p), tw = font.widthOfTextAtSize(label, size);
          const vx = pos.endsWith("left") ? margin : pos.endsWith("right") ? v.w - margin - tw : (v.w - tw) / 2;
          const vy = pos.startsWith("top") ? v.h - margin - size : margin;
          const u = toUser(p, vx, vy);
          stamp(p, label, { x: u.x, y: u.y, size, color: rgb(0, 0, 0), angle: u.angle });
        }
        return { files: [out(C.baseName(files[0].name) + "-numbered.pdf", await save(ctx, doc))], report: { numbered: k } };
      }
    },
    {
      id: "pdf.watermark_text", inputs: { min: 1, max: 1 },
      async run(ctx, files, params) {
        const { StandardFonts, rgb, degrees } = ctx.pdfLib;
        const doc = await C.loadPdf(ctx, files[0]);
        const text = String(params.text || "").trim().slice(0, 60);
        if (!text) throw new Err("BAD_INPUT", "Enter the watermark text.");
        const font = await doc.embedFont(StandardFonts.HelveticaBold);
        if (!encodable(font, text)) throw new Err("BAD_INPUT", "Watermark text can use English letters, digits and symbols only (Malayalam needs an embedded font — coming later).");
        const opacity = Math.min(1, Math.max(0.05, parseFloat(params.opacity) || 0.2));
        const angle = Math.max(-90, Math.min(90, parseFloat(params.angle == null ? 45 : params.angle)));
        const idx = parsePages(params.pages, doc.getPageCount());
        const pages = doc.getPages();
        const stamp = makeStamper(ctx.pdfLib, doc, font, opacity);
        for (const i of idx) {
          const p = pages[i], v = visualSize(p);
          const size = Math.min(160, Math.max(10, parseFloat(params.fontSize) || Math.min(v.w, v.h) / Math.max(4, text.length * 0.55)));
          const tw = font.widthOfTextAtSize(text, size), th = size * 0.7;
          const a = angle * Math.PI / 180;
          const vx = v.w / 2 - (tw / 2) * Math.cos(a) + (th / 2) * Math.sin(a);
          const vy = v.h / 2 - (tw / 2) * Math.sin(a) - (th / 2) * Math.cos(a);
          const u = toUser(p, vx, vy);
          stamp(p, text, { x: u.x, y: u.y, size, color: rgb(0.45, 0.45, 0.45), angle: u.angle + angle });
        }
        return { files: [out(C.baseName(files[0].name) + "-watermarked.pdf", await save(ctx, doc))], report: { pages: idx.length },
          warnings: [W("watermark_removable", "A text watermark is a visual mark only: it can be removed with editing software.")] };
      }
    },
    {
      id: "pdf.metadata_strip", inputs: { min: 1, max: 1 },
      async run(ctx, files) {
        const { PDFName, PDFRef } = ctx.pdfLib;
        const doc = await C.loadPdf(ctx, files[0]);
        const removed = [];
        const ctxo = doc.context;
        const dropRef = ref => { if (ref instanceof PDFRef) ctxo.delete(ref); };
        // Document information dictionary (Title, Author, Subject, Keywords, Creator, Producer, dates)
        const infoRef = ctxo.trailerInfo.Info;
        if (infoRef) {
          const info = ctxo.lookup(infoRef);
          if (info && info.keys) removed.push(...info.keys().map(k => k.asString().replace(/^\//, "")));
          dropRef(infoRef);
          ctxo.trailerInfo.Info = undefined;
        }
        // XMP metadata stream and app-private data, on the document and on every page
        // (a document-level /Info is non-standard but some producers write one into the catalog)
        const strip = (dict, where) => {
          for (const key of where ? ["Metadata", "PieceInfo"] : ["Metadata", "PieceInfo", "Info"]) {
            const v = dict.get(PDFName.of(key));
            if (v) { dropRef(v); dict.delete(PDFName.of(key)); removed.push(where + key); }
          }
        };
        strip(doc.catalog, "");
        doc.getPages().forEach((p, i) => strip(p.node, `page ${i + 1} `));
        return { files: [out(C.baseName(files[0].name) + "-clean.pdf", await save(ctx, doc))],
          report: { removed: [...new Set(removed)] },
          warnings: [W("not_redaction", "Text, images and comments inside the pages are not changed — only hidden document information is removed.")] };
      }
    },
    {
      id: "pdf.optimise_lossless", inputs: { min: 1, max: 1 },
      async run(ctx, files) {
        const doc = await C.loadPdf(ctx, files[0]);
        const bytes = await save(ctx, doc);
        const before = files[0].bytes.length;
        const smaller = bytes.length < before;
        return { files: [out(C.baseName(files[0].name) + "-optimised.pdf", smaller ? bytes : files[0].bytes)],
          report: { before, after: smaller ? bytes.length : before, savedPercent: smaller ? Math.round((1 - bytes.length / before) * 1000) / 10 : 0,
            note: smaller ? "Re-packed without changing any page content." : "Already compact — returned unchanged." } };
      }
    },
    {
      id: "pdf.inspect", inputs: { min: 1, max: 1 },
      async run(ctx, files) {
        const { PDFName } = ctx.pdfLib;
        const doc = await C.loadPdf(ctx, files[0]);
        const head = new TextDecoder("latin1").decode(files[0].bytes.slice(0, 16));
        const ver = (head.match(/%PDF-(\d\.\d)/) || [])[1] || null;
        const sizes = doc.getPages().map(p => {
          const { width, height } = p.getSize();
          return { wMm: Math.round(width / MM * 10) / 10, hMm: Math.round(height / MM * 10) / 10, rotate: p.getRotation().angle };
        });
        const f = features(ctx, doc);
        const info = {};
        for (const k of ["Title", "Author", "Subject", "Keywords", "Creator", "Producer"]) {
          const get = doc["get" + k];
          try { const v = get && get.call(doc); if (v) info[k] = String(v).slice(0, 200); } catch (e) { /* unreadable value */ }
        }
        const distinct = [...new Set(sizes.map(s => `${s.wMm}x${s.hMm}`))];
        return { files: [], report: { pdfVersion: ver, pages: sizes.length, bytes: files[0].bytes.length, pageSizes: sizes, distinctSizes: distinct,
          mixedSizes: distinct.length > 1, hasBookmarks: f.outlines, hasForm: f.acroform, tagged: f.structTree,
          hasXmpMetadata: !!doc.catalog.get(PDFName.of("Metadata")), info } };
      }
    }
  ];
  ops.forEach(C.register);
  if (typeof module === "object" && module.exports) module.exports = ops.map(o => o.id);
})(typeof globalThis !== "undefined" ? globalThis : this);
