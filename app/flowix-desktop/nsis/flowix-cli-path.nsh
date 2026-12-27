!define FLOWIX_STATE_DIR "$LOCALAPPDATA\FlowixData"
!define FLOWIX_CLI_BIN_DIR "$LOCALAPPDATA\Flowix\bin"
!define FLOWIX_CLI_SHIM "${FLOWIX_CLI_BIN_DIR}\flowix.cmd"
!define FLOWIX_LEGACY_CLI_SHIM "${FLOWIX_CLI_BIN_DIR}\flowix-cli.cmd"
!define FLOWIX_HELPER_SOURCE "${__FILEDIR__}\flowix-installer-helper.exe"
!define FLOWIX_ENV_KEY "Environment"
!define FLOWIX_PATH_KEY "Software\Flowix\Installer"
!define FLOWIX_CLASSES_KEY "Software\Classes"
${UnStrLoc}
Var FlowixFreshInstall
Var FlowixSavedOutDir
Var FlowixUpdateAttempt
Var FlowixIsUpdate
Var FlowixInstallerVersion

!macro FLOWIX_BROADCAST_ENVIRONMENT_CHANGE
  System::Call 'user32::SendMessageTimeout(i 0xffff, i 0x001A, i 0, t "Environment", i 0, i 5000, *i .r0)'
!macroend

!macro FLOWIX_LOG message
  CreateDirectory "${FLOWIX_STATE_DIR}"
  FileOpen $R9 "${FLOWIX_STATE_DIR}\app-update.log" a
  ${If} $R9 != ""
    FileSeek $R9 0 END
    FileWrite $R9 "install=$INSTDIR ${message}$\r$\n"
    FileClose $R9
  ${EndIf}
!macroend

!macro FLOWIX_PARSE_UPDATE_MODE
  StrCpy $FlowixIsUpdate 0
  ClearErrors
  ${GetOptions} $CMDLINE "/UPDATE" $0
  ${IfNot} ${Errors}
    StrCpy $FlowixIsUpdate 1
  ${EndIf}
  ClearErrors
!macroend

!macro FLOWIX_RECORD_UPDATE_RESULT result message
  ; /UPDATE identifies updater installs in quiet and passive modes alike.
  !insertmacro FLOWIX_PARSE_UPDATE_MODE
  ${If} $FlowixIsUpdate = 1
    StrCpy $FlowixUpdateAttempt ""
    ${GetOptions} $CMDLINE "/FLOWIXATTEMPT=" $FlowixUpdateAttempt
    ClearErrors
    !insertmacro FLOWIX_RUN_HELPER "record-update" '--state-dir "${FLOWIX_STATE_DIR}" --version "$FlowixInstallerVersion" --attempt-id "$FlowixUpdateAttempt" --status "${result}" --message "${message}" --message-file "$PLUGINSDIR\flowix-error.txt"'
  ${EndIf}
!macroend

; All helper operations share extraction, logging, and exit-code handling.
; $1 is the operation's result; preflight alone adds retry/abort behavior.
!macro FLOWIX_RUN_HELPER operation arguments
  !insertmacro FLOWIX_EXTRACT_HELPER
  nsExec::ExecToLog '"$PLUGINSDIR\flowix-installer-helper.exe" ${operation} ${arguments} --source nsis --log "${FLOWIX_STATE_DIR}\app-update.log"'
  Pop $1
  ${If} $1 != 0
    !insertmacro FLOWIX_LOG "helper-failed command=${operation} exit=$1"
  ${EndIf}
!macroend

!macro FLOWIX_EXTRACT_HELPER
  InitPluginsDir
  ${IfNot} ${FileExists} "$PLUGINSDIR\flowix-installer-helper.exe"
    StrCpy $FlowixSavedOutDir $OUTDIR
    SetOutPath "$PLUGINSDIR"
    File /oname=flowix-installer-helper.exe "${FLOWIX_HELPER_SOURCE}"
    SetOutPath "$FlowixSavedOutDir"
  ${EndIf}
!macroend

; Tauri calls this for install and uninstall. Its default Restart Manager
; shutdown is replaced with cooperative app exit and product-owned CLI cleanup.
; Keep this adapter thin and exercise it when upgrading the Tauri template.
!ifmacrondef CheckIfAppIsRunning
  !error "Tauri CheckIfAppIsRunning macro is missing; review installer integration before upgrading Tauri."
