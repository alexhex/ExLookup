// npm test   (node --test tests/core.test.js)
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../src/core.js");

test("file key drops the DD-Mon-YYYY date and copy suffixes", () => {
  assert.equal(C.fileKey("stock_report_29-Nov-2026.xlsx"), "stock_report");
  assert.equal(C.fileKey("stock_report 15-Nov-2026 (2).xlsx"), "stock_report");
  assert.equal(C.fileKey("29-Nov-2026 BoM export.csv"), "bom_export");
  assert.equal(C.fileDate("a_3-Dec-2025.xlsx"), 20251203);
  assert.equal(C.fileDate("no date.xlsx"), null);
});

test("keys: split on lines, commas, spaces, tabs; unique; order kept", () => {
  assert.deepEqual(C.parseKeys("A1, b2\nA1\t\"C3\" c3"), ["A1", "b2", "C3"]);
});

test("header row and key column are guessed", () => {
  const raw = C.trimRows([["ZMAT export"], [], ["material_number", "Desc"], [1, "x"]]);
  assert.equal(C.guessHeaderRow(raw), 2);
  assert.equal(C.guessKeyColumn(["Plant", "Material", "Desc"]), 1);
});

const table = { headers: ["k", "d"], rows: [["AB-1200", "a"], ["AB-1200-B", "b"], ["AB-1201", "c"],
  ["000123", "d"], ["Z-KIT", "e"], ["Z-KIT", "f"]] };

test("exact match: case-insensitive, leading zeros matter, all rows, not-found rows", () => {
  const r = C.lookup(table, 0, C.parseKeys("ab-1200 123 000123 z-kit"), [1]);
  assert.deepEqual(r.rows.map(x => [x.v[0], x.g]), [
    ["AB-1200", ""], ["123", "missing"], ["000123", ""], ["Z-KIT", "multi1"], ["Z-KIT", "multi1"]]);
  assert.deepEqual(r.stats, { asked: 4, found: 3, notFound: ["123"], multi: 1 });
  assert.equal(r.hasPattern, false);
});

test("wildcards: * and ?, each row shown once, matched-by kept", () => {
  const r = C.lookup(table, 0, C.parseKeys("AB-1200* AB-120? *-kit NOPE*"), [1]);
  assert.deepEqual(r.rows.map(x => [x.v[0], x.m]), [
    ["AB-1200", "AB-1200*"], ["AB-1200-B", "AB-1200*"], ["AB-1201", "AB-120?"],
    ["Z-KIT", "*-kit"], ["Z-KIT", "*-kit"], ["NOPE*", "NOPE*"]]);
  assert.equal(r.hasPattern, true);
  assert.deepEqual(r.stats.notFound, ["NOPE*"]);
  assert.equal(C.patternRegex("A.B*").test("A.BC"), true);
  assert.equal(C.patternRegex("A.B*").test("AXBC"), false);
});

test("csv: delimiter sniffed, quotes, cp1252 fallback", () => {
  const rows = C.readCsv(Buffer.from('Material;Desc;Qty\n0451;"é; x";5\r\nK-1;y;\n', "latin1"));
  assert.deepEqual(rows, [["Material", "Desc", "Qty"], ["0451", "é; x", "5"], ["K-1", "y", ""]]);
});

test("sorting puts blanks last both ways; numbers before text", () => {
  const v = ["b", "", "a", 10, "2"];
  assert.deepEqual([...v].sort((a, b) => C.compare(a, b, false)), ["2", 10, "a", "b", ""]);
  assert.equal(C.compare("", "x", true) < 0, true);   // grid reverses for desc, so blank still ends last
});

test("output keeps codes as text for Excel", () => {
  const rows = [{ v: ["0451", "5", "K-1"], g: "missing" }];
  assert.equal(C.toTsv(["a", "b", "c"], rows), "a\tb\tc\r\n0451\t5\tK-1\r\n");
  const html = C.toHtml(["a", "b", "c"], rows);
  assert.match(html, /mso-number-format:'\\@';">0451</);
  assert.match(html, /background:#fde8e8/);
  assert.equal(C.excelValue("5"), 5);
  assert.equal(C.excelValue("0451"), "0451");
  assert.equal(C.excelValue("1234567890123456"), "1234567890123456");
});

test("xlsx cells: empty, NaN, Infinity become blank cells", () => {
  const { data } = C.toXlsxData(["a", "b", "c", "d", "e"], [{ v: ["", NaN, Infinity, null, undefined], g: "" }]);
  assert.deepEqual(data[1].map(c => c.value), [null, null, null, null, null]);
});

test("lookup rows know their source row", () => {
  const r = C.lookup(table, 0, C.parseKeys("AB-1200 NOPE"), [1]);
  assert.deepEqual(r.rows.map(x => x.src), [0, -1]);
});

test("columns from another table: first or joined, flags", () => {
  const ref = { headers: ["Material", "Vendor", "Proc"], rows: [
    ["AB-1200", "V1", "F"], ["Z-KIT", "V2", "E"], ["Z-KIT", "V3", "E"], ["z-kit", "V2", "E"]] };
  const hits = C.matchRows(["ab-1200", "Z-KIT", "NOPE", ""], ref, 0);
  assert.deepEqual(hits, [[0], [1, 2, 3], [], []]);
  assert.equal(C.extraValue(ref, hits[1], 1, "first"), "V2");
  assert.equal(C.extraValue(ref, hits[1], 1, "join"), "V2; V3");
  assert.equal(C.extraValue(ref, hits[1], 2, "join"), "E");          // one distinct value stays a value
  assert.equal(C.extraValue(ref, hits[2], 1, "first"), "");
  assert.deepEqual(["ab-1200", "Z-KIT", "NOPE", ""].map((v, i) => C.matchFlag(v, hits[i])), ["one", "multi", "none", ""]);
});

test("cell fills override the row fill in html and xlsx", () => {
  const rows = [{ v: ["k", "v"], g: "multi1", cf: [null, "several"] }];
  assert.match(C.toHtml(["a", "b"], rows), /background:#e0f4f7;[^>]*>k<.*background:#fff1c2;/s);
  const { data } = C.toXlsxData(["a", "b"], rows);
  assert.deepEqual(data[1].map(c => c.backgroundColor), ["#e0f4f7", "#fff1c2"]);
});
