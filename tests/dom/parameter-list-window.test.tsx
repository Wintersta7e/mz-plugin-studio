// How many rows the parameter, command and struct field lists mount: every row up to the
// threshold; above it only the rows in view and the row being worked in, each telling assistive
// technology its place in the list. jsdom lays nothing out, so a long list mounts its first rows
// and the pinned ones.
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { CommandBuilder } from '../../src/renderer/src/components/plugin/CommandBuilder'
import { ParameterBuilder } from '../../src/renderer/src/components/plugin/ParameterBuilder'
import { StructBuilder } from '../../src/renderer/src/components/plugin/StructBuilder'
import { LIST_OVERSCAN } from '../../src/renderer/src/lib/list-window'
import { usePluginStore } from '../../src/renderer/src/stores'
import {
  createEmptyCommand,
  createEmptyParameter,
  createEmptyPlugin,
  createEmptyStruct,
  type PluginCommand,
  type PluginParameter,
  type PluginStruct
} from '../../src/renderer/src/types/plugin'
import { createFakeApi } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { resetStores } from './support/reset-stores'

// The longest list that mounts every row
const VIRTUALIZE_ABOVE = 50

// A row a few places past the ones a long list mounts first, so only its pin keeps it mounted.
// Every row before it mounts too while the list is short, and a field row mounts slowly
const PINNED = LIST_OVERSCAN + 4

// `count` parameters from position `first`, the one at position n labelled `param n`
const parametersFrom = (first: number, count: number): PluginParameter[] =>
  Array.from({ length: count }, (_, index) => ({
    ...createEmptyParameter(),
    name: `param${String(first + index)}`,
    text: `param ${String(first + index)}`
  }))

function openList(count: number): void {
  usePluginStore
    .getState()
    .openPlugin({ ...createEmptyPlugin(), parameters: parametersFrom(1, count) })
  render(<ParameterBuilder />)
}

const mountedRows = (): HTMLElement[] =>
  within(screen.getByRole('list', { name: 'Parameters' })).getAllByRole('listitem')

// The position the row's own header names
function labelledPosition(row: HTMLElement): number {
  const header = within(row).getByRole('button', { name: /^param \d+$/ })
  return Number(header.getAttribute('aria-label')?.replace('param ', ''))
}

describe('parameter list window', () => {
  beforeEach(() => {
    resetStores()
    vi.stubGlobal('api', createFakeApi())
  })

  afterEach(unstubGlobals)

  it(`mounts every row of a list of ${String(VIRTUALIZE_ABOVE)} parameters, none with a set size`, () => {
    expect.hasAssertions()

    openList(VIRTUALIZE_ABOVE)

    const rows = mountedRows()

    expect(rows, `rows mounted of ${String(VIRTUALIZE_ABOVE)}`).toHaveLength(VIRTUALIZE_ABOVE)
    expect(rows.filter((row) => row.hasAttribute('aria-setsize'))).toStrictEqual([])
  })

  it(`mounts fewer rows than a list of ${String(VIRTUALIZE_ABOVE + 1)} parameters holds, each with its place`, () => {
    expect.hasAssertions()

    const count = VIRTUALIZE_ABOVE + 1
    openList(count)

    const rows = mountedRows()

    expect(rows.length, `rows mounted of ${String(count)}`).toBeGreaterThan(0)
    expect(rows.length, `rows mounted of ${String(count)}`).toBeLessThan(count)

    for (const row of rows) {
      expect(row).toHaveAttribute('aria-setsize', String(count))
      expect(row).toHaveAttribute('aria-posinset', String(labelledPosition(row)))
    }
  })

  it(`keeps the expanded row mounted once the list grows past ${String(VIRTUALIZE_ABOVE)}`, async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    const expanded = 41
    const header = `param ${String(expanded)}`
    openList(expanded)
    await user.click(screen.getByRole('button', { name: header }))
    // Only the expansion pins the row, not the focus the click left on its header
    act(() => {
      screen.getByRole('button', { name: header }).blur()
    })
    const added = parametersFrom(expanded + 1, VIRTUALIZE_ABOVE - expanded + 5)
    act(() => {
      for (const parameter of added) usePluginStore.getState().addParameter(parameter)
    })

    const positions = mountedRows().map((row) => row.getAttribute('aria-posinset'))

    expect(positions, 'positions of the mounted rows').toContain(String(expanded))
    expect(screen.getByRole('button', { name: header })).toHaveAttribute('aria-expanded', 'true')
    expect(positions.length, 'rows mounted').toBeLessThan(expanded + added.length)
  })
})

