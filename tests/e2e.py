"""Browser test of dist/ExLookup.html, opened as a local file like users do.

    pip install playwright openpyxl && playwright install chromium
    python tests/e2e.py            # or: CHROME=/path/to/chrome python tests/e2e.py
"""
import json
import os
import sys
import tempfile
from pathlib import Path

from openpyxl import Workbook, load_workbook
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PAGE = (ROOT / "dist" / "ExLookup.html").as_uri()
tmp = Path(tempfile.mkdtemp())


def sample(name, extra=False):
    wb = Workbook()
    ws = wb.active
    ws.title = "Data"
    ws.append(["ZMAT export"])
    ws.append([])
    ws.append(["material_number", "Desc", "Plant", "Price"] + (["MRP"] if extra else []))
    for r in [[400100, "Item A", "P1", 1.5], [400100, "Item A", "P2", 2],
              ["AB-1200", "Item B", "P1", 3], ["AB-1200-B", "OBSOLETE", "P1", 4],
              ["000123", "Padded", "P1", ""]]:
        ws.append(r + (["M01"] if extra else []))
    wb.save(tmp / name)
    return str(tmp / name)


f1 = sample("MARC_15-Nov-2026.xlsx")
f2 = sample("MARC_29-Nov-2026.xlsx", extra=True)
fails = []


def check(cond, what):
    print(("ok   " if cond else "FAIL ") + what)
    if not cond:
        fails.append(what)


