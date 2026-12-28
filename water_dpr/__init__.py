"""The water DPR of WaterLite's desktop app: the whole Excel workbook in the format of the department's estimates, with live
formulas (the browser has the smaller nine-sheet one of src/water/engine/water/dpr_water.js).

    sheets/   the workbook, sheet by sheet (from PravaahForge's water program, same author)
    rules/    its settings, rates, schedule of rates, sheet layouts and design norms
    adapt.py  a WaterLite project (the JSON of src/water/engine/water/dpr_full.js) -> what the workbook needs
    catalog.py  pipe sizes WaterLite has and the rate tables do not
"""
import os

DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rules")


def write(project, path, previous=None):
    """The DPR of a project at path. previous: an earlier DPR whose typed names are kept. -> {"sheets", "notes"}"""
    from . import adapt, catalog, rates
    from .sheets import write_dpr
    info, notes = adapt.info(project)
    rates.use(project.get("rates"))
    catalog.use(info["sizes"])
    try:
        write_dpr(info, path, previous=previous)
    finally:
        rates.use(None)
        catalog.use(())
    return {"notes": notes, "zones": len(info["zones"])}
