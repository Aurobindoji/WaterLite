"""The rate list as an Excel file: the app's short list, the whole schedule and the rates by size. WaterLite's page reads it back
(src/water/engine/water/rate_list.js); there only the Rate columns count."""
import os
import re
import tempfile

from . import rates

LOOKUP = re.compile(r"VLOOKUP\(([^,()]+),'?[^,!']*SOR[^,!']*'?!\$A", re.I)
CELL = re.compile(r"^(?:'?([^'!]+)'?!)?\$?([A-Z]{1,3})\$?(\d+)$")
HOW = ("पीली पंक्ति = इस प्रोजेक्ट में लगी दर। सिर्फ़ 'Rate' वाला खाना बदलें, पंक्तियाँ न जोड़ें न हटाएँ, फिर app में 'दर-सूची भरें' दबाएँ। / "
       "Yellow = a rate this project uses. Change only the 'Rate' column, then import the file in the app.")


def used(project):
    """({items of the schedule}, {table: {sizes}}) that the DPR of the project reads."""
    import openpyxl

    from . import write
    with tempfile.TemporaryDirectory(prefix="wl_rates_") as tmp:
        path = os.path.join(tmp, "probe.xlsx")
        rates.seen(True)
        try:
            write(project, path)
        finally:
            sizes = rates.seen(False)
        wb = openpyxl.load_workbook(path)
        items = set()
        for ws in wb.worksheets:
            for row in ws.iter_rows():
                for c in row:
                    if not (isinstance(c.value, str) and "VLOOKUP" in c.value):
                        continue
                    for arg in LOOKUP.findall(c.value):
                        a = arg.strip()
                        m = CELL.match(a.replace(" ", ""))
                        if m:
                            sh = wb[m.group(1)] if m.group(1) in wb.sheetnames else ws
                            a = sh[f"{m.group(2)}{m.group(3)}"].value
                        elif a.startswith('"'):
                            a = a.strip('"')
                        items.add(rates.code(a))
        wb.close()
    return items, sizes


def export(rows, own, path, project=None):
    """rows: the app's short list [[code, text, unit, rate, app's rate, used, where it is used]]. project: to mark the rates in use."""
    import openpyxl
    from openpyxl.styles import Alignment, Font, PatternFill

    from .sheets.base import settings
    items, sizes = used(project) if project else (set(), {})
    yellow, bold, wrap = PatternFill("solid", start_color="FFFF00"), Font(bold=True), Alignment(wrap_text=True, vertical="top")
    wb = openpyxl.Workbook()
    wb.remove(wb.active)

    def sheet(name, title, heads, widths):
        ws = wb.create_sheet(name)
        ws["A1"], ws["A2"] = title, HOW
        ws["A1"].font = bold
        for j, (h, w) in enumerate(zip(heads, widths), 1):
            ws.cell(4, j, h).font = bold
            ws.column_dimensions["ABCDEFG"[j - 1]].width = w
        ws.freeze_panes = "A5"
        return ws

    def put(ws, r, values, mark):
        for j, v in enumerate(values, 1):
            c = ws.cell(r, j, v)
            if mark:
                c.fill = yellow
    ws = sheet("SOR_Rates", "WaterLite: short rate list", ["Code", "Description", "Unit", "Rate", "App rate", "Used in"], [18, 44, 10, 14, 14, 44])
    for r, (c, t, u, rate, app, mark, where) in enumerate(rows, 5):
        put(ws, r, [c, t, u, rate, app, where], mark)
    n = 0
    rates.use({"schedule": (own or {}).get("schedule")})
    try:
        now, S = rates.sor(), settings()
        app = {k: r[3] for k, r in rates.keyed(rates.base_sor()["items"]) if k}
        ws = sheet("SOR", now.get("title") or "SCHEDULE OF RATES", ["Item No.", "Description of item", "Unit", "Rate", "App rate"], [12, 90, 10, 14, 14])
        for r, (k, (c, t, u, rate)) in enumerate(rates.keyed(now["items"]), 5):
            mark = bool(k) and rate is not None and rates.code(c) in items
            n += mark
            put(ws, r, [c if c not in ("", None) else None, t, u or None, rate, app.get(k) if rate is not None else None], mark)
            ws.cell(r, 2).alignment = wrap
        rates.use(None)
        base = settings()
        ws = sheet("Rates by size", "RATES BY SIZE", ["Key", "Item", "Size", "Unit", "Rate", "App rate"], [18, 52, 14, 10, 14, 14])
        r = 5
        for name, text, unit in rates.BY_SIZE:
            for size in list(dict.keys(base[name])):
                mark = str(size) in sizes.get(name, ())
                n += mark
                put(ws, r, [name, text, size, unit, dict.get(S[name], size), dict.get(base[name], size)], mark)
                r += 1
    finally:
        rates.use(None)
    wb.save(path)
    return {"used": n + sum(1 for x in rows if x[5])}