with sync_playwright() as p:
    kw = {"executable_path": os.environ["CHROME"]} if os.environ.get("CHROME") else {}
    b = p.chromium.launch(args=["--no-sandbox"], **kw)
    ctx = b.new_context(viewport={"width": 1400, "height": 800}, accept_downloads=True)
    ctx.grant_permissions(["clipboard-read", "clipboard-write"])
    pg = ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    vis = lambda: json.loads(pg.evaluate("JSON.stringify(ExApp.visible())"))

    pg.goto(PAGE)
    pg.set_input_files("#fileInput", f1)
    pg.wait_for_timeout(700)
    check(pg.input_value("#hdr") == "3", "header row guessed past title rows")
    for n in ["Desc", "Price"]:
        pg.locator(f"#cols li[data-name='{n}'] input").check()
    pg.fill("#keys", "400100\nab-1200\nNOPE")
    pg.wait_for_timeout(600)
    v = vis()
    check(v["headers"] == ["material_number", "Desc", "Price"], "ticked columns shown, key first")
    check([r["g"] for r in v["rows"]] == ["multi1", "multi1", "", "missing"], "several-rows and not-found marks")

    pg.click("#copyBtn")
    pg.wait_for_timeout(200)
    check(pg.evaluate("navigator.clipboard.readText()").startswith("material_number\tDesc\tPrice\r\n"), "copy puts TSV on the clipboard")

    pg.evaluate("ExApp.grid.applyColumnState({state:[{colId:'Price',sort:'desc'}],defaultState:{sort:null}})")
    pg.wait_for_timeout(200)
    check([r["v"][2] for r in vis()["rows"]] == [3, 2, 1.5, ""], "sort desc, blanks last")

    pg.evaluate("ExApp.grid.moveColumns(['Price'], 1)")
    pg.wait_for_timeout(300)
    order = pg.evaluate("[...document.querySelectorAll('#cols li')].filter(l=>l.querySelector('input').checked).map(l=>l.dataset.name)")
    check(order == ["Price", "Desc"], "dragging a result header reorders the column list")
    pg.click("#inputOrder")

    pg.fill("#keys", "AB-1200*\n*123")
    pg.wait_for_timeout(600)
    v = vis()
    check(v["headers"][:2] == ["material_number", "Matched by"], "wildcards add the Matched by column")
    check([r["v"][0] for r in v["rows"]] == ["AB-1200", "AB-1200-B", "000123"], "wildcard matches")

    with pg.expect_download() as dl:
        pg.click("#exportBtn")
    out = tmp / "out.xlsx"
    dl.value.save_as(out)
    ws = load_workbook(out).active
    check(ws["A1"].value == "material_number" and ws.max_row == 4, "xlsx export")
    # Excel (unlike openpyxl) rejects a sheet whose elements are out of schema order
    import re, zipfile
    sheet = zipfile.ZipFile(out).read("xl/worksheets/sheet1.xml").decode()
    ORDER = ["sheetPr", "dimension", "sheetViews", "sheetFormatPr", "cols", "sheetData", "autoFilter", "mergeCells"]
    seen = [t for t in re.findall(r"<(\w+)[ >/]", sheet) if t in ORDER]
    check(seen == sorted(seen, key=ORDER.index), f"xlsx sheet elements in Excel's order {seen}")
    check(not re.search(r"<v>(NaN|-?Infinity|undefined|null)</v>", sheet), "no NaN/Infinity values in xlsx")

    # columns from other tables: MM60-like by material, then a price table chained on its column
    pg.fill("#keys", "400100\nab-1200\nNOPE")
    pg.wait_for_timeout(400)
    ref1 = tmp / "REF_PROC_01-Dec-2026.xlsx"
    wb = Workbook(); ws = wb.active
    ws.append(["Material", "Procurement type", "Group"])
    for r in [["400100", "E", "G1"], ["AB-1200", "F", "G2"], ["AB-1200", "F", "G3"]]:
        ws.append(r)
    wb.save(ref1)
    ref2 = tmp / "REF_GROUP_01-Dec-2026.csv"
    ref2.write_text("Group;Owner\nG1;Anna\nG2;Marc\n", encoding="utf-8")

    def add(path, ticks, frm=None, to=None):
        pg.click("#addSrc")
        pg.set_input_files("#xFileInput", str(path))
        pg.wait_for_timeout(500)
        if frm:
            pg.select_option("#xFrom", label=frm)
        if to:
            pg.select_option("#xTo", to)
        for t in ticks:
            pg.locator(f"#xCols input[value='{t}']").check()
        pg.click("#xOk")
        pg.wait_for_timeout(500)

    add(ref1, ["Procurement type", "Group"])
    add(ref2, ["Owner"], frm="Group · REF", to="Group")
    v = vis()
    check(v["headers"][-3:] == ["Procurement type", "Group", "Owner"], "columns added from two tables")
    by_key = {str(r["v"][0]): r for r in v["rows"]}
    check(by_key["400100"]["v"][-3:] == ["E", "G1", "Anna"], "chained match through an added column")
    check(by_key["AB-1200"]["cf"][-3:] == ["several", "several", None], "several matches marked for copy/export")
    check(by_key["NOPE"]["v"][-3:] == ["", "", ""], "not-found keys get no added values")
    chips = pg.inner_text("#chips")
    check("REF: 3/3 rows matched · 1 several" in chips and "REF_GROUP: 3/3 rows matched" in chips, "per-table match counts and distinct tags")
    pg.reload()
    pg.set_input_files("#fileInput", f1)
    pg.wait_for_timeout(700)
    check(pg.evaluate("ExApp.extras.map(x => x.pending)") == [True, True], "added tables remembered (waiting to be loaded again)")

    pg.reload()
    pg.set_input_files("#fileInput", f2)   # next snapshot: same layout, new column marked
    pg.wait_for_timeout(700)
    check(vis()["headers"][1:] == ["Price", "Desc"], "layout remembered across dated snapshots")
    check(pg.locator("#cols li[data-name='MRP'] .badge").count() == 1, "new column marked")
    # Chinese build: same app, Chinese texts, links to each other
    pg.goto((ROOT / "dist" / "ExLookup.zh.html").as_uri())
    pg.wait_for_timeout(300)
    check(pg.inner_text("#copyBtn").strip() == "复制" and pg.get_attribute("#keys", "placeholder").startswith("粘贴查找值"),
          "Chinese build shows Chinese texts")
    check(pg.get_attribute("#langLink", "href") == "ExLookup.html", "Chinese build links to the English one")
    pg.set_input_files("#fileInput", f1)
    pg.wait_for_timeout(600)
    pg.fill("#keys", "400100\nNOPE")
    pg.wait_for_timeout(400)
    check("✓ 找到 1" in pg.inner_text("#chips") and "未找到 1" in pg.inner_text("#chips"), "Chinese build works")
    check(not errors, f"no page errors {errors}")
    b.close()

print(f"\n{len(fails)} failed" if fails else "\nall passed")
sys.exit(1 if fails else 0)
