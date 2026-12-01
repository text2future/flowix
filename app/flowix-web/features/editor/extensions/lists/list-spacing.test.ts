import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TaskItem } from '@tiptap/extension-task-item'
import { TaskList } from '@tiptap/extension-task-list'
import { afterEach, describe, expect, it } from 'vitest'

import { EditorListSpacing } from './list-spacing'

const paragraph = (text?: string) => ({
  type: 'paragraph',
  ...(text ? { content: [{ type: 'text', text }] } : {}),
})
const item = (text: string, child?: object) => ({
  type: 'listItem',
  content: [paragraph(text), ...(child ? [child] : [])],
})

const editors: Editor[] = []
const elements: HTMLElement[] = []

function createEditor(content: object[]): Editor {
  const element = document.createElement('div')
  document.body.append(element)
  elements.push(element)
  const editor = new Editor({
    element,
    extensions: [
      StarterKit.configure({ trailingNode: false }),
      TaskList,
      TaskItem.configure({ nested: true }),
      EditorListSpacing,
    ],
    content: { type: 'doc', content },
  })
  editors.push(editor)
  return editor
}

function listTailGapState(editor: Editor): boolean[] {
  return [...editor.view.dom.querySelectorAll('ul, ol')]
    .map(list => list.getAttribute('data-editor-list-tail-gap') === 'true')
}

afterEach(() => {
  editors.splice(0).forEach(editor => editor.destroy())
  elements.splice(0).forEach(element => element.remove())
})

describe('EditorListSpacing', () => {
  it('marks nested and non-final lists without changing document content', () => {
    const content = [
      { type: 'bulletList', content: [item('A')] },
      { type: 'orderedList', content: [item('B')] },
      paragraph('Between'),
      { type: 'bulletList', content: [item('C', { type: 'bulletList', content: [item('Nested')] })] },
    ]
    const editor = createEditor(content)

    expect(listTailGapState(editor)).toEqual([true, false, false, true])
    expect(editor.getJSON().content?.map(node => node.type)).toEqual(content.map(node => node.type))
    expect(JSON.stringify(editor.getJSON())).not.toContain('data-editor-list-tail-gap')
  })

  it('updates tail-gap ownership after a document replacement merges adjacent lists', () => {
    const editor = createEditor([
      { type: 'bulletList', content: [item('A')] },
      paragraph(),
      { type: 'bulletList', content: [item('B')] },
    ])

    expect(listTailGapState(editor)).toEqual([false, false])

    editor.commands.setContent({
      type: 'doc',
      content: [{ type: 'bulletList', content: [item('A'), item('B')] }],
    })

    expect(listTailGapState(editor)).toEqual([false])
    expect(JSON.stringify(editor.getJSON())).not.toContain('data-editor-list-tail-gap')
  })

  it('maps spacing decorations through inline edits without changing list structure', () => {
    const editor = createEditor([
      { type: 'bulletList', content: [item('A')] },
      { type: 'bulletList', content: [item('B')] },
    ])

    expect(listTailGapState(editor)).toEqual([true, false])
    editor.commands.insertContentAt(3, 'x')
    expect(listTailGapState(editor)).toEqual([true, false])
  })

  it('marks newly adjacent lists in the Backspace transaction after the empty paragraph is removed', () => {
    const editor = createEditor([
      { type: 'bulletList', content: [item('A')] },
      paragraph(),
      { type: 'bulletList', content: [item('B')] },
    ])
    let emptyParagraphPos = -1
    editor.state.doc.descendants((node, pos, parent) => {
      if (node.type.name === 'paragraph' && node.content.size === 0 && parent?.type.name === 'doc') {
        emptyParagraphPos = pos
      }
    })
    expect(emptyParagraphPos).toBeGreaterThanOrEqual(0)
    editor.commands.setTextSelection(emptyParagraphPos + 1)
    const documentTransactions: boolean[] = []
    editor.on('transaction', ({ transaction }) => { documentTransactions.push(transaction.docChanged) })

    expect(editor.commands.keyboardShortcut('Backspace')).toBe(true)

    expect(documentTransactions.filter(Boolean)).toHaveLength(1)
    expect(editor.state.doc.content.content.map(node => node.type.name)).toEqual(['bulletList', 'bulletList'])
    expect(editor.state.doc.firstChild?.childCount).toBe(1)
    expect(listTailGapState(editor)).toEqual([true, false])
  })
})
