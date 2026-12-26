import { describe, expect, test, vi } from 'vitest'
import { initAbTesting } from '../../scripts/ab-testing.js'

describe('ab-testing-analytics', () => {
  test('does not dispatch analytics when experiments disabled', () => {
    delete window.SKYVIEW_CONFIG?.experiments
    const assignments = initAbTesting()
    expect(assignments).toEqual({})
    expect(window.dispatchEvent).not.toHaveBeenCalledWith(expect.anything(), { detail: expect.anything() })
  })

  test('dispatches analytics event with assignments when experiments enabled and assignments exist', () => {
    window.SKYVIEW_CONFIG = {
      experiments: {
        enabled: true,
        heroHeadline: { id: 'h1', variant: 'treatment' },
        heroCta: { id: 'c1', variant: 'cont' }
      }
    }
    const assignments = initAbTesting()
    expect(assignments).toEqual({ h1: 'treatment', c1: 'cont' })
    expect(window.dispatchEvent).toHaveBeenCalledWith(expect.anything(), { detail: { h1: 'treatment', c1: 'cont' } })
  })

  test('does not dispatch analytics when no assignments are made', () => {
    window.SKYVIEW_CONFIG = {
      experiments: {
        enabled: true,
        heroHeadline: { id: 'h1', variant: 'treatment' },
        heroCta: { id: 'c1', variant: 'cont' }
      }
    }
    const assignments = initAbTesting()
    expect(assignments).toEqual({})
    expect(window.dispatchEvent).not.toHaveBeenCalledWith(expect.anything(), { detail: expect.anything() })
  })
})