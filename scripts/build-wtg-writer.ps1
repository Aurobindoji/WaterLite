<#
.SYNOPSIS
  Builds wtg_writer.exe (the WaterGEMS .wtg export) into the pack of the drawing reader, with the C# compiler of the
  .NET Framework 4 that every Windows 10 and 11 has. Nothing of Bentley is needed or packed.
#>
param([string]$OutDir)
$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
if (-not $OutDir) { $OutDir = Join-Path $Root "src-tauri\sidecar\universal_extractor" }
$Csc = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $Csc)) { throw "The C# compiler of the .NET Framework is missing: $Csc" }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$Out = Join-Path $OutDir "wtg_writer.exe"
& $Csc /nologo /target:exe /platform:x64 /optimize+ /warnaserror+ "/out:$Out" /reference:System.Web.Extensions.dll (Join-Path $Root "wtg_writer\wtg_writer.cs")
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $Out)) { throw "wtg_writer.exe was not built" }
# With or without WaterGEMS on this PC it has to start and answer in one line of JSON
$said = (& $Out find | Select-Object -Last 1) | ConvertFrom-Json
if (-not $said.ok -and $said.code -ne "not_found") { throw "wtg_writer.exe does not answer: $($said.error)" }
Write-Host "==> wtg_writer.exe built ($((Get-Item $Out).Length) bytes); WaterGEMS here: $(if ($said.ok) { $said.version } else { 'none' })"
$global:LASTEXITCODE = 0
