'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { parentDirectoryPath, samePath } from '@/lib/path';
import { files, type DocTreeItem } from '@platform/tauri/client/desktop';
import { subscribeDocumentBufferChanges } from '../store/buffer-registry';
import type { DocumentTitlebarTarget } from './document-titlebar-model';

function formatMetadataTime(timestamp: number | null, language: string): string {
  if (timestamp === null || !Number.isFinite(timestamp)) return '—';
  const date = new Date(timestamp);
  if (language === 'zh-CN') {
    const yearPart = date.getFullYear() === new Date().getFullYear() ? '' : `${date.getFullYear()}年`;
    const monthPart = String(date.getMonth() + 1).padStart(2, '0');
    const dayPart = String(date.getDate()).padStart(2, '0');
    const timePart = new Intl.DateTimeFormat('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(date);
    return `${yearPart}${monthPart}月${dayPart}日 ${timePart}`;
  }
  return new Intl.DateTimeFormat(language, {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}

export function DocumentMetadataFooter({ target }: { target: DocumentTitlebarTarget }) {
  const { t, language } = useI18n();
  const [metadata, setMetadata] = useState<DocTreeItem | null>(null);
  const [loading, setLoading] = useState(true);
  const filePath = target.fileIdentity.path;
  const displayId = target.fileIdentity.displayId;
  const scopePath = target.scopePath ?? '/';

  useEffect(() => {
    let active = true;
    let requestId = 0;
    const directoryPath = parentDirectoryPath(filePath, scopePath);
    const refresh = () => {
      const currentRequest = ++requestId;
      setLoading(true);
      void files.getDirChildren(directoryPath).then((items) => {
        if (!active || requestId !== currentRequest) return;
        setMetadata(items.find((item) => samePath(item.fullPath, filePath)) ?? null);
        setLoading(false);
      }).catch(() => {
        if (active && requestId === currentRequest) {
          setMetadata(null);
          setLoading(false);
        }
      });
    };

    setMetadata(null);
    refresh();
    const unsubscribe = subscribeDocumentBufferChanges((identity, reason) => {
      if (identity.displayId === displayId && reason === 'save_settled') refresh();
    });
    return () => {
      active = false;
      requestId += 1;
      unsubscribe();
    };
  }, [displayId, filePath, scopePath]);

  const createdAt = metadata?.memoCreatedMs ?? metadata?.createdMs ?? null;
  const updatedAt = metadata?.modifiedMs ?? null;

  return (
    <div aria-busy={loading} className="space-y-0.5 px-2 py-1 text-[11px] leading-4 text-[var(--muted-foreground)] opacity-70">
      <MetadataRow label={t('document.metadata.createdAt')} value={formatMetadataTime(createdAt, language)} loading={loading} skeletonWidth="w-24" />
      <MetadataRow label={t('document.metadata.updatedAt')} value={formatMetadataTime(updatedAt, language)} loading={loading} skeletonWidth="w-24" />
    </div>
  );
}

function MetadataRow({
  label,
  value,
  loading,
  skeletonWidth,
}: {
  label: string;
  value: string;
  loading: boolean;
  skeletonWidth: 'w-12' | 'w-24';
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="shrink-0">{label}</span>
      {loading
        ? <span aria-hidden="true" className={`ml-auto h-2.5 animate-pulse rounded bg-[var(--muted)] opacity-[0.55] motion-reduce:animate-none ${skeletonWidth}`} />
        : <span className="min-w-0 flex-1 truncate text-right tabular-nums" title={value}>{value}</span>}
    </div>
  );
}