!endif
!macroundef CheckIfAppIsRunning
!macro CheckIfAppIsRunning executablePath productName
  ; VERSION is declared after the hook include in Tauri's template. Capture it
  ; at the call site, rather than expanding it in the early .onInstFailed body.
  StrCpy $FlowixInstallerVersion "${VERSION}"
  ; Tauri passes $INSTDIR\<binary>.exe. The helper deliberately accepts only
  ; a filename under --target, so normalize the template argument here.
  ${GetFileName} "${executablePath}" $R8
  ; Only PREINSTALL can opt out. Uninstall always runs the shared preflight.
  ${If} $FlowixFreshInstall == 1
    !insertmacro FLOWIX_LOG "preflight-skipped reason=empty-directory"
    Goto flowix_preflight_done
  ${EndIf}
flowix_preflight_retry:
  !insertmacro FLOWIX_RUN_HELPER "prepare" '--target "$INSTDIR" --main-executable "$R8" --timeout-ms 30000 --interval-ms 200 --error-file "$PLUGINSDIR\flowix-error.txt"'
  ${If} $1 != 0
    StrCpy $2 "Flowix could not prepare installation. See ${FLOWIX_STATE_DIR}\app-update.log."
    ClearErrors
    FileOpen $0 "$PLUGINSDIR\flowix-error.txt" r
    ${IfNot} ${Errors}
      FileReadUTF16LE $0 $2
      FileClose $0
    ${EndIf}
    !insertmacro FLOWIX_LOG "preflight-failed exit=$1 reason=$2"
    ${IfNot} ${Silent}
      ; Passive mode shows progress but must not open a retry/cancel dialog.
      ClearErrors
      ${GetOptions} $CMDLINE "/P" $0
      ${If} ${Errors}
        MessageBox MB_ICONEXCLAMATION|MB_RETRYCANCEL|MB_DEFBUTTON2 "$2" IDRETRY flowix_preflight_retry
      ${EndIf}
    ${EndIf}
    SetErrorLevel 1
    Abort
  ${EndIf}
flowix_preflight_done:
  ClearErrors
!macroend

; Tauri owns .onInstSuccess. Extraction failures also reach this callback.
Function .onInstFailed
  !insertmacro FLOWIX_LOG "installation-failed"
  !insertmacro FLOWIX_RECORD_UPDATE_RESULT "failed" "Installation failed. Check the installer log and run setup again."
  SetErrorLevel 1
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  ; Tauri has already created $INSTDIR. Keep repairs, partial installs and
  ; updater runs on the safe path even when the main executable is missing.
  StrCpy $FlowixFreshInstall 0
  !insertmacro FLOWIX_PARSE_UPDATE_MODE
  ReadRegStr $0 SHCTX "${UNINSTKEY}" "UninstallString"
  ${If} $FlowixIsUpdate == 0
  ${AndIf} $0 == ""
    StrCpy $0 $INSTDIR
    System::Call 'shlwapi::PathIsDirectoryEmptyW(w r0) i.r0'
    StrCpy $FlowixFreshInstall $0
  ${EndIf}
  ClearErrors
  ; An older app updater wrote these markers beside its executable. Adopt only
  ; its update status, never its program directory or user data.
  ${If} $FlowixIsUpdate = 1
  ${AndIfNot} ${FileExists} "${FLOWIX_STATE_DIR}\app-update-target.txt"
  ${AndIf} ${FileExists} "$LOCALAPPDATA\Flowix\app-update-target.txt"
    CreateDirectory "${FLOWIX_STATE_DIR}"
    CopyFiles /SILENT "$LOCALAPPDATA\Flowix\app-update-target.txt" "${FLOWIX_STATE_DIR}\app-update-target.txt"
  ${EndIf}
!macroend

