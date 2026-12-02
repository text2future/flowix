import type { Editor } from '@tiptap/core'
import { Maximize2, Minimize2 } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { useHeadingOutlineStore } from '@features/editor/store/heading-outline-store'
import { PopupScrollArea } from '@shared/ui/popup-scroll-area'

const HEADING_SELECTOR = 'h1, h2, h3, h4'
const NON_DOCUMENT_HEADING_SELECTOR = '.frontmatter-property-node'
const MAX_OUTLINE_ITEMS = 30
const REVEAL_DELAY_MS = 450
const HEADING_REFRESH_DEBOUNCE_MS = 200
const SCROLL_OFFSET_PX = 16
const POPOVER_WIDTH_PX = 253
const VIEWPORT_PADDING_PX = 8
/** 活动条目与列表视口上下边缘之间留出的余量，避免贴边显得被裁切。 */
const ACTIVE_ITEM_SCROLL_MARGIN_PX = 4

export interface HeadingItem {
  element: HTMLElement
  level: 1 | 2 | 3 | 4
  text: string
}

export function extractHeadings(editorRoot: HTMLElement): HeadingItem[] {
  return Array.from(editorRoot.querySelectorAll<HTMLElement>(HEADING_SELECTOR))
    .filter((heading) => !heading.closest(NON_DOCUMENT_HEADING_SELECTOR))
    .map((element) => ({
      element,
      level: Number(element.tagName.slice(1)) as HeadingItem['level'],
      text: element.textContent?.trim() ?? '',
    }))
}

/**
 * Keep the compact outline usable for long documents by dropping the least
 * important heading levels first. This only changes the navigation; the
 * document headings themselves remain untouched.
 */
export function filterHeadingsForOutline(headings: HeadingItem[]): HeadingItem[] {
  if (headings.length <= MAX_OUTLINE_ITEMS) return headings

  const withoutH4 = headings.filter((heading) => heading.level !== 4)
  if (withoutH4.length <= MAX_OUTLINE_ITEMS) return withoutH4

  // H1/H2 are always retained. If those alone exceed the limit, showing more
  // than 30 items is preferable to hiding structural headings.
  return withoutH4.filter((heading) => heading.level !== 3)
}

export function getNavigationActiveElement(
  allHeadings: HeadingItem[],
  visibleHeadings: HeadingItem[],
  activeElement: HTMLElement | null,
): HTMLElement | null {
  if (!activeElement) return null

  const visibleElements = new Set(visibleHeadings.map((heading) => heading.element))
  const activeIndex = allHeadings.findIndex((heading) => heading.element === activeElement)
  if (activeIndex < 0) return null

  for (let index = activeIndex; index >= 0; index -= 1) {
    const element = allHeadings[index].element
    if (visibleElements.has(element)) return element
  }

  return null
}

/**
 * 目录列表比可视区高时，保证当前活动条目留在视口内：只做最小幅度滚动
 * （贴近上/下边缘），不做居中，避免文档滚动时列表反复大幅跳动。
 */
export function calculateActiveItemScrollTop(
  currentScrollTop: number,
  itemTop: number,
  itemHeight: number,
  viewportHeight: number,
): number {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return currentScrollTop

  const visibleTop = currentScrollTop
  const visibleBottom = currentScrollTop + viewportHeight
  const paddedTop = itemTop - ACTIVE_ITEM_SCROLL_MARGIN_PX
  const paddedBottom = itemTop + itemHeight + ACTIVE_ITEM_SCROLL_MARGIN_PX

  if (paddedTop < visibleTop) return Math.max(0, paddedTop)
  if (paddedBottom > visibleBottom) return Math.max(0, paddedBottom - viewportHeight)
  return currentScrollTop
}

function readHeadings(editor: Editor): HeadingItem[] {
  if (editor.isDestroyed) return []
  return extractHeadings(editor.view.dom)
}

