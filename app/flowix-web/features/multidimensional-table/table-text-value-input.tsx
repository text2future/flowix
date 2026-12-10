'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover';
import { usePropertyValueTypography } from '@features/document/public/table-property-input-api';

interface TableTextValueInputProps {
  value: string;
  disabled?: boolean;
  placeholder?: string;
  singleLineDisplay?: boolean;
  validate?: (value: string) => boolean;
  validationMessage?: string;
  displayAsLink?: { key: string; href: string; onOpen: () => void };
  onChange: (next: string | null) => void;
}

export function TableTextValueInput({ value, disabled = false, placeholder, singleLineDisplay = false, validate, validationMessage = '请输入有效内容', displayAsLink, onChange }: TableTextValueInputProps) {
  const typography = usePropertyValueTypography();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [validationError, setValidationError] = useState(false);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composingRef = useRef(false);
  const closeAfterCompositionRef = useRef(false);
  const resizeTextarea = useCallback((textarea = textareaRef.current) => {
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(264, Math.max(28, textarea.scrollHeight))}px`;
  }, []);
  const setTextareaRef = useCallback((textarea: HTMLTextAreaElement | null) => {
    textareaRef.current = textarea;
    if (textarea) resizeTextarea(textarea);
  }, [resizeTextarea]);

  useLayoutEffect(() => {
    if (open) resizeTextarea();
  }, [draft, open, resizeTextarea]);

  const closeEditor = (currentDraft: string) => {
    if (currentDraft !== value) {
      const nextValue = currentDraft.trim();
      if (validate && !validate(nextValue)) {
        setValidationError(true);
        return;
      }
      onChange(nextValue || null);
    }
    setValidationError(false);
    setOpen(false);
  };
  const handleOpenChange = (nextOpen: boolean) => {
    if (disabled) return;
    if (nextOpen) {
      composingRef.current = false;
      closeAfterCompositionRef.current = false;
      setDraft(value);
      setValidationError(false);
      setOpen(true);
      return;
    }
    if (!open) return;
    if (composingRef.current) {
      closeAfterCompositionRef.current = true;
      return;
    }
    closeEditor(draft);
  };

  const editor = <Popover open={disabled ? false : open} onOpenChange={handleOpenChange} cellPopup>
    <PopoverTrigger asChild anchorToCell>
      <button
        type="button"
        disabled={disabled}
        aria-label={validate ? '编辑链接' : placeholder || '编辑文本'}
        title={displayAsLink?.href ?? (validate ? value || undefined : undefined)}
        style={typography}
        className={`multidimensional-table__text-value min-h-8 w-full min-w-0 border-0 bg-transparent px-0 py-1 text-left text-sm disabled:cursor-not-allowed ${singleLineDisplay ? 'multidimensional-table__text-value--single-line' : 'whitespace-pre-wrap'}`}
      >
        {value ? <span className={singleLineDisplay ? 'block truncate' : undefined} style={singleLineDisplay ? { whiteSpace: 'nowrap' } : undefined}>{value}</span> : <span className="text-[var(--input-placeholder)]">{placeholder}</span>}
      </button>
    </PopoverTrigger>
    <PopoverContent
      align="start"
      side="bottom"
      sideOffset={4}
      className="multidimensional-table__field-editor-popover !z-[170]"
      matchAnchorWidth={1.02}
      matchAnchorHeight={1.08}
      style={{ ...typography, maxWidth: 'calc(100vw - 8px)', maxHeight: '280px', overflowY: 'auto' }}
    >
      <div className="min-w-0">
        <textarea
          ref={setTextareaRef}
          autoFocus
          disabled={disabled}
          aria-label={validate ? '链接地址' : placeholder || '文本内容'}
          aria-invalid={validationError || undefined}
          rows={1}
          wrap="soft"
          value={draft}
          onCompositionStart={() => { composingRef.current = true; }}
          onCompositionEnd={(event) => {
            composingRef.current = false;
            if (!closeAfterCompositionRef.current) return;
            closeAfterCompositionRef.current = false;
            const completed = event.currentTarget.value;
            setDraft(completed);
            closeEditor(completed);
          }}
          onChange={(event) => {
            setDraft(event.target.value);
            if (validationError) setValidationError(false);
          }}
          className="multidimensional-table__text-value block max-h-[264px] min-h-7 w-full resize-none whitespace-pre-wrap rounded-lg border-0 bg-transparent px-1.5 py-1 text-sm leading-5 outline-none focus:border-0"
        />
        {validationError && <p className="px-1.5 pb-1 text-xs text-[var(--destructive)]">{validationMessage}</p>}
      </div>
    </PopoverContent>
  </Popover>;

  if (!displayAsLink) return editor;
  return <div className="flex w-full min-w-0 items-center gap-0">
    <div className="min-w-0 flex-1">{editor}</div>
    <button
      type="button"
      title={displayAsLink.href}
      aria-label={`打开链接 ${displayAsLink.href}`}
      style={typography}
      onClick={(event) => {
        event.stopPropagation();
        displayAsLink.onOpen();
      }}
      className="flex h-8 max-w-[45%] min-w-0 shrink-0 items-center rounded-md text-left multidimensional-table__link-open hover:underline"
    >
      <span className="min-w-0 truncate multidimensional-table__link-label">{displayAsLink.key}</span>
    </button>
  </div>;
}
