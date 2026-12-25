// A list of edits applied to one open tab: one update of the store and one step to undo for all of
// it, or, when one edit cannot be made, no change at all.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  HISTORY_QUIET_MS,
  startHistoryRecording,
  useHistoryStore
} from '../../src/renderer/src/stores/history-store'
import {
  codeWithRename,
  type PluginEditOperation
} from '../../src/renderer/src/stores/plugin-edits'
import { applyTabOperations, usePluginStore } from '../../src/renderer/src/stores/plugin-store'
import { generateCommandSkeleton } from '../../src/renderer/src/lib/generator'
import {
  createEmptyPlugin,
  type PluginDefinition,
  type PluginParameter
} from '../../src/shared/types/plugin'
import { resetStores } from './support/reset-stores'

const parameter = (id: string, fields: Partial<PluginParameter> = {}): PluginParameter => ({
  id,
  name: id,
  text: id,
  desc: '',
  type: 'number',
  default: 1,
  ...fields
})

const RUN = { id: 'c1', name: 'run', text: 'Run', desc: '', args: [parameter('a1')] }

/**
A tab with one of each item, and two parameters
*/
const tabOf = (name: string): PluginDefinition => {
  const plugin = createEmptyPlugin()
  return {
    ...plugin,
    id: name,
    meta: { ...plugin.meta, name, orderAfter: ['Base'] },
    parameters: [parameter('p1', { min: 0, rawType: 'Number' }), parameter('p2')],
    commands: [RUN],
    structs: [{ id: 's1', name: 'Entry', parameters: [parameter('f1')] }],
    customCode: generateCommandSkeleton(RUN)
  }
}

type Store = ReturnType<typeof usePluginStore.getState>

// Stops the undo recorder a test started
const recording: { stop?: () => void } = {}

/**
Two open tabs, `shown` and, behind it, `behind`, their undo history recorded as the app does
*/
function openTwo(): { shown: PluginDefinition; behind: PluginDefinition } {
  const shown = tabOf('shown')
  const behind = tabOf('behind')
  recording.stop = startHistoryRecording(usePluginStore)
  const store = usePluginStore.getState()
  store.openPlugin(behind, { base: { path: '/project/behind.js', sha256: 'b1' } })
  store.openPlugin(shown)
  return { shown, behind }
}

function openTab(id: string): PluginDefinition {
  const tab = usePluginStore.getState().openPlugins.find((p) => p.id === id)
  if (tab === undefined) throw new Error(`no tab ${id} is open`)
  return tab
}

const stepsOf = (id: string): (string | undefined)[] =>
  (useHistoryStore.getState().stacks[id]?.past ?? []).map(({ meta }) => meta.description)

/**
Undoes one step of the tab shown, as the app does
*/
function undoShown(): void {
  const undone = useHistoryStore.getState().undo(usePluginStore.getState().plugin)
  if (undone === null) throw new Error('nothing to undo')
  usePluginStore.getState().setPlugin({ ...undone }, true)
}

/**
How often the store told its listeners of a change while `act` ran
*/
function updatesDuring(act: () => void): number {
  const listener = vi.fn<() => void>()
  const unsubscribe = usePluginStore.subscribe(listener)
  act()
  unsubscribe()
  return listener.mock.calls.length
}

function prepare(): void {
  vi.useFakeTimers()
  resetStores()
}

function finish(): void {
  recording.stop?.()
  delete recording.stop
  vi.useRealTimers()
}

