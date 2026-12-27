"""An openpyxl workbook saved without a temporary file per sheet (12-Dec-2026: openpyxl writes every sheet to a file
of its own in the temp folder and then copies it into the xlsx - on Windows, with a virus scanner looking at each new
file, half of a DPR's saving time).

    save(wb, path)      as wb.save(path), the same parts byte for byte: openpyxl's temporary file is written in text
                        mode, so a line break in a cell's text becomes this system's line ending there - done here too
"""
import datetime
import io
import os
from zipfile import ZIP_DEFLATED, ZipFile

from openpyxl.drawing.spreadsheet_drawing import SpreadsheetDrawing
from openpyxl.worksheet._writer import WorksheetWriter
from openpyxl.writer.excel import ExcelWriter

_EOL = os.linesep.encode()


class _Writer(ExcelWriter):
    def write_worksheet(self, ws):
        if self.workbook.write_only:
            return super().write_worksheet(ws)
        ws._drawing = SpreadsheetDrawing()
        ws._drawing.charts = ws._charts
        ws._drawing.images = ws._images
        out = io.BytesIO()
        writer = WorksheetWriter(ws, out)
        writer.write()
        ws._rels = writer._rels
        data = out.getvalue()
        if _EOL != b"\n":
            data = data.replace(b"\n", _EOL)
        self._archive.writestr(ws.path[1:], data)
        self.manifest.append(ws)


def save(wb, path):
    """wb saved at path (see the module's note)."""
    if wb.read_only:
        raise TypeError("a read-only workbook cannot be saved")
    if wb.write_only and not wb.worksheets:
        wb.create_sheet()
    with ZipFile(path, "w", ZIP_DEFLATED, allowZip64=True) as archive:
        wb.properties.modified = datetime.datetime.now(tz=datetime.timezone.utc).replace(tzinfo=None)
        _Writer(wb, archive).write_data()
