import { afterEach, describe, expect, it } from 'vitest'
import { Editor, Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'

/**
 * `mount()` used to build a second ProseMirror view without tearing down the
 * first one. The orphaned view kept its plugin views alive, and because
 * `dispatchTransaction` always applies to the editor's *current* view, anything
 * the orphan dispatched afterwards was rejected with
 * `RangeError: Applying a mismatched transaction` — which is how the Shiki
 * decoration pass failed on every document that had code blocks.
 */
describe('editor mount lifecycle', () => {
  const editors: Editor[] = []

  afterEach(() => {
    for (const editor of editors) {
      if (!editor.isDestroyed) editor.destroy()
    }
    editors.length = 0
  })

  function trackViews() {
    const attached: EditorView[] = []
    const destroyed: EditorView[] = []
    const extension = Extension.create({
      name: 'mountProbe',
      addProseMirrorPlugins() {
        return [
          new Plugin({
            key: new PluginKey('mountProbe'),
            view: (editorView) => {
              attached.push(editorView)
              return {
                destroy: () => destroyed.push(editorView),
              }
            },
          }),
        ]
      },
    })
    return { extension, attached, destroyed }
  }

  /** Detached-until-appended host; ProseMirror needs a real parent to mount. */
  function mountHost(): HTMLElement {
    const host = document.createElement('div')
    document.body.appendChild(host)
    return host
  }

  it('destroys the previous view when mounted again', () => {
    const { extension, attached, destroyed } = trackViews()
    // No `element`: the default is a detached div, so the constructor mounts.
    const editor = new Editor({ extensions: [StarterKit, extension], content: '<p>one</p>' })
    editors.push(editor)

    expect(attached).toHaveLength(1)
    const firstView = attached[0]

    const host = mountHost()
    editor.mount(host)

    expect(destroyed).toContain(firstView)
    expect(firstView.isDestroyed).toBe(true)
    // The invariant that used to break: exactly one live view per editor.
    // Dedupe because ProseMirror may bind a plugin view twice to the same
    // EditorView while it reconfigures; identity is what matters here.
    const live = [...new Set(attached.filter((view) => !view.isDestroyed))]
    expect(live).toHaveLength(1)
    expect(editor.view).toBe(live[0])
    // The document survives the remount, so the new view can keep serving it.
    expect(editor.state.doc).toBe(editor.view.state.doc)
    expect(editor.getText()).toContain('one')
    host.remove()
  })

  it('accepts transactions after a remount instead of rejecting them', () => {
    const { extension, attached } = trackViews()
    const editor = new Editor({ extensions: [StarterKit, extension], content: '<p>one</p>' })
    editors.push(editor)

    const host = mountHost()
    editor.mount(host)

    // Dispatched through the live view, as the Shiki plugin does; this threw
    // `Applying a mismatched transaction` while the orphaned view existed.
    expect(() => {
      editor.view.dispatch(editor.view.state.tr.insertText('two', 1))
    }).not.toThrow()
    expect(editor.getText()).toContain('two')
    expect(attached.at(-1)).toBe(editor.view)
    host.remove()
  })

  it('does not create a throwaway view when element is null', () => {
    const { extension, attached } = trackViews()
    const editor = new Editor({
      element: null,
      extensions: [StarterKit, extension],
      content: '<p>one</p>',
    })
    editors.push(editor)

    expect(attached).toHaveLength(0)

    const host = mountHost()
    editor.mount(host)

    expect(attached).toHaveLength(1)
    expect(editor.view).toBe(attached[0])
    host.remove()
  })
})
