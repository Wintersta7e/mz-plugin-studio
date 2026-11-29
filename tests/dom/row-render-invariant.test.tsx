// What one key renders in a long list: the row it edits, and the same amount of work at 10 rows
// as at 200. The render counter goes first: React reads its hook once, when `react-dom` loads.
import { countRenders, type RenderCount } from './support/render-counter'
import type { ReactElement } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CommandBuilder } from '../../src/renderer/src/components/plugin/CommandBuilder'
import { ParameterBuilder } from '../../src/renderer/src/components/plugin/ParameterBuilder'
import { StructBuilder } from '../../src/renderer/src/components/plugin/StructBuilder'
import { usePluginStore } from '../../src/renderer/src/stores'
import {
  createEmptyCommand,
  createEmptyParameter,
  createEmptyPlugin,
  createEmptyStruct,
  type PluginCommand,
  type PluginParameter
} from '../../src/renderer/src/types/plugin'
import { createFakeApi } from '../helpers/fake-api'
import { unstubGlobals } from './support/load-persisted'
import { resetStores } from './support/reset-stores'

// A list of 200 rows mounts in seconds on a cold start
const LIST_TIMEOUT = { timeout: 30_000 }

const SHORT = 10
const LONG = 200
// The arguments of the command a key edits; the key goes into the first
const ARGUMENTS = 3

// What one key renders, and in which rows
interface KeyRenders {
  readonly total: number
  // The renders inside the `rowComponent` rows other than the one keyed `editedKey`, summed
  readonly outside: (rowComponent: string, editedKey: string) => number
}

interface KeyCase {
  readonly tab: ReactElement
  // The card header to open before the key
  readonly open: string
  // The field the key goes into, once the card is open
  readonly field: () => HTMLElement
}

function rendersOutside(
  inRows: RenderCount['inRows'],
  rowComponent: string,
  editedKey: string
): number {
  let outside = 0
  for (const [key, renders] of inRows(rowComponent)) {
    if (key !== editedKey) outside += renders
  }
  return outside
}

// Renders `tab`, opens the card named `open` and types one key into `field`
async function oneKey({ tab, open, field }: KeyCase): Promise<KeyRenders> {
  const user = userEvent.setup()
  const { unmount } = render(tab)
  await user.click(screen.getByRole('button', { name: open }))
  const target = field()
  await user.click(target)
  const before = target instanceof HTMLInputElement ? target.value : ''
  const { total, inRows } = await countRenders(async () => {
    await user.keyboard('x')
  })

  expect(field()).toHaveValue(`${before}x`)

  unmount()
  return {
    total,
    outside: (rowComponent, editedKey) => rendersOutside(inRows, rowComponent, editedKey)
  }
}

// The id of the first of `items`
function firstId(items: readonly { id: string }[]): string {
  const [first] = items
  if (first === undefined) throw new Error('the list is empty')
  return first.id
}

// The first field showing `placeholder`
function firstByPlaceholder(placeholder: string): HTMLElement {
  const [first] = screen.getAllByPlaceholderText(placeholder)
  if (first === undefined) throw new Error(`no field shows ${placeholder}`)
  return first
}

const fields = (count: number, prefix: string): PluginParameter[] =>
  Array.from({ length: count }, (_, index) => ({
    ...createEmptyParameter(),
    name: `${prefix}${String(index + 1)}`,
    text: `${prefix} ${String(index + 1)}`
  }))

// `count` commands; the first holds the arguments
function commands(count: number): PluginCommand[] {
  return Array.from({ length: count }, (_, index) => ({
    ...createEmptyCommand(),
    name: `command${String(index + 1)}`,
    text: `command ${String(index + 1)}`,
    args: index === 0 ? fields(ARGUMENTS, 'arg') : []
  }))
}

