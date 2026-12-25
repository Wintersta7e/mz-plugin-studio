import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { act, render, screen, fireEvent } from '@testing-library/react'
import { ToastContainer } from '../../src/renderer/src/components/ui/toast'
import { NOTICE_MS, useToastStore } from '../../src/renderer/src/stores/toast-store'

function setUp(): void {
  useToastStore.getState().dismissAll()
  vi.useFakeTimers()
}

function tearDown(): void {
  vi.useRealTimers()
}

describe('toastContainer UI: rendering', () => {
  beforeEach(setUp)

  afterEach(tearDown)

  it('renders empty container when no toasts', () => {
    render(<ToastContainer />)

    expect(screen.getByTestId('toast-viewport')).toHaveClass('fixed')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('renders toast with correct message', () => {
    useToastStore.getState().addToast({ type: 'success', message: 'Saved!' })
    render(<ToastContainer />)

    expect(screen.getByText('Saved!')).toBeInTheDocument()
  })

  it('dismiss button removes toast', () => {
    useToastStore.getState().addToast({ type: 'info', message: 'Dismissable', duration: 0 })
    render(<ToastContainer />)

    expect(screen.getByText('Dismissable')).toBeInTheDocument()

    const closeButton = screen.getByRole('button')
    fireEvent.click(closeButton)

    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it('does not render progress bar for persistent toast', () => {
    useToastStore.getState().addToast({ type: 'error', message: 'Sticky', duration: 0 })
    render(<ToastContainer />)

    // Progress bar has the h-0.5 class — should not exist for duration=0
    expect(
      screen.queryByText(
        (_content, element) => element?.getAttribute('class')?.split(' ').includes('h-0.5') ?? false
      )
    ).not.toBeInTheDocument()
  })

  it('renders multiple toasts', () => {
    const { addToast } = useToastStore.getState()
    addToast({ type: 'success', message: 'First' })
    addToast({ type: 'error', message: 'Second' })
    addToast({ type: 'warning', message: 'Third' })
    render(<ToastContainer />)

    expect(screen.getByText('First')).toBeInTheDocument()
    expect(screen.getByText('Second')).toBeInTheDocument()
    expect(screen.getByText('Third')).toBeInTheDocument()
  })
})

describe('toastContainer UI: timing', () => {
  beforeEach(setUp)

  afterEach(tearDown)

  it('a toast under the pointer stays until the pointer leaves, then for the time it had left', () => {
    useToastStore.getState().addToast({ type: 'error', message: 'Read me', duration: NOTICE_MS })
    render(<ToastContainer />)
    act(() => {
      vi.advanceTimersByTime(4000)
    })
    fireEvent.pointerEnter(screen.getByText('Read me'))
    act(() => {
      vi.advanceTimersByTime(11_000)
    })

    expect(screen.getByText('Read me')).toBeInTheDocument()

    fireEvent.pointerLeave(screen.getByText('Read me'))
    act(() => {
      vi.advanceTimersByTime(5900)
    })

    expect(useToastStore.getState().toasts).toHaveLength(1)

    act(() => {
      vi.advanceTimersByTime(200)
    })

    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it('a toast with focus inside it stays until focus leaves it', () => {
    useToastStore.getState().addToast({
      type: 'warning',
      message: 'Skipped tabs',
      duration: NOTICE_MS,
      action: { label: 'Show', run: vi.fn<() => void>() }
    })
    render(<ToastContainer />)
    const button = screen.getByRole('button', { name: 'Show' })
    const close = screen.getByRole('button', { name: 'Dismiss notification' })
    fireEvent.focusIn(button)
    act(() => {
      vi.advanceTimersByTime(11_000)
    })

    expect(screen.getByText('Skipped tabs')).toBeInTheDocument()

    // Focus moving between the toast's own buttons keeps it paused
    fireEvent.focusOut(button, { relatedTarget: close })
    fireEvent.focusIn(close)
    act(() => {
      vi.advanceTimersByTime(11_000)
    })

    expect(useToastStore.getState().toasts).toHaveLength(1)

    fireEvent.focusOut(close, { relatedTarget: document.body })
    act(() => {
      vi.advanceTimersByTime(NOTICE_MS)
    })

    expect(useToastStore.getState().toasts).toHaveLength(0)
  })
})

describe('toastContainer UI: a second toast about the same thing', () => {
  beforeEach(setUp)

  afterEach(tearDown)

  it('is announced again and leaves the focus where it was', () => {
    const { addToast } = useToastStore.getState()
    const again = { type: 'info', message: 'Saved again', subject: 'a.js' } as const
    addToast(again)
    render(<ToastContainer />)
    const close = screen.getByRole('button', { name: 'Dismiss notification' })
    act(() => {
      close.focus()
    })
    const text = screen.getByText('Saved again')
    act(() => {
      vi.advanceTimersByTime(1000)
      addToast(again)
    })

    // A screen reader reads a text put into the page, not one that stays as it was
    expect(screen.getByText('Saved again')).not.toBe(text)
    expect(screen.getAllByRole('button')).toStrictEqual([close])
    expect(close).toHaveFocus()
  })
})

/**
Gives the app's window the focus or takes it away, as the user does by changing windows
*/
function setWindowFocus(isFocused: boolean): void {
  vi.mocked(document.hasFocus).mockReturnValue(isFocused)
  act(() => {
    globalThis.dispatchEvent(new Event(isFocused ? 'focus' : 'blur'))
  })
}

function pass(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

const isOpen = (): boolean => useToastStore.getState().toasts.length > 0

/**
Whether the bar of the one toast shown runs or waits
*/
const barState = (): string | undefined =>
  screen
    .getAllByText((_content, element) => element instanceof HTMLElement)
    .map((element) => element.style.animationPlayState)
    .find((state) => state !== '')

/**
Shows a message about a file, or one about nothing in particular, for `NOTICE_MS`
*/
function showNotice(subject?: string): void {
  useToastStore.getState().addToast({
    type: 'info',
    message: 'Saved elsewhere',
    duration: NOTICE_MS,
    ...(subject !== undefined && { subject })
  })
  render(<ToastContainer />)
}

const notice = (): HTMLElement => screen.getByText('Saved elsewhere')

const HOLDS = {
  'the window': {
    take: () => {
      setWindowFocus(false)
    },
    letGo: () => {
      setWindowFocus(true)
    }
  },
  'the pointer': {
    take: () => {
      fireEvent.pointerEnter(notice())
    },
    letGo: () => {
      fireEvent.pointerLeave(notice())
    }
  },
  'the keyboard focus': {
    take: () => {
      fireEvent.focusIn(screen.getByRole('button'))
    },
    letGo: () => {
      fireEvent.focusOut(screen.getByRole('button'), { relatedTarget: document.body })
    }
  }
}

function setUpWindow(): void {
  setUp()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
}

function tearDownWindow(): void {
  vi.restoreAllMocks()
  tearDown()
}

describe('toastContainer UI: a toast about a file waits for the window', () => {
  beforeEach(setUpWindow)

  afterEach(tearDownWindow)

  it('that comes while the user is in another window stays until its time after they are back', () => {
    vi.mocked(document.hasFocus).mockReturnValue(false)
    showNotice('a.js')

    expect(barState()).toBe('paused')

    pass(NOTICE_MS * 10)

    expect(isOpen()).toBe(true)

    setWindowFocus(true)

    expect(barState()).toBe('running')

    pass(NOTICE_MS - 100)

    expect(isOpen()).toBe(true)

    pass(100)

    expect(isOpen()).toBe(false)
  })

  it('has the time it had left when the user went away and came back', () => {
    showNotice('a.js')
    pass(4000)
    setWindowFocus(false)

    expect(barState()).toBe('paused')

    pass(NOTICE_MS * 10)
    setWindowFocus(true)
    pass(5900)

    expect(isOpen()).toBe(true)

    pass(100)

    expect(isOpen()).toBe(false)
  })

  it('whose place a new one takes while the user is away leaves that one waiting too', () => {
    vi.mocked(document.hasFocus).mockReturnValue(false)
    showNotice('a.js')
    act(() => {
      useToastStore
        .getState()
        .addToast({ type: 'info', message: 'Again', subject: 'a.js', duration: NOTICE_MS })
    })
    pass(NOTICE_MS * 10)

    expect(useToastStore.getState().toasts).toMatchObject([{ message: 'Again' }])

    setWindowFocus(true)
    pass(NOTICE_MS)

    expect(isOpen()).toBe(false)
  })
})

describe('toastContainer UI: a toast about a file with two reasons to wait', () => {
  beforeEach(setUpWindow)

  afterEach(tearDownWindow)

  it.each([
    ['the window', 'the pointer', 'the window', 'the pointer'],
    ['the window', 'the pointer', 'the pointer', 'the window'],
    ['the pointer', 'the window', 'the window', 'the pointer'],
    ['the pointer', 'the window', 'the pointer', 'the window'],
    ['the window', 'the keyboard focus', 'the window', 'the keyboard focus'],
    ['the window', 'the keyboard focus', 'the keyboard focus', 'the window'],
    ['the keyboard focus', 'the window', 'the window', 'the keyboard focus'],
    ['the keyboard focus', 'the window', 'the keyboard focus', 'the window']
  ] as const)(
    'held by %s, then %s, waits until %s and at last %s let it go',
    (first, second, released, last) => {
      showNotice('a.js')
      pass(4000)
      HOLDS[first].take()
      HOLDS[second].take()
      pass(NOTICE_MS)
      HOLDS[released].letGo()
      pass(NOTICE_MS)

      expect(isOpen()).toBe(true)
      expect(barState()).toBe('paused')

      HOLDS[last].letGo()
      pass(5900)

      expect(isOpen()).toBe(true)

      pass(100)

      expect(isOpen()).toBe(false)
    }
  )
})

describe('toastContainer UI: what the window means to other toasts', () => {
  beforeEach(setUpWindow)

  afterEach(tearDownWindow)

  it('changes nothing for other toasts, which close behind another window', () => {
    vi.mocked(document.hasFocus).mockReturnValue(false)
    showNotice()

    expect(barState()).toBe('running')

    setWindowFocus(true)
    setWindowFocus(false)
    pass(NOTICE_MS)

    expect(isOpen()).toBe(false)
  })
})
