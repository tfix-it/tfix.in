/* CLUTCHPRINT Document Studio — interface. Everything shown comes from the capability registry
 * (registry/CAPABILITY-MATRIX.json): only tools with status PASS are offered. Each job runs in its own
 * Web Worker (engine/worker.js); Cancel terminates the worker. Files never leave the device.
 * All document-derived text (file names, metadata) is written with textContent, never as HTML. */
(function () {
  "use strict";
  const $ = s => document.querySelector(s);
  const I18N = window.STUDIO_I18N;
  const store = {   // per-device conveniences only (language, favourites, recents); never entitlements
    get(k, d) { try { const v = localStorage.getItem("cps." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("cps." + k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  };
  const VENDOR = new URL("vendor/", location.href).href;   // studio/vendor/: the studio is self-contained
  const WORKER = new URL("engine/worker.js", location.href);
  WORKER.searchParams.set("vendor", VENDOR);

  let lang = store.get("lang", (navigator.language || "").startsWith("ml") ? "ml" : "en");
  let REG = null, TOOLS = [], studioFilter = "all";
  let current = null, inputs = [], worker = null, results = [], urls = [];

  const t = (k, vars) => {
    let s = (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k;
    if (vars) for (const [a, b] of Object.entries(vars)) s = s.split("{" + a + "}").join(String(b));
    return s;
  };
  const L = o => (o && (o[lang] || o.en)) || "";
  const el = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v; else if (k === "text") n.textContent = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) if (c != null) n.append(c);
    return n;
  };
  // files per job: the tool's own maximum, capped by the tier (free until membership exists)
  const maxIn = tool => Math.min(tool.inputs.max, (REG && REG.tiers.free.maxFiles) || tool.inputs.max);
  const fmtBytes = b => b < 1024 ? b + " B" : b < 1048576 ? (b / 1024).toFixed(1) + " KB" : (b / 1048576).toFixed(1) + " MB";
  const fmtMs = ms => ms < 1000 ? Math.round(ms) + " ms" : (ms / 1000).toFixed(1) + " s";

  /* ---------------- language ---------------- */
  function applyLang() {
    document.documentElement.lang = lang;
    document.querySelectorAll("[data-i18n]").forEach(n => { n.textContent = t(n.dataset.i18n); });
    document.querySelectorAll("[data-i18n-ph]").forEach(n => { n.placeholder = t(n.dataset.i18nPh); });
    $("#lang").textContent = lang === "en" ? "മലയാളം" : "English";
    $("#lang").setAttribute("lang", lang === "en" ? "ml" : "en");
    if (REG) { renderHome(); if (current) renderTool(current, true); }
  }
  $("#lang").addEventListener("click", () => { lang = lang === "en" ? "ml" : "en"; store.set("lang", lang); applyLang(); });

  /* ---------------- directory ---------------- */
  const studioName = id => L((REG.studios.find(s => s.id === id) || {}).name);
  function card(tool) {
    return el("a", { class: "card", href: "#" + tool.id, "data-tool": tool.id },
      el("span", { class: "card-studio", text: studioName(tool.studio) }),
      el("strong", { text: L(tool.name) }),
      el("span", { class: "card-text", text: L(tool.purpose) }));
  }
  function matches(tool, q) {
    if (!q) return true;
    const hay = [tool.id, tool.name.en, tool.name.ml, tool.purpose.en, tool.purpose.ml, studioName(tool.studio)].join(" ").toLowerCase();
    return q.toLowerCase().split(/\s+/).every(w => hay.includes(w));
  }
  function renderHome() {
    const q = $("#q").value.trim();
    const chips = $("#studios");
    chips.replaceChildren();
    const used = REG.studios.filter(s => TOOLS.some(x => x.studio === s.id));
    for (const s of [{ id: "all", name: { en: t("allStudios"), ml: t("allStudios") } }, ...used]) {
      chips.append(el("button", { type: "button", class: "chip", "aria-pressed": String(studioFilter === s.id),
        onclick: () => { studioFilter = s.id; renderHome(); }, text: L(s.name) }));
    }
    const list = TOOLS.filter(x => (studioFilter === "all" || x.studio === studioFilter) && matches(x, q));
    $("#grid").replaceChildren(...list.map(card));
    $("#none").hidden = list.length > 0;
    const favs = store.get("favs", []), recents = store.get("recents", []);
    const quick = [...new Set([...favs, ...recents])].map(id => TOOLS.find(x => x.id === id)).filter(Boolean).slice(0, 6);
    $("#quick").hidden = !quick.length || !!q;
    $("#quick-grid").replaceChildren(...quick.map(card));
    const later = REG.tools.filter(x => x.status !== "PASS");
    $("#roadmap-list").replaceChildren(...later.map(x => el("li", {},
      el("span", { class: "tag tag-" + x.status.toLowerCase(), text: x.status }), " ",
      el("strong", { text: L(x.name) }), " — ", el("span", { class: "muted", text: x.reason || "" }))));
  }
  $("#q").addEventListener("input", renderHome);

  /* ---------------- routing ---------------- */
  function route() {
    const id = decodeURIComponent(location.hash.slice(1));
    const tool = TOOLS.find(x => x.id === id);
    if (tool) { show("tool"); renderTool(tool); }
    else { show("home"); stopWorker(); clearResult(); current = null; inputs = []; renderHome(); }
  }
  function show(v) {
    $("#home").hidden = v !== "home"; $("#tool").hidden = v !== "tool";
    window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  window.addEventListener("hashchange", route);
  $("#back").addEventListener("click", () => { location.hash = ""; });

  /* ---------------- tool view ---------------- */
  function renderTool(tool, keepState) {
    if (!keepState || current !== tool) {
      if (current !== tool) { stopWorker(); clearResult(); }
      current = tool;
      const recents = store.get("recents", []).filter(x => x !== tool.id);
      store.set("recents", [tool.id, ...recents].slice(0, 6));
    }
    document.title = L(tool.name) + " · Document Studio · T FIX®";
    $("#tool-h").textContent = L(tool.name);
    $("#tool-purpose").textContent = L(tool.purpose);
    const favs = store.get("favs", []), isFav = favs.includes(tool.id);
    $("#fav").setAttribute("aria-pressed", String(isFav));
    $("#fav").lastElementChild.textContent = isFav ? t("unfav") : t("fav");
    $("#fav").firstElementChild.textContent = isFav ? "★" : "☆";
    const multi = maxIn(tool) > 1;
    $("#files").multiple = multi;
    $("#pick").firstElementChild.textContent = inputs.length && multi ? t("addMore") : multi ? t("pickMany") : t("pick");
    $("#files-rule").textContent = tool.id === "pdf.interleave" ? t("filesTwo") : multi ? t("filesRange", { min: tool.inputs.min, max: maxIn(tool) }) : t("filesOne");
    renderFiles();
    renderParams(tool);
    updateRun();
  }
  $("#fav").addEventListener("click", () => {
    const favs = store.get("favs", []);
    store.set("favs", favs.includes(current.id) ? favs.filter(x => x !== current.id) : [current.id, ...favs].slice(0, 12));
    renderTool(current, true);
  });

  /* files */
  function addFiles(list) {
    const tool = current;
    if (!tool) return;
    hideError();
    for (const f of list) {
      const isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
      if (!isPdf) { showError(t("notPdf", { name: f.name })); continue; }
      if (maxIn(tool) === 1) inputs = [];
      if (inputs.length >= maxIn(tool)) { showError(t("tooManyFiles", { max: maxIn(tool) })); break; }
      inputs.push({ name: f.name, size: f.size, blob: f });
    }
    clearResult();
    renderTool(tool, true);
  }
  $("#files").addEventListener("change", e => { addFiles([...e.target.files]); e.target.value = ""; });
  const drop = $("#drop");
  ["dragenter", "dragover"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", e => addFiles([...(e.dataTransfer.files || [])]));

  function renderFiles() {
    const multi = maxIn(current) > 1;
    $("#file-list").replaceChildren(...inputs.map((f, i) => el("li", { class: "file" },
      el("span", { class: "file-name", text: f.name }),
      el("span", { class: "file-size", text: fmtBytes(f.size) }),
      multi ? el("button", { type: "button", class: "icon", "aria-label": t("up") + ": " + f.name, disabled: i === 0, onclick: () => move(i, -1), text: "↑" }) : null,
      multi ? el("button", { type: "button", class: "icon", "aria-label": t("down") + ": " + f.name, disabled: i === inputs.length - 1, onclick: () => move(i, 1), text: "↓" }) : null,
      el("button", { type: "button", class: "icon", "aria-label": t("remove") + ": " + f.name, onclick: () => { inputs.splice(i, 1); clearResult(); renderTool(current, true); }, text: "✕" }))));
  }
  function move(i, d) { const [f] = inputs.splice(i, 1); inputs.splice(i + d, 0, f); renderFiles(); }

  /* parameters, generated from the registry */
  const values = {};
  function renderParams(tool) {
    const v = values[tool.id] = values[tool.id] || Object.fromEntries(tool.params.map(p => [p.name, p.default]));
    const basic = [], adv = [];
    for (const p of tool.params) {
      const id = "p-" + p.name;
      let input;
      if (p.type === "select") {
        input = el("select", { id, onchange: e => { v[p.name] = e.target.value; renderParams(tool); } },
          p.options.map(o => el("option", { value: o.value, selected: String(v[p.name]) === String(o.value), text: L(o.label) })));
      } else if (p.type === "bool") {
        input = el("input", { id, type: "checkbox", checked: !!v[p.name], onchange: e => { v[p.name] = e.target.checked; } });
      } else if (p.type === "int" || p.type === "number") {
        input = el("input", { id, type: "number", inputmode: p.type === "int" ? "numeric" : "decimal", min: p.min, max: p.max,
          step: p.step || (p.type === "int" ? 1 : "any"), value: v[p.name], oninput: e => { v[p.name] = e.target.value; } });
      } else {
        input = el("input", { id, type: "text", value: v[p.name] == null ? "" : v[p.name], maxlength: p.maxLength || 2000, autocomplete: "off",
          spellcheck: "false", inputmode: p.type === "pages" || p.type === "groups" ? "text" : null, oninput: e => { v[p.name] = e.target.value; } });
      }
      const show = !p.showIf || Object.entries(p.showIf).every(([k, want]) => String(v[k]) === String(want));
      if (!show) continue;
      const help = p.help ? el("small", { class: "help", id: id + "-h", text: L(p.help) }) : null;
      if (help) input.setAttribute("aria-describedby", id + "-h");
      const row = p.type === "bool"
        ? el("div", { class: "field check" }, input, el("label", { for: id, text: L(p.label) }), help)
        : el("div", { class: "field" }, el("label", { for: id, text: L(p.label) }), input, help);
      (p.advanced ? adv : basic).push(row);
    }
    $("#basic").replaceChildren(...basic);
    $("#advanced").replaceChildren(...adv);
    $("#adv").hidden = !adv.length;
    $("#params").hidden = !basic.length && !adv.length;
  }
  $("#params").addEventListener("submit", e => { e.preventDefault(); run(); });

  function updateRun() {
    const n = inputs.length, tool = current;
    const ok = n >= tool.inputs.min && n <= maxIn(tool);
    $("#run").disabled = !ok || !!worker;
    $("#drop-hint").textContent = ok ? t("dropHint") : tool.inputs.min > 1 ? t("needFiles", { min: tool.inputs.min }) : t("needFile");
  }

  /* ---------------- running a job ---------------- */
  function stopWorker() { if (worker) { worker.terminate(); worker = null; } }
  async function run() {
    const tool = current;
    if (worker || inputs.length < tool.inputs.min) return;
    hideError(); clearResult();
    const params = Object.assign({}, values[tool.id] || {});
    for (const p of tool.params) if (p.type === "select" && p.name === "size" && params.size === "same") delete params.size;
    const started = performance.now();
    setProgress(0, true);
    start(tool, params, started, 1);
  }
  /* One worker per job. If the worker dies before its engine has loaded (a script failed to download, e.g. on a
     poor connection), start once more with fresh copies of the files; errors after that are reported. */
  async function start(tool, params, started, attempt) {
    const job = worker = new Worker(WORKER.href);
    updateRun();
    const files = await Promise.all(inputs.map(async f => ({ name: f.name, bytes: new Uint8Array(await f.blob.arrayBuffer()) })));
    if (worker !== job) return;                                  // cancelled while the files were being read
    const inBytes = files.reduce((a, f) => a + f.bytes.length, 0);
    let ready = false;
    job.onmessage = e => {
      const m = e.data;
      if (m.type === "ready") ready = true;
      else if (m.type === "progress") setProgress(m.fraction);
      else if (m.type === "done") { finish(); showResult(tool, m, inBytes, performance.now() - started); }
      else if (m.type === "error") { finish(); showError(t("err_" + m.code), m.message); }
    };
    job.onerror = e => {
      e.preventDefault();
      if (worker !== job) return;
      stopWorker();
      if (!ready && attempt === 1) return start(tool, params, started, 2);
      finish(); showError(t("err_FAILED"), e.message);
    };
    job.postMessage({ jobId: Date.now(), toolId: tool.id, files, params, tier: "free", deviceMemory: navigator.deviceMemory || null },
      files.map(f => f.bytes.buffer));
  }
  function finish() { stopWorker(); $("#progress").hidden = true; updateRun(); }
  $("#run").addEventListener("click", run);
  $("#cancel").addEventListener("click", () => { finish(); showError(t("cancelled")); });

  function setProgress(f, reset) {
    $("#progress").hidden = false;
    if (reset) $("#progress-text").textContent = t("working");
    $("#bar").style.width = Math.round(Math.max(0.03, f) * 100) + "%";
  }

  /* ---------------- results ---------------- */
  function clearResult() { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; results = []; $("#result").hidden = true; }
  function hideError() { $("#error").hidden = true; }
  function showError(msg, detail) {
    const box = $("#error");
    box.replaceChildren(el("p", { text: msg }), detail && detail !== msg ? el("p", { class: "muted small", text: t("errDetail", { msg: detail }) }) : null);
    box.hidden = false;
  }

  const REPORT_KEYS = ["pages", "parts", "rotated", "numbered", "inserted", "deleted", "removed", "before", "after",
    "pdfVersion", "mixedSizes", "hasBookmarks", "hasForm", "tagged", "hasXmpMetadata", "uneven", "distinctSizes"];
  const LABEL = { pdfVersion: "rep_version", hasXmpMetadata: "rep_hasXmp", distinctSizes: "rep_sizes" };
  function reportValue(k, v) {
    if (typeof v === "boolean") return v ? t("yes") : t("no");
    if (k === "before" || k === "after") return fmtBytes(v);
    if (k === "distinctSizes") return v.map(s => s.replace("x", " × ") + " mm").join(", ");
    if (Array.isArray(v)) return v.length ? v.join(", ") : t("nothing");
    return String(v);
  }
  function showResult(tool, m, inBytes, ms) {
    results = m.files.map(f => ({ name: f.name, blob: new Blob([f.bytes], { type: f.mime || "application/pdf" }) }));
    const outBytes = results.reduce((a, f) => a + f.blob.size, 0);
    $("#result-meta").textContent = t("took", { ms: fmtMs(ms), inSize: fmtBytes(inBytes), outSize: results.length ? fmtBytes(outBytes) : "—" });
    $("#warnings").replaceChildren(...(m.warnings || []).map(w => {
      const key = "w_" + (w && w.code), known = I18N.en[key];
      return el("li", { text: known ? t(key) : String((w && w.message) || w) });
    }));
    const rep = m.report || {}, rows = [];
    for (const k of REPORT_KEYS) {
      if (rep[k] == null || (k === "pages" && Array.isArray(rep[k]))) continue;
      rows.push(el("dt", { text: t(LABEL[k] || "rep_" + k) }), el("dd", { text: reportValue(k, rep[k]) }));
    }
    for (const [k, v] of Object.entries(rep.info || {})) rows.push(el("dt", { text: k }), el("dd", { text: v }));
    $("#report").replaceChildren(...rows);
    $("#outputs").replaceChildren(...results.map(f => {
      const u = URL.createObjectURL(f.blob); urls.push(u);
      return el("li", {}, el("span", { class: "file-name", text: f.name }), el("span", { class: "file-size", text: fmtBytes(f.blob.size) }),
        el("a", { class: "btn btn-gold", href: u, download: f.name, text: t("download") }));
    }));
    if (results.length > 1) {
      $("#outputs").append(el("li", { class: "all" }, el("button", { type: "button", class: "btn btn-ghost", text: t("downloadAll"),
        onclick: () => results.forEach((f, i) => setTimeout(() => $("#outputs").children[i].querySelector("a").click(), i * 350)) })));
    }
    const next = TOOLS.filter(x => x.id !== tool.id && x.inputs.formats.includes("pdf") && results.length >= 1);
    $("#next-tool").replaceChildren(...next.map(x => el("option", { value: x.id, text: L(x.name) })));
    $(".next").hidden = !results.length || !next.length;
    $("#result").hidden = false;
    $("#result").scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }
  $("#next-go").addEventListener("click", () => {
    const tool = TOOLS.find(x => x.id === $("#next-tool").value);
    if (!tool) return;
    const carry = results.slice(0, maxIn(tool)).map(f => ({ name: f.name, size: f.blob.size, blob: f.blob }));
    stopWorker();
    inputs = carry;
    location.hash = tool.id;   // route() renders the tool; inputs stay
  });

  /* ---------------- start ---------------- */
  fetch("registry/CAPABILITY-MATRIX.json", { cache: "no-cache" }).then(r => r.json()).then(reg => {
    REG = reg;
    TOOLS = reg.tools.filter(x => x.status === "PASS");
    applyLang();
    route();
  }).catch(() => showError(t("err_FAILED")));
})();
