!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.png\shell\Peel" "" "Remove background with Peel"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.png\shell\Peel" "Icon" "$INSTDIR\Peel.exe"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.png\shell\Peel\command" "" '"$INSTDIR\Peel.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.jpg\shell\Peel" "" "Remove background with Peel"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.jpg\shell\Peel" "Icon" "$INSTDIR\Peel.exe"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.jpg\shell\Peel\command" "" '"$INSTDIR\Peel.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.jpeg\shell\Peel" "" "Remove background with Peel"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.jpeg\shell\Peel" "Icon" "$INSTDIR\Peel.exe"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.jpeg\shell\Peel\command" "" '"$INSTDIR\Peel.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.webp\shell\Peel" "" "Remove background with Peel"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.webp\shell\Peel" "Icon" "$INSTDIR\Peel.exe"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.webp\shell\Peel\command" "" '"$INSTDIR\Peel.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.bmp\shell\Peel" "" "Remove background with Peel"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.bmp\shell\Peel" "Icon" "$INSTDIR\Peel.exe"
  WriteRegStr HKCU "Software\Classes\SystemFileAssociations\.bmp\shell\Peel\command" "" '"$INSTDIR\Peel.exe" "%1"'
!macroend
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.png\shell\Peel"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.jpg\shell\Peel"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.jpeg\shell\Peel"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.webp\shell\Peel"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.bmp\shell\Peel"
!macroend
