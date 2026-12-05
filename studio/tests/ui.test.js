// Browser tests for the studio page: node --test studio/tests/ui.test.js
// Serves the repository in the deployed layout (print.tfix.in/studio/ and print.tfix.in/assets/), drives
// Chromium with Playwright, and checks downloaded results independently with pdf-lib.
const test = require("node:test");
const assert = require("node:assert");
const http = require("http"), fs = require("fs"), path = require("path"), os = require("os");
const { chromium } = require("playwright");
const PDFLib = require("../../print/assets/vendor/pdf-lib.min.js");

const ROOT = path.resolve(__dirname, "../..");
const SHOTS = process.env.SHOTS || "";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png" };
let server, base, browser;
// the Content-Security-Policy the live server sends for /studio/ (studio/.htaccess), applied here too
const CSP = fs.readFileSync(path.join(ROOT, "studio/.htaccess"), "utf8").match(/Content-Security-Policy "([^"]+)"/)[1]
  .replace(/; upgrade-insecure-requests/, "");   // the test server is plain http on 127.0.0.1
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "studio-ui-"));

async function pdf(name, pages, opts = {}) {
  const d = await PDFLib.PDFDocument.create();
  const font = await d.embedFont(PDFLib.StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = d.addPage(opts.size || [595, 842]);
    p.drawText(`${opts.label || "P"}${i + 1}`, { x: 72, y: 760, size: 24, font });
  }
  if (opts.encrypt) d.context.trailerInfo.Encrypt = d.context.register(d.context.obj({ Filter: "Standard", V: 2, R: 3 }));
  const f = path.join(tmp, name);
  fs.writeFileSync(f, await d.save());
  return f;
}
const pageCount = async file => (await PDFLib.PDFDocument.load(fs.readFileSync(file))).getPageCount();

