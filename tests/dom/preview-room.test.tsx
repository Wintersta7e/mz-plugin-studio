// The code preview in a window too narrow for its chosen width. The stylesheet does the layout,
// which only a real page shows; here the row the editor and the preview share reports its width,
// and the divider must say and move the width the preview then has, without losing the chosen one.
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/renderer/src/App'
import { showDiff } from '../../src/renderer/src/lib/raw-mode'
import { usePluginStore, useToastStore, useUIStore } from '../../src/renderer/src/stores'
import {
  EDITOR_WIDTH_MIN,
  PREVIEW_WIDTH_MAX,
  PREVIEW_WIDTH_MIN
} from '../../src/renderer/src/stores/ui-store'
import { createEmptyPlugin } from '../../src/renderer/src/types/plugin'
import { createFakeApi } from '../helpers/fake-api'
import { InertResizeObserver } from '../helpers/inert-resize-observer'
import { unstubGlobals } from './support/load-persisted'
import { LOAD_PREVIEW_TIMEOUT_MS, loadPreview } from './support/load-preview'
import { resetStores } from './support/reset-stores'

const CHOSEN = 500
const STEP = 20
const divider = (): HTMLElement =>
  screen.getByRole('slider', { name: 'Divider between editor and code preview' })
const chosenWidth = (): number => useUIStore.getState().previewWidth

// jsdom lays nothing out, so the divider's width comes from its style
const dividerWidth = (): number => Number(divider().style.width.replace('px', ''))

// Renders the app with one plugin open; the returned call gives the row the width that leaves the
// preview `room` pixels, as the browser reports it
function showApp(): (room: number) => void {
  type Report = (entries: { contentRect: { width: number } }[]) => void
  const reports = new Map<Element, Report>()
  class RowObserver extends InertResizeObserver {
    constructor(report: Report) {
      super()
      this.observe.mockImplementation((target) => {
        reports.set(target, report)
      })
    }
  }
  vi.stubGlobal('ResizeObserver', RowObserver)
  act(() => {
    usePluginStore.getState().openPlugin(createEmptyPlugin())
    useUIStore.getState().setPreviewWidth(CHOSEN)
  })
  render(<App />)
  const [row] = reports.keys().filter((target) => target.contains(divider()))
  const taken = EDITOR_WIDTH_MIN + dividerWidth()
  return (room) => {
    const report = row && reports.get(row)
    if (report === undefined) throw new Error('nothing watches the row')
    const width = taken + room
    act(() => {
      report([{ contentRect: { width } }])
    })
  }
}

const setUp = (): void => {
  resetStores()
  vi.stubGlobal('api', createFakeApi())
  // The build defines this; the status bar shows it.
  vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
}

describe('the divider in a narrow window', { timeout: 30_000 }, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(unstubGlobals)

  it('the divider announces the width the preview has, and the chosen one once it fits', () => {
    expect.assertions(5)

    const giveRoom = showApp()
    giveRoom(330.6)

    expect(divider()).toHaveAttribute('aria-valuetext', 'Code preview 330 pixels wide')
    expect(divider()).toHaveValue(PREVIEW_WIDTH_MAX - 330)
    expect(chosenWidth()).toBe(CHOSEN)

    giveRoom(900)

    expect(divider()).toHaveAttribute(
      'aria-valuetext',
      `Code preview ${String(CHOSEN)} pixels wide`
    )
    expect(divider()).toHaveValue(PREVIEW_WIDTH_MAX - CHOSEN)
  })

  it.each([
    { key: '{ArrowRight}', chosen: 330 - STEP },
    { key: '{ArrowLeft}', chosen: CHOSEN },
    { key: '{Home}', chosen: PREVIEW_WIDTH_MAX },
    { key: '{End}', chosen: PREVIEW_WIDTH_MIN }
  ])('$key on a squeezed preview chooses $chosen', async ({ key, chosen }) => {
    expect.assertions(1)

    showApp()(330)
    divider().focus()
    await userEvent.setup().keyboard(key)

    expect(chosenWidth()).toBe(chosen)
  })

  it('a drag starts from the width shown, and one that asks for more keeps the choice', () => {
    expect.assertions(3)

    showApp()(330)
    fireEvent.mouseDown(divider(), { clientX: 600 })
    fireEvent.mouseMove(document, { clientX: 610 })

    expect(chosenWidth()).toBe(320)

    fireEvent.mouseMove(document, { clientX: 500 })

    expect(chosenWidth()).toBe(CHOSEN)

    fireEvent.mouseUp(document)
    fireEvent.mouseMove(document, { clientX: 620 })

    expect(chosenWidth()).toBe(CHOSEN)
  })

  it('the stylesheet hides it exactly where the least widths no longer fit', () => {
    expect.assertions(1)

    showApp()
    const least = EDITOR_WIDTH_MIN + dividerWidth() + PREVIEW_WIDTH_MIN

    expect(divider()).toHaveClass(`@max-[${String(least)}px]:hidden`)
  })
})

