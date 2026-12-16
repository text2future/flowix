import { ContentIcon } from '@features/content/public/content-api';
import { usePropertyIconSrc } from '@features/document/public/property-icon-lazy-api';
import { cn } from '@/lib/utils';
import { useNotebookNoteIcon } from '../hooks/use-notebook-note-icon';
import { getNotebookIconOption, NotebookIcon } from './notebook-icon';

/** Render a resolved `flowix_icon`; absent or unknown values use the default note glyph. */
export function NotebookNoteIcon({ icon, className, defaultClassName }: { icon: string | null; className?: string; defaultClassName?: string }) {
  const value = icon?.trim();
  const propertyIconSrc = usePropertyIconSrc(value);
  if (propertyIconSrc) {
    return <img src={propertyIconSrc} alt="" aria-hidden="true" draggable={false} className={className} />;
  }
  const notebookIcon = value ? getNotebookIconOption(value) : null;
  if (notebookIcon) {
    return <NotebookIcon icon={notebookIcon.id} className={className} imageClassName="h-full w-full" disableTitle />;
  }
  return <ContentIcon content={{ kind: 'note' }} className={cn(className, defaultClassName)} />;
}

export function NotebookNoteResourceIcon({ path, className }: { path: string; className?: string }) {
  const icon = useNotebookNoteIcon(path);
  return <NotebookNoteIcon icon={icon} className={className} />;
}
