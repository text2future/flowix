import type { Node as ProseMirrorNode } from 'prosemirror-model'
import type { BundledLanguage, BundledTheme } from 'shiki'

import { findChildren } from '@tiptap/core'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

import { getShikiLanguageDefinition } from '@features/editor/extensions/codeblock-shiki/shiki/shiki-languages'

interface DecorationsOptions {
  doc: ProseMirrorNode
  name: string
  defaultTheme: BundledTheme
  defaultLanguage: BundledLanguage | 'plaintext' | null | undefined
}

export interface ShikiHighlightInput {
  /** ProseMirror position immediately inside the codeBlock node. */
  from: number
  text: string
  language: string
  theme: string
}

export interface ShikiHighlightToken {
  content: string
  color: string
}

export interface ShikiHighlightBlockResult {
  from: number
  lines: ShikiHighlightToken[][]
}

// Shiki exposes VS Code TextMate's FontStyle as a bit mask:
// italic = 1, bold = 2, underline = 4, strikethrough = 8.
// Keep the conversion local so the editor only needs the token data and does
// not have to render Shiki's HTML output inside ProseMirror's contentDOM.
const FONT_STYLE_ITALIC = 1
const FONT_STYLE_BOLD = 2
const FONT_STYLE_UNDERLINE = 4
const FONT_STYLE_STRIKETHROUGH = 8

export function getTokenStyle(token: {
  color?: string
  bgColor?: string
  fontStyle?: number
}): string {
  const styles: string[] = []
  if (token.color) styles.push(`color: ${token.color}`)
  if (token.bgColor) styles.push(`background-color: ${token.bgColor}`)

  const fontStyle = token.fontStyle ?? 0
  if (fontStyle & FONT_STYLE_ITALIC) styles.push('font-style: italic')
  if (fontStyle & FONT_STYLE_BOLD) styles.push('font-weight: bold')

  const decorations: string[] = []
  if (fontStyle & FONT_STYLE_UNDERLINE) decorations.push('underline')
  if (fontStyle & FONT_STYLE_STRIKETHROUGH) decorations.push('line-through')
  if (decorations.length > 0) styles.push(`text-decoration: ${decorations.join(' ')}`)

  return styles.join('; ')
}

interface MermaidTokenColors {
  keyword: string
  string: string
  variable: string
  comment: string
  operator: string
  number: string
}

// The Shiki Mermaid grammar returns standalone source as one default-colored
// token. Use semantic editor roles so its lightweight syntax colors follow the
// active Flowix palette just like the rest of the editor.
const MERMAID_COLORS: MermaidTokenColors = {
  keyword: 'var(--editor-code-keyword)',
  string: 'var(--editor-code-string)',
  variable: 'var(--editor-code-variable)',
  comment: 'var(--editor-code-comment)',
  operator: 'var(--editor-code-operator)',
  number: 'var(--editor-code-number)',
}

const MERMAID_KEYWORDS = new Set([
  'architecture-beta',
  'block-beta',
  'class',
  'classDef',
  'click',
  'C4Context',
  'direction',
  'erDiagram',
  'else',
  'end',
  'flowchart',
  'gantt',
  'gitGraph',
  'graph',
  'journey',
  'linkStyle',
  'mindmap',
  'note',
  'participant',
  'pie',
  'quadrantChart',
  'rect',
  'requirementDiagram',
  'section',
  'sequenceDiagram',
  'stateDiagram',
  'stateDiagram-v2',
  'style',
  'subgraph',
  'sankey-beta',
  'timeline',
  'title',
  'xychart-beta',
])

const MERMAID_DIRECTIONS = new Set(['TB', 'TD', 'BT', 'RL', 'LR'])

const MERMAID_EDGE_PATTERN = /^(?:[-.=~]{2,}[>x]?|[<][-=.]{2,})/

