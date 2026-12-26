// Exercise the production NSIS hook with Tauri's full executable path argument.
// The fixture runs preflight/result callbacks in .build; it does not install Flowix.
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'

if (process.platform !== 'win32') throw new Error('Windows is required')
const repo = path.resolve(import.meta.dirname, '..')
const build = path.join(repo, '.build')
mkdirSync(build, { recursive: true })
const fixture = mkdtempSync(path.join(build, 'installer-preflight-'))
const attempt = randomUUID()
const install = path.join(fixture, 'install with spaces')
const state = path.join(fixture, 'state')
mkdirSync(install)
mkdirSync(state)
const desktop = path.join(install, 'Flowix test.exe')

const hooks = readFileSync(path.join(repo, 'app/flowix-desktop/nsis/flowix-cli-path.nsh'), 'utf8')
function macro(name) {
  const value = hooks.match(new RegExp(`!macro ${name}\\b[^\\r\\n]*[\\s\\S]*?!macroend`))?.[0]
  if (!value) throw new Error(`Missing production macro: ${name}`)
  return value
}
const nsis = path.join(process.env.LOCALAPPDATA, 'tauri/NSIS/makensis.exe')
const helper = process.env.FLOWIX_INSTALLER_HELPER || path.join(repo, 'app/flowix-desktop/nsis/flowix-installer-helper.exe')
if (!existsSync(nsis) || !existsSync(helper)) throw new Error('Build the Windows installer helper and install Tauri NSIS first')
const harness = path.join(fixture, 'preflight.exe')
const source = path.join(fixture, 'preflight.nsi')
const harnessSource = `Unicode true
RequestExecutionLevel user
SilentInstall silent
!include LogicLib.nsh
!include FileFunc.nsh
Name "Flowix preflight regression check"
OutFile "${harness}"
!define FLOWIX_STATE_DIR "${state}"
!define FLOWIX_HELPER_SOURCE "${helper}"
!define UNINSTKEY "Software\\FlowixTest\\${attempt}"
Var FlowixFreshInstall
Var FlowixSavedOutDir
Var FlowixUpdateAttempt
Var FlowixIsUpdate
Var FlowixInstallerVersion
${macro('FLOWIX_PARSE_UPDATE_MODE')}
${macro('FLOWIX_EXTRACT_HELPER')}
${macro('FLOWIX_RUN_HELPER')}
${macro('FLOWIX_RECORD_UPDATE_RESULT')}
${macro('FLOWIX_LOG')}
${macro('NSIS_HOOK_PREINSTALL').replaceAll('$LOCALAPPDATA', fixture)}
${macro('FLOWIX_CLEAR_STALE_UPDATE')}
${macro('CheckIfAppIsRunning')}
${hooks.match(/Function \.onInstFailed[\s\S]*?FunctionEnd/)[0]}
; Match Tauri's include order: version constants follow the hook callbacks.
!define VERSION "preflight-check"
Section
  StrCpy $INSTDIR "${install}"
  !insertmacro NSIS_HOOK_PREINSTALL
  !insertmacro CheckIfAppIsRunning "$INSTDIR\\Flowix test.exe" "Flowix test"
  !insertmacro FLOWIX_CLEAR_STALE_UPDATE
  !insertmacro FLOWIX_RECORD_UPDATE_RESULT "success" ""
SectionEnd
`
function run(command, args, expectedStatus = 0) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 60000 })
  if (result.error || result.status !== expectedStatus ||
      (command === nsis && /warning 6000:/u.test(`${result.stdout}\n${result.stderr}`))) {
    const logFile = path.join(state, 'app-update.log')
    const log = existsSync(logFile) ? readFileSync(logFile, 'utf8') : ''
    throw new Error(`Preflight check failed (${result.status}): ${result.error ?? ''}\n${result.stdout}\n${result.stderr}\n${log}`)
  }
}
// An empty manual install must not even extract the helper. A residual file
// and /UPDATE must independently force preflight, without a desktop executable.
const logPath = path.join(state, 'app-update.log')
writeFileSync(source, harnessSource.replace('SectionEnd', String.raw`  IfFileExists "$PLUGINSDIR\flowix-installer-helper.exe" 0 +2
  Abort
SectionEnd`))
run(nsis, ['/V2', source])
run(harness, ['/S'])
if (!readFileSync(logPath, 'utf8').includes('preflight-skipped')) throw new Error('Fresh install ran helper')
writeFileSync(source, harnessSource)
run(nsis, ['/V2', source])
const residue = path.join(install, 'residual.dll')
writeFileSync(residue, '')
run(harness, ['/S'])
if (!readFileSync(logPath, 'utf8').includes('preflight-ready')) throw new Error('Partial install skipped preflight')
unlinkSync(residue)
unlinkSync(logPath)
for (const mode of ['quiet', 'passive']) {
  writeFileSync(path.join(state, 'app-update-state.json'), JSON.stringify({
    schema: 1, attempt_id: attempt, target_version: 'preflight-check', status: 'pending', message: null,
  }))
  // Start hidden, then switch NSIS to non-silent for the passive-mode callback.
  // An old IfSilent-based result hook must fail this case.
  const modeSource = harnessSource.replace(
    '!insertmacro FLOWIX_RECORD_UPDATE_RESULT "success" ""',
    `${mode === 'passive' ? 'SetSilent normal' : ''}\n  !insertmacro FLOWIX_RECORD_UPDATE_RESULT "success" ""\n  SetSilent silent`,
  )
  writeFileSync(source, modeSource)
  run(nsis, ['/V2', source])
  run(harness, ['/S', '/UPDATE', `/FLOWIXATTEMPT=${attempt}`])
  const result = JSON.parse(readFileSync(path.join(state, 'app-update-state.json'), 'utf8'))
  if (result.status !== 'success' || result.attempt_id !== attempt) throw new Error(`${mode} result was not recorded`)
}
if (!readFileSync(logPath, 'utf8').includes('preflight-ready')) throw new Error('Empty updater target skipped preflight')
writeFileSync(desktop, '')
// Abort after successful preflight and ensure the real failure callback persists
// the UTF-16 error file without shell quoting or codepage loss.
const failureMessage = '\u6587\u4ef6\u88ab\u5360\u7528 "Flowix test.exe" | retry'
const errorSource = path.join(fixture, 'error-source.txt')
writeFileSync(errorSource, Buffer.from(failureMessage, 'utf16le'))
writeFileSync(path.join(state, 'app-update-state.json'), JSON.stringify({
  schema: 1, attempt_id: attempt, target_version: 'preflight-check', status: 'pending', message: null,
}))
writeFileSync(source, harnessSource.replace(
  '!insertmacro FLOWIX_RECORD_UPDATE_RESULT "success" ""',
  `CopyFiles /SILENT "${errorSource}" "$PLUGINSDIR\\flowix-error.txt"\n  Abort`,
))
run(nsis, ['/V2', source])
run(harness, ['/S', '/UPDATE', `/FLOWIXATTEMPT=${attempt}`], 1)
const failure = JSON.parse(readFileSync(path.join(state, 'app-update-state.json'), 'utf8'))
if (failure.status !== 'failed' || failure.message !== failureMessage) throw new Error('Failure callback lost the original error')
// A failure before CheckIfAppIsRunning has no captured package VERSION yet.
// It must still record a failure for this exact attempt, never claim success.
writeFileSync(path.join(state, 'app-update-state.json'), JSON.stringify({
  schema: 1, attempt_id: attempt, target_version: 'preflight-check', status: 'pending', message: null,
}))
writeFileSync(source, harnessSource.replace(/Section\n[\s\S]*?SectionEnd/, 'Section\n  Abort\nSectionEnd'))
run(nsis, ['/V2', source])
run(harness, ['/S', '/UPDATE', `/FLOWIXATTEMPT=${attempt}`], 1)
if (JSON.parse(readFileSync(path.join(state, 'app-update-state.json'), 'utf8')).status !== 'failed') throw new Error('Early failure was not recorded')

