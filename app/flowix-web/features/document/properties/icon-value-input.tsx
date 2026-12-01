import { useCallback, useEffect, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { X } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover';
import { useI18n } from '@/lib/i18n';
import {
  LazyPropertyIconPickerPanel,
  usePropertyIconSrc,
} from '@features/document/public/property-icon-lazy-api';
import { cn } from '@/lib/utils';

interface IconValueInputProps {
  value: string;
  disabled?: boolean;
  variant?: 'default' | 'table';
  keepParentMenuOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  onChange: (next: string) => void;
  /**
   * 自定义触发器：把宿主自身的元素（如侧栏列表项的笔记图标）当作弹窗触发按钮。
   * 提供时不再渲染默认的整宽按钮与清除入口，弹窗网格保持不变。
   * 传入的元素需自行转发 Radix 合并的 props（原生 button/span 即可）。
   */
  trigger?: ReactNode;
}

/**
 * 图标值输入：触发器显示当前值，点开是图标面板。
 *
 * 图标表与面板都走 `property-icon-lazy-api`，**不静态引用**（理由见
 * `document/public/property-icon-lazy-api.tsx` 头注释）：这个控件同时出现在文档
 * 标题栏、集合筛选菜单和多维表格单元格里，而它们大多在首开路径上；静态引用会把
 * 1400 余条 `new URL(...)`（约 500KB raw）一并钉进引用者的 chunk。
 *
 * 代价是「有图标」时第一帧只能画占位。占位**不用虚线空盒** —— 虚线在语义上是
 * 「没有图标」，用它等于先误报一次空、两帧后再换成图标；改用中性实心块，读作
 * 「还在加载」而不是「没有」。
 */
export function IconValueInput({
  value,
  disabled = false,
  variant = 'default',
  keepParentMenuOpen = false,
  onOpenChange,
  onChange,
  trigger,
}: IconValueInputProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  // 表已加载时同步返回（切页、虚拟滚动重复挂载都不闪），未加载才回填。
  const selectedSrc = usePropertyIconSrc(value);
  const changeOpen = useCallback((nextOpen: boolean) => {
    if (disabled) return;
    setOpen(nextOpen);
    onOpenChange?.(nextOpen);
  }, [disabled, onOpenChange]);
  useEffect(() => { if (disabled) { setOpen(false); onOpenChange?.(false); } }, [disabled, onOpenChange]);

  const clearValue = (event: MouseEvent) => {
    event.stopPropagation();
    if (disabled) return;
    onChange('');
  };

  return (
    <Popover open={disabled ? false : open} onOpenChange={changeOpen} cellPopup={variant === 'table'}>
      <PopoverTrigger asChild>
        {trigger ?? (
        <button
          type="button"
          disabled={disabled}
          className={cn(
            'group flex h-8 w-full items-center gap-2 rounded-lg text-left text-sm transition-colors',
            variant === 'table'
              ? 'border-0 bg-transparent px-0 hover:bg-transparent focus-visible:border-0 data-[state=open]:border-0'
              : 'border border-input bg-background px-2.5 hover:bg-[var(--muted)]/40 focus-visible:border-[var(--input-ring)] data-[state=open]:border-[var(--primary)]',
            'focus-visible:outline-none',
            disabled && 'cursor-not-allowed disabled:opacity-50'
          )}
        >
          {selectedSrc ? (
            <img
              src={selectedSrc}
              alt=""
              className={cn('h-5 w-5 shrink-0 object-contain', variant === 'table' && 'multidimensional-table__icon-value')}
              draggable={false}
            />
          ) : value ? (
            <span
              className={cn(
                'h-5 w-5 shrink-0 rounded-md bg-[var(--muted)]/60',
                variant === 'table' && 'multidimensional-table__icon-placeholder',
              )}
              aria-hidden="true"
            />
          ) : (
            <span className={cn(
              'h-5 w-5 shrink-0 rounded-md border border-dashed',
              variant === 'table' ? 'multidimensional-table__icon-placeholder' : 'border-[var(--border)]',
            )} />
          )}
          {selectedSrc && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              onClick={clearValue}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] opacity-0 transition-opacity hover:bg-[var(--muted)] hover:text-[var(--foreground)] group-hover:opacity-100 group-focus-visible:opacity-100"
              aria-label={t('document.properties.icon.clear')}
            >
              <X className="h-3.5 w-3.5" />
            </span>
          )}
        </button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        keepParentMenuOpen={keepParentMenuOpen}
        className={cn('z-[150] w-[280px] rounded-xl border border-[var(--border-popup)] bg-[var(--card)] shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)] p-2', variant === 'table' && '!z-[170]')}
      >
        <LazyPropertyIconPickerPanel
          value={value}
          disabled={disabled}
          onSelect={(next) => {
            onChange(next);
            changeOpen(false);
          }}
          onClear={() => {
            onChange('');
            changeOpen(false);
          }}
          clearLabel={t('document.properties.icon.clear')}
        />
      </PopoverContent>
    </Popover>
  );
}
