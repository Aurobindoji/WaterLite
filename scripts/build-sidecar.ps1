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
  --collect-submodules water_dpr `
  --collect-all openpyxl `
  --add-data "$(Join-Path $Root 'water_dpr\rules');water_dpr/rules" `
  --exclude-module tkinter `
  --exclude-module matplotlib `
  --exclude-module IPython `
  --exclude-module pytest `
  $Entry

if ($LASTEXITCODE -ne 0 -or -not (Test-Path $OutExe)) {
  throw "PyInstaller failed to produce $OutExe"
}

# Parts of the libraries that no drawing needs: OpenCV's video plug-in, PyMuPDF's AI models for the layout of text documents
# (OCR has its own models, those stay), and its files for C programmers. PyMuPDF and OpenCV themselves stay whole.
$Internal = Join-Path $DistDir "universal_extractor\_internal"
$Unused = @("cv2\opencv_videoio_ffmpeg*.dll", "pymupdf\layout", "pymupdf\mupdf-devel")
foreach ($part in $Unused) {
  $found = @(Get-Item -Path (Join-Path $Internal $part) -ErrorAction SilentlyContinue)
  foreach ($item in $found) {
    $mb = [Math]::Round(((Get-ChildItem -LiteralPath $item.FullName -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
    Remove-Item -LiteralPath $item.FullName -Recurse -Force
    Write-Host "    left out: $($item.Name) (${mb} MB)"
  }
  if (Test-Path -Path (Join-Path $Internal $part)) { throw "Unused part is still in the pack: $part" }
}
foreach ($part in @("pymupdf\_mupdf.pyd", "pymupdf\mupdfcpp64.dll", "pymupdf\__init__.py", "cv2\cv2.pyd", "rapidocr_onnxruntime\models\*.onnx", "onnxruntime\capi\onnxruntime.dll", "water_dpr\rules\dpr_template.xlsx")) {
  if (-not (Test-Path -Path (Join-Path $Internal $part))) { throw "Needed part is missing from the pack: $part" }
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
  # 360 MB when this was written; much more means that something came along with a library again
  if ($sizeMb -gt 420) { throw "The pack has grown to ${sizeMb} MB: look for new parts that no drawing needs" }
  Write-Host "==> Sidecar starts (Frozen=$($parsed.frozen), Python $($parsed.python), OCR=$($parsed.ocr.backend) initialized, Uncompressed=${sizeMb} MB)"
} finally {
  $env:PYTHONPATH = $prevPyPath
  $env:PYTHONHOME = $prevPyHome
}

Write-Host "==> Reading a vector PDF, a scan and a DXF with the packed reader and with its source..."
python (Join-Path $PSScriptRoot "check-sidecar.py") $OutExe
if ($LASTEXITCODE -ne 0) { throw "The packed reader does not read as its source does" }
Write-Host "==> Building the writer of WaterGEMS models beside it..."
& (Join-Path $PSScriptRoot "build-wtg-writer.ps1")
if ($LASTEXITCODE -ne 0) { throw "wtg_writer.exe was not built" }
Write-Host "==> SUCCESS! Self-contained sidecar verified (${sizeMb} MB)"
