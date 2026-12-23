// The zoom keys: each steps the size of the whole window through a fixed list, whatever character
// or key the keyboard has for plus and minus, and the page hands every new level to the preload.
import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/renderer/src/App'
import { stepZoom, ZOOM_FACTORS } from '../../src/renderer/src/lib/zoom'
import { useSettingsStore, useUIStore } from '../../src/renderer/src/stores'
import { createFakeApi } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { resetStores } from './support/reset-stores'

interface Press {
  key: string
  code: string
  shiftKey?: boolean
}

function press(keys: Press): void {
  fireEvent.keyDown(document.body, { ctrlKey: true, ...keys })
}

/**
Presses `keys` as often as there are levels, so more often than it takes to reach the last one
*/
function pressForEveryLevel(keys: Press): void {
  const presses = ZOOM_FACTORS.map(() => keys)
  for (const next of presses) press(next)
}

/**
Every level the page handed to the preload so far, in order
*/
const levelsSet = (): number[] =>
  vi.mocked(globalThis.api.window.setZoomFactor).mock.calls.map(([factor]) => factor)

describe(stepZoom, () => {
  it('steps through the list in both directions and stops at its ends', () => {
    const up = ZOOM_FACTORS.map((factor) => stepZoom(factor, 1))
    const down = ZOOM_FACTORS.map((factor) => stepZoom(factor, -1))

    expect(ZOOM_FACTORS).toStrictEqual([0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5])
    expect(up).toStrictEqual([0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.5])
    expect(down).toStrictEqual([0.67, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25])
  })
})

// Each case renders the whole app, which takes seconds on a cold start
describe('zoom keys', { timeout: 30_000 }, () => {
  beforeEach(() => {
    resetStores()
    // The build defines this; the status bar shows it.
    vi.stubGlobal('__APP_VERSION__', '0.0.0-test')
    vi.stubGlobal('api', createFakeApi())
  })

  afterEach(() => {
    unstubGlobals()
  })

  it('the app applies the saved level when it starts, also the plain one', () => {
    const { unmount } = render(<App />)

    expect(levelsSet()).toStrictEqual([1])

    unmount()
    act(() => {
      useSettingsStore.getState().setZoomFactor(1.25)
    })
    render(<App />)

    expect(levelsSet()).toStrictEqual([1, 1.25])
  })

  it.each<readonly [string, Press, number]>([
    ['=', { key: '=', code: 'Equal' }, 1.1],
    ['Shift+=', { key: '+', code: 'Equal', shiftKey: true }, 1.1],
    ['Shift+= that types another character', { key: '*', code: 'Equal', shiftKey: true }, 1.1],
    ['plus on the number pad', { key: '+', code: 'NumpadAdd' }, 1.1],
    ['-', { key: '-', code: 'Minus' }, 0.9],
    ['minus on the number pad', { key: '-', code: 'NumpadSubtract' }, 0.9],
    ['plus on a German keyboard', { key: '+', code: 'BracketRight' }, 1.1],
    ['minus on a German keyboard', { key: '-', code: 'Slash' }, 0.9],
    ['plus on a Swedish keyboard, where a US one has minus', { key: '+', code: 'Minus' }, 1.1]
  ])('ctrl with %s steps the level once', (_name, keys, level) => {
    render(<App />)
    press(keys)

    expect(levelsSet()).toStrictEqual([1, level])
  })

  it('a key that opens an editor tab does so also where it types plus or minus', () => {
    render(<App />)
    press({ key: '-', code: 'Digit2' })

    expect(useUIStore.getState().activeTab).toBe('parameters')

    // As on a Czech keyboard
    press({ key: '+', code: 'Digit1' })

    expect(useUIStore.getState().activeTab).toBe('meta')

    expect(levelsSet()).toStrictEqual([1])
  })

  it.each([
    ['plus without Ctrl', { key: '+', code: 'NumpadAdd', ctrlKey: false }],
    ['Ctrl+Alt with minus', { key: '-', code: 'Minus', altKey: true }]
  ])('%s leaves the level alone', (_name, keys) => {
    render(<App />)
    press(keys)

    expect(levelsSet()).toStrictEqual([1])
  })

  it('stops at the largest and the smallest level, and Ctrl+0 brings back the plain one', () => {
    render(<App />)
    pressForEveryLevel({ key: '=', code: 'Equal' })

    expect(levelsSet()).toStrictEqual([1, 1.1, 1.25, 1.5])

    pressForEveryLevel({ key: '-', code: 'Minus' })

    expect(levelsSet().slice(4)).toStrictEqual([1.25, 1.1, 1, 0.9, 0.8, 0.75, 0.67])

    press({ key: '0', code: 'Digit0' })

    expect(levelsSet().slice(11)).toStrictEqual([1])
  })
})
