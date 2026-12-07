$ErrorActionPreference = "Stop"

$SdkRoot = "$env:LOCALAPPDATA\Android\Sdk"
$BuildTools = "$SdkRoot\build-tools\34.0.0"
$AndroidJar = "$SdkRoot\platforms\android-34\android.jar"

$AppDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BuildDir = Join-Path $AppDir "build"
$GenDir = Join-Path $BuildDir "gen"
$ObjDir = Join-Path $BuildDir "obj"
$ResFlatDir = Join-Path $BuildDir "res_flat"
$DexDir = Join-Path $BuildDir "dex"
$OutApkDir = Join-Path (Split-Path -Parent $AppDir) "public\downloads"

New-Item -ItemType Directory -Force -Path $BuildDir, $GenDir, $ObjDir, $ResFlatDir, $DexDir, $OutApkDir | Out-Null

Write-Host "1/6 Compilazione risorse con aapt2..." -ForegroundColor Cyan
& "$BuildTools\aapt2.exe" compile --dir (Join-Path $AppDir "res") -o (Join-Path $ResFlatDir "res.zip")
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile fallito" }

Write-Host "2/6 Linking manifest e risorse..." -ForegroundColor Cyan
$UnalignedApk = Join-Path $BuildDir "app-unaligned.apk"
& "$BuildTools\aapt2.exe" link `
    -o $UnalignedApk `
    -I $AndroidJar `
    --manifest (Join-Path $AppDir "AndroidManifest.xml") `
    --java $GenDir `
    (Join-Path $ResFlatDir "res.zip")
if ($LASTEXITCODE -ne 0) { throw "aapt2 link fallito" }

Write-Host "3/6 Compilazione sorgenti Java..." -ForegroundColor Cyan
$JavaFiles = Get-ChildItem -Recurse -Path (Join-Path $AppDir "src"), $GenDir -Filter "*.java" | ForEach-Object { $_.FullName }
& javac -encoding UTF-8 --release 11 -classpath $AndroidJar -d $ObjDir $JavaFiles
if ($LASTEXITCODE -ne 0) { throw "javac fallito" }

Write-Host "4/6 Conversione bytecode in classes.dex con d8..." -ForegroundColor Cyan
$ClassFiles = Get-ChildItem -Recurse -Path $ObjDir -Filter "*.class" | ForEach-Object { $_.FullName }
& "$BuildTools\d8.bat" --min-api 26 --lib $AndroidJar --output $DexDir $ClassFiles
if ($LASTEXITCODE -ne 0) { throw "d8 fallito" }

Write-Host "5/6 Impacchettamento classes.dex e zipalign..." -ForegroundColor Cyan
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($UnalignedApk, [System.IO.Compression.ZipArchiveMode]::Update)
$existingEntry = $zip.GetEntry("classes.dex")
if ($existingEntry) { $existingEntry.Delete() }
[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, (Join-Path $DexDir "classes.dex"), "classes.dex") | Out-Null
$zip.Dispose()

$AlignedApk = Join-Path $BuildDir "app-aligned.apk"
if (Test-Path $AlignedApk) { Remove-Item $AlignedApk -Force }
& "$BuildTools\zipalign.exe" -f -p 4 $UnalignedApk $AlignedApk
if ($LASTEXITCODE -ne 0) { throw "zipalign fallito" }

Write-Host "6/6 Firma APK con apksigner..." -ForegroundColor Cyan
$Keystore = Join-Path $AppDir "chorequest.keystore"
if (-not (Test-Path $Keystore)) {
    & keytool -genkeypair -v -keystore $Keystore -alias chorequest -keyalg RSA -keysize 2048 -validity 10000 `
        -storepass chorequest123 -keypass chorequest123 `
        -dname "CN=ChoreQuest, OU=HomeAssistant, O=ChoreQuest, L=Casa, ST=IT, C=IT"
    if ($LASTEXITCODE -ne 0) { throw "keytool fallito" }
}

$FinalApk = Join-Path $OutApkDir "ChoreQuest.apk"
& "$BuildTools\apksigner.bat" sign `
    --ks $Keystore `
    --ks-key-alias chorequest `
    --ks-pass pass:chorequest123 `
    --key-pass pass:chorequest123 `
    --out $FinalApk `
    $AlignedApk
if ($LASTEXITCODE -ne 0) { throw "apksigner sign fallito" }

& "$BuildTools\apksigner.bat" verify --verbose $FinalApk
if ($LASTEXITCODE -ne 0) { throw "apksigner verify fallito" }

$sizeKb = [Math]::Round((Get-Item $FinalApk).Length / 1024, 1)
Write-Host "SUCCESSO! APK compilato e firmato: $FinalApk ($sizeKb KB)" -ForegroundColor Green
