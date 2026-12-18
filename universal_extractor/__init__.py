"""
WaterLite Universal Network Extraction & Certification Engine (v4.0)
Supports Water Supply & Gravity Sewer networks from both Vector/Scanned PDF and AutoCAD/BricsCAD DXF.
"""
__version__ = "4.0.0"


def extract_network(*args, **kwargs):
    from .cli import extract_network as _extract
    return _extract(*args, **kwargs)


__all__ = ["extract_network", "__version__"]
