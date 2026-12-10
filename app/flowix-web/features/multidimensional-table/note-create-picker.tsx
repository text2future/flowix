import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { useComposingValue } from '@shared/hooks/use-composing-value';
import { PopupScrollArea } from '@shared/ui/popup-scroll-area';

/** Shared interaction for entering or editing a database note title. */
export function NoteCreatePicker({ value, onChange, disabled = false, onCreate, onCancel, actions, actionsLayout = 'row', scrollTitleWithActions = false, footer, showCreateButton = true, mode = 'create' }: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  onCreate: () => unknown;
  onCancel: () => void;
  actions?: ReactNode;
  actionsLayout?: 'row' | 'column';
  scrollTitleWithActions?: boolean;
  footer?: ReactNode;
  showCreateButton?: boolean;
  mode?: 'create' | 'edit';
}) {
  const input = useComposingValue(value, onChange);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => { textareaRef.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = '0px';
    const contentHeight = textarea.scrollHeight + 2;
    textarea.style.height = `${scrollTitleWithActions ? contentHeight : Math.min(contentHeight, window.innerHeight * 0.5)}px`;
  }, [input.value, scrollTitleWithActions]);

  const titleInput = <div className={`flex shrink-0 items-start gap-1${scrollTitleWithActions ? ' pb-2' : ''}`}>
    <textarea ref={textareaRef} rows={1} aria-label="笔记名称" placeholder="笔记名称"
      value={input.value} disabled={disabled}
      className="multidimensional-table__primary-title-input min-w-0 flex-1 !py-2"
      onChange={(event) => input.onChange(event)}
      onCompositionStart={input.onCompositionStart} onCompositionEnd={input.onCompositionEnd}
      onKeyDown={(event) => {
        if (input.isComposingKeyboardEvent(event.nativeEvent)) { event.stopPropagation(); return; }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel(); }
        else if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault(); event.stopPropagation();
          if (input.value.trim()) void onCreate();
        }
      }} />
    {showCreateButton && input.value.trim() && <button type="button" aria-label={mode === 'edit' ? '保存笔记名称' : '创建笔记'} title={mode === 'edit' ? '保存笔记名称' : '创建笔记'} disabled={disabled}
      onMouseDown={(event) => event.preventDefault()} onClick={() => void onCreate()}
      className="flex h-8 w-10 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--hover-bg)] disabled:opacity-50">
      <Plus size={14} aria-hidden="true" />
    </button>}
  </div>;
  const actionContent = actions && <div className={actionsLayout === 'column' ? 'flex w-full min-w-0 flex-col items-stretch' : 'multidimensional-table__primary-editor-actions'}>{actions}</div>;

  return <div className={`multidimensional-table__primary-editor${scrollTitleWithActions ? ' flex min-h-0 flex-1 flex-col' : ''}`}>
    {scrollTitleWithActions
      ? <>
        <PopupScrollArea
          className="-mr-1 -mt-2 h-auto min-h-[120px] max-h-[min(360px,calc(100vh-112px))] flex-none"
          scrollerClassName="h-auto min-h-[120px] max-h-[min(360px,calc(100vh-112px))] pl-1 pr-1 pt-2"
        >{titleInput}{actionContent}</PopupScrollArea>
        {footer}
      </>
      : <>{titleInput}{actionContent}{footer}</>}
  </div>;
}