// `count` commands from position `first`, the one at position n labelled `command n`
const commandsFrom = (first: number, count: number): PluginCommand[] =>
  Array.from({ length: count }, (_, index) => ({
    ...createEmptyCommand(),
    name: `command${String(first + index)}`,
    text: `command ${String(first + index)}`
  }))

function openCommands(count: number): void {
  usePluginStore.getState().openPlugin({ ...createEmptyPlugin(), commands: commandsFrom(1, count) })
  render(<CommandBuilder />)
}

// The struct every field case edits, open in the Structs tab
const STRUCT = 'Fields'

// `count` fields from position `first`, the one at position n named `fieldn`
const fieldsFrom = (first: number, count: number): PluginParameter[] =>
  Array.from({ length: count }, (_, index) => ({
    ...createEmptyParameter(),
    name: `field${String(first + index)}`
  }))

async function openFields(count: number): Promise<PluginStruct> {
  const struct = { ...createEmptyStruct(), name: STRUCT, parameters: fieldsFrom(1, count) }
  usePluginStore.getState().openPlugin({ ...createEmptyPlugin(), structs: [struct] })
  render(<StructBuilder />)
  await userEvent.setup().click(screen.getByRole('button', { name: STRUCT }))
  return struct
}

const commandHeaders = (): HTMLElement[] => screen.getAllByRole('button', { name: /^command \d+$/ })

const fieldToggles = (): HTMLElement[] =>
  screen.getAllByRole('button', { name: /^Details of field\d+$/ })

const mountedItems = (list: string): HTMLElement[] =>
  within(screen.getByRole('list', { name: list })).getAllByRole('listitem')

// The position the command card's header or the field row's toggle names
function namedPosition(item: HTMLElement): number {
  const [control] = within(item).getAllByRole('button', {
    name: /^(command |Details of field)\d+$/
  })
  return Number(control?.getAttribute('aria-label')?.replace(/^\D+/, ''))
}

function expectPlaces(list: string, count: number): HTMLElement[] {
  const items = mountedItems(list)

  expect(items.length, `${list} rows mounted of ${String(count)}`).toBeGreaterThan(0)
  expect(items.length, `${list} rows mounted of ${String(count)}`).toBeLessThan(count)

  for (const item of items) {
    expect(item).toHaveAttribute('aria-setsize', String(count))
    expect(item).toHaveAttribute('aria-posinset', String(namedPosition(item)))
  }
  return items
}

