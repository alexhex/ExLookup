/* ExLookup core: no DOM here, so it can be tested in Node.
 * Reading CSV, guessing the header row and key column, matching keys,
 * the date-free file key, and the TSV / HTML / Markdown / xlsx-cell output. */
(function (root) {
  "use strict";

  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const DATE_RE = new RegExp("(?<![A-Za-z0-9])(\\d{1,2})-(" + MONTHS.join("|") + ")-(\\d{4})(?![0-9])", "i");
  const DATE_RE_G = new RegExp(DATE_RE.source, "gi");
  const COPY_RE = /\s*(\(\d+\)|-\s*copy(\s*\(\d+\))?|-\s*copie)\s*$/i;
  const NUM_RE = /^-?\d+(\.\d+)?$/;
  const HEADER_SCAN = 30;
  const MISSING = "missing";

  function stem(name) {
    return String(name).replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
  }

  /** 29-Nov-2026 in the file name, as {y, m, d} ordinal number (yyyymmdd) or null. */
  function fileDate(name) {
    const m = DATE_RE.exec(stem(name));
    if (!m) return null;
    return Number(m[3]) * 10000 + (MONTHS.indexOf(m[2].toLowerCase()) + 1) * 100 + Number(m[1]);
  }

  /** 'stock_report_29-Nov-2026 (2).xlsx' -> 'stock_report'. Same key = same kind of snapshot. */
  function fileKey(name) {
    let s = stem(name).replace(DATE_RE_G, " ").replace(COPY_RE, "");
    s = s.replace(/[\s_\-.]+/g, "_").replace(/^_+|_+$/g, "").toLowerCase();
    return s || stem(name).toLowerCase();
  }

  function isDate(v) { return v instanceof Date && !isNaN(v); }

  function clean(v) {
    if (v === null || v === undefined) return "";
    if (typeof v === "string") return v.trim();
    return v;
  }

  function pad(n) { return String(n).padStart(2, "0"); }

  /** Cell value as text. Dates from xlsx are UTC midnight. */
  function show(v) {
    if (v === "" || v === null || v === undefined) return "";
    if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
    if (isDate(v)) {
      const d = `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
      return (v.getUTCHours() || v.getUTCMinutes()) ? `${d} ${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}` : d;
    }
    if (typeof v === "number") {
      if (Number.isInteger(v)) return String(v);
      return String(Number(v.toPrecision(15)));
    }
    return String(v);
  }

  /** Comparison form of a key: exact text, trimmed, case-insensitive. */
  function normKey(v) { return show(clean(v)).trim().toUpperCase(); }

  /** Keys from pasted text, unique, in order. */
  function parseKeys(text) {
    const seen = new Set(), out = [];
    for (let tok of String(text).split(/[\s,;]+/)) {
      tok = tok.replace(/^["']+|["']+$/g, "").trim();
      if (!tok) continue;
      const k = normKey(tok);
      if (!seen.has(k)) { seen.add(k); out.push(tok); }
    }
    return out;
  }

  // ---------- CSV ----------
  function decode(buf) {
    const bytes = new Uint8Array(buf);
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, ""); }
    catch (e) { return new TextDecoder("windows-1252").decode(bytes); }
  }

  function sniffDelimiter(text) {
    const lines = text.split(/\r?\n/).filter(l => l.trim()).slice(0, 20);
    let best = ",", bestScore = -1;
    for (const d of [";", ",", "\t", "|"]) {
      const counts = lines.map(l => splitCsvLine(l, d).length);
      if (!counts.length || counts[0] < 2) continue;
      const same = counts.filter(c => c === counts[0]).length;
      const score = same * 100 + counts[0];
      if (score > bestScore) { bestScore = score; best = d; }
    }
    return best;
  }

  function splitCsvLine(line, d) { return parseCsv(line, d)[0] || []; }

  function parseCsv(text, d) {
    const rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"' && cell === "") q = true;
      else if (c === d) { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  function readCsv(buf) {
    const text = decode(buf);
    return parseCsv(text, sniffDelimiter(text)).map(r => r.map(c => c.trim()));
  }

  // ---------- table ----------
  function trimRows(rows) {
    rows = rows.map(r => r.map(clean));
    while (rows.length && rows[rows.length - 1].every(v => v === "")) rows.pop();
    return rows;
  }

  /** 0-based header row: first row, among the first ones, nearly as wide as the widest and all text. */
  function guessHeaderRow(rows) {
    const scan = rows.slice(0, HEADER_SCAN);
    const counts = scan.map(r => r.filter(v => v !== "").length);
    const widest = Math.max(0, ...counts);
    if (!widest) return 0;
    for (let i = 0; i < scan.length; i++) {
      const filled = scan[i].filter(v => v !== "");
      if (filled.length >= Math.max(1, 0.6 * widest) && filled.every(v => typeof v === "string")) return i;
    }
    return 0;
  }

  function colLetter(i) {
    let s = ""; i += 1;
    while (i) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); }
    return s;
  }

  function makeHeaders(row) {
    const seen = new Set();
    return row.map((v, i) => {
      const base = show(v).trim() || `Column ${colLetter(i)}`;
      let name = base, n = 2;
      while (seen.has(name.toLowerCase())) name = `${base} (${n++})`;
      seen.add(name.toLowerCase());
      return name;
    });
  }

  const KEY_HINTS = ["material_number", "material number", "material", "matnr", "material no", "part number",
    "part no", "item number", "item", "article", "sku", "key", "id"];
  const squash = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");

  function guessKeyColumn(headers) {
    const sq = headers.map(squash);
    for (const h of KEY_HINTS) { const i = sq.indexOf(squash(h)); if (i >= 0) return i; }
    return 0;
  }

  /** {headers, rows} from raw rows and a 0-based header row. */
  function makeTable(raw, headerRow) {
    if (!raw.length) return { headers: [], rows: [] };
    headerRow = Math.min(Math.max(headerRow, 0), raw.length - 1);
    let width = Math.max(...raw.map(r => r.length));
    const hdr = raw[headerRow].concat(Array(width - raw[headerRow].length).fill(""));
    const body = raw.slice(headerRow + 1);
    while (width && hdr[width - 1] === "" && body.every(r => r.length < width || r[width - 1] === "")) width--;
    const headers = makeHeaders(hdr.slice(0, width));
    const rows = [];
    for (const r of body) {
      const x = r.slice(0, width); while (x.length < width) x.push("");
      if (x.some(v => v !== "")) rows.push(x);
    }
    return { headers, rows };
  }

  /** A key with * or ? is a wildcard pattern: * = any characters, ? = one character. */
  const isPattern = k => /[*?]/.test(k);
  function patternRegex(k) {
    const body = normKey(k).split("").map(ch => (ch === "*" ? ".*" : ch === "?" ? "." : ch.replace(/[.+^${}()|[\]\\]/g, "\\$&"))).join("");
    return new RegExp("^" + body + "$");
  }

  /** Every source row of each key, input order; not-found keys get a row with only the key.
   *  Wildcard keys scan the whole key column; a row already shown is not shown again by a
   *  later pattern. Returns {columns (indexes, key first), rows: [{v, g, m}], hasPattern, stats};
   *  m = the input key that brought the row. */
  function lookup(table, keyCol, keys, cols) {
    const index = new Map();
    const norm = table.rows.map(r => normKey(r[keyCol]));
    norm.forEach((k, i) => {
      if (!index.has(k)) index.set(k, []);
      index.get(k).push(i);
    });
    const columns = [keyCol].concat(cols.filter(c => c !== keyCol));
    const out = [], notFound = [], shown = new Set();
    let found = 0, multi = 0;
    const hasPattern = keys.some(isPattern);
    for (const key of keys) {
      let hits;
      if (isPattern(key)) {
        const re = patternRegex(key);
        const all = [];
        norm.forEach((k, i) => { if (re.test(k)) all.push(i); });
        hits = all.filter(i => !shown.has(i));
        if (all.length && !hits.length) { found++; continue; }   // matched, but rows already shown above
      } else hits = index.get(normKey(key)) || [];
      if (!hits.length) {
        notFound.push(key);
        out.push({ v: columns.map((c, j) => (j ? "" : key)), g: MISSING, m: key, src: -1 });
        continue;
      }
      found++;
      let g = "";
      if (hits.length > 1) { g = multi % 2 ? "multi2" : "multi1"; multi++; }
      for (const i of hits) { shown.add(i); out.push({ v: columns.map(c => table.rows[i][c]), g, m: key, src: i }); }
    }
    return { columns, rows: out, hasPattern, stats: { asked: keys.length, found, notFound, multi } };
  }

  // ---------- columns from other tables ----------
  /** For each value, the rows of `table` whose key column equals it (exact, case-insensitive).
   *  An empty value matches nothing. */
  function matchRows(values, table, keyCol) {
    const index = new Map();
    table.rows.forEach((r, i) => {
      const k = normKey(r[keyCol]);
      if (!k) return;
      if (!index.has(k)) index.set(k, []);
      index.get(k).push(i);
    });
    return values.map(v => { const k = normKey(v); return k ? index.get(k) || [] : []; });
  }

  /** Value of column c for matched rows: the first row's, or ("join") the distinct
   *  non-empty values joined with "; ". */
  function extraValue(table, hits, c, mode) {
    if (!hits.length) return "";
    if (mode !== "join" || hits.length === 1) return table.rows[hits[0]][c];
    const seen = new Set(), out = [];
    for (const i of hits) {
      const t = show(table.rows[i][c]);
      if (t && !seen.has(t)) { seen.add(t); out.push(t); }
    }
    return out.length === 1 ? table.rows[hits[0]][c] : out.join("; ");
  }

  /** Match status of one row against an extra table: "" (nothing to match), "none", "one", "multi". */
  function matchFlag(value, hits) {
    if (!normKey(value)) return "";
    return !hits.length ? "none" : hits.length > 1 ? "multi" : "one";
  }

  // ---------- output ----------
  /** What Excel should get: number-like text (from a CSV) becomes a number unless Excel would damage it. */
  function excelValue(v) {
    if (typeof v === "string" && NUM_RE.test(v)) {
      const digits = v.replace(/^-/, "");
      if ((digits.startsWith("0") && digits.length > 1 && !digits.startsWith("0.")) || digits.replace(".", "").length > 15) return v;
      return Number(v);
    }
    return v;
  }

  const cellText = v => show(v).replace(/[\t\r\n]+/g, " ");
  const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  function toTsv(headers, rows) {
    return [headers.map(cellText).join("\t")].concat(rows.map(r => r.v.map(cellText).join("\t"))).join("\r\n") + "\r\n";
  }

  const FILL = { missing: "#fde8e8", multi1: "#e0f4f7", multi2: "#c8e9ef", several: "#fff1c2" };

  function toHtml(headers, rows) {
    const td = s => `style="border:1px solid #bbb;padding:2px 6px;${s}"`;
    const out = ['<table style="border-collapse:collapse;font-family:Calibri,Arial;font-size:11pt">',
      "<tr>" + headers.map(h => `<th ${td("background:#dde4ee;text-align:left")}>${esc(h)}</th>`).join("") + "</tr>"];
    for (const r of rows) {
      const rowBg = FILL[r.g] ? `background:${FILL[r.g]};` : "";
      out.push("<tr>" + r.v.map((v0, j) => {
        const v = excelValue(v0);
        const cell = r.cf && FILL[r.cf[j]];
        let st = cell ? `background:${cell};` : rowBg;
        if (typeof v === "string" && v) st += "mso-number-format:'\\@';";
        else if (isDate(v)) st += "mso-number-format:'yyyy-mm-dd';";
        return `<td ${td(st)}>${esc(show(v))}</td>`;
      }).join("") + "</tr>");
    }
    out.push("</table>");
    return out.join("\n");
  }

  function toMarkdown(headers, rows) {
    const e = v => cellText(v).replace(/\|/g, "\\|");
    return ["| " + headers.map(e).join(" | ") + " |", "| " + headers.map(() => "---").join(" | ") + " |"]
      .concat(rows.map(r => "| " + r.v.map(e).join(" | ") + " |")).join("\n") + "\n";
  }

  /** 2-D cell data for write-excel-file. */
  function toXlsxData(headers, rows) {
    const data = [headers.map(h => ({ value: h, fontWeight: "bold", backgroundColor: "#DDE4EE" }))];
    for (const r of rows) {
      data.push(r.v.map((v0, j) => {
        const bg = (r.cf && FILL[r.cf[j]]) || FILL[r.g];
        const v = excelValue(v0);
        const c = {};
        if (v === "" || v === null || v === undefined || (typeof v === "number" && !isFinite(v))) c.value = null;
        else if (isDate(v)) { c.value = v; c.type = Date; c.format = "yyyy-mm-dd"; }
        else if (typeof v === "number") { c.value = v; c.type = Number; }
        else if (typeof v === "boolean") { c.value = v; c.type = Boolean; }
        else { c.value = String(v); c.type = String; }
        if (bg) c.backgroundColor = bg;
        return c;
      }));
    }
    const widths = headers.map((h, j) => {
      let w = h.length;
      for (const r of rows.slice(0, 2000)) w = Math.max(w, show(r.v[j]).length);
      return { width: Math.min(Math.max(w + 2, 8), 60) };
    });
    return { data, columns: widths };
  }

  /** Sort comparator: numbers before text, blanks last in both directions. */
  function compare(a, b, desc) {
    const ea = a === "" || a == null, eb = b === "" || b == null;
    if (ea || eb) return ea && eb ? 0 : (ea ? (desc ? -1 : 1) : (desc ? 1 : -1));
    const ka = sortKey(a), kb = sortKey(b);
    if (ka[0] !== kb[0]) return ka[0] - kb[0];
    return ka[1] < kb[1] ? -1 : ka[1] > kb[1] ? 1 : 0;
  }

  function sortKey(v) {
    if (typeof v === "number") return [0, v];
    if (typeof v === "string" && NUM_RE.test(v)) return [0, Number(v)];
    if (isDate(v)) return [1, v.toISOString()];
    return [1, String(v).toLowerCase()];
  }

  const api = { MONTHS, HEADER_SCAN, fileDate, fileKey, show, normKey, parseKeys, readCsv, parseCsv, sniffDelimiter,
    trimRows, guessHeaderRow, isPattern, patternRegex, matchRows, extraValue, matchFlag, makeHeaders, guessKeyColumn, makeTable, lookup, excelValue, toTsv, toHtml,
    toMarkdown, toXlsxData, compare, isDate };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.ExCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
