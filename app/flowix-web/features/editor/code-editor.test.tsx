import { getSessionId } from '../workspace/public/session-api';
import { sessionFor } from '../workspace/model/workspace-session';
import { SessionViewRecoveryContext } from '@features/workspace/public/session-view-state-api';
import { useWorkspaceSessionStore } from '@features/workspace/store/workspace-session-store';
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { getSearchQuery } from '@codemirror/search';

import { CodeEditor, type CodeEditorHandle } from '@features/editor/code-editor';
import { getPlatform } from '@/lib/shortcuts/platform';
import { ShortcutsProvider } from '@/lib/shortcuts';
import '@features/shortcuts/actions';

vi.mock(
  '@features/editor/extensions/codeblock-shiki/shiki/shiki-highlighter',
  () => ({
    getShiki: () => ({
      codeToTokensBase: (code: string) =>
        code.split('\n').map((line) =>
          line ? [{ content: line, color: '#123456' }] : []
        ),
      getLoadedThemes: () => ['github-light'],
      getLoadedLanguages: () => [
        'javascript',
        'typescript',
        'jsx',
        'tsx',
        'markdown',
        'python',
      ],
    }),
    loadLanguage: () => Promise.resolve(true),
  }),
);

let container: HTMLDivElement;
let root: Root;
const reactActEnvironment = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
};

