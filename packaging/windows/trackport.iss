; Instalador do TrackPort para Windows (Inno Setup 6). Empacota a pasta dist\TrackPort montada
; pelo PyInstaller (trackport.spec). Instala só para o usuário atual, sem pedir administrador.
;
;   iscc /DAppVersion=0.2.0 packaging\windows\trackport.iss
;
; Saída: dist\TrackPort-<versão>-windows-x64.exe

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#define AppName "TrackPort"
#define AppExe "TrackPort.exe"
#define AppUserModelID "1Kibe.TrackPort"

[Setup]
AppId={{7436E3B3-33E3-49BA-8D71-CE287409E301}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=1Kibe
AppPublisherURL=https://github.com/1Kibe/trackport
AppSupportURL=https://github.com/1Kibe/trackport/issues
AppUpdatesURL=https://github.com/1Kibe/trackport/releases
DefaultDirName={autopf}\{#AppName}
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\..\dist
OutputBaseFilename={#AppName}-{#AppVersion}-windows-x64
SetupIconFile=..\..\src\trackport\assets\trackport.ico
UninstallDisplayIcon={app}\{#AppExe}
UninstallDisplayName={#AppName}
Compression=lzma2/ultra64
SolidCompression=yes
LZMANumBlockThreads=4
; o compilador do Inno é de 32 bits: com ultra64 e 4 threads faltava memória; a compressão
; roda num processo de 64 bits à parte
LZMAUseSeparateProcess=yes
WizardStyle=modern
; fecha o TrackPort aberto antes de atualizar
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "..\..\dist\TrackPort\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\..\LICENSE"; DestDir: "{app}"; DestName: "LICENSE.txt"; Flags: ignoreversion
Source: "THIRD-PARTY.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\build\licenses\*"; DestDir: "{app}\licenses"; Flags: ignoreversion skipifsourcedoesntexist

[InstallDelete]
; versão anterior: tira os arquivos que não existem mais na nova (bibliotecas trocadas)
Type: filesandordirs; Name: "{app}\_internal"

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExe}"; AppUserModelID: "{#AppUserModelID}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon; AppUserModelID: "{#AppUserModelID}"

[Run]
Filename: "{app}\{#AppExe}"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent
; atualização pelo próprio app (update.py): abre o TrackPort de novo, sem administrador mesmo se
; o Setup tiver pedido
Filename: "{app}\{#AppExe}"; Flags: nowait runasoriginaluser; Check: IsAppUpdate

[UninstallDelete]
; perfil da janela e log; músicas e configurações ficam
Type: filesandordirs; Name: "{localappdata}\TrackPort\webview"
Type: files; Name: "{localappdata}\TrackPort\trackport*.log"

[Code]
const
  WebView2Key = 'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  WebView2Key32 = 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';

function HasWebView2(): Boolean;
var
  Version: String;
begin
  Result :=
    (RegQueryStringValue(HKLM, WebView2Key32, 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0')) or
    (RegQueryStringValue(HKLM, WebView2Key, 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0')) or
    (RegQueryStringValue(HKCU, WebView2Key, 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0'));
end;

const
  SYNCHRONIZE = $00100000;
  WaitForAppMs = 30000;

function OpenProcess(dwDesiredAccess: DWORD; bInheritHandle: BOOL; dwProcessId: DWORD): THandle;
  external 'OpenProcess@kernel32.dll stdcall';
function WaitForSingleObject(hHandle: THandle; dwMilliseconds: DWORD): DWORD;
  external 'WaitForSingleObject@kernel32.dll stdcall';
function CloseHandle(hObject: THandle): BOOL;
  external 'CloseHandle@kernel32.dll stdcall';

// Atualização pelo app: /SILENT /WAITPID=<processo> /UPDATE=1 (ver src/trackport/update.py)
function IsAppUpdate(): Boolean;
begin
  Result := WizardSilent and (ExpandConstant('{param:update|0}') = '1');
end;

// O TrackPort que pediu a atualização fecha logo depois de abrir este Setup: espera ele sair antes
// de trocar os arquivos. Se demorar mais que isso, quem fecha é o CloseApplications.
procedure WaitForApp();
var
  Pid: Integer;
  Process: THandle;
begin
  Pid := StrToIntDef(ExpandConstant('{param:waitpid|0}'), 0);
  if Pid <= 0 then
    Exit;
  Process := OpenProcess(SYNCHRONIZE, False, Pid);
  if Process = 0 then
    Exit; // já saiu
  WaitForSingleObject(Process, WaitForAppMs);
  CloseHandle(Process);
end;

function InitializeSetup(): Boolean;
begin
  Result := True;
  WaitForApp();
  // o Windows 11 já traz o WebView2; em alguns Windows 10 ele precisa ser instalado
  if not HasWebView2() then
    MsgBox('O TrackPort usa o Microsoft Edge WebView2, que não foi encontrado neste computador.' + #13#10 + #13#10 +
      'Depois de instalar, baixe o WebView2 em https://developer.microsoft.com/microsoft-edge/webview2/ ' +
      '(opção "Evergreen Bootstrapper") para o TrackPort abrir.', mbInformation, MB_OK);
end;
