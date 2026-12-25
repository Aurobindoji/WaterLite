<#
.SYNOPSIS
  Builds the 100% self-contained offline `universal_extractor` sidecar bundle
  (Python 3.12 + PyMuPDF + NumPy + SciPy + ezdxf + Pillow + RapidOCR PP-OCRv4 ONNX)
  into `src-tauri/sidecar/universal_extractor/` for Tauri v2 NSIS & Portable ZIP packaging.
#>
$ErrorActionPreference = "Stop"

$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$DistDir = Join-Path $Root "src-tauri\sidecar"
$WorkDir = Join-Path $Root "build_sidecar"
$Entry = Join-Path $Root "universal_extractor\entry_sidecar.py"
$OutExe = Join-Path $DistDir "universal_extractor\universal_extractor.exe"

Write-Host "==> Building self-contained offline Universal v4 Sidecar..."
if (Test-Path (Join-Path $DistDir "universal_extractor")) {
  Remove-Item -Recurse -Force (Join-Path $DistDir "universal_extractor")
}
New-Item -ItemType Directory -Force -Path $DistDir | Out-Null

python -m PyInstaller `
  --onedir `
  --console `
  --noconfirm `
  --clean `
  --name universal_extractor `
  --distpath $DistDir `
  --workpath $WorkDir `
  --specpath $WorkDir `
  --paths $Root `
  --collect-all pymupdf `
  --collect-all ezdxf `
  --collect-all rapidocr_onnxruntime `
  --collect-all onnxruntime `
  --collect-all cv2 `
  --collect-all shapely `
  --collect-all pyclipper `
  --collect-submodules scipy.spatial `
  --collect-submodules scipy.optimize `
  --collect-submodules scipy.ndimage `
  --collect-submodules scipy.sparse.csgraph `
  --hidden-import scipy.sparse._csparsetools `
  --hidden-import scipy.special._cdflib `
  --hidden-import scipy._cyutility `
  --hidden-import yaml `
  --hidden-import universal_extractor.planar_graph `
  --hidden-import universal_extractor.dxf_pipes `
  --hidden-import universal_extractor.review `
  --hidden-import universal_extractor.tanks `
  --hidden-import universal_extractor.scanned_extractor `
  --hidden-import universal_extractor.vision_ai `
  --hidden-import PIL.Image `
  --exclude-module tkinter `
  --exclude-module matplotlib `
  --exclude-module IPython `
  --exclude-module pytest `
  $Entry

if ($LASTEXITCODE -ne 0 -or -not (Test-Path $OutExe)) {
  throw "PyInstaller failed to produce $OutExe"
}

Write-Host "==> Smoke-testing frozen sidecar + ONNX OCR init in isolated environment (zero system Python)..."
$prevPyPath = $env:PYTHONPATH
$prevPyHome = $env:PYTHONHOME
$env:PYTHONPATH = ""
$env:PYTHONHOME = ""
try {
  $statusLines = & $OutExe status --verify-ocr
  if ($LASTEXITCODE -ne 0) {
    throw "Frozen universal_extractor.exe status exited with code $LASTEXITCODE"
  }
  $statusRaw = ($statusLines | Where-Object { $_ -and $_.Trim().StartsWith('{') } | Select-Object -Last 1)
  Write-Host "Sidecar status output: $statusRaw"
  $parsed = $statusRaw | ConvertFrom-Json
  if (-not $parsed.ok) {
    throw "Frozen sidecar reported ok=false!"
  }
  if (-not $parsed.ocr.available -or -not $parsed.ocr.initialized) {
    throw "Frozen sidecar failed offline RapidOCR ONNX initialization! ($($parsed.ocr.initError))"
  }
  $sizeMb = [Math]::Round(((Get-ChildItem -Recurse -File (Join-Path $DistDir "universal_extractor") | Measure-Object Length -Sum).Sum / 1MB), 1)
  Write-Host "==> SUCCESS! Self-contained sidecar verified (Frozen=$($parsed.frozen), Python $($parsed.python), OCR=$($parsed.ocr.backend) initialized, Uncompressed=${sizeMb} MB)"
} finally {
  $env:PYTHONPATH = $prevPyPath
  $env:PYTHONHOME = $prevPyHome
}