!macro FLOWIX_ADD_CLI_TO_USER_PATH
  ; ReadRegStr returns an empty string for both missing and oversized values.
  ; Only create a new value if Windows confirms ERROR_FILE_NOT_FOUND.
  ClearErrors
  ReadRegStr $0 HKCU "${FLOWIX_ENV_KEY}" "Path"
  ${If} ${Errors}
    System::Call 'advapi32::RegGetValueW(p 0x80000001, w "${FLOWIX_ENV_KEY}", w "Path", i 0x10000006, p 0, p 0, p 0) i.r1'
    ${If} $1 != 2
      Goto flowix_path_skip
    ${EndIf}
  ${EndIf}
  StrLen $1 $0
  StrLen $2 "${FLOWIX_CLI_BIN_DIR}"
  IntOp $1 $1 + $2
  IntOp $1 $1 + 3
  ${If} $1 >= ${NSIS_MAX_STRLEN}
    Goto flowix_path_skip
  ${EndIf}
  ${StrLoc} $1 ";$0;" ";${FLOWIX_CLI_BIN_DIR};" ">"
  ${If} $1 == ""
    ${If} $0 == ""
      StrCpy $0 "${FLOWIX_CLI_BIN_DIR}"
    ${Else}
      StrCpy $0 "$0;${FLOWIX_CLI_BIN_DIR}"
    ${EndIf}
    ClearErrors
    WriteRegExpandStr HKCU "${FLOWIX_ENV_KEY}" "Path" "$0"
    ${IfNot} ${Errors}
      WriteRegStr HKCU "${FLOWIX_PATH_KEY}" "AddedPath" "${FLOWIX_CLI_BIN_DIR}"
      !insertmacro FLOWIX_BROADCAST_ENVIRONMENT_CHANGE
    ${EndIf}
  ${EndIf}
  Goto flowix_path_done
flowix_path_skip:
  !insertmacro FLOWIX_LOG "cli-path-skipped reason=unreadable-or-too-long"
flowix_path_done:
  ClearErrors
!macroend

!macro FLOWIX_REMOVE_CLI_FROM_USER_PATH
  ReadRegStr $1 HKCU "${FLOWIX_PATH_KEY}" "AddedPath"
  StrCmp $1 "${FLOWIX_CLI_BIN_DIR}" 0 flowix_remove_done
  StrCmp $UpdateMode 1 flowix_remove_done

  ; Read the raw value into a bounded buffer. A size-only RegGetValueW query
  ; can include an extra terminator for REG_EXPAND_SZ; use the actual read size.
  ; Only ERROR_FILE_NOT_FOUND proves absence; oversized values remain untouched.
  IntOp $6 ${NSIS_MAX_STRLEN} * 2
  System::Call 'advapi32::RegGetValueW(p 0x80000001, w "${FLOWIX_ENV_KEY}", w "Path", i 0x10000006, *i .r5, w .r0, *i r6r6) i.r7'
  StrCmp $7 2 flowix_remove_confirmed
  StrCmp $7 0 0 flowix_remove_retry
  StrLen $2 $0
  IntOp $3 $2 + 1
  IntOp $3 $3 * 2
  StrCmp $3 $6 0 flowix_remove_retry
  IntOp $2 $2 + 2
  ${If} $2 >= ${NSIS_MAX_STRLEN}
    Goto flowix_remove_retry
  ${EndIf}
  ${UnStrLoc} $2 ";$0;" ";$1;" ">"
  StrCmp $2 "" flowix_remove_confirmed

  ; Remove one whole entry and one delimiter. Preserve all other text verbatim.
  StrCpy $8 $0
  StrLen $3 $1
  IntOp $3 $3 + $2
  StrCpy $4 $0 "" $3
  ${If} $2 == 0
    StrCpy $0 $4 "" 1
  ${Else}
    IntOp $2 $2 - 1
    StrCpy $0 $0 $2
    StrCpy $0 "$0$4"
  ${EndIf}
  ClearErrors
  ReadRegStr $9 HKCU "${FLOWIX_ENV_KEY}" "Path"
  IfErrors flowix_remove_retry
  StrCmpS $9 $8 0 flowix_remove_retry
  ${If} $5 == 1
    WriteRegStr HKCU "${FLOWIX_ENV_KEY}" "Path" "$0"
  ${Else}
    WriteRegExpandStr HKCU "${FLOWIX_ENV_KEY}" "Path" "$0"
  ${EndIf}
  IfErrors flowix_remove_retry
  !insertmacro FLOWIX_BROADCAST_ENVIRONMENT_CHANGE
flowix_remove_confirmed:
  DeleteRegValue HKCU "${FLOWIX_PATH_KEY}" "AddedPath"
  DeleteRegKey /ifempty HKCU "${FLOWIX_PATH_KEY}"
  Goto flowix_remove_done
flowix_remove_retry:
  !insertmacro FLOWIX_LOG "cli-path-cleanup-deferred"
flowix_remove_done:
  ClearErrors