describe('CodeEditor', () => {
  beforeEach(() => {
    reactActEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    reactActEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
  });

  it('leaves Ctrl+F to CodeMirror when its editor owns focus', async () => {
    await act(async () => root.render(
      <ShortcutsProvider overrides={{}}>
        <CodeEditor filePath="/project/code.ts" content="const value = 1" onChange={vi.fn()} />
      </ShortcutsProvider>,
    ));

    const content = container.querySelector<HTMLElement>('.cm-content')!;
    const view = EditorView.findFromDOM(content)!;
    const event = new KeyboardEvent('keydown', {
      key: 'f',
      code: 'KeyF',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      view.focus();
      content.dispatchEvent(event);
    });

    expect(container.querySelector('.cm-code-search-panel')).not.toBeNull();
  });

  it('shares one disclosure for replacement and search settings', async () => {
    const editorRef = createRef<CodeEditorHandle>();
    const onChange = vi.fn();
    const render = (editable: boolean) => root.render(
      <CodeEditor ref={editorRef} filePath="/project/test.txt" content="example" onChange={onChange} editable={editable} />,
    );
    await act(async () => render(true));
    act(() => { editorRef.current?.openFind?.(); });

    const panel = container.querySelector<HTMLElement>('.cm-code-search-panel')!;
    const toggle = panel.querySelector<HTMLButtonElement>('.cm-code-search-row [aria-expanded]')!;
    const replace = panel.querySelector<HTMLInputElement>('input[name="replace"]')!;
    const [matchCase, regexp, wholeWord] = panel.querySelectorAll<HTMLButtonElement>('button[role="checkbox"]');
    const content = container.querySelector<HTMLElement>('.cm-content')!;
    const view = EditorView.findFromDOM(content)!;
    expect(panel.querySelectorAll('button:not([role="checkbox"])')).toHaveLength(6);
    expect([matchCase, regexp, wholeWord].every(option => option.classList.contains('flowix-hand-checkbox'))).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(replace.closest('[hidden]')).not.toBeNull();
    expect(matchCase.closest('[hidden]')).not.toBeNull();

    act(() => toggle.click());
    expect(replace.closest('[hidden]')).toBeNull();
    expect(matchCase.closest('[hidden]')).toBeNull();
    expect(panel.querySelector('button > .lucide-replace')).not.toBeNull();
    expect(panel.querySelector('button > .lucide-replace-all')).not.toBeNull();
    act(() => {
      matchCase.click();
      regexp.click();
      wholeWord.parentElement!.querySelector('span:last-child')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(getSearchQuery(view.state)).toMatchObject({ caseSensitive: true, regexp: true, wholeWord: true });

    act(() => toggle.click());
    expect(matchCase.closest('[hidden]')).not.toBeNull();
    expect(getSearchQuery(view.state).caseSensitive).toBe(true);

    await act(async () => render(false));
    act(() => toggle.click());
    expect(replace.closest('[hidden]')).not.toBeNull();
    expect(matchCase.closest('[hidden]')).toBeNull();
    expect(matchCase.getAttribute('aria-checked')).toBe('true');
  });


  it('restores selection after destroying and recreating a session editor', async () => {
    useWorkspaceSessionStore.getState().reset();
    useWorkspaceSessionStore.getState().commitTarget(getSessionId(0), { kind: 'external', path: '/project/test.txt', scopePath: '/project', transitionId: null });
    const entryId = sessionFor(useWorkspaceSessionStore.getState(), 0).navigation.current!.id;
    const renderEditor = () => <SessionViewRecoveryContext.Provider value={{ sessionId: 0, entryId }}>
      <CodeEditor filePath="/project/test.txt" content="hello world" onChange={vi.fn()} />
    </SessionViewRecoveryContext.Provider>;
    await act(async () => root.render(renderEditor()));
    const first = EditorView.findFromDOM(container.querySelector<HTMLElement>('.cm-content')!)!;
    act(() => first.dispatch({ selection: { anchor: 8, head: 2 } }));
    await act(async () => root.render(null));
    await act(async () => root.render(renderEditor()));
    const next = EditorView.findFromDOM(container.querySelector<HTMLElement>('.cm-content')!)!;
    expect(next).not.toBe(first);
    expect(next.state.selection.main.anchor).toBe(8);
    expect(next.state.selection.main.head).toBe(2);
  });
  it('renders text content and synchronizes authoritative content without emitting an edit', async () => {
    const editorRef = createRef<CodeEditorHandle>();
    const onChange = vi.fn();

    await act(async () => root.render(
      <CodeEditor
        ref={editorRef}
        filePath="/project/empty.txt"
        content=""
        onChange={onChange}
      />
    ));

    expect(container.querySelector('.cm-editor')).not.toBeNull();
    expect(editorRef.current?.flushPendingChanges()).toBe('');

    await act(async () => root.render(
      <CodeEditor
        ref={editorRef}
        filePath="/project/empty.txt"
        content={'hello\n'}
        onChange={onChange}
      />
    ));

    expect(editorRef.current?.flushPendingChanges()).toBe('hello\n');
    const content = container.querySelector('.cm-content');
    expect(content?.textContent).toBe('hello');
    expect(content?.classList.contains('cm-lineWrapping')).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('reveals one-based source line and column without splitting a surrogate pair', async () => {
    const editorRef = createRef<CodeEditorHandle>();
    const content = '---\ntitle: Note\n---\n😀alpha\nlast';
    await act(async () => root.render(
      <CodeEditor ref={editorRef} filePath="/project/note.md" content={content} onChange={vi.fn()} />
    ));

    let result: { clamped: boolean } | null | undefined;
    act(() => { result = editorRef.current?.revealSourceLocation?.({ line: 4, column: 2 }); });
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>('.cm-content')!);
    expect(result).toEqual({ clamped: false });
    expect(view?.state.selection.main.from).toBe(view?.state.doc.line(4).from);

    act(() => { result = editorRef.current?.revealSourceLocation?.({ line: 99, column: 99 }); });
    expect(result).toEqual({ clamped: true });
    expect(view?.state.selection.main.from).toBe(view?.state.doc.line(5).to);
  });

  it('reveals Markdown heading anchors from source mode', async () => {
    const editorRef = createRef<CodeEditorHandle>();
    await act(async () => root.render(
      <CodeEditor ref={editorRef} filePath="/project/note.md" content={'# Intro\n\n## About Me'} onChange={vi.fn()} />
    ));
    let result: boolean | null | undefined;
    act(() => { result = editorRef.current?.revealSourceAnchor?.('about-me'); });
    const view = EditorView.findFromDOM(container.querySelector<HTMLElement>('.cm-content')!);
    expect(result).toBe(true);
    expect(view?.state.selection.main.from).toBe(view?.state.doc.line(3).from);
  });

  it('moves title tail into the source body after frontmatter', async () => {
    const editorRef = createRef<CodeEditorHandle>();
    const onChange = vi.fn();
    const initialContent = '---\nflowix_key: memo-1\n---\nExisting body';
    const bodyStart = '---\nflowix_key: memo-1\n---\n'.length;

    await act(async () => root.render(
      <CodeEditor
        ref={editorRef}
        filePath="/project/note.md"
        content={initialContent}
        onChange={onChange}
      />
    ));

    act(() => editorRef.current?.moveTitleToBody?.(' tail'));

    expect(editorRef.current?.flushPendingChanges()).toBe(
      '---\nflowix_key: memo-1\n---\n tail\n\nExisting body',
    );
    expect(onChange).toHaveBeenCalledWith(
      '---\nflowix_key: memo-1\n---\n tail\n\nExisting body',
    );
    const content = container.querySelector<HTMLElement>('.cm-content');
    const view = EditorView.findFromDOM(content!);
    expect(view?.state.selection.main.from).toBe(bodyStart);
  });

  it('mounts a scroll header inside CodeMirror scrollDOM', async () => {
    await act(async () => root.render(
      <CodeEditor
        filePath="/project/note.md"
        content={'---\nflowix_key: memo-1\n---\nBody'}
        onChange={vi.fn()}
        scrollHeader={<div data-testid="source-title">Title</div>}
      />
    ));

    const scroller = container.querySelector('.cm-scroller');
    expect(scroller).not.toBeNull();
    expect(container.querySelector('.code-editor--with-scroll-header')).not.toBeNull();
    expect(scroller?.querySelector('.cm-source-header [data-testid="source-title"]')?.textContent)
      .toBe('Title');
    expect(container.querySelector('.cm-content > .cm-source-header')).not.toBeNull();
  });

  it('keeps the source title for an empty memo body', async () => {
    await act(async () => root.render(
      <CodeEditor
        filePath="/project/empty.md"
        content=""
        onChange={vi.fn()}
        scrollHeader={<div data-testid="source-title">Empty note</div>}
      />
    ));

    expect(container.querySelector('.cm-content > .cm-source-header [data-testid="source-title"]')?.textContent)
      .toBe('Empty note');
    expect(container.querySelector('.cm-lineNumbers .cm-source-header-gutter-marker')).not.toBeNull();
    expect(container.querySelector('.cm-lineNumbers .cm-source-header-gutter-element')).not.toBeNull();
    expect(container.querySelector('.cm-foldGutter .cm-source-header-gutter-element')).not.toBeNull();
    const gutterElements = Array.from(container.querySelectorAll('.cm-lineNumbers .cm-gutterElement'));
    const titleGutterIndex = gutterElements.findIndex((element) =>
      element.querySelector('.cm-source-header-gutter-marker'));
    const firstLineIndex = gutterElements.findIndex((element) => element.textContent === '1');
    expect(titleGutterIndex).toBeGreaterThan(-1);
    expect(firstLineIndex).toBeGreaterThan(titleGutterIndex);
  });

  it('keeps the source header when the document content is synchronized', async () => {
    const header = <div data-testid="source-title">Title</div>;

    await act(async () => root.render(
      <CodeEditor
        filePath="/project/note.md"
        content={'---\nflowix_key: memo-1\n---\nFirst'}
        onChange={vi.fn()}
        scrollHeader={header}
      />
    ));

    await act(async () => root.render(
      <CodeEditor
        filePath="/project/note.md"
        content={'---\nflowix_key: memo-1\n---\nFirst\nSecond'}
        onChange={vi.fn()}
        scrollHeader={header}
      />
    ));

    expect(container.querySelector('.cm-content > .cm-source-header [data-testid="source-title"]')?.textContent)
      .toBe('Title');
  });

  it('tracks focus in the source header on the editor wrapper', async () => {
    await act(async () => root.render(
      <CodeEditor
        filePath="/project/note.md"
        content={'---\nflowix_key: memo-1\n---\nBody'}
        onChange={vi.fn()}
        scrollHeader={(
          <div className="source-document-title-row">
            <div contentEditable data-testid="source-title-editable" />
          </div>
        )}
      />
    ));

    const editor = container.querySelector<HTMLElement>('.code-editor');
    const title = container.querySelector<HTMLElement>('[data-testid="source-title-editable"]');
    expect(editor?.hasAttribute('data-source-header-focused')).toBe(false);

    act(() => title?.focus());
    expect(editor?.getAttribute('data-source-header-focused')).toBe('');

    act(() => title?.blur());
    expect(editor?.hasAttribute('data-source-header-focused')).toBe(false);
  });

  it('adds a dedicated gutter layer for the source header surface', async () => {
    await act(async () => root.render(
      <CodeEditor
        filePath="/project/note.md"
        content={'---\nflowix_key: memo-1\n---\nBody'}
        onChange={vi.fn()}
        scrollHeader={<div data-testid="source-title">Title</div>}
      />
    ));

    const gutterBackground = container.querySelector<HTMLElement>(
      '.cm-gutters > .cm-source-header-gutter-background',
    );
    expect(gutterBackground).not.toBeNull();
    expect(gutterBackground?.getAttribute('aria-hidden')).toBe('true');
  });

  it('renders an MD control in the source header gutter and switches modes on click', async () => {
    const onToggleEditorMode = vi.fn();

    await act(async () => root.render(
      <CodeEditor
        filePath="/project/note.md"
        content={'---\nflowix_key: memo-1\n---\nBody'}
        onChange={vi.fn()}
        onToggleEditorMode={onToggleEditorMode}
        sourceModeToggleLabel="Switch to rich text mode"
        scrollHeader={<div data-testid="source-title">Title</div>}
      />
    ));

    const toggle = container.querySelector<HTMLButtonElement>('.cm-source-mode-toggle');
    expect(toggle?.querySelector('svg')).not.toBeNull();
    expect(toggle?.querySelector('svg')?.getAttribute('viewBox')).toBe('48 96 160 68');
    const iconPath = toggle?.querySelector('path')?.getAttribute('d') ?? '';
    expect(iconPath).toContain('M128,104');
    expect(iconPath).not.toContain('M232,48H24');
    expect(toggle?.getAttribute('aria-label')).toBe('Switch to rich text mode');

    await act(async () => toggle?.click());
    expect(onToggleEditorMode).toHaveBeenCalledOnce();
  });

  it('focuses the source body after frontmatter', async () => {
    const editorRef = createRef<CodeEditorHandle>();
    const content = '---\nflowix_key: memo-1\n---\nBody';
    const bodyStart = '---\nflowix_key: memo-1\n---\n'.length;

    await act(async () => root.render(
      <CodeEditor
        ref={editorRef}
        filePath="/project/note.md"
        content={content}
        onChange={vi.fn()}
      />
    ));

    act(() => editorRef.current?.focusStart?.());

    const codeContent = container.querySelector<HTMLElement>('.cm-content');
    const view = EditorView.findFromDOM(codeContent!);
    expect(view?.state.selection.main.from).toBe(bodyStart);
    expect(view?.state.selection.main.to).toBe(bodyStart);
  });

  it('uses the current editability when moving the title tail', async () => {
    const editorRef = createRef<CodeEditorHandle>();
    const initialContent = '---\nflowix_key: memo-1\n---\nExisting body';

    await act(async () => root.render(
      <CodeEditor
        ref={editorRef}
        filePath="/project/note.md"
        content={initialContent}
        editable={false}
        onChange={vi.fn()}
      />
    ));

    await act(async () => root.render(
      <CodeEditor
        ref={editorRef}
        filePath="/project/note.md"
        content={initialContent}
        editable
        onChange={vi.fn()}
      />
    ));

    act(() => editorRef.current?.moveTitleToBody?.(' tail'));

    expect(editorRef.current?.flushPendingChanges()).toContain(' tail\n\nExisting body');
  });

  it('colors supported languages through Shiki inline styles', async () => {
    await act(async () => root.render(
      <CodeEditor
        filePath="/project/example.js"
        content={'const answer = "yes";'}
        onChange={vi.fn()}
      />
    ));

    await act(async () => {
      await vi.waitFor(() => {
        // #123456 is serialized by the DOM as rgb(18, 52, 86).
        const colored = Array.from(container.querySelectorAll<HTMLSpanElement>('.cm-content span'))
          .find((el) => el.style.color === 'rgb(18, 52, 86)');
        expect(colored?.textContent).toBe('const answer = "yes";');
      });
    });
  });

  it('falls back to stable tagHighlighter classes for unsupported languages', async () => {
    await act(async () => root.render(
      <CodeEditor
        filePath="/project/example.pl"
        content={'if ($x) { print "yes"; }'}
        onChange={vi.fn()}
      />
    ));

    await act(async () => {
      await vi.waitFor(() => {
        expect(container.querySelector('.cm-code-keyword')?.textContent).toBe('if');
        expect(container.querySelector('.cm-code-string')?.textContent).toBe('"yes"');
      });
    });
  });

  it('selects the focused CodeMirror document through the shared action', async () => {
    await act(async () => root.render(
      <ShortcutsProvider overrides={{}}>
        <CodeEditor
          filePath="/project/example.md"
          content={'First\nSecond'}
          onChange={vi.fn()}
        />
      </ShortcutsProvider>
    ));

    const content = container.querySelector<HTMLElement>('.cm-content');
    expect(content).not.toBeNull();
    content!.focus();
    const event = new KeyboardEvent('keydown', {
      key: 'a',
      code: 'KeyA',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => content!.dispatchEvent(event));

    const view = EditorView.findFromDOM(content!);
    expect(event.defaultPrevented).toBe(true);
    expect(view?.state.selection.main.from).toBe(0);
    expect(view?.state.selection.main.to).toBe(view?.state.doc.length);
  });

  it('undoes and redoes the focused CodeMirror document through shared actions', async () => {
    await act(async () => root.render(
      <ShortcutsProvider overrides={{}}>
        <CodeEditor
          filePath="/project/example.md"
          content="Before"
          onChange={vi.fn()}
        />
      </ShortcutsProvider>
    ));

    const content = container.querySelector<HTMLElement>('.cm-content');
    const view = EditorView.findFromDOM(content!);
    content!.focus();
    act(() => {
      view!.dispatch({ changes: { from: 6, insert: ' after' } });
    });
    expect(view!.state.doc.toString()).toBe('Before after');

    const press = (key: string, shiftKey = false) => {
      const event = new KeyboardEvent('keydown', {
        key,
        code: key === 'z' ? 'KeyZ' : 'KeyY',
        metaKey: getPlatform() === 'mac',
        ctrlKey: getPlatform() !== 'mac',
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      act(() => content!.dispatchEvent(event));
      expect(event.defaultPrevented).toBe(true);
    };

    press('z');
    expect(view!.state.doc.toString()).toBe('Before');
    press('z', true);
    expect(view!.state.doc.toString()).toBe('Before after');
  });

  it('exposes non-empty selections without changing CodeMirror selection state', async () => {
    await act(async () => root.render(
      <CodeEditor
        filePath="/project/example.md"
        content={'First\nSecond'}
        onChange={vi.fn()}
        scrollHeader={<div data-testid="source-title">Title</div>}
      />
    ));

    const content = container.querySelector<HTMLElement>('.cm-content');
    const editor = container.querySelector<HTMLElement>('.cm-editor');
    const view = EditorView.findFromDOM(content!);
    expect(editor?.hasAttribute('data-has-range-selection')).toBe(false);

    act(() => {
      view?.dispatch({ selection: { anchor: 0, head: 5 } });
    });

    expect(view?.state.selection.main.from).toBe(0);
    expect(view?.state.selection.main.to).toBe(5);
    expect(editor?.getAttribute('data-has-range-selection')).toBe('');

    act(() => {
      view?.dispatch({ selection: { anchor: 5, head: 5 } });
    });

    expect(editor?.hasAttribute('data-has-range-selection')).toBe(false);
  });

  it('keeps the range marker scoped to source memo editors', async () => {
    await act(async () => root.render(
      <CodeEditor
        filePath="/project/example.ts"
        content={'const value = 1;'}
        onChange={vi.fn()}
      />
    ));

    const content = container.querySelector<HTMLElement>('.cm-content');
    const editor = container.querySelector<HTMLElement>('.cm-editor');
    const view = EditorView.findFromDOM(content!);

    act(() => {
      view?.dispatch({ selection: { anchor: 0, head: 5 } });
    });

    expect(editor?.hasAttribute('data-has-range-selection')).toBe(false);
  });
});
