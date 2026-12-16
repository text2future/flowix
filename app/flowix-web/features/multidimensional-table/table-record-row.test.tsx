import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoteEntry } from '@platform/tauri/client';
import type { TableField, TableRecord } from './model';

vi.mock('@shared/ui/popover', () => ({
  Popover: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PopoverTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PopoverContent: ({ children }: { children: React.ReactNode }) => renderPopupContent ? <>{children}</> : null,
}));

import { BUILTIN_TABLE_FIELDS, NOTE_PATH_FIELD_ID, NOTE_SIZE_FIELD_ID, builtinPresetTableField } from './builtin-fields';
import { TableRecordRow, TableRowSelectionCount } from './table-record-row';

const record: TableRecord = {
  id: `rec_${'a'.repeat(32)}`,
  updated_at: '',
  note_path: 'missing.md',
};
const fields: TableField[] = [
  { id: `fld_${'b'.repeat(32)}`, type: 'primary', property_key: 'note' },
  { id: `fld_${'c'.repeat(32)}`, type: 'Boolean', property_key: 'done' },
];
const linkedNote = {
  relativePath: 'missing.md',
  title: 'Missing',
  properties: { done: false },
} as unknown as NoteEntry;

let renderPopupContent = false;
let root: Root | null = null;
let container: HTMLDivElement | null = null;

function renderRow(noteStatus: 'draft' | 'linked' | 'unknown' | 'missing', note?: NoteEntry, showBuiltinFields = false, options: { autoOpen?: boolean; imagePath?: string; pendingRenameTitle?: string; renameNote?: (recordId: string, note: NoteEntry, title: string) => Promise<NoteEntry | null>; selectedCount?: number } = {}) {
  container = document.createElement('div');
  root = createRoot(container);
  const handlers = {
    retryNoteLookup: vi.fn(),
    missingNote: vi.fn(),
    updateCell: vi.fn(),
    retryImage: vi.fn(),
    deleteRow: vi.fn(),
  };
  act(() => root?.render(<TableRowSelectionCount.Provider value={options.selectedCount ?? 0}><table><tbody><TableRecordRow
    record={{ ...record, note_path: noteStatus === 'draft' ? '' : record.note_path }}
    imagePaths={() => options.imagePath ? [options.imagePath] : []}
    notePropertyEditorValue={(currentNote, field) => field.type === 'primary' ? currentNote?.relativePath : currentNote?.properties.done}
    fields={options.imagePath ? [...fields, { id: 'image', type: 'Image', property_key: 'image' }] : fields}
    builtinFields={showBuiltinFields ? BUILTIN_TABLE_FIELDS : []}
    note={note}
    isRuleLinked={false}
    notebookPath="/notebook"
    noteStatus={noteStatus}
    autoOpenPrimaryEditor={options.autoOpen ?? false}
    imageUrls={{}}
    onRetryImage={handlers.retryImage}
    saving={false}
    cellStatuses={new Map()}
    rowActionOpen={false}
    isSelected={Boolean(options.selectedCount)}
    onRetryNoteLookup={handlers.retryNoteLookup}
    onMissingNote={handlers.missingNote}
    onCreateAndLinkRecordNote={vi.fn(async () => true)}
    onAutoOpenHandled={vi.fn()}
    pendingRenameTitle={options.pendingRenameTitle}
    onRenameNote={options.renameNote ?? vi.fn(async () => null)}
    onOpenNote={vi.fn()}
    onDeleteNote={vi.fn()}
    onSelectImage={vi.fn(async () => {})}
    onUpdateCell={handlers.updateCell}
    onDeleteRecord={vi.fn()}
    onDeleteRow={handlers.deleteRow}
    onRowActionOpenChange={vi.fn()}
  /></tbody></table></TableRowSelectionCount.Provider>));
  return { container, ...handlers };
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container = null;
  renderPopupContent = false;
  vi.useRealTimers();
});

