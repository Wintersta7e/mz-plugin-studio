// The code preview writes each new generation into its editor as edits of the lines that
// changed, never by replacing the whole text, and the edits never reach the editor's undo
// history. Switching raw mode replaces the whole text in one edit.
import { beforeEach, describe, expect, it } from 'vitest'
import { act, render } from '@testing-library/react'
import { PluginParser } from '../../src/main/services/plugin-parser'
import { CodePreview } from '../../src/renderer/src/components/preview/CodePreview'
import { generatePluginOutput } from '../../src/renderer/src/lib/plugin-output'
import { previewHunks, toModelEdits } from '../../src/renderer/src/lib/preview-hunks'
import { usePluginStore, useUIStore } from '../../src/renderer/src/stores'
import { createEmptyParameter, type PluginDefinition } from '../../src/renderer/src/types/plugin'
import { monacoStub, type FakeEditor } from '../setup/monaco-stub'
import { resetStores } from './support/reset-stores'

const SOURCE =
  '/*:\n * @target MZ\n * @plugindesc Hunks\n * @param Speed\n * @type number\n * @default 3\n */\n' +
  "(() => {\n    'use strict';\n    window.__hunks = 1;\n})();\n"
const TYPED = 'p-typed'

/**
The code a save of the open tab would write, with the typed parameter named `name` when given.
*/
function generated(isRawMode: boolean, name?: string): string {
  const { plugin, baselineByPluginId } = usePluginStore.getState()
  const named: PluginDefinition =
    name === undefined
      ? plugin
      : {
          ...plugin,
          parameters: plugin.parameters.map((p) => (p.id === TYPED ? { ...p, name } : p))
        }
  const baseline = baselineByPluginId[plugin.id]
  if (baseline === undefined) throw new Error('the opened file has no baseline')
  const output = generatePluginOutput(named, isRawMode, baseline)
  if (!output.ok) throw new Error(`generation refused: ${output.refusal}`)
  return output.code
}

function previewEditor(): FakeEditor {
  const [editor, ...others] = monacoStub.editors
  if (editor === undefined || others.length > 0) throw new Error('the preview is not one editor')
  return editor
}

/**
The edits the model is expected to receive to go from its text now to `next`.
*/
function editsTo(next: string): ReturnType<typeof toModelEdits> {
  const model = previewEditor().getModel()
  const hunks = previewHunks(model.getValue(), next)
  if (hunks === undefined) throw new Error('the change is too long to diff')
  const lineCount = model.getLineCount()
  return toModelEdits(hunks, lineCount, model.getLineMaxColumn(lineCount))
}

describe('code preview: line edits of the generated code', () => {
  beforeEach(() => {
    resetStores()
    const opened = PluginParser.parsePlugin(SOURCE, 'Hunks.js')
    usePluginStore.getState().openPlugin({ ...opened, importedFrom: 'Hunks.js' })
    usePluginStore.getState().addParameter({ ...createEmptyParameter(), id: TYPED, name: 'L' })
  })

  it('applies only the changed lines of each key typed into a parameter name', () => {
    expect.hasAssertions()

    render(<CodePreview />)
    const model = previewEditor().getModel()
    const opened = model.getValue()
    const keys = ['Li', 'Lim', 'Limi', 'Limit']
    const steps = keys.map((name) => {
      const next = generated(true, name)
      const expected = editsTo(next)
      act(() => {
        usePluginStore.getState().updateParameter(TYPED, { name })
      })
      return {
        isShown: model.getValue() === next,
        edits: model.applyEdits.mock.lastCall?.[0],
        expected
      }
    })

    expect(opened).toBe(generated(true, 'L'))
    expect(
      steps.map(({ isShown, edits }) => ({ isShown, edits })),
      'per key: whether the preview shows the generated code, and the edits it got'
    ).toStrictEqual(steps.map(({ expected }) => ({ isShown: true, edits: expected })))
    expect(model.applyEdits, 'edits applied, one call per key').toHaveBeenCalledTimes(keys.length)
    expect(previewEditor().setValue, 'whole text set after mount').not.toHaveBeenCalled()
    expect(model.canUndo(), 'preview edits on the undo stack').toBe(false)
  })

  it('replaces the whole text in one edit when raw mode is switched off', () => {
    expect.hasAssertions()

    render(<CodePreview />)
    const model = previewEditor().getModel()
    const whole = model.getFullModelRange()
    const pluginId = usePluginStore.getState().plugin.id
    act(() => {
      useUIStore.getState().setRawModeForPlugin(pluginId, false)
    })

    expect(model.applyEdits.mock.calls).toStrictEqual([
      [[{ range: whole, text: generated(false) }]]
    ])
    expect(model.getValue()).toBe(generated(false))
    expect(previewEditor().setValue, 'whole text set after mount').not.toHaveBeenCalled()
  })
})