// An installed older app supplies only the two legacy markers and no UUID.
unlinkSync(path.join(state, 'app-update-state.json'))
writeFileSync(path.join(state, 'app-update-target.txt'), 'preflight-check')
writeFileSync(path.join(state, 'app-update-result.txt'), 'pending|preflight-check')
writeFileSync(source, harnessSource)
run(nsis, ['/V2', source])
run(harness, ['/S', '/UPDATE'])
if (!readFileSync(path.join(state, 'app-update-result.txt'), 'utf8').startsWith('success|')) throw new Error('Legacy client result was not preserved')
// Successful manual installs clear both protocol versions using the same runner.
writeFileSync(source, harnessSource)
run(nsis, ['/V2', source])
run(harness, ['/S'])
for (const name of ['app-update-state.json', 'app-update-target.txt', 'app-update-result.txt']) {
  if (existsSync(path.join(state, name))) throw new Error(`Manual-install cleanup left ${name}`)
}
const log = readFileSync(path.join(state, 'app-update.log'), 'utf8')
if (!log.includes('preflight-ready') || log.includes('preflight-failed')) throw new Error(log)
// Redirect every registry operation to a disposable key. Execute the removal
// macro as installer code so the test waits for it without uninstaller relaunch.
const testKey = `Software\\FlowixTest\\${attempt}`
const environmentKey = `${testKey}\\Environment`
const classesKey = `${testKey}\\Classes`
const pathHarness = String.raw`Unicode true
RequestExecutionLevel user
SilentInstall silent
!include LogicLib.nsh
!include StrFunc.nsh
${'${StrLoc}'}
Name "Flowix PATH regression check"
OutFile "${harness}"
!define FLOWIX_CLI_BIN_DIR "${install}\bin"
!define FLOWIX_ENV_KEY "${environmentKey}"
!define FLOWIX_CLASSES_KEY "${classesKey}"
!define FLOWIX_PATH_KEY "${testKey}"
!define FLOWIX_STATE_DIR "${state}"
Var UpdateMode
${macro('FLOWIX_LOG')}
!macro FLOWIX_BROADCAST_ENVIRONMENT_CHANGE
!macroend
${macro('FLOWIX_ADD_CLI_TO_USER_PATH')}
${macro('FLOWIX_REMOVE_CLI_FROM_USER_PATH').replace('UnStrLoc', 'StrLoc')}
!macro UPDATEFILEASSOC
!macroend
${macro('FLOWIX_READ_ASSOCIATION')}
${hooks.match(/Function FlowixMigrateExtension[\s\S]*?FunctionEnd/)[0]}
${macro('FLOWIX_REMOVE_LEGACY_DOCUMENT_ASSOCIATION')}
${macro('FLOWIX_CLEANUP_LEGACY_DOCUMENT_ASSOCIATIONS')}
${macro('FLOWIX_MIGRATE_ASSOCIATIONS')}
; Simulate a denied registry write without changing the workstation's ACLs.
${macro('FLOWIX_REMOVE_CLI_FROM_USER_PATH')
  .replace('FLOWIX_REMOVE_CLI_FROM_USER_PATH', 'TEST_DENIED_PATH_WRITE')
  .replace('UnStrLoc', 'StrLoc')
  .replace(/WriteReg(?:Expand)?Str HKCU .*/g, 'SetErrors')}
Function DeniedWrite
  !insertmacro TEST_DENIED_PATH_WRITE
FunctionEnd
Function Migrate
  !insertmacro FLOWIX_MIGRATE_ASSOCIATIONS
FunctionEnd
Function AddPath
  !insertmacro FLOWIX_ADD_CLI_TO_USER_PATH
FunctionEnd
Function RemovePath
  !insertmacro FLOWIX_REMOVE_CLI_FROM_USER_PATH
FunctionEnd
Section
  StrCpy $UpdateMode 0
  WriteRegExpandStr HKCU "${environmentKey}" "Path" "C:\existing"
  Call AddPath
  Call AddPath
  ReadRegStr $0 HKCU "${environmentKey}" "Path"
  StrCmp $0 "C:\existing;${install}\bin" 0 failed
  WriteRegExpandStr HKCU "${environmentKey}" "Path" "$0;C:\later"
  StrCpy $UpdateMode 1
  Call RemovePath
  ReadRegStr $0 HKCU "${environmentKey}" "Path"
  StrCmp $0 "C:\existing;${install}\bin;C:\later" 0 failed
  StrCpy $UpdateMode 0
  Call RemovePath
  ReadRegStr $0 HKCU "${environmentKey}" "Path"
  StrCmp $0 "C:\existing;C:\later" 0 failed
  WriteRegExpandStr HKCU "${environmentKey}" "Path" "${install}\bin"
  Call AddPath
  Call RemovePath
  ReadRegStr $0 HKCU "${environmentKey}" "Path"
  StrCmp $0 "${install}\bin" 0 failed

  ; Unsupported data must survive, including the ownership marker for retry.
  WriteRegStr HKCU "${testKey}" "AddedPath" "${install}\bin"
  WriteRegExpandStr HKCU "${environmentKey}" "Path" "C:\existing;${install}\bin"
  Call DeniedWrite
  ReadRegStr $0 HKCU "${testKey}" "AddedPath"
  StrCmp $0 "${install}\bin" 0 failed
  ReadRegStr $0 HKCU "${environmentKey}" "Path"
  StrCmp $0 "C:\existing;${install}\bin" 0 failed
  WriteRegBin HKCU "${environmentKey}" "Path" 010203
  Call RemovePath
  ReadRegStr $0 HKCU "${testKey}" "AddedPath"
  StrCmp $0 "${install}\bin" 0 failed
  WriteRegStr HKCU "${environmentKey}" "Path" "${install}\bin;;%USERPROFILE%\Tools;${install}\bin-old;"
  Call RemovePath
  ReadRegStr $0 HKCU "${environmentKey}" "Path"
  StrCmp $0 ";%USERPROFILE%\Tools;${install}\bin-old;" 0 failed
  ReadRegStr $0 HKCU "${testKey}" "AddedPath"
  StrCmp $0 "" 0 failed
  WriteRegStr HKCU "${testKey}" "AddedPath" "${install}\bin"
  Call RemovePath
  ReadRegStr $0 HKCU "${environmentKey}" "Path"
  StrCmp $0 ";%USERPROFILE%\Tools;${install}\bin-old;" 0 failed
  ReadRegStr $0 HKCU "${testKey}" "AddedPath"
  StrCmp $0 "" 0 failed

  ; Simulate an interrupted legacy uninstall with no class key. Preserve
  ; user overrides and retry an unreadable backup before marking success.
  SetRegView 64
  WriteRegStr HKCU "${classesKey}\.txt" "" "Flowix Document"
  WriteRegBin HKCU "${classesKey}\.txt" "Flowix Document_backup" 010203
  WriteRegStr HKCU "${classesKey}\.csv" "" "UserChoice"
  WriteRegStr HKCU "${classesKey}\.csv" "Flowix Document_backup" "OldChoice"
  WriteRegStr HKCU "${classesKey}\.json" "" "Flowix Document"
  Call Migrate
  ReadRegDWORD $0 HKCU "${testKey}" "AssociationMigrationVersion"
  StrCmp $0 1 failed
  ReadRegStr $0 HKCU "${classesKey}\.txt" ""
  StrCmp $0 "Flowix Document" 0 failed
  WriteRegStr HKCU "${classesKey}\.txt" "Flowix Document_backup" "TextEditor"
  Call Migrate
  ReadRegDWORD $0 HKCU "${testKey}" "AssociationMigrationVersion"
  StrCmp $0 1 0 failed
  ReadRegStr $0 HKCU "${classesKey}\.txt" ""
  StrCmp $0 "TextEditor" 0 failed
  ReadRegStr $0 HKCU "${classesKey}\.csv" ""
  StrCmp $0 "UserChoice" 0 failed
  ReadRegStr $0 HKCU "${classesKey}\.json" ""
  StrCmp $0 "" 0 failed
  WriteRegStr HKCU "${classesKey}\.txt" "Flowix Document_backup" "SkipProbe"
  Call Migrate
  ReadRegStr $0 HKCU "${classesKey}\.txt" "Flowix Document_backup"
  StrCmp $0 "SkipProbe" 0 failed
  WriteRegStr HKCU "${classesKey}\Flowix Document" "" "Legacy"
  Call Migrate
  ReadRegStr $0 HKCU "${classesKey}\Flowix Document" ""
  StrCmp $0 "" done
failed:
  SetErrorLevel 1
done:
  DeleteRegKey HKCU "${testKey}"
SectionEnd`
writeFileSync(source, pathHarness)
run(nsis, ['/V2', source])
run(harness, ['/S'])
console.log('Verified fresh install without helper extraction, residual files, production NSIS preflight, full paths with spaces, quiet/passive results, early/Unicode failures, legacy compatibility, manual-install cleanup, PATH ownership, and association migration.')
console.log(`Fixture and log: ${fixture}`)
