import { Extension } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { Transaction } from '@tiptap/pm/state'
import { ReplaceStep } from '@tiptap/pm/transform'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

import { LIST_TYPES } from './list-structure'

const LIST_WITHOUT_TAIL_GAP = 'data-editor-list-tail-gap'
const listSpacingKey = new PluginKey<DecorationSet>('editorListSpacing')

function buildListSpacingDecorations(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = []

  function visit(parent: PMNode, parentPos: number, insideList: boolean): void {
    let offset = 0
    parent.forEach((child, _childOffset, index) => {
      const childPos = parentPos + 1 + offset
      const isList = LIST_TYPES.has(child.type.name)
      const nextSibling = parent.maybeChild(index + 1)
      const continuesListRun = nextSibling ? LIST_TYPES.has(nextSibling.type.name) : false

      if (isList && (insideList || continuesListRun)) {
        decorations.push(Decoration.node(childPos, childPos + child.nodeSize, {
          [LIST_WITHOUT_TAIL_GAP]: 'true',
        }))
      }

      visit(child, childPos, insideList || isList)
      offset += child.nodeSize
    })
  }

  visit(doc, -1, false)
  return DecorationSet.create(doc, decorations)
}

/**
 * List spacing depends on block siblings, so ordinary inline edits can map the
 * existing decorations. Rebuild only when a step may have changed block shape.
 */
function transactionMayChangeBlockStructure(transaction: Transaction): boolean {
  return transaction.steps.some((step, index) => {
    if (step instanceof ReplaceStep) {
      const oldDoc = transaction.docs[index] ?? (index === 0 ? transaction.before : undefined)
      // Some editor command transactions do not retain intermediate docs.
      // Rebuild conservatively when a step's pre-change document is unavailable.
      if (!oldDoc) return true
      const $from = oldDoc.resolve(step.from)
      const $to = oldDoc.resolve(step.to)
      if ($from.parent !== $to.parent || !$from.parent.isTextblock) return true

      let replacesBlock = false
      step.slice.content.forEach(node => {
        if (!node.isInline) replacesBlock = true
      })
      return replacesBlock
    }

    // Other mapped steps can wrap, unwrap, or replace block nodes. Steps with
    // no positional mapping (for example, mark and attribute changes) cannot
    // alter which lists are block siblings.
    let hasMappedRange = false
    step.getMap().forEach(() => { hasMappedRange = true })
    return hasMappedRange
  })
}

/** Assign list-run spacing from the document tree instead of CSS sibling queries. */
export const EditorListSpacing = Extension.create({
  name: 'editorListSpacing',

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: listSpacingKey,
        state: {
          init: (_config, state) => buildListSpacingDecorations(state.doc),
          apply: (transaction, value) => {
            if (!transaction.docChanged) return value
            if (transactionMayChangeBlockStructure(transaction)) {
              return buildListSpacingDecorations(transaction.doc)
            }
            return value.map(transaction.mapping, transaction.doc)
          },
        },
        props: {
          decorations: state => listSpacingKey.getState(state),
        },
      }),
    ]
  },
})