/**
 * The outline is derived from the rendered DOM, so every update used to force a
 * full `querySelectorAll` plus a state commit. Compare before committing so
 * typing inside a paragraph does not touch the outline at all.
 */
function sameHeadings(left: HeadingItem[], right: HeadingItem[]): boolean {
  if (left.length !== right.length) return false
  for (let index = 0; index < left.length; index += 1) {
    const previous = left[index]
    const next = right[index]
    if (previous.element !== next.element || previous.level !== next.level || previous.text !== next.text) {
      return false
    }
  }
  return true
}

function getScrollContainer(editor: Editor): HTMLElement | null {
  if (editor.isDestroyed) return null
  return editor.view.dom.closest<HTMLElement>('.editor-content')
}

function getEditorSurface(editor: Editor): HTMLElement | null {
  if (editor.isDestroyed) return null
  return editor.view.dom.closest<HTMLElement>('.markdown-editor')
}

function getActiveHeadingIndex(headings: HeadingItem[], scrollContainer: HTMLElement): number {
  const threshold = scrollContainer.getBoundingClientRect().top + 72
  let activeIndex = 0

  headings.forEach((heading, index) => {
    if (heading.element.getBoundingClientRect().top <= threshold) activeIndex = index
  })

  return activeIndex
}

interface SurfaceRectLike {
  top: number
  right: number
  bottom: number
  left: number
  width: number
  height: number
}

export interface HeadingOutlinePopoverPosition {
  left: number
  top: number
  maxWidth: number
  maxHeight: number
}

/**
 * Keep a portalled outline inside the editor surface that owns it. The
 * surface can be either the main work column or the browser column, so this
 * deliberately works from the current editor's bounds instead of a global
 * column width or a browser-column store value.
 */
export function calculateHeadingOutlinePopoverPosition(
  surfaceRect: SurfaceRectLike,
  popoverWidth = POPOVER_WIDTH_PX,
  _popoverHeight = 0,
  viewportWidth = typeof window === 'undefined' ? 0 : window.innerWidth,
  viewportHeight = typeof window === 'undefined' ? 0 : window.innerHeight,
): HeadingOutlinePopoverPosition {
  const minTop = Math.max(VIEWPORT_PADDING_PX, surfaceRect.top + VIEWPORT_PADDING_PX)
  const remSize = typeof window === 'undefined'
    ? 16
    : Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16
  const top = Math.max(minTop, remSize * 6)
  const maxWidth = Math.max(0, Math.min(
    popoverWidth,
    surfaceRect.width - VIEWPORT_PADDING_PX * 2,
    viewportWidth - VIEWPORT_PADDING_PX * 2,
  ))
  const maxHeight = Math.max(
    0,
    Math.min(
      Math.round(viewportHeight * 0.8),
      surfaceRect.height - VIEWPORT_PADDING_PX * 2,
      viewportHeight - top - VIEWPORT_PADDING_PX,
    ),
  )
  const actualWidth = Math.min(popoverWidth, maxWidth || popoverWidth)
  const minLeft = Math.max(VIEWPORT_PADDING_PX, surfaceRect.left + VIEWPORT_PADDING_PX)
  const maxLeft = Math.min(
    surfaceRect.right - actualWidth - VIEWPORT_PADDING_PX,
    viewportWidth - actualWidth - VIEWPORT_PADDING_PX,
  )
  const left = maxLeft >= minLeft ? maxLeft : minLeft

  return { left, top, maxWidth, maxHeight }
}

interface HeadingOutlinePanelProps {
  pinned: boolean
  onTogglePin: () => void
  headings: HeadingItem[]
  activeElement: HTMLElement | null
  onSelect: (heading: HeadingItem) => void
}

