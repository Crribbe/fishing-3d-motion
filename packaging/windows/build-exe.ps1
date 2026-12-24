param(
    [string]$JdkPath = ''
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$jar = Join-Path $root 'target\tide-harbor-0.1.0.jar'
if (-not (Test-Path -LiteralPath $jar)) {
    throw "Missing $jar. Build the app first with scripts\build.cmd (or mvn clean package)."
}

$candidates = @()
if ($JdkPath) { $candidates += $JdkPath }
if ($env:JAVA_HOME) { $candidates += $env:JAVA_HOME }
if (Test-Path 'D:\Java21') { $candidates += 'D:\Java21' }
$jpackage = $null
foreach ($base in $candidates) {
    $candidate = Join-Path $base 'bin\jpackage.exe'
    if (Test-Path -LiteralPath $candidate) { $jpackage = $candidate; break }
}
if (-not $jpackage) {
    $command = Get-Command jpackage.exe -ErrorAction SilentlyContinue
    if ($command) { $jpackage = $command.Source }
}
if (-not $jpackage) {
    throw 'JDK 21 jpackage.exe was not found. Pass -JdkPath "C:\path\to\jdk-21" or set JAVA_HOME.'
}

$icon = Join-Path $PSScriptRoot 'tide-harbor.ico'
if (-not (Test-Path -LiteralPath $icon)) {
    throw "Missing $icon. Regenerate it with packaging\windows\make-icon.py."
}

$inputDir = Join-Path $root 'target\jpackage-input'
$releaseDir = Join-Path $root 'release'
$appDir = Join-Path $releaseDir 'TideHarbor'
$zipPath = Join-Path $releaseDir 'TideHarbor-Windows-x64.zip'
$hashPath = Join-Path $releaseDir 'TideHarbor-Windows-x64.zip.sha256'

if (Test-Path -LiteralPath $inputDir) { Remove-Item -LiteralPath $inputDir -Recurse -Force }
New-Item -ItemType Directory -Path $inputDir -Force | Out-Null
Copy-Item -LiteralPath $jar -Destination (Join-Path $inputDir 'tide-harbor-0.1.0.jar')
New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
if (Test-Path -LiteralPath $appDir) { Remove-Item -LiteralPath $appDir -Recurse -Force }
if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
if (Test-Path -LiteralPath $hashPath) { Remove-Item -LiteralPath $hashPath -Force }

Write-Host "Using jpackage: $jpackage"
Write-Host 'Building Windows app-image (bundled Java 21 runtime, windowed launcher)...'
$jpackageArgs = @(
    '--type', 'app-image',
    '--name', 'TideHarbor',
    '--app-version', '0.4.1',
    '--vendor', 'Tide Harbor',
    '--description', 'Tide Harbor V0.4 - first-person shore walking and PK arena',
    '--input', $inputDir,
    '--main-jar', 'tide-harbor-0.1.0.jar',
    '--main-class', 'org.springframework.boot.loader.launch.JarLauncher',
    '--icon', $icon,
    '--java-options', '-Dfile.encoding=UTF-8',
    # Desktop window mode: the game opens in its own chromeless Edge/Chrome window
    # (no address bar, no tabs) instead of a browser tab.
    '--java-options', '-Dfishing.desktop.enabled=true',
    '--java-options', '-Dfishing.open-browser=false',
    '--java-options', '-Djava.awt.headless=false',
    '--dest', $releaseDir
)
& $jpackage @jpackageArgs
if ($LASTEXITCODE -ne 0) {
    throw "jpackage failed with exit code $LASTEXITCODE"
}

$exe = Join-Path $appDir 'TideHarbor.exe'
if (-not (Test-Path -LiteralPath $exe)) {
    throw "jpackage finished but $exe was not created."
}

New-Item -ItemType Directory -Path (Join-Path $appDir 'temp') -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README-Windows.txt') -Destination (Join-Path $appDir 'README-Windows.txt')
$commit = ''
try { $commit = (& git -C $root rev-parse --short HEAD 2>$null | Select-Object -First 1) } catch { }
$versionText = @(
    'Tide Harbor V0.4 - Windows app-image',
    "Built: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')",
    "Source commit: $commit",
    'Bundled runtime: Java 21 (jpackage)',
    'Window: Microsoft Edge / Google Chrome application mode (no address bar)',
    'Requires: local MySQL 8 service / fishing_game database',
    'Logs: %LOCALAPPDATA%\TideHarbor\logs\tide-harbor.log'
)
Set-Content -LiteralPath (Join-Path $appDir 'VERSION.txt') -Value $versionText -Encoding UTF8

Write-Host 'Creating release ZIP...'
Compress-Archive -LiteralPath $appDir -DestinationPath $zipPath -CompressionLevel Optimal -Force
$hash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash
Set-Content -LiteralPath $hashPath -Value "$hash  TideHarbor-Windows-x64.zip" -Encoding ASCII

$zipInfo = Get-Item -LiteralPath $zipPath
Write-Host ''
Write-Host "EXE: $exe"
Write-Host "ZIP: $zipPath ($([math]::Round($zipInfo.Length / 1MB, 1)) MB)"
Write-Host "SHA256: $hash"
Write-Host 'Done. Double-click TideHarbor.exe inside the TideHarbor folder to launch.'