function getMermaidDecorations(
  block: { node: ProseMirrorNode; pos: number },
): Decoration[] {
  const colors = MERMAID_COLORS
  const decorations: Decoration[] = []
  const source = block.node.textContent
  let lineStart = 0

  const add = (from: number, to: number, color: string) => {
    if (from >= to) return
    decorations.push(Decoration.inline(block.pos + 1 + from, block.pos + 1 + to, {
      style: `color: ${color}`,
    }))
  }

  for (const line of source.split('\n')) {
    let index = 0
    while (index < line.length) {
      const absoluteIndex = lineStart + index

      if (line.startsWith('%%', index)) {
        add(absoluteIndex, lineStart + line.length, colors.comment)
        break
      }

      const character = line[index]
      if (/\s/.test(character)) {
        index += 1
        continue
      }

      if (character === '"' || character === "'") {
        const quote = character
        let end = index + 1
        while (end < line.length && line[end] !== quote) end += 1
        if (end < line.length) end += 1
        add(absoluteIndex, lineStart + end, colors.string)
        index = end
        continue
      }

      if (character === '|') {
        const end = line.indexOf('|', index + 1)
        if (end !== -1) {
          add(absoluteIndex, lineStart + end + 1, colors.string)
          index = end + 1
          continue
        }
      }

      const edge = line.slice(index).match(MERMAID_EDGE_PATTERN)?.[0]
      if (edge) {
        add(absoluteIndex, absoluteIndex + edge.length, colors.operator)
        index += edge.length
        continue
      }

      if (/[[\](){}<>]/.test(character)) {
        add(absoluteIndex, absoluteIndex + 1, colors.operator)
        index += 1
        continue
      }

      const number = line.slice(index).match(/^\d+(?:\.\d+)?/)
      if (number) {
        add(absoluteIndex, absoluteIndex + number[0].length, colors.number)
        index += number[0].length
        continue
      }

      const word = line.slice(index).match(/^[\w-]+/u)?.[0]
      if (word) {
        const color = MERMAID_KEYWORDS.has(word) || MERMAID_DIRECTIONS.has(word)
          ? colors.keyword
          : colors.variable
        add(absoluteIndex, absoluteIndex + word.length, color)
        index += word.length
        continue
      }

      index += 1
    }
    lineStart += line.length + 1
  }

  return decorations
}

// ── --editor-code-theme CSS var 缓存 ──────────────────────────────
//
// `collectShikiHighlightInputs` needs the active Shiki theme for Worker jobs.
// Theme changes are infrequent, so cache the computed-style read and avoid
// forcing layout while collecting code blocks on ordinary editor updates.
// `shiki-plugin.ts` invalidates this cache when `app-theme-changed` fires.
let cachedCssTheme: string | null | undefined = undefined

function readCssTheme(): string {
  if (cachedCssTheme !== undefined) return cachedCssTheme ?? ''
  if (typeof document === 'undefined') {
    cachedCssTheme = null
    return ''
  }
  cachedCssTheme = getComputedStyle(document.documentElement)
    .getPropertyValue('--editor-code-theme')
    .trim()
  return cachedCssTheme ?? ''
}

/** Invalidate the cached CSS theme before the Worker recomputes decorations. */
export function invalidateShikiThemeCache() {
  cachedCssTheme = undefined
}

export function collectShikiHighlightInputs({
  doc,
  name,
  defaultTheme,
  defaultLanguage,
}: DecorationsOptions): { codeBlockCount: number; blocks: ShikiHighlightInput[] } {
  let codeBlockCount = 0
  const blocks: ShikiHighlightInput[] = []
  const cssTheme = readCssTheme()

  findChildren(doc, node => node.type.name === name).forEach((block) => {
    codeBlockCount += 1
    const rawLanguage = String(block.node.attrs.language || defaultLanguage || 'plaintext')
    if (rawLanguage.toLowerCase() === 'mermaid') return
    const language = getShikiLanguageDefinition(rawLanguage)?.id ?? 'plaintext'
    blocks.push({
      from: block.pos + 1,
      text: block.node.textContent,
      language,
      theme: cssTheme || block.node.attrs.theme || defaultTheme,
    })
  })

  return { codeBlockCount, blocks }
}

export function getDecorations({ doc, name }: DecorationsOptions) {
  const decorations: Decoration[] = []
  const codeBlocks = findChildren(doc, node => node.type.name === name)

  codeBlocks.forEach((block) => {
    if ((block.node.attrs.language || '').toLowerCase() !== 'mermaid') return
    decorations.push(...getMermaidDecorations(block))
  })

  return DecorationSet.create(doc, decorations)
}

export function createShikiDecorationSet(
  doc: ProseMirrorNode,
  options: DecorationsOptions,
  inputs: readonly ShikiHighlightInput[],
  results: readonly ShikiHighlightBlockResult[],
): DecorationSet {
  const decorations: Decoration[] = []
  const resultsByPosition = new Map(results.map((result) => [result.from, result]))

  for (const input of inputs) {
    const node = doc.nodeAt(input.from - 1)
    if (!node || node.type.name !== options.name || node.textContent !== input.text) continue
    const result = resultsByPosition.get(input.from)
    if (!result) continue

    let from = input.from
    result.lines.forEach((lineTokens, lineIndex) => {
      for (const token of lineTokens) {
        if (!token.content.length) continue
        const to = from + token.content.length
        decorations.push(Decoration.inline(from, to, {
          style: `color: ${token.color}`,
        }))
        from = to
      }
      if (lineIndex < result.lines.length - 1) from += 1
    })
  }

  return getDecorations(options).add(doc, decorations)
}
