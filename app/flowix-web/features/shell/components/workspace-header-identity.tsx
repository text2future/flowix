import type { ReactNode } from 'react';

/** Ordinary surface identity; Agent supplies its existing editable identity slot. */
export function WorkspaceHeaderIdentity({ title, icon, renderTitle, className = '' }: {
  title?: string | null; icon?: ReactNode; renderTitle?: (title: string) => ReactNode; className?: string;
}) {
  return <div className={`flex min-w-0 items-center gap-2 text-sm text-[var(--foreground)] ${className}`}
    title={renderTitle ? undefined : title ?? undefined} data-tauri-drag-region>
    {icon && <span className="shrink-0">{icon}</span>}
    {title && (renderTitle ? renderTitle(title) : <span className="truncate" data-tauri-drag-region>{title}</span>)}
  </div>;
}
