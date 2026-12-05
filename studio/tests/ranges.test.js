// node --test studio/tests/ranges.test.js
const test = require("node:test");
const assert = require("node:assert");
require("../engine/core.js");
require("../engine/ranges.js");
const { parsePages, parseGroups } = globalThis.CPEngine.ranges;
const p1 = (spec, n, o) => parsePages(spec, n, o).map(i => i + 1);   // 1-based for readability
const code = fn => { try { fn(); } catch (e) { return e.code; } return null; };

test("single pages, spans and open ends", () => {
  assert.deepStrictEqual(p1("1-3,5,8-", 10), [1, 2, 3, 5, 8, 9, 10]);
  assert.deepStrictEqual(p1("-3", 10), [1, 2, 3]);
  assert.deepStrictEqual(p1(" 2 ,  4 ", 5), [2, 4]);
  assert.deepStrictEqual(p1("2–4", 5), [2, 3, 4]);           // en dash typed on a phone
});

test("words: all, odd, even, last, empty", () => {
  assert.deepStrictEqual(p1("odd", 5), [1, 3, 5]);
  assert.deepStrictEqual(p1("even", 5), [2, 4]);
  assert.deepStrictEqual(p1("ALL", 3), [1, 2, 3]);
  assert.deepStrictEqual(p1("last", 7), [7]);
  assert.deepStrictEqual(p1("", 3), [1, 2, 3]);
});

test("reverse spans and repeats keep the order typed when unique is off", () => {
  assert.deepStrictEqual(p1("5-3,last", 6, { unique: false }), [5, 4, 3, 6]);
  assert.deepStrictEqual(p1("1,1,2", 3, { unique: false }), [1, 1, 2]);
  assert.deepStrictEqual(p1("1,1,2", 3), [1, 2]);
});

test("bad ranges are refused with BAD_RANGE, never silently clipped", () => {
  for (const s of ["0-2", "4", "1-9", "a", "1--2", "3-x", "1,,2x"]) assert.strictEqual(code(() => parsePages(s, 3)), "BAD_RANGE", s);
  assert.strictEqual(code(() => parsePages("1,".repeat(1500), 3)), "BAD_RANGE");   // over 2,000 characters
});

test("groups for split", () => {
  assert.deepStrictEqual(parseGroups("1-3; 4-6|7-", 8).map(g => g.map(i => i + 1)), [[1, 2, 3], [4, 5, 6], [7, 8]]);
  assert.strictEqual(code(() => parseGroups(";;", 3)), "BAD_RANGE");
});
