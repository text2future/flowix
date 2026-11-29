import { describe, expect, it } from 'vitest'
import type { Editor } from '@tiptap/core'
import { Schema } from 'prosemirror-model'
import { EditorState, TextSelection } from 'prosemirror-state'

import {
  getCurrentBlockInfo,
} from './block-info'

function createListSchema() {
  return new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { group: 'block', content: 'text*' },
      text: { group: 'inline' },
      bulletList: { group: 'block', content: 'listItem+' },
      listItem: { content: 'paragraph block*' },
    },
  })
}

describe('getCurrentBlockInfo list items', () => {
  it('resolves the nearest nested list item instead of the outer list', () => {
    const schema = createListSchema()
    const nestedItem = schema.nodes.listItem.create(null, schema.nodes.paragraph.create(null, schema.text('nested')))
    const outerItem = schema.nodes.listItem.create(null, [
      schema.nodes.paragraph.create(null, schema.text('outer')),
      schema.nodes.bulletList.create(null, nestedItem),
    ])
    const doc = schema.nodes.doc.create(null, schema.nodes.bulletList.create(null, outerItem))
    const nestedItemPos = (() => {
      let result = -1
      doc.descendants((node, pos) => {
        if (node.type.name === 'listItem' && node.textContent === 'nested') result = pos
        return true
      })
      return result
    })()
    const state = EditorState.create({
      schema,
      doc,
      selection: TextSelection.create(doc, nestedItemPos + 3),
    })
    const li = document.createElement('li')
    const editor = {
      isDestroyed: false,
      view: {
        state,
        nodeDOM: (pos: number) => pos === nestedItemPos ? li : null,
      },
    } as unknown as Editor

    const info = getCurrentBlockInfo(editor)

    expect(info?.typeName).toBe('listItem')
    expect(info?.pos).toBe(nestedItemPos)
    expect(info?.dom).toBe(li)
  })
})
