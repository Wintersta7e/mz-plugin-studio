// What a toast leaves behind on the window. In real time, as the toast only leaves the page once it
// has faded out, and the animation's clock does not follow a faked one.
import { act, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ToastContainer } from '../../src/renderer/src/components/ui/toast'
import { useToastStore } from '../../src/renderer/src/stores/toast-store'

describe('toastContainer and the focus of the window', () => {
  it('listens to it only while a toast about a file is there', async () => {
    expect.hasAssertions()

    const added = vi.spyOn(globalThis, 'addEventListener')
    const removed = vi.spyOn(globalThis, 'removeEventListener')
    const ofWindowFocus = ({ mock }: typeof added | typeof removed): unknown[] =>
      mock.calls
        .filter(([type]) => type === 'focus' || type === 'blur')
        .map(([type, listener]) => [type, listener])
    const { addToast, dismissAll } = useToastStore.getState()
    render(<ToastContainer />)
    act(() => {
      addToast({ type: 'info', message: 'About nothing in particular' })
    })

    expect(screen.getByText('About nothing in particular')).toBeInTheDocument()
    expect(ofWindowFocus(added)).toStrictEqual([])

    act(() => {
      addToast({ type: 'info', message: 'About a file', subject: 'a.js' })
    })

    expect([ofWindowFocus(added).length, ofWindowFocus(removed).length]).toStrictEqual([2, 0])

    act(dismissAll)
    await waitFor(() => {
      expect(screen.queryByText('About a file')).not.toBeInTheDocument()
    })
    // React lets go of the window just after the toast has left the page, not in the same step
    await waitFor(() => {
      expect(ofWindowFocus(removed)).toStrictEqual(ofWindowFocus(added))
    })
  })
})
