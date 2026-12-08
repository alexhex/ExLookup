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
    for r in [[104869055, "Housing", "FR01", 1.5], [104869055, "Housing", "US02", 2],
              ["SI-01578", "Housing 3.3in", "FR01", 3], ["SI-01578-E", "OBSOLETE", "FR01", 4],
              ["000123", "Padded", "FR01", ""]]:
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
    pg.fill("#keys", "104869055\nsi-01578\nNOPE")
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

    pg.fill("#keys", "SI-01578*\n*123")
    pg.wait_for_timeout(600)
    v = vis()
    check(v["headers"][:2] == ["material_number", "Matched by"], "wildcards add the Matched by column")
    check([r["v"][0] for r in v["rows"]] == ["SI-01578", "SI-01578-E", "000123"], "wildcard matches")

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

    pg.reload()
    pg.set_input_files("#fileInput", f2)   # next snapshot: same layout, new column marked
    pg.wait_for_timeout(700)
    check(vis()["headers"][2:] == ["Price", "Desc"], "layout remembered across dated snapshots")
    check(pg.locator("#cols li[data-name='MRP'] .badge").count() == 1, "new column marked")
    check(not errors, f"no page errors {errors}")
    b.close()

print(f"\n{len(fails)} failed" if fails else "\nall passed")
sys.exit(1 if fails else 0)