describe('TableRecordRow note fallback', () => {
  it('submits a boolean edit before its row can be unmounted', () => {
    const view = renderRow('linked', linkedNote);
    const checkbox = view.container.querySelector<HTMLButtonElement>('[role="checkbox"][aria-label="done"]');
    act(() => checkbox?.click());
    expect(view.updateCell).toHaveBeenCalledWith(expect.anything(), linkedNote, fields[1], true);
    act(() => root?.unmount());
    root = null;
    expect(view.updateCell).toHaveBeenCalledTimes(1);
  });
  it('offers retry and disables property edits when note-list status is unknown', () => {
    const view = renderRow('unknown');
    const retry = [...view.container.querySelectorAll('button')].find((button) => button.textContent?.includes('无法确认关联状态'));
    expect(retry).toBeTruthy();
    expect(view.container.querySelector<HTMLButtonElement>('[role="checkbox"][aria-label="done"]')?.disabled).toBe(true);

    act(() => retry?.click());
    expect(view.retryNoteLookup).toHaveBeenCalledOnce();
  });

  it('checks and cleans a missing relation when the user acts on it', () => {
    renderPopupContent = true;
    const view = renderRow('missing');
    const replace = [...view.container.querySelectorAll('button')].find((button) => button.textContent?.includes('未找到笔记'));
    expect(replace).toBeTruthy();
    expect(view.container.querySelector<HTMLButtonElement>('[role="checkbox"][aria-label="done"]')?.disabled).toBe(true);

    act(() => replace?.click());
    expect(view.missingNote).toHaveBeenCalledOnce();
  });

  it('keeps property editing enabled for a resolved note', () => {
    const view = renderRow('linked', linkedNote);
    expect(view.container.querySelector<HTMLButtonElement>('[role="checkbox"][aria-label="done"]')?.disabled).toBe(false);
  });

  it('disables property editing in an unlinked draft row', () => {
    const view = renderRow('draft');
    expect(view.container.querySelector<HTMLButtonElement>('[role="checkbox"][aria-label="done"]')?.disabled).toBe(true);
  });
});

describe('TableRecordRow builtin metadata', () => {
  it('keeps file metadata read-only and makes mapped presets editable', () => {
    const view = renderRow('linked', { ...linkedNote, relativePath: '项目/方案.md', sizeBytes: 1_250_000, createdAt: 0, updatedAt: 0 }, true);
    const cells = view.container.querySelectorAll('td:not(.multidimensional-table__row-control-cell)');
    expect(cells).toHaveLength(3 + BUILTIN_TABLE_FIELDS.length);
    const pathIndex = BUILTIN_TABLE_FIELDS.findIndex((field) => field.id === NOTE_PATH_FIELD_ID);
    const sizeIndex = BUILTIN_TABLE_FIELDS.findIndex((field) => field.id === NOTE_SIZE_FIELD_ID);
    expect(cells[pathIndex + 2].textContent).toBe('项目');
    expect(cells[sizeIndex + 2].textContent).toBe('1.25 MB');
    BUILTIN_TABLE_FIELDS.forEach((field, index) => {
      const editor = cells[index + 2].querySelector('input,button,textarea');
      if (builtinPresetTableField(field.id)) expect(editor).toBeTruthy();
      else expect(editor).toBeNull();
    });
    expect(cells[cells.length - 1].querySelector('button[aria-label="更多行操作"]')).toBeTruthy();
  });
  it('writes pin edits using the shared preset key and stable column ID', async () => {
    vi.useFakeTimers();
    const view = renderRow('linked', { ...linkedNote, favorited: true }, true);
    const index = BUILTIN_TABLE_FIELDS.findIndex((field) => field.label === '置顶');
    const checkbox = view.container.querySelectorAll('td:not(.multidimensional-table__row-control-cell)')[index + 2].querySelector<HTMLButtonElement>('[role="checkbox"]');
    expect(checkbox?.getAttribute('aria-checked')).toBe('true');
    await act(async () => { checkbox?.click(); vi.advanceTimersByTime(1000); });
    expect(view.updateCell).toHaveBeenCalledWith(expect.anything(), expect.anything(),
      expect.objectContaining({ id: '__note_pinned__', property_key: 'flowix_favorited', type: 'Boolean' }), false);
  });

  it('leaves every builtin cell empty without an associated note', () => {
    const view = renderRow('draft', undefined, true);
    for (const cell of [...view.container.querySelectorAll('td:not(.multidimensional-table__row-control-cell)')].slice(2, 2 + BUILTIN_TABLE_FIELDS.length)) {
      expect(cell.textContent).toBe('');
      expect(cell.querySelector('input,button,textarea')).toBeNull();
    }
  });

});

