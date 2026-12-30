; Installs Stint for the person signed in, without administrator rights. Built by build.ps1.
[Setup]
AppId=Daelus.Stint
AppName=Stint
AppVersion={#Version}
AppVerName=Stint
AppPublisher=Daelus
AppPublisherURL=https://focus.daelus.co.ke
AppSupportURL=https://github.com/ken-muritu/stint
VersionInfoVersion={#Version}
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
DefaultDirName={localappdata}\Stint\app
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableWelcomePage=yes
CloseApplications=no
WizardStyle=modern dynamic
SetupIconFile=out\stint.ico
UninstallDisplayIcon={app}\Stint.exe
UninstallDisplayName=Stint
OutputDir=out
OutputBaseFilename=stint-setup
Compression=lzma2/max
SolidCompression=yes

[Tasks]
Name: autostart; Description: "Start Stint when I sign in"
Name: nearby; Description: "Let my other devices on the same Wi-Fi link to this PC (Windows asks for permission once)"
Name: desktop; Description: "Desktop shortcut"; Flags: unchecked

[InstallDelete]
Type: filesandordirs; Name: "{app}\ui"
Type: files; Name: "{app}\update.ps1"
Type: files; Name: "{app}\package.json"
Type: files; Name: "{app}\stint.ico"

[Files]
Source: "out\app\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{autoprograms}\Stint"; Filename: "{app}\Stint.exe"; AppUserModelID: "Daelus.Stint"; Comment: "Focus and break timer"
Name: "{autodesktop}\Stint"; Filename: "{app}\Stint.exe"; AppUserModelID: "Daelus.Stint"; Tasks: desktop

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "Stint"; ValueData: """{app}\Stint.exe"" --quiet"; Tasks: autostart; Check: not WizardSilent
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "Stint"; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Classes\AppUserModelId\Daelus.Stint"; Flags: uninsdeletekey

[Run]
; Only this program, only this port, only devices on the same network.
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Stint"" dir=in action=allow protocol=UDP localport=47815 remoteip=localsubnet profile=any program=""{app}\Stint.exe"""; Verb: runas; Flags: shellexec runhidden waituntilterminated skipifsilent; Tasks: nearby; Check: NoRule
Filename: "{app}\Stint.exe"; Flags: nowait; Check: not WizardSilent
Filename: "{app}\Stint.exe"; Parameters: "--quiet"; Flags: nowait; Check: WizardSilent

[UninstallRun]
Filename: "{app}\Stint.exe"; Parameters: "--quit"; RunOnceId: "Quit"; Flags: runhidden
Filename: "{sys}\timeout.exe"; Parameters: "/t 2 /nobreak"; RunOnceId: "Wait"; Flags: runhidden

[UninstallDelete]
Type: filesandordirs; Name: "{app}"
Type: filesandordirs; Name: "{localappdata}\Stint\webview"

[Code]
const
  Runtime = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';

function NoRule: Boolean;
var Code: Integer;
begin
  Result := not Exec(ExpandConstant('{sys}\netsh.exe'), 'advfirewall firewall show rule name="Stint"', '', SW_HIDE, ewWaitUntilTerminated, Code) or (Code <> 0);
end;

function HasWebView: Boolean;
var V: String;
begin
  Result := (RegQueryStringValue(HKLM32, 'SOFTWARE\' + Runtime, 'pv', V) or RegQueryStringValue(HKCU, 'Software\' + Runtime, 'pv', V)) and (V <> '') and (V <> '0.0.0.0');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var Code, I: Integer; Old: String;
begin
  Old := ExpandConstant('{app}\Stint.exe');
  { Ask the running copy to close, then make sure: a file in use cannot be replaced. }
  if FileExists(Old) then begin
    Exec(Old, '--quit', '', SW_HIDE, ewWaitUntilTerminated, Code);
    Sleep(1500);
    Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM Stint.exe', '', SW_HIDE, ewWaitUntilTerminated, Code);
    for I := 1 to 20 do begin
      if DeleteFile(Old) or not FileExists(Old) then Break;
      Sleep(250);
    end;
  end;
  if not HasWebView then
    try
      DownloadTemporaryFile('https://go.microsoft.com/fwlink/p/?LinkId=2124703', 'webview2.exe', '', nil);
      Exec(ExpandConstant('{tmp}\webview2.exe'), '/silent /install', '', SW_HIDE, ewWaitUntilTerminated, Code);
      if not HasWebView then Result := 'Stint needs Microsoft Edge WebView2, which could not be installed.';
    except
      Result := 'Stint needs Microsoft Edge WebView2. Connect to the internet and try again.';
    end;
end;
