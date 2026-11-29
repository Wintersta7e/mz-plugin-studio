// How many rows the parameter list mounts: every row up to the threshold; above it only the rows
// in view and the row being worked in, each telling assistive technology its place in the list.
// jsdom lays nothing out, so a long list mounts its first rows and the pinned ones.
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ParameterBuilder } from '../../src/renderer/src/components/plugin/ParameterBuilder'
import { usePluginStore } from '../../src/renderer/src/stores'
import {
  createEmptyParameter,
  createEmptyPlugin,
  type PluginParameter
} from '../../src/renderer/src/types/plugin'
import { createFakeApi } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { resetStores } from './support/reset-stores'

// The longest list that mounts every row
const VIRTUALIZE_ABOVE = 50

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