describe('a list of edits to an open tab', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('whose third operation names an unknown id leaves the store and the history as they were', () => {
    expect.assertions(4)

    openTwo()
    usePluginStore.getState().updateMeta({ description: 'not recorded yet' })
    const before = usePluginStore.getState()
    const history = useHistoryStore.getState()
    const results: unknown[] = []
    const updates = updatesDuring(() => {
      results.push(
        applyTabOperations('shown', [
          { op: 'updateMeta', changes: { author: 'Someone' } },
          { op: 'removeCommand', commandId: 'c1' },
          { op: 'removeCommand', commandId: 'c1' }
        ])
      )
    })

    expect(results).toStrictEqual([{ ok: false, index: 2, reason: 'unknown-target' }])
    expect(updates).toBe(0)
    expect(usePluginStore.getState()).toBe(before)
    expect(useHistoryStore.getState()).toBe(history)
  })

  it('for a tab that is not open is refused without an index, and changes nothing', () => {
    openTwo()
    const before = usePluginStore.getState()

    expect(applyTabOperations('gone', [{ op: 'setCustomCode', code: 'anything' }])).toStrictEqual({
      ok: false,
      reason: 'unknown-tab'
    })
    expect(usePluginStore.getState()).toBe(before)
  })

  it('behind the one shown is one update, marks that tab, and keeps the rest as it was', () => {
    expect.assertions(4)

    const { shown } = openTwo()
    const before = usePluginStore.getState()
    const updates = updatesDuring(() => {
      applyTabOperations('behind', [
        { op: 'updateMeta', changes: { author: 'Someone' } },
        { op: 'removeParameter', parameterId: 'p1' },
        { op: 'removeStruct', structId: 's1' }
      ])
    })
    const after = usePluginStore.getState()

    expect(updates).toBe(1)
    expect(openTab('behind')).toMatchObject({
      meta: { author: 'Someone' },
      parameters: [{ id: 'p2' }],
      structs: []
    })
    expect(openTab('shown')).toBe(shown)
    expect(after).toStrictEqual({
      ...before,
      openPlugins: after.openPlugins,
      dirtyByPluginId: { behind: true }
    })
  })

  it('shown in the editor changes what the editor shows, and marks it unsaved', () => {
    openTwo()
    applyTabOperations('shown', [{ op: 'setCustomCode', code: '// new' }])
    const { plugin, isDirty, dirtyByPluginId } = usePluginStore.getState()

    expect(plugin).toBe(openTab('shown'))
    expect({ code: plugin.customCode, isDirty, dirtyByPluginId }).toStrictEqual({
      code: '// new',
      isDirty: true,
      dirtyByPluginId: { shown: true }
    })
  })
})

describe('the ids a list of edits answers with', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('are those of each item added, in their order, and none for the other edits', () => {
    openTwo()

    expect(
      applyTabOperations('shown', [
        { op: 'addParameter', parameter: parameter('p3') },
        { op: 'updateParameter', parameterId: 'p3', changes: { desc: 'Changed' } },
        { op: 'addCommand', command: { ...RUN, id: 'c2', name: 'stop' } },
        { op: 'addCommandArg', commandId: 'c2', arg: parameter('a2') },
        { op: 'removeCommandArg', commandId: 'c2', argId: 'a1' },
        { op: 'addStruct', struct: { id: 's2', name: 'Other', parameters: [] } },
        { op: 'addStructParam', structId: 's2', parameter: parameter('f2') },
        { op: 'insertTemplate', code: 'one()', command: { ...RUN, id: 'c3', name: 'jump' } },
        { op: 'insertTemplate', code: 'two()', command: { ...RUN, id: 'c4', name: 'jump' } }
      ])
    ).toStrictEqual({ ok: true, createdIds: ['p3', 'c2', 'a2', 's2', 'f2', 'c3'] })
  })
})

