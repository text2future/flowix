import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ContentIcon } from '@features/content/public/content-api';
import { treeEntryPresentation } from '@features/content/public/tree-entry-api';
import { useI18n } from '@/lib/i18n';
import { files, type DocTreeItem } from '@platform/tauri/client';
import { requestMediaPreview } from './media-preview-tasks';
import { cn } from '@/lib/utils';

const backgroundSheet = cn(
  'absolute inset-x-[9%] h-[68%] rounded-xl border border-[var(--border)] bg-[var(--document-bg)] shadow-sm',
  'motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out motion-safe:group-hover:scale-x-[0.975]',
);

function FolderCover() {
  const id = useId();
  return <svg aria-hidden="true" viewBox="0 0 200 116" preserveAspectRatio="none"
    className="pointer-events-none absolute inset-x-0 bottom-0 h-[48%] w-full">
    <defs>
      <linearGradient id={`${id}-fill`} x2="0" y2="1">
        <stop stopColor="var(--document-bg)" stopOpacity=".78" />
        <stop offset=".24" stopColor="var(--document-bg)" stopOpacity=".93" />
        <stop offset=".48" stopColor="var(--document-bg)" />
        <stop offset="1" stopColor="color-mix(in srgb, var(--foreground) 2%, var(--document-bg))" />
      </linearGradient>
      <linearGradient id={`${id}-edge`} x2="0" y2="1">
        <stop stopColor="color-mix(in srgb, white 32%, var(--document-bg))" />
        <stop offset=".35" stopColor="var(--border)" />
      </linearGradient>
    </defs>
    <path d="M.5 16Q.5 1 16 1H75C93 1 93 12 112 12H184Q199.5 12 199.5 28V99Q199.5 115.5 183 115.5H17Q.5 115.5 .5 99Z"
      fill={`url(#${id}-fill)`} stroke={`url(#${id}-edge)`} />
  </svg>;
}

function FilePreview({ item, notebookPath, fallback }: {
  item: DocTreeItem;
  notebookPath: string | null;
  fallback: ReactNode;
}) {
  const { isNote, isHtmlFile } = treeEntryPresentation(item);
  const path = item.fullPath;
  const modified = item.modifiedMs ?? 0;
  const kind = item.resourceKind === 'image' || item.resourceKind === 'video' ? item.resourceKind : 'document';
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    setSrc(null);
    if (!notebookPath) return;
    let active = true;
    let cancel: (() => void) | undefined;
    const load = async () => {
      if (isNote) {
        const { requestGalleryNotePreview } = await import('@features/multidimensional-table/public/note-preview-api');
        if (!active) return null;
        const task = requestGalleryNotePreview(path, notebookPath, modified);
        cancel = task.cancel;
        return task.promise;
      }
      const task = requestMediaPreview(path, notebookPath, kind, modified);
      cancel = task.cancel;
      return task.promise;
    };
    void load().then((value) => { if (active) setSrc(value); }).catch(() => {});
    return () => { active = false; cancel?.(); };
  }, [isNote, kind, modified, notebookPath, path]);

  return <div className="relative grid h-full w-full place-items-center overflow-hidden">
    {src ? <img src={src} alt="" draggable={false}
      className={cn('h-full w-full', isNote ? 'object-cover' : 'object-contain', (isNote || isHtmlFile) && 'object-top')}
      onError={() => setSrc(null)} /> : fallback}
  </div>;
}

export function CollectionFileGalleryCard({ item, name, notebookPath, icon, menu, onOpen }: {
  item: DocTreeItem;
  name: string;
  notebookPath: string | null;
  icon: ReactNode;
  menu: ReactNode;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const cardRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [folder, setFolder] = useState<{ count: number; sample?: DocTreeItem } | null>(null);
  const isFolder = item.type === 'folder';

  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        setNear(true);
        observer.disconnect();
      }
    }, { rootMargin: '160px' });
    observer.observe(card);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!near || !isFolder) return;
    let active = true;
    setFolder(null);
    void files.getDirChildren(item.fullPath).then((children) => {
      if (!active) return;
      const sample = children.find((child) => child.type === 'document'
        && (child.resourceKind === 'image' || treeEntryPresentation(child).isNote))
        ?? children.find((child) => child.type === 'document');
      setFolder({ count: children.length, sample });
    }).catch(() => {});
    return () => { active = false; };
  }, [isFolder, item.fullPath, item.modifiedMs, near]);

  const fallback = <span aria-hidden="true" className="scale-150">{icon}</span>;
  return <div ref={cardRef} className="group relative w-full min-w-0 max-w-[14rem]"
    onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}>
    <button type="button" title={name} onClick={onOpen}
      className="block w-full min-w-0 rounded-2xl text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]">
      <div className={cn('relative aspect-[5/6] transition-shadow duration-150',
        isFolder ? 'isolate' : 'overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--document-bg)] shadow-[0_2px_8px_rgb(0_0_0_/_0.05)] group-hover:shadow-md')}>
        {isFolder ? <>
          <svg aria-hidden="true" viewBox="0 0 200 240" preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full text-[color-mix(in_oklch,var(--foreground)_12%,var(--document-bg))]">
            <path fill="currentColor" d="M0 16Q0 0 16 0H58C80 0 75 15 98 15H184Q200 15 200 31V222Q200 239 182 239H18Q0 239 0 222Z" />
          </svg>
          {folder && folder.count > 0 ? <>
            {folder.count >= 3 && <div aria-hidden="true" className={cn(
              backgroundSheet,
              'top-[12%] -rotate-3 motion-safe:group-hover:-translate-x-[8%] motion-safe:group-hover:-translate-y-[6%] motion-safe:group-hover:-rotate-[4deg]',
            )} />}
            {folder.count >= 2 && <div aria-hidden="true" className={cn(
              backgroundSheet,
              'top-[14%] rotate-2 motion-safe:group-hover:translate-x-[8%] motion-safe:group-hover:-translate-y-[9%] motion-safe:group-hover:rotate-[4deg]',
            )} />}
            <div className="absolute inset-x-[10%] top-[17%] aspect-[5/6] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--document-bg)] shadow-sm motion-safe:transition-[transform,translate,box-shadow] motion-safe:duration-300 motion-safe:ease-out motion-safe:group-hover:-translate-y-[10%] motion-safe:group-hover:shadow-md">
              {folder.sample ? <FilePreview item={folder.sample} notebookPath={notebookPath}
                fallback={<ContentIcon content={{ kind: 'file', path: folder.sample.name }} className="size-7 text-[var(--muted-foreground)]" />} />
                : <div className="grid h-1/2 place-items-center">{fallback}</div>}
            </div>
          </> : null}
        </> : near ? <FilePreview item={item} notebookPath={notebookPath} fallback={fallback} />
          : <div className="grid h-full place-items-center">{fallback}</div>}
        {isFolder && <FolderCover />}
        <div className={cn('absolute inset-x-0 bottom-0 flex flex-col justify-end py-3 pl-3 pr-9',
          isFolder ? 'h-[43%]' : 'bg-[var(--document-bg)]')}>
          {!isFolder && <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-full h-7"
            style={{ background: 'linear-gradient(to top, var(--document-bg), transparent)' }} />}
          <span className="line-clamp-2 break-words text-sm font-semibold leading-snug">{name}</span>
          {folder && <span className="mt-0.5 text-xs text-[var(--muted-foreground)]">
            {t('mediaLibrary.itemCount', { count: folder.count, more: '' })}
          </span>}
        </div>
      </div>
    </button>
    <div className="absolute bottom-2 right-1.5">{menu}</div>
  </div>;
}
