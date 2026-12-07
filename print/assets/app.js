/* CLUTCHPRINT AI — Core Application Logic (Hostinger PHP & Server-Reference Parity) */
(() => {
  "use strict";

  // Online payment (Razorpay hosted checkout). The SERVER decides whether it is offered to this
  // browser (server.php -> pay_online). In test mode only browsers opened once with ?paytest=PASS
  // get it, so real customers never meet the sandbox. The browser never marks anything paid.
  const STORE_PAYTEST = "cp-paytest";
  let payOnline = false, payTest = false;
  try {
    const qp = new URLSearchParams(location.search);
    if (qp.has("paytest")) {
      const v = qp.get("paytest") || "";
      if (v) localStorage.setItem(STORE_PAYTEST, v); else localStorage.removeItem(STORE_PAYTEST);
      qp.delete("paytest");
      history.replaceState(null, "", location.pathname + (qp.toString() ? "?" + qp : "") + location.hash);
    }
  } catch {}
  const payHeaders = () => { try { const v = localStorage.getItem(STORE_PAYTEST); return v ? { "X-Pay-Test": v } : {}; } catch { return {}; } };

  const SHOP = {
    whatsapp: "919656369773",
    phone: "+919656369773",
    mapQuery: "T FIX, South Pipeline Road, CUSAT PO, Kalamassery 682022",
    googleReview: "https://g.page/r/Cb1isOl2ImLuECk/review",
    hours: {
      0: ["09:30", "21:30"],
      1: ["08:30", "21:30"],
      2: ["08:30", "21:30"],
      3: ["08:30", "21:30"],
      4: ["08:30", "21:30"],
      5: ["08:30", "21:30"],
      6: ["08:30", "21:30"]
    },
    upi: {
      id: "8907724736@okbizaxis",
      mc: "5251"
      /* NOTE: Never store or display UPI payee name anywhere */
    }
  };

  /* Authoritative rates matching Server-Reference/app/config.py & pricing.py */
  const RATES = {
    A4: { bw: { single: 2, double: 3, min: 10 }, colour: { single: 10, double: 15 } },
    A3: { bw: { single: 5, double: 7, min: 15 }, colour: { single: 15, double: 20 } }
  };

  const API = window.CLUTCHPRINT_API_BASE || "api/";
  const MAX_FILES = 10;
  const MAX_FILE_MB = 25;
  const MAX_ORDER_MB = 60;
  const ALLOWED_EXT = ["pdf", "jpg", "jpeg", "png", "docx", "pptx", "ppt"];
  const STORE_ORDERS = "tprint-orders";
  const STORE_ME = "clutch-me";
  const STORE_LANG = "tfix-print-lang";
  const STORE_ALERTS = "clutch-alerts";
  const STORE_GROUPS = "clutch-groups";
  const CODE_RE = /^(CP-\d{3,9}|TP[A-Z0-9]{6})$/;
  const GREEN_MIN_SHEETS = 500;   // the paper-saved counter appears from 500 sheets (2.5 kg)

  /* ============ State ============ */
  let lang = "en";
  try {
    const saved = localStorage.getItem(STORE_LANG);
    if (saved === "ml" || saved === "en") lang = saved;
  } catch {}

  const defaults = {
    color: false,
    doubleside: false,
    paper_size: "A4",
    orientation: "portrait",
    duplex_edge: "long",
    pages_per_sheet: 1,
    copies: 1
  };

  let files = [];
  let nextId = 1;
  let uploadState = "idle"; // idle | uploading | failed
  let currentOrderCode = null;
  let counterMode = false;
  let counterDismissed = false;
  const orderCache = {};
  let joinGroup = null;
  const grpCache = {};
  let srvOnline = null;
  let shopOpen = false;
  let greenStats = null;
  let pdfLibPromise = null;
  let pdfJsPromise = null;
  let qrLibPromise = null;
  let rzpLibPromise = null;
  let lastQrUrl = "";

  /* ============ DOM & Utilities ============ */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const icon = (name, size = 18, cls = "") => window.CPIcons.svg(name, size, cls);
  const t = (key, vars) => {
    const dict = window.CPI18N[lang] || window.CPI18N.en;
    let str = key in dict ? dict[key] : (key in window.CPI18N.en ? window.CPI18N.en[key] : key);
    if (vars) for (const [k, v] of Object.entries(vars)) str = str.split("{" + k + "}").join(String(v));
    return str;
  };
  const rupee = n => "₹" + (Math.round(n * 100) / 100).toLocaleString("en-IN");
  const formatSize = b => b >= 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB";
  const extOf = name => (String(name).split(".").pop() || "").toLowerCase();

  function el(tag, props = {}, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) node.setAttribute(k, String(v));
    }
    kids.flat().forEach(c => { if (c != null && c !== false) node.append(c); });
    return node;
  }

  let toastTimer = null;
  function toast(msg, actionLabel, onAction) {
    const box = $("#toast");
    box.replaceChildren(document.createTextNode(msg));
    if (actionLabel && onAction) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "toast-action"; b.textContent = actionLabel;
      b.addEventListener("click", () => { box.classList.remove("is-visible"); onAction(); });
      box.append(" ", b);
    }
    box.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.classList.remove("is-visible"), actionLabel ? 6000 : 2800);
  }

  async function copyText(str, okMsg) {
    try { await navigator.clipboard.writeText(str); toast(okMsg); }
    catch { toast(str); }
  }

  /* Local vendor first, CDN fallback for live deployment */
  function loadScriptSeq(urls) {
    return new Promise((resolve, reject) => {
      let i = 0;
      const attempt = () => {
        if (i >= urls.length) { reject(new Error("Script unavailable")); return; }
        const s = document.createElement("script");
        s.src = urls[i++];
        s.async = true;
        s.onload = () => resolve();
        s.onerror = () => { s.remove(); attempt(); };
        document.head.append(s);
      };
      attempt();
    });
  }

  function loadPdfLib() {
    if (window.PDFLib) return Promise.resolve(window.PDFLib);
    if (!pdfLibPromise) {
      pdfLibPromise = loadScriptSeq([
        "assets/vendor/pdf-lib.min.js",
        "https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js"
      ]).then(() => window.PDFLib || Promise.reject(new Error("PDFLib missing")));
      pdfLibPromise.catch(() => { pdfLibPromise = null; });
    }
    return pdfLibPromise;
  }

  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (!pdfJsPromise) {
      pdfJsPromise = loadScriptSeq([
        "assets/vendor/pdf.min.js",
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"
      ]).then(() => {
        if (!window.pdfjsLib) throw new Error("pdfjsLib missing");
        const localWorker = document.currentScript || !!document.querySelector('script[src*="assets/vendor/pdf.min.js"]');
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = localWorker
          ? "assets/vendor/pdf.worker.min.js"
          : "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
        return window.pdfjsLib;
      });
      pdfJsPromise.catch(() => { pdfJsPromise = null; });
    }
    return pdfJsPromise;
  }

  function loadQrLib() {
    if (window.QRCode) return Promise.resolve(window.QRCode);
    if (!qrLibPromise) {
      qrLibPromise = loadScriptSeq([
        "assets/vendor/qrcode.min.js",
        "https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"
      ]).then(() => window.QRCode || Promise.reject(new Error("QRCode missing")));
      qrLibPromise.catch(() => { qrLibPromise = null; });
    }
    return qrLibPromise;
  }

  function loadRazorpayJs() {
    if (window.Razorpay) return Promise.resolve(window.Razorpay);
    if (!rzpLibPromise) {
      rzpLibPromise = loadScriptSeq(["https://checkout.razorpay.com/v1/checkout.js"])
        .then(() => window.Razorpay || Promise.reject(new Error("Razorpay Checkout unavailable")));
      rzpLibPromise.catch(() => { rzpLibPromise = null; });
    }
    return rzpLibPromise;
  }

  /* Online payment: the server creates/reuses ONE Razorpay order for this #CP order and the amount
     it saved. After checkout the browser only asks the server to check with Razorpay ("sync");
     only a signed webhook or the server's own Razorpay query can mark the order paid. */
  const payUi = {};   // per order code: {busy, note, noteKind}
  async function payApi(o, extra) {
    const r = await fetch(API + "payment-create.php", {
      method: "POST", cache: "no-store",
      headers: { "Content-Type": "application/json", ...payHeaders() },
      body: JSON.stringify({ code: o.code, token: o.token, ...(extra || {}) })
    });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  }
  function setPayNote(o, note, kind) { payUi[o.code] = { ...(payUi[o.code] || {}), note, noteKind: kind || "info" }; renderPass(); }
  async function syncPayment(o) {
    try {
      const { data } = await payApi(o, { action: "sync" });
      if (data.payment && orderCache[o.code]) orderCache[o.code].payment = data.payment;
    } catch {}
    await refreshOrders();
  }
  async function startCheckout(o) {
    const ui = payUi[o.code] = { ...(payUi[o.code] || {}), busy: true, note: "", noteKind: "info" };   // the button says "Opening payment…"
    renderPass();
    try {
      let res;
      for (let i = 0; i < 6; i++) {                       // "busy": another tap is creating it — wait and reuse
        res = await payApi(o);
        if (!(res.status === 409 && res.data.retry)) break;
        await new Promise(r => setTimeout(r, 1200));
      }
      const d = res.data;
      if (d.paid) { ui.busy = false; ui.note = ""; await refreshOrders(); return; }
      if (res.status !== 200 || !d.provider_order_id || !d.key_id) throw new Error(d.error || t("rzpCreateFail"));
      const Rzp = await loadRazorpayJs();
      const me = loadMe();
      let finished = false;
      const rzp = new Rzp({
        key: d.key_id,
        amount: d.amount_paise,
        currency: d.currency || "INR",
        order_id: d.provider_order_id,
        name: "CLUTCHPRINT AI — T FIX®",
        description: "Print order #" + o.code,
        prefill: { name: (me && me.name) || "", contact: me && me.phone ? "+91" + me.phone : "" },
        notes: { cp_code: o.code },
        theme: { color: "#D9BC7A" },
        handler: () => {                                    // NOT proof of payment: ask the server to check
          finished = true;
          ui.busy = false;
          setPayNote(o, t("pPrepaidPending"), "info");
          syncPayment(o);
          setTimeout(() => syncPayment(o), 4000);
        },
        modal: { ondismiss: () => { if (!finished) { ui.busy = false; setPayNote(o, t("rzpDismissed"), "warn"); syncPayment(o); } } }
      });
      rzp.on("payment.failed", () => { finished = true; ui.busy = false; setPayNote(o, t("rzpFailed"), "error"); });
      ui.note = "";
      rzp.open();
    } catch (err) {
      if (err && err.message) console.warn("Online checkout:", err.message);
      ui.busy = false;
      setPayNote(o, (err && err.message) || t("rzpCreateFail"), "error");
    }
  }
  async function payAtCounterInstead(o) {
    const { status, data } = await payApi(o, { action: "counter" });
    if (status === 200) { toast(t("payCounterDone")); payUi[o.code] = {}; }
    else setPayNote(o, data.error || t("rzpCreateFail"), "error");
    await refreshOrders();
  }

  /* ============ Exact Server-Reference Pricing Parity ============ */
  function tprintCost(pages, colour, double, copies, size, pps, applyMin) {
    const r = RATES[size][colour ? "colour" : "bw"];
    const printPages = Math.ceil(pages / Math.max(1, pps || 1));
    let sheets, odd = 0, base;
    if (double) {
      odd = printPages % 2;
      sheets = Math.floor(printPages / 2);
      base = sheets * r.double + odd * r.single;
    } else {
      sheets = printPages;
      base = sheets * r.single;
    }
    base *= copies;
    let total = base;
    if (!colour && applyMin) {
      total = (printPages > 1 && double) ? base - r.double + RATES[size].bw.min : base - r.single + RATES[size].bw.min;
    }
    return { total, sheets: (sheets + odd) * copies, minApplied: !colour && applyMin };
  }

  function parseRange(str, total) {
    const s = String(str || "").replace(/\s+/g, "");
    if (!s) return null;
    if (!/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(s)) return null;
    const set = new Set();
    for (const part of s.split(",")) {
      const [a, b = a] = part.split("-").map(Number);
      if (a < 1 || a > b || (total != null && b > total) || b - a > 5000) return null;
      for (let p = a; p <= b; p++) set.add(p);
    }
    return [...set].sort((x, y) => x - y);
  }

  function selectedPages(f) {
    if (!f.range) return f.pages;
    const list = parseRange(f.range, f.pages);
    return list ? list.length : null;
  }

  /* Magic-byte header sanity check before queueing upload */
  async function verifyMagicBytes(file, ext) {
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    if (ext === "pdf") {
      const txt = new TextDecoder("latin1").decode(head);
      return txt.includes("%PDF-");
    }
    if (ext === "jpg" || ext === "jpeg") return head[0] === 0xFF && head[1] === 0xD8 && head[2] === 0xFF;
    if (ext === "png") return head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4E && head[3] === 0x47;
    if (ext === "docx" || ext === "pptx") return head[0] === 0x50 && head[1] === 0x4B; // ZIP PK header
    return true; // .ppt legacy OLE
  }

  /* Lightweight binary PDF fallback page counter if PDF.js is unavailable offline */
  async function fallbackPdfPageCount(file) {
    try {
      const buf = new Uint8Array(await file.slice(0, Math.min(file.size, 2 * 1048576)).arrayBuffer());
      const str = new TextDecoder("latin1").decode(buf);
      const m = str.match(/\/Count\s+(\d+)/g);
      if (m && m.length) {
        const nums = m.map(x => parseInt(x.replace(/[^\d]/g, ""), 10)).filter(Boolean);
        if (nums.length) return Math.max(...nums);
      }
      const leaves = str.match(/\/Type\s*\/Page\b(?!s)/g);
      if (leaves && leaves.length) return leaves.length;
    } catch {}
    return null;
  }

  async function inspectFile(f) {
    if (f.ext === "jpg" || f.ext === "jpeg" || f.ext === "png") {
      f.pages = 1;
      renderFiles();
      return;
    }
    if (f.ext !== "pdf") {
      f.pages = null;
      renderFiles();
      return;
    }
    f.counting = true;
    renderFiles();
    try {
      const lib = await loadPdfJs();
      const bytes = new Uint8Array(await f.file.arrayBuffer());
      const doc = await lib.getDocument({ data: bytes }).promise;
      f.pages = doc.numPages;
      f.counting = false;
      renderFiles();
      await scanPdfPages(f, doc);
      doc.destroy();
    } catch {
      f.pages = await fallbackPdfPageCount(f.file);
      f.counting = false;
      renderFiles();
    }
  }

  async function scanPdfPages(f, doc) {
    const upto = Math.min(doc.numPages, 60);
    const blank = [], colour = [];
    const c = document.createElement("canvas"), ctx = c.getContext("2d", { willReadFrequently: true });
    f.scan = { blank, colour, checked: 0, total: doc.numPages, done: false };
    for (let i = 1; i <= upto; i++) {
      if (!files.includes(f)) return;
      const page = await doc.getPage(i), v0 = page.getViewport({ scale: 1 });
      const v = page.getViewport({ scale: 64 / Math.max(1, v0.width) });
      c.width = Math.max(1, Math.ceil(v.width)); c.height = Math.max(1, Math.ceil(v.height));
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: v }).promise;
      page.cleanup();
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let ink = 0, col = 0, n = c.width * c.height;
      for (let k = 0; k < d.length; k += 4) {
        const mx = Math.max(d[k], d[k + 1], d[k + 2]), mn = Math.min(d[k], d[k + 1], d[k + 2]);
        if (mn < 235) ink++;
        if (mx - mn > 48 && mx > 60) col++;
      }
      if (ink / n < 0.0015) blank.push(i);
      else if (col / n > 0.002) colour.push(i);
      f.scan.checked = i;
      if (i % 10 === 0 || i === upto) renderFiles();
    }
    f.scan.done = true;
    renderFiles();
  }

  /* ============ Shop Hours (Asia/Kolkata) & Server Status ============ */
  function nowIST() {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false
    }).formatToParts(new Date());
    const get = k => parts.find(p => p.type === k).value;
    return {
      day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday")),
      mins: (+get("hour") % 24) * 60 + +get("minute")
    };
  }
  const toMins = s => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
  function fmt12(s) { let [h, m] = s.split(":").map(Number); const ap = h >= 12 ? "PM" : "AM"; h = h % 12 || 12; return h + ":" + String(m).padStart(2, "0") + " " + ap; }

  function updateStatusCards() {
    const { day, mins } = nowIST();
    const [openStr, closeStr] = SHOP.hours[day];
    shopOpen = mins >= toMins(openStr) && mins < toMins(closeStr);
    let when = "";
    if (!shopOpen) {
      const before = mins < toMins(openStr);
      const nd = before ? day : (day + 1) % 7;
      when = (before ? t("today") : t("tomorrow")) + " " + fmt12(SHOP.hours[nd][0]);
    }
    $("#st-shop-val").textContent = shopOpen ? t("stShopOpen", { close: fmt12(closeStr) }) : t("stShopClosed", { when });
    $("#st-shop-dot").className = "dot " + (shopOpen ? "dot-ok" : "dot-warn");
    $("#st-shop-sub").textContent = fmt12(openStr) + " – " + fmt12(closeStr);

    $("#st-order-val").textContent = t("stOrderOn");
    $("#st-order-dot").className = "dot dot-ok";
    $("#st-order-sub").textContent = shopOpen ? "24/7 upload · live pricing check" : t("stOrderNoteClosed");

    $("#st-pickup-val").textContent = shopOpen ? t("stPickupOpen") : t("stPickupClosed", { when });
    $("#st-pickup-dot").className = "dot " + (shopOpen ? "dot-ok" : "dot-warn");
    $("#st-pickup-sub").textContent = "South Pipeline Rd, Kalamassery";

    if (srvOnline === true) {
      $("#st-srv-val").textContent = t("stServerOn");
      $("#st-srv-dot").className = "dot dot-ok";
    } else if (srvOnline === false) {
      $("#st-srv-val").textContent = t("stServerOff");
      $("#st-srv-dot").className = "dot " + (shopOpen ? "dot-err" : "dot-warn");
    } else {
      $("#st-srv-val").textContent = t("stServerChk");
      $("#st-srv-dot").className = "dot dot-warn";
    }
  }

  async function checkServer() {
    try {
      const r = await fetch(API + "server.php", { cache: "no-store", headers: payHeaders() });
      const d = r.ok ? await r.json() : {};
      srvOnline = !!d.online;
      payOnline = !!d.pay_online;
      payTest = !!d.pay_test;
    } catch { srvOnline = false; }
    renderPayChoice();
    updateStatusCards();
    renderPass();
  }

  /* ============ Workspace Actions & Rendering ============ */
  let formErrKey = null;   // {key, vars} of the error on screen, so it follows a language switch
  function hideFormError() { $("#form-error").hidden = true; formErrKey = null; }
  function showFormError(msg) { const e = $("#form-error"); e.textContent = msg; e.hidden = false; formErrKey = null; }
  function showFormErrorT(key, vars) { showFormError(t(key, vars)); formErrKey = { key, vars }; }

  async function addFiles(fileList) {
    hideFormError();
    uploadState = "idle";
    for (const file of fileList) {
      const ext = extOf(file.name);
      if (!ALLOWED_EXT.includes(ext)) { showFormErrorT("errType", { f: file.name }); continue; }
      if (file.size > MAX_FILE_MB * 1048576) { showFormErrorT("errBig", { f: file.name, max: MAX_FILE_MB }); continue; }
      if (files.length >= MAX_FILES) { showFormErrorT("errMany", { max: MAX_FILES }); break; }
      if (!(await verifyMagicBytes(file, ext))) { showFormErrorT("errMime", { f: file.name }); continue; }

      const f = {
        id: nextId++,
        file,
        name: file.name,
        ext,
        pages: null,
        counting: false,
        range: "",
        rangeOpen: false,
        blankSkipped: 0,
        uploadStatus: "queued",
        color: defaults.color,
        doubleside: defaults.doubleside,
        paper_size: defaults.paper_size,
        orientation: defaults.orientation,
        duplex_edge: defaults.duplex_edge,
        pages_per_sheet: defaults.pages_per_sheet,
        copies: defaults.copies,
        own: {},          // settings changed on this file by hand: "all files" changes leave these alone
        scan: null
      };
      files.push(f);
      inspectFile(f);
    }
    renderFiles();
  }

  function addGeneratedFile(bytes, name, hint = {}) {
    const file = new File([bytes], name, { type: "application/pdf" });
    addFiles([file]).then(() => {
      const f = files.find(x => x.file === file);
      if (f) {
        if (hint.color != null) f.color = hint.color;
        if (hint.doubleside != null) f.doubleside = hint.doubleside;
        renderFiles();
      }
      toast(t("tlAddedPrint", { f: name }));
      $("#workspace").scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function validPhone(raw) {
    let d = String(raw || "").replace(/\D+/g, "");
    if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
    else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
    return /^[6-9]\d{9}$/.test(d) ? d : null;
  }

  /* ============ Print preview: every sheet as the shop will print it ============ */
  // Same layout as T Print's app/nup.py (what the shop PC prints): portrait A4/A3 sheet, 14 pt margin, 6 pt gap,
  // columns x rows by pages per sheet. When the pages fit better turned (portrait pages 2 or 6 per sheet) the
  // printed sheet is read sideways, so it is shown that way here: landscape, pages upright, page 1 top-left.
  // 1 per sheet: the page is fitted to the paper in the chosen orientation (SumatraPDF "fit").
  const PAPER_PT = { A4: [595.28, 841.89], A3: [841.89, 1190.55] };
  const NUP_GRID = { 2: [1, 2], 4: [2, 2], 6: [2, 3], 8: [2, 4], 9: [3, 3], 12: [3, 4], 16: [4, 4] };
  const NUP_MARGIN = 14, NUP_GAP = 6, FIT_MARGIN = 12;
  const PP_FIRST = 8;          // sides drawn at once per file; the rest on "Show all"

  function gridCells(W, H, cols, rows, margin, gap) {
    const cw = (W - 2 * margin - (cols - 1) * gap) / cols, ch = (H - 2 * margin - (rows - 1) * gap) / rows, out = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push({ x: margin + c * (cw + gap), y: margin + r * (ch + gap), w: cw, h: ch });
    return out;
  }
  const fitScale = (pw, ph, c) => Math.min(c.w / pw, c.h / ph);

  // Sheet as seen by the customer: {w, h, cells (reading order), turned}
  function sheetLayout(f, pw, ph) {
    const [W, H] = PAPER_PT[f.paper_size] || PAPER_PT.A4;
    const pps = NUP_GRID[f.pages_per_sheet] ? f.pages_per_sheet : 1;
    if (pps === 1) {
      const land = f.orientation === "landscape", w = land ? H : W, h = land ? W : H;
      return { w, h, cells: gridCells(w, h, 1, 1, FIT_MARGIN, 0), turned: false };
    }
    const [cols, rows] = NUP_GRID[pps];
    const cell = gridCells(W, H, cols, rows, NUP_MARGIN, NUP_GAP)[0];
    const turned = fitScale(ph, pw, cell) > fitScale(pw, ph, cell) * 1.01;
    return turned
      ? { w: H, h: W, cells: gridCells(H, W, rows, cols, NUP_MARGIN, NUP_GAP), turned: true }
      : { w: W, h: H, cells: gridCells(W, H, cols, rows, NUP_MARGIN, NUP_GAP), turned: false };
  }

  function printedPages(f) {             // page numbers that will print, in order
    if (f.pages == null) return null;
    if (!f.range) return Array.from({ length: f.pages }, (_, i) => i + 1);
    return parseRange(f.range, f.pages);
  }
  function printCounts(f) {
    const list = printedPages(f);
    if (!list) return null;
    const pps = NUP_GRID[f.pages_per_sheet] ? f.pages_per_sheet : 1;
    const sides = Math.ceil(list.length / pps);
    return { list, pps, sides, sheets: f.doubleside ? Math.ceil(sides / 2) : sides };
  }

  function greyscale(ctx, w, h) {
    const img = ctx.getImageData(0, 0, w, h), d = img.data;
    for (let k = 0; k < d.length; k += 4) { const y = 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2]; d[k] = d[k + 1] = d[k + 2] = y; }
    ctx.putImageData(img, 0, 0);
  }

  let ppSession = 0;               // a newer preview (or closing) stops older renders
  const ppDocs = [];
  function closePrintPreview() {
    ppSession++;
    ppDocs.splice(0).forEach(d => { try { d.destroy(); } catch {} });
    $("#preview-modal").hidden = true;
    $("#preview-modal .modal-dialog").classList.remove("modal-wide");
  }

  // source.draw(pageNo, ctx, x, y, w, h) paints one page into a box; source.size(pageNo) -> [w, h] in points
  async function pdfSource(f) {
    const pdfjs = await loadPdfJs();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await f.file.arrayBuffer()) }).promise;
    ppDocs.push(doc);
    const sizes = {};
    return {
      async size(n) { if (!sizes[n]) { const pg = await doc.getPage(n), v = pg.getViewport({ scale: 1 }); sizes[n] = [v.width, v.height]; } return sizes[n]; },
      async draw(n, ctx, x, y, w, h) {
        const pg = await doc.getPage(n), v0 = pg.getViewport({ scale: 1 });
        const v = pg.getViewport({ scale: w / v0.width });
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(v.width)); c.height = Math.max(1, Math.round(v.height));
        const cx = c.getContext("2d"); cx.fillStyle = "#fff"; cx.fillRect(0, 0, c.width, c.height);
        await pg.render({ canvasContext: cx, viewport: v }).promise;
        pg.cleanup();
        ctx.drawImage(c, x, y, w, h);
      }
    };
  }
  async function imageSource(f) {
    const u = URL.createObjectURL(f.file);
    const im = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = u; });
    return {
      async size() { return [im.naturalWidth, im.naturalHeight]; },
      async draw(n, ctx, x, y, w, h) { ctx.drawImage(im, x, y, w, h); },
      done() { URL.revokeObjectURL(u); }
    };
  }

  async function drawSide(src, f, layout, pages, cssW) {
    const dpr = Math.min(2, window.devicePixelRatio || 1), k = cssW * dpr / layout.w;
    const c = el("canvas", { class: "pp-sheet", role: "img" });
    c.width = Math.round(layout.w * k); c.height = Math.round(layout.h * k);
    c.style.aspectRatio = layout.w + " / " + layout.h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < pages.length; i++) {
      const [pw, ph] = await src.size(pages[i]), cell = layout.cells[i];
      const s = fitScale(pw, ph, cell), w = pw * s, h = ph * s;
      await src.draw(pages[i], ctx, (cell.x + (cell.w - w) / 2) * k, (cell.y + (cell.h - h) / 2) * k, w * k, h * k);
    }
    if (!f.color) greyscale(ctx, c.width, c.height);
    return c;
  }

  const totalsText = (sides, sheets) => sheets === 1 && sides <= 2 ? t(sides === 1 ? "ppTotals1" : "ppTotals2") : t("ppTotals", { sides, sheets });

  function settingsLine(f, counts) {
    const parts = [f.color ? t("ppColour") : t("ppBw"), f.doubleside ? t("ppBothSides") : t("ppOneSide"),
      t("ppPerSheet", { n: counts ? counts.pps : (f.pages_per_sheet || 1) }), f.paper_size,
      f.range ? t("ppSomePages", { r: f.range }) : t("ppAllPages")];
    if (f.copies > 1) parts.push(t("ppCopyN", { n: f.copies }));
    return parts.join(" · ");
  }

  async function renderFilePreview(f, box, session) {
    const counts = printCounts(f);
    const head = el("div", { class: "pp-file-head" },
      el("strong", { class: "pp-file-name", text: f.name }),
      el("span", { class: "file-meta", text: settingsLine(f, counts) }));
    box.replaceChildren(head);
    const isImg = ["jpg", "jpeg", "png"].includes(f.ext);
    if (!isImg && f.ext !== "pdf") { box.append(el("p", { class: "pp-note", text: t("ppOffice") })); return; }
    if (!isImg && f.counting) { box.append(el("p", { class: "pp-note", text: t("ppCounting") })); return; }
    if (!isImg && (!counts || !counts.list.length)) { box.append(el("p", { class: "pp-note pp-warn", text: t("ppBadRange") })); return; }
    const list = isImg ? [1] : counts.list;
    const pps = NUP_GRID[f.pages_per_sheet] ? f.pages_per_sheet : 1;
    const sides = Math.ceil(list.length / pps), sheets = f.doubleside ? Math.ceil(sides / 2) : sides;
    head.append(el("span", { class: "pp-count", text: totalsText(sides, sheets) + (f.copies > 1 ? " · " + t("ppPerCopy") : "") }));
    const grid = el("div", { class: "pp-grid" }), more = el("div");
    box.append(grid, more);
    let src;
    try {
      src = isImg ? await imageSource(f) : await pdfSource(f);
      const [pw, ph] = await src.size(list[0]);
      const layout = sheetLayout(f, pw, ph);
      if (layout.turned) box.insertBefore(el("p", { class: "pp-note", text: t("ppSideways") }), grid);
      if (!f.color && f.scan && f.scan.colour && f.scan.colour.length) box.insertBefore(el("p", { class: "pp-note", text: t("ppGreyNote") }), grid);
      const land = layout.w > layout.h;
      if (land) grid.classList.add("pp-grid-land");
      const cssW = land ? 440 : 280;      // drawn at about the size shown, so it stays sharp
      const drawRange = async (from, to) => {
        for (let sIdx = from; sIdx < to; sIdx++) {
          if (session !== ppSession) return;
          const pages = list.slice(sIdx * pps, sIdx * pps + pps);
          const sheetNo = f.doubleside ? Math.floor(sIdx / 2) + 1 : sIdx + 1;
          const label = t("ppSheet", { n: sheetNo }) + (f.doubleside ? " · " + (sIdx % 2 ? t("ppBack") : t("ppFront")) : "");
          const pagesTxt = t("ppPages", { p: pages.join(", ") });
          const c = await drawSide(src, f, layout, pages, cssW);
          if (session !== ppSession) return;
          c.setAttribute("aria-label", label + ": " + pagesTxt);
          grid.append(el("figure", { class: "pp-side" }, c,
            el("figcaption", {}, el("strong", { text: label }), el("span", { text: pagesTxt }))));
        }
      };
      await drawRange(0, Math.min(sides, PP_FIRST));
      if (sides > PP_FIRST && session === ppSession) {
        const b = el("button", { type: "button", class: "btn btn-ghost pp-more", text: t("ppMore", { n: sheets }) });
        b.addEventListener("click", async () => { b.disabled = true; await drawRange(PP_FIRST, sides); b.remove(); });
        more.append(b);
      }
    } catch {
      if (session === ppSession) box.append(el("p", { class: "pp-note pp-warn", text: t("ppFail") }));
    } finally {
      if (src && src.done) src.done();
    }
  }

  // Print preview for some files (the eye button) or the whole order (the button next to Send/Pay).
  async function openPrintPreview(list) {
    const session = ++ppSession;
    ppDocs.splice(0).forEach(d => { try { d.destroy(); } catch {} });
    const modal = $("#preview-modal"), body = $("#preview-body");
    $("#preview-modal .modal-dialog").classList.add("modal-wide");
    $("#preview-title").textContent = t("ppTitle");
    modal.hidden = false;
    if (!list.length) { body.replaceChildren(el("p", { class: "pp-note", text: t("ppEmpty") })); return; }
    let sides = 0, sheets = 0, known = true;
    list.forEach(f => {
      const c = ["jpg", "jpeg", "png"].includes(f.ext) ? { sides: 1, sheets: 1 } : printCounts(f);
      if (!c) { known = false; return; }
      sides += c.sides * f.copies; sheets += c.sheets * f.copies;
    });
    const boxes = list.map(() => el("section", { class: "pp-file" }, el("p", { class: "pp-note", text: t("ppLoading") })));
    const ok = el("button", { type: "button", class: "btn btn-primary", text: t("ppOk") });
    ok.addEventListener("click", () => { closePrintPreview(); const b = $("#send-btn"); if (b) { b.scrollIntoView({ behavior: "smooth", block: "center" }); b.focus({ preventScroll: true }); } });
    body.replaceChildren(
      el("p", { class: "pp-lede" }, el("span", { text: t("ppLede") + " " }),
        el("strong", { text: totalsText(sides, sheets) + (known ? "" : " +") })),
      ...boxes,
      el("div", { class: "pp-foot" }, el("p", { class: "file-meta", text: t("ppNote") }), ok));
    for (let i = 0; i < list.length; i++) {
      if (session !== ppSession) return;
      await renderFilePreview(list[i], boxes[i], session);
    }
  }

  function renderFileCard(f, idx) {
    const metaParts = [
      f.ext.toUpperCase(),
      formatSize(f.file.size),
      f.counting ? t("counting") : f.pages == null ? t("atShopPages") : (f.pages === 1 ? t("page1") : t("pagesN", { n: f.pages }))
    ];
    const selN = selectedPages(f);
    const est = selN == null ? null : tprintCost(selN, f.color, f.doubleside, f.copies, f.paper_size, f.pages_per_sheet, idx === 0);

    const statusBadge = f.uploadStatus === "failed"
      ? el("span", { class: "badge badge-err", text: t("fileStatusFailed") })
      : f.uploadStatus === "uploading"
        ? el("span", { class: "badge badge-gold", text: t("fileStatusUploading", { p: "" }).replace("… %", "…") })
        : el("span", { class: "badge badge-neutral", text: est ? rupee(est.total) : t("fileStatusReady") });

    const seg = (label, key, optA, optB) => el("div", { class: "seg-group", role: "group", "aria-label": label + " — " + f.name },
      ...[[false, optA], [true, optB]].map(([val, txt]) =>
        el("button", {
          type: "button",
          class: "seg-btn",
          "aria-pressed": String(f[key] === val),
          text: txt,
          onclick: () => { f[key] = val; f.own[key] = true; renderFiles(); }
        })
      )
    );

    const copiesCtrl = el("div", { class: "stepper-ctrl", "aria-label": t("optCopies") },
      el("button", { type: "button", text: "−", "aria-label": t("optCopies") + " -", onclick: () => { f.copies = Math.max(1, f.copies - 1); f.own.copies = true; renderFiles(); } }),
      el("span", { text: "×" + f.copies }),
      el("button", { type: "button", text: "+", "aria-label": t("optCopies") + " +", onclick: () => { f.copies = Math.min(500, f.copies + 1); f.own.copies = true; renderFiles(); } })
    );

    const paperSel = el("select", { class: "select-compact", "aria-label": t("optPaper") },
      el("option", { value: "A4", selected: f.paper_size === "A4", text: "A4" }),
      el("option", { value: "A3", selected: f.paper_size === "A3", text: "A3" })
    );
    paperSel.addEventListener("change", () => { f.paper_size = paperSel.value; f.own.paper_size = true; renderFiles(); });

    const orientSel = el("select", { class: "select-compact", "aria-label": t("optOrient") },
      el("option", { value: "portrait", selected: f.orientation === "portrait", text: t("portrait") }),
      el("option", { value: "landscape", selected: f.orientation === "landscape", text: t("landscape") })
    );
    orientSel.addEventListener("change", () => { f.orientation = orientSel.value; f.own.orientation = true; renderFiles(); });

    const ppsSel = el("select", { class: "select-compact", "aria-label": t("optPps"), title: t("optPps") },
      ...[1, 2, 4, 6, 8, 9, 12, 16].map(n => el("option", { value: String(n), selected: f.pages_per_sheet === n, text: n === 1 ? t("ppsOpt1") : t("ppsOptN", { n }) }))
    );
    ppsSel.addEventListener("change", () => { f.pages_per_sheet = Number(ppsSel.value); f.own.pages_per_sheet = true; renderFiles(); });

    const rangeBtn = el("button", {
      type: "button",
      class: "btn btn-ghost",
      text: f.rangeOpen ? t("choosePages") : t("allPages"),
      onclick: () => {
        f.rangeOpen = !f.rangeOpen;
        if (!f.rangeOpen) { f.range = ""; f.blankSkipped = 0; }
        renderFiles();
      }
    });

    const rangeInp = el("input", {
      type: "text",
      class: "input-field",
      style: "margin-top:10px;",
      placeholder: t("rangePh"),
      value: f.range,
      hidden: !f.rangeOpen,
      "aria-label": t("choosePages") + " — " + f.name
    });
    const rangeErr = el("p", { class: "file-meta", style: "color:var(--semantic-error);", hidden: true });
    const checkRange = () => {
      const bad = f.range && !parseRange(f.range, f.pages);
      rangeErr.hidden = !bad;
      rangeErr.textContent = f.pages ? t("rangeErr", { n: f.pages }) : t("rangeErrU");
    };
    rangeInp.addEventListener("input", () => {
      f.range = rangeInp.value.trim();
      f.blankSkipped = 0;
      checkRange();
      renderSummary();
    });
    checkRange();

    let scanNode = null;
    if (f.scan) {
      const s = f.scan;
      if (!s.done) {
        scanNode = el("p", { class: "file-meta", style: "margin-top:8px;color:var(--gold-primary);", text: t("tipScanning", { i: s.checked, n: Math.min(s.total, 60) }) });
      } else if (s.blank.length && s.blank.length < s.total && !f.range) {
        const keep = [];
        for (let i = 1; i <= s.total; i++) if (!s.blank.includes(i)) keep.push(i);
        scanNode = el("div", { class: "alert-banner alert-info" },
          el("span", { text: t("tipBlank", { n: s.blank.length, p: s.blank.join(", "),
            // real saving with this file's colour, sides, copies, paper and pages-per-sheet
            rs: rupee(Math.max(0, tprintCost(s.total, f.color, f.doubleside, f.copies, f.paper_size, f.pages_per_sheet, idx === 0).total
                              - tprintCost(keep.length, f.color, f.doubleside, f.copies, f.paper_size, f.pages_per_sheet, idx === 0).total)) }) }),
          el("button", { type: "button", class: "btn btn-ghost tip-apply", text: t("tipApply"), onclick: () => { f.range = keep.join(","); f.rangeOpen = true; f.blankSkipped = s.blank.length; renderFiles(); } })
        );
      } else if (s.colour.length && !f.color) {
        scanNode = el("p", { class: "file-meta", style: "margin-top:8px;color:var(--text-secondary);", text: t("tipColourInfo", { p: s.colour.slice(0, 8).join(", ") }) });
      }
    }

    return el("li", { class: "file-card", "data-fid": String(f.id) },
      el("div", { class: "file-card-top" },
        el("div", { class: "file-name-row" },
          el("p", { class: "file-name", text: (idx + 1) + ". " + f.name }),
          el("p", { class: "file-meta", text: metaParts.join(" · ") })
        ),
        el("div", { class: "file-actions" },
          statusBadge,
          el("button", { type: "button", class: "icon-btn", "aria-label": t("previewBtn") + " " + f.name, title: t("previewBtn"), onclick: () => openPrintPreview([f]) }, icon("eye", 16)),
          el("button", { type: "button", class: "icon-btn", disabled: idx === 0, "aria-label": t("moveUpBtn"), title: t("moveUpBtn"), onclick: () => { const tmp = files[idx - 1]; files[idx - 1] = f; files[idx] = tmp; renderFiles(); } }, icon("up", 16)),
          el("button", { type: "button", class: "icon-btn", disabled: idx === files.length - 1, "aria-label": t("moveDownBtn"), title: t("moveDownBtn"), onclick: () => { const tmp = files[idx + 1]; files[idx + 1] = f; files[idx] = tmp; renderFiles(); } }, icon("down", 16)),
          el("button", { type: "button", class: "icon-btn", "aria-label": t("removeBtn") + " " + f.name, title: t("removeBtn"), onclick: () => { files = files.filter(x => x.id !== f.id); renderFiles(); } }, icon("trash", 16))
        )
      ),
      el("div", { class: "file-controls-grid" },
        seg(t("optInk"), "color", t("bw"), t("color")),
        seg(t("optSides"), "doubleside", t("single"), t("duplex")),
        copiesCtrl,
        paperSel,
        orientSel,
        ppsSel,
        rangeBtn
      ),
      rangeInp,
      rangeErr,
      scanNode
    );
  }

  // Same rule as the server and T Print: the B&W minimum applies to a number's first order of the (UTC) day.
  // This phone remembers its own orders, so a second order today is estimated without it.
  function firstOrderToday() {
    const me = loadMe(), phone = validPhone($("#cust-phone").value);
    if (!me || !phone || me.phone !== phone) return true;
    const dayStart = Date.parse(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
    return !loadLocalOrders().some(o => (o.at || 0) >= dayStart);
  }

  function computeSummary() {
    let total = 0, totalPages = 0, totalSheets = 0, unknown = 0, anyMin = false;
    const minToday = firstOrderToday();
    const rows = files.map((f, i) => {
      const p = selectedPages(f);
      if (p == null) {
        unknown++;
        return { name: f.name, pages: null, cost: null, minApplied: false };
      }
      const q = tprintCost(p, f.color, f.doubleside, f.copies, f.paper_size, f.pages_per_sheet, minToday && i === 0);
      q.minP = RATES[f.paper_size].bw.min;
      total += q.total;
      totalPages += p * f.copies;
      totalSheets += q.sheets;
      if (q.minApplied) anyMin = true;
      return { name: f.name, pages: p * f.copies, sheets: q.sheets, cost: q.total, minApplied: q.minApplied, minP: q.minP };
    });
    return { total, totalPages, totalSheets, unknown, anyMin, rows };
  }

  function renderSummary() {
    const s = computeSummary();
    $("#summary-box").hidden = files.length === 0;
    $("#summary-empty").hidden = files.length > 0;
    $("#sum-docs").textContent = String(files.length);
    $("#sum-pages").textContent = files.length ? s.totalPages + (s.unknown ? "+" : "") : "0";
    $("#sum-sheets").textContent = files.length ? s.totalSheets + (s.unknown ? "+" : "") : "0";
    $("#sum-total").textContent = rupee(s.total) + (s.unknown ? " +" : "");

    $("#summary-breakdown").replaceChildren(...s.rows.map(r =>
      el("li", {},
        el("span", { text: r.name + (r.pages != null ? " (" + r.pages + "p · " + r.sheets + " " + t("sheetsShort") + ")" : " (" + t("pagesAtShop") + ")") + (r.minApplied ? " · " + t("minTag", { p: r.minP }) : "") }),
        el("strong", { text: r.cost != null ? rupee(r.cost) : t("atShopCost") })
      )
    ));
    $("#summary-note").textContent = t("sumMinNote", { a4: RATES.A4.bw.min, a3: RATES.A3.bw.min }) + (s.unknown ? " " + t("sumUnknownNote") : "");
    $("#clear-all-btn").disabled = files.length === 0;
    $("#print-preview-btn").hidden = files.length === 0;
    const sendBtn = $("#send-btn");
    if (uploadState !== "uploading") {
      sendBtn.textContent = uploadState === "failed" ? t("retryBtn") : t("sendBtn");
    }
    updateStepper();
  }

  function renderFiles() {
    $("#file-list").replaceChildren(...files.map((f, i) => renderFileCard(f, i)));
    renderSummary();
    renderPayChoice();
    renderRewardsClaim();
  }

  function updateStepper() {
    const activeOrder = currentOrderCode && orderCache[currentOrderCode];
    const hasFiles = files.length > 0;
    const pay = activeOrder && activeOrder.payment;
    const waitingPay = activeOrder && (activeOrder.status === "received" || (pay && pay.mode === "prepaid" && pay.status !== "paid" && activeOrder.status === "pending"));
    const states = hasFiles || !activeOrder
      ? [hasFiles ? "done" : "active", hasFiles ? "active" : "idle", "idle", "idle"]
      : ["done", "done", waitingPay ? "active" : "done", waitingPay ? "idle" : (activeOrder.status === "collected" ? "done" : "active")];
    states.forEach((st, i) => {
      const a = $("#step-0" + (i + 1));
      a.dataset.state = st;
      if (st === "active") a.setAttribute("aria-current", "step"); else a.removeAttribute("aria-current");
    });
    $("#step-04").setAttribute("href", $("#order-pass").hidden ? "#location" : "#order-pass");
  }

  /* ============ Order Submission with Retry Preservation ============ */
  function submitOrder() {
    hideFormError();
    const name = $("#cust-name").value.trim();
    const phone = validPhone($("#cust-phone").value);
    if (!name) { showFormErrorT("errName"); $("#cust-name").focus(); return; }
    if (!phone) { showFormErrorT("errPhone"); $("#cust-phone").focus(); return; }
    if (!files.length) { showFormErrorT("errFiles"); return; }
    if (files.some(f => f.range && !parseRange(f.range, f.pages))) { showFormErrorT("errRange"); return; }
    if (files.reduce((acc, f) => acc + f.file.size, 0) > MAX_ORDER_MB * 1048576) {
      showFormErrorT("errTotal", { max: MAX_ORDER_MB }); return;
    }

    const sum = computeSummary();
    const fd = new FormData();
    fd.append("name", name);
    fd.append("phone", phone);
    fd.append("notes", $("#cust-notes").value.trim());
    if (joinGroup) fd.append("group", joinGroup.code);
    if (!sum.unknown) fd.append("est_total", String(sum.total));
    const wantOnline = wantOnlinePay();
    fd.append("pay_mode", wantOnline ? "prepaid" : "counter");
    if (wantOnline && !$("#rw-claim").hidden && !$("#rw-claim-opt").hidden && $("#rw-claim-use").checked) {
      fd.append("use_rewards", "1");
      fd.append("reward_proofs", JSON.stringify(rwProofs()));
    }
    fd.append("options", JSON.stringify(files.map(f => ({
      color: f.color,
      doubleside: f.doubleside,
      duplex_edge: f.duplex_edge,
      paper_size: f.paper_size,
      orientation: f.orientation,
      pages_per_sheet: f.pages_per_sheet,
      copies: f.copies,
      pages_range: (f.range || "").replace(/\s+/g, ""),
      est_pages: f.pages,
      blank_skipped: f.range ? (f.blankSkipped || 0) : 0
    }))));
    files.forEach(f => fd.append("files[]", f.file, f.name));

    const btn = $("#send-btn"), barWrap = $("#upload-progress"), barFill = $("#upload-progress-fill");
    uploadState = "uploading";
    btn.disabled = true;
    barWrap.hidden = false;
    barFill.style.width = "0%";
    files.forEach(f => { f.uploadStatus = "uploading"; });
    renderFiles();

    const xhr = new XMLHttpRequest();
    xhr.open("POST", API + "order.php");
    Object.entries(payHeaders()).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    xhr.upload.onprogress = ev => {
      if (!ev.lengthComputable) return;
      const pct = Math.round((ev.loaded / ev.total) * 100);
      barFill.style.width = pct + "%";
      btn.textContent = t("uploadingBtn", { p: pct });
    };
    const markFailed = msg => {
      uploadState = "failed";
      btn.disabled = false;
      barWrap.hidden = true;
      files.forEach(f => { f.uploadStatus = "failed"; });
      renderFiles();
      if (msg) showFormError(msg); else showFormErrorT("errNet");
    };
    xhr.onerror = () => markFailed(t("errNet"));
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status !== 201 || !data.code) {
        if (xhr.status === 409 && wantOnline) {          // can't be paid online: fall back to the counter choice
          const c = $('input[name="pay-mode"][value="counter"]'); if (c) c.checked = true;
        }
        markFailed(data.error || t("errNet"));
        return;
      }
      uploadState = "idle";
      btn.disabled = false;
      barWrap.hidden = true;
      saveOrder({ code: data.code, token: data.token, at: Date.now() });
      const placed = { code: data.code, token: data.token };
      saveMe({ name, phone });
      currentOrderCode = data.code;
      files = [];
      $("#cust-notes").value = "";
      renderFiles();
      toast(t("orderPlaced", { code: "#" + data.code }));
      rwCheck.at = 0;
      if (data.paid_by_rewards) toast(t("paidRewardsToast", { code: "#" + data.code }));
      refreshOrders().then(() => { if (data.pay_mode === "prepaid" && !data.paid_by_rewards) startCheckout(placed); });
      $("#order-pass").scrollIntoView({ behavior: "smooth", block: "center" });
    };
    xhr.send(fd);
  }

  /* Online payment is possible only when the server can price every file itself (PDF / photo). */
  const canPrepay = () => files.length > 0 && files.every(f => ["pdf", "jpg", "jpeg", "png"].includes(f.ext) && Number.isInteger(f.pages) && f.pages > 0);
  let payChoiceByUser = false;   // once the customer picks, we never change it for them
  function renderPayChoice() {
    const box = $("#pay-choice");
    if (!box) return;
    box.hidden = !payOnline;
    if (!payOnline) return;
    if (!box.dataset.wired) {
      box.dataset.wired = "1";
      box.addEventListener("change", () => { payChoiceByUser = true; renderRewardsClaim(); });
    }
    const ok = canPrepay();
    const on = $('input[name="pay-mode"][value="prepaid"]'), off = $('input[name="pay-mode"][value="counter"]');
    on.disabled = files.length > 0 && !ok;          // with no files yet there is nothing to decide
    if (on.disabled && on.checked) off.checked = true;
    else if (!payChoiceByUser && ok) on.checked = true;
    $("#pay-choice-note").textContent = files.length && !ok ? t("payOnlineNA") : "";
    $("#pay-test-badge").hidden = !payTest;
  }

  /* ============ CLUTCH Rewards: claim before paying ============ */
  // The balance is shown only to a phone that holds the private link of an earlier paid order of the same
  // number (the server checks this); otherwise the customer is told how to use rewards at the counter.
  let rwCheck = { phone: "", verified: false, balance: 0, at: 0 };
  let rwUseByUser = null;
  let rwTimer = null;
  const rwProofs = () => loadLocalOrders().filter(x => x.token).slice(0, 20).map(x => ({ code: x.code, token: x.token }));
  async function rewardsApi(body) {
    const r = await fetch(API + "rewards.php", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  }
  let rwPending = "";
  async function checkRewards(phone, force) {
    if (!phone || rwPending === phone) return;
    if (!force && rwCheck.phone === phone && Date.now() - rwCheck.at < 60000) return;
    rwPending = phone;
    const proofs = rwProofs();
    let next = { phone, verified: false, balance: 0, at: Date.now() };
    if (proofs.length) {
      try {
        const { status, data } = await rewardsApi({ action: "check", phone, proofs });
        if (status === 200 && data.verified) next = { phone, verified: true, balance: Number(data.balance || 0), at: Date.now() };
      } catch { next.at = 0; }
    }
    rwCheck = next;
    rwPending = "";
    renderRewardsClaim();
    renderPass();
  }
  const scheduleRewardsCheck = () => { clearTimeout(rwTimer); rwTimer = setTimeout(() => checkRewards(validPhone($("#cust-phone").value)), 450); };
  function rewardUsePaise(totalPaise, online) {   // same rule as reward_claim_paise() on the server
    let use = Math.max(0, Math.min(Math.round(rwCheck.balance * 100), totalPaise));
    const rest = totalPaise - use;
    if (online && rest > 0 && rest < 100) use = Math.max(0, totalPaise - 100);
    return use;
  }
  const wantOnlinePay = () => payOnline && canPrepay() && ($('input[name="pay-mode"]:checked') || {}).value === "prepaid";
  function renderRewardsClaim() {
    const box = $("#rw-claim");
    if (!box) return;
    const phone = validPhone($("#cust-phone").value);
    if (!phone || !files.length) { box.hidden = true; return; }
    box.hidden = false;
    const opt = $("#rw-claim-opt"), cb = $("#rw-claim-use"), note = $("#rw-claim-note");
    const off = msg => { opt.hidden = true; cb.checked = false; note.textContent = msg; };
    if (!rwCheck.verified || rwCheck.phone !== phone) { $("#rw-claim-bal").textContent = ""; return off(t("rwClaimProve")); }
    $("#rw-claim-bal").textContent = rupee(rwCheck.balance);
    if (rwCheck.balance <= 0) return off(t("rwClaimNone"));
    if (!wantOnlinePay()) return off(t("rwClaimCounter"));
    const total = Math.round(computeSummary().total * 100);
    const use = rewardUsePaise(total, true);
    if (use <= 0) return off(t("rwClaimMin"));
    opt.hidden = false;
    cb.checked = rwUseByUser !== false;
    $("#rw-claim-text").textContent = t("rwClaimUse", { u: rupee(use / 100) });
    const floored = use < Math.min(Math.round(rwCheck.balance * 100), total);   // ₹1 left for Razorpay
    note.textContent = !cb.checked ? "" : total - use <= 0 ? t("rwClaimFree")
      : t("rwClaimPay", { p: rupee((total - use) / 100) }) + (floored ? " " + t("rwClaimFloor", { u: rupee(use / 100) }) : "");
  }
  // Order page, pay-at-counter order with a confirmed price: use rewards before paying the rest.
  function rewardsPassBox(o, rw, net) {
    const me = loadMe();
    if (me && me.phone && rwCheck.phone !== me.phone) checkRewards(me.phone);
    if (rw.paise > 0) {
      return el("div", { class: "rw-claim" },
        el("div", { class: "rw-claim-head" }, el("span", { class: "badge badge-gold", text: "CLUTCH Rewards" }), el("strong", { text: "−" + rupee(rw.paise / 100) })),
        el("p", { class: "file-meta", text: net > 0 ? t("rwPassApplied", { r: rupee(rw.paise / 100), p: rupee(net) }) : t("rwPassFree", { r: rupee(rw.paise / 100) }) }),
        rw.state === "held" ? el("button", { type: "button", class: "btn btn-ghost", text: t("rwPassUndo"), onclick: () => rewardsOnOrder(o, "release") }) : null);
    }
    if (rwCheck.verified && me && rwCheck.phone === me.phone && rwCheck.balance > 0) {
      return el("div", { class: "rw-claim" },
        el("div", { class: "rw-claim-head" }, el("span", { class: "badge badge-gold", text: "CLUTCH Rewards" }), el("strong", { text: rupee(rwCheck.balance) })),
        el("button", { type: "button", class: "btn btn-primary", style: "width:100%;", text: t("rwPassUse"), onclick: e => { e.currentTarget.disabled = true; rewardsOnOrder(o, "apply"); } }));
    }
    return null;
  }
  async function rewardsOnOrder(o, action) {
    try {
      const { status, data } = await rewardsApi({ action, code: o.code, token: o.token, proofs: rwProofs() });
      if (status === 200 && data.payment) {
        if (orderCache[o.code]) orderCache[o.code].payment = data.payment;
        toast(t(action === "apply" ? "rwApplied" : "rwReleased"));
      } else toast(data.error || t("rwApplyFail"));
    } catch { toast(t("rwApplyFail")); }
    rwCheck.at = 0;
    const me = loadMe();
    if (me && me.phone) checkRewards(me.phone, true);
    await refreshOrders();
  }

  /* ============ Order Pass, Payment & Rewards ============ */
  const loadLocalOrders = () => { try { const v = JSON.parse(localStorage.getItem(STORE_ORDERS) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
  const saveOrders = l => { try { localStorage.setItem(STORE_ORDERS, JSON.stringify(l.slice(0, 20))); } catch {} };
  const saveOrder = o => saveOrders([o, ...loadLocalOrders().filter(x => x.code !== o.code)]);
  const loadMe = () => { try { const v = JSON.parse(localStorage.getItem(STORE_ME) || "null"); return v && v.phone ? v : null; } catch { return null; } };
  const saveMe = v => { try { localStorage.setItem(STORE_ME, JSON.stringify(v)); } catch {} };
  const orderLink = o => o && o.token ? location.origin + location.pathname + "?order=" + encodeURIComponent(o.code) + "&t=" + encodeURIComponent(o.token) : location.origin + location.pathname + "#workspace";

  async function refreshOrders() {
    const gone = [];
    const list = loadLocalOrders().sort((a, b) => (b.at || 0) - (a.at || 0));
    if (!currentOrderCode && list.length) currentOrderCode = list[0].code;
    await Promise.all(list.filter(o => o.token).map(async o => {
      try {
        const r = await fetch(API + "status.php?code=" + encodeURIComponent(o.code) + "&t=" + encodeURIComponent(o.token), { cache: "no-store", headers: payHeaders() });
        if (r.ok) orderCache[o.code] = await r.json();
        else if (r.status === 404) gone.push(o.code);    // wrong / old link: never show it as an order
      } catch {}
    }));
    if (gone.length) {
      saveOrders(loadLocalOrders().filter(x => !gone.includes(x.code)));
      gone.forEach(c => { delete orderCache[c]; });
      if (gone.includes(currentOrderCode)) currentOrderCode = null;
      toast(t("orderNotFound", { code: "#" + gone[0] }));
    }
    renderPass();
  }

  function upiLink(o, amount) {
    /* Strict rule compliance: Omit UPI payee name (pn) completely */
    const q = new URLSearchParams({
      pa: SHOP.upi.id,
      mc: SHOP.upi.mc,
      am: Number(amount).toFixed(2),
      cu: "INR",
      tn: o.code
    });
    return "upi://pay?" + q.toString().replace(/\+/g, "%20").replace(/%40/g, "@");
  }

  function renderQR(url) {
    if (lastQrUrl === url) return;
    lastQrUrl = url;
    const box = $("#qr-box");
    box.classList.remove("has-qr");
    box.textContent = "QR · #CP";
    loadQrLib().then(QR => {
      box.replaceChildren();
      box.classList.add("has-qr");
      new QR(box, { text: url, width: 96, height: 96, colorDark: "#0B0D10", colorLight: "#FFFFFF" });
    }).catch(() => {
      box.classList.remove("has-qr");
      box.textContent = "Token Link Ready";
    });
  }

  function renderPass() {
    const list = loadLocalOrders().sort((a, b) => (b.at || 0) - (a.at || 0));
    const o = list.find(x => x.code === currentOrderCode) || list[0];
    $("#my-orders").hidden = list.length < 2;
    $("#my-orders-list").replaceChildren(...list.slice(0, 6).map(x =>
      el("button", {
        type: "button",
        class: "cat-tab",
        "aria-selected": String(o && x.code === o.code),
        text: "#" + x.code,
        onclick: () => { currentOrderCode = x.code; renderPass(); }
      })
    ));

    // The order pass and rewards card appear only once this browser has an order.
    $("#order-pass").hidden = !o;
    if ($("#rw-card")) $("#rw-card").hidden = !o;
    if (!o) {
      $("#token-number").textContent = "#CP-···";
      $("#token-badge").textContent = t("bPreview");
      $("#token-badge").className = "badge badge-neutral";
      $("#qr-box").classList.remove("has-qr");
      $("#qr-box").textContent = "T FIX®";
      $("#pass-status").textContent = t("passEmpty");
      $("#pass-total").textContent = "—";
      $("#pass-file-list").replaceChildren();
      $("#pay-box").replaceChildren();
      $("#copy-token-btn").disabled = true;
      $("#copy-link-btn").disabled = true;
      renderRewards(null);
      updateStepper();
      return;
    }

    const s = orderCache[o.code];
    const st = s ? s.status : "pending";
    const statusMap = {
      pending: ["bPending", "badge-neutral", srvOnline ? "pPendingOn" : "pPendingOff"],
      received: ["bReceived", "badge-gold", "pReceived"],
      paid: ["bPaid", "badge-gold", "pPaid"],
      printing: ["bPrinting", "badge-gold", "pPrinting"],
      ready: ["bReady", "badge-ok", "pReady"],
      collected: ["bCollected", "badge-ok", "pCollected"],
      cancelled: ["bCancelled", "badge-err", "pCancelled"]
    };
    let [bKey, bCls, pKey] = statusMap[st] || statusMap.pending;
    const pay = (s && s.payment) || { mode: "counter", status: "none" };
    const prepaid = pay.mode === "prepaid";
    if (prepaid && st === "pending" && pay.status !== "paid") {
      [bKey, bCls, pKey] = pay.status === "pending" ? ["bPayConfirming", "badge-gold", "pPrepaidPending"]
        : pay.status === "failed" ? ["bAwaitPay", "badge-err", "pPrepaidFailed"] : ["bAwaitPay", "badge-warn", "pPrepaidUnpaid"];
    } else if (prepaid && pay.status === "paid" && st === "pending") {
      [bKey, bCls, pKey] = ["bPaid", "badge-ok", "pPrepaidPaid"];
    }
    const tokStr = "#" + o.code;
    $("#token-number").textContent = tokStr;
    $("#token-badge").textContent = t(bKey);
    $("#token-badge").className = "badge " + bCls;
    $("#copy-token-btn").disabled = false;
    $("#copy-link-btn").disabled = false;
    $("#copy-token-btn").onclick = () => copyText(tokStr, t("copiedTok", { tok: tokStr }));
    $("#copy-link-btn").onclick = () => copyText(orderLink(o), t("copiedLink"));
    renderQR(orderLink(o));

    // Prepaid: the server's saved amount is final. Counter: the shop's confirmed price, else the estimate.
    const amount = prepaid && pay.amount_paise != null ? pay.amount_paise / 100
      : s && s.confirmed_total != null ? s.confirmed_total : s && s.est_total;
    const confirmed = prepaid || !!(s && s.confirmed_total != null);
    const amtText = amount != null ? rupee(amount) : "";
    const rw = pay.reward || { paise: 0, state: "" };
    const rwRs = (rw.paise || 0) / 100;
    const netCounter = !prepaid && amount != null ? Math.max(0, Math.round((amount - rwRs) * 100) / 100) : null;
    $("#pass-total").textContent = amount == null ? t("atShopPrice")
      : !prepaid && rwRs > 0 ? rupee(netCounter) + " · " + t("rwLine", { r: rupee(rwRs) })
      : prepaid && rwRs > 0 ? amtText + " · " + t("rwLine", { r: rupee(rwRs) })
      : amtText + (confirmed ? "" : " " + t("estTag"));
    const statusText = !prepaid && rwRs > 0 && st === "received"
      ? (netCounter > 0 ? t("pReceived", { amt: rupee(netCounter) }) : t("pRewardsCovered"))
      : t(pKey, { amt: amtText });
    $("#pass-status").textContent = statusText + (s && s.group ? " · Group: " + s.group.title : "");

    $("#pass-file-list").replaceChildren(...((s && s.files) || []).map(f =>
      el("li", { style: "display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid var(--border-default);" },
        el("span", { text: f.error ? f.name + " — " + t("problemLbl") + " " + f.error : f.name + (f.pages ? " (" + f.pages + "p × " + f.copies + ")" : "") }),
        el("strong", { text: f.cost != null ? rupee(f.cost) : "" })
      )
    ));

    const payBox = $("#pay-box");
    const ui = payUi[o.code] || {};
    const note = ui.note ? el("div", { class: "alert-banner " + (ui.noteKind === "error" ? "alert-error" : ui.noteKind === "warn" ? "alert-warn" : "alert-info"), role: "status", text: ui.note }) : null;
    if (prepaid) {
      const testBadge = pay.test ? el("span", { class: "badge badge-warn", text: t("payTestBadge") }) : null;
      if (pay.status === "paid") {
        const paidText = pay.ref === "REWARDS" ? t("paidRewards", { r: rupee(rwRs) })
          : rwRs > 0 ? t("paidOnlineRw", { amt: rupee((pay.paid_paise || pay.amount_paise) / 100), r: rupee(rwRs) }) + (pay.ref ? " · " + pay.ref : "")
          : t("paidOnline", { amt: rupee((pay.paid_paise || pay.amount_paise) / 100) }) + (pay.ref ? " · " + pay.ref : "");
        payBox.replaceChildren(el("div", { class: "alert-banner alert-ok", style: "margin-top:12px;" },
          el("span", { text: paidText }), testBadge));
      } else if (st === "cancelled") {
        payBox.replaceChildren();
      } else if (pay.status === "pending") {
        payBox.replaceChildren(el("div", { class: "bulk-box" }, testBadge,
          el("p", { class: "file-meta", text: t("pPrepaidPending") }),
          el("button", { type: "button", class: "btn btn-ghost", text: t("payCheckAgain"), onclick: () => syncPayment(o) })));
      } else {
        const canPay = pay.online && o.token;
        payBox.replaceChildren(el("div", { class: "bulk-box" }, testBadge, note,
          rwRs > 0 ? el("div", { class: "rw-line" }, el("span", { text: "CLUTCH Rewards" }), el("strong", { text: "−" + rupee(rwRs) })) : null,
          canPay ? el("button", { type: "button", id: "rzp-pay-btn", class: "btn btn-primary", style: "width:100%;margin:8px 0;",
            disabled: ui.busy ? "" : null, text: ui.busy ? t("rzpCreating") : t("payNowBtn", { amt: amtText }),
            onclick: () => startCheckout(o) }) : el("p", { class: "file-meta", text: t("rzpCreateFail") }),
          el("div", { style: "display:flex;flex-wrap:wrap;gap:8px;" },
            el("button", { type: "button", class: "btn btn-ghost", text: t("payCheckAgain"), onclick: () => syncPayment(o) }),
            el("button", { type: "button", class: "btn btn-ghost", text: t("payCounterInstead"), onclick: () => payAtCounterInstead(o) }))));
      }
    } else if (pay.legacy_ref && st !== "cancelled") {
      // Paid online through the earlier checkout (before this payment system): never ask again.
      payBox.replaceChildren(el("div", { class: "alert-banner alert-ok", style: "margin-top:12px;" },
        el("span", { text: t("paidOnline", { amt: amtText }) + " · " + pay.legacy_ref })));
    } else if (o.token && st === "received" && confirmed && amount != null && Number(amount) >= 1) {
      // Pay-at-counter orders: claim CLUTCH Rewards first, then UPI the rest to the shop (staff verify it).
      const rwBox = rewardsPassBox(o, rw, netCounter);
      if (netCounter <= 0) {
        payBox.replaceChildren(el("div", { class: "bulk-box" }, rwBox));
        renderAlertBox(o, st);
        renderRewards(s);
        updateStepper();
        return;
      }
      const mobile = window.matchMedia("(pointer: coarse)").matches;
      payBox.replaceChildren(el("div", { class: "bulk-box" }, rwBox,
        mobile ? el("a", { class: "btn btn-secondary", style: "width:100%;margin-bottom:10px;", href: upiLink(o, netCounter), text: t("upiPayBtn", { amt: rupee(netCounter) }) }) : null,
        el("details", { open: !mobile },
          el("summary", { style: "cursor:pointer;font-weight:600;", text: t("upiShowQr") }),
          el("img", { class: "upi-qr-img", src: "assets/gpay-qr.png", alt: "Counter payment QR for UPI " + SHOP.upi.id, width: "492", height: "492", loading: "lazy" })
        ),
        el("div", { style: "display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:10px;font-family:var(--font-mono);font-size:13px;" },
          el("span", { class: "text-secondary", text: t("upiIdLbl") }),
          el("strong", { text: SHOP.upi.id }),
          el("button", { type: "button", class: "btn btn-ghost", text: t("upiCopyBtn"), onclick: () => copyText(SHOP.upi.id, t("copiedUpi")) })
        ),
        el("p", { class: "file-meta", style: "margin-top:8px;", text: t("upiNote", { tok: tokStr }) })
      ));
    } else {
      payBox.replaceChildren();
    }

    renderAlertBox(o, st);
    renderRewards(s);
    updateStepper();
  }

  function renderRewards(s) {
    const r = s && s.rewards;
    $("#rw-balance").textContent = rupee(r ? r.balance : 0);
    const pct = r && r.step ? Math.min(100, Math.max(0, ((r.step - r.next_in) / r.step) * 100)) : 0;
    $("#rw-bar").style.width = pct + "%";
    const info = [];
    if (r) {
      info.push(t("rwNext", { n: rupee(r.next_in).replace("₹", "") }));
      if (r.order_reward > 0) info.push(t("rwEarned", { r: r.order_reward }));
      else if (s.status !== "collected" && s.status !== "cancelled") info.push(t("rwSoon"));
    }
    $("#rw-meta").textContent = info.join(" · ");
    const hist = (r && r.history) || [];
    $("#rw-hist-wrap").hidden = !hist.length;
    $("#rw-hist").replaceChildren(...hist.map(h =>
      el("li", { style: "display:flex;justify-content:space-between;gap:8px;padding:4px 0;" },
        el("span", { text: h.kind === "credit" ? t("rwCredit", { code: h.code || "", amt: h.amount })
          : h.kind === "return" ? t("rwReturnedOn", { code: h.code || "" })
          : h.code ? t("rwUsedOn", { code: h.code }) : t("rwUsed") }),
        el("strong", { text: (h.points > 0 ? "+" : "−") + rupee(Math.abs(h.points)) })
      )
    ));
  }

  /* ============ Ready Web Push Alerts ============ */
  const alertsOn = () => { try { return JSON.parse(localStorage.getItem(STORE_ALERTS) || "[]"); } catch { return []; } };
  function renderAlertBox(o, status) {
    const box = $("#alert-box"), btn = $("#alert-btn"), note = $("#alert-note");
    const show = o && o.token && !["ready", "collected", "cancelled"].includes(status);
    box.hidden = !show;
    if (!show) return;
    const pushSupported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    if (!pushSupported) { btn.disabled = true; note.textContent = t("alertNo"); note.hidden = false; return; }
    if (Notification.permission === "denied") { btn.disabled = true; note.textContent = t("alertBlocked"); note.hidden = false; return; }
    const active = alertsOn().includes(o.code);
    btn.disabled = active;
    btn.textContent = active ? t("alertOn") : t("alertBtn");
    btn.onclick = async () => {
      try {
        if (await Notification.requestPermission() !== "granted") return;
        const reg = await navigator.serviceWorker.register("sw.js");
        await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          const k = await (await fetch(API + "push.php?action=key", { cache: "no-store" })).json();
          const b64 = k.key.replace(/-/g, "+").replace(/_/g, "/");
          const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
          sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
        }
        const res = await fetch(API + "push.php?action=subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: o.code, token: o.token, endpoint: sub.endpoint })
        });
        if (res.ok) {
          localStorage.setItem(STORE_ALERTS, JSON.stringify([o.code, ...alertsOn().filter(c => c !== o.code)].slice(0, 20)));
          toast(t("alertDone"));
          renderPass();
        }
      } catch { toast(t("alertNo")); }
    };
  }

  /* ============ Class / Group Orders ============ */
  const loadGroups = () => { try { const v = JSON.parse(localStorage.getItem(STORE_GROUPS) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
  const saveGroups = l => { try { localStorage.setItem(STORE_GROUPS, JSON.stringify(l.slice(0, 10))); } catch {} };

  function renderCounterBanner() {
    const b = $("#counter-banner");
    if (b) b.hidden = !counterMode || counterDismissed;
  }

  function renderJoinBanner() {
    const b = $("#group-banner");
    b.hidden = !joinGroup;
    if (!joinGroup) return;
    $("#group-join-title").textContent = joinGroup.title + " · " + joinGroup.code;
  }

  async function loadJoinGroup(code) {
    try {
      const r = await fetch(API + "group.php?action=info&code=" + encodeURIComponent(code), { cache: "no-store" });
      if (!r.ok) { if (r.status === 404 || r.status === 400) toast(t("grpNotFound")); return; }
      const d = await r.json();
      if (d.status === "open") { joinGroup = d; renderJoinBanner(); }
      else toast(t("grpClosed"));
    } catch {}
  }

  async function createGroup() {
    const errEl = $("#grp-err");
    errEl.hidden = true;
    const rawName = ($("#grp-name").value || $("#cust-name").value || "").trim();
    const rawPhoneVal = ($("#grp-phone").value || $("#cust-phone").value || "").trim();
    const phone = validPhone(rawPhoneVal);
    if (!rawName || !phone) { errEl.textContent = t("grpNeedProfile"); errEl.hidden = false; return; }
    const title = $("#grp-title").value.trim();
    if (!title) { errEl.textContent = t("grpNeedTitle"); errEl.hidden = false; $("#grp-title").focus(); return; }
    $("#grp-name").value = $("#cust-name").value = rawName;
    $("#grp-phone").value = $("#cust-phone").value = phone;
    saveMe({ name: rawName, phone });
    const btn = $("#grp-create"); btn.disabled = true;
    try {
      const r = await fetch(API + "group.php?action=create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          note: $("#grp-note").value.trim(),
          deadline: $("#grp-deadline").value,
          rep_name: rawName,
          rep_phone: phone
        })
      });
      const d = await r.json().catch(() => ({}));
      if (r.status !== 201) { errEl.textContent = d.error || t("grpCreateFail"); errEl.hidden = false; return; }
      saveGroups([{ code: d.code, admin: d.admin, title: d.title }, ...loadGroups()]);
      $("#grp-title").value = $("#grp-note").value = $("#grp-deadline").value = "";
      toast(t("grpCreated"));
      refreshGroups();
    } finally { btn.disabled = false; }
  }

  async function refreshGroups() {
    await Promise.all(loadGroups().map(async g => {
      try {
        const r = await fetch(API + "group.php?action=manage&code=" + encodeURIComponent(g.code) + "&admin=" + encodeURIComponent(g.admin), { cache: "no-store" });
        if (r.ok) grpCache[g.code] = await r.json();
      } catch {}
    }));
    renderGroups();
  }

  function renderGroups() {
    $("#my-groups").replaceChildren(...loadGroups().map(g => {
      const d = grpCache[g.code];
      const link = location.origin + location.pathname + "?group=" + g.code;
      const wa = "https://wa.me/?text=" + encodeURIComponent((d ? d.title : g.title) + " — " + link);
      return el("div", { class: "file-card" },
        el("div", { style: "display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;align-items:center;" },
          el("div", {},
            el("p", { class: "file-meta", text: t("grpTag") + " · " + g.code }),
            el("p", { class: "file-name", text: d ? d.title : g.title })
          ),
          el("div", { style: "display:flex;flex-wrap:wrap;gap:8px;" },
            el("a", { class: "btn btn-ghost", href: wa, target: "_blank", rel: "noopener noreferrer", text: t("grpShareWa") }),
            el("button", { type: "button", class: "btn btn-ghost", text: t("grpCopy"), onclick: () => copyText(link, t("copiedLink")) })
          )
        )
      );
    }));
  }

  /* ============ Rates & Environmental Stats ============ */
  function renderRates() {
    const rows = [
      [t("bw") + " · A4", RATES.A4.bw],
      [t("color") + " · A4", RATES.A4.colour],
      [t("bw") + " · A3", RATES.A3.bw],
      [t("color") + " · A3", RATES.A3.colour]
    ];
    $("#rate-cards").replaceChildren(...rows.map(([label, r]) =>
      el("div", { class: "surface-card", style: "padding:16px;" },
        el("span", { class: "status-label", text: label }),
        el("p", { style: "margin:8px 0 4px;font-size:1.3rem;font-weight:800;", text: t("rateSide", { p: rupee(r.single) }) }),
        el("p", { class: "file-meta", style: "color:var(--gold-primary);", text: t("rateBoth", { p: rupee(r.double) }) })
      )
    ));
    $("#rate-note").textContent = t("rateNote", { a4: RATES.A4.bw.min, a3: RATES.A3.bw.min });
  }

  async function loadGreen() {
    try {
      const r = await fetch(API + "stats.php", { cache: "no-store" });
      if (r.ok) greenStats = await r.json();
    } catch {}
    renderGreen();
  }
  function renderGreen() {
    $("#green-text").textContent = greenStats && greenStats.sheets_saved >= GREEN_MIN_SHEETS
      ? t("greenVal", { n: Number(greenStats.sheets_saved).toLocaleString("en-IN"), kg: greenStats.paper_kg })
      : "";
  }

  /* ============ Language Application ============ */
  function applyLang() {
    document.documentElement.lang = lang;
    $$("[data-i18n]").forEach(elNode => {
      elNode.textContent = t(elNode.dataset.i18n, {
        maxFiles: MAX_FILES,
        maxFileMb: MAX_FILE_MB,
        maxOrderMb: MAX_ORDER_MB,
        y: String(new Date().getFullYear())
      });
    });
    $$("[data-i18n-ph]").forEach(inp => { inp.placeholder = t(inp.dataset.i18nPh); });
    $("#lang-btn").textContent = t("langBtn");
    $("#lang-btn").setAttribute("aria-label", t("langAria"));
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {   // mouse: "Click", not "Tap"
      $("#drop-heading").textContent = t("dropTitleClick");
      $(".dropzone-sub").textContent = t("dropSubClick");
    }
    $$("#bulk-pps option").forEach(o => { o.textContent = o.value === "1" ? t("ppsOpt1") : t("ppsOptN", { n: o.value }); });
    const mt = $("#menu-toggle");
    mt.setAttribute("aria-label", t(mt.getAttribute("aria-expanded") === "true" ? "menuClose" : "menuOpen"));
    if (formErrKey && !$("#form-error").hidden) showFormErrorT(formErrKey.key, formErrKey.vars);
    renderGreen();

    const bwBtn = $('[data-bulk="color"][data-val="0"]'), colBtn = $('[data-bulk="color"][data-val="1"]');
    if (bwBtn && colBtn) {
      bwBtn.setAttribute("aria-pressed", String(!defaults.color));
      colBtn.setAttribute("aria-pressed", String(defaults.color));
    }
    const sBtn = $('[data-bulk="doubleside"][data-val="0"]'), dBtn = $('[data-bulk="doubleside"][data-val="1"]');
    if (sBtn && dBtn) {
      sBtn.setAttribute("aria-pressed", String(!defaults.doubleside));
      dBtn.setAttribute("aria-pressed", String(defaults.doubleside));
    }

    renderRates();
    updateStatusCards();
    renderFiles();
    renderPass();
    renderGroups();
    if (window.CPTools) {
      window.CPTools.renderDirectory();
      window.CPTools.renderWorkspace();
    }
  }

  /* ============ Boot & Event Binding ============ */
  function init() {
    /* Mobile menu drawer */
    const menuBtn = $("#menu-toggle"), drawer = $("#mobile-drawer");
    const setMenu = open => {
      drawer.hidden = !open;
      menuBtn.setAttribute("aria-expanded", String(open));
      menuBtn.setAttribute("aria-label", t(open ? "menuClose" : "menuOpen"));
    };
    menuBtn.addEventListener("click", () => setMenu(drawer.hidden));
    $$(".mobile-nav-link").forEach(a => a.addEventListener("click", () => setMenu(false)));
    document.addEventListener("click", e => {
      if (!drawer.hidden && !drawer.contains(e.target) && !menuBtn.contains(e.target)) setMenu(false);
    });
    document.addEventListener("keydown", e => {
      if (e.key !== "Escape") return;
      if (!$("#preview-modal").hidden) { closePrintPreview(); return; }
      if (!drawer.hidden) { setMenu(false); menuBtn.focus(); }
    });

    /* Dropzone */
    const dz = $("#dropzone"), inp = $("#file-input");
    dz.addEventListener("click", () => inp.click());
    dz.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inp.click(); } });
    dz.addEventListener("dragover", e => { e.preventDefault(); dz.classList.add("is-drag"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("is-drag"));
    dz.addEventListener("drop", e => {
      e.preventDefault();
      dz.classList.remove("is-drag");
      if (e.dataTransfer && e.dataTransfer.files) addFiles([...e.dataTransfer.files]);
    });
    inp.addEventListener("change", () => { addFiles([...inp.files]); inp.value = ""; });
    $("#add-more-btn").addEventListener("click", () => inp.click());

    /* Clear all: no confirmation dialog — clear at once, offer Undo for a few seconds */
    $("#clear-all-btn").addEventListener("click", () => {
      if (!files.length) return;
      const kept = files, keptState = uploadState;
      files = [];
      uploadState = "idle";
      renderFiles();
      toast(t("clearedN", { n: kept.length }), t("undoBtn"), () => { files = kept; uploadState = keptState; renderFiles(); });
    });

    /* Preview Modal Close */
    $("#preview-close").addEventListener("click", closePrintPreview);
    $("#preview-modal").addEventListener("click", e => { if (e.target.id === "preview-modal") closePrintPreview(); });
    $("#print-preview-btn").addEventListener("click", () => openPrintPreview(files.slice()));

    /* Settings for all files: a change applies at once to every file (live price), except a
       setting that was changed on that file by hand. "Apply to all" also resets those. */
    const setDefault = (k, v) => {
      defaults[k] = v;
      files.forEach(f => { if (!(f.own && f.own[k])) f[k] = v; });
      renderFiles();
    };
    $$("[data-bulk]").forEach(btn => btn.addEventListener("click", () => {
      const k = btn.dataset.bulk;
      $$(`[data-bulk="${k}"]`).forEach(b => b.setAttribute("aria-pressed", String(b === btn)));
      setDefault(k, btn.dataset.val === "1");
    }));
    $("#bulk-paper").addEventListener("change", e => setDefault("paper_size", e.target.value));
    $("#bulk-orient").addEventListener("change", e => setDefault("orientation", e.target.value));
    $("#bulk-pps").addEventListener("change", e => setDefault("pages_per_sheet", Number(e.target.value)));
    const setCopies = n => { $("#bulk-copies-val").textContent = String(n); setDefault("copies", n); };
    $("#bulk-copies-minus").addEventListener("click", () => setCopies(Math.max(1, defaults.copies - 1)));
    $("#bulk-copies-plus").addEventListener("click", () => setCopies(Math.min(500, defaults.copies + 1)));
    $("#apply-all-btn").addEventListener("click", () => {
      files.forEach(f => {
        f.color = defaults.color;
        f.doubleside = defaults.doubleside;
        f.paper_size = defaults.paper_size;
        f.orientation = defaults.orientation;
        f.pages_per_sheet = defaults.pages_per_sheet;
        f.copies = defaults.copies;
        f.own = {};
      });
      renderFiles();
      if (files.length) toast(t("appliedAllMsg"));
    });

    /* Submission & Language */
    $("#send-btn").addEventListener("click", submitOrder);
    $("#lang-btn").addEventListener("click", () => {
      lang = lang === "en" ? "ml" : "en";
      try { localStorage.setItem(STORE_LANG, lang); } catch {}
      applyLang();
    });
    $("#grp-create").addEventListener("click", createGroup);
    $("#group-leave").addEventListener("click", () => { joinGroup = null; renderJoinBanner(); });
    $("#counter-banner-close").addEventListener("click", () => { counterDismissed = true; renderCounterBanner(); });

    /* Autofill saved local profile + keep Organizer fields synced */
    const me = loadMe();
    if (me) {
      if (me.name) $("#cust-name").value = $("#grp-name").value = me.name;
      if (me.phone) $("#cust-phone").value = $("#grp-phone").value = me.phone;
    }
    const syncPair = (a, b) => {
      $(a).addEventListener("input", () => { $(b).value = $(a).value; });
      $(b).addEventListener("input", () => { $(a).value = $(b).value; });
    };
    syncPair("#cust-name", "#grp-name");
    syncPair("#cust-phone", "#grp-phone");
    $("#cust-phone").addEventListener("input", () => { renderSummary(); renderRewardsClaim(); scheduleRewardsCheck(); });
    $("#grp-phone").addEventListener("input", scheduleRewardsCheck);
    $("#rw-claim-use").addEventListener("change", e => { rwUseByUser = e.target.checked; renderRewardsClaim(); });
    if (me && me.phone) checkRewards(me.phone);

    /* Location & review links */
    $("#map-link").href = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(SHOP.mapQuery);
    $("#call-link").href = "tel:" + SHOP.phone;
    $("#wa-link").href = "https://wa.me/" + SHOP.whatsapp;
    $("#review-link").href = SHOP.googleReview;

    /* URL query deep links */
    const params = new URLSearchParams(location.search);
    const fromSrc = (params.get("from") || params.get("source") || "").trim().toLowerCase();
    counterMode = fromSrc === "counter" || fromSrc === "shop";
    renderCounterBanner();
    const gCode = (params.get("group") || "").toUpperCase();
    if (/^G[A-Z0-9]{5}$/.test(gCode)) loadJoinGroup(gCode);
    const oCode = (params.get("order") || "").toUpperCase(), oTok = params.get("t") || "";
    if (CODE_RE.test(oCode) && /^[a-f0-9]{32}$/.test(oTok)) {
      if (!loadLocalOrders().some(x => x.code === oCode)) saveOrder({ code: oCode, token: oTok, at: Date.now() });
      currentOrderCode = oCode;
    }

    if (counterMode && !currentOrderCode) {
      requestAnimationFrame(() => {
        const ws = $("#workspace");
        if (ws) ws.scrollIntoView({ behavior: "auto", block: "start" });
      });
    }

    /* Subtle Geometric Scroll Parallax */
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const onScroll = () => {
        const denom = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        document.documentElement.style.setProperty("--scroll-p", (window.scrollY / denom).toFixed(4));
      };
      window.addEventListener("scroll", onScroll, { passive: true });
      onScroll();
    }

    /* Initialise PDF Toolkit */
    if (window.CPTools) {
      window.CPTools.init({ $, el, icon, loadPdfLib, loadPdfJs, addGeneratedFile, toast, t });
    }

    applyLang();
    refreshOrders();
    checkServer();
    loadGreen();
    if (loadGroups().length) refreshGroups();

    setInterval(updateStatusCards, 60000);
    setInterval(() => { if (!document.hidden) checkServer(); }, 30000);
    const ACTIVE = ["pending", "received", "paid", "printing", "ready"];
    let lastPoll = 0;
    const pollOrders = force => {
      const list = loadLocalOrders();
      if (!list.length || document.hidden) return;
      const busy = list.some(o => { const c = orderCache[o.code]; return !c || ACTIVE.includes(c.status) || (c.payment && c.payment.mode === "prepaid" && c.payment.status !== "paid"); });
      if (force || Date.now() - lastPoll >= (busy ? 8000 : 30000)) { lastPoll = Date.now(); refreshOrders(); }
    };
    setInterval(() => pollOrders(false), 4000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkServer(); pollOrders(true); } });
    window.addEventListener("focus", () => pollOrders(true));
  }

  /* Expose controlled test hook for offline automated E2E pricing & verification tests */
  window.CPTestHooks = {
    tprintCost,
    parseRange,
    sheetLayout,
    printCounts,
    validPhone,
    getRates: () => RATES,
    getUpiConfig: () => SHOP.upi,
    getState: () => ({ files, lang, defaults, counterMode })
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
