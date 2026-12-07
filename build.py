"""Builds dist/ExLookup.html: one self-contained file (libraries inlined, works offline).

    npm ci          # once, fetches the three libraries into node_modules/
    python build.py
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
VERSION = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
NM = ROOT / "node_modules"
LIBS = {
    "/*__AGGRID__*/": NM / "ag-grid-community/dist/ag-grid-community.min.js",
    "/*__READXLSX__*/": NM / "read-excel-file/bundle/read-excel-file.min.js",
    "/*__WRITEXLSX__*/": NM / "write-excel-file/bundle/write-excel-file.min.js",
}


def js(path: Path) -> str:
    # a literal "</script" inside inlined code would end the tag early
    return path.read_text(encoding="utf-8").replace("</script", "<\\/script")


def main() -> None:
    missing = [str(p) for p in LIBS.values() if not p.exists()]
    if missing:
        raise SystemExit("Run `npm ci` first. Missing:\n  " + "\n  ".join(missing))
    html = (ROOT / "src" / "app.html").read_text(encoding="utf-8").replace("__VERSION__", VERSION)
    for mark, path in LIBS.items():
        html = html.replace(mark, js(path))
    html = html.replace("/*__APP__*/", js(ROOT / "src" / "core.js") + "\n" + js(ROOT / "src" / "app.js"))
    out = ROOT / "dist" / "ExLookup.html"
    out.parent.mkdir(exist_ok=True)
    out.write_text(html, encoding="utf-8", newline="\n")
    print(f"{out.relative_to(ROOT)}  v{VERSION}  {out.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