describe('command and struct field list window', () => {
  beforeEach(() => {
    resetStores()
    vi.stubGlobal('api', createFakeApi())
  })

  afterEach(unstubGlobals)

  it(`mounts every card of a list of ${String(VIRTUALIZE_ABOVE)} commands, outside a windowed list`, () => {
    expect.hasAssertions()

    openCommands(VIRTUALIZE_ABOVE)

    expect(commandHeaders(), `cards mounted of ${String(VIRTUALIZE_ABOVE)}`).toHaveLength(
      VIRTUALIZE_ABOVE
    )
    expect(screen.queryByRole('list', { name: 'Commands' })).not.toBeInTheDocument()
  })

  it(`mounts fewer cards than a list of ${String(VIRTUALIZE_ABOVE + 1)} commands holds, each with its place`, () => {
    expect.hasAssertions()

    openCommands(VIRTUALIZE_ABOVE + 1)

    expectPlaces('Commands', VIRTUALIZE_ABOVE + 1)
  })

  it(`keeps the open command card mounted past ${String(VIRTUALIZE_ABOVE)} commands, and the focused one once it closes`, async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    const focused = 41
    const header = `command ${String(focused)}`
    openCommands(focused)
    await user.click(screen.getByRole('button', { name: header }))
    const added = commandsFrom(focused + 1, VIRTUALIZE_ABOVE - focused + 5)
    act(() => {
      for (const command of added) usePluginStore.getState().addCommand(command)
    })
    const openPositions = mountedItems('Commands').map((item) => item.getAttribute('aria-posinset'))
    // The focus enters the card inside the long list, then the card closes
    act(() => {
      screen.getByRole('button', { name: header }).blur()
      screen.getByRole('button', { name: header }).focus()
    })
    await user.click(screen.getByRole('button', { name: header }))

    const positions = mountedItems('Commands').map((item) => item.getAttribute('aria-posinset'))

    expect(openPositions, 'positions of the mounted cards while open').toContain(String(focused))
    expect(positions, 'positions of the mounted cards once closed').toContain(String(focused))
    expect(screen.getByRole('button', { name: header })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('button', { name: header })).toHaveFocus()
    expect(positions.length, 'cards mounted').toBeLessThan(focused + added.length)
  })

  it(`mounts every row of a struct of ${String(VIRTUALIZE_ABOVE)} fields, outside a windowed list`, async () => {
    expect.hasAssertions()

    await openFields(VIRTUALIZE_ABOVE)

    expect(fieldToggles(), `rows mounted of ${String(VIRTUALIZE_ABOVE)}`).toHaveLength(
      VIRTUALIZE_ABOVE
    )
    expect(screen.queryByRole('list', { name: 'Fields' })).not.toBeInTheDocument()
  })

  it(`mounts fewer rows than a struct of ${String(VIRTUALIZE_ABOVE + 1)} fields holds, each with its place`, async () => {
    expect.hasAssertions()

    await openFields(VIRTUALIZE_ABOVE + 1)

    expectPlaces('Fields', VIRTUALIZE_ABOVE + 1)
  })

  it(`keeps the expanded field row mounted once the struct grows past ${String(VIRTUALIZE_ABOVE)}`, async () => {
    expect.hasAssertions()

    const user = userEvent.setup()
    const expanded = PINNED
    const toggle = `Details of field${String(expanded)}`
    const struct = await openFields(expanded)
    await user.click(screen.getByRole('button', { name: toggle }))
    // Only the expansion pins the row, not the focus the click left on its toggle
    act(() => {
      screen.getByRole('button', { name: toggle }).blur()
    })
    const added = fieldsFrom(expanded + 1, VIRTUALIZE_ABOVE - expanded + 5)
    act(() => {
      for (const field of added) usePluginStore.getState().addStructParam(struct.id, field)
    })

    const positions = mountedItems('Fields').map((item) => item.getAttribute('aria-posinset'))

    expect(positions, 'positions of the mounted rows').toContain(String(expanded))
    expect(positions, 'positions of the mounted rows').not.toContain(String(expanded - 1))
    expect(screen.getByRole('button', { name: toggle })).toHaveAttribute('aria-expanded', 'true')
    expect(positions.length, 'rows mounted').toBeLessThan(expanded + added.length)
  })
})

// The space a windowed list leaves between two rows, as `space-y-2` does in a short list
const ROW_GAP = 8

// The height of a row once its card opens
const GROWN_HEIGHT = 400

interface Resize {
  target: Element
  borderBoxSize: { blockSize: number; inlineSize: number }[]
}

// Stands in for the browser's ResizeObserver. The returned call reports the new height of the
// row at `position` to the observer that watches it, as the browser does when a card opens
function watchResizes(): (list: string, position: number, height: number) => void {
  const watchers: { watched: Set<Element>; report: (entries: Resize[]) => void }[] = []
  class RecordingResizeObserver {
    private readonly watched = new Set<Element>()
    constructor(report: (entries: Resize[]) => void) {
      watchers.push({ watched: this.watched, report })
    }
    observe(target: Element): void {
      this.watched.add(target)
    }
    unobserve(target: Element): void {
      this.watched.delete(target)
    }
    disconnect(): void {
      this.watched.clear()
    }
  }
  vi.stubGlobal('ResizeObserver', RecordingResizeObserver)
  return (list, position, height) => {
    const row = mountedItems(list).find(
      (item) => item.getAttribute('aria-posinset') === String(position)
    )
    const watcher = watchers.find(({ watched }) => row !== undefined && watched.has(row))

    expect(watcher, `an observer watching row ${String(position)}`).toBeDefined()

    act(() => {
      watcher?.report(
        row === undefined
          ? []
          : [{ target: row, borderBoxSize: [{ blockSize: height, inlineSize: 0 }] }]
      )
    })
  }
}

