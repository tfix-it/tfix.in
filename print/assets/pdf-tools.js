/* CLUTCHPRINT AI Client-Side PDF & Print Preparation Studio */
window.CPTools = (() => {
  const MM = 72 / 25.4;
  const PAPER_PTS = {
    A4: [210 * MM, 297 * MM],
    A3: [297 * MM, 420 * MM],
    Letter: [215.9 * MM, 279.4 * MM],
    Legal: [215.9 * MM, 355.6 * MM]
  };
  const PASS_MM = {
    p1: { label: "35 × 45 mm (Indian Passport / Visa)", w: 35, h: 45 },
    p2: { label: "51 × 51 mm (2 × 2 in US / OCI)", w: 51, h: 51 },
    p3: { label: "25 × 35 mm (Stamp Size)", w: 25, h: 35 },
    custom: { label: "Custom mm", w: 35, h: 45 }
  };
  const SHEET_MM = { "4x6": [101.6, 152.4], A4: [210, 297] };

  const TOOL_CATALOG = [
    { id: "merge", cat: "Organise", icon: "merge", title: "Merge PDFs", desc: "Join several PDFs into one, in your order." },
    { id: "split", cat: "Organise", icon: "split", title: "Split PDF", desc: "Cut one PDF into smaller files." },
    { id: "extract", cat: "Organise", icon: "extract", title: "Pick pages", desc: "Keep only the pages you need (e.g. 1-4, 8)." },
    { id: "delete", cat: "Organise", icon: "trash", title: "Delete pages", desc: "Remove pages you don't want (e.g. 2, 5-7)." },
    { id: "reorder", cat: "Organise", icon: "reorder", title: "Reorder pages", desc: "Change the page order or reverse it." },
    { id: "rotate", cat: "Organise", icon: "rotate", title: "Rotate pages", desc: "Turn all or some pages 90°, 180° or 270°." },

    { id: "compress", cat: "Optimise", icon: "compress", title: "Compress PDF", desc: "Make a large PDF smaller." },
    { id: "resize", cat: "Optimise", icon: "resize", title: "Change paper size", desc: "Fit pages to A4, A3, Letter or Legal." },
    { id: "blankclean", cat: "Optimise", icon: "fileX", title: "Remove blank pages", desc: "Find empty pages and remove them." },
    { id: "scanpdf", cat: "Optimise", icon: "sparkle", title: "Clean up a scan", desc: "Whiter background, darker text — clearer B&W prints." },

    { id: "img2pdf", cat: "Convert", icon: "image", title: "Photos to PDF", desc: "Turn photos into one A4 PDF." },
    { id: "pdf2jpg", cat: "Convert", icon: "fileImage", title: "PDF to JPG", desc: "Save PDF pages as images." },
    { id: "grayscale", cat: "Convert", icon: "grayscale", title: "Make it B&W", desc: "Turn a colour PDF into black & white." },

    { id: "nup", cat: "Print Preparation", icon: "grid", title: "Pages per sheet", desc: "Put 2, 4 or 6 pages on one sheet to save paper." },
    { id: "booklet", cat: "Print Preparation", icon: "book", title: "Booklet", desc: "Arrange pages to fold into a booklet." },
    { id: "crop", cat: "Print Preparation", icon: "crop", title: "Crop margins", desc: "Trim the edges of every page." },
    { id: "margins", cat: "Print Preparation", icon: "margin", title: "Margin check", desc: "See if anything will be cut off at the edges." },
    { id: "numbers", cat: "Print Preparation", icon: "numbers", title: "Page numbers", desc: "Add page numbers at the bottom." },
    { id: "watermark", cat: "Print Preparation", icon: "watermark", title: "Watermark", desc: "Add text such as DRAFT across pages." },
    { id: "cover", cat: "Print Preparation", icon: "file", title: "Cover page", desc: "Make a title page for an assignment or record." },

    { id: "passport", cat: "Photo Studio", icon: "passport", title: "Passport photos", desc: "35×45 mm and more, many on one sheet, with cut lines." },
    { id: "idcard", cat: "Photo Studio", icon: "idcard", title: "ID card copy", desc: "Front and back on one A4 page, real size." },
    { id: "photogrid", cat: "Photo Studio", icon: "photos", title: "Photo sheet", desc: "2 to 9 photos on one A4 sheet." },
    { id: "imgcrop", cat: "Photo Studio", icon: "portrait", title: "Crop & resize photo", desc: "Crop, resize and check print quality." },
    { id: "camera", cat: "Photo Studio", icon: "camera", title: "Scan with camera", desc: "Photograph pages and clean them up for printing." }
  ];

  const state = {
    cat: "All",
    search: "",
    activeTool: null,
    busy: false,
    output: null, // { name, mime, bytes, note, extraDownloads?: [{name, bytes, mime}] }
    signedWarning: "",
    mergeFiles: [],
    pass: { img: null, file: null, size: "p1", customW: 35, customH: 45, sheet: "4x6", copies: 0, cut: true, zoom: 1 },
    idFront: null,
    idBack: null,
    multiImgs: [],
    cropImg: null
  };

  let deps = null; // injected by app.js: { $, el, icon, loadPdfLib, loadPdfJs, addGeneratedFile, toast, t }

  function detectSignedPdf(bytes) {
    try {
      const sample = new TextDecoder("latin1").decode(bytes.subarray(0, Math.min(bytes.length, 262144)));
      const tail = bytes.length > 262144 ? new TextDecoder("latin1").decode(bytes.subarray(bytes.length - 262144)) : "";
      const hay = sample + "\n" + tail;
      return /\/ByteRange\s*\[/.test(hay) && /\/Type\s*\/Sig\b|\/SubFilter\s*\/adbe\.pkcs7/i.test(hay);
    } catch {
      return false;
    }
  }

  function safePdfName(raw, fallback) {
    const base = String(raw || "").replace(/\.pdf$/i, "").replace(/[^\w\- .()]+/g, "").trim().slice(0, 60) || fallback;
    return base + ".pdf";
  }

  function parsePageList(spec, maxPages) {
    const clean = String(spec || "").replace(/\s+/g, "");
    if (!clean) return null;
    if (!/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(clean)) return null;
    const out = [];
    for (const part of clean.split(",")) {
      const [a, b = a] = part.split("-").map(Number);
      if (a < 1 || b > maxPages || a > b || b - a > 2000) return null;
      for (let i = a; i <= b; i++) if (!out.includes(i)) out.push(i);
    }
    return out;
  }

  function formatBytes(b) {
    return b >= 1048576 ? (b / 1048576).toFixed(2) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB";
  }

  async function decodeImg(file) {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      const u = URL.createObjectURL(file);
      const im = new Image();
      im.src = u;
      try { await im.decode(); return im; }
      finally { setTimeout(() => URL.revokeObjectURL(u), 1500); }
    }
  }

  function imgDims(im) { return [im.naturalWidth || im.width, im.naturalHeight || im.height]; }

  function canvasToJpgBytes(canvas, quality = 0.86) {
    return new Promise((res, rej) => canvas.toBlob(
      b => b ? b.arrayBuffer().then(buf => res(new Uint8Array(buf)), rej) : rej(new Error("Canvas encode failed")),
      "image/jpeg",
      quality
    ));
  }

  function applyDocScanLut(ctx, w, h) {
    const img = ctx.getImageData(0, 0, w, h);
    const p = img.data;
    const hist = new Uint32Array(256);
    const n = w * h;
    for (let i = 0; i < p.length; i += 4) {
      const g = (p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000 | 0;
      p[i] = g;
      hist[g]++;
    }
    const pct = q => {
      let acc = 0;
      for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * q) return v; }
      return 255;
    };
    const lo = Math.min(pct(0.01), 90);
    const wp = Math.max(pct(0.80) - 12, lo + 40);
    const lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) {
      const x = Math.min(1, Math.max(0, (v - lo) / (wp - lo)));
      lut[v] = 255 * Math.pow(x, 1.55);
    }
    for (let i = 0; i < p.length; i += 4) {
      const g = lut[p[i]];
      p[i] = p[i + 1] = p[i + 2] = g;
    }
    ctx.putImageData(img, 0, 0);
  }

  function downloadBytes(bytes, name, mime) {
    const blob = new Blob([bytes], { type: mime || "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function loadPdfAndCheckSig(file, L) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const signed = detectSignedPdf(bytes);
    const doc = await L.PDFDocument.load(bytes);
    return { bytes, doc, signed };
  }

  async function embedPagesSafe(outDoc, pages) {
    const out = [];
    for (const pg of pages) {
      if (!pg || !pg.node || !pg.node.Contents()) {
        out.push(null);
        continue;
      }
      try { out.push(await outDoc.embedPage(pg)); }
      catch { out.push(null); }
    }
    return out;
  }

  /* ================= UI RENDERING ================= */
  /* Tool names and descriptions come from i18n.js (tool_<id>_t / _d); the English here is the fallback. */
  const toolTitle = item => { const k = "tool_" + item.id + "_t", v = deps.t(k); return v === k ? item.title : v; };
  const toolDesc = item => { const k = "tool_" + item.id + "_d", v = deps.t(k); return v === k ? item.desc : v; };
  const CAT_KEY = { "Organise": "catOrganise", "Optimise": "catOptimise", "Convert": "catConvert", "Print Preparation": "catPrint", "Photo Studio": "catPhoto" };

  /* Malayalam inside a tool: every text node, placeholder, label and option that matches the
     phrasebook (window.CPI18N_TOOLS_ML) is swapped, including messages added later (errors, results). */
  const isMl = () => document.documentElement.lang === "ml";
  function mlText(str) {
    const book = window.CPI18N_TOOLS_ML;
    if (!book || !str) return null;
    const trimmed = str.trim();
    if (!trimmed) return null;
    if (Object.prototype.hasOwnProperty.call(book.exact, trimmed)) return str.replace(trimmed, book.exact[trimmed]);
    for (const [re, out] of book.rules) if (re.test(trimmed)) return str.replace(trimmed, trimmed.replace(re, out));
    return null;
  }
  function translateTree(root) {
    if (!isMl() || !root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(n => { const v = mlText(n.nodeValue); if (v != null) n.nodeValue = v; });
    if (root.querySelectorAll) root.querySelectorAll("[placeholder],[aria-label]").forEach(e => {
      ["placeholder", "aria-label"].forEach(a => { const v = mlText(e.getAttribute(a) || ""); if (v != null) e.setAttribute(a, v); });
    });
  }
  let mlObserver = null;
  function watchWorkspace(host) {
    if (mlObserver || !window.MutationObserver) return;
    mlObserver = new MutationObserver(muts => {
      if (!isMl()) return;
      muts.forEach(m => {
        if (m.type === "characterData") { const v = mlText(m.target.nodeValue); if (v != null) m.target.nodeValue = v; }
        m.addedNodes && m.addedNodes.forEach(n => {
          if (n.nodeType === 3) { const v = mlText(n.nodeValue); if (v != null) n.nodeValue = v; }
          else if (n.nodeType === 1) translateTree(n);
        });
      });
    });
    mlObserver.observe(host, { childList: true, subtree: true, characterData: true });
  }

  function renderDirectory() {
    const { $, el, icon, t } = deps;
    const cats = [
      ["All", t("catAll")],
      ["Organise", t("catOrganise")],
      ["Optimise", t("catOptimise")],
      ["Convert", t("catConvert")],
      ["Print Preparation", t("catPrint")],
      ["Photo Studio", t("catPhoto")]
    ];
    $("#tools-cats").replaceChildren(...cats.map(([id, label]) =>
      el("button", {
        type: "button",
        class: "cat-tab",
        role: "tab",
        "aria-selected": String(state.cat === id),
        text: label,
        onclick: () => { state.cat = id; renderDirectory(); }
      })
    ));

    const q = state.search.trim().toLowerCase();
    const list = TOOL_CATALOG.filter(item =>
      (state.cat === "All" || item.cat === state.cat) &&
      (!q || [item.title, item.desc, item.cat, toolTitle(item), toolDesc(item), t(CAT_KEY[item.cat] || "")].some(x => String(x).toLowerCase().includes(q)))
    );

    if (!list.length) {
      $("#tools-grid").replaceChildren(el("p", { class: "text-secondary", text: t("tlNoMatch") }));
      return;
    }

    $("#tools-grid").replaceChildren(...list.map(item =>
      el("button", {
        type: "button",
        class: "tool-card",
        "data-tool": item.id,
        "aria-expanded": String(state.activeTool === item.id),
        onclick: () => {
          state.activeTool = item.id;
          state.output = null;
          state.signedWarning = "";
          renderDirectory();
          renderWorkspace();
          $("#tool-workspace").scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      },
        el("div", { class: "tool-card-top" },
          el("div", { class: "tool-icon-box" }, icon(item.icon, 19)),
          el("span", { class: "badge badge-neutral", text: t(CAT_KEY[item.cat] || "catAll") })
        ),
        el("div", {},
          el("h3", { class: "tool-title", text: toolTitle(item) }),
          el("p", { class: "tool-desc", text: toolDesc(item) })
        )
      )
    ));
  }

  function renderOutputBox() {
    const { el, icon, t, addGeneratedFile } = deps;
    const out = state.output;
    if (!out) return null;
    const isPdf = (out.mime || "").includes("pdf") || out.name.toLowerCase().endsWith(".pdf");
    const extras = (out.extraDownloads || []).map(part =>
      el("button", {
        type: "button",
        class: "btn btn-ghost",
        onclick: () => downloadBytes(part.bytes, part.name, part.mime)
      }, icon("file", 16), el("span", { text: part.name + " (" + formatBytes(part.bytes.length) + ")" }))
    );

    return el("div", { class: "alert-banner alert-ok", style: "flex-direction:column; gap:10px; margin-top:14px;" },
      el("div", { style: "display:flex; flex-wrap:wrap; justify-content:space-between; width:100%; gap:8px;" },
        el("strong", { text: out.name + " · " + formatBytes(out.bytes.length) }),
        out.note ? el("span", { style: "font-size:12.5px;", text: out.note }) : null
      ),
      extras.length ? el("div", { style: "display:flex; flex-wrap:wrap; gap:8px;" }, ...extras) : null,
      el("div", { style: "display:flex; flex-wrap:wrap; gap:10px;" },
        el("button", {
          type: "button",
          class: "btn btn-primary",
          onclick: () => downloadBytes(out.bytes, out.name, out.mime)
        }, icon("file", 17), el("span", { text: t("tlDownload") })),
        isPdf ? el("button", {
          type: "button",
          class: "btn btn-secondary",
          onclick: () => addGeneratedFile(out.bytes, out.name, out.printHint || {})
        }, icon("printer", 17), el("span", { text: t("tlSendPrint") })) : null,
        (out.extraDownloads && out.extraDownloads.length && isPdf) ? el("button", {
          type: "button",
          class: "btn btn-ghost",
          onclick: () => out.extraDownloads.forEach(p => addGeneratedFile(p.bytes, p.name, {}))
        }, el("span", { text: "Add all parts to Print Order" })) : null
      )
    );
  }

  function renderWorkspace() {
    const { $, el, icon, loadPdfLib, loadPdfJs, t } = deps;
    const host = $("#tool-workspace");
    host.hidden = !state.activeTool;
    if (!state.activeTool) { host.replaceChildren(); return; }
    const def = TOOL_CATALOG.find(x => x.id === state.activeTool) || TOOL_CATALOG[0];

    const statusBox = el("div", { class: "alert-banner alert-error", hidden: true });
    const sigBox = el("div", { class: "alert-banner alert-warn", hidden: !state.signedWarning },
      el("span", { text: state.signedWarning })
    );
    const outHost = el("div", {}, renderOutputBox());

    const showErr = m => { statusBox.textContent = m; statusBox.hidden = !m; };
    const setOut = (o, sigFileName) => {
      state.output = o;
      if (sigFileName) state.signedWarning = t("tlSignWarn", { f: sigFileName });
      sigBox.textContent = state.signedWarning;
      sigBox.hidden = !state.signedWarning;
      outHost.replaceChildren(renderOutputBox() || "");
    };
    const exec = async fn => {
      if (state.busy) return;
      state.busy = true; showErr("");
      try { await fn(); }
      catch (err) { showErr((err && err.message) || t("tlLibFail")); }
      finally { state.busy = false; }
    };

    const body = el("div", { style: "margin-top:14px;" });
    const singlePdfInput = () => el("input", { type: "file", accept: "application/pdf,.pdf", class: "input-field" });

    if (def.id === "merge") {
      const inp = el("input", { type: "file", accept: "application/pdf,.pdf", multiple: true, hidden: true });
      const listEl = el("ul", { class: "file-list" });
      const nameIn = el("input", { class: "input-field", type: "text", value: "merged-document", placeholder: "Output filename" });
      const drawMergeList = () => {
        listEl.replaceChildren(...state.mergeFiles.map((item, idx) =>
          el("li", { class: "file-card", style: "display:flex;align-items:center;justify-content:space-between;gap:10px;" },
            el("div", { style: "min-width:0;" },
              el("p", { class: "file-name", text: (idx + 1) + ". " + item.file.name }),
              el("p", { class: "file-meta", text: formatBytes(item.file.size) + (item.signed ? " · Signed PDF" : "") })
            ),
            el("div", { class: "file-actions" },
              el("button", { type: "button", class: "icon-btn", disabled: idx === 0, "aria-label": "Move up", onclick: () => { const tmp = state.mergeFiles[idx - 1]; state.mergeFiles[idx - 1] = item; state.mergeFiles[idx] = tmp; drawMergeList(); } }, icon("up", 16)),
              el("button", { type: "button", class: "icon-btn", disabled: idx === state.mergeFiles.length - 1, "aria-label": "Move down", onclick: () => { const tmp = state.mergeFiles[idx + 1]; state.mergeFiles[idx + 1] = item; state.mergeFiles[idx] = tmp; drawMergeList(); } }, icon("down", 16)),
              el("button", { type: "button", class: "icon-btn", "aria-label": "Remove", onclick: () => { state.mergeFiles.splice(idx, 1); drawMergeList(); } }, icon("trash", 16))
            )
          )
        ));
      };
      inp.addEventListener("change", () => exec(async () => {
        for (const f of inp.files) {
          const bytes = new Uint8Array(await f.arrayBuffer());
          state.mergeFiles.push({ file: f, bytes, signed: detectSignedPdf(bytes) });
        }
        inp.value = "";
        drawMergeList();
      }));
      drawMergeList();
      body.append(
        inp,
        el("div", { style: "display:flex;flex-wrap:wrap;gap:10px;align-items:end;" },
          el("button", { type: "button", class: "btn btn-secondary", onclick: () => inp.click() }, icon("upload", 17), el("span", { text: "Add PDF files" })),
          el("div", { style: "flex:1 1 200px;" }, el("label", { class: "field-label", text: "Output PDF Name" }), nameIn)
        ),
        listEl,
        el("div", { style: "margin-top:14px;" },
          el("button", { type: "button", class: "btn btn-primary", text: "Merge Selected PDFs", onclick: () => exec(async () => {
            if (state.mergeFiles.length < 2) throw new Error("Select at least 2 PDF files to merge.");
            const L = await loadPdfLib();
            const out = await L.PDFDocument.create();
            let anySigned = "";
            for (const item of state.mergeFiles) {
              if (item.signed && !anySigned) anySigned = item.file.name;
              const src = await L.PDFDocument.load(item.bytes);
              const copied = await out.copyPages(src, src.getPageIndices());
              copied.forEach(p => out.addPage(p));
            }
            const outBytes = await out.save();
            setOut({ name: safePdfName(nameIn.value, "merged-document"), mime: "application/pdf", bytes: outBytes, note: "Merged " + state.mergeFiles.length + " PDFs (" + out.getPageCount() + " pages)" }, anySigned);
          }) })
        )
      );
    }

    else if (def.id === "split") {
      const fIn = singlePdfInput();
      const chunkIn = el("input", { type: "number", min: "1", max: "200", value: "1", class: "input-field" });
      body.append(
        el("div", { class: "form-grid-2" },
          el("div", {}, el("label", { class: "field-label", text: "Source PDF" }), fIn),
          el("div", {}, el("label", { class: "field-label", text: "Pages per Split File" }), chunkIn)
        ),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: "Split PDF", onclick: () => exec(async () => {
          const f = fIn.files[0]; if (!f) throw new Error("Please select a PDF file.");
          const step = Math.max(1, parseInt(chunkIn.value, 10) || 1);
          const L = await loadPdfLib();
          const { doc, signed } = await loadPdfAndCheckSig(f, L);
          const total = doc.getPageCount();
          const parts = [];
          for (let i = 0; i < total; i += step) {
            const sub = await L.PDFDocument.create();
            const end = Math.min(total, i + step);
            const idxs = []; for (let p = i; p < end; p++) idxs.push(p);
            (await sub.copyPages(doc, idxs)).forEach(pg => sub.addPage(pg));
            const b = await sub.save();
            parts.push({ name: safePdfName(f.name.replace(/\.pdf$/i, "") + "-p" + (i + 1) + "-" + end, "split"), bytes: b, mime: "application/pdf" });
          }
          setOut({ ...parts[0], extraDownloads: parts.slice(1), note: "Created " + parts.length + " split PDFs from " + total + " pages" }, signed ? f.name : "");
        }) })
      );
    }

    else if (def.id === "extract" || def.id === "delete") {
      const fIn = singlePdfInput();
      const rangeIn = el("input", { type: "text", class: "input-field", placeholder: def.id === "extract" ? "Pages to keep: e.g. 1-3, 6" : "Pages to remove: e.g. 2, 5-7" });
      body.append(
        el("div", { class: "form-grid-2" },
          el("div", {}, el("label", { class: "field-label", text: "Source PDF" }), fIn),
          el("div", {}, el("label", { class: "field-label", text: def.id === "extract" ? "Pages to Extract" : "Pages to Delete" }), rangeIn)
        ),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: toolTitle(def), onclick: () => exec(async () => {
          const f = fIn.files[0]; if (!f) throw new Error("Please select a PDF file.");
          const L = await loadPdfLib();
          const { doc, signed } = await loadPdfAndCheckSig(f, L);
          const total = doc.getPageCount();
          const sel = parsePageList(rangeIn.value, total);
          if (!sel) throw new Error("Enter valid page numbers between 1 and " + total + ".");
          const keep = def.id === "extract"
            ? sel.map(n => n - 1)
            : doc.getPageIndices().filter(i => !sel.includes(i + 1));
          if (!keep.length) throw new Error("Resulting PDF must contain at least 1 page.");
          const out = await L.PDFDocument.create();
          (await out.copyPages(doc, keep)).forEach(p => out.addPage(p));
          const bytes = await out.save();
          setOut({ name: safePdfName((def.id === "extract" ? "extracted-" : "edited-") + f.name, "output"), mime: "application/pdf", bytes, note: keep.length + " of " + total + " pages kept" }, signed ? f.name : "");
        }) })
      );
    }

    else if (def.id === "reorder") {
      const fIn = singlePdfInput();
      const seqIn = el("input", { type: "text", class: "input-field", placeholder: "e.g. 3, 1, 2, 4 or leave blank & click Reverse" });
      const infoLbl = el("p", { class: "file-meta", text: "" });
      let cachedCount = 0;
      fIn.addEventListener("change", () => exec(async () => {
        const f = fIn.files[0]; if (!f) return;
        const L = await loadPdfLib();
        const { doc } = await loadPdfAndCheckSig(f, L);
        cachedCount = doc.getPageCount();
        infoLbl.textContent = "Detected " + cachedCount + " pages. Enter comma-separated page numbers.";
        seqIn.value = Array.from({ length: cachedCount }, (_, i) => i + 1).join(",");
      }));
      const runReorder = reverse => exec(async () => {
        const f = fIn.files[0]; if (!f) throw new Error("Please select a PDF file.");
        const L = await loadPdfLib();
        const { doc, signed } = await loadPdfAndCheckSig(f, L);
        const total = doc.getPageCount();
        let order;
        if (reverse) {
          order = Array.from({ length: total }, (_, i) => total - 1 - i);
        } else {
          const parsed = seqIn.value.split(",").map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n));
          if (!parsed.length || parsed.some(n => n < 1 || n > total)) throw new Error("Specify valid page numbers between 1 and " + total + ".");
          order = parsed.map(n => n - 1);
        }
        const out = await L.PDFDocument.create();
        (await out.copyPages(doc, order)).forEach(p => out.addPage(p));
        setOut({ name: safePdfName("reordered-" + f.name, "reordered"), mime: "application/pdf", bytes: await out.save(), note: order.length + " pages ordered" }, signed ? f.name : "");
      });
      body.append(
        el("div", { class: "form-grid-2" },
          el("div", {}, el("label", { class: "field-label", text: "Source PDF" }), fIn, infoLbl),
          el("div", {}, el("label", { class: "field-label", text: "Page Order Sequence" }), seqIn)
        ),
        el("div", { style: "display:flex;flex-wrap:wrap;gap:10px;margin-top:14px;" },
          el("button", { type: "button", class: "btn btn-primary", text: "Apply Custom Order", onclick: () => runReorder(false) }),
          el("button", { type: "button", class: "btn btn-secondary", text: "Reverse All Pages", onclick: () => runReorder(true) })
        )
      );
    }

    else if (def.id === "rotate") {
      const fIn = singlePdfInput();
      const angleSel = el("select", { class: "select-field" },
        el("option", { value: "90", text: "90° Clockwise" }),
        el("option", { value: "180", text: "180° Flip" }),
        el("option", { value: "270", text: "90° Counter-Clockwise (270°)" })
      );
      const rangeIn = el("input", { type: "text", class: "input-field", placeholder: "Leave blank for all pages (or e.g. 1, 3-5)" });
      body.append(
        el("div", { class: "form-grid-2" },
          el("div", {}, el("label", { class: "field-label", text: "Source PDF" }), fIn),
          el("div", {}, el("label", { class: "field-label", text: "Rotation Angle" }), angleSel)
        ),
        el("div", { style: "margin-top:10px;" }, el("label", { class: "field-label", text: "Target Pages (Optional)" }), rangeIn),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: "Rotate Pages", onclick: () => exec(async () => {
          const f = fIn.files[0]; if (!f) throw new Error("Please select a PDF file.");
          const L = await loadPdfLib();
          const { doc, signed } = await loadPdfAndCheckSig(f, L);
          const total = doc.getPageCount();
          const targets = rangeIn.value.trim() ? parsePageList(rangeIn.value, total) : Array.from({ length: total }, (_, i) => i + 1);
          if (!targets) throw new Error("Enter valid page numbers between 1 and " + total + ".");
          const deg = parseInt(angleSel.value, 10);
          targets.forEach(p => {
            const pg = doc.getPage(p - 1);
            pg.setRotation(L.degrees((pg.getRotation().angle + deg) % 360));
          });
          setOut({ name: safePdfName("rotated-" + f.name, "rotated"), mime: "application/pdf", bytes: await doc.save(), note: "Rotated " + targets.length + " page(s) by " + deg + "°" }, signed ? f.name : "");
        }) })
      );
    }

    else if (def.id === "compress" || def.id === "grayscale") {
      const fIn = singlePdfInput();
      const preset = el("select", { class: "select-field" },
        el("option", { value: "1.45|0.65", text: "Balanced Print Quality (110 DPI JPEG)" }),
        el("option", { value: "2.0|0.76", text: "High Print Clarity (150 DPI JPEG)" }),
        el("option", { value: "1.15|0.50", text: "Maximum Size Reduction (90 DPI JPEG)" })
      );
      body.append(
        el("p", { class: "tool-desc", text: def.id === "compress" ? "Renders pages cleanly via PDF.js and re-encodes raster streams locally. If an already lightweight text PDF grows larger, conversion stops instead of bloating the file." : "Renders every page in monochrome grayscale for accurate B&W contrast prior to printing." }),
        el("div", { class: "form-grid-2", style: "margin-top:12px;" },
          el("div", {}, el("label", { class: "field-label", text: "Source PDF" }), fIn),
          def.id === "compress" ? el("div", {}, el("label", { class: "field-label", text: "Compression Profile" }), preset) : null
        ),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: toolTitle(def), onclick: () => exec(async () => {
          const f = fIn.files[0]; if (!f) throw new Error("Please select a PDF file.");
          const rawBytes = new Uint8Array(await f.arrayBuffer());
          const origLen = rawBytes.length;
          const signed = detectSignedPdf(rawBytes);
          const [pdfjs, L] = await Promise.all([loadPdfJs(), loadPdfLib()]);
          const pdfDoc = await pdfjs.getDocument({ data: rawBytes.slice() }).promise;
          const out = await L.PDFDocument.create();
          const [scaleStr, qStr] = def.id === "compress" ? preset.value.split("|") : ["2.0", "0.82"];
          const scale = parseFloat(scaleStr), q = parseFloat(qStr);
          const c = document.createElement("canvas");
          const ctx = c.getContext("2d", { willReadFrequently: true });

          for (let i = 1; i <= pdfDoc.numPages; i++) {
            const page = await pdfDoc.getPage(i);
            const v0 = page.getViewport({ scale: 1 });
            const v = page.getViewport({ scale });
            c.width = Math.max(1, Math.round(v.width));
            c.height = Math.max(1, Math.round(v.height));
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, c.width, c.height);
            await page.render({ canvasContext: ctx, viewport: v }).promise;
            if (def.id === "grayscale") {
              const id = ctx.getImageData(0, 0, c.width, c.height);
              const d = id.data;
              for (let k = 0; k < d.length; k += 4) {
                const g = (d[k] * 0.299 + d[k + 1] * 0.587 + d[k + 2] * 0.114) | 0;
                d[k] = d[k + 1] = d[k + 2] = g;
              }
              ctx.putImageData(id, 0, 0);
            }
            const jpg = await out.embedJpg(await canvasToJpgBytes(c, q));
            out.addPage([v0.width, v0.height]).drawImage(jpg, { x: 0, y: 0, width: v0.width, height: v0.height });
            page.cleanup();
          }
          pdfDoc.destroy();
          const outBytes = await out.save();
          if (def.id === "compress" && outBytes.length >= origLen) {
            throw new Error("This PDF is already small (" + formatBytes(origLen) + ") — compressing would make it bigger. You can print it as it is.");
          }
          const delta = origLen > outBytes.length ? " (" + Math.round((1 - outBytes.length / origLen) * 100) + "% smaller)" : "";
          setOut({
            name: safePdfName((def.id === "compress" ? "compressed-" : "grayscale-") + f.name, "output"),
            mime: "application/pdf",
            bytes: outBytes,
            printHint: def.id === "grayscale" ? { color: false } : {},
            note: formatBytes(origLen) + " → " + formatBytes(outBytes.length) + delta
          }, signed ? f.name : "");
        }) })
      );
    }

    else if (def.id === "scanpdf") {
      const fIn = singlePdfInput();
      body.append(
        el("p", { class: "tool-desc", text: "Applies adaptive monochrome threshold normalization to darkened scanned PDFs locally (ideal for lecture notes or photographed documents)." }),
        el("div", { style: "margin-top:10px;" }, el("label", { class: "field-label", text: "Scanned Source PDF" }), fIn),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: "Clean Scanned PDF", onclick: () => exec(async () => {
          const f = fIn.files[0]; if (!f) throw new Error("Please select a PDF file.");
          const rawBytes = new Uint8Array(await f.arrayBuffer());
          const origLen = rawBytes.length;
          const signed = detectSignedPdf(rawBytes);
          const [pdfjs, L] = await Promise.all([loadPdfJs(), loadPdfLib()]);
          const pdfDoc = await pdfjs.getDocument({ data: rawBytes.slice() }).promise;
          const out = await L.PDFDocument.create();
          const c = document.createElement("canvas"), ctx = c.getContext("2d", { willReadFrequently: true });
          for (let i = 1; i <= pdfDoc.numPages; i++) {
            const pg = await pdfDoc.getPage(i), v0 = pg.getViewport({ scale: 1 }), v = pg.getViewport({ scale: 2.0 });
            c.width = Math.round(v.width); c.height = Math.round(v.height);
            ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
            await pg.render({ canvasContext: ctx, viewport: v }).promise;
            applyDocScanLut(ctx, c.width, c.height);
            const jpg = await out.embedJpg(await canvasToJpgBytes(c, 0.84));
            out.addPage([v0.width, v0.height]).drawImage(jpg, { x: 0, y: 0, width: v0.width, height: v0.height });
            pg.cleanup();
          }
          pdfDoc.destroy();
          setOut({ name: safePdfName("cleaned-scan-" + f.name, "cleaned-scan"), mime: "application/pdf", bytes: await out.save(), printHint: { color: false }, note: out.getPageCount() + " scanned page(s) whitened & contrasted" }, signed ? f.name : "");
        }) })
      );
    }

    else if (def.id === "resize") {
      const fIn = singlePdfInput();
      const targetSel = el("select", { class: "select-field" },
        el("option", { value: "A4", text: "A4 (210 × 297 mm)" }),
        el("option", { value: "A3", text: "A3 (297 × 420 mm)" }),
        el("option", { value: "Letter", text: "US Letter (8.5 × 11 in)" }),
        el("option", { value: "Legal", text: "US Legal (8.5 × 14 in)" })
      );
      body.append(
        el("div", { class: "form-grid-2" },
          el("div", {}, el("label", { class: "field-label", text: "Source PDF" }), fIn),
          el("div", {}, el("label", { class: "field-label", text: "Target Standard Paper" }), targetSel)
        ),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: "Resize All Pages", onclick: () => exec(async () => {
          const f = fIn.files[0]; if (!f) throw new Error("Please select a PDF file.");
          const L = await loadPdfLib();
          const { doc, signed } = await loadPdfAndCheckSig(f, L);
          const [tw, th] = PAPER_PTS[targetSel.value];
          const out = await L.PDFDocument.create();
          const embedded = await embedPagesSafe(out, doc.getPages());
          for (const ep of embedded) {
            const p = out.addPage([tw, th]);
            if (!ep) continue;
            const s = Math.min(tw / ep.width, th / ep.height);
            const dw = ep.width * s, dh = ep.height * s;
            p.drawPage(ep, { x: (tw - dw) / 2, y: (th - dh) / 2, width: dw, height: dh });
          }
          setOut({ name: safePdfName(targetSel.value.toLowerCase() + "-" + f.name, "resized"), mime: "application/pdf", bytes: await out.save(), note: embedded.length + " pages scaled to " + targetSel.value }, signed ? f.name : "");
        }) })
      );
    }

    else if (def.id === "blankclean") {
      const fIn = singlePdfInput();
      body.append(
        el("div", {}, el("label", { class: "field-label", text: "Source PDF" }), fIn),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: "Detect & Remove Blank Pages", onclick: () => exec(async () => {
          const f = fIn.files[0]; if (!f) throw new Error("Please select a PDF file.");
          const rawBytes = new Uint8Array(await f.arrayBuffer());
          const origLen = rawBytes.length;
          const signed = detectSignedPdf(rawBytes);
          const [pdfjs, L] = await Promise.all([loadPdfJs(), loadPdfLib()]);
          const pdfDoc = await pdfjs.getDocument({ data: rawBytes.slice() }).promise;
          const blanks = [];
          const c = document.createElement("canvas");
          const ctx = c.getContext("2d", { willReadFrequently: true });
          for (let i = 1; i <= pdfDoc.numPages; i++) {
            const pg = await pdfDoc.getPage(i);
            const v0 = pg.getViewport({ scale: 1 });
            const v = pg.getViewport({ scale: 72 / Math.max(1, v0.width) });
            c.width = Math.max(1, Math.round(v.width)); c.height = Math.max(1, Math.round(v.height));
            ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
            await pg.render({ canvasContext: ctx, viewport: v }).promise;
            const d = ctx.getImageData(0, 0, c.width, c.height).data;
            let ink = 0;
            for (let k = 0; k < d.length; k += 4) if (Math.min(d[k], d[k + 1], d[k + 2]) < 235) ink++;
            if (ink / (c.width * c.height) < 0.0015) blanks.push(i);
            pg.cleanup();
          }
          pdfDoc.destroy();
          if (!blanks.length) throw new Error("No blank pages detected across all pages.");
          const src = await L.PDFDocument.load(rawBytes);
          const keep = src.getPageIndices().filter(idx => !blanks.includes(idx + 1));
          if (!keep.length) throw new Error("All pages appear blank — aborted cleanup.");
          const out = await L.PDFDocument.create();
          (await out.copyPages(src, keep)).forEach(p => out.addPage(p));
          setOut({ name: safePdfName("cleaned-" + f.name, "cleaned"), mime: "application/pdf", bytes: await out.save(), note: "Removed " + blanks.length + " blank page(s): " + blanks.join(", ") }, signed ? f.name : "");
        }) })
      );
    }

    else if (def.id === "pdf2jpg") {
      const fIn = singlePdfInput();
      const dpiSel = el("select", { class: "select-field" },
        el("option", { value: "2.0", text: "150 DPI (Web & Screen Sharing)" }),
        el("option", { value: "3.0", text: "220 DPI (Print Quality)" })
      );
      body.append(
        el("div", { class: "form-grid-2" },
          el("div", {}, el("label", { class: "field-label", text: "Source PDF (max 15 pages recommended)" }), fIn),
          el("div", {}, el("label", { class: "field-label", text: "Export Resolution" }), dpiSel)
        ),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: "Convert PDF to JPG", onclick: () => exec(async () => {
          const f = fIn.files[0]; if (!f) throw new Error("Please select a PDF file.");
          const pdfjs = await loadPdfJs();
          const rawBytes = new Uint8Array(await f.arrayBuffer());
          const signed = detectSignedPdf(rawBytes);
          const doc = await pdfjs.getDocument({ data: rawBytes }).promise;
          const scale = parseFloat(dpiSel.value);
          const imgs = [];
          const c = document.createElement("canvas"), ctx = c.getContext("2d");
          for (let i = 1; i <= Math.min(doc.numPages, 25); i++) {
            const p = await doc.getPage(i), v = p.getViewport({ scale });
            c.width = Math.round(v.width); c.height = Math.round(v.height);
            ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
            await p.render({ canvasContext: ctx, viewport: v }).promise; p.cleanup();
            imgs.push({ name: f.name.replace(/\.pdf$/i, "") + "-page-" + i + ".jpg", bytes: await canvasToJpgBytes(c, 0.9), mime: "image/jpeg" });
          }
          doc.destroy();
          setOut({ ...imgs[0], extraDownloads: imgs.slice(1), note: imgs.length + " JPEG image(s) rendered" }, signed ? f.name : "");
        }) })
      );
    }

    else if (def.id === "img2pdf" || def.id === "camera") {
      const inp = el("input", { type: "file", accept: "image/*", multiple: true, class: "input-field" });
      if (def.id === "camera") inp.setAttribute("capture", "environment");
      const scanChk = el("input", { type: "checkbox", checked: true });
      const marginChk = el("input", { type: "checkbox", checked: true });
      const outName = el("input", { type: "text", class: "input-field", value: def.id === "camera" ? "scanned-document" : "photos-document" });
      const camCaptured = [];
      const camList = el("p", { class: "file-meta", text: "" });

      let camArea = null;
      if (def.id === "camera" && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        const video = el("video", { autoplay: true, playsinline: true, style: "width:100%;max-height:260px;border-radius:10px;background:#000;display:none;" });
        const startCam = el("button", { type: "button", class: "btn btn-ghost", text: "Open Live Viewfinder" });
        const snapBtn = el("button", { type: "button", class: "btn btn-secondary", text: "Capture Page", hidden: true });
        let stream = null;
        startCam.addEventListener("click", async () => {
          try {
            stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
            video.srcObject = stream;
            video.style.display = "block";
            snapBtn.hidden = false;
            startCam.hidden = true;
          } catch { showErr("Camera permission unavailable — use the standard photo/camera picker above."); }
        });
        snapBtn.addEventListener("click", () => {
          const vc = document.createElement("canvas");
          vc.width = video.videoWidth || 1280; vc.height = video.videoHeight || 960;
          vc.getContext("2d").drawImage(video, 0, 0, vc.width, vc.height);
          vc.toBlob(blob => {
            if (!blob) return;
            camCaptured.push(new File([blob], "scan-page-" + (camCaptured.length + 1) + ".jpg", { type: "image/jpeg" }));
            camList.textContent = camCaptured.length + " viewfinder capture(s) ready.";
          }, "image/jpeg", 0.92);
        });
        camArea = el("div", { style: "margin-top:10px;display:flex;flex-direction:column;gap:8px;" }, startCam, video, snapBtn, camList);
      }

      body.append(
        el("div", { class: "form-grid-2" },
          el("div", {}, el("label", { class: "field-label", text: def.id === "camera" ? "Capture / Choose Document Photos" : "Select JPG / PNG Images" }), inp),
          el("div", {}, el("label", { class: "field-label", text: "Output PDF Name" }), outName)
        ),
        ...(camArea ? [camArea] : []),
        el("div", { style: "display:flex;flex-wrap:wrap;gap:16px;margin-top:12px;" },
          el("label", { style: "display:inline-flex;align-items:center;gap:8px;min-height:44px;" }, scanChk, el("span", { text: "Clean B&W contrast filter (Scan look)" })),
          el("label", { style: "display:inline-flex;align-items:center;gap:8px;min-height:44px;" }, marginChk, el("span", { text: "10 mm safe page margin" }))
        ),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:12px;", text: "Build PDF", onclick: () => exec(async () => {
          const sources = [...inp.files, ...camCaptured];
          if (!sources.length) throw new Error("Select or capture at least one image.");
          const L = await loadPdfLib(), out = await L.PDFDocument.create();
          const c = document.createElement("canvas"), ctx = c.getContext("2d", { willReadFrequently: true });
          for (const file of sources) {
            const im = await decodeImg(file);
            const [w0, h0] = imgDims(im), k = Math.min(1, 2000 / Math.max(w0, h0));
            c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
            ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(im, 0, 0, c.width, c.height);
            if (im.close) im.close();
            if (scanChk.checked) applyDocScanLut(ctx, c.width, c.height);
            const jpg = await out.embedJpg(await canvasToJpgBytes(c, scanChk.checked ? 0.82 : 0.88));
            const land = c.width > c.height;
            const pw = (land ? 297 : 210) * MM, ph = (land ? 210 : 297) * MM, m = marginChk.checked ? 10 * MM : 0;
            const s = Math.min((pw - 2 * m) / c.width, (ph - 2 * m) / c.height), dw = c.width * s, dh = c.height * s;
            out.addPage([pw, ph]).drawImage(jpg, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
          }
          setOut({ name: safePdfName(outName.value, "photos-document"), mime: "application/pdf", bytes: await out.save(), printHint: scanChk.checked ? { color: false } : {}, note: sources.length + " page(s) compiled" });
        }) })
      );
    }

    else if (def.id === "nup") {
      const fIn = singlePdfInput();
      const ppsSel = el("select", { class: "select-field" },
        el("option", { value: "2", text: "2 pages per A4 sheet" }),
        el("option", { value: "4", text: "4 pages per A4 sheet" }),
        el("option", { value: "6", text: "6 pages per A4 sheet" })
      );
      body.append(
        el("div", { class: "form-grid-2" },
          el("div", {}, el("label", { class: "field-label", text: "Source PDF" }), fIn),
          el("div", {}, el("label", { class: "field-label", text: "Pages per Sheet" }), ppsSel)
        ),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: "Generate N-up PDF", onclick: () => exec(async () => {
          const f = fIn.files[0]; if (!f) throw new Error("Please select a PDF file.");
          const L = await loadPdfLib();
          const { doc, signed } = await loadPdfAndCheckSig(f, L);
          const n = parseInt(ppsSel.value, 10);
          const cols = n === 2 ? 1 : 2, rows = n === 2 ? 2 : n / 2;
          const out = await L.PDFDocument.create();
          const [pw, ph] = PAPER_PTS.A4;
          const embedded = await embedPagesSafe(out, doc.getPages());
          const cw = pw / cols, ch = ph / rows, pad = 10;
          for (let i = 0; i < embedded.length; i += n) {
            const sheet = out.addPage([pw, ph]);
            for (let k = 0; k < n && i + k < embedded.length; k++) {
              const ep = embedded[i + k];
              if (!ep) continue;
              const col = k % cols, row = Math.floor(k / cols);
              const x0 = col * cw + pad, y0 = ph - (row + 1) * ch + pad;
              const s = Math.min((cw - 2 * pad) / ep.width, (ch - 2 * pad) / ep.height);
              const dw = ep.width * s, dh = ep.height * s;
              sheet.drawPage(ep, { x: x0 + (cw - 2 * pad - dw) / 2, y: y0 + (ch - 2 * pad - dh) / 2, width: dw, height: dh });
            }
          }
          setOut({ name: safePdfName(n + "up-" + f.name, "nup"), mime: "application/pdf", bytes: await out.save(), note: embedded.length + " pages imposed into " + out.getPageCount() + " A4 sheets" }, signed ? f.name : "");
        }) })
      );
    }

    else if (def.id === "booklet") {
      const fIn = singlePdfInput();
      body.append(
        el("p", { class: "tool-desc", text: "Reorders pages into folded saddle-stitch 2-up signature pairs on A4 Landscape (auto-padding blank backs when page count is not a multiple of 4). Print double-sided (short-edge flip)." }),
        el("div", { style: "margin-top:10px;" }, el("label", { class: "field-label", text: "Source PDF" }), fIn),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: "Build Booklet PDF", onclick: () => exec(async () => {
          const f = fIn.files[0]; if (!f) throw new Error("Please select a PDF file.");
          const L = await loadPdfLib();
          const { doc, signed } = await loadPdfAndCheckSig(f, L);
          const out = await L.PDFDocument.create();
          const embedded = await embedPagesSafe(out, doc.getPages());
          const total = Math.ceil(embedded.length / 4) * 4;
          const sw = 297 * MM, sh = 210 * MM, half = sw / 2, pad = 12;
          const drawSlot = (sheet, idx, xOff) => {
            if (idx >= embedded.length) return;
            const ep = embedded[idx];
            if (!ep) return;
            const s = Math.min((half - 2 * pad) / ep.width, (sh - 2 * pad) / ep.height);
            const dw = ep.width * s, dh = ep.height * s;
            sheet.drawPage(ep, { x: xOff + (half - dw) / 2, y: (sh - dh) / 2, width: dw, height: dh });
          };
          for (let s = 0; s < total / 4; s++) {
            const front = out.addPage([sw, sh]);
            drawSlot(front, total - 1 - 2 * s, 0);
            drawSlot(front, 2 * s, half);
            const back = out.addPage([sw, sh]);
            drawSlot(back, 2 * s + 1, 0);
            drawSlot(back, total - 2 - 2 * s, half);
          }
          setOut({ name: safePdfName("booklet-" + f.name, "booklet"), mime: "application/pdf", bytes: await out.save(), printHint: { doubleside: true }, note: embedded.length + " pages imposed into " + out.getPageCount() + " A4 landscape sides" }, signed ? f.name : "");
        }) })
      );
    }

    else if (def.id === "crop") {
      const fIn = singlePdfInput();
      const topIn = el("input", { type: "number", value: "10", min: "0", max: "80", class: "input-field" });
      const sideIn = el("input", { type: "number", value: "10", min: "0", max: "80", class: "input-field" });
      body.append(
        el("div", { class: "form-grid-2" },
          el("div", {}, el("label", { class: "field-label", text: "Source PDF" }), fIn),
          el("div", { class: "form-grid-2" },
            el("div", {}, el("label", { class: "field-label", text: "Top/Bottom Trim (mm)" }), topIn),
            el("div", {}, el("label", { class: "field-label", text: "Left/Right Trim (mm)" }), sideIn)
          )
        ),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: "Crop Pages", onclick: () => exec(async () => {
          const f = fIn.files[0]; if (!f) throw new Error("Please select a PDF file.");
          const L = await loadPdfLib();
          const { doc, signed } = await loadPdfAndCheckSig(f, L);
          const ty = Math.max(0, Number(topIn.value) || 0) * MM, tx = Math.max(0, Number(sideIn.value) || 0) * MM;
          doc.getPages().forEach(p => {
            const { x, y, width, height } = p.getMediaBox();
            if (width - 2 * tx < 72 || height - 2 * ty < 72) throw new Error("Crop margin is too large for page size.");
            p.setCropBox(x + tx, y + ty, width - 2 * tx, height - 2 * ty);
          });
          setOut({ name: safePdfName("cropped-" + f.name, "cropped"), mime: "application/pdf", bytes: await doc.save(), note: "Trimmed " + sideIn.value + "mm sides / " + topIn.value + "mm top-bottom" }, signed ? f.name : "");
        }) })
      );
    }

    else if (def.id === "margins") {
      const fIn = singlePdfInput();
      const pageIn = el("input", { type: "number", value: "1", min: "1", class: "input-field" });
      const canvas = el("canvas", { style: "max-width:100%;border:1px solid var(--border-strong);border-radius:10px;background:#fff;margin-top:12px;" });
      const report = el("div", { class: "alert-banner", hidden: true });
      body.append(
        el("div", { class: "form-grid-2" },
          el("div", {}, el("label", { class: "field-label", text: "Source PDF" }), fIn),
          el("div", {}, el("label", { class: "field-label", text: "Page Number to Inspect" }), pageIn)
        ),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: "Inspect Print Margins", onclick: () => exec(async () => {
          const f = fIn.files[0]; if (!f) throw new Error("Please select a PDF file.");
          const pdfjs = await loadPdfJs();
          const doc = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
          const pno = Math.max(1, Math.min(doc.numPages, parseInt(pageIn.value, 10) || 1));
          const page = await doc.getPage(pno);
          const v = page.getViewport({ scale: 1.4 });
          canvas.width = Math.round(v.width); canvas.height = Math.round(v.height);
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport: v }).promise;
          const m5 = Math.round(5 * MM * 1.4), m10 = Math.round(10 * MM * 1.4);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let edgeInk = 0;
          for (let y = 0; y < canvas.height; y++) {
            for (let x = 0; x < canvas.width; x++) {
              if (x < m5 || x > canvas.width - m5 || y < m5 || y > canvas.height - m5) {
                const idx = (y * canvas.width + x) * 4;
                if (Math.min(img[idx], img[idx + 1], img[idx + 2]) < 210) edgeInk++;
              }
            }
          }
          ctx.strokeStyle = "#ef4444"; ctx.lineWidth = 2; ctx.strokeRect(m5, m5, canvas.width - 2 * m5, canvas.height - 2 * m5);
          ctx.strokeStyle = "#10b981"; ctx.setLineDash([6, 4]); ctx.strokeRect(m10, m10, canvas.width - 2 * m10, canvas.height - 2 * m10);
          const warn = edgeInk > 40;
          report.className = "alert-banner " + (warn ? "alert-warn" : "alert-ok");
          report.textContent = warn ? "Page " + pno + ": something is within 5 mm of the edge (red line) and may be cut off. Keep text inside the green box."
                                    : "Page " + pno + ": all content is clear of the edges — safe to print.";
          report.hidden = false;
          page.cleanup(); doc.destroy();
        }) }),
        report, canvas
      );
    }

    else if (def.id === "numbers" || def.id === "watermark") {
      const fIn = singlePdfInput();
      const paramIn = el("input", { type: "text", class: "input-field", value: def.id === "numbers" ? "1" : "CONFIDENTIAL", placeholder: def.id === "numbers" ? "Starting number" : "Watermark text" });
      const posSel = el("select", { class: "select-field" },
        def.id === "numbers"
          ? [el("option", { value: "center", text: "Bottom Centre (1 / N)" }), el("option", { value: "right", text: "Bottom Right" })]
          : [el("option", { value: "0.22", text: "Subtle (22% opacity)" }), el("option", { value: "0.40", text: "Strong (40% opacity)" })]
      );
      body.append(
        el("div", { class: "form-grid-2" },
          el("div", {}, el("label", { class: "field-label", text: "Source PDF" }), fIn),
          el("div", {}, el("label", { class: "field-label", text: def.id === "numbers" ? "Start Page Number" : "Watermark Text" }), paramIn),
          el("div", {}, el("label", { class: "field-label", text: def.id === "numbers" ? "Placement" : "Opacity" }), posSel)
        ),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: toolTitle(def), onclick: () => exec(async () => {
          const f = fIn.files[0]; if (!f) throw new Error("Please select a PDF file.");
          const L = await loadPdfLib();
          const { doc, signed } = await loadPdfAndCheckSig(f, L);
          const font = await doc.embedFont(L.StandardFonts.HelveticaBold);
          const pages = doc.getPages();
          if (def.id === "numbers") {
            const start = Math.max(1, parseInt(paramIn.value, 10) || 1);
            pages.forEach((p, idx) => {
              const { width } = p.getSize();
              const label = (start + idx) + " / " + (start + pages.length - 1);
              const w = font.widthOfTextAtSize(label, 10);
              const x = posSel.value === "right" ? width - w - 28 : (width - w) / 2;
              p.drawText(label, { x, y: 18, size: 10, font, color: L.rgb(0.25, 0.25, 0.28) });
            });
          } else {
            const txt = (paramIn.value || "DRAFT").trim();
            const alpha = parseFloat(posSel.value) || 0.22;
            pages.forEach(p => {
              const { width, height } = p.getSize();
              const sz = Math.max(24, Math.min(54, width / Math.max(6, txt.length)));
              p.drawText(txt, { x: width * 0.18, y: height * 0.42, size: sz, font, rotate: L.degrees(35), opacity: alpha, color: L.rgb(0.45, 0.45, 0.5) });
            });
          }
          setOut({ name: safePdfName((def.id === "numbers" ? "numbered-" : "watermarked-") + f.name, "output"), mime: "application/pdf", bytes: await doc.save(), note: pages.length + " page(s) updated" }, signed ? f.name : "");
        }) })
      );
    }

    else if (def.id === "cover") {
      const titleIn = el("input", { class: "input-field", placeholder: "Project / Assignment Title" });
      const courseIn = el("input", { class: "input-field", placeholder: "Course Code / Subject" });
      const authorIn = el("input", { class: "input-field", placeholder: "Submitted By (Name & Roll / ID No)" });
      const instIn = el("input", { class: "input-field", placeholder: "Department / Organisation" });
      const dateIn = el("input", { type: "date", class: "input-field" });
      body.append(
        el("div", { class: "form-grid-2" },
          el("div", {}, el("label", { class: "field-label", text: "Document Title" }), titleIn),
          el("div", {}, el("label", { class: "field-label", text: "Subject / Module" }), courseIn),
          el("div", {}, el("label", { class: "field-label", text: "Author / ID Number" }), authorIn),
          el("div", {}, el("label", { class: "field-label", text: "Department / Institution" }), instIn),
          el("div", {}, el("label", { class: "field-label", text: "Submission Date" }), dateIn)
        ),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: "Generate A4 Cover Sheet", onclick: () => exec(async () => {
          if (!titleIn.value.trim()) throw new Error("Enter a document title for the cover page.");
          const L = await loadPdfLib(), doc = await L.PDFDocument.create();
          const bold = await doc.embedFont(L.StandardFonts.HelveticaBold);
          const reg = await doc.embedFont(L.StandardFonts.Helvetica);
          const p = doc.addPage(PAPER_PTS.A4);
          const { width, height } = p.getSize();
          p.drawRectangle({ x: 36, y: 36, width: width - 72, height: height - 72, borderColor: L.rgb(0.15, 0.16, 0.18), borderWidth: 1.5 });
          p.drawText((instIn.value || "DEPARTMENT / INSTITUTION").toUpperCase(), { x: 64, y: height - 120, size: 12, font: bold, color: L.rgb(0.35, 0.35, 0.4) });
          p.drawText(courseIn.value || "", { x: 64, y: height - 150, size: 13, font: reg, color: L.rgb(0.25, 0.25, 0.3) });
          p.drawText(titleIn.value.trim(), { x: 64, y: height - 250, size: 22, font: bold, maxWidth: width - 128, lineHeight: 28 });
          p.drawText("Submitted by: " + (authorIn.value || "—"), { x: 64, y: 180, size: 13, font: bold });
          p.drawText("Date: " + (dateIn.value || new Date().toISOString().slice(0, 10)), { x: 64, y: 152, size: 12, font: reg });
          setOut({ name: safePdfName("cover-" + titleIn.value, "cover-page"), mime: "application/pdf", bytes: await doc.save(), printHint: { color: false }, note: "Formal A4 title page generated" });
        }) })
      );
    }

    else if (def.id === "passport") {
      const fIn = el("input", { type: "file", accept: "image/*", class: "input-field" });
      const sizeSel = el("select", { class: "select-field" },
        ...Object.entries(PASS_MM).map(([k, v]) => el("option", { value: k, text: v.label, selected: state.pass.size === k }))
      );
      const customW = el("input", { type: "number", min: "15", max: "120", value: String(state.pass.customW), class: "input-field" });
      const customH = el("input", { type: "number", min: "15", max: "140", value: String(state.pass.customH), class: "input-field" });
      const customWrap = el("div", { class: "form-grid-2", hidden: state.pass.size !== "custom" },
        el("div", {}, el("label", { class: "field-label", text: "Width (mm)" }), customW),
        el("div", {}, el("label", { class: "field-label", text: "Height (mm)" }), customH)
      );
      sizeSel.addEventListener("change", () => { state.pass.size = sizeSel.value; customWrap.hidden = sizeSel.value !== "custom"; });
      const sheetSel = el("select", { class: "select-field" },
        el("option", { value: "4x6", text: "4 × 6 inch Photo Sheet" }),
        el("option", { value: "A4", text: "A4 Sheet" })
      );
      const dpiWarn = el("p", { class: "file-meta", style: "color:var(--semantic-warning);" });
      fIn.addEventListener("change", () => exec(async () => {
        const f = fIn.files[0]; if (!f) return;
        const im = await decodeImg(f);
        const [iw, ih] = imgDims(im);
        state.pass.file = f; state.pass.img = im;
        const dpi = Math.round(Math.min(iw / (35 / 25.4), ih / (45 / 25.4)));
        dpiWarn.textContent = dpi < 150 ? "Low-resolution image (" + iw + "×" + ih + " px · ~" + dpi + " DPI). Recommended 150+ DPI for crisp prints." : "Image resolution looks sharp (" + iw + "×" + ih + " px · ~" + dpi + " DPI).";
      }));
      body.append(
        el("div", { class: "form-grid-2" },
          el("div", {}, el("label", { class: "field-label", text: "Passport Portrait Image" }), fIn, dpiWarn),
          el("div", {}, el("label", { class: "field-label", text: "Print Sheet Size" }), sheetSel),
          el("div", {}, el("label", { class: "field-label", text: "Photo Dimensions" }), sizeSel)
        ),
        customWrap,
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: "Build Passport Sheet PDF", onclick: () => exec(async () => {
          if (!state.pass.img) throw new Error("Upload a portrait photograph first.");
          const L = await loadPdfLib(), doc = await L.PDFDocument.create();
          const pm = state.pass.size === "custom" ? { w: Math.max(15, Number(customW.value) || 35), h: Math.max(15, Number(customH.value) || 45) } : PASS_MM[state.pass.size];
          // Fit as many as the sheet holds: try portrait and landscape (a 4x6 sheet takes 8 of 35x45 mm, A4 takes 30).
          const gapMm = 2, marginMm = 3;
          const fit = (W, H) => ({ W, H, cols: Math.max(1, Math.floor((W - 2 * marginMm + gapMm) / (pm.w + gapMm))),
                                    rows: Math.max(1, Math.floor((H - 2 * marginMm + gapMm) / (pm.h + gapMm))) });
          const [sw0, sh0] = SHEET_MM[sheetSel.value], A = fit(sw0, sh0), B = fit(sh0, sw0);
          const best = A.cols * A.rows >= B.cols * B.rows ? A : B;
          const swMm = best.W, shMm = best.H, cols = best.cols, rows = best.rows;
          const c = document.createElement("canvas");
          c.width = Math.round(pm.w * 12); c.height = Math.round(pm.h * 12);
          const ctx = c.getContext("2d");
          const [iw, ih] = imgDims(state.pass.img), tar = pm.w / pm.h;
          const srcW = iw / ih > tar ? ih * tar : iw, srcH = iw / ih > tar ? ih : iw / tar;
          ctx.drawImage(state.pass.img, (iw - srcW) / 2, (ih - srcH) / 2, srcW, srcH, 0, 0, c.width, c.height);
          const jpg = await doc.embedJpg(await canvasToJpgBytes(c, 0.92));
          const page = doc.addPage([swMm * MM, shMm * MM]);
          const wPt = pm.w * MM, hPt = pm.h * MM, gPt = gapMm * MM;
          const startX = (swMm * MM - (cols * wPt + (cols - 1) * gPt)) / 2;
          const startY = shMm * MM - (shMm * MM - (rows * hPt + (rows - 1) * gPt)) / 2 - hPt;
          for (let r = 0; r < rows; r++) for (let col = 0; col < cols; col++) {
            const x = startX + col * (wPt + gPt), y = startY - r * (hPt + gPt);
            page.drawImage(jpg, { x, y, width: wPt, height: hPt });
            page.drawRectangle({ x, y, width: wPt, height: hPt, borderColor: L.rgb(0.65, 0.65, 0.7), borderWidth: 0.4 });
          }
          setOut({ name: "passport-sheet-" + sheetSel.value + ".pdf", mime: "application/pdf", bytes: await doc.save(), printHint: { color: true }, note: (cols * rows) + " copies (" + pm.w + "×" + pm.h + " mm) arranged on " + sheetSel.value });
        }) })
      );
    }

    else if (def.id === "idcard") {
      const frontIn = el("input", { type: "file", accept: "image/*", class: "input-field" });
      const backIn = el("input", { type: "file", accept: "image/*", class: "input-field" });
      const dpiNote = el("p", { class: "file-meta", style: "color:var(--semantic-warning);", text: "" });
      const checkIdDpi = async inp => {
        const f = inp.files[0]; if (!f) return;
        const im = await decodeImg(f), [iw, ih] = imgDims(im);
        if (im.close) im.close();
        const dpi = Math.round(Math.min(iw / (85.6 / 25.4), ih / (54 / 25.4)));
        if (dpi < 150) dpiNote.textContent = "Low resolution warning on " + f.name + " (~" + dpi + " DPI). Recommended 150+ DPI for legible ID text.";
      };
      frontIn.addEventListener("change", () => checkIdDpi(frontIn));
      backIn.addEventListener("change", () => checkIdDpi(backIn));
      body.append(
        el("p", { class: "tool-desc", text: "Places standard CR80 ID card front and back images at exact 85.6 × 54 mm dimensions on a single A4 page with trim outlines." }),
        el("div", { class: "form-grid-2", style: "margin-top:10px;" },
          el("div", {}, el("label", { class: "field-label", text: "ID Front Image" }), frontIn),
          el("div", {}, el("label", { class: "field-label", text: "ID Back Image" }), backIn)
        ),
        dpiNote,
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: "Generate ID Card A4 PDF", onclick: () => exec(async () => {
          if (!frontIn.files[0] || !backIn.files[0]) throw new Error("Upload both ID Front and ID Back images.");
          const L = await loadPdfLib(), doc = await L.PDFDocument.create();
          const p = doc.addPage(PAPER_PTS.A4);
          const cw = 85.6 * MM, ch = 54 * MM, cx = (210 * MM - cw) / 2;
          const drawSide = async (file, yMm) => {
            const im = await decodeImg(file), [iw, ih] = imgDims(im);
            const c = document.createElement("canvas"); c.width = 1024; c.height = Math.round(1024 * 54 / 85.6);
            c.getContext("2d").drawImage(im, 0, 0, iw, ih, 0, 0, c.width, c.height);
            if (im.close) im.close();
            const jpg = await doc.embedJpg(await canvasToJpgBytes(c, 0.92));
            p.drawImage(jpg, { x: cx, y: yMm * MM, width: cw, height: ch });
            p.drawRectangle({ x: cx, y: yMm * MM, width: cw, height: ch, borderColor: L.rgb(0.6, 0.6, 0.65), borderWidth: 0.6 });
          };
          await drawSide(frontIn.files[0], 185);
          await drawSide(backIn.files[0], 115);
          setOut({ name: "id-card-a4-layout.pdf", mime: "application/pdf", bytes: await doc.save(), note: "Front & Back positioned at 85.6 × 54 mm on A4" });
        }) })
      );
    }

    else if (def.id === "photogrid") {
      const inp = el("input", { type: "file", accept: "image/*", multiple: true, class: "input-field" });
      const perSel = el("select", { class: "select-field" },
        el("option", { value: "2", text: "2 photos per A4 sheet" }),
        el("option", { value: "3", text: "3 photos per A4 sheet" }),
        el("option", { value: "4", text: "4 photos per A4 sheet" }),
        el("option", { value: "6", text: "6 photos per A4 sheet" }),
        el("option", { value: "8", text: "8 photos per A4 sheet" }),
        el("option", { value: "9", text: "9 photos per A4 sheet" })
      );
      const PHOTO_GRIDS = { 2: [1, 2], 3: [1, 3], 4: [2, 2], 6: [2, 3], 8: [2, 4], 9: [3, 3] };
      body.append(
        el("div", { class: "form-grid-2" },
          el("div", {}, el("label", { class: "field-label", text: "Select Photographs" }), inp),
          el("div", {}, el("label", { class: "field-label", text: "Grid Density" }), perSel)
        ),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: "Generate A4 Photo Sheet", onclick: () => exec(async () => {
          if (!inp.files.length) throw new Error("Select at least one image.");
          const L = await loadPdfLib(), doc = await L.PDFDocument.create();
          const n = parseInt(perSel.value, 10), [cols, rows] = PHOTO_GRIDS[n] || [2, Math.ceil(n / 2)];
          const [pw, ph] = PAPER_PTS.A4, m = 10 * MM, cw = (pw - 2 * m) / cols, ch = (ph - 2 * m) / rows;
          const list = [...inp.files];
          for (let i = 0; i < list.length; i += n) {
            const page = doc.addPage([pw, ph]);
            for (let k = 0; k < n && i + k < list.length; k++) {
              const im = await decodeImg(list[i + k]), [iw, ih] = imgDims(im);
              const c = document.createElement("canvas"), scale = Math.min(1, 1400 / Math.max(iw, ih));
              c.width = Math.round(iw * scale); c.height = Math.round(ih * scale);
              c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
              if (im.close) im.close();
              const jpg = await doc.embedJpg(await canvasToJpgBytes(c, 0.9));
              const col = k % cols, row = Math.floor(k / cols);
              const s = Math.min((cw - 8) / c.width, (ch - 8) / c.height), dw = c.width * s, dh = c.height * s;
              const x0 = m + col * cw + (cw - dw) / 2, y0 = ph - m - (row + 1) * ch + (ch - dh) / 2;
              page.drawImage(jpg, { x: x0, y: y0, width: dw, height: dh });
            }
          }
          setOut({ name: "photo-sheet-a4.pdf", mime: "application/pdf", bytes: await doc.save(), printHint: { color: true }, note: list.length + " photos tiled (" + n + " per A4 sheet)" });
        }) })
      );
    }

    else if (def.id === "imgcrop") {
      const fIn = el("input", { type: "file", accept: "image/*", class: "input-field" });
      const ratioSel = el("select", { class: "select-field" },
        el("option", { value: "free", text: "Original Aspect Ratio" }),
        el("option", { value: "1", text: "Square (1:1)" }),
        el("option", { value: "1.333", text: "Standard (4:3)" }),
        el("option", { value: "0.707", text: "A4 Portrait (1 : 1.414)" })
      );
      const maxWidthIn = el("input", { type: "number", class: "input-field", value: "0", min: "0", max: "4000", placeholder: "0 = Keep cropped width" });
      const info = el("p", { class: "file-meta", text: "" });
      fIn.addEventListener("change", () => exec(async () => {
        const f = fIn.files[0]; if (!f) return;
        const im = await decodeImg(f), [iw, ih] = imgDims(im);
        if (im.close) im.close();
        const a4Dpi = Math.round(Math.min(iw / 8.27, ih / 11.69));
        info.textContent = "Dimensions: " + iw + "×" + ih + " px · Approx A4 DPI: " + a4Dpi + (a4Dpi < 150 ? " (Low resolution warning: <150 DPI for full-page print)" : " (Good print resolution)");
      }));
      body.append(
        el("div", { class: "form-grid-2" },
          el("div", {}, el("label", { class: "field-label", text: "Select Image" }), fIn, info),
          el("div", {}, el("label", { class: "field-label", text: "Centre Crop Ratio" }), ratioSel),
          el("div", {}, el("label", { class: "field-label", text: "Target Max Width (px, 0 = original)" }), maxWidthIn)
        ),
        el("button", { type: "button", class: "btn btn-primary", style: "margin-top:14px;", text: "Crop, Resize & Export JPG", onclick: () => exec(async () => {
          const f = fIn.files[0]; if (!f) throw new Error("Choose an image first.");
          const im = await decodeImg(f), [iw, ih] = imgDims(im);
          const ratio = ratioSel.value === "free" ? iw / ih : parseFloat(ratioSel.value);
          const sw = iw / ih > ratio ? ih * ratio : iw, sh = iw / ih > ratio ? ih : iw / ratio;
          const capW = parseInt(maxWidthIn.value, 10) || 0;
          const outW = capW > 0 && capW < sw ? capW : Math.round(sw);
          const outH = Math.max(1, Math.round(outW * (sh / sw)));
          const c = document.createElement("canvas"); c.width = outW; c.height = outH;
          c.getContext("2d").drawImage(im, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, outW, outH);
          if (im.close) im.close();
          setOut({ name: "resized-" + f.name.replace(/\.[^.]+$/, "") + ".jpg", mime: "image/jpeg", bytes: await canvasToJpgBytes(c, 0.92), note: outW + " × " + outH + " px cropped & resized cleanly" });
        }) })
      );
    }

    host.replaceChildren(
      el("div", { style: "display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding-bottom:12px;border-bottom:1px solid var(--border-default);" },
        el("div", { style: "display:flex;align-items:center;gap:10px;" },
          el("div", { class: "tool-icon-box" }, icon(def.icon, 20)),
          el("div", {},
            el("h3", { class: "tool-title", text: toolTitle(def) }),
            el("p", { class: "tool-desc", text: toolDesc(def) })
          )
        ),
        el("span", { class: "badge badge-blue", text: "Processed locally in browser" })
      ),
      body,
      statusBox,
      sigBox,
      outHost
    );
    translateTree(host);
    watchWorkspace(host);
  }

  function init(injectedDeps) {
    deps = injectedDeps;
    const { $ } = deps;
    $("#tools-search").addEventListener("input", e => {
      state.search = e.target.value;
      renderDirectory();
    });
    renderDirectory();
    renderWorkspace();
  }

  return {
    init,
    renderDirectory,
    renderWorkspace,
    detectSignedPdf,
    catalog: TOOL_CATALOG,
    getLastOutput: () => state.output,
    getSignedWarning: () => state.signedWarning
  };
})();
