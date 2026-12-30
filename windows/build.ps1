# Builds Stint.exe into <repo>\windows\out\app with the compiler that ships with Windows, and the installer beside it.
#   build.ps1            both        build.ps1 -AppOnly   just the app
# Needs Inno Setup 6 for the installer: winget install JRSoftware.InnoSetup
param([switch]$AppOnly)
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
$repo = Split-Path $PSScriptRoot
$app = Join-Path $PSScriptRoot 'out\app'
$sdk = Join-Path $env:LOCALAPPDATA 'Stint\sdk'
$version = '1.0.3179.45'

if (-not (Test-Path "$sdk\$version\lib")) {
    New-Item -ItemType Directory -Force "$sdk\$version" | Out-Null
    $zip = "$sdk\webview2-$version.zip"
    Invoke-WebRequest "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $zip -UseBasicParsing
    Expand-Archive $zip "$sdk\$version" -Force
    Remove-Item $zip
}
$lib = "$sdk\$version\lib\net462"
$dlls = "$lib\Microsoft.Web.WebView2.Core.dll", "$lib\Microsoft.Web.WebView2.WinForms.dll", "$sdk\$version\runtimes\win-x64\native\WebView2Loader.dll"
foreach ($dll in $dlls) {
    $sig = Get-AuthenticodeSignature $dll
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') { throw "Unexpected signature on $dll" }
}
if (Test-Path $app) { Remove-Item $app -Recurse -Force }
New-Item -ItemType Directory -Force "$app\ui" | Out-Null
Copy-Item $dlls $app
Copy-Item "$PSScriptRoot\ui\*", "$repo\web\core.js", "$repo\web\link.js", "$repo\web\lan.js" "$app\ui"
Copy-Item "$repo\web\icons\icon-192.png" "$app\stint.png"

# Icon for the exe: wrap the web app's PNG in an .ico container.
$png = [IO.File]::ReadAllBytes("$repo\web\icons\icon-192.png")
$ico = New-Object IO.MemoryStream
$w = New-Object IO.BinaryWriter $ico
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]1)
$w.Write([byte]192); $w.Write([byte]192); $w.Write([byte]0); $w.Write([byte]0)
$w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$png.Length); $w.Write([uint32]22); $w.Write($png); $w.Flush()
[IO.File]::WriteAllBytes("$PSScriptRoot\out\stint.ico", $ico.ToArray())

$net = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$meta = "$env:WINDIR\System32\WinMetadata"
$facade = { param($n) (Get-ChildItem "$env:WINDIR\Microsoft.NET\assembly\GAC_MSIL\$n" -Recurse -Filter "$n.dll" | Select-Object -First 1).FullName }
& "$net\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /out:"$app\Stint.exe" /win32icon:"$PSScriptRoot\out\stint.ico" /win32manifest:"$PSScriptRoot\stint.manifest" `
    /r:"$lib\Microsoft.Web.WebView2.Core.dll" /r:"$lib\Microsoft.Web.WebView2.WinForms.dll" `
    /r:System.Windows.Forms.dll /r:"$net\WPF\UIAutomationClient.dll" /r:"$net\WPF\UIAutomationTypes.dll" /r:"$net\WPF\WindowsBase.dll" /r:System.Drawing.dll `
    /r:"$(& $facade 'System.Runtime')" /r:"$(& $facade 'System.Runtime.InteropServices.WindowsRuntime')" `
    /r:"$meta\Windows.Foundation.winmd" /r:"$meta\Windows.Media.winmd" /r:"$meta\Windows.UI.winmd" /r:"$meta\Windows.Data.winmd" `
    "$PSScriptRoot\Stint.cs"
if ($LASTEXITCODE -ne 0) { throw 'compile failed' }
"built $app\Stint.exe"
if ($AppOnly) { return }

$iscc = "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe" | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'Inno Setup 6 is missing: winget install JRSoftware.InnoSetup' }
$v = (Get-Content "$repo\package.json" -Raw | ConvertFrom-Json).version
& $iscc /Qp "/DVersion=$v" "$PSScriptRoot\setup.iss"
if ($LASTEXITCODE -ne 0) { throw 'installer failed' }
"built $PSScriptRoot\out\stint-setup.exe"