describe('a list of edits with nothing to change, or that adds an id twice', () => {
  beforeEach(prepare)

  afterEach(finish)

  it.each<[string, PluginEditOperation[]]>([
    ['is empty', []],
    ['sets what is set already', [{ op: 'updateMeta', changes: { name: 'behind' } }]],
    ['clears what is not there', [{ op: 'updateMeta', changes: {}, clear: ['requiredAssets'] }]],
    [
      'takes its own edit back',
      [
        { op: 'addParameter', parameter: parameter('p3') },
        { op: 'removeParameter', parameterId: 'p3' }
      ]
    ]
  ])('that %s leaves no update, no step to undo and no unsaved mark', (_, operations) => {
    openTwo()
    const before = usePluginStore.getState()
    const history = useHistoryStore.getState()

    expect(applyTabOperations('behind', operations)).toMatchObject({ ok: true })
    expect(usePluginStore.getState()).toBe(before)
    expect(useHistoryStore.getState()).toBe(history)
  })

  it('refuses an item with an id its list has already', () => {
    openTwo()
    const twins: PluginEditOperation[] = [
      { op: 'addParameter', parameter: parameter('p1') },
      { op: 'addCommand', command: RUN },
      { op: 'addCommandArg', commandId: 'c1', arg: parameter('a1') },
      { op: 'addStruct', struct: { id: 's1', name: 'Other', parameters: [] } },
      { op: 'addStructParam', structId: 's1', parameter: parameter('f1') }
    ]

    expect(twins.map((twin) => applyTabOperations('behind', [twin]))).toStrictEqual(
      twins.map(() => ({ ok: false, index: 0, reason: 'taken-id' }))
    )
  })
})

describe('the undo history of a list of edits', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('behind the tab shown is a step of that tab only', () => {
    expect.assertions(2)

    openTwo()
    applyTabOperations('behind', [
      { op: 'updateMeta', changes: { description: 'one' } },
      { op: 'updateMeta', changes: { description: 'two' } }
    ])
    vi.advanceTimersByTime(HISTORY_QUIET_MS)

    expect(stepsOf('behind')).toStrictEqual(['', 'two'])
    expect(stepsOf('shown')).toStrictEqual([''])
  })

  it('is apart from an edit of the user still waiting to be recorded', () => {
    expect.assertions(3)

    openTwo()
    usePluginStore.getState().updateMeta({ description: 'typed' })
    vi.advanceTimersByTime(HISTORY_QUIET_MS - 1)
    applyTabOperations('shown', [{ op: 'updateMeta', changes: { description: 'listed' } }])

    expect(stepsOf('shown')).toStrictEqual(['', 'typed', 'listed'])

    undoShown()

    expect(usePluginStore.getState().plugin.meta.description).toBe('typed')

    undoShown()

    expect(usePluginStore.getState().plugin.meta.description).toBe('')
  })

  it('can be undone also where the older steps of the tab were dropped', () => {
    const { shown } = openTwo()
    useHistoryStore.getState().forget('shown')
    applyTabOperations('shown', [{ op: 'updateMeta', changes: { description: 'listed' } }])
    undoShown()

    expect(usePluginStore.getState().plugin).toStrictEqual(shown)
  })
})