/** 浮层与钉住后的固定栏共用同一份标题和标题列表。 */
function HeadingOutlinePanel({
  pinned,
  onTogglePin,
  headings,
  activeElement,
  onSelect,
}: HeadingOutlinePanelProps) {
  const { t } = useI18n()
  const pinLabel = t(pinned ? 'editor.headingOutline.unpin' : 'editor.headingOutline.pin')
  const listScrollerRef = useRef<HTMLDivElement | null>(null)
  const activeItemRef = useRef<HTMLButtonElement | null>(null)
  // 面板首次定位（浮层打开 / 刚钉住）直接跳到活动条目，不做动画；
  // 之后的跟随滚动才平滑过渡。
  const hasPositionedRef = useRef(false)

  // 目录条目较多时，活动条目会滚出列表视口（浮层刚打开时更是停在顶部）。
  // 面板一出现、或文档滚动导致活动条目变化时，把它拉回视口内。
  useLayoutEffect(() => {
    const scroller = listScrollerRef.current
    const activeItem = activeItemRef.current
    if (!scroller || !activeItem) return

    const scrollerRect = scroller.getBoundingClientRect()
    if (scrollerRect.height <= 0) return

    const itemRect = activeItem.getBoundingClientRect()
    const itemTop = itemRect.top - scrollerRect.top + scroller.scrollTop
    const nextScrollTop = calculateActiveItemScrollTop(
      scroller.scrollTop,
      itemTop,
      itemRect.height,
      scroller.clientHeight,
    )

    const firstPosition = !hasPositionedRef.current
    hasPositionedRef.current = true
    // 亚像素误差不处理，避免无意义的滚动写入。
    if (Math.abs(nextScrollTop - scroller.scrollTop) < 1) return

    const prefersReducedMotion = typeof window !== 'undefined'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    // 浮层打开属于一次性定位，动画会先停在顶部再滑下去，反而像卡顿。
    if (pinned && !firstPosition && !prefersReducedMotion) {
      scroller.scrollTo({ top: nextScrollTop, behavior: 'smooth' })
      return
    }
    scroller.scrollTop = nextScrollTop
  }, [activeElement, headings, pinned])

  return (
    <>
      <div className="heading-outline-navigation__panel-title">
        <span>{t('editor.headingOutline.title')}</span>
        <button
          type="button"
          className="heading-outline-navigation__pin-button"
          aria-label={pinLabel}
          aria-pressed={pinned}
          title={pinLabel}
          onClick={onTogglePin}
        >
          {pinned ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}
        </button>
      </div>
      {headings.length === 0 ? (
        <p className="heading-outline-navigation__panel-empty">
          {t('editor.headingOutline.empty')}
        </p>
      ) : (
        <PopupScrollArea
          className="heading-outline-navigation__panel-list-frame"
          scrollerClassName="heading-outline-navigation__panel-list"
          scrollerRef={listScrollerRef}
        >
          {headings.map((heading, index) => (
            <button
              key={`${heading.level}-${index}`}
              ref={heading.element === activeElement ? activeItemRef : undefined}
              type="button"
              className={`heading-outline-navigation__panel-item${heading.element === activeElement ? ' is-active' : ''}`}
              data-level={heading.level}
              aria-current={heading.element === activeElement ? 'location' : undefined}
              onMouseDown={(event) => {
                // 阻止条目按钮抢走编辑器的 DOM 焦点。编辑器失去焦点后再点击
                // 正文会走 PM 的重聚焦路径：WebKit 重聚焦 contenteditable 时
                // 会重置选区并触发滚动，随后 PM 把点击位置最小滚动拉回可视区，
                // 表现为"点目录后再点正文，视口跳动、光标顶到上下边缘"。
                event.preventDefault();
              }}
              onClick={() => onSelect(heading)}
            >
              {/* 文本单独成层：line-clamp 直接加在 button 上在部分浏览器不生效。 */}
              <span className="heading-outline-navigation__panel-item-label">
                {heading.text || `H${heading.level}`}
              </span>
            </button>
          ))}
        </PopupScrollArea>
      )}
    </>
  )
}

