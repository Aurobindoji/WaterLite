"""
Frozen standalone PyInstaller entrypoint for WaterLite Universal Extractor v4.0.
Bundles its own Python 3.12 runtime + PyMuPDF + NumPy + SciPy + ezdxf + Pillow + RapidOCR ONNX
so WaterLite runs 100% offline on any Windows PC with ZERO external Python or downloads.
"""
import multiprocessing
import os
import sys

# Ensure package root is resolvable when invoked frozen or directly
if getattr(sys, "frozen", False):
    _base = getattr(sys, "_MEIPASS", os.path.dirname(sys.executable))
    if _base not in sys.path:
        sys.path.insert(0, _base)

from universal_extractor.cli import main


if __name__ == "__main__":
    multiprocessing.freeze_support()
    raise SystemExit(main())
