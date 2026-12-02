import { useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { boot } from '@platform/tauri/client';
import { Button } from '@shared/ui/button';
import { useWorkspaceStartupStore } from '@/lib/store/workspace-startup-store';

interface NativeStartupStatus {
  phase: string;
  stage: string;
  step: string;
  error: string | null;
}

interface WorkspaceStartupStatus {
  status: string;
  error: string | null;
}

/**
 * Collapsed diagnostics for a startup failure.
 *
 * The main sentence says what failed in plain words; the backend string is only
 * reachable behind "查看详情" / "复制诊断信息", so a user who cannot start the app
 * is not greeted by raw io/tauri text.
 */
function StartupErrorDetails({ detail }: { detail: string }) {
  const { t } = useI18n();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <details className="w-full text-left">
      <summary className="cursor-pointer text-center text-xs text-[var(--muted-foreground)] opacity-80 hover:opacity-100">
        {t('error.details')}
      </summary>
      <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-[var(--muted)] p-3 text-xs text-[var(--muted-foreground)]">
        {detail}
      </pre>
      <button
        type="button"
        className="mt-2 text-xs text-[var(--muted-foreground)] underline underline-offset-2 hover:text-[var(--foreground)]"
        onClick={() => {
          void navigator.clipboard.writeText(detail)
            .then(() => setCopyState('copied'), () => setCopyState('failed'));
        }}
      >
        {t(copyState === 'copied'
          ? 'error.diagnosticsCopied'
          : copyState === 'failed' ? 'error.diagnosticsCopyFailed' : 'error.copyDiagnostics')}
      </button>
    </details>
  );
}

/**
 * Full-viewport failure overlay for native and workspace startup errors,
 * with the corresponding retry actions. Kept outside the business barrier so
 * it renders even while the rest of the layout is inert.
 */
export function MainLayoutStartupFailureOverlay({
  startupStatus,
  workspaceStartup,
}: {
  startupStatus: NativeStartupStatus;
  workspaceStartup: WorkspaceStartupStatus;
}) {
  const { t } = useI18n();
  return (
    <div className="absolute inset-0 z-[100] flex items-center justify-center bg-[var(--frame-bg)]">
      {startupStatus.phase === 'failed' ? (
        <div className="flex max-w-md flex-col items-center gap-3 px-6 text-center text-sm text-[var(--muted-foreground)]" role="alert">
          {t(startupStatus.stage === 'workspacePreparation'
            ? 'memo.navigation.workspacePreparationFailed'
            : 'memo.navigation.startupMigrationFailed')}
          {startupStatus.error && <StartupErrorDetails detail={startupStatus.error} />}
          <Button size="sm" className="rounded-lg" onClick={() => {
            void boot.retryStartup().then(() => window.location.reload()).catch((error) => {
              useWorkspaceStartupStore.setState({ nativeError: String(error) });
            });
          }}>{t('error.retry')}</Button>
        </div>
      ) : (
        <div className="flex max-w-md flex-col items-center gap-3 px-6 text-center" role="alert">
          <span className="text-sm text-[var(--muted-foreground)]">{t(workspaceStartup.status === 'failed'
            ? 'memo.navigation.workspacePreparationFailed'
            : 'memo.list.loadFailed')}</span>
          {workspaceStartup.error && <StartupErrorDetails detail={workspaceStartup.error} />}
          <Button size="sm" className="rounded-lg" onClick={() => window.location.reload()}>{t('error.retry')}</Button>
        </div>
      )}
    </div>
  );
}