/**
Each operation beside what the user does to the same end
*/
const SAME_EDITS: {
  [K in PluginEditOperation['op']]: [PluginEditOperation<K>, (store: Store) => void]
} = {
  updateMeta: [
    { op: 'updateMeta', changes: { author: 'Someone' } },
    (s) => {
      s.updateMeta({ author: 'Someone' })
    }
  ],
  addParameter: [
    { op: 'addParameter', parameter: parameter('p3') },
    (s) => {
      s.addParameter(parameter('p3'))
    }
  ],
  updateParameter: [
    { op: 'updateParameter', parameterId: 'p1', changes: { type: 'string', default: '' } },
    (s) => {
      s.updateParameter('p1', { type: 'string', default: '' })
    }
  ],
  removeParameter: [
    { op: 'removeParameter', parameterId: 'p1' },
    (s) => {
      s.removeParameter('p1')
    }
  ],
  removeParameters: [
    { op: 'removeParameters', parameterIds: ['p1', 'p2'] },
    (s) => {
      s.removeParameters(['p1', 'p2'])
    }
  ],
  reorderParameters: [
    { op: 'reorderParameters', fromIndex: 0, toIndex: 1 },
    (s) => {
      s.reorderParameters(0, 1)
    }
  ],
  addCommand: [
    { op: 'addCommand', command: { ...RUN, id: 'c2' } },
    (s) => {
      s.addCommand({ ...RUN, id: 'c2' })
    }
  ],
  updateCommand: [
    { op: 'updateCommand', commandId: 'c1', changes: { text: 'Go' } },
    (s) => {
      s.updateCommand('c1', { text: 'Go' })
    }
  ],
  updateCommandAndCode: [
    { op: 'updateCommandAndCode', commandId: 'c1', changes: { name: 'go' } },
    (s) => {
      s.updateCommand('c1', { name: 'go' })
      s.setCustomCode(codeWithRename(s.plugin, RUN, 'go')?.code ?? 'nothing was renamed')
    }
  ],
  removeCommand: [
    { op: 'removeCommand', commandId: 'c1' },
    (s) => {
      s.removeCommand('c1')
    }
  ],
  addCommandArg: [
    { op: 'addCommandArg', commandId: 'c1', arg: parameter('a2') },
    (s) => {
      s.addCommandArg('c1', parameter('a2'))
    }
  ],
  updateCommandArg: [
    { op: 'updateCommandArg', commandId: 'c1', argId: 'a1', changes: { desc: 'x' } },
    (s) => {
      s.updateCommandArg('c1', 'a1', { desc: 'x' })
    }
  ],
  removeCommandArg: [
    { op: 'removeCommandArg', commandId: 'c1', argId: 'a1' },
    (s) => {
      s.removeCommandArg('c1', 'a1')
    }
  ],
  addStruct: [
    { op: 'addStruct', struct: { id: 's2', name: 'Other', parameters: [] } },
    (s) => {
      s.addStruct({ id: 's2', name: 'Other', parameters: [] })
    }
  ],
  updateStruct: [
    { op: 'updateStruct', structId: 's1', changes: { name: 'Other' } },
    (s) => {
      s.updateStruct('s1', { name: 'Other' })
    }
  ],
  removeStruct: [
    { op: 'removeStruct', structId: 's1' },
    (s) => {
      s.removeStruct('s1')
    }
  ],
  addStructParam: [
    { op: 'addStructParam', structId: 's1', parameter: parameter('f2') },
    (s) => {
      s.addStructParam('s1', parameter('f2'))
    }
  ],
  updateStructParam: [
    { op: 'updateStructParam', structId: 's1', paramId: 'f1', changes: { max: 3 } },
    (s) => {
      s.updateStructParam('s1', 'f1', { max: 3 })
    }
  ],
  removeStructParam: [
    { op: 'removeStructParam', structId: 's1', paramId: 'f1' },
    (s) => {
      s.removeStructParam('s1', 'f1')
    }
  ],
  setCustomCode: [
    { op: 'setCustomCode', code: '// new' },
    (s) => {
      s.setCustomCode('// new')
    }
  ],
  replaceCode: [
    { op: 'replaceCode', oldText: 'PluginManager.', newText: 'Other.' },
    (s) => {
      s.setCustomCode((s.plugin.customCode ?? '').replaceAll('PluginManager.', 'Other.'))
    }
  ],
  insertTemplate: [
    { op: 'insertTemplate', code: '// more', command: { ...RUN, id: 'c2', name: 'walk' } },
    (s) => {
      s.setCustomCode(`${s.plugin.customCode ?? ''}\n\n// more`)
      s.addCommand({ ...RUN, id: 'c2', name: 'walk' })
    }
  ]
}

describe('every operation of a list', () => {
  beforeEach(prepare)

  afterEach(finish)

  it('does what the user does in the editor', () => {
    expect.assertions(3)

    const pairs = Object.entries(SAME_EDITS)
    const byList: Record<string, PluginDefinition> = {}
    const byHand: Record<string, PluginDefinition> = {}
    const before = tabOf('shown')
    for (const [name, [operation, act]] of pairs) {
      resetStores()
      usePluginStore.getState().openPlugin(before)
      act(usePluginStore.getState())
      byHand[name] = usePluginStore.getState().plugin
      resetStores()
      usePluginStore.getState().openPlugin(before)
      applyTabOperations('shown', [operation])
      byList[name] = usePluginStore.getState().plugin
    }
    process.stdout.write(`operations compared ${String(pairs.length)}\n`)

    expect(pairs.length).toBeGreaterThan(0)
    expect(byList).toStrictEqual(byHand)
    expect(Object.values(byHand)).not.toContainEqual(before)
  })
})
