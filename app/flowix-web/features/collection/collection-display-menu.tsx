'use client';

/** Shared collection header menu: display preferences and content commands. */
import { Ellipsis } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@shared/ui/dropdown-menu';
import { Tooltip } from '@shared/ui/tooltip';
import { useI18n } from '@/lib/i18n';
import { useCollectionTitleVisibility } from '@/lib/collection-title-visibility';
import { useCollectionBannerControl } from '@/lib/collection-banner-visibility';

export interface CollectionDisplayMenuProps {
  /** 集合体地址（`<folder>/.index.yaml`）：头图开关按它找登记项。 */
  indexPath: string;
  /** 与 header 其它图标按钮同一套描边/圆角，由调用方给（mac / windows 两种）。 */
  iconButtonClass: string;
  notebookPath?: string | null;
  notebookId?: string | null;
}

const ITEM_CLASS = 'group h-7 items-center justify-start gap-2 rounded-lg px-2 py-0 text-left hover:bg-[var(--hover-bg)] hover:text-[var(--foreground)]';

/** Collection display commands shared by every header menu. */
export function CollectionDisplayMenuItems({ indexPath }: Omit<CollectionDisplayMenuProps, 'iconButtonClass'>) {
  const { t } = useI18n();
  const { titleVisible, toggleTitleVisibility } = useCollectionTitleVisibility();
  const banner = useCollectionBannerControl(indexPath);

  return <>
    <DropdownMenuItem onClick={toggleTitleVisibility} role="switch" ariaChecked={titleVisible} ariaLabel={t('collection.display.title')} className={ITEM_CLASS}>
      <span className="flex-1">{t('collection.display.title')}</span>
      <span aria-hidden="true" className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${titleVisible ? 'bg-[var(--primary)]' : 'bg-[var(--muted)]'}`}>
        <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-[var(--card)] shadow-sm transition-transform ${titleVisible ? 'translate-x-4' : 'translate-x-0'}`} />
      </span>
    </DropdownMenuItem>
    {banner.available ? <DropdownMenuItem onClick={banner.toggle} role="switch" ariaChecked={banner.visible} ariaLabel={t('collection.display.banner')} className={ITEM_CLASS}>
      <span className="flex-1">{t('collection.display.banner')}</span>
      <span aria-hidden="true" className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${banner.visible ? 'bg-[var(--primary)]' : 'bg-[var(--muted)]'}`}>
        <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-[var(--card)] shadow-sm transition-transform ${banner.visible ? 'translate-x-4' : 'translate-x-0'}`} />
      </span>
    </DropdownMenuItem> : null}
  </>;
}

export function CollectionDisplayMenu({ indexPath, iconButtonClass }: CollectionDisplayMenuProps) {
  const { t } = useI18n();

  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Tooltip content={t('collection.display.more')}>
        <button
          type="button"
          className={`${iconButtonClass} [-webkit-app-region:no-drag]`}
          aria-label={t('collection.display.more')}
        >
          <Ellipsis className="h-4 w-4" />
        </button>
      </Tooltip>
    </DropdownMenuTrigger>
    <DropdownMenuContent scrollerClassName="space-y-0.5" align="end" className="w-[180px] rounded-xl border-[var(--border-popup)] p-1 shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]">
      <CollectionDisplayMenuItems indexPath={indexPath} />
    </DropdownMenuContent>
  </DropdownMenu>;
}
