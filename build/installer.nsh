!macro customInit
  DetailPrint "Closing running NovaFlow Studio instances..."
  nsExec::ExecToLog 'taskkill /F /T /IM "NovaFlow Studio.exe"'
  Sleep 1200
!macroend

!macro customUnInit
  DetailPrint "Closing running NovaFlow Studio instances..."
  nsExec::ExecToLog 'taskkill /F /T /IM "NovaFlow Studio.exe"'
  Sleep 1200
!macroend
