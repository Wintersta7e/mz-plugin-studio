// The divider between the editor and the code preview moves from the keyboard: it takes focus,
// announces where it sits and how wide the preview is, and ArrowLeft/ArrowRight move it by a
// fixed step within the same limits a mouse drag has. Home and End move it to its ends, and a
// double-click puts it back where a fresh install has it. Dragging still works.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/renderer/src/App'
import { usePluginStore, useUIStore } from '../../src/renderer/src/stores'
import {
  PREVIEW_WIDTH_DEFAULT,
  PREVIEW_WIDTH_MAX,
  PREVIEW_WIDTH_MIN
} from '../../src/renderer/src/stores/ui-store'
import { createEmptyPlugin } from '../../src/renderer/src/types/plugin'
import { createFakeApi } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { LOAD_PREVIEW_TIMEOUT_MS, loadPreview } from './support/load-preview'
import { storedText } from './support/persisted-state'
import { resetStores } from './support/reset-stores'

const STEP = 20
const NAME = 'Divider between editor and code preview'

// Renders the app with one plugin open and the preview shown at `width`; returns the divider
function showPreviewAt(width: number): HTMLElement {
  act(() => {
    usePluginStore.getState().openPlugin(createEmptyPlugin())
    useUIStore.getState().setPreviewWidth(width)
  })
  render(<App />)
  return screen.getByRole('slider', { name: NAME })
}

// The preview width the app saved for the next start
function savedPreviewWidth(): unknown {
  const saved: unknown = JSON.parse(storedText('mz-plugin-studio-ui') ?? 'null')
  if (typeof saved !== 'object' || saved === null || !('state' in saved)) return undefined
  const { state } = saved
  return typeof state === 'object' && state !== null && 'previewWidth' in state
    ? state.previewWidth
    : undefined
}

const setUp = (): void => {
  resetStores()
  vi.stubGlobal('api', createFakeApi())
  // The build defines this; the status bar shows it.
  vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
}

// Each case renders the whole app, which takes seconds on a cold start
describe('resizing the code preview from the keyboard', { timeout: 30_000 }, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(unstubGlobals)

  it('the divider takes focus and announces its position and the preview width', () => {
    expect.assertions(5)

    const divider = showPreviewAt(500)
    divider.focus()

    expect(divider).toHaveFocus()
    expect(divider).toHaveValue(700)
    expect(divider).toHaveAttribute('aria-valuemin', '0')
    expect(divider).toHaveAttribute('aria-valuemax', '900')
    expect(divider).toHaveAttribute('aria-valuetext', 'Code preview 500 pixels wide')
  })

  it('arrowLeft moves the divider left and widens the preview by one step', async () => {
    expect.assertions(3)

    const divider = showPreviewAt(500)
    divider.focus()
    await userEvent.setup().keyboard('{ArrowLeft}')

    expect(useUIStore.getState().previewWidth).toBe(500 + STEP)
    expect(divider).toHaveValue(700 - STEP)
    expect(savedPreviewWidth()).toBe(500 + STEP)
  })

  it('arrowRight moves the divider right and narrows the preview by one step', async () => {
    expect.assertions(3)

    const divider = showPreviewAt(500)
    divider.focus()
    await userEvent.setup().keyboard('{ArrowRight}')

    expect(useUIStore.getState().previewWidth).toBe(500 - STEP)
    expect(divider).toHaveValue(700 + STEP)
    expect(savedPreviewWidth()).toBe(500 - STEP)
  })

  it.each([
    { width: 1200, key: '{ArrowLeft}', limit: 1200 },
    { width: 1190, key: '{ArrowLeft}', limit: 1200 },
    { width: 300, key: '{ArrowRight}', limit: 300 },
    { width: 310, key: '{ArrowRight}', limit: 300 }
  ])('at $width the preview stops at $limit on $key', async ({ width, key, limit }) => {
    expect.assertions(2)

    const divider = showPreviewAt(width)
    divider.focus()
    await userEvent.setup().keyboard(key)

    expect(useUIStore.getState().previewWidth).toBe(limit)
    expect(divider).toHaveAttribute('aria-valuetext', `Code preview ${String(limit)} pixels wide`)
  })

  it('dragging the divider still resizes the preview', () => {
    expect.assertions(2)

    const divider = showPreviewAt(500)
    fireEvent.mouseDown(divider, { clientX: 1000 })
    fireEvent.mouseMove(document, { clientX: 900 })
    fireEvent.mouseUp(document)

    expect(useUIStore.getState().previewWidth).toBe(600)

    fireEvent.mouseMove(document, { clientX: 800 })

    expect(useUIStore.getState().previewWidth).toBe(600)
  })
})

describe('the ends and the default of the code preview width', { timeout: 30_000 }, () => {
  beforeAll(loadPreview, LOAD_PREVIEW_TIMEOUT_MS)

  beforeEach(setUp)

  afterEach(unstubGlobals)

  it.each([
    { key: '{Home}', width: PREVIEW_WIDTH_MAX, value: 0 },
    { key: '{End}', width: PREVIEW_WIDTH_MIN, value: PREVIEW_WIDTH_MAX - PREVIEW_WIDTH_MIN }
  ])('$key moves the divider to its $value end', async ({ key, width, value }) => {
    expect.assertions(3)

    const divider = showPreviewAt(700)
    divider.focus()
    await userEvent.setup().keyboard(key)

    expect(useUIStore.getState().previewWidth).toBe(width)
    expect(divider).toHaveValue(value)
    expect(savedPreviewWidth()).toBe(width)
  })

  it('a double-click on the divider brings back the width of a fresh install', async () => {
    expect.assertions(4)

    const freshWidth = useUIStore.getState().previewWidth
    const divider = showPreviewAt(700)
    await userEvent.setup().dblClick(divider)

    expect(freshWidth).toBe(PREVIEW_WIDTH_DEFAULT)
    expect(useUIStore.getState().previewWidth).toBe(PREVIEW_WIDTH_DEFAULT)
    expect(savedPreviewWidth()).toBe(PREVIEW_WIDTH_DEFAULT)

    // The clicks also started a drag each, which must be over
    fireEvent.mouseMove(document, { clientX: 100 })

    expect(useUIStore.getState().previewWidth).toBe(PREVIEW_WIDTH_DEFAULT)
  })

  it('the default width is written once, where it is named', () => {
    expect.hasAssertions()

    const source = readFileSync(path.resolve('src/renderer/src/stores/ui-store.ts'), 'utf8')
    const lines = source
      .split('\n')
      .filter((line) => new RegExp(String.raw`\b${String(PREVIEW_WIDTH_DEFAULT)}\b`).test(line))

    expect(lines, `ui-store default literal: ${String(lines.length)}`).toStrictEqual([
      `export const PREVIEW_WIDTH_DEFAULT = ${String(PREVIEW_WIDTH_DEFAULT)}`
    ])
  })
})