!macroend

; Missing values are normal. Access errors and oversized backups must leave
; the migration pending, with the original backup intact for the next install.
!macro FLOWIX_READ_ASSOCIATION name output
  ClearErrors
  StrCpy $R5 0
  ReadRegStr ${output} SHCTX "$R2" "${name}"
  ${If} ${Errors}
    System::Call 'advapi32::RegGetValueW(p R3, w R2, w "${name}", i 0x10010006, p 0, p 0, p 0) i.R5'
    StrCmp $R5 2 0 migration_failed
    ClearErrors
  ${EndIf}
!macroend

Function FlowixMigrateExtension
  !insertmacro FLOWIX_READ_ASSOCIATION "" $R0
  !insertmacro FLOWIX_READ_ASSOCIATION "Flowix Document_backup" $R1
  ${If} $R0 == "Flowix Document"
    ${If} $R1 == ""
      DeleteRegValue SHCTX "$R2" ""
    ${Else}
      WriteRegStr SHCTX "$R2" "" "$R1"
    ${EndIf}
    IfErrors migration_failed
  ${EndIf}
  ; An absent backup needs no deletion. A present empty backup still does.
  ${If} $R5 != 2
    DeleteRegValue SHCTX "$R2" "Flowix Document_backup"
    IfErrors migration_failed
  ${EndIf}
  Return
migration_failed:
  StrCpy $R4 1
FunctionEnd

!macro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION extension
  StrCpy $R2 "${FLOWIX_CLASSES_KEY}\.${extension}"
  Call FlowixMigrateExtension
!macroend

!macro FLOWIX_CLEANUP_LEGACY_DOCUMENT_ASSOCIATIONS
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "txt"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "csv"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "json"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "yaml"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "yml"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "toml"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "xml"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "html"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "htm"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "css"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "js"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "jsx"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "ts"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "tsx"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "py"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "rs"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "go"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "java"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "c"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "cpp"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "h"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "sh"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "pdf"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "doc"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "docx"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "xls"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "xlsx"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "ppt"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "pptx"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "odt"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "ods"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "png"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "jpg"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "jpeg"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "gif"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "webp"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "svg"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "bmp"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "ico"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "tif"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "tiff"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "heic"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "mp4"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "webm"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "mov"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "avi"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "mkv"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "mp3"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "wav"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "ogg"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "flac"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "zip"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "rar"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "7z"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "tar"
  !insertmacro FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION "gz"
!macroend

