import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  shouldShowSwipeDeleteWarning,
  recordSwipeDeleteWarningShown,
} from '../client/src/lib/swipe-delete-warning'

describe('swipe-delete-warning', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the warning when nothing was recorded yet', () => {
    expect(shouldShowSwipeDeleteWarning('user-1')).toBe(true)
  })

  it('suppresses a warning only for the same shopper and for one hour', () => {
    const now = Date.now()
    recordSwipeDeleteWarningShown('user-1', now)

    expect(shouldShowSwipeDeleteWarning('user-2', now)).toBe(true)
    expect(shouldShowSwipeDeleteWarning('user-1', now + 3_599_999)).toBe(false)
    expect(shouldShowSwipeDeleteWarning('user-1', now + 3_600_000)).toBe(true)
  })

  it('shows the warning when the stored value is corrupted', () => {
    localStorage.setItem('swipe-delete-warning-shown-at:user-1', 'not-a-number')

    expect(shouldShowSwipeDeleteWarning('user-1')).toBe(true)
  })

  it('shows the warning when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })

    expect(shouldShowSwipeDeleteWarning('user-1')).toBe(true)
  })

  it('does not crash when recording and localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })

    expect(() => recordSwipeDeleteWarningShown('user-1')).not.toThrow()
  })
})