describe('a code preview without room', { timeout: 30_000 }, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(() => {
    vi.restoreAllMocks()
    unstubGlobals()
  })

  it.each(['the divider', 'a button of the preview', 'the plugin name'])(
    'a preview that makes way moves the focus from itself only: %s',
    (place) => {
      expect.assertions(2)

      const giveRoom = showApp()
      const places: Record<string, HTMLElement> = {
        'the divider': divider(),
        'a button of the preview': screen.getByTestId('export-plugin'),
        'the plugin name': screen.getByTestId('meta-name')
      }
      const holder = places[place]
      act(() => {
        holder?.focus()
      })
      giveRoom(PREVIEW_WIDTH_MIN)

      expect(holder).toHaveFocus()

      giveRoom(PREVIEW_WIDTH_MIN - 1)

      expect(
        place === 'the plugin name' ? holder : screen.getByTestId('editor-tab-meta')
      ).toHaveFocus()
    }
  )

  it.each([
    { isShown: true, toasts: [] },
    {
      isShown: false,
      toasts: [
        'The compare view is open, but this window has no room for the code preview. Close a side panel or make the window wider to see it.'
      ]
    }
  ])('show Diff with the preview shown: $isShown', async ({ isShown, toasts }) => {
    expect.assertions(2)

    showApp()
    vi.spyOn(Element.prototype, 'checkVisibility').mockReturnValue(isShown)
    await act(async () => {
      showDiff(usePluginStore.getState().plugin.id, { text: 'on disk', label: 'the file' })
      await Promise.resolve()
    })

    expect(screen.getByTestId('monaco-diff-original')).toHaveTextContent('on disk')
    expect(useToastStore.getState().toasts.map(({ message }) => message)).toStrictEqual(toasts)
  })
})

const NO_ROOM =
  'This window has no room for the code preview. Close a side panel, make the window wider or zoom out first.'

// Each way to the command; the buttons are gone from sight then, but still in the page
const WAYS: Record<string, () => Promise<void>> = {
  'the key': async () => {
    await userEvent.setup().keyboard('{Control>}b{/Control}')
  },
  'the menu item': async () => {
    const user = userEvent.setup()
    await user.click(screen.getByRole('menuitem', { name: 'View' }))
    await user.click(screen.getByRole('menuitem', { name: 'Toggle code preview' }))
  },
  'the button': async () => {
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: /^(?:Show|Hide) code preview$/ }))
  }
}

describe('showing and hiding a code preview without room', { timeout: 30_000 }, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(() => {
    act(() => {
      useToastStore.getState().dismissAll()
    })
    vi.restoreAllMocks()
    unstubGlobals()
  })

  it.each(
    Object.keys(WAYS).flatMap((way) => [
      { way, isCollapsed: true },
      { way, isCollapsed: false }
    ])
  )('$way says so and keeps the choice, collapsed: $isCollapsed', async ({ way, isCollapsed }) => {
    expect.assertions(2)

    showApp()
    act(() => {
      useUIStore.getState().setPreviewCollapsed(isCollapsed)
    })
    vi.spyOn(Element.prototype, 'checkVisibility').mockReturnValue(false)
    await WAYS[way]?.()

    expect(useUIStore.getState().previewCollapsed).toBe(isCollapsed)
    expect(useToastStore.getState().toasts.map(({ message }) => message)).toStrictEqual([NO_ROOM])
  })

  it('a message still on screen is not shown a second time', async () => {
    expect.assertions(1)

    showApp()
    vi.spyOn(Element.prototype, 'checkVisibility').mockReturnValue(false)
    await userEvent.setup().keyboard('{Control>}bbb{/Control}')

    expect(useToastStore.getState().toasts).toHaveLength(1)
  })

  it('the stylesheet hides the Show button where the preview would not fit', () => {
    expect.assertions(1)

    showApp()
    const least = EDITOR_WIDTH_MIN + dividerWidth() + PREVIEW_WIDTH_MIN
    act(() => {
      useUIStore.getState().setPreviewCollapsed(true)
    })

    expect(screen.getByTestId('collapsed-preview')).toHaveClass(`@max-[${String(least)}px]:hidden`)
  })

  it('a Show button that makes way hands the focus to the editor', () => {
    expect.assertions(2)

    const giveRoom = showApp()
    act(() => {
      useUIStore.getState().setPreviewCollapsed(true)
    })
    const button = screen.getByRole('button', { name: 'Show code preview' })
    act(() => {
      button.focus()
    })
    giveRoom(PREVIEW_WIDTH_MIN)

    expect(button).toHaveFocus()

    giveRoom(PREVIEW_WIDTH_MIN - 1)

    expect(screen.getByTestId('editor-tab-meta')).toHaveFocus()
  })
})