describe('windowed list layout', () => {
  beforeEach(() => {
    resetStores()
    vi.stubGlobal('api', createFakeApi())
  })

  afterEach(unstubGlobals)

  // jsdom lays nothing out: every row of a list measures this tall
  const rowHeight = 100

  function measureRows(): void {
    const height = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockImplementation(function measured(this: HTMLElement) {
        return this.getAttribute('role') === 'listitem' ? rowHeight : 0
      })
    onTestFinished(() => {
      height.mockRestore()
    })
  }

  function expectSecondBelowFirst(list: string): void {
    const second = mountedItems(list).find((item) => item.getAttribute('aria-posinset') === '2')

    expect(second, 'the second row').toBeDefined()
    expect(second?.style.top, 'top of the second row').toBe(`${String(rowHeight + ROW_GAP)}px`)
  }

  it.each([
    ['parameter', 'Parameters', openList],
    ['command', 'Commands', openCommands]
  ] as const)(
    'places the second row of a long %s list below the measured height of the first',
    (_kind, list, open) => {
      expect.hasAssertions()

      measureRows()
      open(VIRTUALIZE_ABOVE + 1)

      expectSecondBelowFirst(list)
    }
  )

  it.each([
    ['parameter', 'Parameters', openList],
    ['command', 'Commands', openCommands]
  ] as const)(
    'moves the second row of a long %s list below the first once the first grows',
    (_kind, list, open) => {
      expect.hasAssertions()

      const resize = watchResizes()
      measureRows()
      open(VIRTUALIZE_ABOVE + 1)
      resize(list, 1, GROWN_HEIGHT)

      const second = mountedItems(list).find((item) => item.getAttribute('aria-posinset') === '2')

      expect(second?.style.top, 'top of the second row').toBe(`${String(GROWN_HEIGHT + ROW_GAP)}px`)
    }
  )

  it(`places the second row below the measured first once a command list grows past ${String(VIRTUALIZE_ABOVE)}`, () => {
    expect.hasAssertions()

    measureRows()
    openCommands(VIRTUALIZE_ABOVE)
    act(() => {
      usePluginStore.getState().addCommand(createEmptyCommand())
    })

    expectSecondBelowFirst('Commands')
  })
})

// The row that holds focus while its list grows past the threshold
const FOCUSED = PINNED

// Opens a list of `FOCUSED` rows; the returned call grows it to one row past the threshold
const growingLists = [
  [
    'parameter',
    'Parameters',
    `param ${String(FOCUSED)}`,
    () => {
      openList(FOCUSED)
      return () => {
        const added = parametersFrom(FOCUSED + 1, VIRTUALIZE_ABOVE + 1 - FOCUSED)
        for (const param of added) usePluginStore.getState().addParameter(param)
      }
    }
  ],
  [
    'command',
    'Commands',
    `command ${String(FOCUSED)}`,
    () => {
      openCommands(FOCUSED)
      return () => {
        const added = commandsFrom(FOCUSED + 1, VIRTUALIZE_ABOVE + 1 - FOCUSED)
        for (const command of added) usePluginStore.getState().addCommand(command)
      }
    }
  ],
  [
    'struct field',
    'Fields',
    `Details of field${String(FOCUSED)}`,
    async () => {
      const struct = await openFields(FOCUSED)
      return () => {
        const added = fieldsFrom(FOCUSED + 1, VIRTUALIZE_ABOVE + 1 - FOCUSED)
        for (const field of added) usePluginStore.getState().addStructParam(struct.id, field)
      }
    }
  ]
] as const

describe('focus in a growing list', () => {
  beforeEach(() => {
    resetStores()
    vi.stubGlobal('api', createFakeApi())
  })

  afterEach(unstubGlobals)

  it.each(growingLists)(
    `keeps the focused %s row mounted and focused once its list grows past ${String(VIRTUALIZE_ABOVE)}`,
    async (_kind, list, control, open) => {
      expect.hasAssertions()

      const grow = await open()
      act(() => {
        screen.getByRole('button', { name: control }).focus()
      })
      act(grow)

      const positions = mountedItems(list).map((item) => item.getAttribute('aria-posinset'))

      expect(positions, 'positions of the mounted rows').toContain(String(FOCUSED))
      expect(positions, 'positions of the mounted rows').not.toContain(String(FOCUSED - 1))
      expect(screen.getByRole('button', { name: control })).toHaveFocus()
    }
  )
})
