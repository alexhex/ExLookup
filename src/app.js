/* ExLookup window logic. Everything runs in the browser: files are read
 * locally, nothing is sent anywhere. Remembered settings live in this
 * browser's localStorage; recent files / folder in IndexedDB. */
(function () {
  "use strict";
  const C = window.ExCore;
  const { t, lang } = window.ExI18n;
  const tr = t;   // for functions where `t` is a local table
  window.ExI18n.translatePage(document);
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
  // tables added for more columns: [{id, color, name, handle, sheets, sheet, raw, table, hdr,
  //   from: {src: "main"|id, col}, to, mode, order, checked, known, pending, hits, flags}]
  let extras = [];
  let extrasFor = null;     // layout key the extras belong to
  let nextId = 1;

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
      toast(t("Can't read {name}: {err}", { name: f.name, err: e.message || e }), 5000);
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
    $("fileName").querySelector(".meta").textContent = t("· {kb} KB · saved {date} {time}", { kb: (f.size / 1024).toFixed(0), date: d.toLocaleDateString(), time: d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
    $("fileName").title = f.name;
    $("mainGroupName").textContent = t("Main · {name}", { name: f.name });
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
    if (extrasFor !== layoutKey()) restoreExtras();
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
    if (!/\.(xlsx|xlsm|csv|txt)$/i.test(f.name)) return toast(t("Drop an .xlsx, .xlsm or .csv file"));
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
    if (!list.length) m.innerHTML = `<div class="muted" style="padding:8px 10px">${t("No recent files yet")}${window.showOpenFilePicker ? "" : t(" (needs Edge or Chrome)")}</div>`;
    for (const h of list) {
      const b = document.createElement("button"); b.textContent = h.name;
      b.onclick = async () => {
        m.classList.remove("open");
        try { if (await withPermission(h)) openFile(await h.getFile(), h); }
        catch (x) { toast(t("Can't open {name}: it may have been moved or deleted", { name: h.name }), 4000); }
      };
      m.appendChild(b);
    }
    m.classList.add("open");
  };

  // ---------- Newest snapshot ----------
  /** Newest snapshot of the file kind of `name` ({h, f}) in its remembered folder.
   *  interactive: may ask for the folder (needs a click); otherwise only uses a folder
   *  already allowed. Returns null when none is found. */
  async function findNewest(name, interactive) {
    if (!window.showDirectoryPicker) { if (interactive) toast(t("Newest needs Edge or Chrome"), 4000); return null; }
    const key = C.fileKey(name);
    let dir = await idb.get(`dir:${key}`);
    if (dir) {
      const ok = interactive ? await withPermission(dir) : (await dir.queryPermission({ mode: "read" })) === "granted";
      if (!ok) dir = null;
    }
    if (!dir) {
      if (!interactive) return null;
      toast(t("Choose the folder that holds the snapshots (asked once per file type)"), 4000);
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
    if (!best && interactive) { await idb.set(`dir:${key}`, null); toast(t("No snapshot of “{key}” in that folder — try Newest again to pick another", { key }), 5000); }
    return best;
  }

  $("newestBtn").onclick = async () => {
    if (!file) return toast(t("Open a file first — Newest looks for later snapshots of it"));
    try {
      const best = await findNewest(file.name, true);
      if (!best) return;
      if (best.f.name === file.name && best.f.lastModified === file.lastModified) return toast(t("Already the newest: {name}", { name: best.f.name }));
      await openFile(best.f, best.h);
      toast(t("Opened the newest: {name}", { name: best.f.name }));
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
      let msg = t("{name}: {rows} rows, {cols} columns", { name: file.name, rows: fmtNum(table.rows.length), cols: heads.length });
      if (missing.length) msg += t(" · ticked before but not here: {list}", { list: missing.join(", ") });
      toast(msg, missing.length ? 5000 : 2600);
    }
  }

  function colItems(ul = $("cols")) { return [...ul.children]; }
  function ticked(ul = $("cols")) { return colItems(ul).filter(li => li.querySelector("input").checked).map(li => li.dataset.name); }
  const GRIP = `<svg class="grip" viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.5" fill="currentColor"/><circle cx="15" cy="6" r="1.5" fill="currentColor"/><circle cx="9" cy="12" r="1.5" fill="currentColor"/><circle cx="15" cy="12" r="1.5" fill="currentColor"/><circle cx="9" cy="18" r="1.5" fill="currentColor"/><circle cx="15" cy="18" r="1.5" fill="currentColor"/></svg>`;
  function makeLi(name, checked, isNew) {
    const li = document.createElement("li");
    li.dataset.name = name; li.draggable = true;
    li.innerHTML = `${GRIP}<label><input type="checkbox"><span></span></label>`;
    li.querySelector("span").textContent = name;
    li.querySelector("span").title = name;
    li.querySelector("input").checked = checked;
    if (isNew) { const b = document.createElement("span"); b.className = "badge"; b.textContent = t("new"); b.title = t("New in this snapshot"); li.appendChild(b); }
    return li;
  }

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
    for (const c of order) ul.appendChild(makeLi(c, tick.has(c), !known.has(c)));
    $("keyInfo").innerHTML = key ? `<svg width="15" height="15"><use href="#i-key"/></svg><b></b>${esc(t(" · always first"))}` : "";
    if (key) $("keyInfo").querySelector("b").textContent = key;
    filterColumns();
    return missing;
  }

  function filterColumns() {
    const q = $("colSearch").value.trim().toLowerCase(), only = $("onlyTicked").checked;
    for (const li of document.querySelectorAll("#groups .collist li")) {
      const hide = (q && !li.dataset.name.toLowerCase().includes(q)) || (only && !li.querySelector("input").checked);
      li.classList.toggle("hidden", !!hide);
    }
  }
  $("colSearch").oninput = filterColumns;
  $("onlyTicked").onchange = filterColumns;
  /** A tick or an order changed in one of the lists: remember it and rebuild. */
  function listChanged(ul) {
    if (ul.id === "cols") saveLayout();
    else { const x = extras.find(e => String(e.id) === ul.dataset.ext); if (x) { readExtraList(x); saveExtras(); } }
    rebuild(); filterColumns();
  }
  $("groups").addEventListener("change", e => { const ul = e.target.closest(".collist"); if (ul) listChanged(ul); });
  $("untick").onclick = () => {
    document.querySelectorAll("#groups .collist input").forEach(i => (i.checked = false));
    saveLayout(true);
    extras.forEach(readExtraList); saveExtras();
    rebuild(); filterColumns();
  };

  // drag to reorder a list (within the same list)
  let dragLi = null;
  const clearOver = () => document.querySelectorAll("#groups .over-top, #groups .over-bottom").forEach(li => li.classList.remove("over-top", "over-bottom"));
  $("groups").addEventListener("dragstart", e => { dragLi = e.target.closest(".collist li"); if (!dragLi) return; dragLi.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", dragLi.dataset.name); });
  $("groups").addEventListener("dragend", () => { if (dragLi) dragLi.classList.remove("dragging"); dragLi = null; clearOver(); });
  $("groups").addEventListener("dragover", e => {
    if (!dragLi) return; e.preventDefault(); e.stopPropagation();
    const li = e.target.closest(".collist li"); clearOver();
    if (!li || li === dragLi || li.parentNode !== dragLi.parentNode) return;
    const r = li.getBoundingClientRect();
    li.classList.add(e.clientY < r.top + r.height / 2 ? "over-top" : "over-bottom");
  });
  $("groups").addEventListener("drop", e => {
    if (!dragLi) return; e.preventDefault(); e.stopPropagation();
    const li = e.target.closest(".collist li");
    if (li && li !== dragLi && li.parentNode === dragLi.parentNode) {
      const r = li.getBoundingClientRect();
      li.parentNode.insertBefore(dragLi, e.clientY < r.top + r.height / 2 ? li : li.nextSibling);
      listChanged(li.parentNode);
    }
    clearOver();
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
      localeText: lang === "zh" && window.AG_LOCALE_ZH ? window.AG_LOCALE_ZH : undefined,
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
      tooltipValueGetter: j === 0 ? p => (p.data.__g === "missing" ? t("Not found in the source file") : p.data.__g ? t("This key brought several rows") : null) : undefined,
    }));
    if (result.hasPattern) defs.splice(1, 0, {
      colId: "__matched", field: "__m", headerName: t("Matched by"), pinned: "left", lockPosition: "left",
      headerTooltip: t("The pasted key (or * ? pattern) that brought this row"),
      cellStyle: { color: "var(--muted)" },
    });
    const rows = result.rows.map((r, i) => { const o = { __g: r.g, __i: i, __m: r.m }; r.v.forEach((v, j) => (o[`c${j}`] = v)); return o; });
    addExtraColumns(defs, rows);
    syncing = true;
    grid.setGridOption("columnDefs", defs);
    grid.setGridOption("rowData", rows);
    grid.applyColumnState({ state: defs.map(d => ({ colId: d.colId })), applyOrder: true });
    const keep = sortState.filter(s => defs.some(d => d.colId === s.colId));
    grid.applyColumnState({ state: keep, defaultState: { sort: null } });
    syncing = false;
    requestAnimationFrame(() => grid.autoSizeAllColumns());
    updateChips();
    renderExtraGroups();
  }

  /** Dragging result headers reorders the ticked items of each list. */
  function headerMoved() {
    const ids = grid.getAllDisplayedColumns().map(c => c.getColId());
    const reorder = (ul, names) => {
      const tick = new Set(ticked(ul));
      const items = colItems(ul);
      const slots = items.map((li, i) => (tick.has(li.dataset.name) ? i : -1)).filter(i => i >= 0);
      const byName = Object.fromEntries(items.map(li => [li.dataset.name, li]));
      const shown = names.filter(n => tick.has(n));
      const out = items.slice();
      slots.forEach((slot, k) => { out[slot] = byName[shown[k]] || out[slot]; });
      out.forEach(li => ul.appendChild(li));
    };
    reorder($("cols"), ids.slice(1).filter(id => id !== "__matched" && !id.startsWith("x:")));
    saveLayout();
    for (const x of extras) {
      const ul = document.querySelector(`.collist[data-ext="${x.id}"]`);
      if (!ul) continue;
      const pre = `x:${x.id}:`;
      reorder(ul, ids.filter(id => id.startsWith(pre)).map(id => id.slice(pre.length)));
      readExtraList(x);
    }
    saveExtras();
    rebuild();
  }

  $("inputOrder").onclick = () => { if (grid) grid.applyColumnState({ defaultState: { sort: null } }); };

  function updateChips() {
    const el = $("chips");
    if (!result) { el.innerHTML = `<span class="muted">${file ? t("Paste keys on the left.") : ""}</span>`; return; }
    const s = result.stats;
    if (!s.asked) { el.innerHTML = `<span class="muted">${t("Paste keys on the left.")}</span>`; return; }
    const shownRows = grid ? grid.getDisplayedRowCount() : result.rows.length;
    const parts = [`<span class="chip">${t("{n} keys", { n: s.asked })}</span>`, `<span class="chip ok">${t("✓ {n} found", { n: s.found })}</span>`];
    if (s.notFound.length) parts.push(`<span class="chip bad" id="nfChip">${t("✕ {n} not found", { n: s.notFound.length })}</span>`);
    if (s.multi) parts.push(`<span class="chip multi">${t("{n} with several rows", { n: s.multi })}</span>`);
    for (const x of extras) {
      const style = `style="--sc:var(--s${x.color})"`;
      if (x.pending) { parts.push(`<span class="chip srcchip pend" data-ext="${x.id}" ${style} title="${esc(t("Click to load it again"))}">${esc(t("■ {tag}: not loaded — reconnect", { tag: x.tag }))}</span>`); continue; }
      if (!x.stats) continue;
      const st = x.stats;
      parts.push(`<span class="chip srcchip" ${style} title="${esc(x.name)}">${esc(t("■ {tag}: {m}/{a} rows matched", { tag: x.tag, m: st.matched, a: st.asked }))}${st.multi ? esc(t(x.mode === "join" ? " · {n} joined" : " · {n} several", { n: st.multi })) : ""}${st.badFrom ? esc(t(" · match column missing")) : ""}</span>`);
    }
    parts.push(`<span class="muted">${shownRows !== result.rows.length ? t("{shown} of {total} rows", { shown: fmtNum(shownRows), total: fmtNum(result.rows.length) }) : t("{shown} rows", { shown: fmtNum(shownRows) })}</span>`);
    el.innerHTML = parts.join(" ");
    if ($("nfChip")) $("nfChip").title = s.notFound.join("\n");
    el.querySelectorAll(".srcchip.pend").forEach(c => (c.onclick = () => reconnectExtra(extras.find(x => String(x.id) === c.dataset.ext))));
  }

  // ---------- output ----------
  /** Rows and headers as on screen: sorted, filtered, header order. */
  function visible() {
    if (!grid || !result) return null;
    const cols = grid.getAllDisplayedColumns();
    const headers = cols.map(c => c.getColDef().headerName);
    const fields = cols.map(c => c.getColDef().field);
    const flagOf = cols.map(c => c.getColDef().__flag);   // extra column: field of its row flag
    const rows = [];
    grid.forEachNodeAfterFilterAndSort(n => rows.push({
      v: fields.map(f => n.data[f]), g: n.data.__g,
      cf: flagOf.map(fl => (fl && n.data[fl] === "multi" ? "several" : null)),
    }));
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
    if (putClipboard(C.toTsv(v.headers, v.rows), C.toHtml(v.headers, v.rows))) toast(t("Copied {rows} rows × {cols} columns — paste into Excel, Outlook or Teams", { rows: fmtNum(v.rows.length), cols: v.headers.length }));
    else toast(t("Copy failed — your browser blocked the clipboard"), 4000);
  };
  $("copyMore").onclick = e => { e.stopPropagation(); $("copyMenu").classList.toggle("open"); };
  $("copyMenu").onclick = e => {
    const act = e.target.dataset.act; $("copyMenu").classList.remove("open");
    if (act === "md") { const v = visible(); if (v && putClipboard(C.toMarkdown(v.headers, v.rows))) toast(t("Copied as Markdown: {n} rows", { n: v.rows.length })); }
    if (act === "missing" && result) { const nf = result.stats.notFound; putClipboard(nf.join("\r\n") + (nf.length ? "\r\n" : "")); toast(t("Copied {n} not-found keys", { n: nf.length })); }
  };
  addEventListener("click", () => { $("copyMenu").classList.remove("open"); $("recentMenu").classList.remove("open"); });

  $("exportBtn").onclick = async () => {
    const v = visible(); if (!v) return;
    const { data, columns } = C.toXlsxData(v.headers, v.rows);
    const d = new Date();
    const name = `${C.fileKey(file.name)}_lookup_${String(d.getDate()).padStart(2, "0")}-${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getMonth()]}-${d.getFullYear()}.xlsx`;
    try {
      await writeXlsxFile(data, { columns, sheet: "Lookup", stickyRowsCount: 1, stickyColumnsCount: 1, fontFamily: "Calibri", fontSize: 11 }).toFile(name);
      toast(t("Saved {name} to your Downloads", { name }));
    } catch (e) { toast(t("Export failed: {err}", { err: e.message || e }), 5000); }
  };

  // Ctrl+O, Ctrl+Shift+C
  addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") { e.preventDefault(); pickFile(); }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "c") { e.preventDefault(); $("copyBtn").click(); }
  });

  updateChips();
  // ======================================================================
  // ---------- columns from other tables ----------
  const esc = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  /** Short label of an added table for headers and chips: the first part of its name
   *  without the date, longer when another added table already uses it. */
  function shortTag(name, self) {
    const parts = C.fileKey(name).split("_").filter(Boolean);
    const taken = new Set(extras.filter(e => e !== self && e.tag).map(e => e.tag));
    for (let n = 1; n <= Math.max(1, parts.length); n++) {
      const t = (parts.slice(0, n).join("_") || "table").toUpperCase().slice(0, 16);
      if (!taken.has(t)) return t;
    }
    return `${(parts[0] || "table").toUpperCase().slice(0, 12)}_${self ? self.id : extras.length + 1}`;
  }
  const extraKey = () => (file ? layoutKey() : null);

  /** Value of a result row's column for matching: a main column (any, shown or not) or a column of an earlier table. */
  function sourceValue(from, i) {
    const r = result.rows[i];
    if (r.src < 0) return "";
    if (from.src === "main") {
      const c = table.headers.indexOf(from.col);
      return c < 0 ? "" : table.rows[r.src][c];
    }
    const x = extras.find(e => e.id === from.src);
    if (!x || !x.hits || !x.table) return "";
    const c = x.table.headers.indexOf(from.col);
    return c < 0 ? "" : C.extraValue(x.table, x.hits[i], c, "first");
  }
  function fromLabel(from) {
    if (from.src === "main") return from.col;
    const x = extras.find(e => e.id === from.src);
    return `${from.col} · ${x ? x.tag : "?"}`;
  }
  function fromValid(from) {
    if (from.src === "main") return table.headers.includes(from.col);
    const x = extras.find(e => e.id === from.src);
    return !!(x && x.table && x.table.headers.includes(from.col));
  }

  /** Match every extra (in order, so later ones can use earlier ones) and add their columns. */
  function addExtraColumns(defs, rows) {
    const used = new Set(defs.map(d => d.headerName));
    for (const x of extras) {
      x.hits = null; x.stats = null;
      if (x.pending || !x.table) continue;
      const to = x.table.headers.indexOf(x.to);
      const okFrom = fromValid(x.from);
      const values = result.rows.map((r, i) => (okFrom && to >= 0 ? sourceValue(x.from, i) : ""));
      x.hits = to >= 0 ? C.matchRows(values, x.table, to) : values.map(() => []);
      const flagField = `__xf${x.id}`;
      const st = { asked: 0, matched: 0, multi: 0, badFrom: !okFrom || to < 0 };
      rows.forEach((o, i) => {
        const fl = C.matchFlag(values[i], x.hits[i]);
        o[flagField] = fl;
        if (fl) st.asked++;
        if (fl === "one" || fl === "multi") st.matched++;
        if (fl === "multi") st.multi++;
      });
      x.stats = st;
      const cols = x.checked.filter(n => x.table.headers.includes(n));
      cols.forEach((name, j) => {
        const c = x.table.headers.indexOf(name);
        const field = `x${x.id}_${j}`;
        rows.forEach((o, i) => (o[field] = C.extraValue(x.table, x.hits[i], c, x.mode)));
        let header = name;
        if (used.has(header)) header = `${name} (${x.tag})`;
        used.add(header);
        defs.push({
          colId: `x:${x.id}:${name}`, field, headerName: header, __flag: flagField,
          headerTooltip: t("{col} — from {name}", { col: name, name: x.name }),
          headerClass: "src-h",
          headerStyle: { "--sc": `var(--s${x.color})` },
          headerComponentParams: { template: headerTemplate(x.tag) },
          valueFormatter: p => C.show(p.value),
          cellClassRules: {
            "cell-nomatch": p => j === 0 && p.data && p.data[flagField] === "none",
            "cell-several": p => p.data && p.data[flagField] === "multi",
          },
          tooltipValueGetter: p => (p.data && p.data[flagField] === "multi" ? (x.mode === "join" ? t("Several rows: values joined") : t("Several rows in this table: the first one is used")) : null),
        });
      });
    }
  }

  function headerTemplate(tag) {
    return `<div class="ag-cell-label-container" role="presentation">
      <span data-ref="eMenu" class="ag-header-icon ag-header-cell-menu-button" aria-hidden="true"></span>
      <span data-ref="eFilterButton" class="ag-header-icon ag-header-cell-filter-button" aria-hidden="true"></span>
      <div data-ref="eLabel" class="ag-header-cell-label" role="presentation">
        <span data-ref="eText" class="ag-header-cell-text"></span><span class="src-tag">${esc(tag)}</span>
        <span data-ref="eFilter" class="ag-header-icon ag-header-label-icon ag-filter-icon" aria-hidden="true"></span>
        <ag-sort-indicator data-ref="eSortIndicator"></ag-sort-indicator>
      </div></div>`;
  }

  function readExtraList(x) {
    const ul = document.querySelector(`.collist[data-ext="${x.id}"]`);
    if (!ul || x.pending) return;
    const here = new Set(colItems(ul).map(li => li.dataset.name));
    x.order = colItems(ul).map(li => li.dataset.name).concat(x.order.filter(n => !here.has(n)));
    x.checked = ticked(ul).concat(x.checked.filter(n => !here.has(n) && n !== x.to));
  }

  function renderExtraGroups() {
    const box = $("extraGroups");
    const open = box.querySelector(".menu.open");
    const openId = open && open.dataset.ext;
    box.innerHTML = "";
    for (const x of extras) {
      const g = document.createElement("div");
      g.className = "src" + (x.pending ? " pending" : "");
      g.style.setProperty("--sc", `var(--s${x.color})`);
      g.innerHTML = `<div class="src-head"><span class="dot" style="background:var(--sc)"></span><b></b><span class="sp"></span>
        <button class="more" title="${esc(t("Change table, Newest, matching, remove"))}">⋯</button>
        <div class="menu" data-ext="${x.id}">
          <button data-act="edit">${esc(t("Change table or matching…"))}</button>
          <button data-act="newest">${esc(t("Newest snapshot"))}</button>
          <button data-act="remove">${esc(t("Remove these columns"))}</button>
        </div></div>
        <div class="src-sub"></div><ul class="collist" data-ext="${x.id}"></ul>`;
      g.querySelector("b").textContent = x.name;
      g.querySelector("b").title = x.name;
      const sub = g.querySelector(".src-sub");
      const bad = !x.pending && (!fromValid(x.from) || (x.table && !x.table.headers.includes(x.to)));
      sub.innerHTML = `${esc(t("match"))} <code></code> = <code></code>${x.mode === "join" ? esc(t(" · values joined")) : ""}${bad ? ` <span class="warn">${esc(t("· column missing"))}</span>` : ""}`;
      sub.querySelectorAll("code")[0].textContent = fromLabel(x.from);
      sub.querySelectorAll("code")[1].textContent = x.to;
      const ul = g.querySelector("ul");
      if (x.pending) {
        x.checked.forEach(n => ul.appendChild(makeLi(n, true, false)));
        ul.querySelectorAll("input").forEach(i => (i.disabled = true));
        const b = document.createElement("button");
        b.className = "btn outline reconnect"; b.textContent = t("Load it again");
        b.title = t("The browser needs a click to read the file again");
        b.onclick = () => reconnectExtra(x);
        g.appendChild(b);
      } else {
        const known = new Set(x.known || x.table.headers);
        const tick = new Set(x.checked);
        const names = x.order.filter(n => x.table.headers.includes(n) && n !== x.to);
        for (const n of x.table.headers) if (n !== x.to && !names.includes(n)) names.push(n);
        names.forEach(n => ul.appendChild(makeLi(n, tick.has(n), !known.has(n))));
      }
      const menu = g.querySelector(".menu");
      if (String(openId) === String(x.id)) menu.classList.add("open");
      g.querySelector(".more").onclick = e => { e.stopPropagation(); document.querySelectorAll("#extraGroups .menu.open").forEach(m => m !== menu && m.classList.remove("open")); menu.classList.toggle("open"); };
      menu.onclick = e => {
        e.stopPropagation();
        const act = e.target.dataset.act; menu.classList.remove("open");
        if (act === "edit") openDialog(x);
        if (act === "newest") extraNewest(x);
        if (act === "remove") removeExtra(x);
      };
      box.appendChild(g);
    }
    $("addSrc").disabled = !(file && table.headers.length);
    filterColumns();
  }
  addEventListener("click", () => document.querySelectorAll("#extraGroups .menu.open").forEach(m => m.classList.remove("open")));

  function removeExtra(x) {
    // later tables matching on this one's columns lose their match column
    extras = extras.filter(e => e !== x);
    saveExtras(); rebuild();
    toast(t("Removed the columns from {name}", { name: x.name }));
  }

  async function loadExtraFile(x, f, handle) {
    const sheetsX = await readFile(f, handle);
    x.name = f.name; x.handle = handle || null; x.sheets = sheetsX; x.lastModified = f.lastModified;
    if (!sheetsX.some(sh => sh.sheet === x.sheet)) x.sheet = sheetsX[0].sheet;
    x.raw = C.trimRows(sheetsX.find(sh => sh.sheet === x.sheet).data);
    if (!(x.hdr >= 1 && x.hdr <= Math.min(x.raw.length, C.HEADER_SCAN))) x.hdr = C.guessHeaderRow(x.raw) + 1;
    x.table = C.makeTable(x.raw, x.hdr - 1);
    x.tag = shortTag(f.name, x);
    x.pending = false;
  }

  async function extraNewest(x) {
    try {
      const best = await findNewest(x.name, true);
      if (!best) return;
      if (best.f.name === x.name && best.f.lastModified === x.lastModified) return toast(t("Already the newest: {name}", { name: best.f.name }));
      await loadExtraFile(x, best.f, best.h);
      x.known = x.known || [];
      saveExtras(best.h ? x : null); rebuild();
      toast(t("Using the newest: {name}", { name: best.f.name }));
    } catch (e) { if (e.name !== "AbortError") toast(String(e.message || e), 4000); }
  }

  /** A remembered table the browser couldn't read without a click: ask now. */
  async function reconnectExtra(x) {
    if (!x) return;
    try {
      let h = await idb.get(`xh:${extrasFor}:${x.slot}`);
      if (h && !(await withPermission(h))) h = null;
      let best = null;
      try { best = await findNewest(x.name, false); } catch (e) { best = null; }
      if (best) { await loadExtraFile(x, best.f, best.h); h = best.h; }
      else if (h) await loadExtraFile(x, await h.getFile(), h);
      else return openDialog(x);   // no handle (dropped file / other browser): choose it again
      saveExtras(h ? x : null); rebuild();
      toast(t("Loaded {name}", { name: x.name }));
    } catch (e) { toast(t("Can't load {name}: {err}", { name: x.name, err: e.message || e }), 4000); openDialog(x); }
  }

  function serial(x) {
    const from = x.from.src === "main" ? { src: "main", col: x.from.col } : { src: extras.findIndex(e => e.id === x.from.src), col: x.from.col };
    return { name: x.name, sheet: x.sheet, hdr: x.hdr, from, to: x.to, mode: x.mode, order: x.order, checked: x.checked,
      known: x.table ? x.table.headers : x.known, color: x.color };
  }
  /** Remembers the added tables for this kind of main file; `withHandle`: also store that table's file handle. */
  async function saveExtras(withHandle) {
    const key = extraKey(); if (!key) return;
    extras.forEach((x, i) => (x.slot = i));
    state.extras = state.extras || {};
    state.extras[key] = extras.map(serial);
    save();
    for (const x of extras) if (x.handle && (!withHandle || withHandle === x)) await idb.set(`xh:${key}:${x.slot}`, x.handle);
  }

  /** On opening a main file kind: bring back its added tables, newest snapshots when the folder is allowed. */
  async function restoreExtras() {
    const key = extraKey();
    extrasFor = key;
    extras = [];
    const saved = ((state.extras || {})[key]) || [];
    if (!saved.length) { rebuild(); return; }
    saved.forEach((sx, i) => {
      extras.push({ id: nextId++, slot: i, color: sx.color ?? i % 6, name: sx.name, tag: null, sheet: sx.sheet, hdr: sx.hdr,
        from: sx.from, to: sx.to, mode: sx.mode || "first", order: sx.order || [], checked: sx.checked || [], known: sx.known, pending: true });
    });
    extras.forEach(x => (x.tag = shortTag(x.name, x)));
    extras.forEach(x => { if (x.from.src !== "main") x.from = { src: (extras[x.from.src] || {}).id, col: x.from.col }; });
    rebuild();
    for (const x of extras) {
      if (extrasFor !== key) return;
      try {
        let best = null;
        try { best = await findNewest(x.name, false); } catch (e) { best = null; }
        if (best) { await loadExtraFile(x, best.f, best.h); continue; }
        const h = await idb.get(`xh:${key}:${x.slot}`);
        if (h && (await h.queryPermission({ mode: "read" })) === "granted") await loadExtraFile(x, await h.getFile(), h);
      } catch (e) { /* stays pending */ }
    }
    if (extrasFor === key) rebuild();
  }

  // ---------- the add / change dialog ----------
  let dlg = null;   // {x (when changing), name, handle, sheets, sheet, raw, table, lastModified}
  $("addSrc").onclick = () => openDialog(null);

  function openDialog(x) {
    if (!file || !table.headers.length) return toast(t("Open the main file first"));
    dlg = { x, name: null };
    $("xTitle").textContent = x ? t("Columns from {name}", { name: x.name }) : t("Add columns from another table");
    $("xOk").textContent = x ? t("Save") : t("Add columns");
    $("xDialog").classList.remove("hidden");
    if (x && !x.pending && x.table) {
      Object.assign(dlg, { name: x.name, handle: x.handle, sheets: x.sheets, sheet: x.sheet, raw: x.raw, hdr: x.hdr, lastModified: x.lastModified });
      dialogTable(x.from, x.to, x.mode, x.checked);
    } else {
      $("xFileName").innerHTML = `<span class="nm muted">${esc(x ? t("Choose {name} (or a newer snapshot) again", { name: x.name }) : t("No table chosen — open or drop an Excel / CSV file"))}</span>`;
      ["xStep2", "xStep3"].forEach(id => $(id).classList.add("off"));
      $("xSheetRow").classList.add("hidden");
      $("xNewest").disabled = !x;
      $("xOk").disabled = true;
      $("xCols").innerHTML = ""; $("xPreview").textContent = "";
    }
  }
  function closeDialog() { $("xDialog").classList.add("hidden"); dlg = null; }
  $("xCancel").onclick = closeDialog;
  $("xDialog").addEventListener("mousedown", e => { if (e.target === $("xDialog")) closeDialog(); });
  addEventListener("keydown", e => { if (e.key === "Escape" && dlg) closeDialog(); });

  async function dialogFile(f, handle) {
    try {
      const sheetsX = await readFile(f, handle);
      const prev = dlg.x && dlg.x.sheet;
      const sheet = sheetsX.some(s => s.sheet === prev) ? prev : sheetsX[0].sheet;
      Object.assign(dlg, { name: f.name, handle: handle || null, sheets: sheetsX, sheet, lastModified: f.lastModified });
      dlg.raw = C.trimRows(sheetsX.find(s => s.sheet === sheet).data);
      dlg.hdr = dlg.x && dlg.x.hdr <= Math.min(dlg.raw.length, C.HEADER_SCAN) ? dlg.x.hdr : C.guessHeaderRow(dlg.raw) + 1;
      if (handle) rememberRecent(handle);
      const x = dlg.x;
      dialogTable(x ? x.from : null, x ? x.to : null, x ? x.mode : "first", x ? x.checked : []);
    } catch (e) { toast(t("Can't read {name}: {err}", { name: f.name, err: e.message || e }), 5000); }
  }

  /** Fill steps 2 and 3 from the dialog's table; keeps the given choices where they fit. */
  function dialogTable(from, to, mode, checked) {
    const t = C.makeTable(dlg.raw, dlg.hdr - 1);
    dlg.table = t;
    const sz = dlg.raw.length;
    $("xFileName").innerHTML = `<span class="nm"></span><span class="meta"></span>`;
    $("xFileName").querySelector(".nm").textContent = dlg.name;
    $("xFileName").querySelector(".meta").textContent = tr("· {n} rows", { n: fmtNum(t.rows.length) });
    $("xSheetRow").classList.remove("hidden");
    $("xSheet").innerHTML = ""; dlg.sheets.forEach(s => $("xSheet").add(new Option(s.sheet, s.sheet)));
    $("xSheet").value = dlg.sheet; $("xSheet").disabled = dlg.sheets.length < 2;
    $("xHdr").value = dlg.hdr;
    $("xNewest").disabled = false;
    ["xStep2", "xStep3"].forEach(id => $(id).classList.remove("off"));
    // step 2: result column (main columns, then columns of earlier tables) = this table's column
    const fromSel = $("xFrom"); fromSel.innerHTML = "";
    const before = dlg.x ? extras.slice(0, extras.indexOf(dlg.x)) : extras;
    const options = [];
    const og1 = document.createElement("optgroup"); og1.label = tr("Main · {name}", { name: file.name });
    for (const h of table.headers) { const v = JSON.stringify({ src: "main", col: h }); og1.appendChild(new Option(h, v)); options.push(v); }
    fromSel.appendChild(og1);
    for (const e of before) {
      if (e.pending || !e.table) continue;
      const og = document.createElement("optgroup"); og.label = e.name;
      for (const h of e.checked.filter(n => e.table.headers.includes(n))) { const v = JSON.stringify({ src: e.id, col: h }); og.appendChild(new Option(`${h} · ${e.tag}`, v)); options.push(v); }
      fromSel.appendChild(og);
    }
    const fromV = from && options.includes(JSON.stringify(from)) ? JSON.stringify(from) : JSON.stringify({ src: "main", col: table.headers[keyCol] });
    fromSel.value = fromV;
    const toSel = $("xTo"); toSel.innerHTML = "";
    t.headers.forEach(h => toSel.add(new Option(h, h)));
    const fromCol = JSON.parse(fromV).col;
    toSel.value = t.headers.includes(to) ? to : t.headers.includes(fromCol) ? fromCol : t.headers[C.guessKeyColumn(t.headers)];
    document.querySelectorAll('input[name="xMode"]').forEach(r => (r.checked = r.value === (mode || "first")));
    dialogColumns(checked || []);
    dialogPreview();
  }

  function dialogColumns(checked) {
    const t = dlg.table, to = $("xTo").value, box = $("xCols");
    const keep = new Set(checked.length ? checked : [...box.querySelectorAll("input:checked")].map(i => i.value));
    box.innerHTML = "";
    for (const h of t.headers) {
      if (h === to) continue;
      const l = document.createElement("label");
      l.innerHTML = `<input type="checkbox"><span></span>`;
      l.querySelector("input").value = h; l.querySelector("input").checked = keep.has(h);
      l.querySelector("span").textContent = h; l.title = h;
      box.appendChild(l);
    }
    $("xColSearch").value = "";
    dialogCount();
  }
  function dialogCount() {
    const n = $("xCols").querySelectorAll("input:checked").length;
    $("xOk").disabled = !dlg || !dlg.table || (!n && !dlg.x);
    if (!dlg.x) $("xOk").textContent = n ? (n > 1 ? t("Add {n} columns", { n }) : t("Add 1 column")) : t("Add columns");
  }
  function dialogPreview() {
    if (!dlg || !dlg.table || !result) return;
    const from = JSON.parse($("xFrom").value);
    const to = dlg.table.headers.indexOf($("xTo").value);
    const values = result.rows.map((r, i) => sourceValue(from, i));
    const hits = C.matchRows(values, dlg.table, to);
    let asked = 0, matched = 0, multi = 0;
    const keysSeen = new Set();
    values.forEach((v, i) => { const k = C.normKey(v); if (!k || keysSeen.has(k)) return; keysSeen.add(k); asked++; if (hits[i].length) matched++; if (hits[i].length > 1) multi++; });
    $("xPreview").innerHTML = asked
      ? `${t("Preview: <b>{m} of {a}</b> values found", { m: matched, a: asked })}${asked - matched ? esc(t(" · {n} not found", { n: asked - matched })) : ""}${multi ? esc(t(" · {n} with several rows", { n: multi })) : ""}`
      : esc(t("Preview: paste keys first to see how many match"));
  }
  $("xFrom").onchange = dialogPreview;
  $("xTo").onchange = () => { dialogColumns([]); dialogPreview(); };
  $("xCols").addEventListener("change", dialogCount);
  $("xColSearch").oninput = () => { const q = $("xColSearch").value.trim().toLowerCase(); $("xCols").querySelectorAll("label").forEach(l => l.classList.toggle("hidden", !!q && !l.title.toLowerCase().includes(q))); };
  $("xSheet").onchange = () => { dlg.sheet = $("xSheet").value; dlg.raw = C.trimRows(dlg.sheets.find(s => s.sheet === dlg.sheet).data); dlg.hdr = C.guessHeaderRow(dlg.raw) + 1; dialogTable(null, null, null, []); };
  $("xHdr").onchange = () => { dlg.hdr = Number($("xHdr").value) || 1; dialogTable(null, null, null, []); };
  $("xOpen").onclick = async () => {
    if (window.showOpenFilePicker) {
      try { const [h] = await showOpenFilePicker({ types: [{ description: "Excel / CSV", accept: { "application/octet-stream": [".xlsx", ".xlsm", ".csv"] } }] }); await dialogFile(await h.getFile(), h); }
      catch (e) { if (e.name !== "AbortError") toast(String(e.message || e)); }
    } else $("xFileInput").click();
  };
  $("xFileInput").onchange = e => { const f = e.target.files[0]; if (f) dialogFile(f); e.target.value = ""; };
  $("xNewest").onclick = async () => {
    const name = dlg.name || (dlg.x && dlg.x.name); if (!name) return;
    try { const best = await findNewest(name, true); if (best) await dialogFile(best.f, best.h); } catch (e) { if (e.name !== "AbortError") toast(String(e.message || e)); }
  };
  $("xRecentBtn").onclick = async e => {
    e.stopPropagation();
    const m = $("xRecentMenu");
    if (m.classList.contains("open")) return m.classList.remove("open");
    const list = (await idb.get("recent")) || [];
    m.innerHTML = list.length ? "" : `<div class="muted" style="padding:8px 10px">${t("No recent files yet")}</div>`;
    for (const h of list) {
      const b = document.createElement("button"); b.textContent = h.name;
      b.onclick = async () => { m.classList.remove("open"); try { if (await withPermission(h)) await dialogFile(await h.getFile(), h); } catch (x) { toast(t("Can't open {name}", { name: h.name })); } };
      m.appendChild(b);
    }
    m.classList.add("open");
  };
  $("xDialog").addEventListener("click", e => { if (!e.target.closest(".recent")) $("xRecentMenu").classList.remove("open"); });
  // dropping a file while the dialog is open goes to the dialog
  addEventListener("drop", e => {
    if (!dlg || !e.dataTransfer.files.length) return;
    e.stopImmediatePropagation(); e.preventDefault();
    dragDepth = 0; document.body.classList.remove("dragover");
    const f = e.dataTransfer.files[0];
    const item = e.dataTransfer.items && e.dataTransfer.items[0];
    Promise.resolve(item && item.getAsFileSystemHandle ? item.getAsFileSystemHandle().catch(() => null) : null)
      .then(h => dialogFile(f, h && h.kind === "file" ? h : null));
  }, true);

  $("xOk").onclick = async () => {
    if (!dlg || !dlg.table) return;
    const checked = [...$("xCols").querySelectorAll("input:checked")].map(i => i.value);
    const from = JSON.parse($("xFrom").value);
    const mode = document.querySelector('input[name="xMode"]:checked').value;
    let x = dlg.x;
    if (!x) {
      const used = new Set(extras.map(e => e.color));
      let color = 0; while (used.has(color) && color < 5) color++;
      x = { id: nextId++, color, order: [], known: null };
      extras.push(x);
    }
    Object.assign(x, { name: dlg.name, tag: shortTag(dlg.name, x), handle: dlg.handle, sheets: dlg.sheets, sheet: dlg.sheet, raw: dlg.raw,
      hdr: dlg.hdr, table: dlg.table, lastModified: dlg.lastModified, from, to: $("xTo").value, mode, checked, pending: false });
    const order = checked.concat(dlg.table.headers.filter(h => !checked.includes(h) && h !== x.to));
    x.order = x.order.length ? x.order.filter(n => order.includes(n)).concat(order.filter(n => !x.order.includes(n))) : order;
    x.known = dlg.table.headers;
    closeDialog();
    extrasFor = extraKey();
    await saveExtras(x);
    rebuild();
    toast(checked.length === 1 ? t("1 column from {name}", { name: x.name }) : t("{n} columns from {name}", { n: checked.length, name: x.name }));
  };

  window.ExApp = { openFile, get grid() { return grid; }, get result() { return result; }, visible, state: () => state, get extras() { return extras; } };
})();
