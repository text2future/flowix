import { useEffect, useRef, useState, type ReactNode } from 'react';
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

// The clip and highlight share the same outline so the blur ends at the lip.
const coverPath = 'M0 10Q0 0 10 0H62C76 0 78 36 106 36H190Q200 36 200 46V116H0Z';

const coverMask = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 116" preserveAspectRatio="none"><path d="${coverPath}"/></svg>`,
)}") 0 0 / 100% 100% no-repeat`;

function FolderCover() {
  return <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-[58%]">
    <div className="absolute inset-0" style={{
      WebkitMask: coverMask,
      mask: coverMask,
      WebkitBackdropFilter: 'blur(12px)',
      backdropFilter: 'blur(12px)',
      background: `linear-gradient(180deg,
        color-mix(in srgb, var(--brand) 52%, transparent),
        color-mix(in srgb, var(--brand) 76%, transparent) 32%,
        color-mix(in srgb, var(--brand) 92%, transparent) 58%,
        color-mix(in srgb, var(--brand) 97%, transparent))`,
    }} />
    <svg viewBox="0 0 200 116" preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
      <path d={coverPath} fill="none" stroke="white" strokeOpacity=".34" vectorEffect="non-scaling-stroke" />
    </svg>
  </div>;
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
      <div className={cn(
        'relative aspect-[5/6] overflow-hidden rounded-2xl border border-[var(--border)] shadow-[0_2px_8px_rgb(0_0_0_/_0.05)] transition-shadow duration-150 group-hover:shadow-md',
        isFolder ? 'isolate bg-gradient-to-b from-[color-mix(in_srgb,var(--brand)_48%,white)] to-[var(--brand)]' : 'bg-[var(--document-bg)]',
      )}>
        {isFolder ? <>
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
          isFolder ? 'h-[39%] text-[var(--primary-foreground)]' : 'bg-[var(--document-bg)]')}>
          {!isFolder && <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-full h-7"
            style={{ background: 'linear-gradient(to top, var(--document-bg), transparent)' }} />}
          <span className="line-clamp-2 break-words text-sm font-semibold leading-snug">{name}</span>
          {folder && <span className="mt-0.5 text-xs opacity-90">
            {t('mediaLibrary.itemCount', { count: folder.count, more: '' })}
          </span>}
        </div>
      </div>
    </button>
    <div className={cn('absolute bottom-2 right-1.5', isFolder && '[&_button]:text-[var(--primary-foreground)] [&_button:hover]:bg-white/15')}>{menu}</div>
  </div>;
}
