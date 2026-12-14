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


BUILDS = {   # language -> (output file, language switch: other file, its label, tooltip)
    "en": ("ExLookup.html", "ExLookup.zh.html", "中文", "中文版"),
    "zh": ("ExLookup.zh.html", "ExLookup.html", "English", "English version"),
}


def main() -> None:
    missing = [str(p) for p in LIBS.values() if not p.exists()]
    if missing:
        raise SystemExit("Run `npm ci` first. Missing:\n  " + "\n  ".join(missing))
    src = (ROOT / "src" / "app.html").read_text(encoding="utf-8").replace("__VERSION__", VERSION)
    for mark, path in LIBS.items():
        src = src.replace(mark, js(path))
    app = js(ROOT / "src" / "i18n.js") + "\n" + js(ROOT / "src" / "core.js") + "\n" + js(ROOT / "src" / "app.js")
    src = src.replace("/*__APP__*/", app)
    zh_grid = (ROOT / "src" / "aggrid-zh-cn.json").read_text(encoding="utf-8")
    (ROOT / "dist").mkdir(exist_ok=True)
    for lang, (name, other, label, title) in BUILDS.items():
        html = (src.replace("__LANG__", lang).replace("__OTHER_FILE__", other)
                .replace("__OTHER_LABEL__", label).replace("__OTHER_TITLE__", title)
                .replace("/*__AGLOCALE__*/", f"window.AG_LOCALE_ZH = {zh_grid};" if lang == "zh" else ""))
        if lang == "zh":
            html = html.replace('<html lang="en">', '<html lang="zh-CN">', 1)
        out = ROOT / "dist" / name
        out.write_text(html, encoding="utf-8", newline="\n")
        print(f"{out.relative_to(ROOT)}  v{VERSION}  {lang}  {out.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