export function HeadingOutlineNavigation({ editor }: { editor: Editor }) {
  const { t } = useI18n()
  // 钉住是全局标记（见 store）：切换文档后新编辑器同样保持目录展开。
  const pinned = useHeadingOutlineStore((state) => state.pinned)
  const togglePinned = useHeadingOutlineStore((state) => state.togglePinned)
  const [allHeadings, setAllHeadings] = useState<HeadingItem[]>([])
  const [activeElement, setActiveElement] = useState<HTMLElement | null>(null)
  const [expanded, setExpanded] = useState(false)
  const popoverOpen = expanded && !pinned
  const [visible, setVisible] = useState(false)
  const anchorRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  // hover 打开需要一点缓冲，避免鼠标从指示条移向弹层时中途收起。
  const closeTimerRef = useRef<number | undefined>(undefined)

  const cancelPopoverClose = useCallback(() => {
    if (closeTimerRef.current !== undefined) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = undefined
    }
  }, [])

  const openPopover = useCallback(() => {
    cancelPopoverClose()
    setExpanded(true)
  }, [cancelPopoverClose])

  const schedulePopoverClose = useCallback(() => {
    cancelPopoverClose()
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = undefined
      setExpanded(false)
    }, 160)
  }, [cancelPopoverClose])

  useEffect(() => cancelPopoverClose, [cancelPopoverClose])
  const [popoverPosition, setPopoverPosition] = useState<HeadingOutlinePopoverPosition | null>(null)
  const allHeadingsRef = useRef<HeadingItem[]>([])
  const headings = filterHeadingsForOutline(allHeadings)

  const refreshHeadings = useCallback(() => {
    const nextHeadings = readHeadings(editor)
    if (sameHeadings(allHeadingsRef.current, nextHeadings)) return
    allHeadingsRef.current = nextHeadings
    setAllHeadings(nextHeadings)
  }, [editor])

  useEffect(() => {
    // The first pass queries the whole rendered document for headings. Running
    // it inside the mount effect puts a full DOM scan in front of the first
    // visible frame, for an affordance that only fades in after
    // REVEAL_DELAY_MS — so defer it to the first idle slice instead.
    let cancelled = false
    let firstPass: number | undefined
    const runFirstPass = () => {
      firstPass = undefined
      if (!cancelled) refreshHeadings()
    }
    if (typeof window.requestIdleCallback === 'function') {
      firstPass = window.requestIdleCallback(runFirstPass, { timeout: 600 })
    } else {
      firstPass = window.setTimeout(runFirstPass, 0)
    }
    let timer: number | undefined
    const scheduleRefresh = () => {
      if (timer !== undefined) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = undefined
        refreshHeadings()
      }, HEADING_REFRESH_DEBOUNCE_MS)
    }
    editor.on('update', scheduleRefresh)

    return () => {
      cancelled = true
      if (firstPass !== undefined) {
        if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(firstPass)
        else window.clearTimeout(firstPass)
      }
      if (timer !== undefined) window.clearTimeout(timer)
      editor.off('update', scheduleRefresh)
    }
  }, [editor, refreshHeadings])

  useEffect(() => {
    setActiveElement(null)
    if (allHeadings.length === 0) {
      setVisible(false)
      return
    }

    const revealTimer = window.setTimeout(() => setVisible(true), REVEAL_DELAY_MS)
    return () => window.clearTimeout(revealTimer)
  }, [allHeadings.length])

  useEffect(() => {
    // 钉住后走固定栏，不再有浮层的关闭监听。
    if (!popoverOpen) return

    const closeOnPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (
        target instanceof Node
        && !anchorRef.current?.contains(target)
        && !popoverRef.current?.contains(target)
      ) {
        setExpanded(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false)
    }

    document.addEventListener('pointerdown', closeOnPointerDown, true)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointerDown, true)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [popoverOpen])

  useLayoutEffect(() => {
    if (!popoverOpen) {
      setPopoverPosition(null)
      return
    }

    const surface = getEditorSurface(editor)
    if (!surface) return

    let frameId: number | null = null
    const updatePosition = () => {
      frameId = null
      const surfaceRect = surface.getBoundingClientRect()
      const popoverRect = popoverRef.current?.getBoundingClientRect()
      const nextPosition = calculateHeadingOutlinePopoverPosition(
        surfaceRect,
        POPOVER_WIDTH_PX,
        popoverRect?.height ?? 0,
      )
      setPopoverPosition((current) => (
        current
        && current.left === nextPosition.left
        && current.top === nextPosition.top
        && current.maxWidth === nextPosition.maxWidth
        && current.maxHeight === nextPosition.maxHeight
          ? current
          : nextPosition
      ))
    }
    const scheduleUpdate = () => {
      if (frameId !== null) return
      frameId = window.requestAnimationFrame(updatePosition)
    }

    updatePosition()
    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(scheduleUpdate)
    resizeObserver?.observe(surface)
    if (popoverRef.current) resizeObserver?.observe(popoverRef.current)
    window.addEventListener('resize', scheduleUpdate)
    window.visualViewport?.addEventListener('resize', scheduleUpdate)

    return () => {
      resizeObserver?.disconnect()
      window.removeEventListener('resize', scheduleUpdate)
      window.visualViewport?.removeEventListener('resize', scheduleUpdate)
      if (frameId !== null) window.cancelAnimationFrame(frameId)
    }
  }, [editor, popoverOpen])

  useEffect(() => {
    const scrollContainer = getScrollContainer(editor)
    if (!scrollContainer) return

    let frameId: number | null = null
    const updateActiveHeading = () => {
      frameId = null
      const currentHeadings = allHeadingsRef.current
      const nextHeading = currentHeadings.length === 0
        ? null
        : currentHeadings[getActiveHeadingIndex(currentHeadings, scrollContainer)] ?? null
      setActiveElement((current) => current === nextHeading?.element ? current : nextHeading?.element ?? null)
    }
    const scheduleUpdate = () => {
      if (frameId !== null) return
      frameId = window.requestAnimationFrame(updateActiveHeading)
    }

    updateActiveHeading()
    scrollContainer.addEventListener('scroll', scheduleUpdate, { passive: true })
    window.addEventListener('resize', scheduleUpdate)

    return () => {
      scrollContainer.removeEventListener('scroll', scheduleUpdate)
      window.removeEventListener('resize', scheduleUpdate)
      if (frameId !== null) window.cancelAnimationFrame(frameId)
    }
  }, [editor])

  useEffect(() => {
    const scrollContainer = getScrollContainer(editor)
    if (scrollContainer && allHeadings.length > 0) {
      const activeHeading = allHeadings[getActiveHeadingIndex(allHeadings, scrollContainer)]
      setActiveElement(activeHeading?.element ?? null)
    }
  }, [editor, allHeadings])

  const scrollToHeading = (heading: HeadingItem) => {
    const scrollContainer = getScrollContainer(editor)
    if (!scrollContainer) return

    const targetRect = heading.element.getBoundingClientRect()
    const containerRect = scrollContainer.getBoundingClientRect()
    const top = Math.max(
      0,
      scrollContainer.scrollTop + targetRect.top - containerRect.top - SCROLL_OFFSET_PX,
    )
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    setActiveElement(heading.element)
    // 钉住时点击条目只跳转、不收起目录。
    if (!pinned) setExpanded(false)
    // 浏览器不会因 mousedown 打断 JS 发起的 smooth 滚动：若用户在动画期间
    // 点击编辑器，视口会继续移动、把刚落下的光标甩到视口上/下边缘。监听
    // 滚动容器内的 pointerdown，用一次 auto 滚动打断动画，停在点击时的位置。
    const interruptSmoothScroll = () => {
      scrollContainer.removeEventListener('pointerdown', interruptSmoothScroll, true)
      scrollContainer.scrollTo({ top: scrollContainer.scrollTop, behavior: 'auto' })
    }
    scrollContainer.addEventListener('pointerdown', interruptSmoothScroll, true)
    scrollContainer.scrollTo({
      top,
      behavior: reduceMotion ? 'auto' : 'smooth',
    })
    // 目录跳转只滚视口会让 PM 选区滞留在旧位置；一旦后续触发任何
    // scroll-to-selection（焦点恢复、PM 的选区恢复启发式），视口会被拉回
    // 旧光标处，表现为"跳转后再点正文，视口又跳了"。这里用纯选区事务把
    // 光标同步到目标标题（不触发滚动），让光标与视口保持一致。
    if (!editor.isDestroyed && editor.isEditable) {
      try {
        editor.commands.setTextSelection(editor.view.posAtDOM(heading.element, 0))
      } catch {
        // 标题节点可能已随文档更新失效，跳过光标同步。
      }
    }
  }

  const handleTogglePin = () => {
    // 取消钉住后先保留浮层展开态，下一次外部点击再按原行为收起。
    if (pinned) setExpanded(true)
    togglePinned()
  }

  // 钉住后目录变成编辑器内的右侧固定栏：portal 到编辑器根节点，
  // 布局 CSS 为它让出宽度；不再使用跟随内容滚动的锚点和定位浮层。
  if (pinned) {
    const editorRoot = typeof document === 'undefined' ? null : getEditorSurface(editor)
    if (!editorRoot) return null

    return createPortal(
      <aside
        className="heading-outline-navigation__column"
        aria-label={t('editor.headingOutline.fullOutlineAriaLabel')}
      >
        <HeadingOutlinePanel
          pinned
          onTogglePin={handleTogglePin}
          headings={allHeadings}
          activeElement={activeElement}
          onSelect={scrollToHeading}
        />
      </aside>,
      editorRoot,
    )
  }

  if (allHeadings.length === 0 || !visible) return null

  const navigationActiveElement = getNavigationActiveElement(
    allHeadings,
    headings,
    activeElement,
  )

  return (
    <div ref={anchorRef} className="heading-outline-navigation-anchor">
      <nav
        className="heading-outline-navigation"
        role="button"
        tabIndex={0}
        aria-label={t('editor.headingOutline.ariaLabel')}
        aria-expanded={expanded}
        onPointerEnter={openPopover}
        onPointerLeave={schedulePopoverClose}
        onClick={openPopover}
        onMouseDown={(event) => {
          // 与目录条目一致：点击指示条不应抢走编辑器焦点，避免后续点击
          // 正文时触发 WebKit 重聚焦滚动（见条目按钮处的注释）。
          event.preventDefault();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            openPopover()
          }
        }}
      >
        {headings.map((heading, index) => (
          <span
            key={`${heading.level}-${index}`}
            className={`heading-outline-navigation__item${heading.element === navigationActiveElement ? ' is-active' : ''}`}
            data-level={heading.level}
          />
        ))}
      </nav>
      {popoverOpen && (
        typeof document !== 'undefined' && createPortal(
          <div
            ref={popoverRef}
            className="heading-outline-navigation__popover"
            role="dialog"
            aria-label={t('editor.headingOutline.fullOutlineAriaLabel')}
            onPointerEnter={openPopover}
            onPointerLeave={schedulePopoverClose}
            style={popoverPosition ? {
              left: `${popoverPosition.left}px`,
              top: `${popoverPosition.top}px`,
              right: 'auto',
              maxWidth: `${popoverPosition.maxWidth}px`,
              maxHeight: `${popoverPosition.maxHeight}px`,
              visibility: 'visible',
            } : { visibility: 'hidden' }}
          >
            <HeadingOutlinePanel
              pinned={pinned}
              onTogglePin={handleTogglePin}
              headings={allHeadings}
              activeElement={activeElement}
              onSelect={scrollToHeading}
            />
          </div>,
          document.body,
        )
      )}
    </div>
  )
}