describe('table row title editor', () => {
  it('retains title editing without editor action buttons', () => {
    renderPopupContent = true;
    const view = renderRow('linked', linkedNote);
    expect(view.container.querySelector('button[aria-label="跳转到目标文档"]')).toBeNull();
    expect(view.container.querySelector('button[aria-label="切换文档"]')).toBeNull();
    expect(view.container.querySelector('button[aria-label="从表格移除此行"]')).toBeNull();
    expect(view.container.querySelector('textarea')).toBeTruthy();
    expect(view.container.querySelector('input[type="search"]')).toBeNull();
  });

  it('shows the submitted title while rename is pending and restores it on failure', async () => {
    renderPopupContent = true;
    let finish!: (note: NoteEntry | null) => void;
    const renameNote = vi.fn(() => new Promise<NoteEntry | null>((resolve) => { finish = resolve; }));
    const view = renderRow('linked', linkedNote, false, { renameNote });
    const input = view.container.querySelector<HTMLTextAreaElement>('textarea')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'New title');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(renameNote).toHaveBeenCalled();
    expect(view.container.querySelector('.multidimensional-table__primary-title')?.textContent).toContain('New title');
    await act(async () => finish(null));
    expect(view.container.querySelector('.multidimensional-table__primary-title')?.textContent).toContain('missing');
  });

  it('retains a pending title after remount and prevents another rename until sync', () => {
    const view = renderRow('linked', linkedNote, false, { pendingRenameTitle: 'New title' });
    const title = view.container.querySelector<HTMLButtonElement>('.multidimensional-table__primary-title')!;
    expect(title.textContent).toContain('New title');
    expect(title.disabled).toBe(true);
    act(() => root?.unmount());
    root = null;
    const remounted = renderRow('linked', linkedNote, false, { pendingRenameTitle: 'New title' });
    expect(remounted.container.querySelector('.multidimensional-table__primary-title')?.textContent).toContain('New title');
  });

  it('retains title creation for draft rows without offering note search', () => {
    renderPopupContent = true;
    const view = renderRow('draft');
    expect(view.container.querySelector('[role="listbox"]')).toBeNull();
    expect(view.container.querySelector('textarea[aria-label="笔记名称"]')).toBeTruthy();
    expect(view.container.querySelector('button[aria-label="从表格移除此行"]')).toBeNull();
    expect(view.container.querySelector('button[aria-label="创建笔记"]')?.textContent).toBe('');
    expect(view.container.querySelector('input[type="search"]')).toBeNull();
  });

  it('opens the title editor for an empty row without loading note candidates', () => {
    renderPopupContent = true;
    const view = renderRow('draft', undefined, false, { autoOpen: true });
    expect(view.container.querySelector('[role="option"]')).toBeNull();
    expect(view.container.querySelector('textarea[aria-label="笔记名称"]')).toBeTruthy();
    expect(view.container.querySelector('input[type="search"]')).toBeNull();
  });

});

it('allows a keyboard-accessible retry for an unavailable image', () => {
  const view = renderRow('linked', linkedNote, false, { imagePath: 'image.png' });
  const retry = view.container.querySelector<HTMLButtonElement>('[aria-label="重试图片：image.png"]');
  expect(retry).not.toBeNull();
  act(() => retry?.click());
  expect(view.retryImage).toHaveBeenCalledWith('image.png');
});


it('disables opening a note and offers batch deletion for a selected row', () => {
  const view = renderRow('linked', linkedNote, false, { selectedCount: 3 });
  const row = view.container.querySelector('tr')!;
  act(() => row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
  const items = document.querySelectorAll<HTMLButtonElement>('.multidimensional-table__row-context-menu [role="menuitem"]');
  expect(items[0].textContent).toBe('打开笔记');
  expect(items[0].disabled).toBe(true);
  expect(items[1].textContent).toBe('删除选中的 3 行');
  act(() => items[1].click());
  expect(view.deleteRow).toHaveBeenCalledWith(record.id);
});