// A plugin with `count` parameters; one key into the first row's field labelled `label`
async function parameterKey(
  count: number,
  label: string
): Promise<{ total: number; inOtherRows: number }> {
  resetStores()
  const parameters = fields(count, 'param')
  usePluginStore.getState().openPlugin({ ...createEmptyPlugin(), parameters })
  const { total, outside } = await oneKey({
    tab: <ParameterBuilder />,
    open: 'param 1',
    field: () => screen.getByLabelText(label)
  })
  return { total, inOtherRows: outside('ParamRow', firstId(parameters)) }
}

// A plugin with `count` commands; one key into the first command's first argument name
async function commandKey(
  count: number
): Promise<{ total: number; inOtherCommands: number; inOtherArguments: number }> {
  resetStores()
  const list = commands(count)
  usePluginStore.getState().openPlugin({ ...createEmptyPlugin(), commands: list })
  const { total, outside } = await oneKey({
    tab: <CommandBuilder />,
    open: 'command 1',
    field: () => firstByPlaceholder('argName')
  })
  const [edited] = list
  return {
    total,
    inOtherCommands: outside('CommandCard', firstId(list)),
    inOtherArguments: outside('ArgumentRow', firstId(edited?.args ?? []))
  }
}

// A plugin with one struct of `count` fields; one key into the first field's name
async function structFieldKey(count: number): Promise<{ total: number; inOtherFields: number }> {
  resetStores()
  const struct = { ...createEmptyStruct(), name: 'Fields', parameters: fields(count, 'field') }
  usePluginStore.getState().openPlugin({ ...createEmptyPlugin(), structs: [struct] })
  const { total, outside } = await oneKey({
    tab: <StructBuilder />,
    open: 'Fields',
    field: () => firstByPlaceholder('fieldName')
  })
  return { total, inOtherFields: outside('StructParamRow', firstId(struct.parameters)) }
}

describe('renders of one key in a long list', LIST_TIMEOUT, () => {
  beforeEach(() => {
    vi.stubGlobal('api', createFakeApi())
  })

  afterEach(unstubGlobals)

  describe('parameters', () => {
    it.each(['Internal Name', 'Display Label'])(
      "one key into the first row's %s renders that row only, as much at 200 rows as at 10",
      async (label) => {
        expect.hasAssertions()

        const short = await parameterKey(SHORT, label)
        const long = await parameterKey(LONG, label)

        expect(short.total, 'components rendered by the key').toBeGreaterThan(0)
        expect(long.inOtherRows, `renders in rows 2..${String(LONG)}`).toBe(0)
        expect(short.inOtherRows, `renders in rows 2..${String(SHORT)}`).toBe(0)
        expect(
          long.total,
          `renders at ${String(LONG)} rows vs ${String(short.total)} at ${String(SHORT)}`
        ).toBe(short.total)
      }
    )
  })

  describe('commands', () => {
    it('one key into the first argument renders that argument only, as much at 200 commands as at 10', async () => {
      expect.hasAssertions()

      const short = await commandKey(SHORT)
      const long = await commandKey(LONG)

      expect(short.total, 'components rendered by the key').toBeGreaterThan(0)
      expect(long.inOtherCommands, `renders in commands 2..${String(LONG)}`).toBe(0)
      expect(long.inOtherArguments, `renders in arguments 2..${String(ARGUMENTS)}`).toBe(0)
      expect(
        long.total,
        `renders at ${String(LONG)} commands vs ${String(short.total)} at ${String(SHORT)}`
      ).toBe(short.total)
    })
  })

  describe('struct fields', () => {
    it('one key into the first field renders that field only, as much at 200 fields as at 10', async () => {
      expect.hasAssertions()

      const short = await structFieldKey(SHORT)
      const long = await structFieldKey(LONG)

      expect(short.total, 'components rendered by the key').toBeGreaterThan(0)
      expect(long.inOtherFields, `renders in fields 2..${String(LONG)}`).toBe(0)
      expect(short.inOtherFields, `renders in fields 2..${String(SHORT)}`).toBe(0)
      expect(
        long.total,
        `renders at ${String(LONG)} fields vs ${String(short.total)} at ${String(SHORT)}`
      ).toBe(short.total)
    })
  })
})
