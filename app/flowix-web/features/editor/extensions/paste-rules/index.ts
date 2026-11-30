import type { DocumentResourceContext } from '@/lib/document-resource-context';
import type { LocalLinkContext } from '@/lib/local-link-reference';
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { readClipboardSnapshot, type ClipboardSnapshot } from '@features/editor/extensions/paste-rules/clipboard';
import { createManagedPasteRules, executeManagedPasteRules } from '@features/editor/extensions/paste-rules/rules';
import { hasImportableHtml, isInternalEditorHtml, sanitizeExternalHtml } from '@features/editor/extensions/paste-rules/html-sanitizer';
import type { PasteContext } from '@features/editor/extensions/paste-rules/types';
import type { Editor } from '@tiptap/core';
import { pasteTableCells } from './table-cell-paste';

interface PasteDocumentContext extends DocumentResourceContext {
  linkContext?: LocalLinkContext;
}

declare module '@tiptap/core' {
  interface Storage {
    managedPasteRules: { documentContext: (ownerPath?: string) => PasteDocumentContext };
  }
}

function createPasteContext(editor: Editor, snapshot: ClipboardSnapshot, event: ClipboardEvent, ownerPath?: string): PasteContext {
  const documentContext = editor.storage.managedPasteRules?.documentContext(ownerPath) ?? { ownerPath };
  return { ...snapshot, ...documentContext, editor, view: editor.view, event };
}

export const ManagedPasteRules = Extension.create<{
  getLinkContext?: (ownerPath?: string) => LocalLinkContext | undefined;
  ownerPath?: string;
  getContext?: () => DocumentResourceContext;
}>({
  name: 'managedPasteRules',
  priority: 1100,

  addOptions() {
    return {
      getLinkContext: undefined,
      ownerPath: undefined,
      getContext: undefined,
    };
  },

  addStorage() {
    return {
      documentContext: (ownerPath?: string): PasteDocumentContext => {
        const context = this.options.getContext?.() ?? { ownerPath: this.options.ownerPath, documentPath: this.options.ownerPath };
        const documentPath = context.documentPath ?? ownerPath ?? context.ownerPath;
        return {
          ...context,
          ...(ownerPath ? { ownerPath } : {}),
          documentPath,
          linkContext: this.options.getLinkContext?.(documentPath),
        };
      },
    };
  },

  addProseMirrorPlugins() {
    const rules = createManagedPasteRules();

    return [
      new Plugin({
        key: new PluginKey('managedPasteRules'),
        props: {
          // Clean external webpage markup before ProseMirror parses the
          // clipboard into a Slice. Keeping the native paste path gives us one
          // standard transaction, schema-driven parsing, and native history.
          transformPastedHTML: (html) => isInternalEditorHtml(html)
            ? html
            : sanitizeExternalHtml(html),
          handlePaste: (_view, event) => {
            const clipboardData = event.clipboardData;
            if (!clipboardData) return false;
            const snapshot = readClipboardSnapshot(clipboardData);
            if (pasteTableCells(this.editor.view, snapshot)) {
              event.preventDefault();
              event.stopPropagation();
              return true;
            }
            const ownerPath = this.options.getContext?.().ownerPath ?? this.options.ownerPath;
            if (snapshot.html && !hasImportableHtml(snapshot.html) && snapshot.text) {
              event.preventDefault();
              return pasteClipboardSnapshot(this.editor, { ...snapshot, html: '' }, ownerPath);
            }

            const ctx = createPasteContext(this.editor, snapshot, event, ownerPath);

            const result = executeManagedPasteRules(ctx, rules);
            if (result === 'handled') {
              event.preventDefault();
              event.stopPropagation();
              return true;
            }

            return false;
          },
        },
      }),
    ];
  },
});

function createSyntheticPasteEvent(): ClipboardEvent {
  try {
    return new ClipboardEvent('paste', { bubbles: true, cancelable: true });
  } catch {
    return new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
  }
}

/**
 * Re-enter the same paste pipeline used by native ProseMirror paste events.
 * The snapshot is intentionally supplied explicitly so callers can paste a
 * transformed payload without exposing the original clipboard contents to
 * the rules a second time.
 */
export function pasteClipboardSnapshot(
  editor: Editor,
  snapshot: ClipboardSnapshot,
  ownerPath?: string,
): boolean {
  // This path is also used when a title paste sends its body remainder into
  // the editor. Make the target editor explicit for the duration of the
  // programmatic paste; the title editor may restore its own focus on the
  // next animation frame according to the independent undo-domain policy.
  editor.view.focus();
  if (pasteTableCells(editor.view, snapshot)) return true;
  const event = createSyntheticPasteEvent();
  const ctx = createPasteContext(editor, snapshot, event, ownerPath);
  const result = executeManagedPasteRules(ctx);
  if (result === 'handled') return true;

  if (snapshot.markdown.trim().length > 0) {
    return editor.view.pasteText(snapshot.markdown, event);
  }
  if (snapshot.html.trim().length > 0) {
    return editor.view.pasteHTML(snapshot.html, event);
  }
  if (snapshot.text.length > 0) {
    return editor.view.pasteText(snapshot.text, event);
  }
  return false;
}

export default ManagedPasteRules;
