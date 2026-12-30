# Brings Stint up to date from its GitHub releases. It is compiled on this PC, like the first install.
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = 'Tls12'
$app = Join-Path $env:LOCALAPPDATA 'Stint\app'; $repo = 'https://github.com/ken-muritu/stint'
try {
    $have = [version](Get-Content "$app\package.json" -Raw | ConvertFrom-Json).version
    $ask = [Net.HttpWebRequest]::Create("$repo/releases/latest"); $ask.AllowAutoRedirect = $false; $ask.Timeout = 15000
    $answer = $ask.GetResponse(); $tag = ($answer.Headers['Location'] -split '/')[-1]; $answer.Close()
    if ($tag -notmatch '^v\d+\.\d+\.\d+$' -or [version]$tag.Substring(1) -le $have) { exit }
    $new = Join-Path $env:LOCALAPPDATA 'Stint\new'
    if (Test-Path $new) { Remove-Item $new -Recurse -Force }
    New-Item -ItemType Directory $new | Out-Null
    Invoke-WebRequest "$repo/releases/download/$tag/stint-windows.zip" -OutFile "$new\s.zip" -UseBasicParsing
    Expand-Archive "$new\s.zip" "$new\src"
    & "$new\src\windows\build.ps1" | Out-Null
    Remove-Item $new -Recurse -Force
} catch { "$(Get-Date -Format s) $_" | Add-Content (Join-Path $env:LOCALAPPDATA 'Stint\update.log') }
if (-not (Get-Process Stint -ErrorAction SilentlyContinue)) { Start-Process "$app\Stint.exe" }
