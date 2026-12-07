/* ExLookup window logic. Everything runs in the browser: files are read
 * locally, nothing is sent anywhere. Remembered settings live in this
 * browser's localStorage; recent files / folder in IndexedDB. */
(function () {
  "use strict";
  const C = window.ExCore;
  const $ = id => document.getElementById(id);
  const STORE = "exlookup.v1";

  // ---------- persistent state ----------
  let state = {};
  try { state = JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { state = {}; }
  state.layouts = state.layouts || {};
  state.lastSheet = state.lastSheet || {};
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* private mode */ } };

  // IndexedDB for file/folder handles (Edge/Chrome only)
  const idb = {
    db: null,
    async open() {
      if (this.db || !window.indexedDB) return this.db;
      this.db = await new Promise(res => {
        const rq = indexedDB.open("exlookup", 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore("kv");
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => res(null);
      });
      return this.db;
    },
    async get(k) {
      const db = await this.open(); if (!db) return undefined;
      return new Promise(res => { const r = db.transaction("kv").objectStore("kv").get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(undefined); });
    },
    async set(k, v) {
      const db = await this.open(); if (!db) return;
      return new Promise(res => { const t = db.transaction("kv", "readwrite"); t.objectStore("kv").put(v, k); t.oncomplete = res; t.onerror = res; });
    },
  };

  // ---------- working data ----------
  let file = null;          // {name, size, lastModified, handle?}
  let sheets = [];          // [{sheet, data}]
  let sheetName = "";
  let raw = [];             // current sheet rows (cleaned)
  let table = { headers: [], rows: [] };
  let keyCol = 0;
  let mem = null;           // remembered layout for this file kind + sheet
  let result = null;
  let grid = null;
  let syncing = false;

  // ---------- UI helpers ----------
  function toast(msg, ms = 2600) {
    const t = $("toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toast.tm); toast.tm = setTimeout(() => t.classList.remove("show"), ms);
  }
  const fmtNum = n => n.toLocaleString("en-US");
  const layoutKey = () => `${C.fileKey(file.name)}|${sheetName.toLowerCase()}`;

  // ---------- theme ----------
  const dark = () => document.body.classList.contains("dark");
  function gridTheme() {
    const t = agGrid.themeQuartz.withParams({ fontFamily: "inherit", headerFontWeight: 600, spacing: 6 });
    return dark() ? t.withPart(agGrid.colorSchemeDarkBlue) : t;
  }
  function setTheme(d) {
    document.body.classList.toggle("dark", d);
    state.dark = d; save();
    if (grid) grid.setGridOption("theme", gridTheme());
  }
  $("themeBtn").onclick = () => setTheme(!dark());
  if (state.dark) document.body.classList.add("dark");

  // ---------- opening files ----------
  async function readFile(f, handle) {
    const buf = await f.arrayBuffer();
    const ext = f.name.toLowerCase().split(".").pop();
    if (ext === "csv" || ext === "txt") return [{ sheet: C.fileKey(f.name) || "CSV", data: C.readCsv(buf) }];
    return await readXlsxFile(new Blob([buf]));
  }

  async function openFile(f, handle) {
    try {
      document.body.style.cursor = "wait";
      sheets = await readFile(f, handle);
    } catch (e) {
      toast(`Can't read ${f.name}: ${e.message || e}`, 5000);
      return;
    } finally { document.body.style.cursor = ""; }
    file = { name: f.name, size: f.size, lastModified: f.lastModified, handle };
    if (handle) rememberRecent(handle);
    const sel = $("sheet");
    sel.innerHTML = "";
    for (const s of sheets) sel.add(new Option(s.sheet, s.sheet));
    sel.disabled = sheets.length < 2;
    const want = state.lastSheet[C.fileKey(f.name)];
    loadSheet(sheets.some(s => s.sheet === want) ? want : sheets[0].sheet);
    const d = new Date(f.lastModified);
    $("fileName").innerHTML = `<span class="nm"></span><span class="meta"></span>`;
    $("fileName").querySelector(".nm").textContent = f.name;
    $("fileName").querySelector(".meta").textContent = `· ${(f.size / 1024).toFixed(0)} KB · saved ${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    $("fileName").title = f.name;
    document.title = `ExLookup — ${f.name}`;
  }

  function loadSheet(name) {
    sheetName = name;
    $("sheet").value = name;
    const s = sheets.find(x => x.sheet === name);
    raw = C.trimRows(s ? s.data : []);
    state.lastSheet[C.fileKey(file.name)] = name;
    mem = state.layouts[layoutKey()] || null;
    let hr = mem && mem.header_row;
    if (!(hr >= 1 && hr <= Math.min(raw.length, C.HEADER_SCAN))) hr = C.guessHeaderRow(raw) + 1;
    $("hdr").value = hr;
    applyHeader(true);
  }

  async function pickFile() {
    if (window.showOpenFilePicker) {
      try {
        const [h] = await showOpenFilePicker({ types: [{ description: "Excel / CSV", accept: { "application/octet-stream": [".xlsx", ".xlsm", ".csv"] } }] });
        await openFile(await h.getFile(), h);
      } catch (e) { if (e.name !== "AbortError") toast(String(e.message || e)); }
    } else $("fileInput").click();
  }
  $("openBtn").onclick = pickFile;
  $("fileInput").onchange = e => { const f = e.target.files[0]; if (f) openFile(f); e.target.value = ""; };
  $("sheet").onchange = e => loadSheet(e.target.value);

  // drag & drop anywhere
  let dragDepth = 0;
  addEventListener("dragenter", e => { if (e.dataTransfer.types.includes("Files")) { dragDepth++; document.body.classList.add("dragover"); } });
  addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dragover"); } });
  addEventListener("dragover", e => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); });
  addEventListener("drop", async e => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault(); dragDepth = 0; document.body.classList.remove("dragover");
    const item = e.dataTransfer.items && e.dataTransfer.items[0];
    let handle = null;
    if (item && item.getAsFileSystemHandle) { try { handle = await item.getAsFileSystemHandle(); } catch (x) { /* ignore */ } }
    const f = e.dataTransfer.files[0];
    if (!/\.(xlsx|xlsm|csv|txt)$/i.test(f.name)) return toast("Drop an .xlsx, .xlsm or .csv file");
    openFile(f, handle && handle.kind === "file" ? handle : null);
  });

  // ---------- recent files (handles) ----------
  async function rememberRecent(h) {
    const list = (await idb.get("recent")) || [];
    const out = [h];
    for (const x of list) { if (out.length >= 8) break; try { if (!(await x.isSameEntry(h))) out.push(x); } catch (e) { /* stale */ } }
    await idb.set("recent", out);
  }
  async function withPermission(h) {
    if ((await h.queryPermission({ mode: "read" })) === "granted") return true;
    return (await h.requestPermission({ mode: "read" })) === "granted";
  }
  $("recentBtn").onclick = async e => {
    e.stopPropagation();
    const m = $("recentMenu");
    if (m.classList.contains("open")) return m.classList.remove("open");
    const list = (await idb.get("recent")) || [];
    m.innerHTML = "";
    if (!list.length) m.innerHTML = `<div class="muted" style="padding:8px 10px">No recent files yet${window.showOpenFilePicker ? "" : " (needs Edge or Chrome)"}</div>`;
    for (const h of list) {
      const b = document.createElement("button"); b.textContent = h.name;
      b.onclick = async () => {
        m.classList.remove("open");
        try { if (await withPermission(h)) openFile(await h.getFile(), h); }
        catch (x) { toast(`Can't open ${h.name}: it may have been moved or deleted`, 4000); }
      };
      m.appendChild(b);
    }
    m.classList.add("open");
  };

  // ---------- Newest snapshot ----------
  $("newestBtn").onclick = async () => {
    if (!file) return toast("Open a file first — Newest looks for later snapshots of it");
    if (!window.showDirectoryPicker) return toast("Newest needs Edge or Chrome", 4000);
    const key = C.fileKey(file.name);
    let dir = await idb.get(`dir:${key}`);
    try {
      if (dir && !(await withPermission(dir))) dir = null;
      if (!dir) {
        toast("Choose the folder that holds the snapshots (asked once per file type)", 4000);
        dir = await showDirectoryPicker({ id: "exlookup", mode: "read" });
        await idb.set(`dir:${key}`, dir);
      }
      let best = null, bestRank = null;
      for await (const h of dir.values()) {
        if (h.kind !== "file" || h.name.startsWith("~$") || !/\.(xlsx|xlsm|csv)$/i.test(h.name) || C.fileKey(h.name) !== key) continue;
        const f = await h.getFile();
        const d = C.fileDate(h.name);
        const md = new Date(f.lastModified);
        const rank = [d || (md.getFullYear() * 10000 + (md.getMonth() + 1) * 100 + md.getDate()), f.lastModified];
        if (!bestRank || rank[0] > bestRank[0] || (rank[0] === bestRank[0] && rank[1] > bestRank[1])) { best = { h, f }; bestRank = rank; }
      }
      if (!best) { await idb.set(`dir:${key}`, null); return toast(`No snapshot of “${key}” in that folder — try Newest again to pick another`, 5000); }
      if (best.f.name === file.name && best.f.lastModified === file.lastModified) return toast(`Already the newest: ${best.f.name}`);
      await openFile(best.f, best.h);
      toast(`Opened the newest: ${best.f.name}`);
    } catch (e) { if (e.name !== "AbortError") toast(String(e.message || e), 4000); }
  };

  // ---------- header / key / columns ----------
  function applyHeader(report) {
    table = C.makeTable(raw, Number($("hdr").value) - 1);
    const heads = table.headers;
    const want = mem && mem.key;
    keyCol = heads.includes(want) ? heads.indexOf(want) : C.guessKeyColumn(heads);
    const sel = $("keycol"); sel.innerHTML = "";
    heads.forEach((h, i) => sel.add(new Option(h, i)));
    sel.value = keyCol;
    const missing = fillColumns();
    saveLayout();
    rebuild();
    if (report) {
      let msg = `${file.name}: ${fmtNum(table.rows.length)} rows, ${heads.length} columns`;
      if (missing.length) msg += ` · ticked before but not here: ${missing.join(", ")}`;
      toast(msg, missing.length ? 5000 : 2600);
    }
  }

  function colItems() { return [...$("cols").children]; }
  function ticked() { return colItems().filter(li => li.querySelector("input").checked).map(li => li.dataset.name); }

  function fillColumns() {
    const heads = table.headers, key = heads[keyCol];
    const others = heads.filter(h => h !== key);
    const m = mem || {};
    const order = (m.order || []).filter(c => others.includes(c));
    for (const c of others) if (!order.includes(c)) order.push(c);
    const tick = new Set(m.checked || []);
    const known = new Set(mem ? (m.known || others) : heads);
    const missing = (m.checked || []).filter(c => !heads.includes(c));
    const ul = $("cols"); ul.innerHTML = "";
    for (const c of order) {
      const li = document.createElement("li");
      li.dataset.name = c; li.draggable = true;
      li.innerHTML = `<svg class="grip" viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.5" fill="currentColor"/><circle cx="15" cy="6" r="1.5" fill="currentColor"/><circle cx="9" cy="12" r="1.5" fill="currentColor"/><circle cx="15" cy="12" r="1.5" fill="currentColor"/><circle cx="9" cy="18" r="1.5" fill="currentColor"/><circle cx="15" cy="18" r="1.5" fill="currentColor"/></svg><label><input type="checkbox"><span></span></label>`;
      li.querySelector("span").textContent = c;
      li.querySelector("span").title = c;
      li.querySelector("input").checked = tick.has(c);
      if (!known.has(c)) { const b = document.createElement("span"); b.className = "badge"; b.textContent = "new"; b.title = "New in this snapshot"; li.appendChild(b); }
      ul.appendChild(li);
    }
    $("keyInfo").innerHTML = key ? `<svg width="15" height="15"><use href="#i-key"/></svg><b></b> · always first` : "";
    if (key) $("keyInfo").querySelector("b").textContent = key;
    filterColumns();
    return missing;
  }

  function filterColumns() {
    const q = $("colSearch").value.trim().toLowerCase(), only = $("onlyTicked").checked;
    for (const li of colItems()) {
      const hide = (q && !li.dataset.name.toLowerCase().includes(q)) || (only && !li.querySelector("input").checked);
      li.classList.toggle("hidden", !!hide);
    }
  }
  $("colSearch").oninput = filterColumns;
  $("onlyTicked").onchange = filterColumns;
  $("cols").addEventListener("change", () => { saveLayout(); rebuild(); filterColumns(); });
  $("untick").onclick = () => { colItems().forEach(li => (li.querySelector("input").checked = false)); saveLayout(true); rebuild(); filterColumns(); };

  // drag to reorder the list
  let dragLi = null;
  $("cols").addEventListener("dragstart", e => { dragLi = e.target.closest("li"); if (!dragLi) return; dragLi.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", dragLi.dataset.name); });
  $("cols").addEventListener("dragend", () => { if (dragLi) dragLi.classList.remove("dragging"); dragLi = null; colItems().forEach(li => li.classList.remove("over-top", "over-bottom")); });
  $("cols").addEventListener("dragover", e => {
    if (!dragLi) return; e.preventDefault(); e.stopPropagation();
    const li = e.target.closest("li"); colItems().forEach(x => x.classList.remove("over-top", "over-bottom"));
    if (!li || li === dragLi) return;
    const r = li.getBoundingClientRect();
    li.classList.add(e.clientY < r.top + r.height / 2 ? "over-top" : "over-bottom");
  });
  $("cols").addEventListener("drop", e => {
    if (!dragLi) return; e.preventDefault(); e.stopPropagation();
    const li = e.target.closest("li");
    if (li && li !== dragLi) {
      const r = li.getBoundingClientRect();
      li.parentNode.insertBefore(dragLi, e.clientY < r.top + r.height / 2 ? li : li.nextSibling);
      saveLayout(); rebuild();
    }
    colItems().forEach(x => x.classList.remove("over-top", "over-bottom"));
  });

  $("hdr").onchange = () => { if (raw.length) applyHeader(true); };
  $("keycol").onchange = e => {
    saveLayout();
    mem.key = table.headers[Number(e.target.value)];
    state.layouts[layoutKey()] = mem; save();
    applyHeader(false);
  };

  /** Remembers ticks and order; columns this file lacks stay remembered for other snapshots. */
  function saveLayout(forgetAbsent) {
    if (!file || !table.headers.length) return;
    const heads = table.headers, here = new Set(heads), key = heads[keyCol];
    const prev = forgetAbsent ? {} : (mem || {});
    const order = colItems().map(li => li.dataset.name);
    const checked = ticked();
    for (const c of prev.order || []) if (!here.has(c) && !order.includes(c)) order.push(c);
    for (const c of prev.checked || []) if (!here.has(c) && !checked.includes(c)) checked.push(c);
    const known = heads.concat((prev.known || []).filter(c => !here.has(c)));
    mem = {
      header_row: Number($("hdr").value),
      key: !prev.key || here.has(prev.key) ? key : prev.key,
      order, checked, known, file: file.name,
    };
    state.layouts[layoutKey()] = mem;
    save();
  }

  // ---------- result ----------
  $("keys").value = state.keys || "";
  let keyTimer = null;
  $("keys").oninput = () => { clearTimeout(keyTimer); keyTimer = setTimeout(() => { state.keys = $("keys").value; save(); rebuild(); }, 250); };
  $("clearKeys").onclick = () => { $("keys").value = ""; state.keys = ""; save(); rebuild(); };

  function ensureGrid() {
    if (grid) return;
    grid = agGrid.createGrid($("grid"), {
      theme: gridTheme(),
      columnDefs: [], rowData: [],
      defaultColDef: { sortable: true, resizable: true, filter: true, minWidth: 110, comparator: (a, b, na, nb, desc) => C.compare(a, b, desc) },
      getRowClass: p => (p.data && p.data.__g ? `row-${p.data.__g}` : ""),
      maintainColumnOrder: false,
      suppressDragLeaveHidesColumns: true,
      enableCellTextSelection: true,
      ensureDomOrder: true,
      tooltipShowDelay: 400,
      onColumnMoved: e => { if (e.finished && !syncing) headerMoved(); },
      onFilterChanged: () => updateChips(),
    });
  }

  function rebuild() {
    const hasData = file && table.headers.length;
    $("empty").classList.toggle("hidden", !!hasData);
    $("grid").classList.toggle("hidden", !hasData);
    if (!hasData) { result = null; updateChips(); return; }
    ensureGrid();
    const keys = C.parseKeys($("keys").value);
    const heads = table.headers;
    const colIdx = ticked().map(n => heads.indexOf(n)).filter(i => i >= 0);
    result = C.lookup(table, keyCol, keys, colIdx);
    const sortState = grid.getColumnState().filter(s => s.sort).map(s => ({ colId: s.colId, sort: s.sort, sortIndex: s.sortIndex }));
    const numeric = j => result.rows.some(r => typeof r.v[j] === "number") && result.rows.every(r => r.v[j] === "" || typeof r.v[j] === "number");
    const defs = result.columns.map((c, j) => ({
      colId: heads[c], field: `c${j}`, headerName: heads[c], headerTooltip: heads[c],
      pinned: j === 0 ? "left" : null, lockPosition: j === 0 ? "left" : false,
      type: j && numeric(j) ? "rightAligned" : undefined,
      valueFormatter: p => C.show(p.value),
      tooltipValueGetter: j === 0 ? p => (p.data.__g === "missing" ? "Not found in the source file" : p.data.__g ? "This key brought several rows" : null) : undefined,
    }));
    if (result.hasPattern) defs.splice(1, 0, {
      colId: "__matched", field: "__m", headerName: "Matched by", pinned: "left", lockPosition: "left",
      headerTooltip: "The pasted key (or * ? pattern) that brought this row",
      cellStyle: { color: "var(--muted)" },
    });
    const rows = result.rows.map((r, i) => { const o = { __g: r.g, __i: i, __m: r.m }; r.v.forEach((v, j) => (o[`c${j}`] = v)); return o; });
    syncing = true;
    grid.setGridOption("columnDefs", defs);
    grid.setGridOption("rowData", rows);
    grid.applyColumnState({ state: defs.map(d => ({ colId: d.colId })), applyOrder: true });
    const keep = sortState.filter(s => defs.some(d => d.colId === s.colId));
    grid.applyColumnState({ state: keep, defaultState: { sort: null } });
    syncing = false;
    requestAnimationFrame(() => grid.autoSizeAllColumns());
    updateChips();
  }

  function headerMoved() {
    const shown = grid.getAllDisplayedColumns().map(c => c.getColId()).slice(1).filter(id => id !== "__matched");
    const tick = new Set(ticked());
    const slots = colItems().map((li, i) => (tick.has(li.dataset.name) ? i : -1)).filter(i => i >= 0);
    const items = colItems();
    const byName = Object.fromEntries(items.map(li => [li.dataset.name, li]));
    const newOrder = items.slice();
    slots.forEach((slot, k) => { newOrder[slot] = byName[shown[k]] || newOrder[slot]; });
    const ul = $("cols");
    newOrder.forEach(li => ul.appendChild(li));
    saveLayout();
  }

  $("inputOrder").onclick = () => { if (grid) grid.applyColumnState({ defaultState: { sort: null } }); };

  function updateChips() {
    const el = $("chips");
    if (!result) { el.innerHTML = `<span class="muted">${file ? "Paste keys on the left." : ""}</span>`; return; }
    const s = result.stats;
    if (!s.asked) { el.innerHTML = `<span class="muted">Paste keys on the left.</span>`; return; }
    const shownRows = grid ? grid.getDisplayedRowCount() : result.rows.length;
    const parts = [`<span class="chip">${s.asked} keys</span>`, `<span class="chip ok">✓ ${s.found} found</span>`];
    if (s.notFound.length) parts.push(`<span class="chip bad" id="nfChip">✕ ${s.notFound.length} not found</span>`);
    if (s.multi) parts.push(`<span class="chip multi">${s.multi} with several rows</span>`);
    parts.push(`<span class="muted">${fmtNum(shownRows)}${shownRows !== result.rows.length ? ` of ${fmtNum(result.rows.length)}` : ""} rows</span>`);
    el.innerHTML = parts.join(" ");
    if ($("nfChip")) $("nfChip").title = s.notFound.join("\n");
  }

  // ---------- output ----------
  /** Rows and headers as on screen: sorted, filtered, header order. */
  function visible() {
    if (!grid || !result) return null;
    const cols = grid.getAllDisplayedColumns();
    const headers = cols.map(c => c.getColDef().headerName);
    const fields = cols.map(c => c.getColDef().field);
    const rows = [];
    grid.forEachNodeAfterFilterAndSort(n => rows.push({ v: fields.map(f => n.data[f]), g: n.data.__g }));
    return { headers, rows };
  }

  function putClipboard(text, html) {
    const ta = document.createElement("textarea");
    ta.style.position = "fixed"; ta.style.opacity = "0"; ta.value = text;
    document.body.appendChild(ta); ta.select();
    const onCopy = e => { e.clipboardData.setData("text/plain", text); if (html) e.clipboardData.setData("text/html", html); e.preventDefault(); };
    document.addEventListener("copy", onCopy);
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.removeEventListener("copy", onCopy);
    ta.remove();
    return ok;
  }

  $("copyBtn").onclick = () => {
    const v = visible(); if (!v) return;
    if (putClipboard(C.toTsv(v.headers, v.rows), C.toHtml(v.headers, v.rows))) toast(`Copied ${fmtNum(v.rows.length)} rows × ${v.headers.length} columns — paste into Excel, Outlook or Teams`);
    else toast("Copy failed — your browser blocked the clipboard", 4000);
  };
  $("copyMore").onclick = e => { e.stopPropagation(); $("copyMenu").classList.toggle("open"); };
  $("copyMenu").onclick = e => {
    const act = e.target.dataset.act; $("copyMenu").classList.remove("open");
    if (act === "md") { const v = visible(); if (v && putClipboard(C.toMarkdown(v.headers, v.rows))) toast(`Copied as Markdown: ${v.rows.length} rows`); }
    if (act === "missing" && result) { const nf = result.stats.notFound; putClipboard(nf.join("\r\n") + (nf.length ? "\r\n" : "")); toast(`Copied ${nf.length} not-found keys`); }
  };
  addEventListener("click", () => { $("copyMenu").classList.remove("open"); $("recentMenu").classList.remove("open"); });

  $("exportBtn").onclick = async () => {
    const v = visible(); if (!v) return;
    const { data, columns } = C.toXlsxData(v.headers, v.rows);
    const d = new Date();
    const name = `${C.fileKey(file.name)}_lookup_${String(d.getDate()).padStart(2, "0")}-${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getMonth()]}-${d.getFullYear()}.xlsx`;
    try {
      await writeXlsxFile(data, { columns, sheet: "Lookup", stickyRowsCount: 1, stickyColumnsCount: 1, fontFamily: "Calibri", fontSize: 11 }).toFile(name);
      toast(`Saved ${name} to your Downloads`);
    } catch (e) { toast(`Export failed: ${e.message || e}`, 5000); }
  };

  // Ctrl+O, Ctrl+Shift+C
  addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") { e.preventDefault(); pickFile(); }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "c") { e.preventDefault(); $("copyBtn").click(); }
  });

  updateChips();
  window.ExApp = { openFile, get grid() { return grid; }, get result() { return result; }, visible, state: () => state };
})();
