# Builds Stint.exe into %LOCALAPPDATA%\Stint\app with the compiler that ships with Windows.
# Needs the Edge WebView2 runtime (part of Windows 11). Downloads Microsoft's WebView2 SDK once.
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot
$root = Join-Path $env:LOCALAPPDATA 'Stint'
$app = Join-Path $root 'app'
$sdk = Join-Path $root 'sdk'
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

Get-Process Stint -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$app\Stint.exe" } | ForEach-Object { $_.CloseMainWindow() | Out-Null; if (-not $_.WaitForExit(3000)) { $_.Kill(); $_.WaitForExit() } }
New-Item -ItemType Directory -Force "$app\ui" | Out-Null
Copy-Item $dlls $app -Force
Copy-Item "$PSScriptRoot\update.ps1", "$repo\package.json" $app -Force
Copy-Item "$PSScriptRoot\ui\*", "$repo\web\core.js", "$repo\web\link.js", "$repo\web\favicon.ico" "$app\ui" -Force

# Icon for the exe: wrap the web app's PNG in an .ico container.
$png = [IO.File]::ReadAllBytes("$repo\web\icons\icon-192.png")
$ico = New-Object IO.MemoryStream
$w = New-Object IO.BinaryWriter $ico
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]1)
$w.Write([byte]192); $w.Write([byte]192); $w.Write([byte]0); $w.Write([byte]0)
$w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$png.Length); $w.Write([uint32]22); $w.Write($png); $w.Flush()
[IO.File]::WriteAllBytes("$app\stint.ico", $ico.ToArray())

$net = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$meta = "$env:WINDIR\System32\WinMetadata"
$facade = { param($n) (Get-ChildItem "$env:WINDIR\Microsoft.NET\assembly\GAC_MSIL\$n" -Recurse -Filter "$n.dll" | Select-Object -First 1).FullName }
& "$net\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /out:"$app\Stint.exe" /win32icon:"$app\stint.ico" `
    /r:"$lib\Microsoft.Web.WebView2.Core.dll" /r:"$lib\Microsoft.Web.WebView2.WinForms.dll" `
    /r:System.Windows.Forms.dll /r:"$net\WPF\UIAutomationClient.dll" /r:"$net\WPF\UIAutomationTypes.dll" /r:"$net\WPF\WindowsBase.dll" /r:System.Drawing.dll /r:Microsoft.CSharp.dll `
    /r:"$(& $facade 'System.Runtime')" /r:"$(& $facade 'System.Runtime.InteropServices.WindowsRuntime')" `
    /r:"$meta\Windows.Foundation.winmd" /r:"$meta\Windows.Media.winmd" `
    "$PSScriptRoot\Stint.cs"
if ($LASTEXITCODE -ne 0) { throw 'compile failed' }

$sh = New-Object -ComObject WScript.Shell
foreach ($path in "$([Environment]::GetFolderPath('Programs'))\Stint.lnk", "$([Environment]::GetFolderPath('Desktop'))\Stint.lnk") {
    $link = $sh.CreateShortcut($path)
    $link.TargetPath = "$app\Stint.exe"; $link.Arguments = ''; $link.IconLocation = "$app\Stint.exe,0"; $link.Description = 'Stint focus timer'
    $link.Save()
}
"built $app\Stint.exe"
