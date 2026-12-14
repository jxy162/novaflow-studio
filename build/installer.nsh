!macro customInit
  ; Keep a marker outside the install directory. The desktop app waits for it to
  ; disappear before spawning Next.js, so launching from a shortcut while the
  ; NSIS installer is still extracting cannot produce a half-installed runtime.
  CreateDirectory "$LOCALAPPDATA\novaflow-studio-updater"
  FileOpen $0 "$LOCALAPPDATA\novaflow-studio-updater\installing.lock" w
  IfErrors +2
  FileWrite $0 "installing"
  FileClose $0

  DetailPrint "Closing running NovaFlow Studio instances..."
  nsExec::ExecToLog 'taskkill /F /T /IM "NovaFlow Studio.exe"'
  Sleep 1200

  ; Early desktop test builds used pnpm's virtual store and produced file paths longer
  ; than the Windows 260-character limit. NSIS cannot rename/delete those files during
  ; an upgrade, so remove the store with the long-path prefix before the uninstaller runs.
  nsExec::ExecToLog 'cmd /c if exist "$INSTDIR\resources\runtime\server\node_modules\.pnpm" rd /s /q "\\?\$INSTDIR\resources\runtime\server\node_modules\.pnpm"'
  nsExec::ExecToLog 'cmd /c if exist "$INSTDIR\resources\runtime\server\node_modules\.pnpm.bak" rd /s /q "\\?\$INSTDIR\resources\runtime\server\node_modules\.pnpm.bak"'
  Sleep 800
!macroend

!macro customUnInit
  DetailPrint "Closing running NovaFlow Studio instances..."
  nsExec::ExecToLog 'taskkill /F /T /IM "NovaFlow Studio.exe"'
  Sleep 1200
!macroend

!macro customInstall
  Delete "$LOCALAPPDATA\novaflow-studio-updater\installing.lock"
!macroend
