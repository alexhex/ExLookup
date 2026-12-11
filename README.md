# ExLookup

**Batch lookup for Excel & CSV, in one HTML file.** Paste a list of keys, open a spreadsheet, tick the columns you want — get every matching row, sortable and filterable, ready to paste back into Excel, Outlook or Teams.

Built for the everyday "VLOOKUP a list against yesterday's export" job, without pivot tables.

**Your data stays on your computer.** ExLookup is a single offline web page: the file is read by your own browser, nothing is uploaded, no server or install is needed.

## Use

1. Open `ExLookup.html` in Edge or Chrome (double-click it, or open the shared link).
2. **Open…** (or drop) an `.xlsx`, `.xlsm` or `.csv` file. The sheet, header row and key column are guessed; change them if needed.
3. Paste keys on the left — one per line, or separated by commas, spaces or tabs.
4. Tick the columns to show; drag them in the list, or drag the result headers, to reorder.

| | |
|---|---|
| **Matching** | Exact, case-insensitive. Leading zeros count (`0123` ≠ `123`). |
| **Wildcards** | `*` any characters, `?` one character: `SI-01578*`, `*-DHET`, `SI-0157?`. A *Matched by* column then shows which key brought each row; a row is shown once. |
| **Add columns** | *＋ Add columns from another table* looks up more columns in other files, as many tables as you like (e.g. Procurement type from MM60, vendor from EINA, then price from EINE matched on EINA's info record). Match on any column of the main file or of a table added before; when a value has several rows, use the first (marked yellow) or join them with “; ”. Each table has its own colour; *no match* is shown in grey. The tables are remembered for the next time you open the same kind of file — the newest snapshots when their folder is allowed, otherwise *Load it again* asks for one click. |
| **Colours** | Pink = key not found. Cyan = a key with several rows (two tints alternate between neighbouring keys). |
| **Sort & filter** | Click a header to sort (blanks always last), use its filter icon to filter. **Input order** undoes sorting. |
| **Copy** | Copies what you see (sorted, filtered, column order): cells in Excel — codes such as `0451` stay text — and a formatted table in Outlook / Teams. The arrow menu has *Copy as Markdown* and *Copy not-found keys*. |
| **Export xlsx** | Same content as Copy, with colours, frozen header; saved to Downloads. |
| **Remembered** | Ticked columns, their order, header row and key column are remembered per file name **without its date** (`MARC_status_29-Nov-2026.xlsx` → `marc_status`), so the next snapshot opens the same way. New columns are marked *new*. Settings live in this browser only. |
| **Newest** | Opens the latest snapshot of the current file (same name apart from the `DD-Mon-YYYY` date) in a folder you pick once. Edge / Chrome only. |
| **Recent** | The clock button reopens recently opened files (Edge / Chrome; the browser asks to allow access). |

Shortcuts: `Ctrl+O` open, `Ctrl+Shift+C` copy. Light/dark mode top right.

## Sharing it with a team

ExLookup is one file (`dist/ExLookup.html`, ~2 MB). Ways to hand it out:

- **Synced SharePoint / OneDrive folder** — put the file in a shared library; colleagues *Sync* it and open it from File Explorer. Replacing the file updates everyone. (Opening an `.html` directly in the SharePoint web view won't run it — SharePoint downloads it instead.)
- **Internal web server** — copy the file to any static web server (IIS, nginx, …) and share the URL; HTTPS recommended. The server only delivers the page; data is still processed in each user's browser.

The version is shown top right.

## Develop

```
npm ci              # fetch the three libraries into node_modules/
python build.py     # -> dist/ExLookup.html (libraries inlined)
npm test            # core logic (Node)
python tests/e2e.py # browser test of the built file (needs playwright + openpyxl)
```

- `src/core.js` — reading CSV, header/key guessing, matching, output formats (no DOM, tested in Node)
- `src/app.js` — the page: files, columns, grid, clipboard, memory
- `src/app.html` — layout and styles; `build.py` inlines the libraries and scripts

Bump `version` in `package.json` before building a release.

## Third-party libraries

All MIT-licensed, bundled into the HTML file:

| Library | Version | Use |
|---|---|---|
| [AG Grid Community](https://www.ag-grid.com/) | 36.3.0 | result table (sorting, filtering, column moving) — Community edition only, no Enterprise features |
| [read-excel-file](https://gitlab.com/catamphetamine/read-excel-file) | 9.3.24 | reading `.xlsx` |
| [write-excel-file](https://gitlab.com/catamphetamine/write-excel-file) | 4.1.8 | writing the exported `.xlsx` |
