import { forwardRef, useEffect, useRef, useState, type ReactNode } from 'react';
import type { IconProps } from '@phosphor-icons/react';
import { CollectionDatabaseIcon, CollectionFileIcon } from '@features/content/public/content-api';
import { useFolderAppearance } from './folder-appearance';
import { useCollectionSummary } from './use-collection-summary';
import { usePropertyIconSrc } from '@features/document/public/property-icon-lazy-api';

export type CollectionDefaultIcon = 'database' | 'folder';

/**
 * 文件夹的默认图标 ── 与文件树 / 文件列表行内那枚 folder-outline 同形。
 * 文件夹表面不再有集合视图，标题旁不该继续显示数据库图标。
 */
export const CollectionFolderIcon = forwardRef<SVGSVGElement, IconProps>(
  function CollectionFolderIcon({ className }, ref) {
    return (
      <svg ref={ref} xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 18 18" fill="none" opacity={0.6} aria-hidden="true" className={className}>
        <path d="M13.75 5.25C14.855 5.25 15.75 6.145 15.75 7.25V12.75C15.75 13.855 14.855 14.75 13.75 14.75H4.25C3.145 14.75 2.25 13.855 2.25 12.75V4.75C2.25 3.645 3.145 2.75 4.25 2.75H6.075C6.662 2.75 7.219 3.008 7.599 3.455L9.123 5.25H13.749H13.75Z" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  },
);

export function CollectionIcon({ iconSrc, className, defaultIcon }: {
  defaultIcon?: CollectionDefaultIcon; iconSrc?: string; className?: string;
}) {
  if (iconSrc) return <img src={iconSrc} alt="" className={className} draggable={false} />;
  return defaultIcon === 'folder'
    ? <CollectionFolderIcon className={className} />
    : <CollectionDatabaseIcon className={className} />;
}

/** Rows share persisted overrides; sidebars can supply a folder default for folder collections. */
interface CollectionResourceIconProps {
  filePath?: string | null;
  /** Folder metadata is read from the notebook index. */
  folderPath?: string;
  notebookPath: string | null;
  notebookId?: string | null;
  folderDefault?: ReactNode;
  className?: string;
  /** Defer summary reads until the icon approaches the visible scroll area. */
  loadWhenVisible?: boolean;
}

function FolderResourceIcon({ folderPath, notebookPath, notebookId, folderDefault, className }: CollectionResourceIconProps) {
  const properties = useFolderAppearance(notebookPath, folderPath ?? null, notebookId ?? null);
  const value = properties?.icon?.value;
  const iconSrc = usePropertyIconSrc(typeof value === 'string' ? value : undefined);
  if (iconSrc) return <CollectionIcon iconSrc={iconSrc} className={className} />;
  return folderDefault ?? <CollectionIcon defaultIcon="folder" className={className} />;
}

function LoadedCollectionResourceIcon({ filePath, notebookPath, className }: CollectionResourceIconProps) {
  const [snapshot] = useCollectionSummary(filePath ?? '', notebookPath, null);
  const summary = snapshot && snapshot !== 'missing' ? snapshot : null;
  const value = summary?.properties?.icon?.value;
  const iconSrc = usePropertyIconSrc(typeof value === 'string' ? value : undefined);
  return iconSrc ? <CollectionIcon iconSrc={iconSrc} className={className} />
    : <CollectionFileIcon path={filePath} className={className} />;
}

function VisibleCollectionResourceIcon(props: CollectionResourceIconProps) {
  const targetRef = useRef<HTMLSpanElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const target = targetRef.current;
    if (!target || visible) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      setVisible(true);
      observer.disconnect();
    }, { rootMargin: '48px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [visible]);

  const { className, filePath, notebookPath } = props;
  return (
    <span ref={targetRef} aria-hidden="true" className={`inline-flex ${className ?? ''}`}>
      {visible
        ? <LoadedCollectionResourceIcon filePath={filePath} notebookPath={notebookPath} className="h-full w-full object-contain" />
        : <CollectionFileIcon path={filePath} className="h-full w-full" />}
    </span>
  );
}

export function CollectionResourceIcon(props: CollectionResourceIconProps) {
  if (props.folderPath) return <FolderResourceIcon {...props} />;
  if (!props.filePath || !props.notebookPath) return <CollectionFileIcon path={props.filePath} className={props.className} />;
  return props.loadWhenVisible
    ? <VisibleCollectionResourceIcon {...props} />
    : <LoadedCollectionResourceIcon {...props} />;
}
