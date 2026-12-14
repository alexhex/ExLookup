/* ExLookup texts. The page is written in English; the Chinese build sets
 * window.EX_LANG = "zh" and every text found here is shown in Chinese.
 * t("Copied {n} rows", {n: 5}) fills {placeholders}. A text missing here stays English. */
(function (root) {
  "use strict";
  const ZH = {
    // ---- page (static)
    "ExLookup": "ExLookup",
    "batch lookup for Excel & CSV · your data stays on this computer": "Excel 与 CSV 批量查询 · 数据只在你的电脑上处理",
    "Dark / light": "深色 / 浅色",
    "Source file": "源文件",
    "No file — open one or drop it on the window": "尚未打开文件——点「打开」或把文件拖进窗口",
    "Open…": "打开…",
    "Recent files": "最近打开",
    "Newest": "最新",
    "Open the newest snapshot of this file (same name apart from the 29-Nov-2026 date) in its folder": "在文件夹中打开这个文件的最新快照（除 29-Nov-2026 这类日期外同名）",
    "Sheet": "工作表",
    "Header row": "表头行",
    "Key column": "查找列",
    "Keys": "查找值",
    "* = any characters, ? = one character\ne.g. AB-1200* or *-KIT": "* = 任意多个字符，? = 一个字符\n例如 AB-1200* 或 *-KIT",
    "Paste keys\none per line, or\nseparated by commas,\nspaces or tabs\n\nWildcards:\nAB-1200*\n*-KIT\nAB-120?": "粘贴查找值\n每行一个，或用\n逗号、空格、Tab 分隔\n\n通配符：\nAB-1200*\n*-KIT\nAB-120?",
    "Clear": "清空",
    "Columns": "列",
    "Search columns…": "搜索列…",
    "Main": "主表",
    "Tick columns to show · drag to reorder": "勾选要显示的列 · 拖动调整顺序",
    "Look up more columns in another Excel / CSV table": "从另一个 Excel / CSV 表格查找更多列",
    "＋ Add columns from another table…": "＋ 从其他表格添加列…",
    "Only ticked": "只看已勾选",
    "Untick all": "全部取消",
    "Result": "结果",
    "Undo sorting: back to the order of the keys": "取消排序：恢复为查找值的顺序",
    "Input order": "输入顺序",
    "Open an Excel or CSV file, then paste keys on the left.": "打开一个 Excel 或 CSV 文件，然后在左侧粘贴查找值。",
    "Cells for Excel, a table for Outlook / Teams (respects sorting and filters)": "粘贴到 Excel 为单元格，到 Outlook / Teams 为表格（按当前排序和筛选）",
    "Copy": "复制",
    "Copy as Markdown": "复制为 Markdown",
    "Copy not-found keys": "复制未找到的查找值",
    "Export xlsx": "导出 xlsx",
    "Drop the Excel / CSV file": "把 Excel / CSV 文件拖到这里",
    // dialog
    "Add columns from another table": "从其他表格添加列",
    "Table": "表格",
    "No table chosen": "尚未选择表格",
    "Newest snapshot of this table": "这个表格的最新快照",
    "Match rows": "匹配行",
    "Result column": "结果中的列",
    "this table's": "本表的列",
    "Several rows:": "多行匹配时：",
    "use the first, mark it": "取第一行并标记",
    "join the values with “; ”": "用“; ”合并所有值",
    "Columns to add": "要添加的列",
    "Cancel": "取消",
    "Add columns": "添加列",
    "Save": "保存",
    "English": "English",
    "中文": "中文",

    // ---- messages (dynamic)
    "Can't read {name}: {err}": "无法读取 {name}：{err}",
    "· {kb} KB · saved {date} {time}": "· {kb} KB · 保存于 {date} {time}",
    "Main · {name}": "主表 · {name}",
    "Drop an .xlsx, .xlsm or .csv file": "请拖入 .xlsx、.xlsm 或 .csv 文件",
    "No recent files yet": "还没有最近打开的文件",
    " (needs Edge or Chrome)": "（需要 Edge 或 Chrome）",
    "Can't open {name}: it may have been moved or deleted": "无法打开 {name}：文件可能已被移动或删除",
    "Can't open {name}": "无法打开 {name}",
    "Newest needs Edge or Chrome": "「最新」功能需要 Edge 或 Chrome",
    "Choose the folder that holds the snapshots (asked once per file type)": "请选择存放快照的文件夹（每类文件只问一次）",
    "No snapshot of “{key}” in that folder — try Newest again to pick another": "该文件夹里没有“{key}”的快照——再点一次「最新」可另选文件夹",
    "Open a file first — Newest looks for later snapshots of it": "请先打开一个文件——「最新」会查找它更新的快照",
    "Already the newest: {name}": "已经是最新：{name}",
    "Opened the newest: {name}": "已打开最新：{name}",
    "{name}: {rows} rows, {cols} columns": "{name}：{rows} 行，{cols} 列",
    " · ticked before but not here: {list}": " · 之前勾选、但此文件中没有的列：{list}",
    "new": "新",
    "New in this snapshot": "此快照中新增的列",
    " · always first": " · 固定在第一列",
    "Not found in the source file": "源文件中未找到",
    "This key brought several rows": "这个查找值对应多行",
    "Matched by": "匹配自",
    "The pasted key (or * ? pattern) that brought this row": "带出这一行的查找值（或 * ? 模式）",
    "Paste keys on the left.": "请在左侧粘贴查找值。",
    "{n} keys": "{n} 个查找值",
    "✓ {n} found": "✓ 找到 {n}",
    "✕ {n} not found": "✕ 未找到 {n}",
    "{n} with several rows": "{n} 个有多行",
    "Click to load it again": "点击重新加载",
    "■ {tag}: not loaded — reconnect": "■ {tag}：未加载——点击重新连接",
    "■ {tag}: {m}/{a} rows matched": "■ {tag}：匹配 {m}/{a} 行",
    " · {n} joined": " · {n} 行已合并",
    " · {n} several": " · {n} 行多匹配",
    " · match column missing": " · 匹配列缺失",
    "{shown} rows": "{shown} 行",
    "{shown} of {total} rows": "{shown} / {total} 行",
    "Copied {rows} rows × {cols} columns — paste into Excel, Outlook or Teams": "已复制 {rows} 行 × {cols} 列——可粘贴到 Excel、Outlook 或 Teams",
    "Copy failed — your browser blocked the clipboard": "复制失败——浏览器阻止了剪贴板",
    "Copied as Markdown: {n} rows": "已复制为 Markdown：{n} 行",
    "Copied {n} not-found keys": "已复制 {n} 个未找到的查找值",
    "Saved {name} to your Downloads": "已将 {name} 保存到「下载」文件夹",
    "Export failed: {err}": "导出失败：{err}",
    "{col} — from {name}": "{col}——来自 {name}",
    "Several rows: values joined": "多行：值已合并",
    "Several rows in this table: the first one is used": "此表中有多行：使用第一行",
    "Change table, Newest, matching, remove": "更换表格、最新、匹配方式、移除",
    "Change table or matching…": "更换表格或匹配方式…",
    "Newest snapshot": "最新快照",
    "Remove these columns": "移除这些列",
    "match": "匹配",
    " · values joined": " · 值合并",
    "· column missing": "· 列缺失",
    "Load it again": "重新加载",
    "The browser needs a click to read the file again": "浏览器需要你点一下才能再次读取文件",
    "Removed the columns from {name}": "已移除来自 {name} 的列",
    "Using the newest: {name}": "已使用最新：{name}",
    "Loaded {name}": "已加载 {name}",
    "Can't load {name}: {err}": "无法加载 {name}：{err}",
    "Open the main file first": "请先打开主表文件",
    "Columns from {name}": "来自 {name} 的列",
    "Choose {name} (or a newer snapshot) again": "请重新选择 {name}（或更新的快照）",
    "No table chosen — open or drop an Excel / CSV file": "尚未选择表格——请打开或拖入 Excel / CSV 文件",
    "· {n} rows": "· {n} 行",
    "Add 1 column": "添加 1 列",
    "Add {n} columns": "添加 {n} 列",
    "Preview: <b>{m} of {a}</b> values found": "预览：找到 <b>{m} / {a}</b> 个值",
    " · {n} not found": " · {n} 个未找到",
    " · {n} with several rows": " · {n} 个有多行",
    "Preview: paste keys first to see how many match": "预览：先粘贴查找值，才能看到匹配数量",
    "1 column from {name}": "已添加来自 {name} 的 1 列",
    "{n} columns from {name}": "已添加来自 {name} 的 {n} 列",
    "Excel / CSV": "Excel / CSV",
  };

  const lang = root.EX_LANG === "zh" ? "zh" : "en";
  function t(text, vars) {
    let s = (lang === "zh" && Object.prototype.hasOwnProperty.call(ZH, text)) ? ZH[text] : text;
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
    return s;
  }

  /** Translates the page's own static texts, titles and placeholders. */
  function translatePage(doc) {
    if (lang === "en") return;
    doc.documentElement.lang = "zh-CN";
    doc.body.classList.add("lang-zh");
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const n of nodes) {
      const p = n.parentNode;
      if (!p || ["SCRIPT", "STYLE", "TEXTAREA"].includes(p.nodeName)) continue;
      const raw = n.nodeValue, key = raw.trim();
      if (key && Object.prototype.hasOwnProperty.call(ZH, key)) n.nodeValue = raw.replace(key, ZH[key]);
    }
    for (const el of doc.querySelectorAll("[title], [placeholder]")) {
      for (const a of ["title", "placeholder"]) {
        const v = el.getAttribute(a);
        if (v && Object.prototype.hasOwnProperty.call(ZH, v)) el.setAttribute(a, ZH[v]);
      }
    }
  }

  const api = { lang, t, translatePage, ZH };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.ExI18n = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
