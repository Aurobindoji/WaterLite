# Third-party software

WaterLite's own code is under the MIT License (see `LICENSE`). The Windows installer and the portable folder also carry the
programs below, each under its own licence. Their licence texts are in `sidecar/universal_extractor/_internal/` of the installed
program, in the folder of each library where it brings one.

## PyMuPDF and MuPDF: GNU AGPL 3.0

The drawing reader (`universal_extractor.exe`) opens PDF files with [PyMuPDF](https://github.com/pymupdf/pymupdf) and the MuPDF
library inside it, both by Artifex Software, under the **GNU Affero General Public License 3.0**. They are used unchanged.

What this means:

- Using WaterLite, also for paid work, is free and asks nothing of you. The drawings, designs and DPRs you make are yours.
- Whoever passes on the installer or the portable folder, changed or not, or offers the drawing reader over a network, has to do so
  under the terms of the AGPL and give the source code along. For an unchanged copy, a link to this repository and to PyMuPDF's is enough.
- Whoever wants to build a closed product on the drawing reader needs a commercial licence of PyMuPDF from Artifex, or another PDF library.

## The others

| Program | Licence |
|---|---|
| Python | PSF License 2.0 |
| PyInstaller (the starter of `universal_extractor.exe`) | GPL 2.0 or later, with an exception that lets any program be packed with it |
| NumPy | BSD 3-Clause and others |
| SciPy | BSD 3-Clause |
| Shapely (with GEOS) | BSD 3-Clause (GEOS: LGPL 2.1) |
| ezdxf | MIT |
| fontTools, pyparsing | MIT |
| Pillow | MIT-CMU |
| openpyxl, et-xmlfile | MIT |
| OpenCV | Apache 2.0 |
| ONNX Runtime | MIT |
| RapidOCR (with its text models) | Apache 2.0 |
| pyclipper | MIT |
| PyYAML | MIT |
| FlatBuffers | Apache 2.0 |
| packaging | Apache 2.0 or BSD 2-Clause |
| colorama | BSD 3-Clause |
| tqdm | MPL 2.0 and MIT |
| typing-extensions | PSF License 2.0 |
| psutil | BSD 3-Clause |
| Tauri and the Rust libraries built into `WaterLite.exe` | MIT or Apache 2.0, a few under BSD, MPL 2.0, Zlib or Unicode licences |

Only on the machine that builds the program, and not part of it: altgraph, networkx, pefile, protobuf, pyinstaller-hooks-contrib,
pymupdf-layout, pymupdf4llm, pywin32-ctypes, setuptools, six, tabulate.

The exact versions are in `universal_extractor/requirements-lock.txt` and `src-tauri/Cargo.lock`.
