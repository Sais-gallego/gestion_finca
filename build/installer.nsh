; Instalador optimizado — sin contraseña y con cierre automático de versión previa
!ifndef BUILD_UNINSTALLER
  !macro customInit
    nsExec::ExecToLog 'taskkill /F /IM "Finca Cafetera.exe" /T'
  !macroend
!endif