test.before(async () => {
  server = http.createServer((req, res) => {
    const u = decodeURIComponent(new URL(req.url, "http://x").pathname);
    let file = null;
    if (u.startsWith("/studio/")) file = path.join(ROOT, "studio", u.slice(8) || "index.html");
    // like the live server: print.tfix.in has /assets/tokens.css etc. but no /assets/vendor/ (its pages
    // fall back to cdnjs), so the studio must bring its own pdf-lib in studio/vendor/
    else if (u.startsWith("/assets/") && !u.startsWith("/assets/vendor/")) file = path.join(ROOT, "print/assets", u.slice(8));
    if (file && file.endsWith(path.sep)) file += "index.html";
    if (!file || !file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("nf"); }
    const headers = { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" };
    if (u.startsWith("/studio/")) headers["Content-Security-Policy"] = CSP;
    res.writeHead(200, headers);
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}/studio/`;
  browser = await chromium.launch();
});
test.after(async () => { await browser.close(); server.close(); });

async function open(opts = {}) {
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: opts.viewport || { width: 1280, height: 900 }, deviceScaleFactor: 1, locale: "en-IN" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  page.on("console", m => { if (m.type() === "error" && !/^Failed to load resource/.test(m.text())) errors.push(m.text()); });   // failed loads: see requestfailed
  page.on("requestfailed", r => { if (!/fonts\.(googleapis|gstatic)/.test(r.url())) errors.push("failed " + r.url()); });
  page.on("console", m => { if (/Content Security Policy/i.test(m.text())) errors.push("CSP: " + m.text()); });
  const requests = [];
  ctx.on("request", r => requests.push({ url: r.url(), method: r.method() }));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());   // offline test machine
  if (opts.route) await opts.route(page);
  await page.goto(base + (opts.hash || ""));
  await page.waitForSelector(opts.hash ? "#tool-h:not(:empty)" : ".card");
  return { ctx, page, errors, requests };
}
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
async function runAndDownload(page, names) {
  await page.click("#run");
  await page.waitForSelector("#result:not([hidden])", { timeout: 30000 });
  const files = [];
  for (const a of await page.$$("#outputs a[download]")) {
    const [dl] = await Promise.all([page.waitForEvent("download"), a.click()]);
    const f = path.join(tmp, Date.now() + "-" + dl.suggestedFilename());
    await dl.saveAs(f);
    files.push(f);
  }
  return files;
}

test("directory shows exactly the verified tools; the roadmap is listed separately", async () => {
  const reg = JSON.parse(fs.readFileSync(path.join(ROOT, "studio/registry/CAPABILITY-MATRIX.json"), "utf8"));
  const pass = reg.tools.filter(t => t.status === "PASS").map(t => t.id).sort();
  const { ctx, page, errors } = await open();
  const shown = (await page.$$eval("#grid .card", c => c.map(x => x.dataset.tool))).sort();
  assert.deepStrictEqual(shown, pass);
  assert.strictEqual(await page.$$eval("#roadmap-list li", l => l.length), reg.tools.length - pass.length);
  await page.fill("#q", "split");
  assert.deepStrictEqual(await page.$$eval("#grid .card", c => c.map(x => x.dataset.tool)), ["pdf.split"]);
  await page.fill("#q", "zzzz");
  assert.ok(await page.isVisible("#none"));
  if (SHOTS) { await page.fill("#q", ""); await page.screenshot({ path: path.join(SHOTS, "studio-home-desktop.png"), fullPage: true }); }
  assert.deepStrictEqual(errors, []);
  await ctx.close();
});

test("merge: order set by the user, result checked independently, then sent to another tool", async () => {
  const a = await pdf("alpha.pdf", 2, { label: "A" }), b = await pdf("beta.pdf", 3, { label: "B", size: [842, 595] });
  const { ctx, page, errors, requests } = await open({ hash: "#pdf.merge" });
  await page.setInputFiles("#files", [a, b]);
  assert.strictEqual(await page.$$eval("#file-list li", l => l.length), 2);
  await page.click("#file-list li:nth-child(2) button[aria-label^='Move up']");   // beta first
  const [out] = await runAndDownload(page);
  const doc = await PDFLib.PDFDocument.load(fs.readFileSync(out));
  assert.strictEqual(doc.getPageCount(), 5);
  assert.deepStrictEqual(doc.getPages().map(p => p.getWidth()), [842, 842, 842, 595, 595]);   // beta's landscape pages first
  assert.match(await page.textContent("#report"), /Pages\s*5/);
  // nothing was sent anywhere: every request went to this site (or the font CDN), and none carried data
  const origin = new URL(base).origin;
  const away = requests.filter(r => !r.url.startsWith(origin) && !/^(blob|data):/.test(r.url) && !/fonts\.(googleapis|gstatic)\.com/.test(r.url));
  assert.deepStrictEqual(away, []);
  assert.deepStrictEqual(requests.filter(r => r.method !== "GET"), []);
  if (SHOTS) { await page.$eval(".top", e => { e.style.position = "absolute"; e.style.left = "0"; e.style.right = "0"; }); await page.screenshot({ path: path.join(SHOTS, "studio-merge-result.png"), fullPage: true }); }   // sticky header would float mid-image
  // send to another tool: reverse the merged file
  await page.selectOption("#next-tool", "pdf.reverse");
  await page.click("#next-go");
  await page.waitForSelector("#tool-h:text('Reverse page order')");
  assert.strictEqual(await page.$$eval("#file-list li", l => l.length), 1);
  const [rev] = await runAndDownload(page);
  const r = await PDFLib.PDFDocument.load(fs.readFileSync(rev));
  assert.deepStrictEqual(r.getPages().map(p => p.getWidth()), [595, 595, 842, 842, 842]);
  assert.deepStrictEqual(errors, []);
  await ctx.close();
});

test("split odd/even makes two files; advanced settings stay folded until asked", async () => {
  const f = await pdf("doc.pdf", 5);
  const { ctx, page, errors } = await open({ hash: "#pdf.split" });
  await page.setInputFiles("#files", f);
  await page.selectOption("#p-mode", "oddeven");
  assert.ok(!(await page.isVisible("#p-every")));
  const outs = await runAndDownload(page);
  assert.deepStrictEqual(outs.map(o => path.basename(o).replace(/^\d+-/, "")), ["doc-odd.pdf", "doc-even.pdf"]);
  assert.deepStrictEqual(await Promise.all(outs.map(pageCount)), [3, 2]);
  await page.goto(base + "#pdf.page_numbers");
  await page.waitForSelector("#tool-h:text('Add page numbers')");
  assert.ok(!(await page.isVisible("#p-start")));          // advanced, folded
  await page.click("#adv summary");
  assert.ok(await page.isVisible("#p-start"));
  assert.deepStrictEqual(errors, []);
  await ctx.close();
});

test("clear messages for bad page numbers, protected and damaged files", async () => {
  const f = await pdf("doc.pdf", 3), enc = await pdf("locked.pdf", 1, { encrypt: true });
  const bad = path.join(tmp, "broken.pdf"); fs.writeFileSync(bad, "%PDF-1.7\nnot really");
  const { ctx, page } = await open({ hash: "#pdf.extract" });
  await page.setInputFiles("#files", f);
  await page.fill("#p-pages", "0-2");
  await page.click("#run");
  await page.waitForSelector("#error:not([hidden])");
  assert.match(await page.textContent("#error"), /check the page numbers/);
  await page.setInputFiles("#files", enc);
  await page.fill("#p-pages", "1");
  await page.click("#run");
  await page.waitForFunction(() => /password-protected/.test(document.querySelector("#error").textContent));
  await page.setInputFiles("#files", bad);
  await page.click("#run");
  await page.waitForFunction(() => /damaged or is not a PDF/.test(document.querySelector("#error").textContent));
  assert.ok(await page.isHidden("#result"));
  await ctx.close();
});

test("cancel stops the job at once and the tool works again afterwards", async () => {
  const f = await pdf("doc.pdf", 4);
  let held = null, seen = 0, gotHeld;   // the first worker's script request is held: the job is still starting at Cancel
  const isHeld = new Promise(res => { gotHeld = res; });
  const { ctx, page, errors } = await open({ hash: "#pdf.reverse", route: async p => p.route(/engine\/pdf-master\.js/, r => {
    if (seen++ === 0) { held = r; gotHeld(); }
    else r.fulfill({ path: path.join(ROOT, "studio/engine/pdf-master.js"), contentType: "text/javascript", headers: { "Content-Security-Policy": CSP } });
  }) });
  await page.setInputFiles("#files", f);
  await page.click("#run");
  await page.waitForSelector("#progress:not([hidden])");
  assert.ok(await page.isDisabled("#run"));
  await isHeld;
  await page.click("#cancel");
  assert.match(await page.textContent("#error"), /Stopped/);
  assert.ok(await page.isHidden("#progress"));
  assert.ok(await page.isEnabled("#run"));
  await held.abort().catch(() => {});                          // what a cancelled load does in real life
  const [out] = await runAndDownload(page);
  assert.strictEqual(await pageCount(out), 4);
  assert.deepStrictEqual(errors.filter(e => !/\/studio\/engine\//.test(e)), []);   // the cancelled worker's own script loads are aborted
  await ctx.close();
});

test("malayalam: interface and tool names switch, and nothing overflows a 360 px phone", async () => {
  const f = await pdf("doc.pdf", 2);
  const { ctx, page, errors } = await open({ viewport: { width: 360, height: 780 } });
  assert.ok(await noHScroll(page));
  await page.click("#lang");
  assert.strictEqual(await page.getAttribute("html", "lang"), "ml");
  assert.match(await page.textContent("h1"), /[ഀ-ൿ]/);
  const names = await page.$$eval("#grid .card strong", c => c.map(x => x.textContent));
  assert.ok(names.every(n => /[ഀ-ൿ]/.test(n) || /^PDF/.test(n)), names.join(" | "));
  const texts = await page.$$eval("#grid .card-text", c => c.map(x => x.textContent));
  assert.ok(texts.every(n => /[ഀ-ൿ]/.test(n)), texts.join(" | "));
  const keys = await page.evaluate(() => [Object.keys(STUDIO_I18N.en).sort().join(), Object.keys(STUDIO_I18N.ml).sort().join()]);
  assert.strictEqual(keys[0], keys[1]);                      // every interface string in both languages
  assert.ok(await noHScroll(page));
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "studio-home-ml-phone.png"), fullPage: false });
  await page.click("[data-tool='pdf.page_numbers']");
  await page.waitForSelector("#tool:not([hidden])");
  await page.setInputFiles("#files", f);
  await page.click("#adv summary");
  assert.ok(await noHScroll(page));
  const small = await page.$$eval("button, a.btn, select, input[type=text], input[type=number], .chip", els =>
    els.filter(e => e.offsetParent && e.getBoundingClientRect().height < 40).map(e => e.outerHTML.slice(0, 60)));
  assert.deepStrictEqual(small, []);                         // touch targets
  const [out] = await runAndDownload(page);
  assert.strictEqual(await pageCount(out), 2);
  assert.ok(await noHScroll(page));
  if (SHOTS) { await page.$eval(".top", e => { e.style.position = "absolute"; e.style.left = "0"; e.style.right = "0"; }); await page.screenshot({ path: path.join(SHOTS, "studio-tool-ml-phone.png"), fullPage: true }); }
  await page.reload();                                         // language remembered on this device
  await page.waitForSelector("#tool-h:not(:empty)");
  assert.strictEqual(await page.getAttribute("html", "lang"), "ml");
  assert.deepStrictEqual(errors, []);
  await ctx.close();
});

test("favourites and recent tools appear on the directory", async () => {
  const { ctx, page } = await open({ hash: "#pdf.rotate" });
  await page.waitForSelector("#tool-h:text('Rotate pages')");
  await page.click("#fav");
  assert.strictEqual(await page.getAttribute("#fav", "aria-pressed"), "true");
  await page.click("#back");
  await page.waitForSelector("#quick:not([hidden])");
  assert.deepStrictEqual(await page.$$eval("#quick-grid .card", c => c.map(x => x.dataset.tool)), ["pdf.rotate"]);
  await ctx.close();
});

test("a worker whose engine fails to download is started once more, then the job completes", async () => {
  const f = await pdf("doc.pdf", 3);
  let failures = 0;
  const { ctx, page, errors } = await open({ hash: "#pdf.reverse", route: async p => p.route(/engine\/pdf-master\.js/, r => {
    if (failures++ === 0) r.fulfill({ status: 503, body: "busy" }); else r.continue();
  }) });
  await page.setInputFiles("#files", f);
  const [out] = await runAndDownload(page);
  assert.strictEqual(await pageCount(out), 3);
  assert.strictEqual(failures, 2);
  assert.ok(await page.isHidden("#error"));
  await ctx.close();
});

test("merge accepts at most the free tier's 20 files per job and says so", async () => {
  const one = await pdf("one.pdf", 1);
  const many = Array.from({ length: 21 }, (_, i) => { const f = path.join(tmp, `f${i}.pdf`); fs.copyFileSync(one, f); return f; });
  const { ctx, page } = await open({ hash: "#pdf.merge" });
  await page.setInputFiles("#files", many);
  assert.strictEqual(await page.$$eval("#file-list li", l => l.length), 20);
  assert.match(await page.textContent("#error"), /at most 20 files/);
  assert.match(await page.textContent("#files-rule"), /2 to 20 PDFs/);
  const [out] = await runAndDownload(page);
  assert.strictEqual(await pageCount(out), 20);
  await ctx.close();
});

test("header: brand mark is the logo SVG, lines up with the content, and fits on small phones in both languages", async () => {
  for (const width of [320, 360, 768, 1440]) for (const lang of ["en", "ml"]) {
    const { ctx, page, errors } = await open({ viewport: { width, height: 800 } });
    if (lang === "ml") { await page.click("#lang"); await page.waitForFunction(() => document.documentElement.lang === "ml"); }
    const m = await page.evaluate(() => {
      const box = s => document.querySelector(s).getBoundingClientRect();
      const prod = document.querySelector(".brand-product");
      return { brand: box(".brand").left, content: box("h1").left, langRight: box("#lang").right, contentRight: box("h1").right,
               svg: !!document.querySelector(".mark svg path"), clipped: prod.scrollWidth > prod.clientWidth,
               overlap: box(".brand").right > box("#lang").left };
    });
    const where = `${width}px ${lang}`;
    assert.ok(m.svg, where);
    assert.ok(Math.abs(m.brand - m.content) <= 1, `${where}: logo at ${m.brand}, content at ${m.content}`);
    assert.ok(Math.abs(m.langRight - m.contentRight) <= 1, `${where}: language button not aligned with the content edge`);
    assert.ok(!m.clipped, `${where}: product name cut off`);
    assert.ok(!m.overlap, `${where}: logo runs into the language button`);
    assert.ok(await noHScroll(page), where);
    assert.deepStrictEqual(errors, []);
    await ctx.close();
  }
});
