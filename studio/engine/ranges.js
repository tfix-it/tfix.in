/* Page selection grammar shared by every tool (1-based for people, 0-based inside the engine).
 *   "1-3,5,8-"   ranges, single pages, open ends ("8-" = 8 to the last page, "-3" = 1 to 3)
 *   "odd" "even" "all" "last"   keywords (combinable: "1,last")
 *   "" or "all"  every page
 * Split groups: "1-3; 4-6; 7-"  (";" or "|" between groups). */
(function (root) {
  "use strict";
  const E = () => root.CPEngine.EngineError;

  function bad(msg) { const Err = E(); return new Err("BAD_RANGE", msg); }

  /** -> array of 0-based page indexes in the order written. opts.unique (default true) drops repeats. */
  function parsePages(spec, total, opts) {
    opts = Object.assign({ unique: true, allowEmpty: false }, opts || {});
    if (!Number.isInteger(total) || total < 1) throw bad("The document has no pages.");
    const s = String(spec == null ? "" : spec).replace(/[\u2012-\u2015\u2212]/g, "-").trim().toLowerCase();   // phone keyboards turn - into a dash
    if (s === "" || s === "all") return [...Array(total).keys()];
    if (s.length > 2000) throw bad("The page selection is too long.");
    const out = [];
    for (const raw of s.split(",")) {
      const t = raw.trim();
      if (!t) continue;
      if (t === "odd" || t === "even") {
        for (let i = t === "odd" ? 0 : 1; i < total; i += 2) out.push(i);
        continue;
      }
      if (t === "all") { for (let i = 0; i < total; i++) out.push(i); continue; }
      const num = x => (x === "last" ? total : x === "" ? null : (/^\d{1,6}$/.test(x) ? parseInt(x, 10) : NaN));
      const m = t.match(/^(last|\d{1,6})?\s*-\s*(last|\d{1,6})?$/);
      if (m && (m[1] !== undefined || m[2] !== undefined) && t.includes("-")) {
        const a = m[1] === undefined ? 1 : num(m[1]);
        const b = m[2] === undefined ? total : num(m[2]);
        if (!(a >= 1 && b >= 1 && a <= total && b <= total)) throw bad(`Pages must be between 1 and ${total} ("${t}").`);
        if (a <= b) for (let i = a; i <= b; i++) out.push(i - 1);
        else for (let i = a; i >= b; i--) out.push(i - 1);        // "5-3" = 5,4,3 (reverse)
        continue;
      }
      const n = num(t);
      if (!Number.isInteger(n)) throw bad(`"${t}" is not a page number.`);
      if (n < 1 || n > total) throw bad(`Pages must be between 1 and ${total} ("${t}").`);
      out.push(n - 1);
    }
    const res = opts.unique ? [...new Set(out)] : out;
    if (!res.length && !opts.allowEmpty) throw bad("No pages selected.");
    return res;
  }

  /** "1-3; 4-6" -> [[0,1,2],[3,4,5]] */
  function parseGroups(spec, total) {
    const groups = String(spec || "").split(/[;|]/).map(g => g.trim()).filter(Boolean);
    if (!groups.length) throw bad("Enter at least one group, e.g. 1-3; 4-6.");
    if (groups.length > 500) throw bad("Too many groups.");
    return groups.map(g => parsePages(g, total));
  }

  const api = { parsePages, parseGroups };
  root.CPEngine = Object.assign(root.CPEngine || {}, { ranges: api });
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
