import { beforeEach, describe, expect, it } from 'vitest'
import { STORAGE_KEYS } from '@/lib/constants'
import { useHeadingOutlineStore } from './heading-outline-store'

describe('useHeadingOutlineStore', () => {
  beforeEach(() => {
    useHeadingOutlineStore.setState({ pinned: false })
  })

  it('starts unpinned', () => {
    expect(useHeadingOutlineStore.getState().pinned).toBe(false)
  })

  it('toggles and persists a single document-agnostic flag', () => {
    useHeadingOutlineStore.getState().togglePinned()

    const persisted = JSON.parse(localStorage.getItem(STORAGE_KEYS.HEADING_OUTLINE) ?? '{}')
    expect(Object.keys(persisted.state).sort()).toEqual(['pinned'])
    expect(persisted.state.pinned).toBe(true)

    useHeadingOutlineStore.getState().setPinned(false)
    expect(useHeadingOutlineStore.getState().pinned).toBe(false)
  })
})