; Windows takes a file's icon from Software\Classes\<class>\DefaultIcon, and the
; Tauri NSIS template writes every association as
; "$INSTDIR\${MAINBINARYNAME}.exe,0" (tauri-bundler nsis/installer.nsi, "Create
; file associations"), so .md would inherit the application icon. The template
; has no per-extension icon field, so the value is rewritten here from
; NSIS_HOOK_POSTINSTALL — that runs right after the class was created in the
; same install, which is why matching on the class name is safe. SHCTX keeps
; the write in the same hive APP_ASSOCIATE used (per-user or per-machine).
;
; Keep FLOWIX_MARKDOWN_CLASS in sync with bundle.fileAssociations[].name in
; tauri.conf.json. Renaming it there silently drops the custom icon (Explorer
; then shows the exe icon again) and logs "document-icon-skipped".
!define FLOWIX_MARKDOWN_CLASS "Markdown Document"
!define FLOWIX_DOCUMENT_ICON "$INSTDIR\md.ico"

!macro FLOWIX_SET_DOCUMENT_ICON extension
  ReadRegStr $R0 SHCTX "Software\Classes\.${extension}" ""
  ${If} $R0 == "${FLOWIX_MARKDOWN_CLASS}"
    WriteRegStr SHCTX "Software\Classes\$R0\DefaultIcon" "" `"${FLOWIX_DOCUMENT_ICON}",0`
    StrCpy $R2 1
  ${EndIf}
!macroend

!macro FLOWIX_APPLY_DOCUMENT_ICON
  ${IfNot} ${FileExists} "${FLOWIX_DOCUMENT_ICON}"
    !insertmacro FLOWIX_LOG "document-icon-skipped reason=missing-ico"
  ${Else}
    StrCpy $R2 0
    !insertmacro FLOWIX_SET_DOCUMENT_ICON "md"
    !insertmacro FLOWIX_SET_DOCUMENT_ICON "markdown"
    ${If} $R2 == 1
      ; Explorer caches per-extension icons; without the shell notification the
      ; new artwork only shows up after a reboot.
      !insertmacro UPDATEFILEASSOC
      !insertmacro FLOWIX_LOG "document-icon-applied"
    ${Else}
      !insertmacro FLOWIX_LOG "document-icon-skipped reason=unexpected-class"
    ${EndIf}
  ${EndIf}
!macroend

!macro FLOWIX_CLEAR_STALE_UPDATE
  ; Manual installs clear stale updater status without emitting a toast.
  !insertmacro FLOWIX_PARSE_UPDATE_MODE
  ${If} $FlowixIsUpdate != 1
    ${If} ${FileExists} "${FLOWIX_STATE_DIR}\app-update-state.json"
    ${OrIf} ${FileExists} "${FLOWIX_STATE_DIR}\app-update-target.txt"
    ${OrIf} ${FileExists} "${FLOWIX_STATE_DIR}\app-update-result.txt"
      !insertmacro FLOWIX_RUN_HELPER "clear-update" '--state-dir "${FLOWIX_STATE_DIR}"'
    ${EndIf}
  ${EndIf}
!macroend

!macro FLOWIX_MIGRATE_ASSOCIATIONS
  ; Match Tauri's SHCTX and 64-bit view. An old build can recreate the
  ; class after migration, so check for it even when the version is current.
  StrCpy $R3 0x80000001
  ${If} ${ShellVarContextAll}
    StrCpy $R3 0x80000002
  ${EndIf}
  System::Call 'advapi32::RegOpenKeyExW(p R3, w "${FLOWIX_CLASSES_KEY}\Flowix Document", i 0, i 0x20119, *p .R6) i.R7'
  ${If} $R7 == 0
    System::Call 'advapi32::RegCloseKey(p R6)'
  ${ElseIf} $R7 != 2
    Goto flowix_migration_retry
  ${EndIf}
  ClearErrors
  ReadRegDWORD $R0 SHCTX "${FLOWIX_PATH_KEY}" "AssociationMigrationVersion"
  ${IfNot} ${Errors}
  ${AndIf} $R0 >= 1
  ${AndIf} $R7 == 2
    Goto flowix_migration_done
  ${EndIf}
  StrCpy $R4 0
  !insertmacro FLOWIX_CLEANUP_LEGACY_DOCUMENT_ASSOCIATIONS
  StrCmp $R4 0 0 flowix_migration_retry
  ClearErrors
  ${If} $R7 == 0
    DeleteRegKey SHCTX "${FLOWIX_CLASSES_KEY}\Flowix Document"
    IfErrors flowix_migration_retry
  ${EndIf}
  !insertmacro UPDATEFILEASSOC
  ClearErrors
  WriteRegDWORD SHCTX "${FLOWIX_PATH_KEY}" "AssociationMigrationVersion" 1
  IfErrors flowix_migration_retry flowix_migration_done
flowix_migration_retry:
  !insertmacro FLOWIX_LOG "association-migration-deferred"
flowix_migration_done:
  ClearErrors
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro FLOWIX_MIGRATE_ASSOCIATIONS
  !insertmacro FLOWIX_APPLY_DOCUMENT_ICON
  !insertmacro FLOWIX_CLEAR_STALE_UPDATE
  CreateDirectory "${FLOWIX_CLI_BIN_DIR}"
  Delete "${FLOWIX_LEGACY_CLI_SHIM}"
  FileOpen $0 "${FLOWIX_CLI_SHIM}" w
  ${If} $0 != ""
    FileWrite $0 "@echo off$\r$\n"
    FileWrite $0 "$\"$INSTDIR\flowix-cli.exe$\" %*$\r$\n"
    FileClose $0
    !insertmacro FLOWIX_ADD_CLI_TO_USER_PATH
  ${EndIf}
  !insertmacro FLOWIX_LOG "installation-complete"
  !insertmacro FLOWIX_RECORD_UPDATE_RESULT "success" ""
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro FLOWIX_REMOVE_CLI_FROM_USER_PATH
  Delete "${FLOWIX_CLI_SHIM}"
  Delete "${FLOWIX_LEGACY_CLI_SHIM}"
  RMDir "${FLOWIX_CLI_BIN_DIR}"
  ; Runtime data and old recovery folders belong to the user.
!macroend
